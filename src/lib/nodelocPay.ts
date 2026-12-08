/**
 * NodeLoc「能量星球支付」原生接口 · https://www.nodeloc.com
 *
 * 官方文档（知识库「能量星球支付集成 / Payment Integration」）：
 *   · 创建支付应用：/payment/applications（信任等级 ≥ 白银，管理员审批）
 *     拿到 pay_xxx 应用编号 + tk_xxx 原生接口令牌（只显示一次）
 *   · POST /payment/pay/{id}/process   下单：amount(能量正整数) / description / order_id
 *     返回 payment_url / transaction_id / status / amount；订单 30 分钟未付自动过期
 *   · POST /payment/query/{id}         查单：transaction_id
 *   · POST /payment/refund/{id}        全额退款：transaction_id / amount
 *   · POST /payment/transfer/{id}      向用户转能量：to_user_id / to_username / amount / order_id
 *   · 付款成功后浏览器 GET 回调 callback_url，带 8 个参数
 *     （transaction_id, external_reference, amount, platform_fee,
 *       merchant_points, status, paid_at, signature），前七个参与验签、保留空值
 *
 * 签名（务必与官方 Node 示例逐字节一致）：
 *   key = sha256(token).hex()              ← 64 字符小写十六进制【文本】，不是 32 字节
 *   payload = 参与字段按 key 升序拼 `k=v`，用 & 连接，空值保留、不做 URL 编码
 *   signature = HMAC-SHA256(key 的 UTF-8 字节, payload).hex()  ← 小写
 *   signature 字段本身不参与计算
 *
 * 安全口径：
 *   · 回调只验签、绝不直接按回调的 status 发货；必须服务端主动 query 确认
 *     completed，并比对 external_reference(=order_id) 与 amount 后幂等入账
 *   · 令牌只在服务端内存里用，不进 /api/config、不下发浏览器、后台只回掩码
 *   · 转出方固定为支付应用申请人；手续费由转出方额外承担（total_deduction）
 */
import { allSettings } from './settingsCache.js';
import { md5Hex, md5Equal } from './md5.js';

export const NL_PAY_ORIGIN = 'https://www.nodeloc.com';
export const NL_PAY_CALLBACK_PATH = '/api/energy/callback';   // 浏览器同步 return_url
export const NL_PAY_NOTIFY_PATH = '/api/energy/notify';       // 服务端异步 notify_url
/* 官方文档「易支付兼容接口」请求表，逐条对齐：
   GET|POST /payment/api/pay/submit        浏览器下单，跳到收银页
   POST     /payment/api/pay/create        服务器下单，code:0，pay_info 为收银页地址
   POST     /payment/api/pay/query         用 trade_no 或 out_trade_no 查询
   POST     /payment/api/pay/refund        传订单号和原 money，全额退款
   POST     /payment/api/pay/close         用订单号关闭待付款的订单
   POST     /payment/api/merchant/info     查询商户信息
   GET|POST /payment/api/submit.php        旧版插件的浏览器入口
   POST     /payment/api/mapi.php          旧版接口下单，code:1，payurl 为收银地址
   GET|POST /payment/api/api.php           旧版商户/订单/列表/退款查询
   注意 pay/submit ≠ submit.php：前者是新版易支付，后者是旧版插件。 */
export const NL_EPAY_CREATE = '/payment/api/pay/create';
export const NL_EPAY_SUBMIT = '/payment/api/pay/submit';
export const NL_EPAY_QUERY = '/payment/api/pay/query';
export const NL_EPAY_REFUND = '/payment/api/pay/refund';
export const NL_EPAY_CLOSE = '/payment/api/pay/close';
export const NL_EPAY_MERCHANT_INFO = '/payment/api/merchant/info';
export const NL_EPAY_LEGACY_SUBMIT = '/payment/api/submit.php';
export const NL_EPAY_LEGACY_MAPI = '/payment/api/mapi.php';
export const NL_EPAY_LEGACY_API = '/payment/api/api.php';

/** 后台没配时的默认值：100 能量 = 100 积分；转出 3 积分 = 1 能量。 */
export const NL_PAY_DEFAULTS = {
  /** 100 NL 兑换多少积分：默认 300 = 1 NL : 3 积分（20 NL = 60 积分）。
      站长在「站点设置 → NodeLoc 能量兑换」可改；改了以后注册页里
      指定域名的「≈N 积分」等值显示也跟着变（同一份 settings 真源）。 */
  pointsPer100: 300,
  outPointsPerEnergy: 3,
  outMin: 10,
  outMax: 2000,
  /** 全站每日「积分→能量」转出能量上限，0 = 不限；防刷的第一道闸门 */
  outDailyCap: 1000,
  packages: [100, 500, 1000] as number[],
  energyPerMoney: 100,   // 1 个「应用所设币种单位」= 100 能量，在应用编辑页查看/更新汇率
};

export type NlPayProtocol = 'native' | 'epay';
/** 后台「接入协议」的可选值；auto 按四个凭据里实际填了哪一组自动判定。 */
export type NlPayProtocolMode = 'auto' | 'native' | 'epay';
export type NlSignType = 'MD5' | 'RSA';
/** 应用详情里给的「易支付地址」可能是旧版 submit.php；V2 服务器下单是 pay/create。 */
export type NlEpayEndpoint = 'create' | 'submit' | 'mapi';

export type NlPayConfig = {
  /** 原生 = 知识库新集成推荐（pay_ + tk_）；易支付 = 页面「怎么接入」那套 */
  /** 解析后的实际收款协议（订单锁定的就是这个值） */
  protocol: NlPayProtocol;
  /** 后台选择：auto / 强制原生 / 强制易支付 */
  protocolMode: NlPayProtocolMode;
  signType: NlSignType;
  /** 易支付下单端点：V2 服务器下单 / 应用详情给的浏览器跳转 / 旧版服务器下单 */
  epayEndpoint: NlEpayEndpoint;
  enabled: boolean;
  outEnabled: boolean;
  emergencyStop: boolean;
  appId: string;
  token: string;
  /** 易支付商户号 pid */
  epayPid: string;
  /** MD5 商户密钥，或 RSA 商户私钥 PEM（按 signType 解释） */
  epayKey: string;
  /** RSA 模式验平台回调用的平台公钥 PEM */
  platformPublicKey: string;
  /** 1 个应用币种单位折多少能量（应用编辑页可查看/更新） */
  energyPerMoney: number;
  pointsPer100: number;
  outPointsPerEnergy: number;
  outMin: number;
  outMax: number;
  outDailyCap: number;
  packages: number[];
  callbackUrl: string;      // 浏览器 return_url
  notifyUrl: string;        // 服务端 notify_url
  /** 回调地址是否由站点 origin 自动生成（后台只展示、不可编辑） */
  callbackAuto: boolean;
  notifyAuto: boolean;
};

const int = (v: string | undefined, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && String(v ?? '').trim() !== ''
    ? Math.min(max, Math.max(min, Math.floor(n))) : d;
};

/** 后台「站点设置」是唯一配置来源：不要求任何环境变量 / Worker Secret。 */
export async function nlPayConfig(env: any, requestUrl?: string): Promise<NlPayConfig> {
  // fresh=true：管理员改了令牌要立即生效，不能被 30 秒 isolate 缓存拖住。
  // 能量接口低频，一次全表 SELECT 不占 D1 读取额度的大头。
  const m = await allSettings(env, true);
  const g = (k: string) => m.get(k) ?? '';
  const rawMode = g('nl_pay_protocol');
  const protocolMode: NlPayProtocolMode =
    rawMode === 'epay' ? 'epay' : rawMode === 'native' ? 'native' : 'auto';
  const signType: NlSignType = g('nl_pay_sign_type') === 'RSA' ? 'RSA' : 'MD5';
  const epRaw = g('nl_pay_epay_endpoint');
  const epayEndpoint: NlEpayEndpoint =
    epRaw === 'submit' ? 'submit' : epRaw === 'mapi' ? 'mapi' : 'create';
  const appId = g('nl_pay_app_id').trim();
  const token = g('nl_pay_token').trim();
  const epayPid = g('nl_pay_epay_pid').trim();
  const epayKey = g('nl_pay_epay_key').trim();
  // 用户只想在站点设置里填 NodeLoc 应用详情的四个凭据，不想再选协议：
  //   · pay_ + tk_ 齐了 → 原生（优先，因为「积分→能量」转出只有原生支持）
  //   · 只有商户号 + 密钥 → 易支付
  //   · 四个都填 → 仍按原生（另一组留着，随时切协议不用重填）
  //   · 都没齐 → 默认原生，payReady=false，页面显示「尚未启用」但不报错
  const nativeReady = !!appId && !!token;
  const epayReady = !!epayPid && !!epayKey;
  let protocol: NlPayProtocol;
  if (protocolMode === 'epay') protocol = 'epay';
  else if (protocolMode === 'native') protocol = 'native';
  else protocol = nativeReady ? 'native' : (epayReady ? 'epay' : 'native');
  const platformPublicKey = g('nl_pay_platform_public_key').trim();
  const explicitCb = g('nl_pay_callback_url').trim();
  const explicitNotify = g('nl_pay_notify_url').trim();
  let autoCb = '', autoNotify = '';
  if (requestUrl) {
    try {
      const base = new URL(requestUrl);
      base.protocol = 'https:';   // NodeLoc 只接受 HTTPS 回调
      autoCb = new URL(NL_PAY_CALLBACK_PATH, base).toString();
      autoNotify = new URL(NL_PAY_NOTIFY_PATH, base).toString();
    } catch { /* 忽略非法 URL，用显式配置 */ }
  }
  const pkg = g('nl_pay_packages')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 100000);
  return {
    protocol,
    protocolMode,
    signType,
    epayEndpoint,
    enabled: g('nl_pay_enabled') === '1',
    // 紧急熔断：部署时幂等种入，站长在后台重新勾「启用转出」才解除。
    // 被刷能量时先止血，不用等站长找到开关。
    emergencyStop: g('nl_pay_emergency_stop') === '1',
    outEnabled: g('nl_pay_out_enabled') === '1' && g('nl_pay_emergency_stop') !== '1',
    appId,
    token,
    epayPid,
    epayKey,
    platformPublicKey,
    energyPerMoney: int(g('nl_pay_energy_per_money'), NL_PAY_DEFAULTS.energyPerMoney, 1, 1000000),
    pointsPer100: int(g('nl_pay_points_per_100'), NL_PAY_DEFAULTS.pointsPer100, 1, 100000),
    outPointsPerEnergy: int(g('nl_pay_out_points_per_energy'), NL_PAY_DEFAULTS.outPointsPerEnergy, 1, 100000),
    outMin: int(g('nl_pay_out_min_energy'), NL_PAY_DEFAULTS.outMin, 1, 100000),
    outMax: int(g('nl_pay_out_max_energy'), NL_PAY_DEFAULTS.outMax, 1, 100000),
    outDailyCap: int(g('nl_pay_out_daily_cap'), NL_PAY_DEFAULTS.outDailyCap, 0, 10000000),
    packages: pkg.length ? Array.from(new Set(pkg)).sort((a, b) => a - b) : NL_PAY_DEFAULTS.packages.slice(),
    callbackUrl: explicitCb || autoCb,
    notifyUrl: explicitNotify || autoNotify,
    callbackAuto: !explicitCb,
    notifyAuto: !explicitNotify,
  };
}

/** 收款是否可用：按解析后的协议检查各自凭据（自动模式下哪一组齐了用哪一组）。 */
export function payReady(cfg: NlPayConfig): boolean {
  if (!cfg.enabled) return false;
  return cfg.protocol === 'epay'
    ? !!cfg.epayPid && !!cfg.epayKey
    : !!cfg.appId && !!cfg.token;
}

/** 转出（积分→能量）只有原生接口有 /payment/transfer，与收款协议无关。 */
export function outReady(cfg: NlPayConfig): boolean {
  return cfg.outEnabled && !!cfg.appId && !!cfg.token;
}

export function maskToken(token: string): string {
  const s = String(token || '');
  return s ? '••••••••' + s.slice(-4) : '';
}

/** 按官方规则拼待签字符串（导出给回归做逐字节对照）。 */
export function signPayload(fields: Record<string, string | number>): string {
  return Object.keys(fields).sort().map((k) => `${k}=${fields[k] ?? ''}`).join('&');
}

function hex(buf: ArrayBuffer | Uint8Array): string {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** HMAC-SHA256：密钥是 sha256(token) 的十六进制文本（官方口径，别改成二进制）。 */
export async function sign(fields: Record<string, string | number>, token: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(token));
  const keyText = hex(digest);
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(keyText), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(signPayload(fields)));
  return hex(sig);
}

/** 回调验签：固定这七个字段，缺失按空字符串处理，signature 本身不参与。 */
export const CALLBACK_FIELDS = [
  'amount', 'external_reference', 'merchant_points', 'paid_at',
  'platform_fee', 'status', 'transaction_id',
] as const;

export async function verifyCallback(params: Record<string, string>, token: string): Promise<boolean> {
  const got = String(params.signature || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const fields: Record<string, string> = {};
  for (const k of CALLBACK_FIELDS) fields[k] = String(params[k] ?? '');
  const want = await sign(fields, token);
  // 常量时间比较，避免按字节早退
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

/** 官方错误翻译成中文；令牌本身永不进错误信息。 */
function cnError(status: number, body: string): string {
  const raw = String(body || '').slice(0, 300);
  let msg = raw;
  try {
    const j = JSON.parse(raw);
    msg = j?.message || j?.error?.message || j?.error || raw;
  } catch { /* 非 JSON 原样保留 */ }
  const base = `NodeLoc 支付接口 HTTP ${status}`;
  if (status === 401 || status === 403) return `${base}：应用编号或令牌无效 / 应用未获批`;
  if (status === 409) return `${base}：该订单已支付或订单号重复，请重新检查订单状态`;
  if (status === 429) return `${base}：触发限流，请稍后再试`;
  if (status === 400 || status === 422) return `${base}：参数不合法（${String(msg).slice(0, 160)}）`;
  if (status >= 500) return `${base}：NodeLoc 侧暂时不可用，请稍后再试`;
  return `${base}：${String(msg).slice(0, 160)}`;
}

export type NlPayResult = { ok: boolean; data: any; message: string; status: number };

async function nativePost(
  path: string,
  fields: Record<string, string | number>,
  token: string,
  idempotencyKey?: string,
): Promise<NlPayResult> {
  const signature = await sign(fields, token);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'User-Agent': 'Noxc/1.0 (+NodeLoc Energy)',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let res: Response;
  try {
    res = await fetch(new URL(path, NL_PAY_ORIGIN), {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...fields, signature }),
    });
  } catch (e) {
    return { ok: false, data: {}, message: `无法连接 NodeLoc：${String(e).slice(0, 160)}`, status: 0 };
  }
  const text = await res.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok) return { ok: false, data, message: cnError(res.status, text), status: res.status };
  if (data && data.success === false) {
    return { ok: false, data, message: `NodeLoc 返回失败：${String(data.message || data.error || '未知错误').slice(0, 200)}`, status: res.status };
  }
  return { ok: true, data, message: '', status: res.status };
}

const encPath = (id: string) => encodeURIComponent(id);

/** 下单：amount 是能量正整数（字符串形式），order_id 全局唯一、用于幂等。 */
export function createOrder(cfg: NlPayConfig, amount: number, orderId: string, description: string) {
  return nativePost(`/payment/pay/${encPath(cfg.appId)}/process`, {
    amount: String(amount),
    description,
    order_id: orderId,
  }, cfg.token, orderId);
}

export function queryOrder(cfg: NlPayConfig, transactionId: string) {
  return nativePost(`/payment/query/${encPath(cfg.appId)}`, {
    transaction_id: transactionId,
  }, cfg.token);
}

export function refundOrder(cfg: NlPayConfig, transactionId: string, amount: number) {
  return nativePost(`/payment/refund/${encPath(cfg.appId)}`, {
    transaction_id: transactionId,
    amount: String(amount),
  }, cfg.token);
}

/** 向用户转能量：to_user_id / to_username 必须同时正确并指向同一 NodeLoc 用户。 */
export function transferEnergy(
  cfg: NlPayConfig, toUserId: string, toUsername: string, amount: number, orderId: string,
) {
  return nativePost(`/payment/transfer/${encPath(cfg.appId)}`, {
    to_user_id: toUserId,
    to_username: toUsername,
    amount: String(amount),
    order_id: orderId,
  }, cfg.token, orderId);
}

/** 查单结果是否「已付款且订单号/金额都对得上」。 */
export function paidMatches(txn: any, orderId: string, amount: number): boolean {
  const d = txn?.transaction || txn?.data || txn || {};
  const status = String(d.status || '').toLowerCase();
  const ref = String(d.external_reference ?? d.order_id ?? '');
  const amt = Number(d.amount);
  return status === 'completed' && ref === orderId && Number.isFinite(amt) && amt === amount;
}

/* ==========================================================================
 * 易支付兼容协议 · docs.nodeloc.com「能量星球支付集成」原文口径
 *
 *   · money 是**应用所设币种**的金额，按应用汇率换算为能量（不是「元」）
 *   · 下单传 pid / out_trade_no / money / notify_url，通常还传 name / return_url，
 *     可传 type 与业务透传字段 param；通知地址必须可公开访问的 HTTPS
 *   · V2 服务器下单 POST /payment/api/pay/create，成功 code:0，收银页地址在 pay_info
 *   · 查单 POST /payment/api/pay/query：状态 **1 已付 / 2 已退款 / 0 为其他状态**
 *     （旧版 mapi.php 成功 code:1、地址在 payurl —— 按所用接口判断，别混）
 *   · 签名：统一排序参数，**去掉空值、纯空白值、sign 和 sign_type**，原样拼接。
 *     MD5 旧版在末尾直接拼商户密钥算小写十六进制 MD5，发送 sign_type=MD5；
 *     RSA V2 用商户私钥 SHA256withRSA(PKCS#1 v1.5)，结果 Base64，请求带
 *     Unix 秒级 timestamp 与 sign_type=RSA；**应答和通知都用平台公钥验证**
 *   · 异步通知：订单成功后向 notify_url 发**签名后的 GET**，核对签名、商户号、
 *     out_trade_no、trade_no、money、trade_status=TRADE_SUCCESS，数据库幂等处理后
 *     回纯文本 success + HTTP 2xx；未确认送达最多重试五次。return_url 仅展示。
 *
 * 安全口径不变：无论 MD5 还是 RSA、无论同步 return 还是异步 notify，
 * 都不直接发货；服务端再主动查单确认，才幂等入账。
 * ========================================================================== */

/** 待签串：排除 sign / sign_type / 空值与纯空白值，按 key 升序原样拼接（不 URL 编码）。
 *  与官方 epayContent 示例逐字节一致：数字 0 不是空值，必须保留。 */
export function epayContent(fields: Record<string, string | number>): string {
  return Object.keys(fields)
    .filter((k) => {
      if (k === 'sign' || k === 'sign_type') return false;
      const v = fields[k];
      if (v === undefined || v === null) return false;
      return !/^\p{White_Space}*$/u.test(String(v));
    })
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('&');
}

/** MD5 版签名：待签串末尾直接拼商户密钥，取小写十六进制。 */
export function epayMd5Sign(fields: Record<string, string | number>, key: string): string {
  return md5Hex(epayContent(fields) + key);
}

function pemToBytes(pem: string): Uint8Array {
  const body = String(pem || '').replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  if (!body) throw new Error('PEM 内容为空');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function derLen(n: number): number[] {
  if (n < 128) return [n];
  const out: number[] = [];
  let v = n;
  while (v > 0) { out.unshift(v & 0xff); v >>>= 8; }
  return [0x80 | out.length, ...out];
}

function der(tag: number, content: number[]): number[] {
  return [tag, ...derLen(content.length), ...content];
}

/** PKCS#1 RSA 私钥 → PKCS#8（WebCrypto 的 importKey('pkcs8') 只认后者）。 */
function pkcs1ToPkcs8(src: Uint8Array): Uint8Array {
  const alg = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d,
               0x01, 0x01, 0x01, 0x05, 0x00];
  const version = [0x02, 0x01, 0x00];
  const octet = der(0x04, Array.from(src));
  return new Uint8Array(der(0x30, [...version, ...alg, ...octet]));
}

const RSA_ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

async function importRsaPrivate(pem: string): Promise<CryptoKey> {
  let bytes = pemToBytes(pem);
  if (/BEGIN RSA PRIVATE KEY/.test(pem)) bytes = pkcs1ToPkcs8(bytes);
  return crypto.subtle.importKey('pkcs8', bytes, RSA_ALG, false, ['sign']);
}

async function importRsaPublic(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', pemToBytes(pem), RSA_ALG, false, ['verify']);
}

function b64(buf: ArrayBuffer): string {
  const a = new Uint8Array(buf);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s);
}

/** RSA 版签名：SHA256WithRSA over 待签串，输出 base64。 */
export async function epayRsaSign(
  fields: Record<string, string | number>, privatePem: string,
): Promise<string> {
  const key = await importRsaPrivate(privatePem);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key,
    new TextEncoder().encode(epayContent(fields)));
  return b64(sig);
}

/** 通知/返回验签：MD5 用商户密钥复算；RSA 用平台公钥验（没填公钥则拒绝）。 */
export async function verifyEpay(
  fields: Record<string, string>, cfg: NlPayConfig,
): Promise<boolean> {
  const got = String(fields.sign || '');
  // 官方 verifyEpay 第一行：必须带 sign_type=RSA，且 sign 是字符串。
  // MD5 模式下若通知带 sign_type 则必须也是 MD5，避免把 RSA 降级成 MD5 验。
  if (cfg.signType === 'RSA') {
    if (fields.sign_type !== 'RSA' || !cfg.platformPublicKey || !got) return false;
    try {
      const key = await importRsaPublic(cfg.platformPublicKey);
      const bin = atob(got);
      const sig = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) sig[i] = bin.charCodeAt(i);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig,
        new TextEncoder().encode(epayContent(fields)));
    } catch { return false; }
  }
  if (fields.sign_type && fields.sign_type !== 'MD5') return false;
  return md5Equal(got.toLowerCase(), epayMd5Sign(fields, cfg.epayKey));
}

async function epayPost(
  path: string, fields: Record<string, string>, cfg: NlPayConfig,
): Promise<NlPayResult> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== '' && v !== undefined && v !== null) base[k] = String(v);
  }
  base.sign_type = cfg.signType;
  let signature: string;
  try {
    signature = cfg.signType === 'RSA'
      ? await epayRsaSign(base, cfg.epayKey)
      : epayMd5Sign(base, cfg.epayKey);
  } catch (e) {
    return { ok: false, data: {}, message: `易支付签名失败（检查密钥格式）：${String(e).slice(0, 160)}`, status: 0 };
  }
  const body = new URLSearchParams({ ...base, sign: signature });
  let res: Response;
  try {
    res = await fetch(new URL(path, NL_PAY_ORIGIN), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': 'Noxc/1.0 (+NodeLoc Energy ePay)',
      },
      body: body.toString(),
    });
  } catch (e) {
    return { ok: false, data: {}, message: `无法连接 NodeLoc：${String(e).slice(0, 160)}`, status: 0 };
  }
  const text = await res.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok) return { ok: false, data, message: cnError(res.status, text), status: res.status };
  // 官方原文：「V2 成功应答使用 code: 0，旧版 mapi.php 成功为 code: 1。按所用接口判断业务结果。」
  // 绝不能对 /pay/* 同时接受 0 和 1 —— 否则 V2 的失败应答 code:1 会被当成成功。
  // 另外 /pay/query 的 status 是订单状态(1 已付/2 已退款/0 其他)，不是业务成功码。
  const successCode = path.includes('mapi.php') ? 1 : 0;
  const bizOk = Number(data.code) === successCode || data.success === true;
  if (!bizOk) {
    return {
      ok: false, data,
      message: `NodeLoc 易支付接口失败（期望 code=${successCode}）：${String(data.msg || data.message || data.error || text).slice(0, 200)}`,
      status: res.status,
    };
  }
  // 官方：「应答和通知用平台公钥验证」。MD5 旧版无应答签名；RSA V2 若响应带
  // sign 就验。没带 sign 的接口保持兼容；验不过直接拒绝，绝不静默放过。
  if (cfg.signType === 'RSA' && cfg.platformPublicKey &&
      data && typeof data === 'object' && typeof data.sign === 'string') {
    if (!(await verifyEpay(data as Record<string, string>, cfg))) {
      return { ok: false, data, message: 'NodeLoc 应答的平台签名校验失败', status: res.status };
    }
  }
  return { ok: true, data, message: '', status: res.status };
}

function pickUrl(d: any): string {
  // 官方：/pay/create 成功 pay_info 为收银页地址；旧版 mapi.php 成功地址在 payurl
  for (const k of ['pay_info', 'payurl', 'pay_url', 'payment_url', 'qrcode', 'url']) {
    const v = d?.[k];
    if (typeof v === 'string' && /^(https?:|weixin:|alipay:)/i.test(v)) return v;
  }
  return '';
}

/** 易支付下单：能量按应用汇率折成「应用所设币种」的 money（两位小数）。
 *  官方字段只有 pid / out_trade_no / money / notify_url / name / return_url /
 *  type / param —— 不传别的易支付实现才有的扩展字段，避免平台拒收。
 *
 *  应用详情里「易支付地址」给的是 submit.php（旧版浏览器跳转），「怎么接入」
 *  给的是 pay/create（V2 服务器下单）。两者都是同一个应用的接口，后台可切：
 *    · create  → POST /payment/api/pay/create，code:0，收银页在 pay_info
 *    · submit  → 生成带签名的 GET 收银页 URL 直接给浏览器（老系统改地址就能接）
 *    · mapi    → POST /payment/api/mapi.php，code:1，收银页在 payurl
 *  查单统一走 /payment/api/pay/query（支持 out_trade_no）。
 *
 *  注意：服务器下单不保证返回 trade_no，所以查单/退款都要允许回退 out_trade_no。 */
export async function createEpayOrder(
  cfg: NlPayConfig, energy: number, orderId: string, description: string,
): Promise<NlPayResult> {
  const money = (energy / cfg.energyPerMoney).toFixed(2);
  const fields: Record<string, string> = {
    pid: cfg.epayPid,
    out_trade_no: orderId,
    name: description,
    money,
    notify_url: cfg.notifyUrl,
    return_url: cfg.callbackUrl,
    param: orderId,   // 业务透传字段，异步通知里原样返回，可二次核对
  };
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));

  // submit.php 是浏览器入口：只把 sign/sign_type 放进 URL，商户密钥绝不下发浏览器
  if (cfg.epayEndpoint === 'submit') {
    const base: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v !== '' && v !== undefined && v !== null) base[k] = String(v);
    }
    base.sign_type = cfg.signType;
    try {
      const signature = cfg.signType === 'RSA'
        ? await epayRsaSign(base, cfg.epayKey)
        : epayMd5Sign(base, cfg.epayKey);
      const u = new URL(cfg.signType === 'RSA' ? NL_EPAY_SUBMIT : NL_EPAY_LEGACY_SUBMIT, NL_PAY_ORIGIN);
      for (const [k, v] of Object.entries({ ...base, sign: signature })) {
        u.searchParams.set(k, v);
      }
      return {
        ok: true, status: 0, message: '',
        data: { payment_url: u.toString(), transaction_id: '', money, energy, endpoint: 'submit' },
      };
    } catch (e) {
      return { ok: false, data: {}, message: `易支付签名失败（检查密钥格式）：${String(e).slice(0, 160)}`, status: 0 };
    }
  }

  const path = cfg.epayEndpoint === 'mapi' ? NL_EPAY_LEGACY_MAPI : NL_EPAY_CREATE;
  const r = await epayPost(path, fields, cfg);
  if (!r.ok) return r;
  const d = r.data || {};
  return {
    ok: true, status: r.status, message: '',
    data: {
      ...d,
      payment_url: pickUrl(d),
      transaction_id: String(d.trade_no || d.transaction_id || ''),
      money, energy,
    },
  };
}

export function queryEpayOrder(cfg: NlPayConfig, orderId: string, tradeNo = '') {
  const fields: Record<string, string> = { pid: cfg.epayPid, out_trade_no: orderId };
  if (tradeNo) fields.trade_no = tradeNo;   // 官方：trade_no 或 out_trade_no 均可查
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_QUERY, fields, cfg);
}

/** 全额退款：传订单号和原 money。trade_no 缺失时回退 out_trade_no。 */
export function refundEpayOrder(cfg: NlPayConfig, orderRef: string, money: string, isTradeNo = true) {
  const fields: Record<string, string> = {
    pid: cfg.epayPid, [isTradeNo ? 'trade_no' : 'out_trade_no']: orderRef, money,
  };
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_REFUND, fields, cfg);
}

/** 用订单号关闭待付款的订单（官方 /pay/close）。 */
export function closeEpayOrder(cfg: NlPayConfig, orderId: string, tradeNo = '') {
  const fields: Record<string, string> = { pid: cfg.epayPid, out_trade_no: orderId };
  if (tradeNo) fields.trade_no = tradeNo;
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_CLOSE, fields, cfg);
}

/** 查询商户信息（官方 /merchant/info），可用来核对应用币种与汇率。 */
export function queryMerchantInfo(cfg: NlPayConfig) {
  const fields: Record<string, string> = { pid: cfg.epayPid };
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_MERCHANT_INFO, fields, cfg);
}

/** 查单结果是否「已付款且订单号 / 金额都对得上」。
 *  官方 /pay/query 的状态是数字：**1 已付 / 2 已退款 / 0 为其他状态**。
 *  异步通知里才是 trade_status=TRADE_SUCCESS，两种都要认。
 *  金额用**下单时锁定的 money**，不按当前汇率重算（站长改汇率不影响旧订单）。 */
export function epayPaidMatches(
  txn: any, orderId: string, expectedMoney: number,
): boolean {
  const d = txn?.transaction || txn?.data || txn || {};
  // 必须用 ??：status=0 是有效状态，用 || 会被吞成空串
  const raw = d.trade_status ?? d.status ?? '';
  const status = String(raw).toUpperCase();
  const okStatus = status === '1' || status === 'TRADE_SUCCESS' ||
                   status === 'SUCCESS' || status === 'COMPLETED' || status === 'PAID';
  const ref = String(d.out_trade_no ?? d.external_reference ?? '');
  const money = Number(d.money ?? d.amount);
  return okStatus && ref === orderId && Number.isFinite(money) &&
         Number.isFinite(expectedMoney) && Math.abs(money - expectedMoney) < 0.005;
}
