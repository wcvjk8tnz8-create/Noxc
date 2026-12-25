/**
 * Review follow-up 后端修复回归（项 1/2/4）
 *
 * 真跑路由 + lib（Hono + node:sqlite 内存库当 D1），覆盖：
 *   1a 双撤销只退一次、processing 撤销 409
 *   1b 积分并发扣减不超、余额不足显式失败、allowOverdraft 归零、管理员 CAS
 *   1c 兑换占位（总量 1 并发只发一笔、同人双兑只发一笔）
 *   1d DC 同人并发只用一次、回滚按日志 id 且只递减一次
 *   1e 广告续期 CAS（双续期只扣一次）、decline 不下架已续期
 *   1f settling 新鲜不重入、超时重驱入账且不重复、管理员退款双退只退一次
 *   2a scope 词表/legacy/子集、只读 key 拒写、/me 回实际 scopes
 *   4  CSRF Origin 三规则 + 豁免路径
 *
 * 运行：npx tsx scripts/review-followup-backend-regression.ts
 */
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { addPoints, adjustAdminPoints, getAdminPoints, isPointsInsufficient } from '../src/lib/points.js';
import { addPoolPoints } from '../src/lib/pointPools.js';
import { consumeDiscountCode, rollbackDiscountCode } from '../src/lib/discountCode.js';
import { effectiveScopes, normalizeScopeInput, requiredScopeFor, createApiKey } from '../src/lib/apiKeys.js';
import { csrfBlocked } from '../src/middleware/csrf.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { clearEnergyDebtCache } from '../src/lib/energyDebt.js';
import { clearAdRenewalCache } from '../src/lib/ads.js';
import redeemRoutes from '../src/routes/redeem.js';
import { adsRoutes } from '../src/routes/ads.js';
import { energyRoutes, energyAdminRoutes } from '../src/routes/energy.js';
import { openApiRoutes } from '../src/routes/apiKeys.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));

/* ───────────────────────── 内存 D1（真 SQLite） ───────────────────────── */
function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, role TEXT DEFAULT 'user',
      status TEXT DEFAULT 'active', quota INTEGER DEFAULT 5, ban_reason TEXT, created_at INTEGER DEFAULT 0);
    CREATE TABLE user_points (user_id INTEGER PRIMARY KEY, points INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE short_points (user_id INTEGER PRIMARY KEY, points INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE TABLE point_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, delta INTEGER,
      balance INTEGER, reason TEXT, detail TEXT, pool TEXT DEFAULT 'normal', created_at INTEGER);
    CREATE TABLE subdomains (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, root_domain TEXT, fqdn TEXT,
      user_id INTEGER, status TEXT, note TEXT, reason TEXT, expires_at INTEGER, perpetual INTEGER DEFAULT 0,
      created_at INTEGER, updated_at INTEGER, reviewed_at INTEGER, apply_pool TEXT DEFAULT 'normal');
    CREATE TABLE redeem_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, type TEXT, value INTEGER,
      max_uses INTEGER, used_count INTEGER DEFAULT 0, status TEXT DEFAULT 'active', note TEXT,
      expires_at INTEGER, created_by INTEGER, created_at INTEGER);
    CREATE TABLE redeem_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, user_id INTEGER, type TEXT,
      subdomain_id INTEGER, value INTEGER DEFAULT 0, created_at INTEGER);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT,
      target TEXT, detail TEXT, ip TEXT, created_at INTEGER);
    CREATE TABLE oauth_bindings (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT, sub TEXT,
      user_id INTEGER, username TEXT, avatar_url TEXT, access_token TEXT, created_at INTEGER);
  `);
  const norm = (args: any[]) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a));
  const db: any = {
    prepare(sql: string) {
      let args: any[] = [];
      const stmt: any = {
        bind(...a: any[]) { args = norm(a); return stmt; },
        async first() {
          const row = sqlite.prepare(sql).get(...args);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args) };
        },
        async run() {
          const r: any = sqlite.prepare(sql).run(...args);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        },
      };
      return stmt;
    },
    _sqlite: sqlite,
  };
  return db;
}
const envOf = (db: any) => ({ DB: db, ROOT_DOMAIN: 'example.top', ROOT_DOMAINS: 'example.top' });
const q = (db: any, sql: string, ...args: any[]) => db._sqlite.prepare(sql).get(...args);
const exec = (db: any, sql: string, ...args: any[]) => db._sqlite.prepare(sql).run(...args);

function appWithUser(routes: any, prefix: string, user: any, db: any) {
  const app = new Hono();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route(prefix, routes);
  return (path: string, init: any = {}) =>
    app.fetch(new Request('https://site.example' + path, init), envOf(db), {});
}
const post = (body: any = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/* ───────────────────────── 1b 积分原子扣减 ───────────────────────── */
{
  const db = makeDb();
  exec(db, "INSERT INTO users (id,email) VALUES (1,'a@x')");
  exec(db, 'INSERT INTO user_points VALUES (1,100,0)');
  const results = await Promise.allSettled([
    addPoints(db, 1, -60, 'apply', 'x'),
    addPoints(db, 1, -60, 'apply', 'y'),
  ]);
  check(results.filter((r) => r.status === 'fulfilled').length === 1, '1b 并发扣 60x2 只成功一笔');
  check(results.some((r) => r.status === 'rejected' && isPointsInsufficient((r as any).reason)),
    '1b 余额不足显式抛 PointsInsufficientError');
  check(q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 40, '1b 余额 40 不双花不 clamp');
  check(q(db, 'SELECT COUNT(*) n FROM point_logs').n === 1, '1b 失败那笔不留流水');
  const after = await addPoints(db, 1, -999, 'nodeloc_energy_refund', 'rollback', { allowOverdraft: true });
  check(after === 0, '1b allowOverdraft（退款回滚）归零不抛错');
  exec(db, 'INSERT INTO user_points VALUES (2,-1,0)');
  check(await addPoints(db, 2, -50, 'apply', 'z') === -1, '1b -1 无限哨兵不变动');

  exec(db, 'INSERT INTO short_points VALUES (1,50,0)');
  const short = await Promise.allSettled([
    addPoolPoints(db, 1, 'short', -40, 'apply'),
    addPoolPoints(db, 1, 'short', -40, 'apply'),
  ]);
  check(short.filter((r) => r.status === 'fulfilled').length === 1
    && q(db, 'SELECT points FROM short_points WHERE user_id=1').points === 10,
    '1b 单字池并发扣减不超');

  const before = await getAdminPoints(db, 9);
  await Promise.all([
    adjustAdminPoints(db, 9, -30n, 'nodeloc_energy_out'),
    adjustAdminPoints(db, 9, -20n, 'nodeloc_energy_out'),
  ]);
  check((await getAdminPoints(db, 9)) === before - 50n, '1b 管理员 BigInt CAS 并发不丢更新');
}

/* ───────────────────────── 1d DC 占位与按 id 回滚 ───────────────────────── */
{
  const db = makeDb();
  exec(db, "INSERT INTO redeem_codes (id,code,type,value,max_uses,used_count,status,created_at) VALUES (1,'DC-ABC123','points',60,10,0,'active',0)");
  const row = q(db, 'SELECT * FROM redeem_codes WHERE id=1');
  const results = await Promise.allSettled([
    consumeDiscountCode(db, row, 1, 60),
    consumeDiscountCode(db, row, 1, 60),
  ]);
  check(results.filter((r) => r.status === 'fulfilled').length === 1, '1d 同人并发用 DC 只成功一笔');
  check(q(db, 'SELECT used_count FROM redeem_codes WHERE id=1').used_count === 1, '1d used_count 只加一次');
  const logId = (results.find((r) => r.status === 'fulfilled') as any).value.logId;
  /* 另一人的日志不能被本次回滚误删 */
  exec(db, "INSERT INTO redeem_logs (code,user_id,type,value,created_at) VALUES ('DC-ABC123',2,'points',60,0)");
  await rollbackDiscountCode(db, row, 1, logId);
  check(q(db, 'SELECT COUNT(*) n FROM redeem_logs WHERE user_id=2').n === 1, '1d 回滚按 id 不误删他人日志');
  check(q(db, 'SELECT used_count FROM redeem_codes WHERE id=1').used_count === 0, '1d 回滚递减一次');
  await rollbackDiscountCode(db, row, 1, logId);
  check(q(db, 'SELECT used_count FROM redeem_codes WHERE id=1').used_count === 0, '1d 重复回滚不二次递减');
  const again = await consumeDiscountCode(db, row, 1, 60);
  check(again.logId > 0, '1d 回滚后本人可重新使用');
}

/* ───────────────────────── 1c 兑换占位 ───────────────────────── */
{
  const db = makeDb();
  exec(db, "INSERT INTO users (id,email,quota) VALUES (1,'a@x',5),(2,'b@x',5)");
  exec(db, "INSERT INTO redeem_codes (id,code,type,value,max_uses,used_count,status,created_at) VALUES (1,'PE-AAAAAAA','quota',3,1,0,'active',0)");
  const call1 = appWithUser(redeemRoutes, '/api/redeem', { id: 1, role: 'user', quota: 5 }, db);
  const call2 = appWithUser(redeemRoutes, '/api/redeem', { id: 2, role: 'user', quota: 5 }, db);
  const [r1, r2] = await Promise.all([
    call1('/api/redeem/redeem', post({ code: 'PE-AAAAAAA' })),
    call2('/api/redeem/redeem', post({ code: 'PE-AAAAAAA' })),
  ]);
  check([r1.status, r2.status].filter((s) => s === 200).length === 1, '1c 总量 1 并发兑换只发一笔');
  const quotas = [q(db, 'SELECT quota FROM users WHERE id=1').quota, q(db, 'SELECT quota FROM users WHERE id=2').quota];
  check(quotas.filter((x) => x === 8).length === 1 && quotas.filter((x) => x === 5).length === 1,
    '1c 配额只加给赢家（原子累加）');
  check(q(db, 'SELECT used_count FROM redeem_codes WHERE id=1').used_count === 1, '1c used_count 不超发');

  exec(db, "INSERT INTO redeem_codes (id,code,type,value,max_uses,used_count,status,created_at) VALUES (2,'PE-BBBBBBB','quota',2,100,0,'active',0)");
  const [d1, d2] = await Promise.all([
    call1('/api/redeem/redeem', post({ code: 'PE-BBBBBBB' })),
    call1('/api/redeem/redeem', post({ code: 'PE-BBBBBBB' })),
  ]);
  check([d1.status, d2.status].filter((s) => s === 200).length === 1, '1c 同人双兑只发一笔（claim）');
}

/* ───────────────────────── 1e 广告续期 CAS ───────────────────────── */
{
  invalidateSettings(); clearAdRenewalCache();
  const db = makeDb();
  exec(db, "INSERT INTO users (id,email) VALUES (1,'a@x')");
  const call = appWithUser(adsRoutes, '/api/ads', { id: 1, role: 'user' }, db);
  await call('/api/ads/mine'); /* ensureAdTables */
  exec(db, `CREATE TABLE IF NOT EXISTS nl_wallet (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`);
  exec(db, `CREATE TABLE IF NOT EXISTS nl_wallet_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
    delta INTEGER, balance_after INTEGER, reason TEXT, order_id TEXT, created_at INTEGER)`);
  const exp0 = Date.now() + 10 * 86400000;
  exec(db, `INSERT INTO ads (id,user_id,logo_url,title,copy,link,status,decision_pending,started_at,expires_at,created_at,updated_at)
            VALUES (1,1,'','t','c','https://x','active',0,0,?,0,0)`, exp0);
  exec(db, 'INSERT INTO nl_wallet VALUES (1,2000,0)');
  const [a, b] = await Promise.all([
    call('/api/ads/1/renew', post()),
    call('/api/ads/1/renew', post()),
  ]);
  check([a.status, b.status].sort().join() === '200,409', '1e 双续期一成一 409');
  check(q(db, 'SELECT balance FROM nl_wallet WHERE user_id=1').balance === 1500, '1e 只扣一次 500 NL');
  check(q(db, 'SELECT expires_at FROM ads WHERE id=1').expires_at === exp0 + 30 * 86400000,
    '1e 只延一期');
  const decline = await call('/api/ads/1/decline', post());
  check(decline.status >= 400 && q(db, 'SELECT status FROM ads WHERE id=1').status === 'active',
    '1e decline 不下架已续期广告');
}

/* ───────────────────────── 1a/1f 能量订单 ───────────────────────── */
{
  invalidateSettings(); clearEnergyDebtCache();
  const db = makeDb();
  exec(db, "INSERT INTO users (id,email,role) VALUES (1,'a@x','user'),(9,'admin@x','admin')");
  exec(db, 'INSERT INTO user_points VALUES (1,100,0)');
  const call = appWithUser(energyRoutes, '/api/energy', { id: 1, role: 'user' }, db);
  await call('/api/energy/orders'); /* ensureTable */
  const ts = Date.now();
  exec(db, `INSERT INTO nodeloc_energy_orders (order_id,user_id,kind,amount,points,status,created_at,updated_at)
            VALUES ('NLW-TEST1',1,'out',10,30,'pending',?,?)`, ts, ts);
  exec(db, `INSERT INTO point_logs (user_id,delta,balance,reason,detail,created_at)
            VALUES (1,-30,70,'nodeloc_energy_out','积分兑换 10 能量（NLW-TEST1）',?)`, ts);
  const [c1, c2] = await Promise.all([
    call('/api/energy/orders/NLW-TEST1/cancel', post()),
    call('/api/energy/orders/NLW-TEST1/cancel', post()),
  ]);
  check([c1.status, c2.status].filter((s) => s === 200).length === 1, '1a 双撤销只成功一笔');
  check(q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 130, '1a 只退一次积分');

  exec(db, `INSERT INTO nodeloc_energy_orders (order_id,user_id,kind,amount,points,status,created_at,updated_at)
            VALUES ('NLW-TEST2',1,'out',10,30,'processing',?,?)`, ts, ts);
  const pc = await call('/api/energy/orders/NLW-TEST2/cancel', post());
  check(pc.status === 409, '1a processing 撤销回 409');

  /* 1f settling：新鲜不重入，超时重驱入账且只入一次 */
  exec(db, `INSERT INTO nodeloc_energy_orders (order_id,user_id,kind,amount,points,status,protocol,created_at,updated_at)
            VALUES ('NLI-TEST1',1,'in',10,30,'settling','wallet',?,?)`, ts, ts);
  const fresh = await call('/api/energy/orders/NLI-TEST1/check', post());
  const freshBody: any = await fresh.json();
  check(freshBody.checked === false && q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 130,
    '1f 新鲜 settling 不重复入账');
  exec(db, 'UPDATE nodeloc_energy_orders SET updated_at=? WHERE order_id=?', ts - 10 * 60000, 'NLI-TEST1');
  const redrive = await call('/api/energy/orders/NLI-TEST1/check', post());
  check(redrive.status === 200 && q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 160
    && q(db, "SELECT status FROM nodeloc_energy_orders WHERE order_id='NLI-TEST1'").status === 'completed',
    '1f 超时 settling 重驱入账并收尾 completed');
  await call('/api/energy/orders/NLI-TEST1/check', post());
  check(q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 160, '1f 重驱后不重复入账');

  /* 1f 管理员退款双退只退一次（mock NodeLoc 退款接口） */
  exec(db, `INSERT INTO settings (key,value) VALUES ('nl_pay_app_id','pay_test'),('nl_pay_token','tk_test')
            ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
  invalidateSettings();
  exec(db, `INSERT INTO nodeloc_energy_orders (order_id,user_id,kind,amount,points,status,transaction_id,protocol,created_at,updated_at)
            VALUES ('NLI-TEST2',1,'in',10,30,'completed','txn1','native',?,?)`, ts, ts);
  let refundCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    refundCalls++;
    await new Promise((r) => setTimeout(r, 20));
    return new Response(JSON.stringify({ success: true, data: {} }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as any;
  try {
    const adminCall = appWithUser(energyAdminRoutes, '/api/admin/energy', { id: 9, role: 'admin' }, db);
    const [f1, f2] = await Promise.all([
      adminCall('/api/admin/energy/orders/NLI-TEST2/refund', post()),
      adminCall('/api/admin/energy/orders/NLI-TEST2/refund', post()),
    ]);
    check([f1.status, f2.status].filter((s) => s === 200).length === 1, '1f 管理员双退款只成功一笔');
    check(refundCalls === 1, '1f 外部退款接口只调一次');
    check(q(db, 'SELECT points FROM user_points WHERE user_id=1').points === 130, '1f 积分只回滚一次');
  } finally {
    globalThis.fetch = realFetch;
  }
}

/* ───────────────────────── 2a scope ───────────────────────── */
{
  check(effectiveScopes('domains:read,domains:create').includes('domains:delete'),
    '2a legacy 存量 key 视为全集');
  check(effectiveScopes('').includes('tickets:write'), '2a 空 scopes 视为 legacy 全集');
  check(JSON.stringify(effectiveScopes('["domains:read"]')) === '["domains:read"]',
    '2a 显式子集不放大');
  check(normalizeScopeInput(['domains:read', 'bogus']) === null, '2a 非法 scope 拒绝');
  check(requiredScopeFor('DELETE', '/domains/3') === 'domains:delete', '2a 删域名映射 domains:delete');
  check(requiredScopeFor('POST', '/domains') === 'domains:create', '2a 注册映射 domains:create');
  check(requiredScopeFor('GET', '/subdomains/3/records') === 'dns:read', '2a DNS 读映射');
  check(requiredScopeFor('POST', '/transfer/commit') === 'transfer:write', '2a 转移提交映射');
  check(requiredScopeFor('GET', '/nope') === null, '2a 未映射默认拒绝');

  invalidateSettings(); clearEnergyDebtCache(); clearAdRenewalCache();
  const db = makeDb();
  exec(db, "INSERT INTO users (id,email,quota) VALUES (1,'a@x',5)");
  const env = envOf(db);
  const made = await createApiKey(env, 1, 'readonly', '', ['account:read', 'domains:read']);
  const app = new Hono();
  app.route('/api/open/v1', openApiRoutes);
  const call = (path: string, init: any = {}) => app.fetch(
    new Request('https://site.example' + path, {
      ...init,
      headers: { Authorization: `Bearer ${made.key}`, 'Content-Type': 'application/json' },
    }), env, {});
  const me = await call('/api/open/v1/me');
  const meBody: any = await me.json();
  check(me.status === 200 && JSON.stringify(meBody.scopes) === '["account:read","domains:read"]',
    '2a /me 回实际 scopes');
  const write = await call('/api/open/v1/domains', post({ label: 'x', root: 'example.top' }));
  check(write.status === 403, '2a 只读 key 写操作 403');
  const del = await call('/api/open/v1/domains/1', { method: 'DELETE' });
  check(del.status === 403, '2a 只读 key 删域名 403');
}

/* ───────────────────────── 4 CSRF ───────────────────────── */
{
  const base = {
    method: 'POST', path: '/api/subdomains', hasSession: true,
    origin: '', secFetchSite: '', requestOrigin: 'https://site.example',
  };
  check(csrfBlocked({ ...base, origin: 'https://evil.example' }) === true, '4 Origin 跨站拦截');
  check(csrfBlocked({ ...base, origin: 'https://site.example' }) === false, '4 Origin 同源放行');
  check(csrfBlocked({ ...base, secFetchSite: 'cross-site' }) === true, '4 无 Origin + Sec-Fetch-Site cross-site 拦截');
  check(csrfBlocked({ ...base, secFetchSite: 'same-site' }) === true, '4 无 Origin + Sec-Fetch-Site same-site 拦截');
  check(csrfBlocked({ ...base }) === false, '4 两者皆缺放行（原生 App）');
  check(csrfBlocked({ ...base, method: 'GET', origin: 'https://evil.example' }) === false, '4 GET 不拦');
  check(csrfBlocked({ ...base, hasSession: false, origin: 'https://evil.example' }) === false,
    '4 无 cookie 会话不拦');
  check(csrfBlocked({ ...base, path: '/api/open/v1/domains', origin: 'https://evil.example' }) === false,
    '4 Bearer 开放 API 豁免');
  check(csrfBlocked({ ...base, path: '/oauth/token', origin: 'https://evil.example' }) === false,
    '4 /oauth/token 豁免');
  check(csrfBlocked({ ...base, path: '/api/energy/notify', origin: 'https://evil.example' }) === false,
    '4 能量 notify 豁免');
  check(csrfBlocked({ ...base, path: '/api/app/v1/auth/exchange', origin: 'https://evil.example' }) === false,
    '4 App exchange 豁免');
}

console.log(`\nreview-followup-backend 回归：${ok.length} 通过，${bad.length} 失败`);
for (const m of ok) console.log('  ✓', m);
for (const m of bad) console.log('  ✗', m);
if (bad.length) process.exit(1);
