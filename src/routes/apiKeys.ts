/**
 * 第三方站点接入 · 两组路由
 *
 *  A. userKeyRoutes  —— /api/api-keys，需网页登录态（requireAuth 由 index.ts 挂）。
 *     被授权的用户在这里生成 / 撤销自己的 key；明文只在创建响应里出现一次。
 *  B. openApiRoutes  —— /api/open/v1，用 `Authorization: Bearer nk_...`。
 *     第三方站点服务器拿 key 调它，就能以该用户身份查 / 注册本站域名。
 *     注册直接复用 subdomains.ts 的 createDomainCore（同一套暂停 / 配额 /
 *     积分池 / NL 专售 / AI 审核 / 审计判定），不另开一条旁路。
 *
 * 安全：key 只存 SHA-256 哈希；封禁 / 关闭授权 / 撤销 key 立即失效；
 *       key 绑定用户，域名归属与扣分都算在该用户头上；CORS 只回显白名单
 *       命中的 Origin，且文档明确要求 key 只能放服务端。
 */
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import {
  ensureApiTables, apiAccessOf, listApiKeys, createApiKey, revokeApiKey,
  toggleApiKey, verifyApiKey, extractApiKey, apiCorsHeaders,
  setApiAccess, API_KEY_SCOPES,
} from '../lib/apiKeys.js';
import { defaultRoot, listRoots } from '../lib/roots.js';
import { createDomainCore, checkLabelFor } from './subdomains.js';

/* ───────────────── A. 用户自己的 API 控制台 ───────────────── */
export const userKeyRoutes = new Hono();

userKeyRoutes.get('/', async (c) => {
  const u = c.get('user');
  const access = await apiAccessOf(c.env, u.id);
  const keys = access.enabled ? await listApiKeys(c.env, u.id) : [];
  const base = new URL(c.req.url).origin;
  return ok(c, {
    authorized: access.enabled,
    grantedAt: access.grantedAt,
    note: access.note,
    keys,
    scopes: API_KEY_SCOPES,
    base,
    endpoints: [
      { method: 'GET', path: '/api/open/v1/me', desc: '校验 key、查看账号额度' },
      { method: 'GET', path: '/api/open/v1/roots', desc: '可用的根域名后缀' },
      { method: 'GET', path: '/api/open/v1/check?label=&root=', desc: '查询可用性与价格' },
      { method: 'GET', path: '/api/open/v1/domains', desc: '列出该账号名下域名' },
      { method: 'POST', path: '/api/open/v1/domains', desc: '注册本站子域名' },
    ],
  });
});

userKeyRoutes.post('/', async (c) => {
  const u = c.get('user');
  const access = await apiAccessOf(c.env, u.id);
  if (!access.enabled) return fail(c, '你的账号尚未开通 API 控制台，请联系站长', 403, { notAuthorized: true });
  const b: any = await c.req.json().catch(() => ({}));
  const existing = await listApiKeys(c.env, u.id);
  const active = existing.filter((k) => k.enabled && !k.revoked).length;
  if (active >= 10) return fail(c, '每个账号最多同时保留 10 个有效 key，请先撤销不用的', 409);
  const made = await createApiKey(c.env, u.id, b.name, b.allowedOrigins);
  await audit(c, u.id, 'api-key.create', String(made.record.id),
    `站点「${made.record.name}」· ${made.record.prefix} · 来源白名单 ${made.record.allowedOrigins.join(',') || '不限'}`);
  return ok(c, {
    /* 明文只此一次：库里只有哈希，关掉页面就再也取不回来 */
    key: made.key,
    record: made.record,
    once: true,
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

/* ───────────────── A2. 管理端：逐用户开通 / 关闭 ─────────────────
   独立成一个 Hono 子路由挂到 /api/admin，而不是写进 routes/admin.ts：
   后者被 App 专用接口回归整体扫描成「App 契约写接口」，而这个端点是
   网页后台用的，不属于 App 契约；分层后两边各管各的，不互相污染。 */
export const adminKeyRoutes = new Hono();

adminKeyRoutes.post('/users/:id/api-access', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const b: any = await c.req.json().catch(() => ({}));
  const target: any = await c.env.DB.prepare('SELECT id, email, role FROM users WHERE id = ?')
    .bind(id).first().catch(() => null);
  if (!target) return fail(c, '用户不存在', 404);
  const enabled = !!b.enabled;
  await setApiAccess(c.env, id, enabled, u.id, b.note);
  const after = await apiAccessOf(c.env, id);
  await audit(c, u.id, 'admin.api-access', String(id),
    `${target.email} API 控制台${enabled ? '已开通' : '已关闭'}${enabled ? '' : '（其全部 key 同步停用）'}`);
  return ok(c, { id, email: target.email, enabled: after.enabled, note: after.note });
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
  c.set('apiAuth', auth);
  c.set('user', auth.user);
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
    scopes: API_KEY_SCOPES,
    allowedOrigins: a.allowedOrigins,
  });
});

openApiRoutes.get('/roots', async (c) => {
  const roots = listRoots(c.env).map((r) => r.domain);
  return ok(c, { default: defaultRoot(c.env), roots });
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
