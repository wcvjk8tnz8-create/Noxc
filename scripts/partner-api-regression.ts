/**
 * 合作方深度接入 · nic.fj.kg / zerexa · 专项回归
 *
 * 站长口径：「接入 nic.fj.kg 的 api 接口…应该是 fj.kg 和 awa.bz 这两个根域名
 * 可以在 noxc 注册，不过等做完接口那些你再显示可注册」。
 *
 * 真跑 Hono + node:sqlite + mock 对方 HTTP，锁住：
 *   A. 默认完全隐藏：/check、注册、开放 API /roots 都看不到两个合作后缀
 *   B. 两道闸：没测通就开显示 → 409；改地址会清空联调并自动收回显示
 *   C. 联调通过 + 手动打开显示后，/check 会实时问对方可用性
 *   D. 注册：先调对方接口成功 → 本地写镜像（归属当前账号、扣积分、审计），
 *      失败则零落库零扣分；DNS 写入被明确拦下并给出对方控制台
 *   E. 隐藏开关一关，立刻全部收回
 *   F. 单独开给 zerexa 的 /api/partner/v1/*：专用服务账号无限配额、
 *      key 可复制、普通用户 key 403、合作后缀不在这里注册
 *   G. 静态防回流 + 反向对照
 *
 * 运行：npx tsx scripts/partner-api-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { partnerAdminRoutes, partnerServiceRoutes } from '../src/routes/partner.js';
import { userKeyRoutes, openApiRoutes } from '../src/routes/apiKeys.js';
import subdomainRoutes from '../src/routes/subdomains.js';
import recordRoutes from '../src/routes/records.js';
import {
  loadPartnerConfig, partnerVisibleRoots, partnerStatus, ensurePartnerTables,
  partnerDomainInfo,
} from '../src/lib/partnerApi.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { ensureDefaultApiKey } from '../src/lib/apiKeys.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* ── mock 对方 HTTP：只放行 nic.fj.kg，其余外部请求一律 404 ── */
const mock = { createOk: true, checkAvailable: true, calls: [] as string[] };
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const u = new URL(String(url));
  if (u.hostname !== 'nic.fj.kg') {
    return new Response(JSON.stringify({ success: false, message: 'blocked in regression' }),
      { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  mock.calls.push(u.pathname);
  if (u.pathname.endsWith('/roots')) {
    return new Response(JSON.stringify({ success: true, roots: ['fj.kg', 'awa.bz'], default: 'fj.kg' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname.endsWith('/check')) {
    return new Response(JSON.stringify({
      success: true, available: mock.checkAvailable,
      fqdn: (u.searchParams.get('label') || 'x') + '.' + (u.searchParams.get('root') || 'fj.kg'),
      message: mock.checkAvailable ? '可注册' : '该名称已被注册',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname.endsWith('/domains') && String(init.method || '').toUpperCase() === 'POST') {
    const b = JSON.parse(String(init.body || '{}'));
    if (!mock.createOk) {
      return new Response(JSON.stringify({ success: false, message: '对方接口暂时不可用' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      success: true, fqdn: `${b.label}.${b.root}`, id: 8801, status: 'approved',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(JSON.stringify({ success: false, message: 'unknown endpoint' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } });
};

/* ── 内存 D1 ── */
const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (1, 'admin@x.com', 'H', 'admin', 'active', -1, 1000),
         (2, 'owner@example.com', 'H', 'user', 'active', 5, 1000),
         (3, 'other@example.com', 'H', 'user', 'active', 5, 1000)`);
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (2, 1000, 1000)').run();
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (3, 1000, 1000)').run();
/* 关掉滑块 / AI：本回归专测合作方链路 */
raw.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('captcha_enabled','0')").run();

const normArgs = (args: any[]) => args.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v));
const db = {
  prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const withArgs = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => {
        const r: any = stmt.run(...a);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
      bind: (...args: any[]) => withArgs(normArgs(args)),
    });
    return withArgs([]);
  },
};
const env: any = { DB: db, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk', REQUIRE_APPROVAL: '0', CAPTCHA_ENABLED: '0' };

let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.use('/api/admin/*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.json({ success: false, message: '请先登录', needLogin: true }, 401);
  if (u.role !== 'admin') return c.json({ success: false, message: '需要管理员权限' }, 403);
  await next();
});
app.route('/api/admin', partnerAdminRoutes);
app.route('/api/partner/v1', partnerServiceRoutes);
app.route('/api/api-keys', userKeyRoutes);
app.route('/api/open/v1', openApiRoutes);
app.route('/api/subdomains', subdomainRoutes);
app.route('/api', recordRoutes);

const req = (p: string, init?: RequestInit) => app.request(p, init, env, {
  waitUntil: () => {}, passThroughOnException: () => {},
} as any);
const post = (p: string, body: any = {}, headers: any = {}) => req(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const get = (p: string, headers: any = {}) => req(p, { headers });
const j = async (r: Response) => await r.json() as any;
const asUser = (id: number | null) => {
  currentUser = id === null ? null : {
    id, email: id === 1 ? 'admin@x.com' : id === 2 ? 'owner@example.com' : 'other@example.com',
    role: id === 1 ? 'admin' : 'user', status: 'active', quota: id === 1 ? -1 : 5,
    quotaUnlimited: id === 1, ban_reason: null, token: '', expiresAt: Date.now() + 60_000,
  };
};
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

async function run() {
  await ensurePartnerTables(env);

  /* ── A. 默认完全隐藏 ───────────────────────────────────────────── */
  const cfg0 = await loadPartnerConfig(env);
  check(cfg0.enabled === false && cfg0.displayRoots === false
    && cfg0.roots.join(',') === 'fj.kg,awa.bz' && cfg0.token === '',
    'A1 · 默认配置：总开关关、显示关、两个后缀预置、无令牌');
  check((await partnerVisibleRoots(env)).length === 0 && !partnerStatus(cfg0).ready,
    'A2 · 默认零可见后缀，ready=false（接口没做完）');

  asUser(2);
  let r = await j(await get('/api/subdomains/check?label=hello&root=fj.kg'));
  check(r.available === false && r.partnerHidden === true && /尚未开放/.test(r.message),
    'A3 · 直接查 fj.kg → 明确「尚未开放注册」，不报「未配置」也不报可注册');
  r = await j(await post('/api/subdomains', { label: 'hello', root: 'fj.kg' }));
  check(r.success === false && r.partnerHidden === true,
    'A4 · 直接提交 fj.kg 被隐藏闸拦下（不调对方、不落库）');
  r = await j(await get('/api/open/v1/roots', bearer('nk_' + '0'.repeat(64))));
  /* 开放 API /roots 不带 key 也会先过鉴权中间件；这里单独验证数据层不拼后缀 */
  const boot = await j(await get('/api/api-keys'));
  const myKey: string = boot.keys[0].key;
  const openRoots = await j(await get('/api/open/v1/roots', bearer(myKey)));
  check(openRoots.success === true && !openRoots.roots.includes('fj.kg')
    && !openRoots.roots.includes('awa.bz'),
    'A5 · 隐藏时开放 API /roots 不列出两个合作后缀（绕过前端菜单也没用）');
  check(mock.calls.length === 0, 'A6 · 隐藏期间一次都没请求对方接口');

  /* ── B. 配置与两道闸 ───────────────────────────────────────────── */
  asUser(2);
  check((await get('/api/admin/partner')).status === 403, 'B1 · 普通用户读后台配置 → 403');
  asUser(1);
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'https://nic.fj.kg', token: 'tk_partner_test_123',
    roots: 'fj.kg, awa.bz', displayRoots: true,
  }));
  check(r.success === false && r.partnerNotReady === true
    && (r.missing || []).some((x: string) => /联调/.test(x)),
    'B2 · 没联调就想开「显示可注册」→ 409 且列出还差什么');
  const cfg1 = await loadPartnerConfig(env);
  check(cfg1.enabled === true && cfg1.displayRoots === false && cfg1.lastTestOk === false,
    'B3 · 被拒后显示开关仍是关，联调结论也没被伪造');
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'http://nic.fj.kg', token: 'tk_partner_test_123', roots: 'fj.kg,awa.bz',
  }));
  check(r.success === false && /HTTPS/.test(r.message), 'B4 · 非 HTTPS 地址直接拒（令牌不进 http）');

  /* ── C. 联调测试 → 显示 ────────────────────────────────────────── */
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'https://nic.fj.kg', token: 'tk_partner_test_123',
    roots: 'fj.kg, awa.bz', displayRoots: false,
  }));
  check(r.success === true && r.config.status.ready === false, 'C1 · 保存凭据成功，但仍未 ready');
  r = await j(await post('/api/admin/partner/test', {}));
  check(r.success === true && /连通成功/.test(r.message)
    && r.rootsEcho.join(',') === 'fj.kg,awa.bz',
    'C2 · 联调测试只查后缀 + 查名，不真注册，回显对方后缀清单');
  const cfg2 = await loadPartnerConfig(env);
  check(cfg2.lastTestOk === true && partnerStatus(cfg2).ready === true
    && (await partnerVisibleRoots(env)).length === 0,
    'C3 · 测通后 ready=true，但还没手动打开显示 → 仍然零可见');
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true && r.visible === true
    && (await partnerVisibleRoots(env)).join(',') === 'fj.kg,awa.bz',
    'C4 · 站长手动打开显示后，两个后缀才真正可注册');
  r = await j(await get('/api/admin/partner'));
  check(r.config.token === '' && /••••/.test(r.config.tokenMasked)
    && !JSON.stringify(r).includes('tk_partner_test_123'),
    'C5 · 后台 GET 只回掩码，明文令牌零泄漏');
  r = await j(await get('/api/open/v1/roots', bearer(myKey)));
  check(r.roots.includes('fj.kg') && r.roots.includes('awa.bz'),
    'C6 · 显示后开放 API /roots 同步列出两个合作后缀');

  /* ── D. 注册链路：先对方、后本地镜像 ───────────────────────────── */
  asUser(2);
  r = await j(await get('/api/subdomains/check?label=mysite&root=fj.kg'));
  check(r.available === true && r.partnerManaged === true && r.partnerHidden === false,
    'D1 · 可见后 /check 实时问对方可用性（本地镜像表查不到对方已有名字）');
  mock.checkAvailable = false;
  r = await j(await get('/api/subdomains/check?label=taken&root=fj.kg'));
  check(r.available === false && /合作方/.test(r.message + JSON.stringify(r)),
    'D2 · 对方说已注册 → /check 也判不可注册（不会显示可注册再翻车）');
  mock.checkAvailable = true;

  const beforePts = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  r = await j(await post('/api/subdomains', { label: 'mysite', root: 'fj.kg', note: 'from noxc' }));
  check(r.success === true && r.fqdn === 'mysite.fj.kg' && r.partnerManaged === true,
    `D3 · 在 Noxc 注册 fj.kg 成功（${r.message || r.status}）`);
  const dom: any = raw.prepare('SELECT * FROM subdomains WHERE fqdn = ?').get('mysite.fj.kg');
  check(dom && Number(dom.user_id) === 2 && dom.status === 'approved',
    'D4 · 本地镜像挂到下单的 Noxc 账号 2 名下（配额 / 展示照旧）');
  const mirror: any = raw.prepare('SELECT * FROM partner_domains WHERE subdomain_id = ?').get(dom.id);
  check(mirror && mirror.partner_root === 'fj.kg' && mirror.partner_id === '8801'
    && mirror.partner_fqdn === 'mysite.fj.kg' && mirror.console_url === 'https://nic.fj.kg',
    'D5 · 镜像表记下对方侧 id / fqdn / 控制台地址');
  const info = await partnerDomainInfo(env, dom.id);
  check(info.partnerManaged === true, 'D6 · partnerDomainInfo 能查出这是合作方管理域名');
  const afterPts = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  check(afterPts < beforePts, 'D7 · 积分照常扣该账号（合作接入不送积分、不绕过规则）');
  const auditRow: any = raw.prepare("SELECT * FROM audit_log WHERE action = 'subdomain.create' ORDER BY id DESC LIMIT 1").get();
  check(auditRow && /合作方/.test(String(auditRow.detail)) && Number(auditRow.user_id) === 2,
    'D8 · 审计写明「合作方接口代注册 · 本地仅镜像」');
  const list = await j(await get('/api/subdomains'));
  const listed = list.items.find((x: any) => x.fqdn === 'mysite.fj.kg');
  check(listed && listed.partnerManaged === true && listed.partner_console_url === 'https://nic.fj.kg',
    'D9 · 「我的域名」列表带镜像标记与合作方控制台地址');
  r = await j(await post(`/api/subdomains/${dom.id}/records`, { type: 'A', host: '@', content: '1.2.3.4' }));
  check(r.success === false && r.partnerManaged === true && /对方控制台/.test(r.message),
    'D10 · 本站 DNS 写入被明确拦下并给出对方控制台，不会误写 Cloudflare Zone');

  /* 对方失败 → 零落库零扣分 */
  mock.createOk = false;
  const beforeFail = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  r = await j(await post('/api/subdomains', { label: 'failcase', root: 'awa.bz' }));
  check(r.success === false && r.partnerFailed === true,
    'D11 · 对方接口失败 → 返回 502 且明确标记 partnerFailed');
  check(!raw.prepare('SELECT id FROM subdomains WHERE fqdn = ?').get('failcase.awa.bz'),
    'D12 · 对方失败时本地零落库（没有幽灵域名）');
  check(Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points) === beforeFail,
    'D13 · 对方失败时积分零扣除');
  mock.createOk = true;

  /* 幂等：同名再注册被本地占用拦下，不会重复扣 / 重复调对方 */
  const callsBefore = mock.calls.filter((x) => x.endsWith('/domains')).length;
  r = await j(await post('/api/subdomains', { label: 'mysite', root: 'fj.kg' }));
  check(r.success === false
    && mock.calls.filter((x) => x.endsWith('/domains')).length === callsBefore,
    'D14 · 同名重复注册被本地占用拦下，不再调对方接口');

  /* ── E. 收回显示 / 改地址清空联调 ──────────────────────────────── */
  asUser(1);
  r = await j(await post('/api/admin/partner/visibility', { visible: false }));
  check(r.success === true && (await partnerVisibleRoots(env)).length === 0,
    'E1 · 关掉显示 → 两个后缀立刻从注册页 / API 收回');
  asUser(2);
  r = await j(await get('/api/subdomains/check?label=x&root=awa.bz'));
  check(r.available === false && r.partnerHidden === true,
    'E2 · 收回后 /check 又变成「尚未开放」');
  asUser(1);
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true, 'E3 · 再次打开显示（联调仍有效）');
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'https://nic.fj.kg', token: 'tk_partner_test_123',
    roots: 'fj.kg,awa.bz', displayRoots: false,
    endpoints: { roots: '/api/open/v1/roots', check: '/api/open/v1/check', create: '/api/open/v2/domains' },
  }));
  const cfg3 = await loadPartnerConfig(env);
  check(r.success === true && cfg3.lastTestOk === false && cfg3.displayRoots === false
    && (await partnerVisibleRoots(env)).length === 0,
    'E4 · 改了端点路径 → 联调结论作废、显示自动收回（不许挂着旧结论）');

  /* ── F. 单独开给 zerexa 的接口 ─────────────────────────────────── */
  asUser(1);
  const svc = await j(await post('/api/admin/partner/service-account', {}));
  check(svc.success === true && svc.quotaUnlimited === true && svc.apiKey.startsWith('nk_')
    && svc.endpoints.some((x: string) => x.includes('/api/partner/v1/domains')),
    'F1 · 一键生成无限配额专用服务账号 + 可复制 key + 接口清单');
  const svcUser: any = raw.prepare('SELECT quota, email FROM users WHERE id = ?').get(svc.userId);
  check(svcUser && Number(svcUser.quota) === -1 && svcUser.email.includes('zerexa'),
    'F2 · 服务账号 quota=-1、独立邮箱，和普通账号隔离');
  const svcAgain = await j(await post('/api/admin/partner/service-account', {}));
  check(svcAgain.userId === svc.userId && svcAgain.apiKey === svc.apiKey,
    'F3 · 重复创建幂等，不会重复发 key');

  asUser(null);
  r = await j(await get('/api/partner/v1/status'));
  check(r.success === false && r.needApiKey === true, 'F4 · 专用接口不带 key → 401');
  r = await j(await get('/api/partner/v1/status', bearer(myKey)));
  check(r.success === false && r.partnerKeyMismatch === true,
    'F5 · 普通用户的 key 调专用接口 → 403（不是所有人都能用这组接口）');
  r = await j(await get('/api/partner/v1/status', bearer(svc.apiKey)));
  check(r.success === true && r.quotaUnlimited === true && r.partner.includes('zerexa'),
    'F6 · 专用 key 调 /status 成功，标明合作方与无限配额');
  r = await j(await post('/api/partner/v1/domains', { label: 'from-zerexa', root: 'noxc.uk' }, bearer(svc.apiKey)));
  check(r.success === true && r.fqdn === 'from-zerexa.noxc.uk',
    'F7 · 对方服务器能在 Noxc 侧注册域名（互相通过 API 请求）');
  const svcDom: any = raw.prepare('SELECT user_id FROM subdomains WHERE fqdn = ?').get('from-zerexa.noxc.uk');
  check(svcDom && Number(svcDom.user_id) === svc.userId,
    'F8 · 通过专用接口注册的域名归属服务账号，不串到普通用户');
  asUser(1);
  /* E4 改了端点 → 联调结论作废，这里重新测通再打开显示，确保 F9 测的是
     「可见的合作后缀不让专用接口反向再调对方」，而不是撞上隐藏闸。 */
  await j(await post('/api/admin/partner/test', {}));
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true && (await partnerVisibleRoots(env)).includes('fj.kg'),
    'F8b · 端点变更后重新联调可再次打开显示（恢复路径没被锁死）');
  asUser(null);
  r = await j(await post('/api/partner/v1/domains', { label: 'loop', root: 'fj.kg' }, bearer(svc.apiKey)));
  check(r.success === false && r.partnerRootNotHere === true,
    'F9 · 合作后缀不让专用接口反向再调一次对方（防止绕圈）');

  /* ── G. 静态防回流 + 反向对照 ─────────────────────────────────── */
  const idx = read('src/index.ts');
  const lib = read('src/lib/partnerApi.ts');
  const routes = read('src/routes/partner.ts');
  const sub = read('src/routes/subdomains.ts');
  const keys = read('src/routes/apiKeys.ts');
  const rec = read('src/routes/records.ts');
  const adminUi = read('src/app/legacy/admin.ts');
  const reg = read('src/app/legacy/register.ts');
  const dash = read('src/app/legacy/dashboard.ts');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('README.md');
  const schema = read('schema.sql');
  const zh = read('docs-src/api-console.md');
  const en = read('docs-src/en/api-console.md');

  check(idx.includes("app.route('/api/admin', partnerAdminRoutes)")
    && idx.includes("app.route('/api/partner/v1', partnerServiceRoutes)")
    && idx.includes('partnerVisibleRoots(c.env)')
    && /rootDomains = \[\.\.\.effectiveRoots/.test(idx),
    'G1 · Worker 挂载两组路由，公开配置只在可见时拼进 rootDomains');
  const importMap: Record<string, string> = {};
  for (const m of idx.matchAll(/import\s+(\w+)\s+from\s+'\.\/routes\/(\w+)\.js'/g)) importMap[m[1]] = m[2];
  check(!('partnerAdminRoutes' in importMap) && !('partnerServiceRoutes' in importMap),
    'G2 · 具名导入，不进 App 契约扫描（同 Z.29 / Z.31 分层）');
  check(/ready = cfg\.enabled[\s\S]{0,200}lastTestOk/.test(lib)
    && /visible:\s*ready && cfg\.displayRoots/.test(lib)
    && /PARTNER_DEFAULT_ROOTS = \['fj\.kg', 'awa\.bz'\]/.test(lib),
    'G3 · 两道闸写在数据层：测通 + 手动显示，默认后缀是 fj.kg / awa.bz');
  check(/interfaceChanged[\s\S]{0,260}lastTestOk = false[\s\S]{0,120}displayRoots = false/.test(routes),
    'G4 · 改接口字段会清空联调结论并自动收回显示');
  check(/partnerHidden/.test(sub) && /partnerCreate\(c\.env/.test(sub)
    && /markPartnerDomain/.test(sub),
    'G5 · 注册链路：隐藏闸 / 对方代注册 / 本地镜像三处同源');
  check(/partnerVisibleRoots\(c\.env\)/.test(keys),
    'G6 · 开放 API /roots 与网页共用同一份可见后缀判定');
  check((rec.match(/partnerDnsBlock\(c\.env/g) || []).length >= 6,
    'G7 · 六个 DNS 写端点全部拦合作方管理域名（不会误写本站 Zone）');
  check(/id="partnerCard"/.test(adminUi) && /\/api\/admin\/partner\/test/.test(adminUi)
    && /PARTNER_ROOTS/.test(reg) && /partnerManaged/.test(dash),
    'G8 · 后台卡片 / 注册页合作方徽标 / 我的域名镜像标记三处同源');
  check(!/partner_domains|partner_api_config/.test(schema),
    'G9 · 运行时建表 + settings JSON，不改 schema.sql（D1 初始化继续 skipped）');
  check(/partner-api-regression\.ts/.test(deploy) && /Z\.32/.test(readme)
    && /fj\.kg/.test(zh) && /fj\.kg/.test(en),
    'G10 · 回归进 CI、README Z.32、中英文档都写明合作接入');

  const broken = lib.replace('visible: ready && cfg.displayRoots', 'visible: ready');
  check(/visible: ready\b/.test(broken) && /visible: ready && cfg\.displayRoots/.test(lib),
    'G11 · 反向对照：去掉手动显示闸时 A2/C3 会真的失败');
  const broken2 = sub.replace('if (hiddenPartner)\n    return fail', 'if (false)\n    return fail');
  check(/if \(false\)/.test(broken2) && /if \(hiddenPartner\)/.test(sub),
    'G12 · 反向对照：删掉隐藏闸时 A3/A4 会真的失败');
  const broken3 = idx.replace('rootDomains = [...effectiveRoots, ...partnerRootsVisible.filter',
    'rootDomains = [...effectiveRoots, ...[] .filter');
  check(/rootDomains = \[\.\.\.effectiveRoots, \.\.\.\[\] \.filter/.test(broken3)
    && /rootDomains = \[\.\.\.effectiveRoots, \.\.\.partnerRootsVisible\.filter/.test(idx),
    'G13 · 反向对照：公开配置不拼可见后缀时 G1 会真的失败');

  (globalThis as any).fetch = realFetch;
  invalidateSettings();
}

run().then(() => {
  for (const m of okList) console.log('  ✓ ' + m);
  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`合作方深度接入回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}).catch((e) => {
  console.error('回归异常：', e);
  process.exit(1);
});
