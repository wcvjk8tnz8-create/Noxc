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
  API_KEY_SCOPES,
} from '../lib/apiKeys.js';
import { defaultRoot, listRoots } from '../lib/roots.js';
import { partnerVisibleRoots } from '../lib/partnerApi.js';
import { createDomainCore, checkLabelFor } from './subdomains.js';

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
    ],
  });
});

userKeyRoutes.post('/', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const existing = await listApiKeys(c.env, u.id);
  const active = existing.filter((k) => k.enabled && !k.revoked).length;
  if (active >= 10) return fail(c, '每个账号最多同时保留 10 个有效 key，请先撤销不用的', 409);
  const made = await createApiKey(c.env, u.id, b.name, b.allowedOrigins);
  await audit(c, u.id, 'api-key.create', String(made.record.id),
    `站点「${made.record.name}」· ${made.record.prefix} · 来源白名单 ${made.record.allowedOrigins.join(',') || '不限'}`);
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
