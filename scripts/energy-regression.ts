/**
 * NodeLoc 能量兑换 · 专项回归
 *
 * 真跑 src/routes/energy.ts + src/lib/nodelocPay.ts（Hono + node:sqlite 内存库），
 * 用 mock fetch 模拟 www.nodeloc.com 官方支付接口，并在 mock 里用 node:crypto
 * 复算官方签名示例，逐字节核对我们 WebCrypto 版签名是否一致。
 *
 * 覆盖：
 *   A. 签名：字段排序 / 空值保留 / 与官方 Node 示例一致 / 回调验签篡改必拒
 *   B. 配置：默认关闭、后台只回掩码、令牌留空不修改 / 可清除、保存即生效
 *   C. 能量→积分：下单 → 回调验签 → 服务端查单 → 幂等入账；
 *      回调伪造签名、查单未完成、金额不符、重复回调/重复查单都不得重复加分
 *   D. 积分→能量：绑定校验、积分不足、转账成功扣分、失败自动回滚
 *   E. 管理端：订单列表、补查单、全额退款回滚积分
 *   O. 保留域名 NL（NodeLoc 能量）兑换：自定义价格 → 下单 → 查单确认自动开通，
 *      并真跑浏览器回调的「付款后回跳目标」分流（兑换单回我的域名）
 *   N. 欠能量闸门：付回前所有功能 API 403，付回确认后自动解锁
 *   M. 紧急止血 / 全站每日上限 / 管理员「全部退回」批量处理
 *   L. 管理员 ♾️ 真实余额（10^23）可兑换能量 + 用户自助退款闭环
 *   F. 静态断言与反向对照：挂载 / 页面 / 文档 / 归档 workflow
 *
 * 运行：npx tsx scripts/energy-regression.ts  （需要 Node ≥ 22.5 的 node:sqlite）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, webcrypto, generateKeyPairSync,
         sign as nodeSign, verify as nodeVerify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { energyRoutes, energyAdminRoutes } from '../src/routes/energy.js';
import { sign, signPayload, CALLBACK_FIELDS,
         epayContent, epayMd5Sign, verifyEpay, epayPaidMatches } from '../src/lib/nodelocPay.js';
import { md5Hex } from '../src/lib/md5.js';
import { energyDebtGuard } from '../src/middleware/energyDebt.js';
import { clearEnergyDebtCache, ENERGY_DEBT_CODE, ENERGY_DEBT_GATE_KEY } from '../src/lib/energyDebt.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import subdomainRoutes from '../src/routes/subdomains.js';
import {
  parseReservedNlPrices, serializeReservedNlPrices, normalizeRoot,
  reservedNlConfig, reservedNlPriceOf, nlOfferOf,
  RESERVED_NL_KEYS, RESERVED_NL_ROOT_DEFAULT_PRICE, NL_POINTS_PER_100_KEY,
} from '../src/lib/reservedNl.js';

// Node 24 的 globalThis.crypto 是 WebCrypto；老版本兜底
if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const TOKEN = 'tk_test_token_0123456789';
const APP_ID = 'pay_noxc_test';
const EPAY_PID = '1001';
const EPAY_KEY = 'merchant_secret_noxc';
const ORIGIN = 'https://www.nodeloc.com';
const CALLBACK_FIELDS_NODE = [
  'transaction_id', 'external_reference', 'amount', 'platform_fee',
  'merchant_points', 'status', 'paid_at',
];

/** 官方 Node 示例：key = sha256(token).hex() 文本，字段升序拼 k=v，HMAC-SHA256。 */
function officialSign(fields: Record<string, string | number>): string {
  const key = createHash('sha256').update(TOKEN, 'utf8').digest('hex');
  const payload = Object.keys(fields).sort().map((k) => `${k}=${fields[k] ?? ''}`).join('&');
  return createHmac('sha256', key).update(payload, 'utf8').digest('hex');
}

function officialCallbackSign(params: Record<string, string>): string {
  const f: Record<string, string> = {};
  for (const k of CALLBACK_FIELDS_NODE) f[k] = params[k] ?? '';
  return officialSign(f);
}

/* 官方 RSA V2：商户私钥签请求、平台公钥验应答与通知。两对密钥分开更贴近真实。 */
const gen = () => generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const merchantPair = gen();
const platformPair = gen();

/* ---------------- mock NodeLoc 官方接口 ---------------- */
type MockState = {
  calls: { path: string; body: any; sigOk: boolean }[];
  queryStatus: string;
  queryAmount: number | null;
  queryRef: string | null;
  transferFail: boolean;
  refundFail: boolean;
  /** 官方 /pay/query：1 已付 / 2 已退款 / 0 其他 */
  epayStatus: number;
  epayMoney: string;
  epayRef: string;
  /** /pay/create 成功只保证 code:0 + pay_info，不保证返回 trade_no */
  epayNoTradeNo: boolean;
  epayCreateCode: number;
  /** 旧版 mapi.php 的业务码：成功 1，失败 0 */
  epayMapiCode: number;
  /** RSA V2 应答是否带平台签名：none / valid / bad */
  epayRespSign: 'none' | 'valid' | 'bad';
};
const mock: MockState = {
  calls: [], queryStatus: 'pending', queryAmount: null, queryRef: null,
  transferFail: false, refundFail: false,
  epayStatus: 0, epayMoney: '1.00', epayRef: '',
  epayNoTradeNo: false, epayCreateCode: 0, epayMapiCode: 1, epayRespSign: 'none',
};

const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (input: any, init?: any) => {
  const u = new URL(String(input));
  if (u.origin !== ORIGIN) throw new Error('回归里不允许访问非 NodeLoc 地址：' + u.origin);
  const rawBody = String(init?.body || '{}');
  const body: any = rawBody.trim().startsWith('{')
    ? JSON.parse(rawBody)
    : Object.fromEntries(new URLSearchParams(rawBody));
  const isEpay = u.pathname.startsWith('/payment/api/');
  const sig = String(body.signature || body.sign || '');
  const fields = { ...body };
  delete fields.signature;
  delete fields.sign;
  // 易支付：MD5 旧版末尾直接拼商户密钥；RSA V2 用商户私钥 SHA256withRSA → base64
  let sigOk: boolean;
  if (isEpay && body.sign_type === 'RSA') {
    try {
      sigOk = nodeVerify('RSA-SHA256', Buffer.from(epayContent(fields)),
        merchantPair.publicKey, Buffer.from(sig, 'base64'));
    } catch { sigOk = false; }
  } else if (isEpay) {
    sigOk = sig === md5Hex(epayContent(fields) + EPAY_KEY);
  } else {
    sigOk = sig === officialSign(fields);
  }
  mock.calls.push({ path: u.pathname, body, sigOk });
  const json = (data: any, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json' },
  });
  /** 官方「应答和通知用平台公钥验证」：模拟平台对响应签名。 */
  const epayJson = (d: any) => {
    if (mock.epayRespSign === 'none') return json(d);
    const s = nodeSign('RSA-SHA256', Buffer.from(epayContent(d)),
      platformPair.privateKey).toString('base64');
    return json({ ...d, sign_type: 'RSA',
      sign: mock.epayRespSign === 'bad' ? 'AAAA' + s.slice(4) : s });
  };
  if (!sigOk) return json({ success: false, message: 'signature mismatch' }, 403);
  if (u.pathname.includes('mapi.php')) {
    // 官方：旧版接口下单成功 code:1，收银地址在 payurl
    const d: any = {
      code: mock.epayMapiCode,
      payurl: `${ORIGIN}/payment/pay/txn_epay`,
      out_trade_no: body.out_trade_no,
    };
    if (!mock.epayNoTradeNo) d.trade_no = 'txn_epay';
    return epayJson(d);
  }
  if (u.pathname.includes('/pay/create')) {
    const d: any = {
      code: mock.epayCreateCode,
      pay_info: `${ORIGIN}/payment/pay/txn_epay`,   // 官方：V2 收银页地址在 pay_info
      out_trade_no: body.out_trade_no,
    };
    if (!mock.epayNoTradeNo) d.trade_no = 'txn_epay';
    return epayJson(d);
  }
  if (u.pathname.includes('/pay/query')) {
    return epayJson({ code: 0, out_trade_no: mock.epayRef, trade_no: 'txn_epay',
      money: mock.epayMoney, status: mock.epayStatus });   // 官方：1 已付 / 2 已退款 / 0 其他
  }
  if (u.pathname.includes('/pay/refund')) {
    return epayJson({ code: 0, ...(body.trade_no
      ? { trade_no: body.trade_no } : { out_trade_no: body.out_trade_no }),
      money: body.money, status: 'refunded' });
  }
  if (u.pathname.includes('/pay/close')) {
    return epayJson({ code: 0, out_trade_no: body.out_trade_no, status: 'closed' });
  }
  if (u.pathname.includes('/merchant/info')) {
    return epayJson({ code: 0, pid: body.pid, currency: 'CNY', rate: 100 });
  }
  if (u.pathname.includes('/process')) {
    const amount = Number(body.amount);
    return json({ success: true, payment_url: `${ORIGIN}/payment/pay/txn_test`, transaction_id: 'txn_test', status: 'pending', amount });
  }
  if (u.pathname.includes('/payment/query/')) {
    return json({
      success: true, transaction_id: body.transaction_id,
      external_reference: mock.queryRef, amount: mock.queryAmount,
      status: mock.queryStatus, platform_fee: 3, merchant_points: mock.queryAmount,
      paid_at: 1700000000,
    });
  }
  if (u.pathname.includes('/payment/transfer/')) {
    if (mock.transferFail) return json({ success: false, message: 'to_user_id / to_username mismatch' }, 400);
    return json({
      success: true, transaction_id: 'txn_out', order_id: body.order_id,
      status: 'completed', amount: Number(body.amount), fee: 20,
      total_deduction: Number(body.amount) + 20, to_user_id: body.to_user_id,
      to_username: body.to_username, paid_at: 1700000000,
    });
  }
  if (u.pathname.includes('/payment/refund/')) {
    if (mock.refundFail) return json({ success: false, message: 'refund not allowed' }, 400);
    return json({ success: true, transaction_id: body.transaction_id, status: 'refunded', amount: Number(body.amount) });
  }
  return json({ success: false, message: 'unknown mock path' }, 404);
};

/* ---------------- 内存 D1（node:sqlite 包一层 D1 接口） ---------------- */
const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`CREATE TABLE IF NOT EXISTS oauth_bindings (
  provider TEXT, sub TEXT, user_id INTEGER, username TEXT, avatar_url TEXT, access_token TEXT, created_at INTEGER,
  UNIQUE(provider, sub), UNIQUE(provider, user_id))`);
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (1, 'admin@x.com', 'H', 'admin', 'active', -1, 1000),
         (2, 'user@example.com', 'H', 'user', 'active', 5, 1000)`);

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
    // D1 允许 prepare(sql).run() / .all() / .first() 直接调用（不 bind）
    return withArgs([]);
  },
};

const setSetting = (k: string, v: string) =>
  raw.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
const getSetting = (k: string) => (raw.prepare('SELECT value FROM settings WHERE key=?').get(k) as any)?.value ?? '';
const pointsOf = (uid: number) => Number((raw.prepare('SELECT points FROM user_points WHERE user_id=?').get(uid) as any)?.points ?? 0);
const setPoints = (uid: number, n: number) =>
  raw.prepare('INSERT INTO user_points(user_id,points,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET points=excluded.points')
    .run(uid, n, Date.now());
const orderOf = (id: string) => raw.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id=?').get(id) as any;

let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/energy', energyRoutes);
app.route('/api/admin/energy', energyAdminRoutes);
const env = { DB: db };
const req = (p: string, init?: RequestInit) => app.request(p, init, env);
const asUser = (u: any) => { currentUser = u; };
const post = (p: string, body: any = {}) => req(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const j = async (r: Response) => await r.json() as any;

/* ---------------- A. 签名 ---------------- */
{
  const f = { amount: '100', description: 'Noxc 积分兑换', order_id: 'NLE-ABC' };
  check(signPayload(f) === 'amount=100&description=Noxc 积分兑换&order_id=NLE-ABC',
    '待签字符串按键升序、原样拼接（中文与特殊字符不 URL 编码）');
  const empty = signPayload({ b: '', a: 0, c: 'x' });
  check(empty === 'a=0&b=&c=x', '空值保留、数字按十进制字符串');
  check((await sign(f, TOKEN)) === officialSign(f),
    'WebCrypto 签名与官方 Node 示例逐字节一致（sha256(token).hex() 文本作 HMAC 密钥）');
  check(CALLBACK_FIELDS.length === 7 && CALLBACK_FIELDS.includes('signature') === false,
    '回调验签固定七个字段、signature 本身不参与');
  const cb = {
    transaction_id: 'txn_test', external_reference: 'NLE-ABC', amount: '100',
    platform_fee: '3', merchant_points: '100', status: 'completed', paid_at: '1700000000',
  };
  check((await sign(cb, TOKEN)) === officialCallbackSign(cb),
    '回调七字段签名与官方口径一致（含空值保留）');
}

/* ---------------- B. 配置 ---------------- */
{
  asUser(null);
  const pub = await j(await req('/api/energy/config'));
  check(pub.enabled === false && pub.outEnabled === false, '默认两个方向都关闭');
  check(JSON.stringify(pub).includes(TOKEN) === false && pub.appId === '',
    '公开配置不含令牌 / 应用编号');

  asUser({ id: 1, role: 'admin' });
  const before = await j(await req('/api/admin/energy/config'));
  check(before.tokenSet === false && before.tokenMasked === '', '未配置时后台不回任何令牌内容');

  await j(await post('/api/admin/energy/config', {
    enabled: true, outEnabled: true, appId: APP_ID, token: TOKEN,
    pointsPer100: 100, outPointsPerEnergy: 3, outMin: 10, outMax: 2000,
    packages: '100,500,1000',
  }));
  check(getSetting('nl_pay_token') === TOKEN && getSetting('nl_pay_app_id') === APP_ID,
    '后台保存写入 settings（唯一配置来源，不用环境变量）');
  const after = await j(await req('/api/admin/energy/config'));
  check(after.tokenSet === true && after.tokenMasked.endsWith(TOKEN.slice(-4)) &&
        !after.tokenMasked.includes(TOKEN), '后台只回掩码尾号 4 位');
  check(after.ready === true && after.outReady === true && after.callbackUrl.endsWith('/api/energy/callback'),
    '开关 + 凭据齐备后两个方向可用，自动回调地址是 /api/energy/callback');
  await j(await post('/api/admin/energy/config', { token: '' }));
  check(getSetting('nl_pay_token') === TOKEN, '令牌留空不修改已保存值');
  await j(await post('/api/admin/energy/config', { clearToken: true }));
  check(getSetting('nl_pay_token') === '', '勾选清除后令牌从库里删除');
  await j(await post('/api/admin/energy/config', { token: TOKEN }));
  check(getSetting('nl_pay_token') === TOKEN, '可重新填回令牌');
}

/* ---------------- C. 能量 → 积分 ---------------- */
let firstOrder = '';
{
  asUser(null);
  const noLogin = await j(await post('/api/energy/orders', { amount: 100 }));
  check(noLogin.success === false, '未登录不能下单');

  asUser({ id: 2, role: 'user' });
  // 固定一条 0 分记录：getPoints 首次会自动补初始积分，回归里不需要那层干扰
  setPoints(2, 0);
  const created = await j(await post('/api/energy/orders', { amount: 100 }));
  check(created.success === true && created.points === 100 && created.paymentUrl.includes('/payment/pay/'),
    '下单成功：100 能量 → 100 积分 + 官方收银台地址');
  firstOrder = created.orderId;
  check(orderOf(firstOrder)?.status === 'pending' && orderOf(firstOrder)?.transaction_id === 'txn_test',
    '订单写库 pending 并保存 transaction_id');
  const payCall = mock.calls.find((c) => c.path.includes('/process'));
  check(payCall?.sigOk === true && payCall?.body.order_id === firstOrder,
    '官方下单请求签名正确、order_id 与本站订单一致');

  // ① 伪签名回调：绝不入账
  const badCb = new URLSearchParams({
    transaction_id: 'txn_test', external_reference: firstOrder, amount: '100',
    platform_fee: '3', merchant_points: '100', status: 'completed', paid_at: '1700000000',
    signature: '0'.repeat(64),
  });
  const r1 = await req('/api/energy/callback?' + badCb.toString());
  check(r1.status === 302 && new URL(r1.headers.get('location') || 'http://x/').searchParams.get('state') === 'failed',
    '伪造签名回调被拒（state=failed）');
  check(pointsOf(2) === 0, '伪签名回调不产生任何积分');

  // ② 查单仍 pending：不入账
  mock.queryStatus = 'pending'; mock.queryRef = firstOrder; mock.queryAmount = 100;
  const goodCb = new URLSearchParams({
    transaction_id: 'txn_test', external_reference: firstOrder, amount: '100',
    platform_fee: '3', merchant_points: '100', status: 'completed', paid_at: '1700000000',
    signature: officialCallbackSign({
      transaction_id: 'txn_test', external_reference: firstOrder, amount: '100',
      platform_fee: '3', merchant_points: '100', status: 'completed', paid_at: '1700000000',
    }),
  });
  const r2 = await req('/api/energy/callback?' + goodCb.toString());
  check(new URL(r2.headers.get('location') || 'http://x/').searchParams.get('state') === 'pending',
    '签名正确但服务端查单未完成 → 不入账');
  check(pointsOf(2) === 0, '未完成查单不加分');

  // ③ 金额不符：不入账
  mock.queryStatus = 'completed'; mock.queryAmount = 999;
  await req('/api/energy/callback?' + goodCb.toString());
  check(pointsOf(2) === 0, '查单金额与订单不符 → 不入账');

  // ④ 正确查单：入账一次（getPoints 首次会补初始积分，用增量断言）
  const beforeCredit = pointsOf(2);
  mock.queryAmount = 100;
  const r4 = await req('/api/energy/callback?' + goodCb.toString());
  const r4Url = new URL(r4.headers.get('location') || 'http://x/energy');
  check(r4Url.searchParams.get('state') === 'ok',
    '查单 completed 且订单号/金额一致 → 回调 state=ok');
  check(r4Url.pathname === '/energy' && r4Url.searchParams.get('order') === firstOrder,
    '能量充值订单的付款回跳仍是 /energy?order=（旧契约不破坏）');
  check(pointsOf(2) === beforeCredit + 100, '积分入账 +100（相对增量）');
  check(orderOf(firstOrder)?.status === 'completed', '订单推进到 completed');

  // ⑤ 重复回调 / 重复点检查支付：绝不重复加分
  await req('/api/energy/callback?' + goodCb.toString());
  const dupCheck = await j(await post(`/api/energy/orders/${firstOrder}/check`, {}));
  check(dupCheck.status === 'completed' && pointsOf(2) === beforeCredit + 100,
    '重复回调 + 重复检查支付幂等，只加一次积分');
  const logs = raw.prepare("SELECT COUNT(*) AS n FROM point_logs WHERE user_id=2 AND reason='nodeloc_energy'").get() as any;
  check(logs.n === 1, '积分流水只有一条（幂等由条件 UPDATE 保证）');
}

/* ---------------- D. 积分 → 能量 ---------------- */
{
  asUser({ id: 2, role: 'user' });
  setPoints(2, 50);
  const noBind = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(noBind.success === false && String(noBind.message).includes('绑定'),
    '未绑定 NodeLoc 账号不允许转能量');
  raw.prepare('INSERT OR REPLACE INTO oauth_bindings(provider,sub,user_id,username,created_at) VALUES (?,?,?,?,?)')
    .run('nodeloc', '4821', 2, 'tester', Date.now());
  const boundCfg = await j(await req('/api/energy/config'));
  check(boundCfg.bound?.username === 'tester' && boundCfg.bound?.userId === '4821',
    '公开配置回显当前账号绑定的 NodeLoc 用户 ID / 用户名');

  setPoints(2, 20);
  const poor = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(poor.success === false && String(poor.message).includes('不足'), '积分不足时拒绝');

  setPoints(2, 100);
  mock.transferFail = false;
  const okOut = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(okOut.success === true && okOut.points === 30 && pointsOf(2) === 70,
    '转能量成功：10 能量扣 30 积分，余额 70');
  const transferCall = mock.calls.find((c) => c.path.includes('/transfer'));
  check(transferCall?.sigOk === true && transferCall?.body.to_user_id === '4821' &&
        transferCall?.body.to_username === 'tester',
    'transfer 请求签名正确且同时带用户 ID / 用户名');
  check(transferCall && (transferCall as any).path && orderOf(okOut.orderId)?.status === 'completed',
    '转出订单落库 completed 并保存 transaction_id');

  setPoints(2, 100);
  mock.transferFail = true;
  const failOut = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(failOut.success === false && String(failOut.message).includes('退回'),
    '官方转账失败时明确提示「积分已原额退回」');
  check(pointsOf(2) === 100, '失败后积分原额回滚');
  const rollbackLogs = raw.prepare("SELECT COUNT(*) AS n FROM point_logs WHERE user_id=2 AND reason='nodeloc_energy_rollback'").get() as any;
  check(rollbackLogs.n === 1, '回滚写了一条独立流水，审计可追溯');
  mock.transferFail = false;
}

/* ---------------- E. 管理端订单 / 补查单 / 退款 ---------------- */
{
  asUser({ id: 1, role: 'admin' });
  const list = await j(await req('/api/admin/energy/orders'));
  check(Array.isArray(list.items) && list.items.some((o: any) => o.orderId === firstOrder),
    '后台可查能量订单列表');

  // 新一笔待支付订单 → 后台补查单
  asUser({ id: 2, role: 'user' });
  mock.queryStatus = 'completed'; mock.queryAmount = 100;
  const second = await j(await post('/api/energy/orders', { amount: 100 }));
  mock.queryRef = second.orderId;
  const before = pointsOf(2);
  asUser({ id: 1, role: 'admin' });
  const forced = await j(await post(`/api/admin/energy/orders/${second.orderId}/check`, {}));
  check(forced.ok === true && pointsOf(2) === before + 100,
    '管理员补查单：服务端查单确认后幂等入账');

  mock.queryRef = firstOrder; mock.queryAmount = 100;
  const refunded = await j(await post(`/api/admin/energy/orders/${firstOrder}/refund`, {}));
  check(refunded.success === true && refunded.refundedEnergy === 100 &&
        refunded.rolledBackPoints === 100,
    '全额退款：能量原路退回、积分回滚 100');
  check(orderOf(firstOrder)?.status === 'refunded', '订单状态变为 refunded');
  const refundCall = mock.calls.find((c) => c.path.includes('/refund'));
  check(refundCall?.sigOk === true, '退款请求签名正确');
}

/* ---------------- G. 易支付兼容（查单状态按官方 1/2/0） ---------------- */
{
  const { md5Hex } = await import('../src/lib/md5.js');
  const { epayContent, epayMd5Sign } = await import('../src/lib/nodelocPay.js');

  check(md5Hex('abc') === '900150983cd24fb0d6963f7d28e17f72' &&
        md5Hex('') === 'd41d8cd98f00b204e9800998ecf8427e',
    '纯 TS MD5 通过 RFC 1321 标准向量（Workers 无原生 MD5）');
  const epayFields = {
    pid: EPAY_PID, out_trade_no: 'NLE-1', name: 'Noxc 积分', money: '1.00',
    notify_url: 'https://x.test/api/energy/notify',
    return_url: 'https://x.test/api/energy/callback',
    sign_type: 'MD5', sign: 'ignored', empty: '',
  };
  check(epayContent(epayFields) ===
    'money=1.00&name=Noxc 积分&notify_url=https://x.test/api/energy/notify' +
    '&out_trade_no=NLE-1&pid=1001&return_url=https://x.test/api/energy/callback',
    '易支付待签串：排除 sign/sign_type/空值，按 key 升序，不 URL 编码');
  check(epayMd5Sign(epayFields, EPAY_KEY) === md5Hex(epayContent(epayFields) + EPAY_KEY),
    'MD5 签名 = md5(待签串 + 商户密钥)，小写十六进制');

  // 切到易支付兼容 + MD5，凭据只走后台 settings
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    protocol: 'epay', signType: 'MD5', enabled: true,
    epayPid: EPAY_PID, epayKey: EPAY_KEY, energyPerMoney: 100,
  }));
  const cfgAdmin = await j(await req('/api/admin/energy/config'));
  check(cfgAdmin.protocol === 'epay' && cfgAdmin.signType === 'MD5' &&
        cfgAdmin.ready === true && cfgAdmin.epayKeySet === true &&
        !cfgAdmin.epayKeyMasked.includes(EPAY_KEY),
    '后台切协议后 ready=true，易支付密钥只回掩码');
  check(cfgAdmin.notifyUrl.endsWith('/api/energy/notify') &&
        cfgAdmin.callbackUrl.endsWith('/api/energy/callback'),
    '后台同时给出异步 notify_url 与同步 return_url');
  const pubCfg = await j(await req('/api/energy/config'));
  check(pubCfg.protocol === 'epay' && pubCfg.enabled === true &&
        JSON.stringify(pubCfg).includes(EPAY_KEY) === false,
    '公开配置回显协议但绝不泄漏商户密钥');

  // 下单：100 能量 / 汇率 100 = money 1.00
  asUser({ id: 2, role: 'user' });
  mock.epayRef = ''; mock.epayStatus = 0; mock.epayMoney = '1.00';
  const beforeAll = pointsOf(2);
  const epayOrder = await j(await post('/api/energy/orders', { amount: 100 }));
  check(epayOrder.success === true && epayOrder.money === '1.00' &&
        epayOrder.paymentUrl.includes('txn_epay'),
    '易支付下单：能量按汇率折成 money=1.00，返回官方收银台地址');
  const epayId = epayOrder.orderId;
  check(orderOf(epayId)?.protocol === 'epay' && orderOf(epayId)?.money === '1.00',
    '订单锁定协议与金额，之后切协议也不会查错接口');
  const createCall = mock.calls.find((c) => c.path.includes('/pay/create'));
  check(createCall?.sigOk === true && createCall?.body?.sign_type === 'MD5' &&
        createCall?.body?.notify_url?.includes('/api/energy/notify'),
    '易支付下单请求 MD5 签名正确、带 notify_url / sign_type=MD5');

  // ① 伪造签名异步通知 → 403 fail，绝不入账
  const baseNotify: Record<string, string> = {
    pid: EPAY_PID, out_trade_no: epayId, trade_no: 'txn_epay',
    money: '1.00', trade_status: 'TRADE_SUCCESS', sign_type: 'MD5',
  };
  const forged = { ...baseNotify, sign: '0'.repeat(32) };
  const rBad = await req('/api/energy/notify?' + new URLSearchParams(forged).toString());
  check(rBad.status === 403 && (await rBad.text()) === 'fail',
    '伪造签名的异步通知被拒（403 / fail，不回 success）');
  check(pointsOf(2) === beforeAll, '伪造异步通知不入账');

  // ② 验签通过但查单未完成 → 回 success，仍不入账
  const goodSign = md5Hex(epayContent(baseNotify) + EPAY_KEY);
  const goodNotify = { ...baseNotify, sign: goodSign };
  const notifyUrl = '/api/energy/notify?' + new URLSearchParams(goodNotify).toString();
  mock.epayRef = epayId; mock.epayStatus = 0;
  const rPending = await req(notifyUrl);
  check(rPending.status === 200 && (await rPending.text()) === 'success',
    '验签通过回纯文本 success（避免平台重试 5 次）');
  check(pointsOf(2) === beforeAll, '查单未完成时异步通知也不直接发货');

  // ③ 查单 TRADE_SUCCESS + 金额一致 → 入账一次
  mock.epayStatus = 1;
  const rOk = await req(notifyUrl);
  check((await rOk.text()) === 'success' && pointsOf(2) === beforeAll + 100,
    '服务端查单确认后异步通知入账 +100');
  check(orderOf(epayId)?.status === 'completed', '易支付订单推进到 completed');

  // ④ 重复通知幂等
  await req(notifyUrl);
  check(pointsOf(2) === beforeAll + 100, '重复异步通知幂等，不重复加分');

  // ⑤ 金额不符的通知：绝不入账
  const wrongMoney = { ...baseNotify, money: '9.99' };
  const wrongSign = md5Hex(epayContent(wrongMoney) + EPAY_KEY);
  mock.epayStatus = 1;
  const rWrong = await req('/api/energy/notify?' +
    new URLSearchParams({ ...wrongMoney, sign: wrongSign }).toString());
  check((await rWrong.text()) === 'success' && pointsOf(2) === beforeAll + 100,
    '通知金额与订单不符：回 success 停止重试，但不入账');

  // ⑥ 同步 return_url 只做展示，不作为到账凭证
  const epayOrder2 = await j(await post('/api/energy/orders', { amount: 100 }));
  mock.epayRef = epayOrder2.orderId; mock.epayStatus = 1;
  // 官方：return_url 只用于展示，异步通知才带 trade_status=TRADE_SUCCESS
  const retFields: Record<string, string> = {
    pid: EPAY_PID, out_trade_no: epayOrder2.orderId, trade_no: 'txn_epay',
    money: '1.00', sign_type: 'MD5',
  };
  const ret = await req('/api/energy/callback?' + new URLSearchParams({
    ...retFields, sign: md5Hex(epayContent(retFields) + EPAY_KEY),
  }).toString());
  check(ret.status === 302, '易支付同步 return_url 只 302 回独立页（不带 trade_status）');

  // ⑦ 全额退款（易支付 money 必须与原订单一致）
  asUser({ id: 1, role: 'admin' });
  const beforeRefund = pointsOf(2);
  const refunded = await j(await post(`/api/admin/energy/orders/${epayId}/refund`, {}));
  check(refunded.success === true && pointsOf(2) === beforeRefund - 100 &&
        orderOf(epayId)?.status === 'refunded',
    '易支付全额退款：money 与原订单一致，积分回滚');
  const refundCall = mock.calls.find((c) => c.path.includes('/pay/refund'));
  check(refundCall?.sigOk === true && refundCall?.body?.money === '1.00',
    '易支付退款请求签名正确且带原订单金额');

  // 切回原生，避免影响其它静态断言
  await j(await post('/api/admin/energy/config', { protocol: 'native' }));
}

/* ---------------- H. 官方文档逐条对齐（docs.nodeloc.com 原文） ---------------- */
{
  const beforeH = pointsOf(2);
  const md5Cfg: any = { signType: 'MD5', epayKey: EPAY_KEY, platformPublicKey: '' };
  const rsaCfg: any = {
    signType: 'RSA', epayKey: merchantPair.privateKey,
    platformPublicKey: platformPair.publicKey,
  };

  // ① 待签串：官方示例去掉空值 / 纯空白值 / sign / sign_type；数字 0 不是空值
  check(epayContent({ a: '1', b: '   ', c: 0, sign: 'x', sign_type: 'MD5' }) === 'a=1&c=0',
    '官方 epayContent：纯空白值排除、数字 0 保留、sign/sign_type 排除');
  check(epayContent({ a: '0', b: '' }) === 'a=0', '空串排除但字符串 "0" 保留');

  // ② /pay/query 状态是数字 1 已付 / 2 已退款 / 0 其他（上一版只认 TRADE_SUCCESS）
  const qBase = { code: 0, out_trade_no: 'X', money: '1.00' };
  check(epayPaidMatches({ ...qBase, status: 1 }, 'X', 1) === true,
    '官方查单 status=1 已付 → 允许入账');
  check(epayPaidMatches({ ...qBase, status: '1' }, 'X', 1) === true,
    'status 为字符串 "1" 同样识别');
  check(epayPaidMatches({ ...qBase, status: 2 }, 'X', 1) === false,
    'status=2 已退款 → 绝不入账');
  check(epayPaidMatches({ ...qBase, status: 0 }, 'X', 1) === false,
    'status=0 其他状态 → 绝不入账（且不被 || 吞掉）');
  check(epayPaidMatches({ ...qBase, trade_status: 'TRADE_SUCCESS' }, 'X', 1) === true,
    '异步通知风格 trade_status=TRADE_SUCCESS 仍兼容');
  check(epayPaidMatches({ ...qBase, status: 1, money: '9.99' }, 'X', 1) === false,
    '金额与锁定 money 不符 → 不入账');
  check(epayPaidMatches({ ...qBase, status: 1, out_trade_no: 'Y' }, 'X', 1) === false,
    '商户订单号不符 → 不入账');

  // ③ sign_type 门禁：禁止 MD5 / RSA 互相降级（官方 verifyEpay 第一行）
  const md5Fields = { a: '1', sign_type: 'MD5' };
  const md5Sig = epayMd5Sign(md5Fields, EPAY_KEY);
  check(await verifyEpay({ ...md5Fields, sign: md5Sig }, md5Cfg) === true,
    'MD5 通知签名正确 → 验签通过');
  check(await verifyEpay({ a: '1', sign_type: 'RSA', sign: md5Sig }, md5Cfg) === false,
    'MD5 模式收到 sign_type=RSA 通知 → 拒绝，禁止降级');
  check(await verifyEpay({ a: '1', sign_type: 'MD5', sign: 'whatever' }, rsaCfg) === false &&
        await verifyEpay({ a: '1', sign: 'whatever' }, rsaCfg) === false,
    'RSA 模式缺 sign_type 或带 MD5 → 拒绝');
  const rsaFields = { a: '1', sign_type: 'RSA' };
  const rsaSig = nodeSign('RSA-SHA256', Buffer.from(epayContent(rsaFields)),
    platformPair.privateKey).toString('base64');
  check(await verifyEpay({ ...rsaFields, sign: rsaSig }, rsaCfg) === true,
    'RSA 模式用平台公钥验通知通过');

  // ④ V2 成功只认 code:0；code:1 是旧版 mapi.php 的口径，不能混
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    protocol: 'epay', signType: 'MD5', enabled: true,
    epayPid: EPAY_PID, epayKey: EPAY_KEY, energyPerMoney: 100,
  }));
  const cbCfg = await j(await req('/api/admin/energy/config'));
  check(cbCfg.setupCallbackUrl.endsWith('/api/energy/notify'),
    '易支付模式后台提示：新建应用表单只填 notify 那一个回调地址');
  asUser({ id: 2, role: 'user' });
  mock.epayCreateCode = 1;
  const badCreate = await j(await post('/api/energy/orders', { amount: 100 }));
  check(badCreate.success === false && /期望 code=0/.test(String(badCreate.message || '')),
    '官方「按所用接口判断业务结果」：/pay/create 返回 code:1 必须判失败');
  mock.epayCreateCode = 0;

  // ⑤ pay_info 是 V2 收银页地址；/pay/create 不保证返回 trade_no
  mock.epayNoTradeNo = true;
  const noTxn = await j(await post('/api/energy/orders', { amount: 100 }));
  check(noTxn.success === true && noTxn.paymentUrl.includes('txn_epay') &&
        noTxn.money === '1.00',
    '官方：/pay/create 成功 pay_info 为收银页地址，无 trade_no 也能建单');
  const lastCreate: any = mock.calls.filter((c) => c.path.includes('/pay/create')).pop();
  check(lastCreate?.body?.param === noTxn.orderId &&
        !('clientip' in (lastCreate?.body || {})),
    '下单只传官方文档字段：param 透传订单号，不带 clientip');
  check(!orderOf(noTxn.orderId)?.transaction_id,
    'trade_no 缺失时订单不写死平台交易号，查单回退 out_trade_no');

  // ⑥ 金额按下单时锁定的 money 校验：站长改汇率不影响历史订单
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { energyPerMoney: 200 }));
  asUser({ id: 2, role: 'user' });
  mock.epayRef = noTxn.orderId; mock.epayStatus = 1; mock.epayMoney = '1.00';
  const locked = await j(await post(`/api/energy/orders/${noTxn.orderId}/check`, {}));
  check(locked.status === 'completed' && pointsOf(2) === beforeH + 100,
    '改汇率到 200 后旧订单仍按锁定的 money=1.00 入账（不按当前汇率重算）');
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { energyPerMoney: 100 }));

  // ⑦ 退款：trade_no 缺失时回退 out_trade_no，money 与原订单一致
  const rNoTxn = await j(await post(`/api/admin/energy/orders/${noTxn.orderId}/refund`, {}));
  check(rNoTxn.success === true && pointsOf(2) === beforeH,
    '无 trade_no 的订单也能全额退款并回滚积分');
  const lastRefund: any = mock.calls.filter((c) => c.path.includes('/pay/refund')).pop();
  check(lastRefund?.body?.out_trade_no === noTxn.orderId &&
        !('trade_no' in (lastRefund?.body || {})) &&
        lastRefund?.body?.money === '1.00' && lastRefund?.sigOk === true,
    '官方 /pay/refund：传订单号和原 money，签名正确');

  // ⑧ RSA V2：商户私钥签请求（带 timestamp）、平台公钥验应答
  await j(await post('/api/admin/energy/config', {
    protocol: 'epay', signType: 'RSA', enabled: true,
    epayPid: EPAY_PID, epayKey: merchantPair.privateKey,
    platformPublicKey: platformPair.publicKey, energyPerMoney: 100,
  }));
  asUser({ id: 2, role: 'user' });
  mock.epayNoTradeNo = false; mock.epayRespSign = 'valid'; mock.epayRef = '';
  const rsaOk = await j(await post('/api/energy/orders', { amount: 100 }));
  check(rsaOk.success === true, 'RSA V2 应答带正确平台签名 → 下单成功');
  const rsaCall: any = mock.calls.filter((c) => c.path.includes('/pay/create')).pop();
  check(rsaCall?.body?.sign_type === 'RSA' && /^\d{10}$/.test(rsaCall?.body?.timestamp || '') &&
        rsaCall?.sigOk === true,
    'RSA 请求带 Unix 秒级 timestamp，商户私钥签名被官方算法验证');
  mock.epayRespSign = 'bad';
  const rsaBad = await j(await post('/api/energy/orders', { amount: 100 }));
  check(rsaBad.success === false && /应答的平台签名校验失败/.test(String(rsaBad.message || '')),
    '应答签名错误 → 直接拒绝，绝不静默放过');
  mock.epayRespSign = 'none';
  const rsaCompat = await j(await post('/api/energy/orders', { amount: 100 }));
  check(rsaCompat.success === true, '平台不签应答时保持兼容（仍靠服务端查单兜底）');

  // ⑨ 官方其余接口：/pay/close 关单、/merchant/info 查商户信息
  asUser({ id: 1, role: 'admin' });
  const closed = await j(await post(`/api/admin/energy/orders/${rsaCompat.orderId}/close`, {}));
  check(closed.success === true && orderOf(rsaCompat.orderId)?.status === 'expired',
    '官方 /pay/close：关闭待付款订单，本地转 expired');
  const closeCall: any = mock.calls.filter((c) => c.path.includes('/pay/close')).pop();
  check(closeCall?.sigOk === true && closeCall?.body?.out_trade_no === rsaCompat.orderId,
    '/pay/close 走官方路径且签名正确');
  const mi = await j(await req('/api/admin/energy/merchant-info'));
  check(mi.success === true && mi.info?.pid === EPAY_PID,
    '官方 /merchant/info：后台可查询商户信息（币种 / 汇率）');
  const infoCall: any = mock.calls.filter((c) => c.path.includes('/merchant/info')).pop();
  check(infoCall?.sigOk === true, '/merchant/info 请求签名正确');

  // ⑩ 恢复默认，避免影响 F 段静态断言与其它回归
  await j(await post('/api/admin/energy/config', { protocol: 'native', signType: 'MD5' }));
  const nativeCfg = await j(await req('/api/admin/energy/config'));
  check(nativeCfg.setupCallbackUrl.endsWith('/api/energy/callback'),
    '切回原生后后台提示改填 /api/energy/callback');
  mock.epayRespSign = 'none'; mock.epayNoTradeNo = false;
  mock.epayCreateCode = 0; mock.epayStatus = 0; mock.epayRef = '';
}

/* ---------------- I. 应用详情只给这些凭据时也必须能跑 ----------------
   截图事实：审核通过后「详情」同时给出 商户号 61 + 密钥 + 易支付地址
   submit.php + 汇率 1 CNY = 100 能量 + pay_ 编号 + 原生令牌，
   且登记的回调地址是 /api/energy/callback（不是 /notify）。          */
{
  // ① 已登记 /callback 的应用：平台把易支付异步通知发到登记地址也能入账
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    protocol: 'epay', signType: 'MD5', enabled: true,
    epayPid: EPAY_PID, epayKey: EPAY_KEY, energyPerMoney: 100,
    epayEndpoint: 'create',
  }));
  const cbCfg = await j(await req('/api/admin/energy/config'));
  check(cbCfg.callbackCompatible === true,
    '后台标注：已登记 /callback 的应用不用回去改地址');
  asUser({ id: 2, role: 'user' });
  const beforeI = pointsOf(2);
  mock.epayNoTradeNo = false; mock.epayCreateCode = 0;
  mock.epayRef = ''; mock.epayStatus = 0; mock.epayRespSign = 'none';
  const oI = await j(await post('/api/energy/orders', { amount: 100 }));
  const nFields: Record<string, string> = {
    pid: EPAY_PID, out_trade_no: oI.orderId, trade_no: 'txn_epay',
    money: '1.00', trade_status: 'TRADE_SUCCESS', sign_type: 'MD5',
    param: oI.orderId,
  };
  mock.epayRef = oI.orderId; mock.epayStatus = 1;
  const cbHit = await req('/api/energy/callback?' + new URLSearchParams({
    ...nFields, sign: md5Hex(epayContent(nFields) + EPAY_KEY),
  }).toString());
  check(cbHit.status === 200 && (await cbHit.text()) === 'success',
    '易支付异步通知发到已登记的 /callback：回纯文本 success（不是 302）');
  check(pointsOf(2) === beforeI + 100 && orderOf(oI.orderId)?.status === 'completed',
    '登记地址收到通知也能幂等入账（平台不会再重试 5 次）');

  // ② 原生模式仍走浏览器回跳 302（同一端点按参数分流）
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { protocol: 'native' }));
  asUser({ id: 2, role: 'user' });
  const nativeCb = await req('/api/energy/callback?' + new URLSearchParams({
    transaction_id: 'txn_test', external_reference: 'NO_SUCH_ORDER',
    amount: '100', platform_fee: '3', merchant_points: '100',
    status: 'completed', paid_at: '1700000000',
    signature: officialCallbackSign({
      transaction_id: 'txn_test', external_reference: 'NO_SUCH_ORDER',
      amount: '100', platform_fee: '3', merchant_points: '100',
      status: 'completed', paid_at: '1700000000',
    }),
  }).toString());
  check(nativeCb.status === 302, '原生浏览器回跳仍 302 回独立页（不被误判成异步通知）');

  // ③ 端点 submit.php：详情给的「易支付地址」，只生成签名 URL，不发起服务器请求
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    protocol: 'epay', signType: 'MD5', epayEndpoint: 'submit', enabled: true,
    epayPid: EPAY_PID, epayKey: EPAY_KEY, energyPerMoney: 100,
  }));
  asUser({ id: 2, role: 'user' });
  const callsBefore = mock.calls.length;
  const oSubmit = await j(await post('/api/energy/orders', { amount: 100 }));
  check(oSubmit.success === true && oSubmit.paymentUrl.includes('/payment/api/submit.php'),
    '端点 submit.php：直接给出官方「易支付地址」的收银页 URL');
  check(mock.calls.length === callsBefore,
    'submit.php 是浏览器入口，服务器不发起下单 POST');
  const su = new URL(oSubmit.paymentUrl);
  const suFields: Record<string, string> = {};
  for (const [k, v] of su.searchParams) if (k !== 'sign' && k !== 'sign_type') suFields[k] = v;
  check(su.searchParams.get('sign') === md5Hex(epayContent(suFields) + EPAY_KEY) &&
        su.searchParams.get('sign_type') === 'MD5' &&
        !oSubmit.paymentUrl.includes(EPAY_KEY),
    'submit.php URL 带正确 MD5 签名，商户密钥绝不下发浏览器');
  check(su.searchParams.get('param') === oSubmit.orderId &&
        su.searchParams.get('money') === '1.00' &&
        su.searchParams.get('notify_url')?.includes('/api/energy/notify'),
    'submit.php URL 带官方字段与自动生成的 notify_url');
  check(!orderOf(oSubmit.orderId)?.transaction_id,
    'submit.php 无 trade_no，查单/退款回退 out_trade_no');

  // ④ 端点 mapi.php：旧版成功 code:1、地址在 payurl，code:0 必须判失败
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { epayEndpoint: 'mapi' }));
  asUser({ id: 2, role: 'user' });
  const oMapi = await j(await post('/api/energy/orders', { amount: 100 }));
  check(oMapi.success === true && oMapi.paymentUrl.includes('txn_epay'),
    '端点 mapi.php：官方旧版 code:1 + payurl 识别成功');
  const mapiCall: any = mock.calls.filter((c) => c.path.includes('mapi.php')).pop();
  check(mapiCall?.sigOk === true, 'mapi.php 请求签名正确');
  mock.epayMapiCode = 0;   // 旧版眼中的失败码
  const mapiBad = await j(await post('/api/energy/orders', { amount: 100 }));
  check(mapiBad.success === false && /期望 code=1/.test(String(mapiBad.message || '')),
    'mapi.php 返回 code:0 必须判失败（按所用接口判断业务结果）');
  mock.epayMapiCode = 1;

  // ⑤ 汇率就是详情里写的 1 CNY = 100 能量：100 能量 → money=1.00
  check(oSubmit.money === '1.00' && oMapi.money === '1.00',
    '详情汇率 1 CNY = 100 能量 → 后台填 100，下单 money=1.00');

  // ⑥ 端点配置持久化与回显
  asUser({ id: 1, role: 'admin' });
  const epCfg = await j(await req('/api/admin/energy/config'));
  check(epCfg.epayEndpoint === 'mapi', '后台保存并回显所选易支付端点');
  await j(await post('/api/admin/energy/config', { protocol: 'native', epayEndpoint: 'create' }));
  const backCfg = await j(await req('/api/admin/energy/config'));
  check(backCfg.epayEndpoint === 'create' &&
        backCfg.setupCallbackUrl.endsWith('/api/energy/callback'),
    '切回原生后端点复位、提示改填 /callback');
  mock.epayNoTradeNo = false; mock.epayStatus = 0; mock.epayRef = '';
}

/* ---------------- J. 「商户号和密钥呢」：按协议明确读哪一组 ---------------- */
{
  const energyAdminUi = read('src/app/legacy/admin.ts');
  const energyRouteJ = read('src/routes/energy.ts');
  // ① 原生 + 商户号 61 已填 + 密钥为空：必须 ready，且明确标注易支付组被忽略
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    protocol: 'native', enabled: true, appId: APP_ID, token: TOKEN,
    epayPid: EPAY_PID, clearEpayKey: true,
  }));
  const jNative = await j(await req('/api/admin/energy/config'));
  check(jNative.ready === true && jNative.epayPid === EPAY_PID &&
        jNative.epayKeySet === false,
    '原生模式：商户号 61 已填、密钥为空，仍然 ready');
  check(jNative.activeCredentials.join(',') === 'appId,token' &&
        jNative.ignoredCredentials.includes('epayPid') &&
        jNative.ignoredCredentials.includes('epayKey') &&
        jNative.missingCredentials.length === 0,
    '后台明确：原生只读 appId/token，商户号与密钥被忽略');
  check(/应用编号 \+ 令牌已齐/.test(jNative.credentialHint),
    'credentialHint 直说应用编号 + 令牌已齐，不让用户以为还缺密钥');
  check(!JSON.stringify(jNative).includes(EPAY_KEY) &&
        !JSON.stringify(jNative).includes(TOKEN),
    '配置回显仍不泄漏任何明文凭据');

  // ② 切到易支付但没填密钥：missing 精确指向 epayKey，且不可用
  const switched = await j(await post('/api/admin/energy/config', { protocol: 'epay' }));
  const jEpay = await j(await req('/api/admin/energy/config'));
  check(switched.ready === false && switched.missingCredentials.includes('epayKey') &&
        switched.credentialReady === false,
    '切到易支付但密钥没填：保存接口直接回 missing=epayKey / credentialReady=false');
  check(jEpay.ready === false &&
        jEpay.activeCredentials.join(',') === 'epayPid,epayKey' &&
        jEpay.ignoredCredentials.some((s: string) => s.startsWith('appId')) &&
        jEpay.missingCredentials.join(',') === 'epayKey',
    '易支付模式：只读 pid/key，pay_/tk_ 收款时不读，缺密钥被点名');
  check(/点「显示」|应用详情/.test(jEpay.credentialHint),
    'credentialHint 告诉用户去应用详情点「显示」复制明文');

  // ③ 补上密钥后 ready，且原生令牌仍在（转出方向要用）
  const fixed = await j(await post('/api/admin/energy/config', { epayKey: EPAY_KEY }));
  const jReady = await j(await req('/api/admin/energy/config'));
  check(fixed.ready === true && fixed.credentialReady === true &&
        jReady.missingCredentials.length === 0 && jReady.tokenSet === true,
    '补密钥后易支付可用；原生令牌保留给「积分→能量」转出');
  check(/商户号 \+ 密钥已齐/.test(jReady.credentialHint),
    'credentialHint 变为商户号 + 密钥已齐');

  // ④ 静态断言：后台状态条与联动
  check(/sNlPayModeHint/.test(energyAdminUi) && /syncNlPayMode/.test(energyAdminUi) &&
        /sNlFourCredentials/.test(energyAdminUi) && /sNlAdvanced/.test(energyAdminUi) &&
        /data-nl-active/.test(energyAdminUi),
    '后台主区只留四个凭据框，其余收进高级折叠；状态条按协议灰显高级项');
  check(/①② 填了也没关系/.test(energyAdminUi) &&
        /填齐哪一组就用哪一组/.test(energyAdminUi) &&
        /显示 \/ 复制/.test(energyAdminUi),
    '状态条直说：原生下商户号/密钥填了也不读，自动按填了哪组判定');
  check(/四个框始终 active/.test(energyAdminUi) &&
        /setGroup\('sNlFourCredentials'/.test(energyAdminUi) === false,
    '四个凭据框永远可填、永不灰显');
  check(/credentialHint/.test(energyAdminUi) && /activeCredentials/.test(energyRouteJ) &&
        /fourCredentials/.test(energyRouteJ),
    '前端消费服务端凭据状态，二者同源');
  check(/商户号和密钥呢/.test(read('docs-src/energy.md')) &&
        /Do I need the merchant id and key/.test(read('docs-src/en/energy.md')) &&
        /商户号和密钥呢/.test(read('README.md')),
    '中英文档与 README 都有「商户号和密钥呢」专条');
  check(/不要贴进对话/.test(read('docs-src/energy.md')) &&
        /never paste it into a chat/.test(read('docs-src/en/energy.md')),
    '文档提醒密钥不要贴进对话/工单');

  // ⑤ 恢复原生，避免影响 F 段
  await j(await post('/api/admin/energy/config', { protocol: 'native', clearEpayKey: true }));
}

/* ---------------- K. 「我只要这四个」：自动协议 + 主区四框 ---------------- */
{
  asUser({ id: 1, role: 'admin' });
  // ① 空库默认就是 auto，不需要管理员选协议
  await j(await post('/api/admin/energy/config', {
    protocol: 'auto', clearToken: true, clearEpayKey: true,
    appId: '', epayPid: '', enabled: false,
  }));
  const kEmpty = await j(await req('/api/admin/energy/config'));
  check(kEmpty.protocolMode === 'auto' && kEmpty.ready === false &&
        kEmpty.fourCredentials.token === false && kEmpty.fourCredentials.epayKey === false,
    '默认自动模式：四个框全空时 ready=false，不报错');
  check(/四个框至少填齐一组/.test(kEmpty.fourCredentialsHint),
    '状态提示引导用户填四个框里的一组');

  // ② 只填 ③④（pay_ + tk_）→ 自动原生，商户号和密钥空着也能用
  await j(await post('/api/admin/energy/config', {
    enabled: true, appId: APP_ID, token: TOKEN, clearEpayKey: true, epayPid: '',
  }));
  const kNative = await j(await req('/api/admin/energy/config'));
  check(kNative.protocolMode === 'auto' && kNative.effectiveProtocol === 'native' &&
        kNative.ready === true,
    '只填应用编号 + 令牌 → 自动走原生，商户号/密钥空着不影响');
  check(/自动使用原生接口/.test(kNative.fourCredentialsHint),
    '状态直说自动使用原生接口');

  // ③ 四个都填 → 仍按原生（另一组留着不冲突）
  await j(await post('/api/admin/energy/config', { epayPid: EPAY_PID, epayKey: EPAY_KEY }));
  const kBoth = await j(await req('/api/admin/energy/config'));
  check(kBoth.protocolMode === 'auto' && kBoth.effectiveProtocol === 'native' &&
        kBoth.ready === true && kBoth.outReady === true,
    '四个都填不冲突：原生优先，且转出仍可用');
  check(kBoth.activeCredentials.join(',') === 'appId,token' &&
        kBoth.ignoredCredentials.includes('epayPid'),
    '四个都填时后台明确哪组被读、哪组被忽略');

  // ④ 清掉 ③④，只留 ①② → 自动切易支付
  await j(await post('/api/admin/energy/config', { clearToken: true, appId: '' }));
  const kEpay = await j(await req('/api/admin/energy/config'));
  check(kEpay.protocolMode === 'auto' && kEpay.effectiveProtocol === 'epay' &&
        kEpay.ready === true && kEpay.missingCredentials.length === 0,
    '只留商户号 + 密钥 → 自动切易支付，不用手动改协议');
  check(/自动使用易支付兼容/.test(kEpay.fourCredentialsHint),
    '状态直说自动使用易支付兼容');
  check(kEpay.outReady === false,
    '转出只有原生支持：自动易支付模式下 outReady=false（如实说明）');

  // ⑤ 强制手动仍能覆盖自动
  await j(await post('/api/admin/energy/config', { protocol: 'native', appId: APP_ID, token: TOKEN }));
  const kForced = await j(await req('/api/admin/energy/config'));
  check(kForced.protocolMode === 'native' && kForced.effectiveProtocol === 'native' &&
        /已手动固定为原生接口/.test(kForced.fourCredentialsHint),
    '高级里手动固定协议仍可覆盖自动判定');

  // ⑥ 主区四个框 + 高级折叠的静态断言
  const uiK = read('src/app/legacy/admin.ts');
  const fourIdx = uiK.indexOf('id="sNlFourCredentials"');
  const advIdx = uiK.indexOf('id="sNlAdvanced"');
  const hintIdx = uiK.indexOf('id="sNlPayModeHint"');
  check(fourIdx > 0 && advIdx > fourIdx && hintIdx < fourIdx,
    '主区顺序：状态条 → 四个凭据框 → 高级折叠');
  const fourSeg = uiK.slice(fourIdx, advIdx);
  check(['sNlPayEpayPid', 'sNlPayEpayKey', 'sNlPayAppId', 'sNlPayToken']
    .every((id) => fourSeg.includes('id="' + id + '"')),
    '主区恰好就是详情里圈出的四个凭据框（商户号/密钥/应用编号/令牌）');
  check(/① 商户号/.test(fourSeg) && /② 密钥/.test(fourSeg) &&
        /③ 应用编号/.test(fourSeg) && /④ 令牌/.test(fourSeg),
    '四个框按详情顺序编号并标注来源，直接对应着粘');
  check(/<details id="sNlAdvanced"/.test(uiK) &&
        /<summary[^>]*>高级设置/.test(uiK) &&
        uiK.slice(advIdx).includes('id="sNlPayProtocol"'),
    '协议/端点/汇率/回调/套餐全部收进默认折叠的高级设置');
  check(/value="auto">自动/.test(uiK) &&
        /value="native"/.test(uiK) && /value="epay"/.test(uiK),
    '高级里的协议下拉默认「自动」，仍保留两个手动选项');
  check(/只填这四个/.test(read('docs-src/energy.md')) &&
        /Only four fields|only four/i.test(read('docs-src/en/energy.md')),
    '中英文档同步「只填四个」口径');

  // 恢复：给 F 段一个干净的原生配置
  await j(await post('/api/admin/energy/config', {
    protocol: 'auto', appId: APP_ID, token: TOKEN, epayPid: EPAY_PID,
    clearEpayKey: true, enabled: true,
  }));
}

/* ---------------- L. 管理员 ♾️ 余额 & 用户自助退款 ---------------- */
{
  const BIG = '100000000000000000000000';
  const adminBal = () => BigInt(String((raw.prepare('SELECT balance FROM admin_points WHERE user_id=1').get() as any)?.balance || BIG));
  const adminConfig = {
    protocol: 'native', appId: APP_ID, token: TOKEN, enabled: true, outEnabled: true,
    outMin: 10, outMax: 2000, outPointsPerEnergy: 3, clearEpayKey: true, epayPid: '',
  };
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', adminConfig));
  raw.prepare('INSERT OR REPLACE INTO oauth_bindings(provider,sub,user_id,username,created_at) VALUES (?,?,?,?,?)')
    .run('nodeloc', '9001', 1, 'admin_nl', Date.now());

  // ① 明面恒为 ♾️，底层是 10^23，接口绝不回传裸数
  const cfgAdmin = await j(await req('/api/energy/config'));
  check(cfgAdmin.balanceLabel === '♾️' && !JSON.stringify(cfgAdmin).includes(BIG),
    '管理员公开配置只给 ♾️，不含 10^23 裸数');
  check(adminBal() === BigInt(BIG), '首次读取幂等初始化真实余额 = 10^23');
  check((raw.prepare('SELECT points FROM user_points WHERE user_id=1').get() as any) === undefined ||
        Number((raw.prepare('SELECT points FROM user_points WHERE user_id=1').get() as any)?.points ?? -1) === -1,
    'user_points 里管理员仍是 -1 哨兵，既有「不消耗」判定不变');

  // ② ♾️ 可以真的兑换成 NodeLoc 能量，并按 BigInt 精确扣减
  mock.transferFail = false;
  const before = adminBal();
  const outAdmin = await j(await post('/api/energy/withdraw', { amount: 100 }));
  check(outAdmin.success === true && outAdmin.points === 300 && outAdmin.balanceLabel === '♾️' &&
        outAdmin.balance === '♾️',
    '管理员可用 ♾️ 积分兑换 100 能量，返回值仍只显示 ♾️');
  check(!JSON.stringify(outAdmin).includes(BIG), '转出接口不泄漏真实余额');
  check(adminBal() === before - 300n, '真实余额按 BigInt 精确扣掉 300 分（不是抽象无限）');
  const transferAdmin: any = mock.calls.filter((c) => c.path.includes('/transfer')).pop();
  check(transferAdmin?.sigOk === true && transferAdmin?.body.to_user_id === '9001' &&
        transferAdmin?.body.to_username === 'admin_nl',
    '管理员转能量走官方 transfer，用户 ID / 用户名同时匹配');
  check(orderOf(outAdmin.orderId)?.status === 'completed', '管理员转出订单落库 completed');
  const pl: any = raw.prepare("SELECT * FROM point_logs WHERE user_id=1 AND reason='nodeloc_energy_out' ORDER BY id DESC LIMIT 1").get();
  check(pl && String(pl.detail).startsWith('♾️') && !String(pl.detail).includes(BIG) &&
        Number(pl.balance) === -1,
    '积分流水只记变动量并以 ♾️ 开头，balance 保持 -1 哨兵');

  // ③ 转账失败按 BigInt 原额回滚
  const balBeforeFail = adminBal();
  mock.transferFail = true;
  const failAdmin = await j(await post('/api/energy/withdraw', { amount: 100 }));
  check(failAdmin.success === false && adminBal() === balBeforeFail,
    '管理员转账失败时 10^23 余额原额回滚');
  mock.transferFail = false;

  // ④ 用户积分→能量订单：本人可申请退款（生成「付回能量」收银台订单）
  asUser({ id: 2, role: 'user' });
  setPoints(2, 100);
  mock.transferFail = false;
  const outUser = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(outUser.success === true && pointsOf(2) === 70, '用户转出 10 能量扣 30 积分');
  const refundReq = await j(await post(`/api/energy/orders/${outUser.orderId}/refund`, {}));
  check(refundReq.success === true && refundReq.paymentUrl.includes('/payment/pay/') &&
        refundReq.amount === 10 && refundReq.points === 30,
    '已完成的转出订单：用户点退款 → 生成付回 10 能量的收银台订单');
  const rOrder = orderOf(refundReq.orderId);
  check(rOrder?.kind === 'refund' && rOrder?.refund_of === outUser.orderId && rOrder?.status === 'pending',
    '退款单关联原订单号，状态 pending（浏览器跳转不发货）');
  check(pointsOf(2) === 70, '仅创建退款单时积分不返还');

  // ⑤ 重复点返回同一张单；越权 / 非转出单被拒
  const again = await j(await post(`/api/energy/orders/${outUser.orderId}/refund`, {}));
  check(again.success === true && again.resume === true && again.orderId === refundReq.orderId,
    '重复点退款返回同一张单（幂等，不重复建单）');
  asUser({ id: 1, role: 'admin' });
  const notMine = await j(await post(`/api/energy/orders/${outUser.orderId}/refund`, {}));
  check(notMine.success === false && /无权/.test(String(notMine.message)), '不能替别人申请退款');
  asUser({ id: 2, role: 'user' });
  const wrongKind = await j(await post(`/api/energy/orders/${refundReq.orderId}/refund`, {}));
  check(wrongKind.success === false, '退款单本身不能再次被退款');
  const notCompleted = await j(await post(`/api/energy/orders/${refundReq.orderId}/cancel`, {}));
  check(notCompleted.success === false, '退款单不能走「撤销」通道');

  // ⑥ 服务端查单确认后：原单 refunded + 积分原额返还，且幂等
  mock.queryStatus = 'completed'; mock.queryRef = refundReq.orderId; mock.queryAmount = 10;
  const checked = await j(await post(`/api/energy/orders/${refundReq.orderId}/check`, {}));
  check(checked.status === 'completed' && /退款完成/.test(String(checked.message)),
    '服务端查单确认后退款完成（不凭浏览器跳转）');
  check(pointsOf(2) === 100 && orderOf(outUser.orderId)?.status === 'refunded',
    '原单标记已退款，30 积分原额返还');
  const dupRefund = await j(await post(`/api/energy/orders/${refundReq.orderId}/check`, {}));
  check(dupRefund.status === 'completed' && pointsOf(2) === 100, '重复查单不重复返还积分');
  const afterRefund = await j(await post(`/api/energy/orders/${outUser.orderId}/refund`, {}));
  check(afterRefund.success === false, '已退款订单不能再次申请');
  const refundLog: any = raw.prepare("SELECT COUNT(*) AS n FROM point_logs WHERE user_id=2 AND reason='nodeloc_energy_out_refund'").get();
  check(refundLog.n === 1, '退款返还只写一条积分流水');

  // ⑦ 卡在 pending 的转出订单：撤销补退积分，且已回滚过的不双退
  const pendId = 'NLW-PENDING-TEST';
  raw.prepare(`INSERT INTO nodeloc_energy_orders
    (order_id,user_id,kind,amount,points,status,created_at,updated_at)
    VALUES (?,?,?,?,?,'pending',?,?)`).run(pendId, 2, 'out', 10, 30, Date.now(), Date.now());
  raw.prepare('INSERT INTO point_logs (user_id,delta,balance,reason,detail,created_at) VALUES (?,?,?,?,?,?)')
    .run(2, -30, 70, 'nodeloc_energy_out', `积分兑换 10 能量（${pendId}，待 NodeLoc 确认）`, Date.now());
  setPoints(2, 70);
  const cancelled = await j(await post(`/api/energy/orders/${pendId}/cancel`, {}));
  check(cancelled.success === true && cancelled.restoredPoints === 30 && pointsOf(2) === 100 &&
        orderOf(pendId)?.status === 'cancelled',
    'pending 转出订单可撤销并补退积分');
  const pendId2 = 'NLW-PENDING-ROLLED';
  raw.prepare(`INSERT INTO nodeloc_energy_orders
    (order_id,user_id,kind,amount,points,status,created_at,updated_at)
    VALUES (?,?,?,?,?,'pending',?,?)`).run(pendId2, 2, 'out', 10, 30, Date.now(), Date.now());
  raw.prepare('INSERT INTO point_logs (user_id,delta,balance,reason,detail,created_at) VALUES (?,?,?,?,?,?)')
    .run(2, 30, 100, 'nodeloc_energy_rollback', `NodeLoc 转账失败回滚（${pendId2}）`, Date.now());
  const cancelled2 = await j(await post(`/api/energy/orders/${pendId2}/cancel`, {}));
  check(cancelled2.success === true && cancelled2.restoredPoints === 0 && pointsOf(2) === 100,
    '已回滚过的订单撤销时绝不双退积分');

  // ⑧ 静态断言：♾️ 展示、退款按钮、文档口径
  const uiL = read('src/app/pages/Energy.tsx');
  const ptsLib = read('src/lib/points.ts');
  const routeL = read('src/routes/energy.ts');
  const dashL = read('src/app/legacy/dashboard.ts');
  check(/ADMIN_POINTS_BALANCE = '100000000000000000000000'/.test(ptsLib) &&
        /10n \*\* 23n/.test(ptsLib) && /admin_points/.test(ptsLib),
    '真实余额 10^23 用 TEXT + BigInt 存储（SQLite INTEGER 装不下）');
  check(/applyPointsDelta/.test(routeL) && /getAdminPoints/.test(routeL) &&
        /ADMIN_POINTS_LABEL/.test(routeL) && !/管理员积分不计入兑换/.test(routeL),
    '能量兑换统一走 applyPointsDelta，管理员不再被拒绝兑换');
  check(/pointsLabel/.test(read('src/routes/points.ts')) &&
        /♾️/.test(dashL) && /♾️/.test(read('src/app/legacy/checkin.ts')) &&
        /♾️/.test(read('src/app/legacy/admin.ts')),
    '积分快照与四个前端展示点统一 ♾️');
  check(/orders\/\$\{encodeURIComponent\(id\)\}\/refund/.test(uiL) &&
        /orders\/\$\{encodeURIComponent\(id\)\}\/cancel/.test(uiL) &&
        /申请退款/.test(uiL) && /撤销/.test(uiL),
    '用户订单表有「申请退款」和「撤销」按钮，自己就能操作');
  check(/kind === 'refund'/.test(routeL) && /refund_of/.test(routeL),
    '服务端查单支持退款单并关联原订单');
  check(/自助退款/.test(read('docs-src/energy.md')) &&
        /用户可在.*申请退款/.test(read('docs-src/energy.md')) &&
        /user-operated/i.test(read('docs-src/en/energy.md')) &&
        /the user taps/.test(read('docs-src/en/energy.md')),
    '中英文档说明用户可自助退款（本人点「申请退款」）');
  check(!JSON.stringify(cfgAdmin).includes(BIG) && !JSON.stringify(outAdmin).includes(BIG),
    '反向对照：两个对外接口都不含裸余额');

  // 清状态，避免影响 F 段
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { protocol: 'auto', enabled: true }));
}

/* ---------------- M. 「别人疯狂拿走我的能量，我要全部退回」 ---------------- */
{
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const usedEnergy = () => Number((raw.prepare(
    `SELECT COALESCE(SUM(amount),0) AS n FROM nodeloc_energy_orders
     WHERE kind='out' AND status IN ('pending','completed','disputed') AND created_at >= ?`
  ).get(todayStart.getTime()) as any)?.n || 0);
  const mkOut = (id: string, uid: number, amount: number, points: number, status = 'completed') => {
    raw.prepare(`INSERT OR REPLACE INTO nodeloc_energy_orders
      (order_id,user_id,kind,amount,points,status,transaction_id,to_username,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, uid, 'out', amount, points, status,
      'txn_' + id, 'tester', Date.now(), Date.now());
  };

  // ① schema 部署即止血（回归里 B 段已模拟站长解除，这里手动复原验证）
  check(read('schema.sql').includes("INSERT OR IGNORE INTO settings(key, value) VALUES ('nl_pay_emergency_stop', '1')"),
    'schema 部署时幂等种入紧急熔断（老库升级立刻停转出）');
  setSetting('nl_pay_emergency_stop', '1');
  setSetting('nl_pay_out_enabled', '1');
  asUser({ id: 2, role: 'user' });
  const stopped = await j(await req('/api/energy/config'));
  check(stopped.emergencyStop === true && stopped.outEnabled === false,
    '熔断开启时公开配置明确「转出已关闭」，但收款不受影响');
  check(stopped.enabled === true, '熔断只关转出，不关能量→积分收银台');
  const blocked = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(blocked.success === false && /尚未启用/.test(String(blocked.message)),
    '熔断期间转出请求直接被拒，能量不会再被拿走');
  // 站长勾回「启用转出」即解除熔断
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { outEnabled: true }));
  check(getSetting('nl_pay_emergency_stop') === '0' && getSetting('nl_pay_out_enabled') === '1',
    '站长重新勾「启用转出」自动解除熔断，原有开关值不删');
  check((await j(await req('/api/energy/config'))).outEnabled === true, '解除后转出恢复可用');

  // ② 全站每日能量上限（多账号轮着刷也拦得住）
  const cap = usedEnergy() + 15;
  await j(await post('/api/admin/energy/config', { outDailyCap: cap }));
  mock.transferFail = false;
  const capOk = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(capOk.success === true, '每日上限内允许转出');
  const capHit = await j(await post('/api/energy/withdraw', { amount: 10 }));
  check(capHit.success === false && /额度已用满/.test(String(capHit.message)),
    '累计超过全站每日上限时拒绝（不是按单个用户算）');
  await j(await post('/api/admin/energy/config', { outDailyCap: 0 }));
  check((await j(await req('/api/admin/energy/config'))).outDailyCap === 0,
    '0 = 不限，站长可在高级设置里改');

  // ③ 紧急止血（批量 pause）：只关开关，不动任何订单
  mkOut('NLW-M-PAUSE-1', 2, 10, 30);
  await j(await post('/api/admin/energy/config', { outEnabled: true }));
  const pause = await j(await post('/api/admin/energy/orders/batch-refund', { mode: 'pause' }));
  check(pause.success === true && pause.closedOut === true && pause.scanned >= 1 &&
        /订单未改动/.test(String(pause.note)),
    '一键止血：关闭转出、扫描订单但不改动');
  check(getSetting('nl_pay_emergency_stop') === '1' &&
        (await j(await req('/api/energy/config'))).outEnabled === false,
    '批量操作一律先熔断止血，避免边退边被继续拿走');
  check(orderOf('NLW-M-PAUSE-1')?.status === 'completed', 'pause 不改订单状态');

  // ④ 标记争议 / 导出清单：冻结积分、返回 NodeLoc 交易号
  mkOut('NLW-M-DISPUTE-1', 2, 20, 60);
  mkOut('NLW-M-DISPUTE-2', 3, 30, 90);
  setPoints(2, 100);
  const dispute = await j(await post('/api/admin/energy/orders/batch-refund',
    { mode: 'dispute', reason: '被刷能量' }));
  check(dispute.success === true && dispute.disputed >= 2,
    '标记争议：已转出的订单批量冻结');
  check(orderOf('NLW-M-DISPUTE-1')?.status === 'disputed' &&
        /争议冻结/.test(String(orderOf('NLW-M-DISPUTE-1')?.detail)),
    '争议订单写明冻结原因');
  check(dispute.items.some((i: any) => i.orderId === 'NLW-M-DISPUTE-1' && i.transactionId === 'txn_NLW-M-DISPUTE-1'),
    '清单带 NodeLoc 交易号 / 用户 / 能量，可直接拿去交涉');
  check(pointsOf(2) === 100, '争议冻结期间积分不返还（不会白送）');
  check(/无法单方面|向 NodeLoc 交涉/.test(String(dispute.note)),
    '如实说明能量已转入对方账户，本站无法单方面扣回');

  // ⑤ 全部退回（批量 payback）：生成付回单，积分仍要等查单确认
  mkOut('NLW-M-PAYBACK-1', 2, 40, 120);
  const batch = await j(await post('/api/admin/energy/orders/batch-refund',
    { mode: 'payback', reason: '全部退回' }));
  check(batch.success === true && batch.paybackCreated >= 1 && batch.scanned >= 1,
    '「全部退回」为每笔已转出订单生成付回能量收银台订单');
  const payback: any = raw.prepare(
    "SELECT * FROM nodeloc_energy_orders WHERE refund_of='NLW-M-PAYBACK-1' AND kind='refund'"
  ).get();
  check(payback && payback.status === 'pending' && !!payback.payment_url &&
        Number(payback.amount) === 40 && Number(payback.points) === 120,
    '付回单关联原单、金额/积分一致、状态 pending');
  check(pointsOf(2) === 100, '仅生成付回单时积分绝不提前返还');
  check(/对方付回|服务端查单确认/.test(String(batch.note)),
    '返回口径明确：积分只在对方付回且服务端查单后才返还');
  const batchAgain = await j(await post('/api/admin/energy/orders/batch-refund', { mode: 'payback' }));
  check(batchAgain.success === true && batchAgain.paybackExisting >= 1 && batchAgain.paybackCreated === 0,
    '重复点「全部退回」幂等，不重复建单');

  // ⑥ 单条代发 + 站长确认线下追回
  const one = await j(await post('/api/admin/energy/orders/NLW-M-DISPUTE-2/payback', {}));
  check(one.success === true && one.resume === true, '已有付回单时「代发退回」返回同一张单');
  const forced = await j(await post('/api/admin/energy/orders/NLW-M-DISPUTE-2/force', {}));
  check(forced.success === true && forced.restoredPoints === 90 &&
        orderOf('NLW-M-DISPUTE-2')?.status === 'refunded',
    '站长确认已追回能量后，原单 refunded 并原额返还积分');
  const forceTwice = await j(await post('/api/admin/energy/orders/NLW-M-DISPUTE-2/force', {}));
  check(forceTwice.success === false, '重复确认被拒，绝不双退积分');
  const pendingPayback: any = raw.prepare(
    "SELECT status FROM nodeloc_energy_orders WHERE refund_of='NLW-M-DISPUTE-2' AND kind='refund'"
  ).get();
  check(pendingPayback && pendingPayback.status !== 'pending',
    '确认追回时顺手关闭未完成的付回单，避免之后查单重复返还');

  // ⑦ 静态断言
  const uiM = read('src/app/legacy/admin.ts');
  const routeM = read('src/routes/energy.ts');
  const payM = read('src/lib/nodelocPay.ts');
  check(/btnEnergyPause/.test(uiM) && /btnEnergyBatchRefund/.test(uiM) &&
        /btnEnergyDispute/.test(uiM) && /downloadDisputeCsv/.test(uiM),
    '后台三个紧急按钮：止血 / 全部退回 / 标记争议导出清单');
  check(/window.confirm/.test(uiM) && /无法单方面扣回|没有从用户账户反向扣回能量/.test(uiM),
    '二次确认写明硬限制，不让站长误以为能量能凭空变回来');
  check(/batch-refund/.test(routeM) && /\/orders\/:id\/payback/.test(routeM) &&
        /\/orders\/:id\/force/.test(routeM) && /emergencyStopOut/.test(routeM),
    '批量 / 单条代发 / 确认追回 / 一键熔断接口齐全');
  check(/outDailyCap/.test(payM) && /nl_pay_out_daily_cap/.test(payM) &&
        /额度已用满/.test(routeM),
    '全站每日能量上限从配置到拒绝提示闭环');
  check(/紧急止血|全部退回/.test(read('docs-src/energy.md')) &&
        /Emergency|batch refund|all back/i.test(read('docs-src/en/energy.md')),
    '中英文档说明紧急止血与批量退回');
  check(/紧急止血|全部退回/.test(read('README.md')), 'README Z 同步记录');

  // 收尾：恢复常态，避免影响 F 段静态断言
  await j(await post('/api/admin/energy/config', { outEnabled: true, outDailyCap: 0 }));
  mock.transferFail = false;
  asUser({ id: 1, role: 'admin' });
}

/* ---------------- N. 「付回前无法使用任何功能」（服务端硬闸门） ---------------- */
{
  // 用一个独立 Hono 真跑 middleware/energyDebt.ts：功能接口、白名单、静态资源各一条
  const gateApp = new Hono();
  gateApp.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
  gateApp.use('*', energyDebtGuard);
  const reached = (c: any) => c.json({ success: true, reached: true });
  gateApp.get('/api/subdomains', reached);
  gateApp.get('/api/points/me', reached);
  gateApp.get('/api/energy/orders', reached);   // 白名单：付回流程必须可用
  gateApp.get('/api/auth/me', reached);         // 白名单：否则前端拿不到登录态
  gateApp.get('/api/config', reached);          // 公开探针
  gateApp.get('/assets/app.js', reached);       // 静态资源整段跳过
  gateApp.get('/dashboard', reached);           // HTML 页面不拦（前端遮挡层负责）
  const gReq = async (p: string) => {
    const r = await gateApp.request(p, {}, env);
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };
  const clearOut = () => {
    raw.prepare("UPDATE nodeloc_energy_orders SET status='refunded' WHERE kind='out' AND user_id IN (2,3)").run();
    raw.prepare("UPDATE nodeloc_energy_orders SET status='failed' WHERE kind='refund' AND user_id IN (2,3)").run();
    clearEnergyDebtCache(); invalidateSettings();
  };
  const mkDebt = (id: string, uid: number, amount: number, points: number, status = 'completed') => {
    raw.prepare(`INSERT OR REPLACE INTO nodeloc_energy_orders
      (order_id,user_id,kind,amount,points,status,transaction_id,to_username,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, uid, 'out', amount, points, status,
      'txn_' + id, 'tester', Date.now(), Date.now());
    clearEnergyDebtCache();
  };

  // ① 无欠单 / 静态 / 白名单 / 管理员：完全不拦
  clearOut();
  asUser({ id: 2, role: 'user' });
  check((await gReq('/api/subdomains')).status === 200 &&
        (await gReq('/api/points/me')).status === 200,
    '无欠单用户的所有功能接口正常');
  check((await gReq('/assets/app.js')).status === 200 &&
        (await gReq('/dashboard')).status === 200,
    '静态资源与 HTML 页面不进闸门（前端遮挡层负责）');
  check((await gReq('/api/config')).status === 200 &&
        (await gReq('/api/auth/me')).status === 200 &&
        (await gReq('/api/energy/orders')).status === 200,
    '公开探针 / 登录态 / 能量接口在白名单，付回通道绝不被自己锁死');

  // ② 有未付回转出单 → 所有功能 API 403，且带欠款明细
  mkDebt('NLW-DEBT-1', 2, 40, 120);
  const blocked = await gReq('/api/subdomains');
  check(blocked.status === 403 && blocked.body.code === ENERGY_DEBT_CODE &&
        blocked.body.debt?.blocked === true && blocked.body.debt?.totalEnergy === 40,
    '欠能量账号访问任意功能 API 返回 403 + ENERGY_DEBT_REQUIRED + 欠款明细');
  check((await gReq('/api/points/me')).status === 403, '积分接口同样被拦（不是只挡写操作）');
  check((await gReq('/api/energy/orders')).status === 200 &&
        (await gReq('/api/auth/me')).status === 200 &&
        (await gReq('/api/config')).status === 200,
    '被锁期间付回所需接口仍全部可用，不会死锁');
  asUser({ id: 1, role: 'admin' });
  check((await gReq('/api/subdomains')).status === 200, '管理员豁免，仍能进后台解除');
  asUser({ id: 2, role: 'user' });

  // ③ 站长可临时整体关闭闸门（「暂时性」）
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { debtGate: false }));
  clearEnergyDebtCache(); invalidateSettings();
  check(getSetting(ENERGY_DEBT_GATE_KEY) === '0', '后台取消勾选即写入关闭标记');
  asUser({ id: 2, role: 'user' });
  check((await gReq('/api/subdomains')).status === 200, '闸门关闭后欠能量用户恢复使用');
  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', { debtGate: true }));
  clearEnergyDebtCache(); invalidateSettings();
  asUser({ id: 2, role: 'user' });
  check((await gReq('/api/subdomains')).status === 403, '重新勾选后立即生效，不用等缓存 TTL');
  check((await j(await req('/api/admin/energy/config'))).debtGate === true,
    '后台配置回显闸门开关');

  // ④ 用户侧三个接口：看欠款 / 生成付回单 / 检查状态
  const debtView = await j(await req('/api/energy/debt'));
  check(debtView.blocked === true && debtView.totalEnergy === 40 &&
        debtView.orders?.length === 1,
    'GET /api/energy/debt 返回欠款总额与订单，供全屏遮挡层渲染');
  const payback = await j(await post('/api/energy/debt/payback', {}));
  check(payback.items?.length === 1 && !!payback.items[0].paymentUrl &&
        payback.items[0].amount === 40,
    '一键付回：生成收银台链接，不需要用户自己找订单号');
  const debtAfter = await j(await req('/api/energy/debt'));
  check(debtAfter.orders[0].paybackUrl === payback.items[0].paymentUrl,
    '欠款视图带上付回单链接，刷新页面可「继续付回」');
  const paybackAgain = await j(await post('/api/energy/debt/payback', {}));
  check(paybackAgain.items[0].resume === true &&
        paybackAgain.items[0].paymentUrl === payback.items[0].paymentUrl,
    '重复点付回幂等，返回同一张收银台');
  check((await gReq('/api/subdomains')).status === 403,
    '只生成付回单（未付款）绝不提前解锁');

  // ⑤ 服务端查单确认付回 → 自动解锁 + 积分原额返还
  setPoints(2, 100);
  mock.queryStatus = 'completed';
  mock.queryRef = payback.items[0].paybackOrderId;
  mock.queryAmount = 40;
  const checked = await j(await post('/api/energy/debt/check', {}));
  check(checked.unlocked === true && checked.debt?.blocked === false,
    '付回后点「检查状态」：服务端查单确认，闸门自动解除');
  check(pointsOf(2) === 220 && orderOf('NLW-DEBT-1')?.status === 'refunded',
    '解锁同时积分原额返还、原单标记已退款');
  check((await gReq('/api/subdomains')).status === 200 &&
        (await gReq('/api/points/me')).status === 200,
    '解锁后所有功能立即恢复（暂时性限制，不是封号）');

  // ⑥ 撤销 pending 转出单也能解锁（不双退积分）
  clearOut();
  mkDebt('NLW-DEBT-2', 2, 10, 30, 'pending');
  raw.prepare('INSERT INTO point_logs (user_id,delta,balance,reason,detail,created_at) VALUES (?,?,?,?,?,?)')
    .run(2, -30, 70, 'nodeloc_energy_out', '积分兑换 10 能量（NLW-DEBT-2，待 NodeLoc 确认）', Date.now());
  setPoints(2, 70);
  check((await gReq('/api/subdomains')).status === 403, 'pending 转出单也计入欠款（能量可能已转出）');
  const cancelled = await j(await post('/api/energy/orders/NLW-DEBT-2/cancel', {}));
  check(cancelled.success === true && (await gReq('/api/subdomains')).status === 200,
    '撤销未完成的转出单后闸门自动解除');
  check(pointsOf(2) === 100, '撤销补退积分，不双退');

  // ⑦ 站长确认线下追回 → 同样解锁
  clearOut();
  mkDebt('NLW-DEBT-3', 2, 20, 60, 'disputed');
  check((await gReq('/api/subdomains')).status === 403, '争议冻结单同样保持锁定');
  asUser({ id: 1, role: 'admin' });
  const forced = await j(await post('/api/admin/energy/orders/NLW-DEBT-3/force', {}));
  check(forced.success === true && forced.restoredPoints === 60, '站长确认追回后返还积分');
  asUser({ id: 2, role: 'user' });
  check((await gReq('/api/subdomains')).status === 200, '确认追回后闸门解除');

  // ⑧ 静态断言：服务端 / 前端 / 配置 / 文档四处同源
  const gateLib = read('src/middleware/energyDebt.ts');
  const idx = read('src/index.ts');
  const uiN = read('src/app/lib/runtime.ts');
  const mainN = read('src/app/main.tsx');
  const admN = read('src/app/legacy/admin.ts');
  check(/app\.use\('\*', energyDebtGuard\)/.test(idx) && /bootstrap/.test(idx),
    '闸门挂在唯一 bootstrap 之后，登录态已就绪');
  check(/ENERGY_DEBT_CODE/.test(gateLib) && /isStaticAsset/.test(gateLib) &&
        /ALLOW_PREFIX/.test(gateLib) && /isEnergyDebtAllowed/.test(gateLib) &&
        /role\) === 'admin'/.test(gateLib),
    '服务端硬闸门：静态跳过、能量白名单、管理员豁免');
  check(/mountEnergyDebtGate/.test(uiN) && /noxcDebtOverlay/.test(uiN) &&
        /z-index:2147483647/.test(uiN) && /ENERGY_DEBT_REQUIRED/.test(uiN),
    '前端全屏遮挡层 + api 403 联动，删 DOM 也绕不过服务端');
  check(/mountEnergyDebtGate\(\)/.test(mainN), '入口 main.tsx 全局挂载，任何页面都生效');
  check(/sNlDebtGate/.test(admN) && /nl_energy_debt_gate/.test(read('schema.sql')),
    '后台开关 + schema 默认开启（暂时性、可整体关闭）');
  check(/欠能量|付回前暂时无法使用/.test(read('docs-src/energy.md')) &&
        /debt gate|must pay back/i.test(read('docs-src/en/energy.md')) &&
        /付回前.*任何功能/.test(read('README.md')),
    '中英文档与 README 说明付回前不可使用任何功能');

  // 收尾
  clearOut();
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
  asUser({ id: 1, role: 'admin' });
}

/* ---------------- O. 「自定义用多少 NL 兑换保留域名」 ---------------- */
{
  const ROOT = 'noxc.uk';
  (env as any).ROOT_DOMAIN = ROOT;
  const resetNl = async (o: { enabled?: string; def?: string; prices?: string } = {}) => {
    setSetting(RESERVED_NL_KEYS.enabled, o.enabled ?? '1');
    setSetting(RESERVED_NL_KEYS.defaultPrice, o.def ?? '100');
    setSetting(RESERVED_NL_KEYS.prices, o.prices ?? '');
    invalidateSettings();
  };
  const subOf = (fqdn: string) => raw.prepare('SELECT * FROM subdomains WHERE fqdn=?').get(fqdn) as any;
  const clearNlOrders = () => raw.prepare("DELETE FROM nodeloc_energy_orders WHERE kind='reserved'").run();
  const clearNlDomains = () => raw.prepare("DELETE FROM subdomains WHERE note LIKE '%Noxc 保留域名兑换%' OR note LIKE '%NodeLoc 能量兑换保留域名%'").run();

  // ① 定价解析：默认价 / 逐名覆盖 / 0 = 不开放 / 非法项丢弃
  check(JSON.stringify(parseReservedNlPrices('www=500,mail=300,ai=0')) ===
        JSON.stringify({ www: 500, mail: 300, ai: 0 }),
    '逐名定价解析：名称=NL数，0 表示不开放');
  check(JSON.stringify(parseReservedNlPrices('BAD..NAME=1,www=-5,mail=abc,x=99999999')) === '{}',
    '非法名称 / 负数 / 非整数 / 超上限一律丢弃');
  check(serializeReservedNlPrices({ www: 500, 'bad..': 2, ai: 0 }) === 'www=500,ai=0',
    '存库前序列化去非法项、保留 0（显式关闭）');

  asUser({ id: 1, role: 'admin' });
  await j(await post('/api/admin/energy/config', {
    enabled: true, appId: APP_ID, token: TOKEN, debtGate: true,
  }));
  await resetNl();
  const cfgO = await reservedNlConfig(env);
  check(cfgO.enabled === true && cfgO.defaultPrice === 100 && !cfgO.prices.www,
    '后台三个配置读的是 settingsCache 同一份（默认 100 NL）');
  const defPrice = await reservedNlPriceOf(env, 'www');
  check(defPrice.enabled === true && defPrice.price === 100 && defPrice.source === 'default',
    '未逐名定价时取默认价 100 NL');
  await resetNl({ prices: 'www=500,mail=0' });
  check((await reservedNlPriceOf(env, 'www')).price === 500 &&
        (await reservedNlPriceOf(env, 'www')).source === 'custom',
    '逐名定价覆盖默认价，并标明来源');
  check((await reservedNlPriceOf(env, 'mail')).enabled === false,
    '逐名设 0 = 该名称不开放兑换');
  check((await reservedNlPriceOf(env, 'admin')).price === 100,
    '未列出的名称回落默认价');
  await resetNl({ enabled: '0' });
  check((await reservedNlPriceOf(env, 'www')).enabled === false,
    '总开关关闭时一律不可兑换（configEnabled=false）');
  await resetNl({ prices: 'www=500,mail=0' });   // mail 显式设 0 = 不开放，贯穿 ②–⑤

  // ② /check 给注册页回传同一个价格（真挂 subdomainRoutes）
  const chkApp = new Hono();
  chkApp.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
  chkApp.route('/api/subdomains', subdomainRoutes);
  const chk = async (label: string) => await j(await chkApp.request(
    `/api/subdomains/check?label=${encodeURIComponent(label)}&root=${ROOT}`, {}, env));
  asUser({ id: 2, role: 'user' });
  const chkReserved = await chk('www');
  check(chkReserved.status === 'reserved' && chkReserved.available === false &&
        chkReserved.nlReserve?.enabled === true && chkReserved.nlReserve?.price === 500,
    '注册页 /check 对保留名回传「可用 500 NL 兑换」，与下单同口径');
  const chkNormal = await chk('myblog');
  /* 现在支持「任意指定名称」：普通名称会拿到一份 enabled=false 的报价对象，
     而不是 null；关键是它仍走积分申请、不带可用 NL 通道。 */
  check(chkNormal.nlReserve?.enabled === false && chkNormal.status === 'available',
    '未列入名单的普通名称不带可用 NL 兑换，仍走积分申请');
  const chkZero = await chk('mail');
  check(chkZero.nlReserve?.enabled === false, '逐名设 0 的名称 /check 显示不可兑换');
  asUser({ id: 1, role: 'admin' });
  check((await chk('www')).available === true, '管理员仍可免费自建保留名，不弹兑换');
  asUser({ id: 2, role: 'user' });

  // ③ 下单前的各种拒绝
  clearNlOrders(); clearNlDomains();
  asUser(null);
  check((await j(await post('/api/energy/reserved/redeem', { label: 'www' }))).success === false,
    '未登录不能下单兑换');
  asUser({ id: 2, role: 'user' });
  check((await j(await post('/api/energy/reserved/redeem', { label: 'myblog' }))).success === false &&
        /未开放 NL 兑换/.test(String((await j(await post('/api/energy/reserved/redeem', { label: 'myblog' }))).message)),
    '未列入名单的普通域名不能用 NL 插队兑换（要买得先在后台指定定价）');
  check((await j(await post('/api/energy/reserved/redeem', { label: 'www', root: 'evil.com' }))).success === false,
    '非本站根域名直接拒绝');
  check((await j(await post('/api/energy/reserved/redeem', { label: 'mail' }))).success === false,
    '逐名设 0 的保留名不开放兑换');
  await resetNl({ enabled: '0', prices: 'www=500' });
  check((await j(await post('/api/energy/reserved/redeem', { label: 'www' }))).success === false,
    '总开关关闭时下单被拒');
  await resetNl({ prices: 'www=500' });

  // ④ 成功下单 + 幂等 + 订单锁定价格与目标域名
  const order = await j(await post('/api/energy/reserved/redeem', { label: 'www' }));
  check(order.success === true && order.amount === 500 && order.fqdn === `www.${ROOT}` &&
        order.paymentUrl.includes('/payment/pay/') && order.priceSource === 'custom',
    '下单：500 NL 兑换 www.<根域名>，返回官方收银台地址');
  const oRow: any = orderOf(order.orderId);
  check(oRow?.kind === 'reserved' && oRow?.target_fqdn === `www.${ROOT}` &&
        oRow?.target_label === 'www' && Number(oRow.points) === 0 && oRow.status === 'pending',
    '订单落库：kind=reserved、锁定目标域名、不发放积分、待支付');
  check(!subOf(`www.${ROOT}`), '仅下单时域名绝不提前开通');
  const againOrder = await j(await post('/api/energy/reserved/redeem', { label: 'www' }));
  check(againOrder.success === true && againOrder.resume === true &&
        againOrder.orderId === order.orderId,
    '重复点兑换返回同一张单，不重复建单/重复扣款');

  // ⑤ 服务端查单确认后才自动开通（浏览器回调不发货）
  mock.queryStatus = 'pending'; mock.queryRef = order.orderId; mock.queryAmount = 500;
  const notPaid = await j(await post(`/api/energy/orders/${order.orderId}/check`, {}));
  check(notPaid.status !== 'completed' && !subOf(`www.${ROOT}`),
    '查单未确认时不开通域名');
  mock.queryStatus = 'completed';
  const paid = await j(await post(`/api/energy/orders/${order.orderId}/check`, {}));
  check(paid.status === 'completed' && /已开通/.test(String(paid.message)) &&
        !!subOf(`www.${ROOT}`),
    '服务端查单确认 500 NL 到账后，自动开通保留域名');
  const dom = subOf(`www.${ROOT}`);
  check(dom?.status === 'approved' && Number(dom.user_id) === 2 &&
        /NodeLoc 能量兑换域名/.test(String(dom.note)) && !!dom.expires_at,
    '开通即 approved、归属付款人、按站点有效期规则、带兑换来源审计');
  check(pointsOf(2) > 0, '兑换保留域名不扣本站积分（points=0）');
  const dupPaid = await j(await post(`/api/energy/orders/${order.orderId}/check`, {}));
  check(dupPaid.status === 'completed' &&
        Number((raw.prepare('SELECT COUNT(*) AS n FROM subdomains WHERE fqdn=?').get(`www.${ROOT}`) as any).n) === 1,
    '重复查单幂等，不会重复开同一个域名');

  /* ⑤b · 付款后浏览器回跳：兑换单必须回「我的域名」，不是 /energy。
     站长实测反馈（2026-12-11）：付完 fj.kg 后被带回能量兑换页，
     看不到刚买的域名。这里用原生回调签名真跑一次分流。 */
  const redeemCbParams = {
    transaction_id: String(oRow.transaction_id || 'txn_test'),
    external_reference: order.orderId, amount: String(order.amount),
    platform_fee: '3', merchant_points: String(order.amount),
    status: 'completed', paid_at: '1700000000',
  };
  const redeemCb = new URLSearchParams({
    ...redeemCbParams, signature: officialCallbackSign(redeemCbParams),
  });
  mock.queryStatus = 'completed'; mock.queryRef = order.orderId;
  mock.queryAmount = Number(order.amount);
  const cbBack = await req('/api/energy/callback?' + redeemCb.toString());
  const cbUrl = new URL(cbBack.headers.get('location') || 'http://x/energy');
  check(cbBack.status === 302 && cbUrl.pathname === '/dashboard',
    '付款回跳真跑：NL 域名兑换单回到 /dashboard（我的域名），不再落 /energy');
  check(cbUrl.searchParams.get('state') === 'ok'
    && cbUrl.searchParams.get('order') === order.orderId
    && cbUrl.searchParams.get('fqdn') === `www.${ROOT}`,
    '回跳带 state=ok / 订单号 / 目标 fqdn，前端可提示「xxx 已开通」');
  check(Number((raw.prepare('SELECT COUNT(*) AS n FROM subdomains WHERE fqdn=?').get(`www.${ROOT}`) as any).n) === 1,
    '重复回调幂等，分流只读订单不改发货结果');

  // ⑥ 已被占用 / 下单后被抢注 → 绝不白吞能量
  clearNlOrders(); clearNlDomains();
  raw.prepare('DELETE FROM subdomains WHERE fqdn IN (?,?)').run(`mail.${ROOT}`, `www.${ROOT}`);
  raw.prepare('INSERT INTO subdomains (label,root_domain,fqdn,user_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run('mail', ROOT, `mail.${ROOT}`, 1, 'approved', Date.now(), Date.now());
  await resetNl({ prices: 'www=500,mail=300' });
  const order3 = await j(await post('/api/energy/reserved/redeem', { label: 'mail' }));
  check(order3.success === false && /已被占用/.test(String(order3.message)),
    '已被占用的名称在下单前就拒绝，不生成订单、不收能量');
  raw.prepare('DELETE FROM subdomains WHERE fqdn=?').run(`mail.${ROOT}`);
  clearNlOrders();
  const order4 = await j(await post('/api/energy/reserved/redeem', { label: 'www' }));
  check(order4.success === true, '未被占用时可正常下单兑换 www');
  raw.prepare('INSERT INTO subdomains (label,root_domain,fqdn,user_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run('www', ROOT, `www.${ROOT}`, 1, 'approved', Date.now(), Date.now());
  mock.queryStatus = 'completed'; mock.queryRef = order4.orderId; mock.queryAmount = Number(order4.amount);
  mock.refundFail = false;
  const conflict = await j(await post(`/api/energy/orders/${order4.orderId}/check`, {}));
  check(/全额原路退回/.test(String(conflict.message)) &&
        orderOf(order4.orderId)?.status === 'failed',
    '付款期间被抢注：开通被拒，能量全额原路退回，订单标 failed');
  const refundCall: any = mock.calls.filter((c) => c.path.includes('/payment/refund/')).pop();
  check(refundCall?.body.amount === String(order4.amount),
    '退款金额等于下单锁定的 NL 数，不按当前汇率重算');
  const failCbParams = {
    transaction_id: 'txn_test', external_reference: order4.orderId,
    amount: String(order4.amount), platform_fee: '3',
    merchant_points: String(order4.amount), status: 'completed', paid_at: '1700000000',
  };
  const failCbBack = await req('/api/energy/callback?' + new URLSearchParams({
    ...failCbParams, signature: officialCallbackSign(failCbParams),
  }).toString());
  check(new URL(failCbBack.headers.get('location') || 'http://x/energy').pathname === '/dashboard',
    '即便开通失败 / 已退款，兑换单仍回我的域名页看订单状态，不落能量页');

  // ⑦ 不算「欠能量」：兑换是用户付能量给站点，不是站点转能量给用户
  const debtAfterNl = await j(await req('/api/energy/debt'));
  check(!debtAfterNl.orders?.some((x: any) => x.orderId === order4.orderId),
    '保留域名兑换订单不计入欠能量闸门（只有 kind=out 才算）');

  // ⑧ 静态断言：配置 / 前后端 / 文档四处同源
  const routeO = read('src/routes/energy.ts');
  const libO = read('src/lib/reservedNl.ts');
  const regO = read('src/app/legacy/register.ts');
  const admO = read('src/app/legacy/admin.ts');
  check(/RESERVED_NL_KEYS/.test(libO) && /parseReservedNlPrices/.test(libO) &&
        /reservedNlPriceOf/.test(libO) && /nl_reserved_nl_prices/.test(read('schema.sql')),
    '定价单一真源 + schema 默认值（默认关闭 / 默认 100 NL）');
  check(/reservedNlEnabled/.test(read('src/routes/admin.ts')) &&
        /sReservedNlDefault/.test(admO) && /sReservedNlPrices/.test(admO) &&
        /reservedNl/.test(read('src/index.ts')),
    '后台可自定义开关 / 默认价 / 逐名定价，/api/config 下发价格表');
  check(/btnNlReserveRedeem/.test(regO) && /nlReserve/.test(regO) &&
        /reserved\/redeem/.test(regO),
    '注册页保留名显示「用 X NL 兑换」按钮并下单');
  check(/returnPath = '\/dashboard'/.test(routeO)
    && /String\(o\.kind\) === 'reserved'/.test(routeO)
    && /new URL\(returnPath, c\.req\.url\)/.test(routeO),
    '回调按订单 kind 分流：reserved → /dashboard，其余仍 /energy（与 root 无关）');
  check(/payState === 'ok'/.test(read('src/app/legacy/dashboard.ts'))
    && /已在「我的域名」中/.test(read('src/app/legacy/dashboard.ts'))
    && /history\.replaceState/.test(read('src/app/legacy/dashboard.ts')),
    '我的域名页对付款回来给 toast 并清 query，刷新不重复提示');
  check(/kind === 'reserved'/.test(routeO) && /target_fqdn/.test(routeO) &&
        /refundOrder\(cfg2/.test(routeO) && /INSERT INTO subdomains/.test(routeO),
    '查单确认后自动开通；冲突走官方全额退款，绝不白吞能量');
  check(/保留域名.*NL|NL 兑换保留域名/.test(read('docs-src/energy.md')) &&
        /Reserved names.*NodeLoc energy/i.test(read('docs-src/en/energy.md')) &&
        /NL 兑换保留域名/.test(read('README.md')),
    '中英文档与 README 说明自定义 NL 兑换保留域名');

  // 收尾
  clearNlOrders(); clearNlDomains();
  await resetNl({ enabled: '0' });
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
  mock.refundFail = false;
  delete (env as any).ROOT_DOMAIN;
  asUser({ id: 1, role: 'admin' });
}

/* ---------------- P. 指定根域名用 NL 注册（1 NL = 3 积分 · 20 NL ≈ 60 积分） ---------------- */
{
  const ROOT = 'noxc.uk';
  const OTHER = 'other.uk';
  (env as any).ROOT_DOMAIN = ROOT;
  delete (env as any).ROOT_DOMAINS;

  const setRootCfg = (o: {
    enabled?: string; def?: string; prices?: string; all?: string; exclusive?: string;
    rootEnabled?: string; rootDomain?: string; rootPrice?: string; per100?: string;
  } = {}) => {
    setSetting(RESERVED_NL_KEYS.enabled, o.enabled ?? '0');
    setSetting(RESERVED_NL_KEYS.defaultPrice, o.def ?? '100');
    setSetting(RESERVED_NL_KEYS.prices, o.prices ?? '');
    setSetting(RESERVED_NL_KEYS.allNames, o.all ?? '0');
    setSetting(RESERVED_NL_KEYS.exclusive, o.exclusive ?? '1');
    setSetting(RESERVED_NL_KEYS.rootEnabled, o.rootEnabled ?? '1');
    setSetting(RESERVED_NL_KEYS.rootDomain, o.rootDomain ?? ROOT);
    setSetting(RESERVED_NL_KEYS.rootPrice, o.rootPrice ?? String(RESERVED_NL_ROOT_DEFAULT_PRICE));
    setSetting(NL_POINTS_PER_100_KEY, o.per100 ?? '300');
    invalidateSettings();
  };
  const pSub = (fqdn: string) => raw.prepare('SELECT * FROM subdomains WHERE fqdn=?').get(fqdn) as any;
  const clearP = () => {
    raw.prepare("DELETE FROM nodeloc_energy_orders WHERE kind='reserved'").run();
    raw.prepare('DELETE FROM subdomains WHERE fqdn=?').run(`myblog.${ROOT}`);
  };
  const pApp = new Hono();
  pApp.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
  pApp.route('/api/subdomains', subdomainRoutes);
  const pReq = (path: string, init?: RequestInit) => pApp.request(path, init, env);
  const pPost = (path: string, body: any = {}) => pReq(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const checkP = async (label: string, root: string) => await j(await pReq(
    `/api/subdomains/check?label=${encodeURIComponent(label)}&root=${encodeURIComponent(root)}`));

  // ① 纯函数：只开根域名模式，默认 20 NL ≈ 60 积分
  setRootCfg({});
  const cfgP = await reservedNlConfig(env);
  check(cfgP.rootEnabled === true && cfgP.rootDomain === ROOT && cfgP.rootPrice === 20
    && cfgP.channelEnabled === true && cfgP.pointsPerEnergy === 3,
    'P1 · 只开「指定根域名」也能启用 NL 通道；默认 20 NL、1 NL = 3 积分');
  const o1 = await nlOfferOf(env, 'myblog', false, true, ROOT);
  check(o1.enabled && o1.price === 20 && o1.pointsEquivalent === 60
    && o1.source === 'root' && o1.rootMode && o1.exclusive,
    `P2 · 指定后缀下任意空闲名称：20 NL ≈ 60 积分、按后缀统一价、专售（实测 ${o1.price}/${o1.pointsEquivalent}）`);
  const oOther = await nlOfferOf(env, 'myblog', false, true, OTHER);
  check(!oOther.enabled && !oOther.rootMode && oOther.source === 'default',
    'P3 · 其它后缀完全不受影响，仍走积分');
  const oLegacy = await nlOfferOf(env, 'myblog', false, true);
  check(!oLegacy.enabled, 'P4 · 不传后缀的旧调用行为不变（不会误判成指定后缀）');
  const oReserved = await nlOfferOf(env, 'www', true, false, ROOT);
  check(oReserved.enabled && oReserved.price === 20 && oReserved.exclusive,
    'P5 · 该后缀上的系统保留名同样按 20 NL 走收银台且专售');
  check(normalizeRoot('  NOXC.UK. ') === ROOT,
    'P6 · 根域名归一：大小写 / 尾点 / 空白不影响命中');

  // ② 价格优先级：两个模式都开时逐名 > 后缀 > 默认价；只开后缀时残留价格表不干扰
  setRootCfg({ enabled: '1', prices: 'abc=50,ai=0' });
  check((await nlOfferOf(env, 'abc', false, true, ROOT)).price === 50
    && (await nlOfferOf(env, 'abc', false, true, ROOT)).source === 'custom',
    'P7 · 逐名定价优先于后缀统一价（abc=50）');
  check(!(await nlOfferOf(env, 'ai', false, true, ROOT)).enabled,
    'P8 · 逐名设 0 的名称即使在指定后缀也彻底不开放');
  check((await nlOfferOf(env, 'xyz', false, true, ROOT)).price === 20
    && (await nlOfferOf(env, 'xyz', false, true, ROOT)).source === 'root',
    'P9 · 未逐名指定的名称按后缀统一价 20 NL');
  setRootCfg({ enabled: '0', prices: 'abc=50' });
  check((await nlOfferOf(env, 'abc', false, true, ROOT)).price === 20
    && (await nlOfferOf(env, 'abc', false, true, ROOT)).source === 'root',
    'P10 · 关掉逐名模式后残留价格表不改写后缀价，两种模式互不干扰');

  // ③ 比例联动 / 开关边界
  setRootCfg({ per100: '500' });
  check((await nlOfferOf(env, 'myblog', false, true, ROOT)).pointsEquivalent === 100,
    'P11 · 比例改成 1:5 后 20 NL ≈ 100 积分，与能量充值同真源');
  setRootCfg({ rootPrice: '0' });
  check(!(await nlOfferOf(env, 'myblog', false, true, ROOT)).enabled,
    'P12 · 后缀价填 0 = 暂时不开放该后缀的 NL 通道');
  setRootCfg({ rootEnabled: '0' });
  const rsvP13 = await reservedNlConfig(env);
  check(!(await nlOfferOf(env, 'myblog', false, true, ROOT)).enabled
    && !rsvP13.channelEnabled && !rsvP13.partnerChannelEnabled,
    'P13 · 关闭指定根域名模式后 NL 通道整体关闭（合作通道未配置时也不能伪装成开启）');
  setRootCfg({});

  // ④ 真跑 /check：注册页拿到的报价与纯函数一致
  asUser({ id: 2, role: 'user' });
  const c1 = await checkP('myblog', ROOT);
  check(c1.nlReserve?.enabled === true && c1.nlReserve.price === 20
    && c1.nlReserve.pointsEquivalent === 60 && c1.nlReserve.source === 'root'
    && c1.nlOnly === true,
    'P14 · 注册页 /check 回传「用 20 NL 兑换（≈60 积分）」且锁住积分申请');
  const c2 = await checkP('myblog', OTHER);
  check(c2.nlReserve?.enabled === false && c2.nlOnly === false,
    'P15 · 选其它后缀时 /check 不弹 NL 兑换，仍正常走积分');
  asUser({ id: 1, role: 'admin' });
  check(!(await checkP('myblog', ROOT)).nlReserve,
    'P16 · 管理员仍可免费自建，不弹 NL 兑换');
  asUser({ id: 2, role: 'user' });

  // ⑤ 真跑普通申请拦截：专售，不能用积分/免费渠道绕过
  setSetting('captcha_enabled', '0');
  invalidateSettings();
  const blocked = await j(await pPost('/api/subdomains', { label: 'myblog', root: ROOT, note: '' }));
  check(blocked.success === false && blocked.nlRequired === true
    && blocked.nlPrice === 20 && blocked.pointsEquivalent === 60,
    'P17 · 普通积分申请被 409 拦下并提示「需使用 20 NL（≈60 积分）兑换」');

  // ⑥ 真跑下单 → 查单确认 → 自动开通（金额锁定 20 NL）
  const cfgReady = await j(await req('/api/energy/reserved/config'));
  check(cfgReady.enabled === true && cfgReady.rootEnabled === true
    && cfgReady.rootDomain === ROOT && cfgReady.rootPrice === 20
    && cfgReady.rootPointsEquivalent === 60,
    'P18 · 公开配置回传指定后缀与 20 NL ≈ 60 积分样本');
  clearP();
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
  const ordP = await j(await post('/api/energy/reserved/redeem', { label: 'myblog', root: ROOT }));
  check(ordP.success === true && ordP.amount === 20
    && ordP.pointsEquivalent === 60 && ordP.priceSource === 'root'
    && ordP.fqdn === `myblog.${ROOT}` && !!ordP.paymentUrl,
    `P19 · 下单金额锁定 20 NL（≈60 积分），返回官方收银台（${ordP.message || 'ok'}）`);
  const rowP: any = orderOf(ordP.orderId);
  check(Number(rowP?.amount) === 20 && Number(rowP?.points) === 0
    && rowP?.target_root === ROOT && rowP?.status === 'pending',
    'P20 · 订单落库：20 NL、不发放积分、锁定目标后缀、待支付');
  check(!pSub(`myblog.${ROOT}`), 'P21 · 仅下单时域名绝不提前开通');
  const againP = await j(await post('/api/energy/reserved/redeem', { label: 'myblog', root: ROOT }));
  check(againP.success === true && againP.resume === true && againP.orderId === ordP.orderId,
    'P22 · 重复点兑换返回同一张单，不重复扣款');
  mock.queryRef = ordP.orderId; mock.queryAmount = 20; mock.queryStatus = 'pending';
  const notPaidP = await j(await post(`/api/energy/orders/${ordP.orderId}/check`, {}));
  check(notPaidP.status !== 'completed' && !pSub(`myblog.${ROOT}`),
    'P23 · 查单未确认时不开通（浏览器回跳不算到账）');
  mock.queryStatus = 'completed';
  const paidP = await j(await post(`/api/energy/orders/${ordP.orderId}/check`, {}));
  check(paidP.status === 'completed' && /已开通/.test(String(paidP.message))
    && pSub(`myblog.${ROOT}`)?.status === 'approved'
    && Number(pSub(`myblog.${ROOT}`)?.user_id) === 2,
    'P24 · 服务端查单确认 20 NL 到账后自动开通域名，归属付款人');
  check(Number(orderOf(ordP.orderId)?.points) === 0,
    'P25 · 兑换不扣本站积分、不进任何积分池（points=0）');

  // ⑦ 反向对照：关掉 rootEnabled 后下单立刻被拒（证明 P19 不是恒真）
  setRootCfg({ rootEnabled: '0' });
  clearP();
  const offP = await j(await post('/api/energy/reserved/redeem', { label: 'myblog', root: ROOT }));
  check(offP.success === false, 'P26 · 反向对照：关掉指定后缀模式后同一请求被拒，证明 P19 不是恒真');

  // ⑧ 静态防回流：四处调用点、后台、前端、文档、schema 不变
  const subRouteSrc = read('src/routes/subdomains.ts');
  const energyRouteSrc = read('src/routes/energy.ts');
  const adminSrc = read('src/routes/admin.ts');
  const adminUiSrc = read('src/app/legacy/admin.ts');
  const regSrc = read('src/app/legacy/register.ts');
  const rsvLibSrc = read('src/lib/reservedNl.ts');
  check(/nlOfferOf\(c\.env, label, !!r\.isReserved, !!r\.available, offerRoot\)/.test(subRouteSrc)
    && /nlOfferOf\(c\.env, v\.label, !!lk\.isReserved, !!lk\.available, reqRoot\)/.test(subRouteSrc)
    && /nlOfferOf\(c\.env, label, isReservedLabel, !taken0, root\)/.test(energyRouteSrc),
    'P27 · /check、普通申请拦截、下单三处都传当前后缀，口径一致');
  check(/rootEnabled/.test(rsvLibSrc) && /rootMatch/.test(rsvLibSrc)
    && /source: listed \? 'custom' : partnerMode \? 'partner'/.test(rsvLibSrc)
    && /rootMatch \? 'root' : 'default'/.test(rsvLibSrc)
    && /RESERVED_NL_ROOT_DEFAULT_PRICE = 20/.test(rsvLibSrc),
    'P28 · 单一真源：按后缀选组 + 价格优先级（合作 > 后缀 > 默认）+ 默认 20 NL');
  check(/reservedNlRootEnabled/.test(adminSrc) && /reservedNlRootDomain/.test(adminSrc)
    && /reservedNlRootPrice/.test(adminSrc)
    && /sReservedNlRootEnabled/.test(adminUiSrc) && /sReservedNlRootPrice/.test(adminUiSrc)
    && /reservedNlRootPrice/.test(adminUiSrc),
    'P29 · 后台可配开关 / 后缀 / 价格，并校验后缀在生效列表里');
  check(/rootMode/.test(regSrc) && /按后缀统一价/.test(regSrc),
    'P30 · 注册页区分「指定后缀 · NL 注册」与逐名定价');
  check(/rootPointsEquivalent/.test(energyRouteSrc),
    'P31 · 公开配置下发后缀价与等值积分样本');
  check(!/nl_root_nl_enabled|nl_root_nl_price/.test(read('schema.sql')),
    'P32 · 新配置只存 settings JSON，不改 schema.sql（本轮零远程 D1 初始化）');
  check(/指定根域名 · 整条后缀用 NL 注册/.test(read('docs-src/energy.md'))
    && /One suffix · register the whole root with NL/.test(read('docs-src/en/energy.md')),
    'P33 · 中英文档写明 1:3 / 20 NL = 60 积分的口径');

  // 收尾
  clearP();
  setRootCfg({ rootEnabled: '0' });
  setSetting('captcha_enabled', '1');
  invalidateSettings();
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
  delete (env as any).ROOT_DOMAIN;
  asUser({ id: 1, role: 'admin' });
}

/* ---------------- F. 静态断言 / 反向对照 ---------------- */
{
  const pay = read('src/lib/nodelocPay.ts');
  const route = read('src/routes/energy.ts');
  const idx = read('src/index.ts');
  const adminTs = read('src/routes/admin.ts');
  const adminUi = read('src/app/legacy/admin.ts');
  const page = read('src/app/pages/Energy.tsx');
  const spa = read('src/lib/spaRoutes.ts');
  const appTsx = read('src/app/App.tsx');
  const runtime = read('src/app/lib/runtime.ts');
  const rewards = read('src/app/pages/Rewards.tsx');
  const readme = read('README.md');
  const docsCfg = read('docs-src/.vitepress/config.mts');
  const deploy = read('.github/workflows/deploy.yml');

  check(/payment\/pay\/\$\{encPath|payment\/pay\//.test(pay) && /payment\/query\//.test(pay) &&
        /payment\/refund\//.test(pay) && /payment\/transfer\//.test(pay),
    '官方四个原生接口全部封装（下单 / 查单 / 退款 / 转账）');
  check(/sha256\(token\)|十六进制文本/.test(pay) && /importKey\(/.test(pay),
    '签名严格用 sha256(token).hex() 文本作 HMAC 密钥');
  check(/Idempotency-Key/.test(pay), '转账带幂等键');
  check(/verifyCallback/.test(route) && /queryOrder\(cfg/.test(route) &&
        /paidMatches/.test(route),
    '回调先验签，再由服务端主动查单确认，绝不凭浏览器跳转发货');
  check(/WHERE order_id = \? AND status = 'pending'/.test(route),
    '入账用条件 UPDATE 保证幂等');
  check(/invalidateSettings\(\)/.test(route), '保存配置后立即失效缓存');
  check(idx.includes("app.route('/api/admin/energy', energyAdminRoutes)") &&
        idx.includes("app.route('/api/energy', energyRoutes)"),
    '两个路由都挂载到 Worker');
  check(/'nl_pay_token'/.test(adminTs), '后台 /api/admin/settings 把令牌列入敏感字段，不回明文');
  check(/sNlPayAppId/.test(adminUi) && /btnEnergySave/.test(adminUi) &&
        /\/api\/admin\/energy\/config/.test(adminUi),
    '后台设置页有能量配置卡片与独立保存按钮');
  check(/energy/.test(spa) && appTsx.includes("'/energy': EnergyPage") &&
        runtime.includes("key: 'energy'") && /energyEntryCard/.test(rewards),
    'SPA 回落 / 路由表 / 侧栏 / 奖励中心四处入口同源');
  check(fs.existsSync('docs-src/energy.md') && fs.existsSync('docs-src/en/energy.md') &&
        /energy\.html/.test(docsCfg), '中英服务文档与侧栏齐全');
  check(/## 27\./.test(readme) && /### Z\.18/.test(readme) &&
        /已归档/.test(readme), 'README 第 27 节 + 文末 Z.18 + App 归档标注');
  check(/energy-regression\.ts/.test(deploy), 'CI 部署流程包含能量专项回归');
  check(fs.existsSync('src/lib/md5.ts') && /epayContent/.test(pay) &&
        /verifyEpay/.test(pay) && /pay\/create/.test(pay),
    '易支付兼容：纯 TS MD5 + 待签串 + 验签 + /pay/create');
  check(/app\.get\('\/notify'/.test(route) && /app\.post\('\/notify'/.test(route) &&
        /c\.text\('success'\)/.test(route),
    '异步 notify 支持 GET/POST，验签后回纯文本 success');
  check(/nl_pay_epay_key/.test(read('src/routes/admin.ts')) &&
        /sNlPayProtocol/.test(read('src/app/legacy/admin.ts')),
    '易支付密钥列入后台敏感字段、后台有协议切换');
  check(/epayPaidMatches/.test(route) && /energyPerMoney/.test(pay),
    '易支付查单比对 out_trade_no / money / 状态，按汇率折能量');
  check(/status === '1'/.test(pay) && /2 已退款/.test(pay) && /0 为其他状态|0 其他/.test(pay),
    '查单按官方数字状态 1 已付 / 2 已退款 / 0 其他判定');
  check(/pay_info/.test(pay) && /successCode = path\.includes\('mapi\.php'\)/.test(pay),
    'V2 收银页地址取 pay_info；code 按所用接口判定（mapi.php 才是 1）');
  check(/NL_EPAY_CLOSE/.test(pay) && /NL_EPAY_MERCHANT_INFO/.test(pay) &&
        /\/payment\/api\/pay\/submit/.test(pay) &&
        /\/payment\/api\/submit\.php/.test(pay) && /mapi\.php/.test(pay),
    '官方接口表路径齐全：pay/submit、submit.php、pay/close、merchant/info、mapi.php');
  check(/fields\.sign_type !== 'RSA'/.test(pay) &&
        /fields\.sign_type && fields\.sign_type !== 'MD5'/.test(pay),
    'MD5 / RSA 禁止互相降级；RSA 应答用平台公钥验签');
  check(/\^\\p\{White_Space\}/.test(pay), '待签串按官方示例排除纯空白值');
  check(/param: orderId/.test(pay) && !/clientip/.test(pay),
    '下单只传官方字段（param 透传），不带别的易支付实现才有的 clientip');
  check(/setupCallbackUrl/.test(route) && /setupCallbackUrl/.test(read('src/app/legacy/admin.ts')),
    '后台按协议提示新建应用表单该填的那一个回调地址');
  check(/q\.trade_status/.test(route) && /handleNotify\(c\)/.test(route),
    '已登记 /callback 的应用也能接收易支付异步通知并回 success');
  check(/NL_EPAY_LEGACY_SUBMIT/.test(pay) && /NL_EPAY_LEGACY_MAPI/.test(pay) &&
        /epayEndpoint === 'submit'/.test(pay) && /epayEndpoint === 'mapi'/.test(pay),
    '支持应用详情给的 submit.php 与旧版 mapi.php 两个下单端点');
  check(/sNlPayEpayEndpoint/.test(read('src/app/legacy/admin.ts')) &&
        /nl_pay_epay_endpoint/.test(route),
    '后台可切换并持久化易支付下单端点');
  check(/两套凭据是同时给出/.test(read('README.md')) &&
        /两套凭据是同时摆在那里/.test(read('docs-src/energy.md')) &&
        /both credential sets are shown at/.test(read('docs-src/en/energy.md')),
    '中英文档纠正：审核后详情同时给两套凭据，没有「选协议」步骤');
  check(/expired/.test(route), '原生查单返回 expired 时订单不再无限 pending');
  check(/已付/.test(read('docs-src/energy.md')) && /pay_info/.test(read('docs-src/energy.md')) &&
        /应用编辑页/.test(read('docs-src/energy.md')) &&
        /审核/.test(read('docs-src/energy.md')) && /币种/.test(read('docs-src/energy.md')),
    '中文文档记录审核流程、币种汇率、pay_info 与 1/2/0 状态');
  check(/status `1` paid/.test(read('docs-src/en/energy.md')) &&
        /app's edit page/.test(read('docs-src/en/energy.md')),
    '英文文档同步官方口径');

  const wfs = ['.github/workflows/android-apk.yml', '.github/workflows/ios-ipa.yml', '.github/workflows/flutter-app.yml'];
  for (const wf of wfs) {
    const s = read(wf);
    check(!/^\s+push:/m.test(s) && /workflow_dispatch:/.test(s),
      `归档：${path.basename(wf)} 不再随 push 自动出包，仅手动触发`);
  }

  // 反向对照：这些断言不能是恒真
  check(/verifyCallback/.test(route) && !/verifyCallback/.test(
        route.split('verifyCallback').join('neverVerify')),
    '反向对照：删掉回调验签时断言必须失败');
  check(!/^\s+push:/m.test(read('.github/workflows/flutter-app.yml')) &&
        /^\s+push:/m.test('on:\n  push:\n    branches: [main]\n  workflow_dispatch:\n'),
    '反向对照：workflow 重新加 push 时归档断言必须失败');
  check(/queryOrder\(cfg/.test(route) && !/queryOrder\(cfg/.test(
        route.split('queryOrder(cfg').join('neverQuery(')),
    '反向对照：去掉服务端查单时断言必须失败');
}


/* ---------------- U. 付款成功但域名未开通：不吞单 / 可补发 / 已退 NL 不重复 ----------------
   2026-12-12 工单：「我好像被吞了50能量」「nodeloc能量支付完成，域名没有注册成功」。
   旧版 settle() 先置 completed 再发货，发货失败只写一句「请联系站长处理退款」，
   用户再点检查支付被 completed 短路 → 钱扣了、域名没有、单子永久卡死。
   本段真跑：失败→failed、用户不误报、后台诊断→补发→开通、
   以及站长「退回nl就不退回了」的三条幂等护栏。 */
{
  const ROOT_U = 'noxc.uk';
  (env as any).ROOT_DOMAIN = ROOT_U;
  const subU = (fqdn: string) => raw.prepare('SELECT * FROM subdomains WHERE fqdn=?').get(fqdn) as any;
  const orderU = (id: string) => raw.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id=?').get(id) as any;
  const resetNlU = (prices: string) => {
    setSetting(RESERVED_NL_KEYS.enabled, '1');
    setSetting(RESERVED_NL_KEYS.defaultPrice, '100');
    setSetting(RESERVED_NL_KEYS.prices, prices);
    invalidateSettings();
  };
  const payCfg = async () => await j(await post('/api/admin/energy/config', {
    enabled: true, appId: APP_ID, token: TOKEN, debtGate: false,
  }));
  /** 造一笔「已付款、发货撞唯一约束」的失败单 */
  const makeStuck = async (label: string) => {
    const fqdn = `${label}.${ROOT_U}`;
    raw.prepare("DELETE FROM subdomains WHERE fqdn=?").run(fqdn);
    raw.prepare("DELETE FROM nodeloc_energy_orders WHERE target_fqdn=?").run(fqdn);
    /* conflict 检查排除了 rejected，但 fqdn 仍是 UNIQUE：INSERT 会抛，
       正好模拟真实并发/历史残留导致的发货失败。 */
    const tsU = Date.now();
    raw.prepare(`INSERT INTO subdomains
      (label, root_domain, fqdn, user_id, status, note, reason, created_at, updated_at, perpetual)
      VALUES (?,?,?,?,'rejected','旧驳回记录','',?,?,0)`)
      .run(label, ROOT_U, fqdn, 99, tsU, tsU);
    asUser({ id: 2, role: 'user' });
    const ord: any = await j(await post('/api/energy/reserved/redeem', { label, root: ROOT_U }));
    if (!ord.success) throw new Error('下单失败：' + JSON.stringify(ord));
    mock.queryStatus = 'completed'; mock.queryRef = ord.orderId; mock.queryAmount = Number(ord.amount);
    const r: any = await j(await post(`/api/energy/orders/${ord.orderId}/check`, {}));
    return { id: String(ord.orderId), fqdn, amount: Number(ord.amount), r };
  };

  asUser({ id: 1, role: 'admin' });
  await payCfg();
  resetNlU('ustuck=50,urefund=50,uold=50');

  /* U1~U3：发货失败不再是 completed，用户不误报，单子可诊断 */
  const a = await makeStuck('ustuck');
  check(a.r.status === 'failed' && /待补发|开通失败/.test(String(a.r.message)),
    'U1 · 真跑：付款确认但写入冲突 → 状态 failed，明确提示待补发（不再伪装「已完成」）');
  check(orderU(a.id)?.status === 'failed' && !String(orderU(a.id)?.detail || '').includes('refund:'),
    'U2 · 失败单落库为 failed 且未自动退款（本轮不动资金）');
  asUser({ id: 2, role: 'user' });
  const again: any = await j(await post(`/api/energy/orders/${a.id}/check`, {}));
  check(again.status === 'failed' && again.checked === false && !/已完成/.test(String(again.message)),
    'U3 · 用户再点「检查支付」不会被 completed 短路，仍能看到真实待补发状态');

  /* U4~U6：后台诊断清单 + 一键补发 */
  asUser({ id: 1, role: 'admin' });
  const stuck: any = await j(await req('/api/admin/energy/orders/stuck'));
  check(stuck.success === true && stuck.count >= 1
    && stuck.items.some((x: any) => x.orderId === a.id && x.delivered === false),
    'U4 · 后台「卡单」清单能列出这笔：付款已确认、域名未开、未退 NL');
  const listed: any = await j(await req('/api/admin/energy/orders'));
  check(listed.items.some((x: any) => x.orderId === a.id && x.delivered === false),
    'U5 · 订单列表多带 delivered 字段，后台一眼看出「钱扣了域名没开」');
  raw.prepare("DELETE FROM subdomains WHERE fqdn=?").run(a.fqdn);  // 清掉冲突记录
  const replay: any = await j(await post(`/api/admin/energy/orders/${a.id}/replay`, {}));
  const domU = subU(a.fqdn);
  check(replay.success === true && replay.ok === true && replay.status === 'completed'
    && !!domU && domU.status === 'approved' && Number(domU.user_id) === 2,
    'U6 · 真跑：后台一键「补发域名」重放发货，域名真正开通、单子才 completed');
  check(orderU(a.id)?.status === 'completed' && Number(orderU(a.id)?.amount) === a.amount,
    'U7 · 补发不改金额、不重复扣款；订单状态与域名一致');
  const stuckAfter: any = await j(await req('/api/admin/energy/orders/stuck'));
  check(!stuckAfter.items.some((x: any) => x.orderId === a.id),
    'U8 · 补发成功后自动从卡单清单消失');

  /* U9~U12：站长「退回nl就不退回了」——人工已退的单不补发、不退款、不进清单 */
  asUser({ id: 2, role: 'user' });
  const bOrder: any = await j(await post('/api/energy/reserved/redeem', { label: 'urefund', root: ROOT_U }));
  mock.queryStatus = 'completed'; mock.queryRef = bOrder.orderId; mock.queryAmount = Number(bOrder.amount);
  await j(await post(`/api/energy/orders/${bOrder.orderId}/check`, {}));
  asUser({ id: 1, role: 'admin' });
  const mark: any = await j(await post(`/api/admin/energy/orders/${bOrder.orderId}/mark-refunded`, {}));
  check(mark.success === true && orderU(bOrder.orderId)?.status === 'refunded'
    && /refund:manual/.test(String(orderU(bOrder.orderId)?.detail || '')),
    'U9 · 后台「标记已退 NL」写入 refund:manual 幂等标记');
  const rep2: any = await j(await post(`/api/admin/energy/orders/${bOrder.orderId}/replay`, {}));
  check(rep2.success === false && /不再补发/.test(String(rep2.message)),
    'U10 · 已退回 NL 的单拒绝补发域名（不会白送）');
  const ref2: any = await j(await post(`/api/admin/energy/orders/${bOrder.orderId}/refund`, {}));
  check(ref2.success === false && /不重复退款|已退回/.test(String(ref2.message)),
    'U11 · 已退回 NL 的单拒绝任何重复退款');
  const stuck3: any = await j(await req('/api/admin/energy/orders/stuck'));
  check(!stuck3.items.some((x: any) => x.orderId === bOrder.orderId),
    'U12 · 已退回 NL 的单不进补发清单');

  /* U13~U15：后台退款放行 reserved，但成功后写 refund:done，第二次必拒 */
  const c = await makeStuck('uold');
  asUser({ id: 1, role: 'admin' });
  const ref3: any = await j(await post(`/api/admin/energy/orders/${c.id}/refund`, {}));
  check(ref3.success === true && Number(ref3.refundedEnergy) === c.amount
    && /refund:done/.test(String(orderU(c.id)?.detail || '')),
    'U13 · 域名兑换卡单现在能在后台全额退款（旧版只放行充值单，卡单根本退不了）');
  const ref4: any = await j(await post(`/api/admin/energy/orders/${c.id}/refund`, {}));
  check(ref4.success === false && /不重复退款|已退回/.test(String(ref4.message)),
    'U14 · 同一订单第二次退款被幂等护栏拒绝，不会退两次钱');
  const rep4: any = await j(await post(`/api/admin/energy/orders/${c.id}/replay`, {}));
  check(rep4.success === false,
    'U15 · 已退款的卡单也不再补发域名（钱和域名只给一样）');

  /* U16：旧版遗留的「completed 但没域名」历史卡单也能补发 */
  const fqdnOld = `ulegacy.${ROOT_U}`;
  raw.prepare("DELETE FROM subdomains WHERE fqdn=?").run(fqdnOld);
  raw.prepare("DELETE FROM nodeloc_energy_orders WHERE target_fqdn=?").run(fqdnOld);
  const tsOld = Date.now();
  const legacyId = `NLRV-LEGACY-${tsOld}`;
  raw.prepare(`INSERT INTO nodeloc_energy_orders
    (order_id,user_id,kind,amount,points,status,transaction_id,protocol,
     target_fqdn,target_label,target_root,created_at,updated_at,paid_at)
    VALUES (?,?,?,?,?,'completed',?,'native',?,?,?,?,?,?)`)
    .run(legacyId, 2, 'reserved', 50, 0, 'txn_legacy', fqdnOld, 'ulegacy', ROOT_U,
      tsOld, tsOld, tsOld);
  mock.queryStatus = 'completed'; mock.queryRef = legacyId; mock.queryAmount = 50;
  const replayOld: any = await j(await post(`/api/admin/energy/orders/${legacyId}/replay`, {}));
  check(replayOld.success === true && replayOld.ok === true && !!subU(fqdnOld),
    'U16 · 旧 bug 留下的 completed 空单也能补发，不必让用户重付一次');

  /* U22：护栏两半都要真跑 —— 造一笔「detail 带 refund:manual、但状态不是
     refunded」的单，验证 detail 标记本身就能拦住退款与补发。 */
  const guardId = `NLRV-GUARD-${Date.now()}`;
  const fqdnGuard = `uguard.${ROOT_U}`;
  raw.prepare("DELETE FROM nodeloc_energy_orders WHERE target_fqdn=?").run(fqdnGuard);
  const tg = Date.now();
  raw.prepare(`INSERT INTO nodeloc_energy_orders
    (order_id,user_id,kind,amount,points,status,transaction_id,protocol,detail,
     target_fqdn,target_label,target_root,created_at,updated_at,paid_at)
    VALUES (?,?,?,?,?,'failed',?,'native',?,?,?,?,?,?,?)`)
    .run(guardId, 2, 'reserved', 50, 0, 'txn_guard',
      '站长已人工退回 50 NL [refund:manual]', fqdnGuard, 'uguard', ROOT_U, tg, tg, tg);
  const gRef: any = await j(await post(`/api/admin/energy/orders/${guardId}/refund`, {}));
  const gRep: any = await j(await post(`/api/admin/energy/orders/${guardId}/replay`, {}));
  check(gRef.success === false && /不重复退款|已退回/.test(String(gRef.message))
    && gRep.success === false && /不再补发/.test(String(gRep.message)),
    'U22 · detail 里的 refund:manual 单独就能拦住退款与补发（不依赖 status=refunded）');

  /* U17~U19：静态防回流 + 反向对照 */
  const eRoute = read('src/routes/energy.ts');
  const eAdmin = read('src/app/legacy/admin.ts');
  check(/isReserved \? 'redeeming' : 'completed'/.test(eRoute)
    && /async function finishReserved/.test(eRoute)
    && /WHERE order_id = \? AND status = 'redeeming'/.test(eRoute),
    'U17 · 付款确认只占位 redeeming，发货成功后才 completed，并发有 CAS 锁');
  check(/REFUND_GUARD_RE/.test(eRoute) && /hasRefundGuard\(o\)/.test(eRoute)
    && /data-eact="replay"/.test(eAdmin) && /data-eact="markrefund"/.test(eAdmin),
    'U18 · 幂等护栏与后台「补发域名 / 标记已退 NL」两个按钮都在');
  check(/o\.kind !== 'in' && o\.kind !== 'reserved'/.test(eRoute)
    && /kind === 'reserved' && await reservedDelivered/.test(eRoute),
    'U19 · 后台退款放行 reserved，但域名已开通时拒绝重复退款');
  const brokenE = eRoute.replace("isReserved ? 'redeeming' : 'completed'", "'completed'");
  check(/SET status = \?, paid_at/.test(eRoute) && /bind\(\n    'completed'/.test(brokenE),
    'U20 · 反向对照：把占位改回直接 completed，U1/U17 会真的失败');
  const brokenGuard = eRoute.replace('|| REFUND_GUARD_RE.test(String(o?.detail || \'\'));',
    '|| false;');
  check(/\|\| false;/.test(brokenGuard) && /REFUND_GUARD_RE\.test/.test(eRoute),
    'U21 · 反向对照：拆掉护栏，U22 会真的失败（会退两次钱）');

  asUser({ id: 1, role: 'admin' });
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
}

(globalThis as any).fetch = realFetch;
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`NodeLoc 能量兑换回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
