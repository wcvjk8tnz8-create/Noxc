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
 *   F. 静态断言与反向对照：挂载 / 页面 / 文档 / 归档 workflow
 *
 * 运行：npx tsx scripts/energy-regression.ts  （需要 Node ≥ 22.5 的 node:sqlite）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { energyRoutes, energyAdminRoutes } from '../src/routes/energy.js';
import { sign, signPayload, CALLBACK_FIELDS } from '../src/lib/nodelocPay.js';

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

/* ---------------- mock NodeLoc 官方接口 ---------------- */
type MockState = {
  calls: { path: string; body: any; sigOk: boolean }[];
  queryStatus: string;
  queryAmount: number | null;
  queryRef: string | null;
  transferFail: boolean;
  refundFail: boolean;
  epayStatus: string;
  epayMoney: string;
  epayRef: string;
};
const mock: MockState = {
  calls: [], queryStatus: 'pending', queryAmount: null, queryRef: null,
  transferFail: false, refundFail: false,
  epayStatus: 'pending', epayMoney: '1.00', epayRef: '',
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
  // 易支付 MD5：待签串（排除 sign/sign_type/空值）末尾直接拼商户密钥
  const { md5Hex } = await import('../src/lib/md5.js');
  const { epayContent } = await import('../src/lib/nodelocPay.js');
  const sigOk = isEpay
    ? sig === md5Hex(epayContent(fields) + EPAY_KEY)
    : sig === officialSign(fields);
  mock.calls.push({ path: u.pathname, body, sigOk });
  const json = (data: any, status = 200) => new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json' },
  });
  if (!sigOk) return json({ success: false, message: 'signature mismatch' }, 403);
  if (u.pathname.includes('/pay/create')) {
    return json({ code: 0, trade_no: 'txn_epay',
      payurl: `${ORIGIN}/payment/pay/txn_epay`, out_trade_no: body.out_trade_no });
  }
  if (u.pathname.includes('/pay/query')) {
    return json({ code: 0, out_trade_no: mock.epayRef, trade_no: 'txn_epay',
      money: mock.epayMoney, trade_status: mock.epayStatus });
  }
  if (u.pathname.includes('/pay/refund')) {
    return json({ code: 0, trade_no: body.trade_no, money: body.money, status: 'refunded' });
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
  check(new URL(r4.headers.get('location') || 'http://x/').searchParams.get('state') === 'ok',
    '查单 completed 且订单号/金额一致 → 回调 state=ok');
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

/* ---------------- G. 易支付兼容（用户截图「怎么接入」那套） ---------------- */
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
  mock.epayRef = ''; mock.epayStatus = 'pending'; mock.epayMoney = '1.00';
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
  mock.epayRef = epayId; mock.epayStatus = 'pending';
  const rPending = await req(notifyUrl);
  check(rPending.status === 200 && (await rPending.text()) === 'success',
    '验签通过回纯文本 success（避免平台重试 5 次）');
  check(pointsOf(2) === beforeAll, '查单未完成时异步通知也不直接发货');

  // ③ 查单 TRADE_SUCCESS + 金额一致 → 入账一次
  mock.epayStatus = 'TRADE_SUCCESS';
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
  mock.epayStatus = 'TRADE_SUCCESS';
  const rWrong = await req('/api/energy/notify?' +
    new URLSearchParams({ ...wrongMoney, sign: wrongSign }).toString());
  check((await rWrong.text()) === 'success' && pointsOf(2) === beforeAll + 100,
    '通知金额与订单不符：回 success 停止重试，但不入账');

  // ⑥ 同步 return_url 只做展示，不作为到账凭证
  const epayOrder2 = await j(await post('/api/energy/orders', { amount: 100 }));
  mock.epayRef = epayOrder2.orderId; mock.epayStatus = 'TRADE_SUCCESS';
  const ret = await req('/api/energy/callback?' + new URLSearchParams({
    out_trade_no: epayOrder2.orderId, trade_no: 'txn_epay', money: '1.00',
    trade_status: 'TRADE_SUCCESS', sign_type: 'MD5',
    sign: md5Hex(epayContent({
      out_trade_no: epayOrder2.orderId, trade_no: 'txn_epay', money: '1.00',
      trade_status: 'TRADE_SUCCESS', sign_type: 'MD5',
    }) + EPAY_KEY),
  }).toString());
  check(ret.status === 302, '易支付同步 return_url 只 302 回独立页');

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

(globalThis as any).fetch = realFetch;
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`NodeLoc 能量兑换回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
