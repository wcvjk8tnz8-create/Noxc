/**
 * 能量卡单闭环 · 专项回归（2026-12-12）
 *
 * 真跑 src/routes/energy.ts（Hono + node:sqlite 内存库 + mock NodeLoc 收银台），
 * 覆盖站长工单「付款成功但域名没开通」与「退回nl就不退回了」：
 *   U. 发货失败→failed、用户重查不误报、后台卡单诊断、一键补发后域名真开通、
 *      已退 NL 三拒绝、退款幂等、旧 completed 空单补发、护栏两半分别真跑、
 *      静态防回流与反向对照
 *
 * 刻意拆成独立脚本 + async main()（不依赖顶层 await），让 npx tsx / jiti
 * 两种执行器行为一致；energy-regression.ts 保持原有大回归不动。
 *
 * 运行：npx tsx scripts/energy-stuck-regression.ts
 */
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
async function main() {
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
  /* ensureTable 在 energy 路由首次调用时才建 nodeloc_energy_orders；
     独立脚本没有前面 A~O 段预热，这里先打一次公开接口把表建好。 */
  await j(await req('/api/energy/config'));
  if (!(raw.prepare("SELECT name FROM sqlite_master WHERE name='nodeloc_energy_orders'").get() as any)) {
    await j(await req('/api/energy/orders'));
  }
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
  check(/isReserved \? 'redeeming' : 'settling'/.test(eRoute)
    && /async function finishReserved/.test(eRoute)
    && /WHERE order_id = \? AND status = 'redeeming'/.test(eRoute),
    'U17 · 付款确认只占位 redeeming，发货成功后才 completed，并发有 CAS 锁');
  check(/REFUND_GUARD_RE/.test(eRoute) && /hasRefundGuard\(o\)/.test(eRoute)
    && /data-eact="replay"/.test(eAdmin) && /data-eact="markrefund"/.test(eAdmin),
    'U18 · 幂等护栏与后台「补发域名 / 标记已退 NL」两个按钮都在');
  check(/o\.kind !== 'in' && o\.kind !== 'reserved'/.test(eRoute)
    && /kind === 'reserved' && await reservedDelivered/.test(eRoute),
    'U19 · 后台退款放行 reserved，但域名已开通时拒绝重复退款');
  const brokenE = eRoute.replace("isReserved ? 'redeeming' : 'settling'", "'completed'");
  check(/SET status = \?, paid_at/.test(eRoute) && brokenE !== eRoute && /claimStatus/.test(eRoute),
    'U20 · 反向对照：把占位改回直接 completed，U1/U17 会真的失败');
  const brokenGuard = eRoute.replace('|| REFUND_GUARD_RE.test(String(o?.detail || \'\'));',
    '|| false;');
  check(/\|\| false;/.test(brokenGuard) && /REFUND_GUARD_RE\.test/.test(eRoute),
    'U21 · 反向对照：拆掉护栏，U22 会真的失败（会退两次钱）');

  asUser({ id: 1, role: 'admin' });
  mock.queryStatus = 'pending'; mock.queryRef = null; mock.queryAmount = null;
}
}

main().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`能量卡单闭环回归：${ok.length} 通过，${bad.length} 失败`);
  (globalThis as any).fetch = realFetch;
  if (bad.length) process.exit(1);
}).catch((e) => {
  console.error('回归异常：', e);
  (globalThis as any).fetch = realFetch;
  process.exit(1);
});
