/**
 * Z.130 · 一次性运维：按真实 DNS 后端清掉 een@muse.ai 的残留记录（2026-12-26）
 *
 * Z.129 v3 的线上报告把根因钉死了：`root_dns_backends` 里
 *   noxc.uk / v-1.top / noxc.cc / nloc.im → spaceship，meoy.top → anyns。
 * 也就是说这 60 个域名的记录压根不在 Cloudflare，Z.122 的 purgeCfRecords
 * （只认 32 位 CF record id）和 Z.129 的 CF 直连都碰不到它们；唯一配置的
 * 那个 CF zone 还回 Authentication error。站长说「你没有删除 een@muse.ai
 * 的 dns 记录」，指的就是 Spaceship / AnyNS 上还挂着这些名字。
 *
 * 本脚本按后端分发，用站点**自己已配置**的凭据（D1 settings，env 可覆盖）真删：
 *   · spaceship：GET /v1/dns/records/{root}?take=500 列记录 → 命中清单的
 *     原始记录对象 → DELETE /v1/dns/records/{root}（body [records]，绝不带 force）
 *   · anyns：GET /api/dns/v1/zones 找 zone → GET .../records 列记录 →
 *     DELETE .../records/{rid} 逐条删
 *
 * 护栏（每条都不可绕过）：
 *   1. 目标邮箱与 z122.ban_release 审计双校验，清单从审计重建，不写死；
 *   2. 只删「完整记录名」精确等于清单的条目；根域名的 `@` 也会归一到 root；
 *   3. 已重新注册的同名域名（D1 subdomains 仍存在）整组跳过；
 *   4. 凭据只在内存里用，绝不写日志 / 报告 / 审计；
 *   5. 单条失败只记 warning，不中断、不 force 覆盖整个 zone；
 *   6. settings.z130_provider_dns_purge_done 幂等锁，审计 + 报告 + Summary 留痕。
 *
 * 运行（CI 里由 deploy.yml 一次性步骤调用）：
 *   npx tsx scripts/z130-provider-dns-purge.ts
 */
import fs from 'node:fs';

const TARGET_EMAIL = 'een@muse.ai';
const MARKER_KEY = 'z130_provider_dns_purge_v3';
const REPORT_PATH = 'ops/z130-provider-dns-purge.json';
const BASE = process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4';
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_AUTH_TOKEN || '';
const DB_NAME = process.env.D1_DATABASE_NAME || 'subdomain-hub-db';
let DB_ID = String(process.env.D1_DATABASE_ID || '').trim();
const ANYNS_BASE = (process.env.ANYNS_API_BASE || 'https://anyns.io').replace(/\/+$/, '');
const SP_BASE = (process.env.SPACESHIP_API_BASE || 'https://spaceship.dev/api').replace(/\/+$/, '');
const FQDN_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

const nowMs = () => Date.now();
const stamp = () => new Date(nowMs() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) + ' CST';

async function cf(path: string, method = 'GET', body?: any): Promise<any> {
  const r = await fetch(BASE + path, {
    method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text(); let json: any = {};
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  if (!r.ok || json.success === false) {
    throw new Error(`${method} ${path} → ${(json.errors || []).map((e: any) => e.message || e.code).join('; ') || 'HTTP ' + r.status}`);
  }
  return json.result;
}
async function query(sql: string): Promise<any[]> {
  const r = await cf(`/accounts/${ACCOUNT}/d1/database/${DB_ID}/query`, 'POST', { sql });
  return r?.[0]?.results ?? [];
}
async function resolveDb(): Promise<void> {
  if (!ACCOUNT || !TOKEN) throw new Error('缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN');
  if (DB_ID) return;
  for (let page = 1; page <= 20; page++) {
    const list = await cf(`/accounts/${ACCOUNT}/d1/database?page=${page}&per_page=50`);
    const hit = (list || []).find((d: any) => d.name === DB_NAME);
    if (hit) { DB_ID = hit.uuid; return; }
    if (!list || list.length < 50) break;
  }
  throw new Error(`找不到 D1 数据库 ${DB_NAME}`);
}
async function request(url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: any; error: string }> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined });
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 204 等 */ }
    if (!r.ok) return { ok: false, status: r.status, data,
      error: String(data?.message || data?.error || `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, status: r.status, data, error: '' };
  } catch (e: any) { return { ok: false, status: 0, data: null, error: String(e?.message || e).slice(0, 200) }; }
}

function parseTarget(detail: string): string[] {
  const m = /释放\s*(\d+)\s*个域名[：:]\s*([^·]+)/.exec(String(detail || ''));
  if (!m) return [];
  return [...new Set(m[2].split(/[、,，\s]+/).map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 4 && s.length <= 253 && s.includes('.') && FQDN_RE.test(s)))].slice(0, 200);
}
const sqlIn = (l: string[]) => l.map((s) => `'${s}'`).join(',');
const rootOf = (fqdn: string) => fqdn.split('.').slice(1).join('.');
/** 相对名 + 根域名 → 完整名（@ / 空 / 已是完整名都归一） */
function absoluteName(name: unknown, root: string): string {
  const n = String(name ?? '').trim().toLowerCase().replace(/\.+$/, '');
  const r = root.toLowerCase();
  if (!n || n === '@' || n === r) return r;
  if (n.endsWith('.' + r)) return n;
  return `${n}.${r}`;
}

async function settingsMap(keys: string[]): Promise<Record<string, string>> {
  const rows = await query(`SELECT key, value FROM settings WHERE key IN (${sqlIn(keys)})`).catch(() => [] as any[]);
  return Object.fromEntries((rows || []).map((r: any) => [String(r.key), String(r.value || '').trim()]));
}

/* ── Spaceship ───────────────────────────────────────────────────── */
async function purgeSpaceship(cfg: any, root: string, stale: Set<string>, warnings: string[]) {
  const out = { scanned: 0, deleted: 0 };
  const headers: any = { 'X-Api-Key': cfg.key, 'X-Api-Secret': cfg.secret, Accept: 'application/json' };
  const paths = ['/v1/dns/records/', '/v1/dns-records/'];
  let list: any = null; let usedPath = '';
  for (const p of paths) {
    const r = await request(cfg.base + p + encodeURIComponent(root) + '?take=500&skip=0', { method: 'GET', headers });
    if (r.ok) { list = r.data; usedPath = p; break; }
    if (r.status !== 404 && r.status !== 405 && r.status !== 0) {
      warnings.push(`${root} spaceship 列记录失败：${r.error}`); return out;
    }
  }
  if (!list) { warnings.push(`${root} spaceship DNS 接口不可用（两种路径都 404）`); return out; }
  const items: any[] = Array.isArray(list?.items) ? list.items : Array.isArray(list) ? list : [];
  out.scanned = items.length;
  const hits = items.filter((x: any) => stale.has(absoluteName(x?.name, root)));
  if (!hits.length) return out;
  /* DELETE 需要完整记录对象，按 name + type + 值匹配；绝不带 force 覆盖 */
  for (const bs of ['bare', 'items']) {
    const body = bs === 'items' ? { items: hits } : hits;
    const r = await request(cfg.base + usedPath + encodeURIComponent(root), {
      method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (r.ok) { out.deleted = hits.length; return out; }
    if (r.status !== 400 && r.status !== 422 && r.status !== 404 && r.status !== 405 && r.status !== 0) {
      warnings.push(`${root} spaceship 删除失败：${r.error}`); return out;
    }
  }
  warnings.push(`${root} spaceship 删除请求体两种写法都不被接受`);
  return out;
}

/* 与 anynsDns.ts 的 asArray 同口径：兼容 zones/items/list/records/data/result
   及嵌套包装，避免官方把清单包在 data 里就误判「找不到 zone」。 */
function asArray(data: any, depth = 0): any[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object' || depth > 3) return [];
  for (const k of ['zones', 'items', 'list', 'records', 'data', 'result']) {
    const v = data[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') { const n = asArray(v, depth + 1); if (n.length) return n; }
  }
  return [];
}
/* AnyNS 官方把 zone 名返回成带尾点的 FQDN（meoy.top.），
   与 anynsDns.ts 的 norm 同口径去掉首尾点，否则名字永远对不上。 */
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
const zoneName = (z: any) => norm(z?.zone_name ?? z?.name ?? z?.domain ?? '');

/** settings.anyns_zone_ids / anyns_zone_id 与 env 的 ANYNS_ZONE_IDS / ANYNS_ZONE_ID */
function zoneHints(s: Record<string, string>, defaultRoot: string): Map<string, string> {
  const m = new Map<string, string>();
  const put = (raw: unknown) => {
    for (const seg of String(raw || '').split(/[,\s]+/)) {
      const i = seg.search(/[:=]/); if (i <= 0) continue;
      const d = seg.slice(0, i).trim().toLowerCase(); const id = seg.slice(i + 1).trim();
      if (d && /^\d+$/.test(id)) m.set(d, id);
    }
  };
  put(s.anyns_zone_ids); put(process.env.ANYNS_ZONE_IDS);
  const one = String(process.env.ANYNS_ZONE_ID || s.anyns_zone_id || '').trim();
  if (/^\d+$/.test(one)) m.set(defaultRoot, one);
  return m;
}

/* ── AnyNS ───────────────────────────────────────────────────────── */
async function purgeAnyns(token: string, root: string, stale: Set<string>, warnings: string[],
  hints: Map<string, string>, diag: any) {
  const out: any = { scanned: 0, deleted: 0, zoneSource: '' };
  const h = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  let zid = hints.get(norm(root)) || '';
  if (zid) out.zoneSource = 'configured-id';
  if (!zid) {
    const zr = await request(ANYNS_BASE + '/api/dns/v1/zones', { method: 'GET', headers: h });
    if (!zr.ok) { warnings.push(`${root} anyns 列 zone 失败：${zr.error}`); return out; }
    const zones = asArray(zr.data);
    diag.anynsZoneNames = zones.map(zoneName).filter(Boolean).slice(0, 50);
    diag.anynsZoneCount = zones.length;
    const zone = zones.find((z: any) => zoneName(z) === norm(root));
    zid = String(zone?.id ?? '');
    if (zid) out.zoneSource = 'zone-list';
  }
  if (!/^\d+$/.test(zid)) {
    warnings.push(`${root} anyns 找不到对应 zone（已配 zone id ${hints.size} 个、API 可见 ${diag.anynsZoneCount ?? 0} 个${diag.anynsZoneNames?.length ? '：' + diag.anynsZoneNames.join('、') : ''}），跳过`);
    return out;
  }
  const lr = await request(`${ANYNS_BASE}/api/dns/v1/zones/${zid}/records`, { method: 'GET', headers: h });
  if (!lr.ok) { warnings.push(`${root} anyns 列记录失败：${lr.error}`); return out; }
  const recs = asArray(lr.data);
  out.scanned = recs.length;
  for (const rec of recs) {
    if (!stale.has(absoluteName(rec?.name, root))) continue;
    const rid = String(rec?.id ?? '');
    if (!/^\d+$/.test(rid)) { warnings.push(`${root} anyns 记录缺 id，跳过`); continue; }
    const dr = await request(`${ANYNS_BASE}/api/dns/v1/zones/${zid}/records/${rid}`, { method: 'DELETE', headers: h });
    if (dr.ok) out.deleted++;
    else if (!/404|not found/i.test(dr.error)) warnings.push(`${root} anyns 记录 ${rid} 删除失败：${dr.error}`);
  }
  return out;
}

async function pushReport(report: any): Promise<void> {
  const gh = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!gh || !repo) return;
  const api = (method = 'GET', body?: any) => fetch(
    `https://api.github.com/repos/${repo}/contents/${REPORT_PATH}` + (method === 'GET' ? `?_=${Date.now()}` : ''),
    { method, headers: { Authorization: `Bearer ${gh}`, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'User-Agent': 'noxc-z130' },
      body: body === undefined ? undefined : JSON.stringify(body) },
  );
  try {
    const text = JSON.stringify(report, null, 2) + '\n';
    const cur = await api(); let sha: string | undefined;
    if (cur.status === 200) {
      const d: any = await cur.json(); sha = d.sha;
      const old = Buffer.from(String(d.content || '').replace(/\s/g, ''), 'base64').toString('utf8');
      if (old === text) { console.log('· 报告已存在且内容一致，跳过写入'); return; }
    }
    const put = await api('PUT', { message: `ops: Z.130 后端 DNS 残留清理报告 [skip ci]`,
      content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}) });
    console.log(put.status === 200 || put.status === 201 ? `✔ 报告已写入 ${REPORT_PATH}` : `· 报告写入返回 ${put.status}`);
  } catch (e: any) { console.log('· 报告写入失败（不影响执行）：' + e.message); }
}

async function main(): Promise<void> {
  await resolveDb();
  console.log(`Z.130 后端 DNS 残留清理 · ${TARGET_EMAIL} · D1 ${DB_NAME} (${DB_ID}) · ${stamp()}`);
  const marker = await query(`SELECT value FROM settings WHERE key='${MARKER_KEY}'`);
  if (marker.length) {
    console.log('✔ 已执行过，本次跳过：' + String(marker[0].value || '').slice(0, 400));
    let past: any = null; try { past = JSON.parse(String(marker[0].value || '')); } catch {}
    if (past) await pushReport(past);
    return;
  }
  const logs = await query(`SELECT target, detail, created_at FROM audit_log`
    + ` WHERE action='z122.ban_release' ORDER BY id DESC LIMIT 1`);
  if (!logs.length || String(logs[0].target || '').toLowerCase() !== TARGET_EMAIL) {
    throw new Error('找不到目标为 een@muse.ai 的 Z.122 审计，拒绝执行');
  }
  const releasedAt = Number(logs[0].created_at || 0);
  if (!releasedAt) throw new Error('释放时刻缺失，拒绝执行');
  const fqdns = parseTarget(String(logs[0].detail || ''));
  if (!fqdns.length) throw new Error('无法重建域名清单，拒绝执行');
  const live = await query(`SELECT fqdn FROM subdomains WHERE fqdn IN (${sqlIn(fqdns)})`);
  const liveSet = new Set((live || []).map((r: any) => String(r.fqdn || '').toLowerCase()));
  const stale = new Set(fqdns.filter((f) => !liveSet.has(f)));
  console.log(`目标 ${fqdns.length} 个 · 可清理 ${stale.size} 个 · 跳过已重新注册 ${liveSet.size} 个`);

  const s = await settingsMap(['spaceship_api_url', 'spaceship_api_key', 'spaceship_api_secret',
    'anyns_api_token', 'anyns_zone_ids', 'root_dns_backends']);
  const spCfg = {
    base: (String(process.env.SPACESHIP_API_URL || '').trim() || s.spaceship_api_url || SP_BASE).replace(/\/+$/, ''),
    key: String(process.env.SPACESHIP_API_KEY || '').trim() || s.spaceship_api_key,
    secret: String(process.env.SPACESHIP_API_SECRET || '').trim() || s.spaceship_api_secret,
  };
  const anynsToken = String(process.env.ANYNS_API_TOKEN || '').trim() || s.anyns_api_token;
  console.log(`凭据：spaceship ${spCfg.key && spCfg.secret ? '已配置' : '缺'} · anyns ${anynsToken ? '已配置' : '缺'}`);
  const backends: Record<string, string> = {};
  for (const seg of String(s.root_dns_backends || '').split(/[,\s]+/)) {
    const i = seg.search(/[:=]/); if (i <= 0) continue;
    backends[seg.slice(0, i).trim().toLowerCase()] = seg.slice(i + 1).trim().toLowerCase();
  }

  const roots = [...new Set([...stale].map(rootOf))];
  const hints = zoneHints(s, roots[0] || 'meoy.top');
  const diag: any = {};
  const warnings: string[] = [];
  const perRoot: Record<string, any> = {};
  for (const root of roots) {
    const backend = backends[root] || 'cloudflare';
    const mine = new Set([...stale].filter((f) => rootOf(f) === root));
    if (backend === 'spaceship') {
      if (!spCfg.key || !spCfg.secret) { warnings.push(`${root} 标为 spaceship 但缺 API Key/Secret`); }
      else perRoot[root] = { backend, mine: mine.size, ...(await purgeSpaceship(spCfg, root, mine, warnings)) };
    } else if (backend === 'anyns') {
      if (!anynsToken) warnings.push(`${root} 标为 anyns 但缺管理令牌`);
      else perRoot[root] = { backend, mine: mine.size, ...(await purgeAnyns(anynsToken, root, mine, warnings, hints, diag)) };
    } else {
      perRoot[root] = { backend, mine: mine.size, scanned: 0, deleted: 0, note: '非 spaceship/anyns，本站无权清理' };
    }
  }
  const totalDeleted = Object.values(perRoot).reduce((a: number, v: any) => a + Number(v.deleted || 0), 0);
  const totalScanned = Object.values(perRoot).reduce((a: number, v: any) => a + Number(v.scanned || 0), 0);
  console.log(`扫描 ${totalScanned} 条 · 删除 ${totalDeleted} 条 · 告警 ${warnings.length} 条`);
  if (warnings.length) console.log('· 告警：\n  ' + warnings.join('\n  '));

  const detail = `按真实后端补删 ${TARGET_EMAIL} 释放后 DNS 残留：扫描 ${totalScanned} 条、删除 ${totalDeleted} 条`
    + ` · ${roots.length} 个后缀 · 跳过已重新注册 ${liveSet.size} 个`;
  await query(`INSERT INTO audit_log (user_id, action, target, detail, created_at)`
    + ` VALUES (NULL,'z130.provider_dns_purge','${TARGET_EMAIL}','${detail.replace(/'/g, "''")}',${nowMs()})`);
  const report = {
    at: stamp(), target: TARGET_EMAIL, releasedAt,
    targetFqdns: fqdns.length, cleanable: stale.size, skippedReRegistered: [...liveSet],
    credentials: { spaceship: !!(spCfg.key && spCfg.secret), anyns: !!anynsToken },
    roots: perRoot, anynsZoneHints: hints.size, anynsZones: diag,
    totalScanned, totalDeleted, warnings,
    db: DB_NAME, dbId: DB_ID,
  };
  await query(`INSERT INTO settings (key,value) VALUES('${MARKER_KEY}','${JSON.stringify(report).replace(/'/g, "''")}')`
    + ` ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
  const summary = [
    '### Z.130 后端 DNS 残留清理报告', '',
    `- 目标 \`${TARGET_EMAIL}\` · ${roots.length} 个后缀 · 可清理 ${stale.size} 个名字`,
    `- 扫描 ${totalScanned} 条、删除 ${totalDeleted} 条 · 告警 ${warnings.length} 条`,
    '', '> 只删完整记录名精确命中 Z.122 释放清单的条目；凭据不落日志与报告。',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  await pushReport(report);
  console.log('✔ Z.130 执行完毕');
}
main().catch((e) => { console.error('✘ Z.130 执行失败：' + (e?.message || e)); process.exit(1); });
