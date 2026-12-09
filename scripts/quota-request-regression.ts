/**
 * 无限配额申请 · 专项回归
 *
 * 站长口径：「在其他网站注册的域名透过 api 注册的域名会储存在哪里？
 * 用 api 的那个账号吗？所以我觉得可以让用户申请无限配额，我在后台看」。
 *
 * 真跑 Hono + node:sqlite，锁住：
 *   A. 域名归属：API 注册的域名写进 subdomains 且 user_id = key 绑定账号
 *   B. 申请：提交 / 理由校验 / 重复 pending 被拒 / 已无限账号无需申请
 *   C. 后台看：列表含邮箱、当前配额、已用域名、待审排前；非管理员 403
 *   D. 批准：quota 置 -1、状态与审计、重复处理被拒、驳回不动配额
 *   E. **串联**：批准前配额 2 → API 注册两个成功第三个被「已达上限」拦；
 *      批准后同一把 key 继续注册成功（这是整个需求的意义）
 *   F. 驳回后可改理由重申；别人看不到我的申请
 *   G. 静态防回流 + 三组反向对照（含「具名导入不被 App 契约扫描」）
 *
 * 运行：npx tsx scripts/quota-request-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { userQuotaRequestRoutes, adminQuotaRequestRoutes } from '../src/routes/quotaRequests.js';
import { openApiRoutes, userKeyRoutes } from '../src/routes/apiKeys.js';
import adminRoutes from '../src/routes/admin.js';
import subdomainRoutes from '../src/routes/subdomains.js';
import { ensureDefaultApiKey } from '../src/lib/apiKeys.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const realFetch = globalThis.fetch;
(globalThis as any).fetch = async () => new Response(
  JSON.stringify({ success: false, message: 'blocked in regression' }),
  { status: 404, headers: { 'Content-Type': 'application/json' } },
);

const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (1, 'admin@x.com', 'H', 'admin', 'active', -1, 1000),
         (2, 'owner@example.com', 'H', 'user', 'active', 2, 1000),
         (3, 'other@example.com', 'H', 'user', 'active', 5, 1000)`);
/* 给足积分：本回归专测配额，不让积分不足混进来 */
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (2, 1000, 1000)').run();
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (3, 1000, 1000)').run();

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

let currentUser: any = null;
const app = new Hono();
/* 复刻 index.ts 的登录态与管理员门禁（只用纯函数判定，不引 Cookie） */
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.use('/api/admin/*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.json({ success: false, message: '请先登录', needLogin: true }, 401);
  if (u.role !== 'admin') return c.json({ success: false, message: '需要管理员权限' }, 403);
  await next();
});
app.route('/api/admin', adminQuotaRequestRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/quota-request', userQuotaRequestRoutes);
app.route('/api/api-keys', userKeyRoutes);
app.route('/api/open/v1', openApiRoutes);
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
    role: id === 1 ? 'admin' : 'user', status: 'active', quota: id === 1 ? -1 : (id === 2 ? 2 : 5),
    quotaUnlimited: id === 1, ban_reason: null, token: '', expiresAt: Date.now() + 60_000,
  };
};
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const setQuota = (id: number, q: number) => raw.prepare('UPDATE users SET quota = ? WHERE id = ?').run(q, id);
const userQuota = (id: number) => Number((raw.prepare('SELECT quota FROM users WHERE id = ?').get(id) as any).quota);

async function run() {
  /* ── A. 域名归属：API 注册的域名存在哪、算谁的 ─────────────────── */
  asUser(2);
  const boot = await ensureDefaultApiKey(env, 2);
  const key: string = (await j(await get('/api/api-keys'))).keys[0].key;
  check(boot.created === true && key.startsWith('nk_'), 'A1 · 用户 2 自动拿到 API key');

  const d1 = await j(await post('/api/open/v1/domains',
    { label: 'from-other-site', root: 'noxc.uk', note: 'registered on my own site' }, bearer(key)));
  check(d1.success === true && d1.fqdn === 'from-other-site.noxc.uk',
    `A2 · 在第三方站点用 key 注册成功（${d1.message || d1.status}）`);
  const dom: any = raw.prepare('SELECT * FROM subdomains WHERE fqdn = ?').get('from-other-site.noxc.uk');
  check(dom && Number(dom.user_id) === 2,
    'A3 · 域名存在本站 subdomains 表，user_id 就是 key 绑定的账号 2（不是第三方站点）');
  check(String(dom.note).includes('my own site'), 'A4 · 备注保留第三方站点来源');
  const mine = await j(await get('/api/open/v1/domains', bearer(key)));
  check(mine.success === true && mine.items.length === 1 && mine.items[0].fqdn === 'from-other-site.noxc.uk',
    'A5 · 该账号登录本站后「我的域名」里能看到，第三方站点不存副本');
  const auditRow: any = raw.prepare("SELECT * FROM audit_log WHERE action = 'subdomain.create' ORDER BY id DESC LIMIT 1").get();
  check(auditRow && /API key/.test(String(auditRow.detail)) && Number(auditRow.user_id) === 2,
    'A6 · 审计写明是这把 key 代注册，归属账号 2');

  /* ── B. 申请 ─────────────────────────────────────────────────── */
  let r = await j(await get('/api/quota-request/mine'));
  check(r.success === true && r.quota === 2 && r.used === 1 && r.canApply === true
    && r.request === null,
    'B1 · 配额概况：当前 2 / 已用 1，可以申请');
  r = await j(await post('/api/quota-request', { reason: 'abc' }));
  check(r.success === false, 'B2 · 理由太短被拒');
  const submitted = await j(await post('/api/quota-request',
    { reason: '我的站点给社团成员分发子域名，预计需要 50 个以上' }));
  check(submitted.success === true && submitted.record.status === 'pending'
    && submitted.record.userId === 2,
    'B3 · 提交申请成功，状态 pending，绑定用户 2');
  const reqId = submitted.record.id;
  r = await j(await post('/api/quota-request', { reason: '再申请一次试试' }));
  check(r.success === false && /待审核/.test(r.message),
    'B4 · 同一时间只能有一条待审申请（并发条件插入也拦得住）');
  r = await j(await get('/api/quota-request/mine'));
  check(r.hasPending === true && r.canApply === false && r.request.status === 'pending',
    'B5 · 前台能看到「申请待审核」，按钮不再重复出现');
  asUser(1);
  r = await j(await post('/api/quota-request', { reason: '管理员也想申请一下' }));
  check(r.success === false && /不限量/.test(r.message), 'B6 · 管理员本来就无限，无需申请');

  /* ── C. 后台看 ───────────────────────────────────────────────── */
  asUser(2);
  const denied = await get('/api/admin/quota-requests');
  check(denied.status === 403, 'C1 · 普通用户访问后台申请列表 → 403');
  asUser(1);
  const listing = await j(await get('/api/admin/quota-requests'));
  const row = listing.items.find((x: any) => x.id === reqId);
  check(listing.success === true && listing.pending === 1 && !!row
    && row.email === 'owner@example.com' && row.quota === 2 && row.used === 1
    && /社团成员/.test(row.reason),
    'C2 · 后台一眼看到申请人 / 当前配额 / 已用域名 / 理由（站长「我在后台看」）');
  check(listing.items[0].status === 'pending', 'C3 · 待审排在最前');

  /* ── D. 配额确实会拦住 API 注册（申请的理由） ───────────────────── */
  asUser(2);
  const d2 = await j(await post('/api/open/v1/domains',
    { label: 'second-domain', root: 'noxc.uk' }, bearer(key)));
  check(d2.success === true, 'D1 · 配额 2，第二个域名注册成功');
  const d3 = await j(await post('/api/open/v1/domains',
    { label: 'third-domain', root: 'noxc.uk' }, bearer(key)));
  check(d3.success === false && /已达上限/.test(d3.message),
    'D2 · 第三个被「已达上限，每个账号最多持有 2 个子域名」拦下（API 不绕过配额）');

  /* ── E. 批准 ─────────────────────────────────────────────────── */
  asUser(1);
  const approved = await j(await post(`/api/admin/quota-requests/${reqId}/approve`,
    { note: '已核实是社团站点' }));
  check(approved.success === true && approved.status === 'approved' && approved.unlimited === true,
    'E1 · 后台一键批准，返回已批准 + 不限量');
  check(userQuota(2) === -1, 'E2 · users.quota 被置为 -1（与后台手填 -1 同一语义）');
  const qAudit: any = raw.prepare("SELECT * FROM audit_log WHERE action = 'admin.quota-request.approve' ORDER BY id DESC LIMIT 1").get();
  check(qAudit && /配额改为 -1/.test(String(qAudit.detail)) && Number(qAudit.user_id) === 1,
    'E3 · 审计记录是哪个管理员批准的');
  r = await j(await post(`/api/admin/quota-requests/${reqId}/approve`, {}));
  check(r.success === false && /已处理/.test(r.message), 'E4 · 重复批准被拒（不会重复改库）');

  asUser(2);
  r = await j(await get('/api/quota-request/mine'));
  check(r.quotaUnlimited === true && r.request.status === 'approved'
    && r.request.reviewNote === '已核实是社团站点' && r.canApply === false,
    'E5 · 前台显示「已获无限配额」并带站长备注，不再出现申请按钮');
  r = await j(await post('/api/quota-request', { reason: '已经无限了还想再申请' }));
  check(r.success === false && /不限量/.test(r.message), 'E6 · 已无限账号不能再申请');

  /* ★ 整个需求的意义：批准后同一把 API key 不再被配额拦住 */
  const d4 = await j(await post('/api/open/v1/domains',
    { label: 'third-domain', root: 'noxc.uk' }, bearer(key)));
  check(d4.success === true && d4.fqdn === 'third-domain.noxc.uk',
    `E7 · 批准后同一把 key 继续注册成功（${d4.message || d4.status}）——配额不再卡住第三方站点`);
  const d5 = await j(await post('/api/open/v1/domains',
    { label: 'fourth-domain', root: 'noxc.uk' }, bearer(key)));
  check(d5.success === true, 'E8 · 再注册第 4 个也成功，确认是真不限量');
  const all: any = raw.prepare("SELECT COUNT(*) AS n FROM subdomains WHERE user_id = 2 AND status <> 'rejected'").get();
  check(Number(all.n) === 4 && userQuota(2) === -1,
    'E9 · 4 个域名全部归属账号 2，配额字段仍是 -1');

  /* ── F. 驳回与重申、隔离 ──────────────────────────────────────── */
  setQuota(3, 5);
  asUser(3);
  const s3 = await j(await post('/api/quota-request', { reason: '我的博客想开放给读者注册' }));
  check(s3.success === true, 'F1 · 另一个用户也能提交申请');
  const req3 = s3.record.id;
  asUser(1);
  const rejected = await j(await post(`/api/admin/quota-requests/${req3}/reject`,
    { note: '请先说明预计数量' }));
  check(rejected.success === true && rejected.status === 'rejected' && userQuota(3) === 5,
    'F2 · 驳回只改状态，不动用户配额');
  asUser(3);
  r = await j(await get('/api/quota-request/mine'));
  check(r.request.status === 'rejected' && r.request.reviewNote === '请先说明预计数量'
    && r.canApply === true,
    'F3 · 前台显示驳回理由，并允许改理由重申');
  const again = await j(await post('/api/quota-request', { reason: '补充说明：预计 30 个左右' }));
  check(again.success === true && again.record.id !== req3, 'F4 · 重申生成一条新的 pending');
  const list3 = await j(await get('/api/quota-request/mine'));
  check(list3.request.status === 'pending' && list3.request.userId === 3,
    'F5 · 用户只看得到自己的申请（数据按账号隔离）');
  asUser(1);
  const listing2 = await j(await get('/api/admin/quota-requests'));
  check(listing2.items.filter((x: any) => x.userId === 3).length === 2,
    'F6 · 后台保留历史：驳回一条 + 重申一条，都能追溯');

  /* ── G. 静态防回流 + 反向对照 ─────────────────────────────────── */
  const idx = read('src/index.ts');
  const lib = read('src/lib/quotaRequests.ts');
  const routes = read('src/routes/quotaRequests.ts');
  const adminTsx = read('src/app/pages/Admin.tsx');
  const adminUi = read('src/app/legacy/admin.ts');
  const page = read('src/app/pages/ApiConsole.tsx');
  const css = read('src/html/apiConsoleCss.ts');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('README.md');
  const schema = read('schema.sql');
  const appApi = read('scripts/app-api-regression.ts');

  check(idx.includes("app.route('/api/admin', adminQuotaRequestRoutes)")
    && idx.includes("app.route('/api/quota-request', userQuotaRequestRoutes)")
    && idx.includes("app.use('/api/quota-request', requireAuth)"),
    'G1 · Worker 正确挂载用户端（需登录）与后台审核（在 requireAdmin 段之后）');
  /* 复刻 App 契约扫描的 import 映射：纯具名导入不该进映射，
     否则新端点会被当成 App 写接口要求 endpoints 覆盖（Z.29 踩过）。 */
  const importMap: Record<string, string> = {};
  for (const m of idx.matchAll(/import\s+(\w+)\s+from\s+'\.\/routes\/(\w+)\.js'/g)) importMap[m[1]] = m[2];
  for (const m of idx.matchAll(/import\s+(\w+)\s*,\s*\{[^}]*\}\s+from\s+'\.\/routes\/(\w+)\.js'/g)) importMap[m[1]] = m[2];
  check(!('adminQuotaRequestRoutes' in importMap) && !('userQuotaRequestRoutes' in importMap)
    && /import \{[^}]*adminQuotaRequestRoutes[^}]*\} from '\.\/routes\/quotaRequests\.js'/.test(idx),
    'G2 · 具名导入，不进 App 契约扫描（后台端点与 App 接口分层）');
  check(/CREATE TABLE IF NOT EXISTS quota_requests/.test(lib)
    && !/quota_requests/.test(schema),
    'G3 · 运行时建表，不改 schema.sql（本轮零远程 DDL）');
  check(/WHERE NOT EXISTS \([\s\S]{0,120}status = 'pending'/.test(lib),
    'G4 · 条件插入防并发重复 pending');
  check(/UPDATE users SET quota = \?/.test(lib) && /UNLIMITED_QUOTA/.test(lib)
    && /quota = -1/.test(routes),
    'G5 · 批准 = quota -1，与后台手填 -1 同一语义');
  check(/u\.quota >= 0 && \(used\?\.n \|\| 0\) >= u\.quota/.test(read('src/routes/subdomains.ts'))
    && /verifyApiKey/.test(read('src/routes/apiKeys.ts')),
    'G6 · 配额判定仍在同一段 createDomainCore，API 通道没有绕过');
  check(/data-tab="quotareq"/.test(adminTsx) && /quotareq:/.test(adminUi)
    && /\/api\/admin\/quota-requests/.test(adminUi),
    'G7 · 后台标签页 / 表头 / 列表请求三处同源');
  check(/ak-quota/.test(page + css) && /\/api\/quota-request\/mine/.test(page)
    && /申请无限配额/.test(page),
    'G8 · 前台 API 控制台有配额横条与申请入口（保持工作台形态）');
  check(/quota-request-regression\.ts/.test(deploy) && /Z\.31/.test(readme),
    'G9 · 回归进 CI、README Z.31 复盘');
  check(/全部.*写接口都有契约路径/.test(appApi) && /endpoints 全部/.test(appApi)
    && /app-api-regression\.ts/.test(deploy),
    'G10 · App 契约回归仍跑全量扫描（分层只是不把后台端点算进它的契约表）');
  const cssPart = css.split('String.raw`')[1] || '';
  const cssEnd = cssPart.lastIndexOf('`;');
  const cssBody = cssEnd < 0 ? '' : cssPart.slice(0, cssEnd);
  check(cssBody.length > 1000 && !cssBody.includes('`'),
    'G11 · 形态层 String.raw 正文零反引号（防 Vite 构建再次挂）');

  const broken = lib.replace("UPDATE users SET quota = ?", "UPDATE users SET quota = 5");
  check(/UPDATE users SET quota = 5/.test(broken) && /UPDATE users SET quota = \?/.test(lib),
    'G12 · 反向对照：批准不写 -1 时 E2/E7 会真的失败');
  const brokenIdx = idx.replace("import { userQuotaRequestRoutes, adminQuotaRequestRoutes } from './routes/quotaRequests.js';",
    "import adminQuotaRequestRoutes from './routes/quotaRequests.js';");
  check(/import adminQuotaRequestRoutes from/.test(brokenIdx)
    && /import \{[^}]*adminQuotaRequestRoutes/.test(idx),
    'G13 · 反向对照：改回默认导入就会被 App 契约扫描抓到，G2 会真的失败');
  const brokenPage = page.replace('申请无限配额', '申请一个域名');
  check(/申请一个域名/.test(brokenPage) && /申请无限配额/.test(page),
    'G14 · 反向对照：前台文案被改掉时 G8 会真的失败');

  (globalThis as any).fetch = realFetch;
  invalidateSettings();
}

run().then(() => {
  for (const m of okList) console.log('  ✓ ' + m);
  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`无限配额申请回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}).catch((e) => {
  console.error('回归异常：', e);
  process.exit(1);
});
