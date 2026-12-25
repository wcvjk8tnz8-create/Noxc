/**
 * 第三方站点接入 · 两组路由
 *
 *  A. userKeyRoutes  —— /api/api-keys，需网页登录态（requireAuth 由 index.ts 挂）。
 *     **所有登录用户都能用**：首次打开自动发一把默认密钥，无需站长授权；
 *     明文存库，列表把 key 回给本人，之后随时能再复制。
 *  B. openApiRoutes  —— /api/open/v1，用 `Authorization: Bearer nk_...`。
 *     第三方站点服务器拿 key 调它，就能以该用户身份查 / 注册本站域名。
 *     注册直接复用 subdomains.ts 的 createDomainCore（同一套暂停 / 配额 /
 *     积分池 / NL 专售 / AI 审核 / 审计判定），不另开一条旁路。
 *
 * 安全：Bearer 校验只认 SHA-256 哈希；封禁 / 撤销 / 停用 key 立即失效；
 *       key 绑定用户，域名归属与扣分都算在该用户头上；CORS 只回显白名单
 *       命中的 Origin。明文列只在登录态的控制台列表里出现，且文档明确
 *       要求 key 只能放第三方站点的服务端。
 */
import { Hono } from 'hono';
import { ok, fail, audit } from '../lib/util.js';
import {
  ensureDefaultApiKey, listApiKeys, createApiKey, revokeApiKey,
  toggleApiKey, verifyApiKey, extractApiKey, apiCorsHeaders,
  API_KEY_SCOPES, requiredScopeFor, normalizeScopeInput,
} from '../lib/apiKeys.js';
import { checkGates } from '../middleware/gates.js';
import { defaultRoot, listRoots } from '../lib/roots.js';
import { partnerVisibleRoots, loadPartnerConfig } from '../lib/partnerApi.js';
import {
  createDomainCore, checkLabelFor, renewDomainCore, patchDomainCore,
  deleteDomainCore, loadSubdomain,
} from './subdomains.js';
import recordsRoutes from './records.js';
import delegationRoutes from './delegation.js';
import transferRoutes from './transfer.js';
import notificationRoutes from './notifications.js';
import ticketRoutes from './tickets.js';
import { userQuotaRequestRoutes } from './quotaRequests.js';

/* ───────────────── A. 所有登录用户自己的 API 控制台 ───────────────── */
export const userKeyRoutes = new Hono();

userKeyRoutes.get('/', async (c) => {
  const u = c.get('user');
  /* 自动发放：不用管理员点任何按钮，第一次进来就有一把能用的 key。
     已有任何 key（含已撤销的）就不再自动塞，尊重用户清空过的操作。 */
  const boot = await ensureDefaultApiKey(c.env, u.id);
  const base = new URL(c.req.url).origin;
  return ok(c, {
    keys: boot.keys,
    autoCreated: boot.created,
    scopes: API_KEY_SCOPES,
    base,
    endpoints: [
      { method: 'GET', path: '/api/open/v1/me', desc: '校验 key、查看账号额度' },
      { method: 'GET', path: '/api/open/v1/roots', desc: '可用的根域名后缀' },
      { method: 'GET', path: '/api/open/v1/check?label=&root=', desc: '查询可用性与价格' },
      { method: 'GET', path: '/api/open/v1/domains', desc: '列出该账号名下域名' },
      { method: 'POST', path: '/api/open/v1/domains', desc: '注册本站子域名' },
      { method: 'PATCH', path: '/api/open/v1/domains/{id}', desc: '改备注 / 用户案例展示字段' },
      { method: 'DELETE', path: '/api/open/v1/domains/{id}', desc: '释放域名（须带 confirm=完整域名 二次确认，不可恢复）' },
      { method: 'POST', path: '/api/open/v1/domains/{id}/renew', desc: '续期域名（与网页端同一套窗口判定）' },
      { method: 'GET', path: '/api/open/v1/subdomains/{id}/records', desc: '查看某个域名的 DNS 记录' },
      { method: 'POST', path: '/api/open/v1/subdomains/{id}/records', desc: '添加 DNS 记录（A / AAAA / CNAME / TXT / MX / NS…）' },
      { method: 'PATCH', path: '/api/open/v1/records/{id}', desc: '修改 DNS 记录' },
      { method: 'DELETE', path: '/api/open/v1/records/{id}', desc: '删除 DNS 记录' },
      { method: 'POST', path: '/api/open/v1/subdomains/{id}/verify', desc: '根域名验证：创建锁定 TXT' },
      { method: 'POST', path: '/api/open/v1/records/{id}/verify-confirm', desc: '确认认证完成，解除验证锁定' },
      { method: 'POST', path: '/api/open/v1/records/{id}/force-unlock', desc: '强制解除验证锁定' },
      { method: 'GET', path: '/api/open/v1/soa', desc: 'SOA 信息' },
      { method: 'GET', path: '/api/open/v1/providers', desc: 'NS 委派服务商列表' },
      { method: 'GET', path: '/api/open/v1/{id}/delegation', desc: '查看当前 NS 委派' },
      { method: 'POST', path: '/api/open/v1/{id}/delegation', desc: '设置 / 改 NS 委派（改 NS）' },
      { method: 'DELETE', path: '/api/open/v1/{id}/delegation', desc: '撤销 NS 委派' },
      { method: 'POST', path: '/api/open/v1/{id}/delegation/check', desc: '检查 NS 是否生效' },
      { method: 'GET', path: '/api/open/v1/transfer/notice', desc: '域名转移须知' },
      { method: 'POST', path: '/api/open/v1/transfer/check', desc: '检查域名可否转移' },
      { method: 'POST', path: '/api/open/v1/transfer/preview', desc: '转移预览' },
      { method: 'POST', path: '/api/open/v1/transfer/commit', desc: '提交域名转移' },
      { method: 'GET', path: '/api/open/v1/transfer/mine', desc: '我的转移记录' },
      { method: 'GET', path: '/api/open/v1/notifications', desc: '我的通知' },
      { method: 'POST', path: '/api/open/v1/notifications/read', desc: '标记单条通知已读' },
      { method: 'POST', path: '/api/open/v1/notifications/read-all', desc: '全部标记已读' },
      { method: 'DELETE', path: '/api/open/v1/notifications/{id}', desc: '删除通知' },
      { method: 'GET', path: '/api/open/v1/tickets', desc: '我的工单' },
      { method: 'POST', path: '/api/open/v1/tickets', desc: '提交工单' },
      { method: 'POST', path: '/api/open/v1/tickets/{id}/reply', desc: '追加工单回复' },
      { method: 'POST', path: '/api/open/v1/tickets/{id}/close', desc: '关闭工单' },
      { method: 'POST', path: '/api/open/v1/tickets/upload', desc: '上传工单图片（需 R2 绑定）' },
      { method: 'GET', path: '/api/open/v1/quota-request/mine', desc: '配额申请概况' },
      { method: 'POST', path: '/api/open/v1/quota-request', desc: '申请无限配额' },
    ],
  });
});

userKeyRoutes.post('/', async (c: any) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const existing = await listApiKeys(c.env, u.id);
  const active = existing.filter((k) => k.enabled && !k.revoked).length;
  if (active >= 10) return fail(c, '每个账号最多同时保留 10 个有效 key，请先撤销不用的', 409);
  /* scopes 可选子集：不传 = 全集（兼容旧客户端）；传了必须是词表子集 */
  if (normalizeScopeInput(b.scopes) === null) {
    return fail(c, `scopes 不合法，可选：${API_KEY_SCOPES.join(', ')}`, 400);
  }
  const made: any = await createApiKey(c.env, u.id, b.name, b.allowedOrigins, b.scopes);
  await audit(c, u.id, 'api-key.create', String(made.record.id),
    `站点「${made.record.name}」· ${made.record.prefix} · scopes ${made.record.scopes} · 来源白名单 ${made.record.allowedOrigins.join(',') || '不限'}`);
  return ok(c, {
    /* 明文已持久化：创建后回到列表仍能复制，不再「只此一次」。 */
    key: made.key,
    record: made.record,
    reusable: true,
  });
});

userKeyRoutes.post('/:id/revoke', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  if (!(await revokeApiKey(c.env, u.id, id))) return fail(c, 'key 不存在或已撤销', 404);
  await audit(c, u.id, 'api-key.revoke', String(id), '撤销后该 key 立即失效');
  return ok(c, { revoked: true });
});

userKeyRoutes.post('/:id/toggle', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const id = Number(c.req.param('id'));
  const enabled = !!b.enabled;
  if (!(await toggleApiKey(c.env, u.id, id, enabled))) return fail(c, 'key 不存在或已撤销', 404);
  await audit(c, u.id, enabled ? 'api-key.enable' : 'api-key.disable', String(id), '临时启用 / 停用');
  return ok(c, { enabled });
});

/* ───────────────── B. 开放 API（第三方站点服务端调用） ───────────────── */
export const openApiRoutes = new Hono();

openApiRoutes.use('*', async (c, next) => {
  const cors = apiCorsHeaders(c, []);
  if (c.req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }
  const auth = await verifyApiKey(c, extractApiKey(c));
  if (!auth) {
    const headers = { ...apiCorsHeaders(c, []), 'Content-Type': 'application/json' };
    return new Response(JSON.stringify({
      success: false,
      message: 'API key 无效、已撤销、账号被封禁，或该 API 控制台已被关闭',
      needApiKey: true,
    }), { status: 401, headers });
  }
  /* partner 服务账号的 key 不许走 open 通道（方向不串，与 partner 侧
     拒绝普通 key 对称）：服务账号有跨用户代注册能力，open 面含删域名/
     转移/工单等个人操作，混用会放大泄露面。 */
  try {
    const cfg = await loadPartnerConfig(c.env);
    const serviceIds = new Set<number>([
      Number(cfg.serviceUserId) || 0,
      ...(cfg.accounts || []).map((a: any) => Number(a.serviceUserId) || 0),
    ]);
    if (serviceIds.has(Number(auth.user.id))) {
      const headers = { ...apiCorsHeaders(c, []), 'Content-Type': 'application/json' };
      return new Response(JSON.stringify({
        success: false,
        message: '合作方专用服务账号的 key 不能调用开放 API，请使用 /api/partner/v1',
        partnerKeyMismatch: true,
      }), { status: 403, headers });
    }
  } catch { /* 配置读取失败不阻断普通 key（partner 通道自身会再校验） */ }

  /* 管理员 key 在 open 上下文降为普通 user：key 泄露不应等于管理员
     跨用户面（删任意域名、绕配额/审核）。配额按账号真实 quota，
     不再因 admin 身份恒无限。网页登录态不受影响。 */
  const user = { ...auth.user };
  if (String(user.role) === 'admin') {
    user.role = 'user';
    user.quota = Number(auth.user.raw?.quota ?? user.quota);
    user.quotaUnlimited = user.quota < 0;
  }
  c.set('apiAuth', auth);
  c.set('user', user);

  /* scope 校验：按路由映射，未映射默认拒绝 */
  let pathname = '/';
  try { pathname = new URL(c.req.url).pathname; } catch { /* 保持默认 */ }
  const rel = pathname.replace(/^\/api\/open\/v1/, '') || '/';
  const need = requiredScopeFor(c.req.method, rel);
  if (!need || !auth.scopes.includes(need)) {
    const headers = { ...apiCorsHeaders(c, auth.allowedOrigins), 'Content-Type': 'application/json' };
    return new Response(JSON.stringify({
      success: false,
      message: need
        ? `该 API key 没有 ${need} 权限`
        : '该接口未开放给 API key 调用',
      code: 'INSUFFICIENT_SCOPE',
      requiredScope: need,
      scopes: auth.scopes,
    }), { status: 403, headers });
  }

  /* 闸门复检：欠能量 / 广告到期与网页同口径，Bearer 不能绕过 */
  const gateBlocked = await checkGates(c, user, pathname);
  if (gateBlocked) return gateBlocked;

  await next();
  /* 成功响应也带 CORS：按该 key 配置的来源白名单回显，不会给 * 通配
     配合 Bearer 造成误用。 */
  const headers = apiCorsHeaders(c, auth.allowedOrigins);
  for (const [k, v] of Object.entries(headers)) {
    try { c.res.headers.set(k, v); } catch { /* 某些响应不可改头时忽略 */ }
  }
});

openApiRoutes.get('/me', async (c) => {
  const a = c.get('apiAuth');
  const u = a.user;
  const used: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status <> 'rejected'"
  ).bind(u.id).first().catch(() => ({ n: 0 }));
  return ok(c, {
    email: u.email,
    quota: u.quotaUnlimited ? -1 : u.quota,
    used: Number(used?.n || 0),
    keyPrefix: a.prefix,
    scopes: a.scopes,
    allowedOrigins: a.allowedOrigins,
  });
});

openApiRoutes.get('/roots', async (c) => {
  /* 合作后缀只有在「接口测通 + 站长打开显示」后才对外可见；
     隐藏时开放 API 也不能把它们列出去，避免绕过前端菜单直接注册。 */
  const roots = listRoots(c.env).map((r) => r.domain);
  const partner = await partnerVisibleRoots(c.env);
  return ok(c, { default: defaultRoot(c.env), roots: [...roots, ...partner.filter((d) => !roots.includes(d))] });
});

openApiRoutes.get('/check', async (c) => {
  const u = c.get('user');
  const label = c.req.query('label');
  const root = c.req.query('root') || defaultRoot(c.env);
  const data = await checkLabelFor(c, u, label, root, c.req.query('discountCode'));
  return ok(c, { ...data, via: 'api' });
});

openApiRoutes.get('/domains', async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(
    `SELECT id, fqdn, label, root_domain, status, note, created_at, expires_at
     FROM subdomains WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`
  ).bind(u.id).all();
  return ok(c, { items: results || [] });
});

openApiRoutes.post('/domains', async (c) => {
  const u = c.get('user');
  const a = c.get('apiAuth');
  const body: any = await c.req.json().catch(() => ({}));
  /* 第三方站点服务器没有本站滑块票据，也不该让浏览器直接持有 key 去过验证：
     API 通道跳过 captcha，但其余所有校验与网页注册逐字共用。 */
  return createDomainCore(c, u, body, {
    source: 'api',
    skipCaptcha: true,
    keyPrefix: a.prefix,
  });
});

/* Z.79 · DNS 记录管理（站长转来的反馈：「更改域名DNS没有接口吗」）。
   直接把网页端同一套记录路由挂在开放 API 下复用 —— 上面的 Bearer 中间件已注入
   c.user，归属校验 / 合作方(DNS 托管) / Cloudflare 同步 / 审计与网页端逐字一致，
   不另写一套旁路：
     GET    /api/open/v1/subdomains/:id/records   列出记录
     POST   /api/open/v1/subdomains/:id/records   新增记录
     PATCH  /api/open/v1/records/:id              修改记录
     DELETE /api/open/v1/records/:id              删除记录
   域名 id 用 GET /api/open/v1/domains 返回的 id（或先按 fqdn 查）。 */
/* Z.94 · 开放 API 的「可以改的就改」：域名写操作 + 账号内各组写路由。

   口径与 Z.79（挂 recordsRoutes）、Z.93（挂 delegationRoutes / renewDomainCore）
   完全一致：整包复用网页端同一套路由 / 核心函数，Bearer 中间件已注入 c.user，
   归属校验 / 合作方镜像 / Cloudflare 同步 / 审计逐字一致，不另写旁路。

   · 续期 → renewDomainCore（网页端抽出的核心）
   · 改备注 / 用户案例展示 → patchDomainCore（网页端抽出的核心）
   · 释放域名 → deleteDomainCore，但 Bearer 通道强制 confirm=完整 fqdn 二次确认，
     因为不可恢复且会同步删合作方镜像域名
   · 域名转移 / 通知 / 工单 / 配额申请 → 各自整包挂原路由组
     （路径前缀 /transfer、/notifications、/tickets、/quota-request）

   刻意不开放：/admin/*、/partner/*、能量充值与 NL 支付、券派发、改密码/邮箱/头像
   —— 涉及资金、管理员权限与账号凭据，不该由第三方站点的 key 代操作。 */
openApiRoutes.post('/domains/:id/renew', async (c) =>
  renewDomainCore(c, c.get('user'), Number(c.req.param('id'))));

openApiRoutes.patch('/domains/:id', async (c) =>
  patchDomainCore(c, Number(c.req.param('id'))));

openApiRoutes.delete('/domains/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const { row, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const body: any = await c.req.json().catch(() => ({}));
  const confirm = String(body.confirm ?? c.req.query('confirm') ?? '');
  const fqdn = String(row.fqdn || '');
  if (confirm !== fqdn) {
    return fail(c, `释放域名不可恢复：请在请求体带 {"confirm":"${fqdn}"} 二次确认`,
      400, { confirmRequired: true, fqdn });
  }
  return deleteDomainCore(c, c.get('user'), id);
});

openApiRoutes.route('/', delegationRoutes);
openApiRoutes.route('/transfer', transferRoutes);
openApiRoutes.route('/notifications', notificationRoutes);
openApiRoutes.route('/tickets', ticketRoutes);
openApiRoutes.route('/quota-request', userQuotaRequestRoutes);

openApiRoutes.route('/', recordsRoutes);
