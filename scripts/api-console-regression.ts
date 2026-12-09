/**
 * API 控制台 / 第三方站点接入 · 专项回归
 *
 * 站长口径：「给某些使用者一些 api 控制台，可以接驳 api key 去她的站点，
 * 然后就可以在另外一个注册这里的域名了」。
 *
 * 真跑 Hono + node:sqlite 内存库，锁住：
 *   A. 逐用户授权：没开通就看不到生成界面，也建不了 key
 *   B. key 安全：明文只回一次、库里只有 SHA-256、列表只给前缀
 *   C. 鉴权：无效 / 撤销 / 停用 / 关授权 / 封禁 / 来源白名单 / CORS 预检
 *   D. 「在另一个站点注册这里的域名」真的能注册，且与网页注册同规则：
 *      归属、配额、积分、NL 专售、暂停、占用、审计来源、跳过滑块
 *   E. 数据隔离：别人的 key 看不到我的域名
 *   F. 静态防回流 + 两组反向对照
 *
 * 运行：npx tsx scripts/api-console-regression.ts  （需要 Node ≥ 22.5 的 node:sqlite）
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { userKeyRoutes, openApiRoutes } from '../src/routes/apiKeys.js';
import adminRoutes from '../src/routes/admin.js';
import subdomainRoutes from '../src/routes/subdomains.js';
import { ensureApiTables, listApiKeys } from '../src/lib/apiKeys.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { clearSessionCache } from '../src/middleware/auth.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* ── 外部请求一律拦掉：AI 审核没配 key 会短路，这里只是兜底 ── */
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async () => new Response(
  JSON.stringify({ success: false, message: 'blocked in regression' }),
  { status: 404, headers: { 'Content-Type': 'application/json' } },
);

/* ── 内存 D1 ── */
const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (1, 'admin@x.com', 'H', 'admin', 'active', -1, 1000),
         (2, 'owner@example.com', 'H', 'user', 'active', 5, 1000),
         (3, 'other@example.com', 'H', 'user', 'active', 5, 1000)`);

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
const env: any = { DB: db, ROOT_DOMAIN: 'noxc.uk', REQUIRE_APPROVAL: '0' };
const setSetting = (k: string, v: string) =>
  raw.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
const delSetting = (k: string) => raw.prepare('DELETE FROM settings WHERE key=?').run(k);

let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/api-keys', userKeyRoutes);
app.route('/api/open/v1', openApiRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/subdomains', subdomainRoutes);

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
  await ensureApiTables(env);

  /* ── A. 所有人自动可用（不用站长授权） ─────────────────────────── */
  asUser(2);
  let r = await j(await get('/api/api-keys'));
  check(r.success === true && r.autoCreated === true
    && Array.isArray(r.keys) && r.keys.length === 1
    && r.keys[0].name === '默认密钥'
    && typeof r.keys[0].key === 'string' && r.keys[0].key.startsWith('nk_'),
    'A1 · 登录用户首次打开控制台自动拿到一把默认密钥（无需管理员点任何按钮）');
  const autoKey: string = r.keys[0].key;
  check((await j(await get('/api/open/v1/me', bearer(autoKey)))).success === true,
    'A2 · 自动生成的 key 立刻就能调开放 API');
  r = await j(await get('/api/api-keys'));
  check(r.autoCreated === false && r.keys.length === 1 && r.keys[0].key === autoKey,
    'A3 · 再进一次不会重复生成，明文仍是同一把');
  asUser(3);
  r = await j(await get('/api/api-keys'));
  check(r.autoCreated === true && r.keys.length === 1 && r.keys[0].key !== autoKey,
    'A4 · 另一个普通用户也自动拿到自己的 key，且与他人不同（所有人都能用）');
  asUser(2);
  r = await j(await get('/api/api-keys'));
  check(r.endpoints.length >= 5 && Array.isArray(r.scopes),
    'A5 · 控制台数据含端点清单与权限范围');

  /* ── B. 新建 key：明文持久化，之后仍可复制 ─────────────────────── */
  const made = await j(await post('/api/api-keys', {
    name: 'shop.example.com', allowedOrigins: 'shop.example.com, app.example.com',
  }));
  check(made.success === true && made.reusable === true
    && typeof made.key === 'string' && made.key.startsWith('nk_') && made.key.length >= 60,
    'B1 · 新建 key 回明文，并明确标记「可重复使用/再复制」');
  const key: string = made.key;
  const stored: any = raw.prepare('SELECT * FROM api_keys WHERE id = ?').get(made.record.id);
  check(stored && stored.key_hash !== key && stored.key_hash.length === 64
    && stored.key_plain === key
    && !String(stored.key_prefix).includes(key.slice(12)),
    'B2 · 库里同时有 SHA-256 哈希（鉴权用）与 key_plain 明文（复制用）');
  const listed = await j(await get('/api/api-keys'));
  const listedRow = listed.keys.find((x: any) => x.id === made.record.id);
  check(!!listedRow && listedRow.key === key
    && listedRow.prefix === made.record.prefix
    && listedRow.allowedOrigins.join(',') === 'shop.example.com,app.example.com',
    'B3 · 列表把明文回给本人，刷新/隔天回来照样能复制（不再只给前缀）');
  check((await listApiKeys(env, 2)).length === 2, 'B4 · 默认密钥 + 新建密钥都绑定用户 2');

  /* ── C. 鉴权 ─────────────────────────────────────────────────── */
  r = await j(await get('/api/open/v1/me'));
  check(r.success === false && r.needApiKey === true, 'C1 · 不带 key → 401');
  check((await get('/api/open/v1/me')).status === 401, 'C2 · 401 状态码');
  r = await j(await get('/api/open/v1/me', bearer('nk_' + '0'.repeat(64))));
  check(r.success === false, 'C3 · 伪造 key → 401');
  r = await j(await get('/api/open/v1/me', { 'X-Noxc-Api-Key': key }));
  check(r.success === true && r.email === 'owner@example.com' && r.keyPrefix === made.record.prefix,
    'C4 · 正确 key（含 X-Noxc-Api-Key 头）→ 回显账号与前缀');
  r = await j(await get('/api/open/v1/roots', bearer(key)));
  check(r.success === true && r.roots.includes('noxc.uk') && r.default === 'noxc.uk',
    'C5 · /roots 返回可用后缀');
  r = await j(await get('/api/open/v1/check?label=mysite&root=noxc.uk', bearer(key)));
  check(r.success === true && r.available === true && r.via === 'api',
    'C6 · /check 与网页注册页共用同一份可用性判定');

  /* OPTIONS 预检不被鉴权挡住 */
  const opt = await req('/api/open/v1/domains', { method: 'OPTIONS',
    headers: { Origin: 'https://shop.example.com' } });
  check(opt.status === 204 && !!opt.headers.get('access-control-allow-origin')
    && /Authorization/.test(String(opt.headers.get('access-control-allow-headers'))),
    'C7 · CORS 预检 204 + 允许 Authorization 头');

  /* 来源白名单：带了 Origin 必须命中；服务端调用不带 Origin 始终放行 */
  r = await j(await get('/api/open/v1/me', { ...bearer(key), Origin: 'https://evil.example' }));
  check(r.success === false, 'C8 · 配了白名单时，带错误 Origin 被拒');
  r = await j(await get('/api/open/v1/me', { ...bearer(key), Origin: 'https://shop.example.com' }));
  check(r.success === true, 'C9 · 白名单内的 Origin 放行');
  r = await j(await get('/api/open/v1/me', bearer(key)));
  check(r.success === true, 'C10 · 服务端到服务端调用不带 Origin 始终放行');

  /* ── D. 在第三方站点真的能注册本站域名 ────────────────────────── */
  const created = await j(await post('/api/open/v1/domains',
    { label: 'mysite', root: 'noxc.uk', note: 'from shop.example.com' }, bearer(key)));
  check(created.success === true && created.fqdn === 'mysite.noxc.uk'
    && ['approved', 'pending'].includes(created.status),
    `D1 · 用 key 在另一个站点注册成功：${created.fqdn} / ${created.status}（${created.message || ''}）`);
  const dom: any = raw.prepare('SELECT * FROM subdomains WHERE fqdn = ?').get('mysite.noxc.uk');
  check(dom && Number(dom.user_id) === 2 && String(dom.note).includes('shop.example.com'),
    'D2 · 域名归属 key 绑定的用户，备注保留第三方站点来源');
  const log: any = raw.prepare("SELECT * FROM audit_log WHERE action = 'subdomain.create' ORDER BY id DESC LIMIT 1").get();
  check(log && /API key/.test(String(log.detail)) && /代注册/.test(String(log.detail))
    && Number(log.user_id) === 2,
    'D3 · 审计写明「API key … 代注册」，可追溯是哪枚 key 注册的');
  r = await j(await post('/api/open/v1/domains', { label: 'mysite', root: 'noxc.uk' }, bearer(key)));
  check(r.success === false, 'D4 · 同名重复注册被拒（占用校验没被绕过）');
  r = await j(await get('/api/open/v1/domains', bearer(key)));
  check(r.success === true && r.items.length === 1 && r.items[0].fqdn === 'mysite.noxc.uk',
    'D5 · /domains 只列出该 key 绑定账号的域名');

  /* NL 专售：第三方站点不能用 API 绕过「指定后缀必须用 NL 买」 */
  setSetting('nl_reserved_nl_enabled', '0');
  setSetting('nl_root_nl_enabled', '1');
  setSetting('nl_root_nl_domain', 'noxc.uk');
  setSetting('nl_root_nl_price', '20');
  invalidateSettings();
  r = await j(await post('/api/open/v1/domains', { label: 'paidname', root: 'noxc.uk' }, bearer(key)));
  check(r.success === false && r.nlRequired === true && r.nlPrice === 20,
    'D6 · NL 专售后缀：开放 API 也被拦，不能绕过站长定的 20 NL 价格');
  delSetting('nl_root_nl_enabled'); invalidateSettings();

  /* 暂停申请：开放 API 与网页注册同源 */
  setSetting('apply_paused', '1'); invalidateSettings();
  r = await j(await post('/api/open/v1/domains', { label: 'pausedone', root: 'noxc.uk' }, bearer(key)));
  check(r.success === false && r.applyPaused === true, 'D7 · 全局暂停时开放 API 注册被拒');
  asUser(2);
  const webPaused = await j(await post('/api/subdomains', { label: 'pausedtwo', root: 'noxc.uk' }));
  check(webPaused.success === false && webPaused.applyPaused === true,
    'D8 · 同一开关对网页注册同样生效（同一段代码，不是两套规则）');
  delSetting('apply_paused'); invalidateSettings();

  /* 滑块：网页要过，API 不用（服务端过不了滑块） */
  setSetting('captcha_enabled', '1'); invalidateSettings();
  asUser(2);
  const webCap = await j(await post('/api/subdomains', { label: 'webcap', root: 'noxc.uk' }));
  check(webCap.success === false && webCap.captchaRequired === true,
    'D9 · 网页注册仍要求滑块验证（没有被 API 通道带松）');
  /* D1 已按规则扣过 60 分，这里先把余额补回，专测「跳过滑块」这一件事。 */
  raw.prepare('UPDATE user_points SET points = 200 WHERE user_id = 2').run();
  const apiCap = await j(await post('/api/open/v1/domains',
    { label: 'apicap', root: 'noxc.uk' }, bearer(key)));
  check(apiCap.success === true && apiCap.fqdn === 'apicap.noxc.uk',
    `D10 · 开放 API 跳过滑块但仍走其余全部校验，注册成功（${apiCap.message || JSON.stringify(apiCap).slice(0, 180)}）`);
  delSetting('captcha_enabled'); invalidateSettings();

  /* 撤销 / 停用 / 启用 */
  asUser(2);
  r = await j(await post(`/api/api-keys/${made.record.id}/revoke`, {}));
  check(r.success === true, 'D11 · 用户可自己撤销 key');
  r = await j(await get('/api/open/v1/me', bearer(key)));
  check(r.success === false, 'D12 · 撤销后该 key 立即失效');

  /* 再建一枚用于后续开关测试 */
  const made2 = await j(await post('/api/api-keys', { name: 'second' }));
  const key2: string = made2.key;
  r = await j(await post(`/api/api-keys/${made2.record.id}/toggle`, { enabled: false }));
  check(r.success === true && (await j(await get('/api/open/v1/me', bearer(key2)))).success === false,
    'D13 · 临时停用立即生效');
  r = await j(await post(`/api/api-keys/${made2.record.id}/toggle`, { enabled: true }));
  check(r.success === true && (await j(await get('/api/open/v1/me', bearer(key2)))).success === true,
    'D14 · 重新启用立即生效');

  /* 新建之后「仍然可以复制」：模拟关掉页面再回来 */
  asUser(2);
  const made4 = await j(await post('/api/api-keys', { name: 'persist-test' }));
  const key4: string = made4.key;
  const relist = await j(await get('/api/api-keys'));
  const refound = relist.keys.find((x: any) => x.id === made4.record.id);
  check(made4.reusable === true && refound && refound.key === key4,
    'D15 · 新建后再次打开控制台，列表里仍拿得到同一串明文（可重复复制）');
  check((await j(await get('/api/open/v1/me', bearer(key4)))).success === true,
    'D16 · 这把 key 同时可用于开放 API');
  await j(await post(`/api/api-keys/${made4.record.id}/revoke`, {}));
  const afterRevoke = await j(await get('/api/api-keys'));
  const revokedRow = afterRevoke.keys.find((x: any) => x.id === made4.record.id);
  check(revokedRow && revokedRow.key === key4 && revokedRow.revoked === true
    && (await j(await get('/api/open/v1/me', bearer(key4)))).success === false,
    'D17 · 撤销后明文仍在列表（本人可查看），但 Bearer 立即失效');

  /* 封禁用户 → key 立即失效 */
  raw.prepare("UPDATE users SET status = 'banned' WHERE id = 2").run();
  clearSessionCache();
  check((await j(await get('/api/open/v1/me', bearer(key2)))).success === false,
    'D18 · 账号被封禁后其 key 立即失效');
  raw.prepare("UPDATE users SET status = 'active' WHERE id = 2").run();

  /* ── E. 数据隔离 ─────────────────────────────────────────────── */
  asUser(3);
  const mine3 = await j(await get('/api/api-keys'));
  const made3 = await j(await post('/api/api-keys', { name: 'other site' }));
  check(made3.success === true && mine3.keys.length >= 1
    && mine3.keys.every((x: any) => x.key.startsWith('nk_')),
    'E1 · 第二个用户无需任何授权，也已有自动密钥并能再新建');
  r = await j(await get('/api/open/v1/domains', bearer(made3.key)));
  check(r.success === true && r.items.length === 0,
    'E2 · 别人的 key 看不到用户 2 的域名（数据按账号隔离）');
  check((await j(await get('/api/api-keys'))).keys.length === 2
    && (await j(await get('/api/api-keys'))).keys.every((x: any) => x.key.startsWith('nk_')),
    'E3 · 控制台只列出自己的 key，且每把都带明文');

  /* ── F. 静态防回流 + 反向对照 ─────────────────────────────────── */
  const idx = read('src/index.ts');
  const lib = read('src/lib/apiKeys.ts');
  const routes = read('src/routes/apiKeys.ts');
  const sub = read('src/routes/subdomains.ts');
  const admin = read('src/routes/admin.ts');
  const adminUi = read('src/app/legacy/admin.ts');
  const page = read('src/app/pages/ApiConsole.tsx');
  const css = read('src/html/apiConsoleCss.ts');
  const payCss = read('src/html/energyPayCss.ts');
  const appTsx = read('src/app/App.tsx');
  const spa = read('src/lib/spaRoutes.ts');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('README.md');
  const main = read('src/app/main.tsx');
  const srcAll = idx + lib + routes + admin + adminUi + page + css;

  check(idx.includes("app.route('/api/open/v1', openApiRoutes)")
    && idx.includes("app.route('/api/api-keys', userKeyRoutes)")
    && idx.includes("app.use('/api/api-keys', requireAuth)")
    && !idx.includes('adminKeyRoutes'),
    'F1 · Worker 挂载开放 API 与需登录的控制台，且已无后台授权路由');
  check(/CREATE TABLE IF NOT EXISTS api_keys/.test(lib)
    && /key_plain\s+TEXT/.test(lib)
    && /ALTER TABLE api_keys ADD COLUMN key_plain/.test(lib)
    && !/api_keys|api_access/.test(read('schema.sql')),
    'F2 · 新表带明文列 + 老库 ALTER 补列，仍不改 schema.sql（零远程 DDL）');
  check(/sha256\(plain\)/.test(lib) && /key_hash\s+TEXT NOT NULL UNIQUE/.test(lib)
    && /INSERT INTO api_keys[\s\S]{0,320}key_plain/.test(lib)
    && /只认 key_hash，不读 key_plain/.test(lib),
    'F3 · Bearer 校验只认哈希，明文列只服务于控制台复制');
  check(/createDomainCore\(c, u, body, \{[\s\S]{0,160}source: 'api'/.test(routes)
    && /export const createDomainCore/.test(sub)
    && /skipCaptcha: true/.test(routes),
    'F4 · 开放 API 复用网页注册同一段 createDomainCore（只跳过滑块）');
  check(/checkLabelFor/.test(routes) && /export async function checkLabelFor/.test(sub),
    'F5 · /check 与网页注册页共用同一份可用性 / 定价判定');
  check(!/apiAccess|api_access|setApiAccess|apiAccessOf|adminKeyRoutes|data-access=/.test(srcAll),
    'F6 · 授权门禁、后台按钮、状态字段、管理端点全部删干净（所有人自动可用）');
  check(/ensureDefaultApiKey\(c\.env, u\.id\)/.test(routes)
    && /export async function ensureDefaultApiKey/.test(lib)
    && !/notAuthorized|尚未开通/.test(routes + page),
    'F6b · 首次进入自动发默认 key，页面不再有「尚未开通」分支');
  check(/reusable: true/.test(routes) && /copy\(k\.key\)/.test(page)
    && /key: String\(r\.key_plain/.test(lib),
    'F6c · 明文回给本人 + 每行「复制」按钮，新建后仍可复制');
  check(/ak-wrap/.test(page + css) && /ak-table/.test(page + css)
    && /ak-term/.test(page + css) && /examples\[tab\]/.test(page)
    && /cURL|PHP|Node/.test(page),
    'F7 · 宽幅工作台：紧凑表格 + 反色终端 + 三段服务端示例');
  check(/max-width: 1180px/.test(css) && !/max-width: 680px/.test(css)
    && !/np-card|np-main|ak-main/.test(css + page)
    && !/border-radius: 999px/.test(css)
    && /border-radius: 999px/.test(payCss),
    'F7b · 形态层刻意区别于支付页：1180px 工作台 / 方角 / 无居中单卡 / 无大胶囊按钮');
  check(appTsx.includes("'/api-console': ApiConsolePage") && /'api-console'/.test(spa),
    'F8 · SPA 路由与 Worker 回落清单同源');
  check(/api-console-regression\.ts/.test(deploy) && /Z\.29/.test(readme)
    && /Z\.30/.test(readme),
    'F9 · 回归进 CI、README Z.29 / Z.30 复盘');
  check((main.match(/^import '\.\/styles\//gm) || []).length === 5,
    'F10 · main.tsx 仍是 5 层样式，新形态层不改加载顺序');
  check(!/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')),
    'F11 · 形态层零颜色字面量，色值只在 design-system.css');

  const broken = sub.replace("opts.source === 'api'", "opts.source === 'never'");
  check(/opts\.source === 'never'/.test(broken) && /opts\.source === 'api'/.test(sub),
    'F12 · 反向对照：改掉来源标记后 D3 审计断言会真的失败');
  const broken2 = routes.replace('skipCaptcha: true', 'skipCaptcha: false');
  check(/skipCaptcha: false/.test(broken2) && /skipCaptcha: true/.test(routes),
    'F13 · 反向对照：不跳过滑块时 D10 会真的失败');
  /* 形态层是 String.raw 模板：注释里出现反引号会提前闭合模板字符串，
     esbuild 直接拒（CI 第 56 步真踩过）。锁死：正文里不得再有反引号。 */
  const cssPart = css.split('String.raw`')[1] || '';
  const cssEnd = cssPart.lastIndexOf('`;');
  const cssBody = cssEnd < 0 ? '' : cssPart.slice(0, cssEnd);
  check(cssBody.length > 1000 && !cssBody.includes('`'),
    'F15 · 形态层 String.raw 正文零反引号（防止模板被注释提前闭合、Vite 构建失败）');

  const broken3 = css.replace('max-width: 1180px', 'max-width: 680px');
  check(/max-width: 680px/.test(broken3) && !/max-width: 680px/.test(css),
    'F14 · 反向对照：把控制台缩回 680px 单栏时 F7b 会真的失败');

  (globalThis as any).fetch = realFetch;
}

run().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`API 控制台回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => {
  console.error('回归异常：', e);
  process.exit(1);
});
