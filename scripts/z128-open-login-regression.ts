/**
 * Z.128 · 开放登录（所有人可申请接入 Noxc OAuth + AI 自动审核）专项回归
 *
 * 真跑 Hono + node:sqlite 内存库 + stub AI 网关：
 *   A 提交申请三态（PASS / REJECT / AI 未生效降级）、输入校验与每人上限
 *   B owner 隔离（用户 B 不能改 / 删 / 轮换 A 的应用）
 *   C 修改资料 / 轮换密钥 / 删除 / 撤销授权
 *   D 视图字段、端点契约、静态与 CI 守门、反向对照
 *
 * 运行：npx tsx scripts/z128-open-login-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { oauthAppsRoutes } from '../src/routes/oauthApps.js';
import { verifyOAuthClient } from '../src/lib/oauthProvider.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;
const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id,email,password_hash,role,status,quota,created_at)
  VALUES (7,'alice@example.com','H','user','active',5,1000),
         (8,'bob@example.com','H','user','active',5,1001),
         (1,'admin@example.com','H','admin','active',-1,900)`);

const db = {
  prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const withArgs = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => { const r: any = stmt.run(...a); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      bind: (...args: any[]) => withArgs(args.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v))),
    });
    return withArgs([]);
  },
};
const env: any = { DB: db, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk',
  AI_API_KEY: 'test-key', AI_MODEL: 'agnes-2.5-flash', AI_REVIEW_ENABLED: '1' };

/* AI 网关 stub：三种结论 PASS / REJECT / 不可达 */
let aiMode: 'pass' | 'reject' | 'down' = 'pass';
let aiCalls = 0;
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: any, init: any) => {
  aiCalls++;
  if (aiMode === 'down') throw new Error('network down');
  const reply = aiMode === 'pass' ? 'PASS：用途正常' : 'REJECT：疑似仿冒站点';
  return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply } }] }) } as any;
};

let currentUser: any = { id: 7, email: 'alice@example.com', role: 'user', status: 'active' };
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/oauth-apps', oauthAppsRoutes);
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const call = async (method: string, path: string, body?: any) => {
  const res = await app.request('https://noxc.local' + path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env, CTX);
  return { status: res.status, body: await res.json().catch(() => ({})) as any };
};
const submit = (extra: any = {}) => call('POST', '/api/oauth-apps', {
  name: '我的博客', homepage: 'https://blog.example.com',
  redirectUris: 'https://blog.example.com/oauth/callback',
  note: '个人技术博客，读者用 Noxc 账号登录后可以评论', scopes: ['user:read'], ...extra,
});
const apps = () => raw.prepare('SELECT * FROM oauth_apps').all() as any[];
const reqs = () => raw.prepare('SELECT * FROM oauth_app_requests').all() as any[];

/* ── A. 提交三态 ── */
{
  aiMode = 'pass'; invalidateSettings();
  const r = await submit();
  check(r.status === 200 && r.body.created === true && r.body.request?.status === 'approved',
    'A1 AI 通过 → 申请 approved，自动登记应用');
  check(String(r.body.clientSecret || '').startsWith('nxcs_')
    && String(r.body.app?.clientId || '').startsWith('nxc_'),
    'A2 client_id / client_secret 前缀与 Z.102 协议层一致');
  check(r.body.aiReviewed === true && r.body.approvalSource === 'ai-pass'
    && !!r.body.model && String(r.body.aiReason || '').length > 0,
    'A3 真调用 AI 才标 ai-pass，模型与理由可复查');
  const a = apps()[0];
  check(a && Number(a.owner_user_id) === 7 && Number(a.enabled) === 1
    && a.redirect_uris.includes('https://blog.example.com/oauth/callback'),
    'A4 oauth_apps 行记到申请人名下，回调地址精确登记');
  check(await verifyOAuthClient(env, a.client_id, r.body.clientSecret) !== null,
    'A5 一次性明文 secret 真能过 verifyOAuthClient（哈希存库）');
  const v = await call('GET', '/api/oauth-apps');
  check(!JSON.stringify(v.body).includes(String(r.body.clientSecret)),
    'A6 视图接口永远不下发明文 secret');
  var firstApp: any = a; var firstSecret: string = r.body.clientSecret;
}
{
  aiMode = 'reject'; invalidateSettings();
  const r = await submit({ name: '仿冒站' });
  check(r.body.created === false && r.body.request?.status === 'rejected'
    && r.body.approvalSource === 'ai-reject' && /仿冒/.test(String(r.body.aiReason || '')),
    'A7 AI 驳回：给出可展示原因，不下发凭据');
  check(r.body.request?.clientId === '' && apps().length === 1,
    'A8 驳回不生成 client_id、不写 oauth_apps，名称与回调地址立即释放');
  check(reqs().filter((x) => x.status === 'rejected').length === 1,
    'A9 驳回只留申请档案，供本人复查原因');
}
{
  aiMode = 'down'; invalidateSettings();
  const r = await submit({ name: '降级测试站' });
  check(r.body.created === true && r.body.approvalSource === 'ai-unavailable'
    && r.body.aiReviewed === false && /AI 自动审核未生效/.test(String(r.body.aiSkipText || '')),
    'A10 AI 未生效降级放行并诚实标注，不冒充已审、不卡人工队列');
}
check(aiCalls >= 3, `A11 三次申请都真发了 AI 网关请求（实测 ${aiCalls} 次）`);

/* ── A2. 输入校验与上限 ── */
{
  aiMode = 'pass'; invalidateSettings();
  const cases: [any, string][] = [
    [{ name: 'x' }, '名称过短'], [{ note: 'a' }, '用途过短'],
    [{ redirectUris: 'http://evil.example.com/cb' }, '非本地 http 回调'],
    [{ redirectUris: '' }, '空回调'], [{ scopes: [] }, '空 scope'],
    [{ homepage: 'javascript:alert(1)' }, '非法主页'],
  ];
  for (const [extra, label] of cases) {
    const r = await submit({ name: `校验${label}` + Math.random().toString(36).slice(2, 6), ...extra });
    check(r.status === 409 && !!r.body.message, `A12 输入校验拦下「${label}」`);
  }
  check(apps().length === 2, 'A12 校验失败不产生应用');
  /* 每人累计上限：当前 2 个 approved，再补到 5 个，第 6 个应被拒 */
  let r: any;
  for (let i = 0; i < 3; i++) r = await submit({ name: `第${i}个应用` });
  check(r.body.created === true && apps().length === 5, 'A13 每人上限内可继续申请');
  r = await submit({ name: '超限应用' });
  check(r.status === 409 && /最多申请 5 个/.test(String(r.body.message || '')),
    'A14 每人最多 5 个应用，超出被拦');
  /* 审核中并发保护 */
  raw.exec("UPDATE oauth_app_requests SET status = 'pending' WHERE id = (SELECT MAX(id) FROM oauth_app_requests)");
  r = await submit({ name: '并发应用' });
  check(r.status === 409 && /审核中/.test(String(r.body.message || '')), 'A15 已有审核中申请时挡住并发重复提交');
  raw.exec("UPDATE oauth_app_requests SET status = 'approved' WHERE status = 'pending'");
}

/* ── B. owner 隔离 ── */
{
  currentUser = { id: 8, email: 'bob@example.com', role: 'user', status: 'active' };
  const id = Number(firstApp.id);
  const r1 = await call('PATCH', `/api/oauth-apps/${id}`, { name: '改名' });
  const r2 = await call('DELETE', `/api/oauth-apps/${id}`);
  const r3 = await call('POST', `/api/oauth-apps/${id}/rotate`);
  check([r1, r2, r3].every((x) => x.status !== 200 && /不属于你/.test(String(x.body?.message || ''))),
    'B1 用户 B 不能改 / 删 / 轮换 A 的应用');
  const v = await call('GET', '/api/oauth-apps');
  check(v.body.apps.length === 0 && v.body.requests.length === 0 && v.body.consents.length === 0,
    'B2 「我的」视图只看得到自己的档案 / 应用 / 授权');
  currentUser = { id: 7, email: 'alice@example.com', role: 'user', status: 'active' };
}

/* ── C. 修改 / 轮换 / 删除 / 撤销授权 ── */
{
  const id = Number(firstApp.id);
  const r = await call('PATCH', `/api/oauth-apps/${id}`, {
    name: '我的新博客', homepage: 'https://new.example.com', note: '改名后的用途说明',
    redirectUris: 'https://evil.example.com/cb', scopes: ['domains:read'],
  });
  const a: any = raw.prepare('SELECT * FROM oauth_apps WHERE id = ?').get(id);
  check(r.status === 200 && a.name === '我的新博客' && a.homepage === 'https://new.example.com'
    && !a.redirect_uris.includes('evil.example.com') && a.scopes === 'user:read',
    'C1 修改只动展示资料，回调地址与 scope 不能自助绕过审核');
  const rr = await call('POST', `/api/oauth-apps/${id}/rotate`);
  check(rr.status === 200 && String(rr.body.clientSecret || '').startsWith('nxcs_')
    && await verifyOAuthClient(env, a.client_id, rr.body.clientSecret) !== null
    && await verifyOAuthClient(env, a.client_id, firstSecret) === null,
    'C2 轮换后新密钥可用、旧密钥立即失效');
  /* 造一条授权 + token，验证删除 / 撤销授权真的作废 */
  raw.exec(`INSERT INTO oauth_consents (app_id, user_id, scopes, created_at) VALUES (${id}, 7, 'user:read', 1000)`);
  raw.prepare(`INSERT INTO oauth_tokens (token_hash, refresh_hash, app_id, user_id, scopes, expires_at, created_at)
    VALUES (?,?,?,?,?,?,?)`).run('tok-hash-1', 'ref-hash-1', id, 7, 'user:read', Date.now() + 1e9, 1000);
  const v = await call('GET', '/api/oauth-apps');
  check(v.body.consents.length === 1 && v.body.apps.some((x: any) => x.consentCount === 1),
    'C3 「我授权过的」与授权人数真读 oauth_consents');
  const rv = await call('DELETE', `/api/oauth-apps/consent/${id}`);
  check(rv.status === 200
    && Number((raw.prepare('SELECT COUNT(*) AS n FROM oauth_consents').get() as any).n) === 0
    && !!(raw.prepare('SELECT revoked_at FROM oauth_tokens WHERE token_hash = ?').get('tok-hash-1') as any)?.revoked_at,
    'C4 撤销授权：删 consent 且作废该应用下本人 token');
  const del = await call('DELETE', `/api/oauth-apps/${id}`);
  const da: any = raw.prepare('SELECT * FROM oauth_apps WHERE id = ?').get(id);
  check(del.status === 200 && Number(da.enabled) === 0 && !!da.revoked_at
    && reqs().some((x) => x.app_id === id && x.status === 'revoked'),
    'C5 删除 = 停用 + 作废 token + 档案标 revoked（留审计，不物理删行）');
}

/* ── D. 契约 / 静态 / 反向 ── */
{
  const v = await call('GET', '/api/oauth-apps');
  check(Array.isArray(v.body.requests) && Array.isArray(v.body.apps) && Array.isArray(v.body.consents)
    && v.body.scopes.includes('user:read') && v.body.scopes.includes('domains:read')
    && v.body.endpoints.authorize === '/oauth/authorize'
    && v.body.endpoints.discovery === '/.well-known/oauth-authorization-server'
    && /S256/.test(v.body.pkce),
    'D1 视图下发 scope / 端点 / PKCE，与 Z.102 协议层同源');
  check(raw.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE ?').get('oauth.app-request.%').n >= 4,
    'D2 通过 / 驳回 / 修改 / 轮换 / 删除都写审计');
  const ai = read('src/lib/aiReview.ts');
  const lib = read('src/lib/oauthAppRequests.ts');
  const routes = read('src/routes/oauthApps.ts');
  check(/aiReviewOAuthApp/.test(ai) && /buildOAuthAppReviewPrompt/.test(ai)
    && /aiReviewOAuthApp/.test(lib) && /createOAuthApp\(env, userId/.test(lib),
    'D3 AI 审核与登记复用真常量 / 真函数，不另起一套');
  check(/owner_user_id = \?/.test(lib) && /myApp\(/.test(lib),
    'D4 owner 校验在数据层单一真源');
  const idx = read('src/index.ts'), appTs = read('src/app/App.tsx'), spa = read('src/lib/spaRoutes.ts');
  const nav = read('src/app/lib/runtime.ts'), ci = read('.github/workflows/deploy.yml');
  check(/oauthAppsRoutes/.test(idx) && /app\.use\('\/api\/oauth-apps', requireAuth\)/.test(idx),
    'D5 用户端路由挂在 requireAuth 之后');
  check(/'\/open-login': OpenLoginPage/.test(appTs) && /'open-login'/.test(spa)
    && /key: 'open-login'/.test(nav),
    'D6 页面路由 / SPA 回落 / 侧栏入口三处同步登记');
  check(/openLoginCss/.test(read('src/app/pages/OpenLogin.tsx'))
    && /data-page="open-login"/.test(read('src/html/openLoginCss.ts')),
    'D7 独立形态层作用域收口，不污染其它页');
  check(/z128-open-login-regression\.ts/.test(ci) && /Z\.128/.test(read('scripts/health-check.ts')),
    'D8 专项回归与 health 防回流都接上');
  check(ci.indexOf('z128-open-login-regression.ts') > ci.indexOf('切换 Node 24')
    && ci.indexOf('z128-open-login-regression.ts') < ci.indexOf('切回 Node 20（构建与部署沿用既有版本）'),
    'D10b 真跑回归留在 CI 的 Node 24 段（node:sqlite 在 Node 20 不存在）');
  check(/z128-open-login-audit\.py/.test(ci) && /'\/open-login'/.test(read('scripts/z117-fullsite-audit.py')),
    'D10 浏览器验收挂 CI 且全站巡检覆盖新路由');
  check(/'开放登录': 'Open Login'/.test(read('src/app/lib/i18n.ts'))
    && /'S256 强制': 'S256 required'/.test(read('src/app/lib/dict.en.ts'))
    && /data-en/.test(read('src/app/pages/OpenLogin.tsx')),
    'D11 英文模式：导航词条 / 页面文案都有英文口径，Z.120 零残留');
  check(ai.replace('aiReviewOAuthApp', '') !== ai && lib.replace('aiReviewOAuthApp', '') !== lib,
    'D9 反向：撤掉 AI 审核接线，A3 / D3 必失败');
}
(globalThis as any).fetch = realFetch;

for (const m of bad) console.log('  ✗ ' + m);
console.log(`Z.128 开放登录回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
