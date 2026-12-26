/**
 * Noxc OAuth 2.0 Provider · 路由层（Z.102）
 *
 * 与 /oauth/nodeloc、/oauth/github（本站作为客户端）完全分开：
 *  /oauth/authorize            用户用 Noxc 账号登录第三方站点的授权入口
 *  /oauth/authorize/decision   授权确认（登录态 cookie + 同站 Origin 校验）
 *  /oauth/token                授权码 + PKCE / refresh_token 换 token（标准 JSON）
 *  /oauth/userinfo             Bearer 取用户资料（标准字段，不套 success 包装）
 *  /oauth/revoke               RFC 7009 撤销
 *  /.well-known/oauth-authorization-server   自动发现
 *
 * 面向第三方标准客户端，/token /userinfo /revoke 的响应**不套**站内
 * `{success:true}` 壳；管理端 /api/admin/oauth/* 仍走站内 ok()/fail()。
 */
import { Hono } from 'hono';
import { ok, fail, audit, now } from '../lib/util.js';
import {
  OAUTH_SCOPES, OAUTH_ENDPOINTS, ensureOAuthTables, safeReturn,
  normalizeScopes, pkceVerified, findOAuthApp, verifyOAuthClient, redirectAllowed,
  issueOAuthCode, redeemOAuthCode, issueOAuthTokens, findOAuthToken,
  rotateOAuthRefresh, revokeOAuthToken, oauthUserInfo,
  hasOAuthConsent, saveOAuthConsent,
  createOAuthApp, listOAuthApps, rotateOAuthSecret, setOAuthAppEnabled,
} from '../lib/oauthProvider.js';

const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** RFC 6749 §5.1：token 及其错误响应必须 no-store；userinfo / 确认页同理。 */
function noStore(res: any): any {
  try {
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('Pragma', 'no-cache');
  } catch { /* 非 Response 形态时忽略 */ }
  return res;
}

/** 标准 OAuth 错误 JSON（不套站内 success 壳） */
const oauthErr = (c: any, error: string, desc: string, status = 400) =>
  noStore(c.json({ error, error_description: desc }, status));

function originOf(c: any): string {
  try { return new URL(c.req.url).origin; } catch { return ''; }
}

/** 合法 redirect_uri 上的错误回跳（RFC 6749 §4.1.2.1） */
function redirectError(c: any, uri: string, state: string, error: string, desc: string) {
  try {
    const u = new URL(uri);
    u.searchParams.set('error', error);
    u.searchParams.set('error_description', desc);
    if (state) u.searchParams.set('state', state);
    /* 带 error / state 的授权回跳不允许被中间层缓存 */
    return noStore(c.redirect(u.toString(), 302));
  } catch { return oauthErr(c, error, desc); }
}

function redirectCode(c: any, uri: string, state: string, code: string) {
  const u = new URL(uri);
  u.searchParams.set('code', code);
  if (state) u.searchParams.set('state', state);
  /* 回跳里带一次性授权码：必须 no-store，别让 CDN / 浏览器缓存住 */
  return noStore(c.redirect(u.toString(), 302));
}

/** 授权请求参数一次校验，GET /authorize 与 POST /decision 共用同一套判定。 */
async function validateAuthorize(c: any, q: any) {
  await ensureOAuthTables(c.env);
  const clientId = safeReturn(q.client_id, 120);
  /* 与 parseRedirectUris 的 2000 上限一致：以前截到 500，登记了长回调
     就永远匹配不上，属于隐性死锁。 */
  const redirectUri = safeReturn(q.redirect_uri, 2000);
  const state = safeReturn(q.state, 500);
  const app: any = await findOAuthApp(c.env, clientId);
  if (!app || Number(app.enabled) !== 1 || app.revoked_at)
    return { error: 'unauthorized_client', desc: 'client_id 未登记或已停用', state, redirectUri };
  if (!redirectAllowed(app, redirectUri))
    return { error: 'invalid_request', desc: 'redirect_uri 与登记值不一致', state, redirectUri };
  if (String(q.response_type || '') !== 'code')
    return { bad: true, p: { app, state, redirectUri }, error: 'invalid_request', desc: '仅支持 response_type=code' };
  /* 不能静默丢掉非法 scope：否则客户端以为申请了某权限、实际只拿到白名单子集。 */
  const rawScopes = String(q.scope || app.scopes || '').split(/[\s,，]+/).filter(Boolean);
  if (rawScopes.some((s) => !OAUTH_SCOPES.includes(s as any)))
    return { bad: true, p: { app, state, redirectUri }, error: 'invalid_scope', desc: 'scope 含未支持的项' };
  const scopes = normalizeScopes(rawScopes);
  if (!scopes.length)
    return { bad: true, p: { app, state, redirectUri }, error: 'invalid_scope', desc: 'scope 为空或不合法' };
  const allowed: string[] = String(app.scopes || '').split(' ').filter(Boolean);
  if (!scopes.every((s) => allowed.includes(s)))
    return { bad: true, p: { app, state, redirectUri }, error: 'invalid_scope', desc: '请求了应用未登记的 scope' };
  const challenge = safeReturn(q.code_challenge, 200);
  const method = String(q.code_challenge_method || 'S256');
  /* PKCE S256 强制：不让第三方站点用裸授权码流程，防 code 截获 */
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(challenge) || method !== 'S256')
    return { bad: true, p: { app, state, redirectUri }, error: 'invalid_request', desc: '需要 code_challenge（S256 / PKCE）' };
  return { p: { app, state, redirectUri, scopes, challenge, method } };
}

/** 授权确认页：服务端 HTML，不依赖前端构建；内联 feok 真源令牌同款深色。 */
function consentHtml(p: any, user: any, q: any): string {
  const hidden = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state',
    'code_challenge', 'code_challenge_method']
    .map((k) => `<input type="hidden" name="${k}" value="${esc(q[k] ?? '')}">`).join('');
  /* 老库 / 直接写库可能绕过登记校验：只有 http(s) 才渲染成链接，
     否则当纯文本显示，杜绝 href="javascript:…" 之类的注入。 */
  const home = String(p.app.homepage || '');
  const homeLink = /^https?:\/\//i.test(home) && !/[\r\n"']/.test(home)
    ? ` · <a href="${esc(home)}" rel="noopener noreferrer">${esc(home)}</a>`
    : (home ? ` · ${esc(home)}` : '');
  const scopeRows = (p.scopes as string[])
    .map((s) => `<li><code>${esc(s)}</code> · ${s === 'user:read'
      ? '读取你的 Noxc 账号标识、邮箱与角色' : '读取你名下的子域名列表（只读）'}</li>`).join('');
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#060912"><title>授权登录 · Noxc OAuth</title>
<style>
:root{--y-bg:6 9 18;--y-surface:14 19 32;--y-surface-2:22 29 46;--y-text:235 240 250;--y-muted:150 160 180;--y-mint:126 226 179;--y-line:44 55 78}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:rgb(var(--y-bg));color:rgb(var(--y-text));
font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;
display:flex;align-items:center;justify-content:center;padding:20px}
.box{width:100%;max-width:460px;background:rgb(var(--y-surface));border:1px solid rgb(var(--y-line));
border-radius:18px;padding:26px;box-shadow:0 24px 70px rgba(0,0,0,.4)}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.04em;margin-bottom:18px}
.brand i{display:inline-block;width:9px;height:9px;border-radius:50%;background:rgb(var(--y-mint));box-shadow:0 0 14px rgb(var(--y-mint))}
h1{font-size:20px;margin:0 0 6px}.sub{color:rgb(var(--y-muted));font-size:13px;margin:0 0 18px}
.app{background:rgb(var(--y-surface-2));border:1px solid rgb(var(--y-line));border-radius:12px;padding:14px;margin-bottom:16px}
.app b{font-size:16px}.app a{color:rgb(var(--y-mint));font-size:12px;text-decoration:none}
.me{color:rgb(var(--y-muted));font-size:13px;margin-bottom:14px}.me code{color:rgb(var(--y-text))}
p.h{font-size:12px;letter-spacing:.1em;color:rgb(var(--y-muted));margin:0 0 8px}
ul{margin:0 0 20px;padding-left:18px;font-size:13px}li{margin-bottom:6px}li code{color:rgb(var(--y-mint))}
.row{display:flex;gap:10px}button{flex:1;border-radius:10px;padding:11px 14px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid rgb(var(--y-line));background:transparent;color:rgb(var(--y-text))}
button.go{background:rgb(var(--y-mint));color:#06120c;border-color:transparent}
.warn{color:rgb(var(--y-muted));font-size:12px;margin-top:14px;line-height:1.6}
</style></head><body><div class="box">
<div class="brand"><i></i> NOXC / OAUTH</div>
<h1>允许「${esc(p.app.name)}」用 Noxc 账号登录？</h1>
<p class="sub">这是 Noxc 自己的 OAuth 授权，不是 NodeLoc / GitHub 登录。</p>
<div class="app"><b>${esc(p.app.name)}</b>${homeLink}
<div class="sub" style="margin:6px 0 0">回调到 <code>${esc(p.redirectUri)}</code></div></div>
<div class="me">当前登录：<code>${esc(user?.email || '')}</code>（#${esc(user?.id || '')}）</div>
<p class="h">该应用将获得</p><ul>${scopeRows}</ul>
<form method="post" action="/oauth/authorize/decision">${hidden}
<div class="row"><button type="submit" name="decision" value="deny">拒绝</button>
<button type="submit" class="go" name="decision" value="allow">同意并继续</button></div></form>
<div class="warn">只会下发上面这些只读资料，不会给出密码、会话或改域名的权限。可随时在站长后台停用该应用。</div>
</div></body></html>`;
}

/** 登录页 /login?next=... 支持站内回跳，不允许外部地址。 */
function loginNext(c: any): string {
  const raw = new URL(c.req.url);
  return `/login?next=${encodeURIComponent(raw.pathname + raw.search)}`;
}

async function params(c: any): Promise<any> {
  const ct = String(c.req.header('content-type') || '');
  if (ct.includes('application/json')) return await c.req.json().catch(() => ({}));
  try { return await c.req.parseBody(); } catch { return {}; }
}

/* ───────────────── A. Provider（第三方站点调用） ───────────────── */

export const oauthProviderRoutes = new Hono();

oauthProviderRoutes.get('/authorize', async (c) => {
  const q: any = c.req.query();
  const v: any = await validateAuthorize(c, q);
  if (v.error) {
    /* client_id / redirect_uri 不合法时不能回跳（防开放重定向），直接 JSON 报错；
       其余参数错误按 RFC 6749 回跳到已登记的回调地址。 */
    return v.bad ? redirectError(c, v.p.redirectUri, v.p.state, v.error, v.desc)
      : oauthErr(c, v.error, v.desc);
  }
  const p = v.p;
  const u: any = c.get('user');
  if (!u || !u.id) return c.redirect(loginNext(c), 302);
  if (await hasOAuthConsent(c.env, Number(p.app.id), Number(u.id), p.scopes)) {
    const code = await issueOAuthCode(c.env, {
      app: p.app, userId: Number(u.id), redirectUri: p.redirectUri, scopes: p.scopes,
      codeChallenge: p.challenge, codeChallengeMethod: p.method,
    });
    return redirectCode(c, p.redirectUri, p.state, code);
  }
  return noStore(c.html(consentHtml(p, u, q)));
});

oauthProviderRoutes.post('/authorize/decision', async (c) => {
  const b: any = await params(c);
  const v: any = await validateAuthorize(c, b);
  if (v.error) return v.bad
    ? redirectError(c, v.p.redirectUri, v.p.state, v.error, v.desc)
    : oauthErr(c, v.error, v.desc);
  const p = v.p;
  const u: any = c.get('user');
  /* 同站校验：表单 POST 必带 Origin；以前「缺 Origin 就跳过」留下了空档，
     现在缺头也拒绝（curl 联调需显式带本站 Origin，见接入文档）。 */
  const origin = String(c.req.header('origin') || '');
  if (!origin || origin !== originOf(c)) return oauthErr(c, 'invalid_request', 'Origin 不匹配', 403);
  if (!u || !u.id) return c.redirect(loginNext(c), 302);
  if (String(b.decision) !== 'allow')
    return redirectError(c, p.redirectUri, p.state, 'access_denied', '用户拒绝授权');
  await saveOAuthConsent(c.env, Number(p.app.id), Number(u.id), p.scopes);
  const code = await issueOAuthCode(c.env, {
    app: p.app, userId: Number(u.id), redirectUri: p.redirectUri, scopes: p.scopes,
    codeChallenge: p.challenge, codeChallengeMethod: p.method,
  });
  await audit(c, Number(u.id), 'oauth.authorize', String(p.app.client_id),
    `授权 ${p.app.name} · scope ${p.scopes.join(' ')}`);
  return redirectCode(c, p.redirectUri, p.state, code);
});

oauthProviderRoutes.post('/token', async (c) => {
  const b: any = await params(c);
  /* client_secret_basic 或 client_secret_post 都支持 */
  let clientId = String(b.client_id || '');
  let secret = String(b.client_secret || '');
  const auth = String(c.req.header('authorization') || '');
  if (/^Basic\s+/i.test(auth)) {
    try {
      const dec = atob(auth.replace(/^Basic\s+/i, ''));
      const i = dec.indexOf(':');
      clientId = decodeURIComponent(dec.slice(0, i));
      secret = decodeURIComponent(dec.slice(i + 1));
    } catch { return oauthErr(c, 'invalid_client', 'Basic 凭据格式错误', 401); }
  }
  const app = await verifyOAuthClient(c.env, clientId, secret);
  if (!app) {
    const res = oauthErr(c, 'invalid_client', 'client_id / client_secret 校验失败', 401);
    res.headers.set('WWW-Authenticate', 'Basic realm="noxc-oauth"');
    return res;
  }
  const grant = String(b.grant_type || '');
  if (grant === 'authorization_code') {
    const row: any = await redeemOAuthCode(c.env, String(b.code || ''));
    if (!row || Number(row.app_id) !== Number(app.id))
      return oauthErr(c, 'invalid_grant', '授权码无效、已用过或已过期');
    if (Number(row.expires_at) < now()) return oauthErr(c, 'invalid_grant', '授权码已过期');
    if (String(row.redirect_uri) !== String(b.redirect_uri || ''))
      return oauthErr(c, 'invalid_grant', 'redirect_uri 与授权时不一致');
    if (!(await pkceVerified(String(b.code_verifier || ''),
      String(row.code_challenge || ''), String(row.code_challenge_method || ''))))
      return oauthErr(c, 'invalid_grant', 'PKCE code_verifier 校验失败');
    const scopes = String(row.scopes || '').split(' ').filter(Boolean);
    const t = await issueOAuthTokens(c.env, { app, userId: Number(row.user_id), scopes });
    return noStore(c.json({
      access_token: t.accessToken, token_type: 'Bearer', expires_in: t.expiresIn,
      refresh_token: t.refreshToken, scope: scopes.join(' '),
    }));
  }
  if (grant === 'refresh_token') {
    const t = await rotateOAuthRefresh(c.env, String(b.refresh_token || ''));
    if (!t) return oauthErr(c, 'invalid_grant', 'refresh_token 无效或已轮换');
    return noStore(c.json({
      access_token: t.accessToken, token_type: 'Bearer', expires_in: t.expiresIn,
      refresh_token: t.refreshToken,
    }));
  }
  return oauthErr(c, 'unsupported_grant_type', '仅支持 authorization_code / refresh_token');
});

function bearer(c: any): string {
  const a = String(c.req.header('authorization') || '');
  return /^Bearer\s+/i.test(a) ? a.replace(/^Bearer\s+/i, '').trim() : '';
}

async function userinfoHandler(c: any) {
  let token = bearer(c);
  /* OIDC/OAuth 允许 POST 时把 access_token 放表单体；以前注册了 POST
     却只认 header，等于半个不可用端点。 */
  if (!token && c.req.method === 'POST') {
    const b: any = await params(c).catch(() => ({}));
    token = String(b?.access_token || '');
  }
  const t = await findOAuthToken(c.env, token);
  if (!t) {
    const res = oauthErr(c, 'invalid_token', 'Bearer access_token 无效或已过期', 401);
    res.headers.set('WWW-Authenticate', 'Bearer error="invalid_token"');
    return res;
  }
  const u = await oauthUserInfo(c.env, Number(t.row.user_id), t.scopes);
  if (!u) return oauthErr(c, 'invalid_token', '用户不可再用', 401);
  return noStore(c.json(u));
}
oauthProviderRoutes.get('/userinfo', userinfoHandler);
oauthProviderRoutes.post('/userinfo', userinfoHandler);

oauthProviderRoutes.post('/revoke', async (c) => {
  const b: any = await params(c);
  await revokeOAuthToken(c.env, String(b.token || ''));
  /* RFC 7009：无论 token 是否存在都返回 200 */
  return noStore(c.json({}));
});

/** 自动发现：也挂一份在 /oauth/discovery，方便不支持 well-known 的客户端 */
const discoveryHandler = (c: any) => {
  const o = originOf(c);
  return c.json({
    issuer: o,
    authorization_endpoint: o + OAUTH_ENDPOINTS.authorize,
    token_endpoint: o + OAUTH_ENDPOINTS.token,
    userinfo_endpoint: o + OAUTH_ENDPOINTS.userinfo,
    revocation_endpoint: o + OAUTH_ENDPOINTS.revoke,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    scopes_supported: OAUTH_SCOPES,
  });
};
oauthProviderRoutes.get('/discovery', discoveryHandler);
export const oauthDiscoveryRoutes = new Hono();
oauthDiscoveryRoutes.get('/oauth-authorization-server', discoveryHandler);

/* ───────────────── A2. 公开能力面（API 控制台 / 第三方站点可读） ───────── */
export const oauthPublicRoutes = new Hono();
oauthPublicRoutes.get('/provider', async (c) => ok(c, {
  provider: 'Noxc OAuth',
  version: 'oauth2 / authorization-code + PKCE S256',
  scopes: OAUTH_SCOPES,
  endpoints: OAUTH_ENDPOINTS,
  discovery: OAUTH_ENDPOINTS.discovery,
  docs: 'https://docs.noxc.uk',
  note: '应用登记与 client_secret 由站长在「站点设置 → Noxc OAuth 应用」完成，本接口不下发任何凭据。',
}));

/* ───────────────── B. 管理端（站点设置里用） ───────────────────── */

export const oauthAdminRoutes = new Hono();

oauthAdminRoutes.get('/apps', async (c) => {
  return ok(c, {
    apps: await listOAuthApps(c.env),
    scopes: OAUTH_SCOPES,
    endpoints: OAUTH_ENDPOINTS,
    pkce: 'S256 强制',
  });
});

oauthAdminRoutes.post('/apps', async (c) => {
  const u: any = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const out: any = await createOAuthApp(c.env, Number(u?.id) || 0, b);
  if (out.error) return fail(c, out.error);
  await audit(c, Number(u?.id) || 0, 'admin.oauth.app.create', out.app.clientId,
    `登记 OAuth 应用 ${out.app.name} · 回调 ${out.app.redirectUris.join('、')}`);
  /* clientSecret 只在创建这一刻回给管理员；列表接口永远不再给明文 */
  return ok(c, { app: out.app, clientSecret: out.clientSecret });
});

oauthAdminRoutes.post('/apps/:id/rotate', async (c) => {
  const u: any = c.get('user');
  const id = Number(c.req.param('id'));
  const out: any = await rotateOAuthSecret(c.env, id);
  if (out.error) return fail(c, out.error);
  await audit(c, Number(u?.id) || 0, 'admin.oauth.app.rotate', String(id), '轮换 client_secret');
  return ok(c, { clientSecret: out.clientSecret });
});

oauthAdminRoutes.post('/apps/:id/toggle', async (c) => {
  const u: any = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const id = Number(c.req.param('id'));
  const enabled = !!b.enabled;
  const out: any = await setOAuthAppEnabled(c.env, id, enabled);
  if (out.error) return fail(c, out.error);
  await audit(c, Number(u?.id) || 0, enabled ? 'admin.oauth.app.enable' : 'admin.oauth.app.disable',
    String(id), enabled ? '启用应用' : '停用应用并作废其 token');
  return ok(c, { enabled });
});

/* 回调地址、scope、应用视图的解析一律在数据层单一真源，路由侧不复制逻辑。 */
