/**
 * Z.129 · 一次性运维：补删 een@muse.ai 释放后残留的 DNS 记录（2026-12-25）
 *
 * 站长反馈：「你没有删除 een@muse.ai 的 dns 记录」。
 * Z.122 的封禁/释放脚本只在**首次执行**时清远端记录，而且远端 purge 只按
 * 32 位 cf_record_id 精确删；一旦首次那轮有漏（id 不是 CF 格式、zone 查不到、
 * 记录由别处建、或脚本因 marker 被截断而进入 restoredFromAudit 只读分支），
 * 残留就再也不会被清 —— 幂等锁会挡住所有后续部署。报告里 DNS 59 条是
 * **当时查到的条数**，不是「已删干净」的凭证。
 *
 * 本脚本补上这一层，只读审计日志重建目标清单，再按名字 + 时间清残留：
 *   1. 从 audit_log 的 z122.ban_release 最新一条 detail 解析 60 个 fqdn 与
 *      释放时刻（created_at），目标邮箱必须等于 TARGET_EMAIL，否则拒绝执行；
 *   2. D1 侧：删 name 命中清单、且 subdomain_id 已不存在的**孤儿** dns_records；
 *      当前 subdomains 里仍存在同名 fqdn（已被别人重新注册）的一律跳过；
 *   3. CF 侧：按 root 找 zone，列全部 dns_records，只删 name 精确命中清单、
 *      created_on 早于释放时刻、且该 fqdn 当前未被重新注册的记录；
 *   4. 幂等锁 settings.z129_orphan_dns_cleanup_v2，重复部署只打印已执行；
 *      v2：先分页列一遍账号可见 Zone 再按名字匹配（原版只查 ?name=，
 *      token 缺 Zone:Read 时 result 恒为空，会把权限问题误报成「没有 Zone」），
 *      并把用户状态 / 名下域名 / 命中清单的任何 DNS 行一起写进报告兜底核对；
 *      v3：直接复用站点**已配置**的 Zone ID（D1 settings.cf_zone_ids_extra、
 *      env CF_ZONE_IDS / CF_ZONE_ID），按 id 直连 /zones/{id}/dns_records，
 *      不再依赖 GET /zones?name=（需要 Zone:Read，且这些 Zone 不在
 *      deploy token 的可见清单里，正是前两轮「找不到 Zone」的原因）；
 *   5. 审计 + GITHUB_STEP_SUMMARY + ops/z129-orphan-dns-cleanup.json 三处留痕。
 *
 * 安全护栏：绝不按前缀/模糊匹配；fqdn 严格白名单后才拼进 SQL；只删孤儿行与
 * 早于释放时刻的 CF 记录；任何单条失败只记 warning，不中断也不误伤别人。
 *
 * 运行（CI 里由 deploy.yml 一次性步骤调用）：
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx tsx scripts/z129-orphan-dns-cleanup.ts
 */
import fs from 'node:fs';

const TARGET_EMAIL = 'een@muse.ai';
const MARKER_KEY = 'z129_orphan_dns_cleanup_v3';
const REPORT_PATH = 'ops/z129-orphan-dns-cleanup.json';
const BASE = process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4';
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_AUTH_TOKEN || '';
const DB_NAME = process.env.D1_DATABASE_NAME || 'subdomain-hub-db';
let DB_ID = String(process.env.D1_DATABASE_ID || '').trim();

const nowMs = () => Date.now();
const stamp = () => new Date(nowMs() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) + ' CST';
const FQDN_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

async function cf(path: string, method = 'GET', body?: any): Promise<any> {
  const r = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any = {};
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  if (!r.ok || json.success === false) {
    const msg = (json.errors || []).map((e: any) => e.message || e.code).join('; ') || `HTTP ${r.status}`;
    throw new Error(`${method} ${path} → ${msg}`);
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

/** 从 Z.122 审计 detail 重建目标清单（不写死 60 个名字，避免抄错） */
function parseTarget(detail: string): string[] {
  const m = /释放\s*(\d+)\s*个域名[：:]\s*([^·]+)/.exec(String(detail || ''));
  if (!m) return [];
  const out = m[2].split(/[、,，\s]+/).map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 4 && s.length <= 253 && s.includes('.') && FQDN_RE.test(s));
  return [...new Set(out)].slice(0, 200);
}
const sqlIn = (list: string[]) => list.map((s) => `'${s}'`).join(',');

/** 根域名 = 去掉第一段（与本项目多后缀口径一致） */
const rootOf = (fqdn: string) => fqdn.split('.').slice(1).join('.');

/** 站点自己配置的 root → Zone ID（与 cf.ts / rootStore.ts 同一份格式）。
    deploy token 没有 Zone:Read 也能按 id 直连 dns_records 读写。 */
async function configuredZones(): Promise<{ map: Map<string, string>; sources: string[]; backends: Record<string, string> }> {
  const map = new Map<string, string>();
  const sources: string[] = [];
  const backends: Record<string, string> = {};
  const put = (raw: unknown, label: string) => {
    let added = 0;
    for (const seg of String(raw || '').split(/[,\s]+/)) {
      const i = String(seg || '').search(/[:=]/);
      if (i <= 0) continue;
      const d = seg.slice(0, i).trim().toLowerCase();
      const id = seg.slice(i + 1).trim();
      if (d && id && !map.has(d) && /^[a-f0-9]{32}$/i.test(id)) { map.set(d, id); added++; }
    }
    if (added) sources.push(`${label}:${added}`);
  };
  const rows = await query(`SELECT key, value FROM settings WHERE key IN
    ('cf_zone_ids_extra','root_dns_backends')`).catch(() => [] as any[]);
  const m = Object.fromEntries((rows || []).map((r: any) => [String(r.key), String(r.value || '')]));
  put(m.cf_zone_ids_extra, 'settings.cf_zone_ids_extra');
  for (const seg of String(m.root_dns_backends || '').split(/[,\s]+/)) {
    const i = seg.search(/[:=]/); if (i <= 0) continue;
    backends[seg.slice(0, i).trim().toLowerCase()] = seg.slice(i + 1).trim().toLowerCase();
  }
  put(process.env.CF_ZONE_IDS, 'vars.CF_ZONE_IDS');
  const fallback = String(process.env.CF_ZONE_ID || '').trim();
  const root = String(process.env.ROOT_DOMAIN || 'meoy.top').trim().toLowerCase();
  if (/^[a-f0-9]{32}$/i.test(fallback) && !map.has(root)) { map.set(root, fallback); sources.push('secrets.CF_ZONE_ID'); }
  return { map, sources, backends };
}

/** 分页列账号可见 Zone：能列出来说明 token 有 Zone:Read，否则就是权限问题。 */
async function visibleZones(): Promise<{ names: string[]; ids: Map<string, string>; warnings: string[] }> {
  const ids = new Map<string, string>();
  const warnings: string[] = [];
  for (let page = 1; page <= 10; page++) {
    try {
      const rows = await cf(`/zones?per_page=50&page=${page}`);
      if (!Array.isArray(rows) || !rows.length) break;
      for (const z of rows) {
        const name = String(z?.name || '').toLowerCase();
        if (name && z?.id) ids.set(name, String(z.id));
      }
      if (rows.length < 50) break;
    } catch (e: any) { warnings.push(`列 Zone 清单失败：${e.message}`); break; }
  }
  return { names: [...ids.keys()], ids, warnings };
}

async function pushReport(report: any): Promise<void> {
  const gh = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!gh || !repo) return;
  const api = (method = 'GET', body?: any) => fetch(
    `https://api.github.com/repos/${repo}/contents/${REPORT_PATH}` + (method === 'GET' ? `?_=${Date.now()}` : ''),
    { method, headers: { Authorization: `Bearer ${gh}`, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'User-Agent': 'noxc-z129' },
      body: body === undefined ? undefined : JSON.stringify(body) },
  );
  try {
    const text = JSON.stringify(report, null, 2) + '\n';
    const cur = await api();
    let sha: string | undefined;
    if (cur.status === 200) {
      const d: any = await cur.json();
      sha = d.sha;
      const old = Buffer.from(String(d.content || '').replace(/\s/g, ''), 'base64').toString('utf8');
      if (old === text) { console.log('· 报告已存在且内容一致，跳过写入'); return; }
    }
    const put = await api('PUT', {
      message: `ops: Z.129 残留 DNS 记录清理报告 [skip ci]`,
      content: Buffer.from(text).toString('base64'),
      ...(sha ? { sha } : {}),
    });
    if (put.status === 200 || put.status === 201) console.log(`✔ 报告已写入仓库 ${REPORT_PATH}`);
    else console.log(`· 报告写入返回 ${put.status}：` + (await put.text()).slice(0, 300));
  } catch (e: any) { console.log('· 报告写入失败（不影响执行）：' + e.message); }
}

async function main(): Promise<void> {
  await resolveDb();
  console.log(`Z.129 残留 DNS 清理 · 目标 ${TARGET_EMAIL} · D1 ${DB_NAME} (${DB_ID}) · ${stamp()}`);

  const marker = await query(`SELECT value FROM settings WHERE key='${MARKER_KEY}'`);
  if (marker.length) {
    console.log('✔ 已执行过，本次跳过：' + String(marker[0].value || '').slice(0, 400));
    let past: any = null;
    try { past = JSON.parse(String(marker[0].value || '')); } catch { /* marker 被截断 */ }
    if (past) await pushReport(past);
    return;
  }

  const logs = await query(
    `SELECT target, detail, created_at FROM audit_log WHERE action='z122.ban_release' ORDER BY id DESC LIMIT 1`);
  if (!logs.length) throw new Error('找不到 Z.122 封禁释放审计，拒绝凭猜测删除');
  const log = logs[0];
  if (String(log.target || '').toLowerCase() !== TARGET_EMAIL) {
    throw new Error(`审计目标不是 ${TARGET_EMAIL}，拒绝执行`);
  }
  const releasedAt = Number(log.created_at || 0);
  if (!Number.isFinite(releasedAt) || releasedAt <= 0) throw new Error('释放时刻缺失，拒绝执行（时间护栏不可绕过）');
  const fqdns = parseTarget(String(log.detail || ''));
  if (!fqdns.length) throw new Error('无法从审计日志重建域名清单，拒绝执行');
  console.log(`审计 #${releasedAt} · 目标域名 ${fqdns.length} 个（${fqdns.slice(0, 5).join('、')}…）`);

  const warnings: string[] = [];
  /* 当前仍存在的同名 fqdn = 释放后已被别人重新注册，一律不碰 */
  const live = await query(`SELECT fqdn FROM subdomains WHERE fqdn IN (${sqlIn(fqdns)})`);
  const liveSet = new Set((live || []).map((r: any) => String(r.fqdn || '').toLowerCase()));
  const stale = fqdns.filter((f) => !liveSet.has(f));
  if (liveSet.size) console.log(`· 跳过已被重新注册的 ${liveSet.size} 个同名域名：` + [...liveSet].join('、'));

  /* ① D1 孤儿记录：name 命中清单 + subdomain_id 已不存在 */
  let localRemoved = 0;
  if (stale.length) {
    const orphans = await query(
      `SELECT id, name, cf_record_id FROM dns_records WHERE name IN (${sqlIn(stale)})`
      + ` AND subdomain_id NOT IN (SELECT id FROM subdomains)`);
    console.log(`D1 孤儿 DNS 记录 ${orphans.length} 条`);
    if (orphans.length) {
      const del = await query(
        `DELETE FROM dns_records WHERE name IN (${sqlIn(stale)})`
        + ` AND subdomain_id NOT IN (SELECT id FROM subdomains)`);
      /* D1 REST 的 DELETE 不回行数：以删除后复查为准 */
      const left = await query(
        `SELECT COUNT(*) AS n FROM dns_records WHERE name IN (${sqlIn(stale)})`
        + ` AND subdomain_id NOT IN (SELECT id FROM subdomains)`);
      localRemoved = orphans.length - Number(left?.[0]?.n || 0);
      if (Number(left?.[0]?.n || 0)) warnings.push(`D1 仍有 ${left[0].n} 条孤儿记录未删掉`);
      void del;
    }
  }

  /* ② CF 侧：按 root 找 zone，只删早于释放时刻的旧记录 */
  const cz = await configuredZones();
  console.log(`站点已配置 Zone ID ${cz.map.size} 个` + (cz.sources.length ? '（来源 ' + cz.sources.join('、') + '）' : ''));
  if (Object.keys(cz.backends).length) console.log('根域名后端：' + JSON.stringify(cz.backends));
  const vz = await visibleZones();
  warnings.push(...vz.warnings);
  console.log(`账号可见 Zone ${vz.names.length} 个` + (vz.names.length ? '：' + vz.names.join('、') : '（空 = token 无 Zone:Read 或本账号下没有 Zone）'));
  /* D1 真相核对：封禁状态、名下残留域名、命中清单的任何 DNS 行 */
  const urow = await query(`SELECT id,email,status FROM users WHERE lower(email)=lower('${TARGET_EMAIL}')`);
  const uid = Number(urow?.[0]?.id || 0);
  const d1Check = {
    user: urow?.[0] || null,
    domainsOfUser: uid ? Number((await query(`SELECT COUNT(*) AS n FROM subdomains WHERE user_id=${uid}`))?.[0]?.n || 0) : 0,
    dnsRowsMatchingTarget: stale.length
      ? Number((await query(`SELECT COUNT(*) AS n FROM dns_records WHERE name IN (${sqlIn(stale)})`))?.[0]?.n || 0) : 0,
    orphanDnsRows: stale.length
      ? Number((await query(`SELECT COUNT(*) AS n FROM dns_records WHERE name IN (${sqlIn(stale)})`
          + ` AND subdomain_id NOT IN (SELECT id FROM subdomains)`))?.[0]?.n || 0) : 0,
  };
  console.log('D1 核对：' + JSON.stringify(d1Check));

  let cfRemoved = 0; let cfScanned = 0;
  const roots = [...new Set(stale.map(rootOf))];
  const zoneLookup: Record<string, string> = {};
  for (const root of roots) {
    try {
      /* v3：站点已配的 Zone id 最可靠；其次账号可见清单；最后才试 ?name= */
      let zone = cz.map.get(root.toLowerCase()) || '';
      let via = zone ? 'configured-id' : '';
      if (!zone) { zone = vz.ids.get(root.toLowerCase()) || ''; if (zone) via = 'visible-list'; }
      if (!zone) {
        const zones = await cf(`/zones?name=${encodeURIComponent(root)}&per_page=1`);
        zone = String(zones?.[0]?.id || ''); if (zone) via = 'zone-lookup';
      }
      zoneLookup[root] = zone ? via : 'not-visible';
      if (!zone) {
        warnings.push(`找不到 ${root} 的 Zone ID（后端 ${cz.backends[root.toLowerCase()] || '未标注'}，已配置 ${cz.map.size} 个、可见 ${vz.names.length} 个），跳过该后缀的远端记录`);
        continue;
      }
      for (let page = 1; page <= 10; page++) {
        const rows = await cf(`/zones/${zone}/dns_records?per_page=100&page=${page}`);
        if (!Array.isArray(rows) || !rows.length) break;
        cfScanned += rows.length;
        for (const r of rows) {
          const name = String(r.name || '').toLowerCase();
          if (!stale.includes(name)) continue;
          const created = Date.parse(String(r.created_on || ''));
          /* 时间护栏：释放之后新建的同名记录属于新用户，绝不删 */
          if (!Number.isFinite(created) || created >= releasedAt) {
            warnings.push(`${name}: 记录创建于释放时刻之后（${r.created_on || '未知'}），跳过`);
            continue;
          }
          try {
            await cf(`/zones/${zone}/dns_records/${encodeURIComponent(String(r.id))}`, 'DELETE');
            cfRemoved++;
          } catch (e: any) {
            if (/404|81044|not found/i.test(String(e?.message))) continue;
            warnings.push(`${name}: ${e.message}`);
          }
        }
        if (rows.length < 100) break;
      }
    } catch (e: any) { warnings.push(`${root} → ${e.message}`); }
  }
  console.log(`CF 扫描 ${cfScanned} 条 · 删除 ${cfRemoved} 条 · D1 孤儿删除 ${localRemoved} 条`);
  if (warnings.length) console.log('· 告警：\n  ' + warnings.join('\n  '));

  const detail = `补删 ${TARGET_EMAIL} 释放后残留 DNS：D1 孤儿 ${localRemoved} 条 · CF 旧记录 ${cfRemoved} 条`
    + ` · 目标 ${fqdns.length} 个域名 · 跳过已重新注册 ${liveSet.size} 个`;
  await query(`INSERT INTO audit_log (user_id, action, target, detail, created_at)`
    + ` VALUES (NULL,'z129.orphan_dns_cleanup','${TARGET_EMAIL}','${detail.replace(/'/g, "''")}',${nowMs()})`);

  const report = {
    at: stamp(), target: TARGET_EMAIL, releasedAt,
    targetFqdns: fqdns.length, skippedReRegistered: [...liveSet],
    d1OrphansRemoved: localRemoved, cfScanned, cfRecordsRemoved: cfRemoved,
    visibleZones: vz.names, zoneLookup, configuredZoneSources: cz.sources,
    configuredRootBackends: cz.backends, d1Check,
    warnings, db: DB_NAME, dbId: DB_ID,
  };
  await query(`INSERT INTO settings (key,value) VALUES('${MARKER_KEY}','${JSON.stringify(report).replace(/'/g, "''")}')`
    + ` ON CONFLICT(key) DO UPDATE SET value=excluded.value`);

  const summary = [
    '### Z.129 残留 DNS 记录清理报告', '',
    `- 目标：\`${TARGET_EMAIL}\`，按 Z.122 审计重建 ${fqdns.length} 个域名`,
    `- D1 孤儿记录删除 ${localRemoved} 条 · CF 扫描 ${cfScanned} 条、删除 ${cfRemoved} 条`,
    `- 站点已配置 Zone ID ${cz.map.size} 个（${cz.sources.join('、') || '无'}） · 账号可见 Zone ${vz.names.length} 个`,
    `- 已重新注册而跳过 ${liveSet.size} 个 · 告警 ${warnings.length} 条`,
    '', '> 只删名字精确命中、且创建于释放时刻之前的记录；新用户同名记录一律不动。',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  await pushReport(report);
  console.log('✔ Z.129 执行完毕');
}

main().catch((e) => { console.error('✘ Z.129 执行失败：' + (e?.message || e)); process.exit(1); });
