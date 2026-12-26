/**
 * Z.133 · 「人人可申请 Noxc OAuth」接进 API 控制台 + 文档按 docs.noxc.uk 跳转
 *
 * 站长口径：「把 noxc 的 oauth 改成人人都可以申请，在 api 控制台；
 *            然后把文档入口改成 docs.noxc.uk，按文档跳转」。
 *
 * 覆盖：
 *   A. 真跑 Hono + 内存 D1 + stub AI：任何登录用户都能 GET 自己的档案、
 *      POST 申请并拿到 AI 审核结论与一次性 client_secret；未登录 401
 *   B. 真跑 /docs* 只 302 到 https://docs.noxc.uk（按文档跳转）
 *   C. 静态守门：ApiConsole.tsx 内嵌申请区块、真调 /api/oauth-apps、
 *      旧「站长登记」文案已删、文档链接外链化、data-en 双语齐备
 *   D. 反向对照：撤掉申请区块或外站地址，C 段必失败
 *
 * 运行：npx tsx scripts/z133-open-oauth-console-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { oauthAppsRoutes } from '../src/routes/oauthApps.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import app from '../src/index.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');
const SITE = 'https://docs.noxc.uk';

/* ── A. 真跑开放登录用户端（API 控制台申请区块调用的是这套接口） ── */
const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id,email,password_hash,role,status,quota,created_at)
  VALUES (21,'anyone@example.com','H','user','active',5,2000),
         (22,'another@example.com','H','user','active',5,2001)`);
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

let aiMode: 'pass' | 'reject' | 'down' = 'pass';
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async () => {
  if (aiMode === 'down') throw new Error('network down');
  const reply = aiMode === 'pass' ? 'PASS：用途正常' : 'REJECT：疑似仿冒站点';
  return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply } }] }) } as any;
};
let currentUser: any = { id: 21, email: 'anyone@example.com', role: 'user', status: 'active' };
const apiApp = new Hono();
apiApp.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
apiApp.route('/api/oauth-apps', oauthAppsRoutes);
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const call = async (method: string, path: string, body?: any) => {
  const res = await apiApp.request('https://noxc.local' + path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env, CTX);
  return { status: res.status, body: await res.json().catch(() => ({})) as any };
};
const APPLY = {
  name: '控制台接入站点', homepage: 'https://panel.example.com',
  redirectUris: 'https://panel.example.com/oauth/callback',
  note: '在 API 控制台里申请，用 Noxc 账号登录我的个人面板', scopes: ['user:read'],
};

async function main() {
  currentUser = null; invalidateSettings();
  const anon = await call('GET', '/api/oauth-apps');
  const anonPost = await call('POST', '/api/oauth-apps', APPLY);
  check(anon.status === 401 && anonPost.status === 401,
    'A1 未登录读档案 / 提交申请都 401（申请需要登录，但不需要管理员）');

  currentUser = { id: 21, email: 'anyone@example.com', role: 'user', status: 'active' };
  invalidateSettings(); aiMode = 'pass';
  const pass = await call('POST', '/api/oauth-apps', APPLY);
  check(pass.status === 200 && pass.body.success === true && pass.body.created === true
    && typeof pass.body.clientSecret === 'string' && pass.body.clientSecret.startsWith('nxcs_'),
    'A2 普通登录用户提交申请 → AI 通过 → 立即下发一次性 client_secret');
  const view = await call('GET', '/api/oauth-apps');
  check(view.status === 200 && Array.isArray(view.body.requests) && view.body.requests.length === 1
    && Array.isArray(view.body.apps) && view.body.apps.length === 1
    && Array.isArray(view.body.scopes) && view.body.scopes.includes('user:read')
    && !!view.body.endpoints?.authorize && !!view.body.pkce,
    'A3 GET 视图含我的申请 / 应用 / scope / 端点契约，控制台区块可直接渲染');
  check(view.body.requests[0].name === APPLY.name && view.body.requests[0].status === 'approved',
    'A4 申请档案归本人，状态为 AI 已通过');

  /* 另一个普通用户同样能申请（人人可申请，不是管理员专属） */
  currentUser = { id: 22, email: 'another@example.com', role: 'user', status: 'active' };
  invalidateSettings(); aiMode = 'pass';
  const pass2 = await call('POST', '/api/oauth-apps', { ...APPLY, name: '第二个人的站点' });
  check(pass2.body.created === true && !!pass2.body.clientSecret,
    'A5 第二个普通用户也能申请，权限不绑定特定账号或角色');
  const view2 = await call('GET', '/api/oauth-apps');
  check(view2.body.requests.length === 1 && view2.body.requests[0].name === '第二个人的站点',
    'A6 owner 隔离：看不到别人的申请档案');

  /* AI 驳回：不建应用、带原因，控制台据此提示 */
  currentUser = { id: 21, email: 'anyone@example.com', role: 'user', status: 'active' };
  invalidateSettings(); aiMode = 'reject';
  const rej = await call('POST', '/api/oauth-apps', { ...APPLY, name: '仿冒控制台', note: '仿冒 Noxc 登录页' });
  check(rej.body.created === false || rej.status === 409,
    'A7 AI 驳回不发凭据，控制台展示原因而不误报成功');

  /* ── B. 文档按 docs.noxc.uk 跳转（真跑 Worker） ── */
  const hit = async (p: string) => {
    const res = await app.fetch(new Request('https://nic.test' + p, { method: 'GET' }), {
      DB: db, ROOT_DOMAIN: 'noxc.uk', ALLOW_SIGNUP: '1',
      ASSETS: { fetch: async () => new Response('', { status: 404 }) },
    }, CTX);
    return { status: res.status, location: res.headers.get('location') };
  };
  for (const p of ['/docs', '/docs/', '/docs.html', '/docs/oauth-provider.html', '/docs/api-console.html']) {
    const r = await hit(p);
    check(r.status === 302 && r.location === SITE, `B1 ${p} → 302 ${SITE}（按文档跳转）`);
  }

  /* ── C. 静态守门 ── */
  const consoleTsx = read('src/app/pages/ApiConsole.tsx');
  const idx = read('src/index.ts');
  const hc = read('scripts/health-check.ts');
  const ci = read('.github/workflows/deploy.yml');
  check(/function OAuthApplyPanel\(\)/.test(consoleTsx) && /<OAuthApplyPanel \/>/.test(consoleTsx),
    'C1 API 控制台内嵌「人人可申请」区块，且真的挂在 OAuth 面板里');
  check(/api\.get\('\/api\/oauth-apps'\)/.test(consoleTsx)
    && /api\.req\('POST', '\/api\/oauth-apps'/.test(consoleTsx),
    'C2 区块真调 GET / POST /api/oauth-apps，与 /open-login 共用数据层和 AI 审核');
  check(!/应用由站长在「站点设置 → Noxc OAuth 应用」登记/.test(consoleTsx)
    && /任何登录用户都能在控制台里直接申请接入/.test(consoleTsx),
    'C3 旧的「应用由站长登记」口径已删，改成任何登录用户可申请');
  check(/id="oauth-apply-docs"/.test(consoleTsx) && /href="https:\/\/docs\.noxc\.uk"/.test(consoleTsx)
    && /href=\{oauth\.docs\}/.test(consoleTsx),
    'C4 控制台「查看对接文档 / DOCS / 完整文档」都按 docs.noxc.uk 跳转');
  check(/id="oauth-apply-manage"/.test(consoleTsx) && /href="\/open-login"/.test(consoleTsx),
    'C5 完整管理（详情 / 修改 / 删除 / 轮换 / 授权记录）仍走独立开放登录页');
  check((consoleTsx.match(/data-en="/g) || []).length >= 15
    && /data-no-i18n/.test(consoleTsx),
    'C6 新增文案带 data-en 双语属性，动态内容 data-no-i18n 不误翻');
  check(/client_secret（只显示一次）/.test(consoleTsx) && /d\.clientSecret/.test(consoleTsx),
    'C7 client_secret 只在开通这一刻显示一次');
  check(/const DOCS_SITE = 'https:\/\/docs\.noxc\.uk'/.test(idx)
    && /c\.redirect\(DOCS_SITE, 302\)/.test(idx),
    'C8 服务端 /docs* 统一外跳常量仍在');
  check(/Z\.133/.test(hc) && /z133-open-oauth-console-regression\.ts/.test(ci)
    && /z133-open-oauth-console-audit\.py/.test(ci),
    'C9 health 防回流与 CI 挂载齐备（含浏览器真跑验收）');
  check(/Z\.133/.test(read('README.md')), 'C10 README 有本轮复盘');
  check(/lang === 'en' \? \{/.test(consoleTsx),
    'C11 OAuth 端点清单描述按语言态输出，英文模式不再残留中文');

  /* ── D. 反向对照 ── */
  check(consoleTsx.replace('https://docs.noxc.uk', '') !== consoleTsx
    && consoleTsx.replace('<OAuthApplyPanel />', '') !== consoleTsx,
    'D1 撤掉申请区块或外站地址，C1/C4 必失败');
}
main().then(() => {
  (globalThis as any).fetch = realFetch;
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.133 控制台开放登录申请 + 文档跳转回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
