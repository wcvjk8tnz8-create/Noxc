import { matchRoot } from '../lib/roots.js';
import { dnsUnlimited } from '../lib/aiReview.js';
import { dnsPauseConfig, dnsPauseBlockMessage } from '../lib/dnsPause.js';

/**
 * 合作方域名（fj.kg / awa.bz / 3fmc / mikufans …）的 DNS 由对方托管。
 * 六个写端点现在统一走 dnsBackend()：本站 Worker 带 Bearer 调对方
 * /api/noxc/dns/records 的 create / update / delete，本地只留镜像记录；
 * 「DNS 记录」页 GET 时会从对方拉一次权威列表同步镜像（失败则保留本地）。
 *
 * 取某条子域名所属的根域名，用于选择对应的 Cloudflare Zone。
 * 优先用库里的 root_domain 列，缺失时从 fqdn 反推。
 */
function rootOf(c, sub) {
  if (!sub) return '';
  return String(sub.root_domain || matchRoot(c.env, sub.fqdn)?.domain || '').trim();
}
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import { buildRecord, resolveHost, RECORD_TYPES, VERIFY_PRESETS, formatDisplay } from '../lib/records.js';
import { cfCreate, cfUpdate, cfDelete, cfSoa, cfErrorMessage } from '../lib/cf.js';
import { loadSubdomain } from './subdomains.js';
import { partnerDnsManaged, partnerDnsWrite, partnerDnsRead } from '../lib/partnerApi.js';

const app = new Hono();
const MAX_RECORDS_PER_SUBDOMAIN = 50;

async function loadRecord(c, id) {
  const rec = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(id).first();
  if (!rec) return { error: '记录不存在' };
  const sub = await c.env.DB.prepare('SELECT * FROM subdomains WHERE id = ?').bind(rec.subdomain_id).first();
  if (!sub) return { error: '记录不存在' };
  const u = c.get('user');
  if (sub.user_id !== u.id && u.role !== 'admin') return { error: '无权操作该记录' };
  return { rec, sub };
}

function requireActive(sub) {
  if (sub.status === 'pending') return '子域名仍在审核中，审核通过后才能添加 DNS 记录';
  if (sub.status === 'rejected') return '子域名申请已被驳回';
  if (sub.status === 'suspended') return '子域名已被停用，无法操作 DNS 记录';
  return null;
}

/**
 * 「暂停解析」写闸门：根域名迁移至 AnyNS 期间，普通用户不能增删改 DNS 记录，
 * 避免记录一边写进旧后端、一边迁走造成两边不一致。管理员豁免——迁移记录
 * 正是由管理员用站点级 ANYNS_API_TOKEN 补进根域名 zone 的。
 * 读取（列表 / 详情 / WHOIS）不受影响。
 */
async function dnsWriteBlock(c, sub) {
  const u = c.get('user');
  try {
    const cfg = await dnsPauseConfig(c.env);
    return dnsPauseBlockMessage(sub.root_domain || sub.fqdn, cfg, u?.role === 'admin');
  } catch { return ''; }
}

/**
 * 统一 DNS 后端：本站自有域名仍走 Cloudflare / Spaceship；
 * **合作方域名由本站 Worker 带 Bearer 直接调对方 /api/noxc/dns/records**，
 * 用户在 Noxc 的「DNS 记录」页就能增删改，不再被拦去对方控制台。
 * 返回形状与 cfCreate / cfUpdate / cfDelete 一致（ok / result.id / message），
 * 所以下面六个写端点的原有校验、幂等、审计一行都不用改。
 */
async function dnsBackend(c: any, info: any, sub: any,
  action: 'create' | 'update' | 'delete', payload: any, remoteId = '') {
  if (!info) {
    const root = rootOf(c, sub);
    if (action === 'create') return cfCreate(c.env, payload, root);
    if (action === 'update') return cfUpdate(c.env, remoteId, payload, root);
    return cfDelete(c.env, remoteId, root);
  }
  const record = action === 'delete' ? undefined : {
    name: String(payload.name || ''),
    type: String(payload.type || '').toUpperCase(),
    content: String(payload.content ?? payload.value ?? ''),
    ttl: Number(payload.ttl ?? 1),
    ...(payload.priority !== undefined && payload.priority !== null
      ? { priority: Number(payload.priority) } : {}),
  };
  const w = await partnerDnsWrite(c.env, info, action, record as any,
    action === 'create' ? undefined : remoteId);
  if (!w.ok) {
    return {
      ok: false, message: `合作方 DNS 写入失败：${w.message}`,
      code: w.code, partnerDnsFailed: true, partnerCode: w.code,
      result: null, errors: [] as any[],
    };
  }
  /* 对方返回更新后的完整 records[]：挑出刚写入那条作为远端 id，
     后续 PATCH / DELETE 才拿得到正确的对象。找不到时回退旧 id。 */
  let picked = '';
  const hit = w.records.find((x: any) =>
    String(x.name || '') === String(record?.name || '')
    && String(x.type || '').toUpperCase() === String(record?.type || '').toUpperCase()
    && String(x.content ?? x.value ?? '') === String(record?.content || ''));
  if (hit && hit.id !== undefined && hit.id !== null) picked = String(hit.id);
  return {
    ok: true, records: w.records, result: { id: picked || remoteId || '' },
    message: '', errors: [], partnerDnsWritten: true,
  };
}

/** 打开「DNS 记录」页时把对方控制台里改过的记录同步回本地镜像。
 *  只在**真的拿到 records 数组**时才覆盖；对方 503 / 限流 / 非 JSON
 *  一律原样保留本地镜像，绝不因一次失败把列表清空。 */
async function syncPartnerRecords(env: any, subdomainId: number, info: any) {
  const r = await partnerDnsRead(env, info);
  if (!r.ok || !Array.isArray(r.records)) return false;
  const fqdn = String(info.partnerFqdn || '');
  await env.DB.prepare(
    'DELETE FROM dns_records WHERE subdomain_id = ? AND IFNULL(verify_lock,0) = 0'
  ).bind(subdomainId).run();
  for (const x of r.records) {
    const name = String(x.name || '');
    const type = String(x.type || '').toUpperCase();
    if (!name || !type) continue;
    const host = name === fqdn ? '@'
      : (fqdn && name.endsWith('.' + fqdn) ? name.slice(0, -(fqdn.length + 1)) : name);
    const ts = now();
    await env.DB.prepare(
      `INSERT INTO dns_records
       (subdomain_id, cf_record_id, type, host, name, content, data, ttl, proxied, priority,
        comment, verify_lock, verify_preset, locked_at, locked_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      subdomainId, x.id !== undefined && x.id !== null ? String(x.id) : '',
      type, host, name, String(x.content ?? x.value ?? ''), null,
      Number(x.ttl ?? 1), 0,
      x.priority !== undefined && x.priority !== null ? Number(x.priority) : null,
      'Zerexa DNS 托管（经 Noxc API 同步）', 0, null, null, null, ts, ts,
    ).run();
  }
  return true;
}

function shape(r) {
  return {
    id: r.id,
    subdomain_id: r.subdomain_id,
    type: r.type,
    host: r.host,
    name: r.name,
    content: r.content,
    data: typeof r.data === 'string' && r.data ? JSON.parse(r.data) : r.data,
    ttl: r.ttl,
    proxied: !!r.proxied,
    priority: r.priority,
    comment: r.comment,
    verify_lock: !!r.verify_lock,
    verify_preset: r.verify_preset,
    locked_at: r.locked_at,
    cf_record_id: r.cf_record_id,
    created_at: r.created_at,
    updated_at: r.updated_at,
    display: formatDisplay(r),
  };
}

// ---------- 列表 ----------
app.get('/subdomains/:id/records', async (c) => {
  const id = Number(c.req.param('id'));
  const { row, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, id);
  if (pInfo) {
    try { await syncPartnerRecords(c.env, id, pInfo); } catch { /* 对方失败保留本地镜像 */ }
  }
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY verify_lock DESC, type, host, id'
  )
    .bind(id)
    .all();
  return ok(c, { records: results.map(shape) });
});

// ---------- 添加记录 ----------
app.post('/subdomains/:id/records', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const { row: sub, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, id);
  const block = requireActive(sub);
  if (block) return fail(c, block, 403);
  const pauseBlock = await dnsWriteBlock(c, sub);
  if (pauseBlock) return fail(c, pauseBlock, 403);

  const body = await c.req.json().catch(() => ({}));
  const type = String(body.type || '').toUpperCase();
  if (!RECORD_TYPES[type]) return fail(c, '不支持的记录类型');

  // 按根域名豁免：dns_unlimited_roots 里列出的根域名（默认 v-1.top）不限记录数。
  // 读配置失败时按「不豁免」处理，保持原有安全上限。
  let unlimited = false;
  try { unlimited = await dnsUnlimited(c.env, rootOf(c, sub)); } catch { /* 回落原限制 */ }
  if (!unlimited) {
    const cnt = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM dns_records WHERE subdomain_id = ?').bind(id).first();
    if ((cnt?.n || 0) >= MAX_RECORDS_PER_SUBDOMAIN)
      return fail(c, `单个子域名最多 ${MAX_RECORDS_PER_SUBDOMAIN} 条记录`);
  }

  const hostRes = resolveHost(body.host, sub.fqdn, sub.label);
  if (!hostRes.ok) return fail(c, hostRes.error);

  const built = buildRecord(type, body, sub.fqdn);
  if (!built.ok) return fail(c, built.error);

  // 该记录名是否已被根域名验证锁占用
  const locked = await c.env.DB.prepare(
    'SELECT id FROM dns_records WHERE name = ? AND type = ? AND verify_lock = 1'
  )
    .bind(hostRes.name, type)
    .first();
  if (locked) return fail(c, '该记录正在被「根域名验证」占用，请先完成认证并解除锁定');

  /* 幂等：同名 / 同类型 / 同值的记录已经存在时直接返回它，不再往 Cloudflare
     写第二条。以前「站点慢 → 用户连点保存」会在列表里留下两条一模一样的
     AAAA @ 记录（用户反馈过：切了域名下拉以为换了域名，再添加又写回原域名）。
     只拦「完全相同」，同类型不同值仍是合法的多条记录（如多个 AAAA）。 */
  const dup = await c.env.DB.prepare(
    `SELECT * FROM dns_records
     WHERE subdomain_id = ? AND name = ? AND type = ? AND content = ?
       AND IFNULL(data, '') = ?
     LIMIT 1`
  )
    .bind(id, hostRes.name, type, built.content || '', built.data ? JSON.stringify(built.data) : '')
    .first();
  if (dup) return ok(c, { record: shape(dup), duplicate: true });

  const payload = { ...built.payload, name: hostRes.name };
  const cf = await dnsBackend(c, pInfo, sub, 'create', payload);
  if (!cf.ok) return fail(c, `DNS 写入失败：${cfErrorMessage(cf)}`, 502,
    { cf: cf.errors, partnerDnsFailed: !!cf.partnerDnsFailed, partnerCode: cf.code || '' });

  const res = await c.env.DB.prepare(
    `INSERT INTO dns_records
     (subdomain_id, cf_record_id, type, host, name, content, data, ttl, proxied, priority, comment,
      verify_lock, verify_preset, locked_at, locked_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      id,
      cf.result.id,
      type,
      hostRes.host,
      hostRes.name,
      built.content || '',
      built.data ? JSON.stringify(built.data) : null,
      built.ttl,
      built.proxied,
      built.priority,
      body.comment ? String(body.comment).slice(0, 200) : null,
      0,
      null,
      null,
      null,
      now(),
      now()
    )
    .run();

  await audit(c, u.id, 'record.create', hostRes.name, `${type} ${built.display}`);
  const rec = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(res.meta?.last_row_id).first();
  return ok(c, { record: shape(rec) }, 201);
});

// ---------- 编辑记录 ----------
app.patch('/records/:id', async (c) => {
  const u = c.get('user');
  const rid = Number(c.req.param('id'));
  const { rec, sub, error } = await loadRecord(c, rid);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, Number(rec.subdomain_id));
  if (rec.verify_lock) return fail(c, '该记录已被「根域名验证」锁定，请先点击“确认认证完成”解除锁定', 403);
  const block = requireActive(sub);
  if (block) return fail(c, block, 403);
  const pauseBlock = await dnsWriteBlock(c, sub);
  if (pauseBlock) return fail(c, pauseBlock, 403);

  const body = await c.req.json().catch(() => ({}));
  const type = String(body.type || rec.type).toUpperCase();
  if (!RECORD_TYPES[type]) return fail(c, '不支持的记录类型');

  const hostRes = resolveHost(body.host ?? rec.host, sub.fqdn, sub.label);
  if (!hostRes.ok) return fail(c, hostRes.error);

  const built = buildRecord(type, body.content !== undefined ? body : { ...body, content: body.content ?? rec.content }, sub.fqdn);
  if (!built.ok) return fail(c, built.error);

  const locked = await c.env.DB.prepare(
    'SELECT id FROM dns_records WHERE name = ? AND type = ? AND verify_lock = 1 AND id != ?'
  )
    .bind(hostRes.name, type, rid)
    .first();
  if (locked) return fail(c, '目标记录名正在被「根域名验证」占用');

  const payload = { ...built.payload, name: hostRes.name };
  const cf = await dnsBackend(c, pInfo, sub, 'update', payload, String(rec.cf_record_id || ''));
  if (!cf.ok) return fail(c, `DNS 更新失败：${cfErrorMessage(cf)}`, 502,
    { cf: cf.errors, partnerDnsFailed: !!cf.partnerDnsFailed, partnerCode: cf.code || '' });

  // Spaceship 后端的记录 id 内含「域名 + 记录内容」，改值后 id 会变，
  // 必须写回数据库，否则下次删除会拿旧对象去删、删不掉。
  const newRemoteId = cf.result?.id && cf.result.id !== rec.cf_record_id ? cf.result.id : null;
  await c.env.DB.prepare(
    `UPDATE dns_records SET type=?, host=?, name=?, content=?, data=?, ttl=?, proxied=?, priority=?, comment=?, updated_at=?, cf_record_id=?
     WHERE id=?`
  )
    .bind(
      type,
      hostRes.host,
      hostRes.name,
      built.content || '',
      built.data ? JSON.stringify(built.data) : null,
      built.ttl,
      built.proxied,
      built.priority,
      body.comment !== undefined ? String(body.comment).slice(0, 200) : rec.comment,
      now(),
      newRemoteId || rec.cf_record_id,
      rid
    )
    .run();

  await audit(c, u.id, 'record.update', hostRes.name, `${type} ${built.display}`);
  const fresh = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(rid).first();
  return ok(c, { record: shape(fresh) });
});

// ---------- 删除记录 ----------
app.delete('/records/:id', async (c) => {
  const u = c.get('user');
  const rid = Number(c.req.param('id'));
  const { rec, sub, error } = await loadRecord(c, rid);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, Number(rec.subdomain_id));
  if (rec.verify_lock) return fail(c, '该记录已被「根域名验证」锁定，请先点击“确认认证完成”解除锁定', 403);
  const block = requireActive(sub);
  if (block && sub.status !== 'rejected') return fail(c, block, 403);
  const pauseBlock = await dnsWriteBlock(c, sub);
  if (pauseBlock) return fail(c, pauseBlock, 403);

  const cf = await dnsBackend(c, pInfo, sub, 'delete', {}, String(rec.cf_record_id || ''));
  if (!cf.ok) return fail(c, `DNS 删除失败：${cfErrorMessage(cf)}`, 502,
    { cf: cf.errors, partnerDnsFailed: !!cf.partnerDnsFailed, partnerCode: cf.code || '' });
  await c.env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(rid).run();
  await audit(c, u.id, 'record.delete', rec.name, `${rec.type}`);
  return ok(c, {});
});

// ---------- 根域名验证：创建锁定 TXT ----------
app.post('/subdomains/:id/verify', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const { row: sub, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, id);
  const block = requireActive(sub);
  if (block) return fail(c, block, 403);
  const pauseBlock = await dnsWriteBlock(c, sub);
  if (pauseBlock) return fail(c, pauseBlock, 403);

  const body = await c.req.json().catch(() => ({}));
  const presetKey = String(body.preset || 'custom');
  const preset = VERIFY_PRESETS.find((p) => p.key === presetKey);
  let host = String(body.host || (preset ? preset.host : '')).trim().toLowerCase().replace(/\.+$/, '');
  const value = String(body.value || '').trim();

  if (!host) return fail(c, '请填写验证记录的主机名（如 _vercel）');
  if (!value) return fail(c, '请粘贴平台给出的验证值');
  if (value.length > 2048) return fail(c, '验证值过长');

  // 作用域：root = 该域名所属的根（_vercel.noxc.uk），sub = 当前域名
  const scope = String(body.scope || 'root') === 'sub' ? 'sub' : 'root';
  /* ★ 合作方镜像域名（fujian.fj.kg）：根域 fj.kg 由 Zerexa 管理，用户没资格
     往 _vercel.fj.kg 写记录，对方也不会接受不属于该 fqdn 的记录名。
     旧前端把全局 ROOT_DOMAIN=meoy.top 当根显示，点「根域名」会提交 root，
     服务端必须挡住并说清原因，而不是把一条管不了的记录写出去。 */
  if (scope === 'root' && pInfo) {
    const partnerRoot = String(sub.root_domain || '').trim();
    return fail(c,
      `该域名由合作方托管${partnerRoot ? `（根域 ${partnerRoot} 不在你名下）` : ''}，无法验证根域名所有权；请选择「本域名」，记录会写在 _vercel.${sub.fqdn} 下`,
      400, { partnerRootScope: true });
  }
  // 多根域名：用该子域名所属的根域名（而非全局默认），否则会把记录写到错误的 zone
  const rootDomain = String(sub.root_domain || matchRoot(c.env, sub.fqdn)?.domain || '')
    .toLowerCase().replace(/\.+$/, '');
  if (scope === 'root' && !rootDomain) return fail(c, '未配置根域名，无法在根域名下写入验证记录');
  const base = scope === 'root' ? rootDomain : sub.fqdn;
  const baseLabel = scope === 'root' ? '' : sub.label;

  const hostRes = resolveHost(host, base, baseLabel);
  if (!hostRes.ok) return fail(c, hostRes.error);
  // 根域名作用域下不允许直接占用根域名本身（@ / 空）
  if (scope === 'root' && hostRes.host === '@') return fail(c, '根域名验证请填写具体主机名，如 _vercel');
  /* 根作用域只能写单标签下划线验证名（_vercel / _acme-challenge 等）：
     任意 host 会把锁定 TXT 写到他人子域名下（如 alice / _acme-challenge.alice），
     受害者删不掉且被 verify_lock 阻断。 */
  const presetHosts = new Set(VERIFY_PRESETS.map((p) => p.host).filter(Boolean));
  if (scope === 'root' && !/^_[a-z0-9][a-z0-9-]*$/.test(hostRes.host) && !presetHosts.has(hostRes.host)) {
    return fail(c, '根域名验证的主机名只能是单标签验证名，如 _vercel、_acme-challenge');
  }

  // 同一记录名上已存在锁定的验证记录 → 拒绝抢占
  const locked = await c.env.DB.prepare(
    'SELECT * FROM dns_records WHERE name = ? AND type = ? AND verify_lock = 1'
  )
    .bind(hostRes.name, 'TXT')
    .first();
  if (locked) {
    const owner = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(locked.locked_by).first();
    return fail(
      c,
      `该验证记录已被占用（${hostRes.name}），请先由发起者点击“确认认证完成”，或联系管理员强制解锁。发起人：${owner?.email || '未知'}`,
      409
    );
  }

  const cf = await dnsBackend(c, pInfo, sub, 'create', {
    type: 'TXT', name: hostRes.name, content: value, ttl: 1,
    comment: 'root-domain verification (locked)',
  });
  if (!cf.ok) return fail(c, `DNS 写入失败：${cfErrorMessage(cf)}`, 502,
    { cf: cf.errors, partnerDnsFailed: !!cf.partnerDnsFailed, partnerCode: cf.code || '' });

  const res = await c.env.DB.prepare(
    `INSERT INTO dns_records
     (subdomain_id, cf_record_id, type, host, name, content, data, ttl, proxied, priority, comment,
      verify_lock, verify_preset, locked_at, locked_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      id,
      cf.result.id,
      'TXT',
      hostRes.host,
      hostRes.name,
      value,
      null,
      1,
      0,
      null,
      `根域名验证：${preset ? preset.label : '自定义'}（${scope === 'root' ? '根域名' : '子域名'}）`,
      1,
      presetKey,
      now(),
      u.id,
      now(),
      now()
    )
    .run();

  await audit(c, u.id, 'verify.start', hostRes.name, `${presetKey} scope=${scope}`);
  const rec = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(res.meta?.last_row_id).first();
  return ok(c, { record: shape(rec) }, 201);
});

// ---------- 确认认证完成：唯一解锁入口 ----------
app.post('/records/:id/verify-confirm', async (c) => {
  const u = c.get('user');
  const rid = Number(c.req.param('id'));
  const { rec, sub, error } = await loadRecord(c, rid);
  if (error) return fail(c, error, 404);
  const pInfo = await partnerDnsManaged(c.env, Number(rec.subdomain_id));
  if (!rec.verify_lock) return fail(c, '该记录未被锁定');
  const pauseBlock = await dnsWriteBlock(c, sub);
  if (pauseBlock) return fail(c, pauseBlock, 403);

  const body = await c.req.json().catch(() => ({}));
  const keep = Boolean(body.keep);

  if (!keep) {
    const cf = await dnsBackend(c, pInfo, sub, 'delete', {}, String(rec.cf_record_id || ''));
    if (!cf.ok) return fail(c, `DNS 删除失败：${cfErrorMessage(cf)}`, 502,
      { cf: cf.errors, partnerDnsFailed: !!cf.partnerDnsFailed, partnerCode: cf.code || '' });
    await c.env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(rid).run();
  } else {
    await c.env.DB.prepare(
      'UPDATE dns_records SET verify_lock = 0, locked_at = NULL, locked_by = NULL, comment = ?, updated_at = ? WHERE id = ?'
    )
      .bind('根域名验证已完成（已解除锁定）', now(), rid)
      .run();
  }
  await audit(c, u.id, 'verify.confirm', rec.name, keep ? '保留记录' : '删除记录并释放占位');
  return ok(c, { released: !keep });
});

// ---------- 管理员强制解锁 ----------
app.post('/records/:id/force-unlock', async (c) => {
  const u = c.get('user');
  if (u.role !== 'admin') return fail(c, '需要管理员权限', 403);
  const rid = Number(c.req.param('id'));
  const rec = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(rid).first();
  if (!rec) return fail(c, '记录不存在', 404);
  const pInfo = await partnerDnsManaged(c.env, Number(rec.subdomain_id));
  const body = await c.req.json().catch(() => ({}));
  if (body.delete !== false) {
    const owner = await c.env.DB.prepare('SELECT root_domain, fqdn FROM subdomains WHERE id = ?').bind(rec.subdomain_id).first();
    await dnsBackend(c, pInfo, owner, 'delete', {}, String(rec.cf_record_id || ''));
    await c.env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(rid).run();
  } else {
    await c.env.DB.prepare(
      'UPDATE dns_records SET verify_lock = 0, locked_at = NULL, locked_by = NULL, updated_at = ? WHERE id = ?'
    )
      .bind(now(), rid)
      .run();
  }
  await audit(c, u.id, 'verify.force_unlock', rec.name, body.reason || '');
  return ok(c, {});
});

// ---------- 区域 SOA（只读） ----------
app.get('/soa', async (c) => {
  const res = await cfSoa(c.env);
  if (!res.ok) return fail(c, cfErrorMessage(res), 502);
  const list = Array.isArray(res.result) ? res.result : [];
  return ok(c, { soa: list[0] || null, note: 'Cloudflare 不允许通过 API 新增或修改区域 SOA 记录，此处仅可查看系统自动生成的 SOA 信息。' });
});

export default app;
