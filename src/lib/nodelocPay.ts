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
export const NL_EPAY_CREATE = '/payment/api/pay/create';
export const NL_EPAY_SUBMIT = '/payment/api/submit.php';
export const NL_EPAY_QUERY = '/payment/api/pay/query';
export const NL_EPAY_REFUND = '/payment/api/pay/refund';

/** 后台没配时的默认值：100 能量 = 100 积分；转出 3 积分 = 1 能量。 */
export const NL_PAY_DEFAULTS = {
  pointsPer100: 100,
  outPointsPerEnergy: 3,
  outMin: 10,
  outMax: 2000,
  packages: [100, 500, 1000] as number[],
  energyPerMoney: 100,   // 1 金额单位（元）= 100 能量，按应用里设置的汇率改
};

export type NlPayProtocol = 'native' | 'epay';
export type NlSignType = 'MD5' | 'RSA';

export type NlPayConfig = {
  /** 原生 = 知识库新集成推荐（pay_ + tk_）；易支付 = 页面「怎么接入」那套 */
  protocol: NlPayProtocol;
  signType: NlSignType;
  enabled: boolean;
  outEnabled: boolean;
  appId: string;
  token: string;
  /** 易支付商户号 pid */
  epayPid: string;
  /** MD5 商户密钥，或 RSA 商户私钥 PEM（按 signType 解释） */
  epayKey: string;
  /** RSA 模式验平台回调用的平台公钥 PEM */
  platformPublicKey: string;
  /** 1 金额单位折多少能量（创建应用时设的汇率） */
  energyPerMoney: number;
  pointsPer100: number;
  outPointsPerEnergy: number;
  outMin: number;
  outMax: number;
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
  const protocol: NlPayProtocol = g('nl_pay_protocol') === 'epay' ? 'epay' : 'native';
  const signType: NlSignType = g('nl_pay_sign_type') === 'RSA' ? 'RSA' : 'MD5';
  const appId = g('nl_pay_app_id').trim();
  const token = g('nl_pay_token').trim();
  const epayPid = g('nl_pay_epay_pid').trim();
  const epayKey = g('nl_pay_epay_key').trim();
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
    signType,
    enabled: g('nl_pay_enabled') === '1',
    outEnabled: g('nl_pay_out_enabled') === '1',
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
    packages: pkg.length ? Array.from(new Set(pkg)).sort((a, b) => a - b) : NL_PAY_DEFAULTS.packages.slice(),
    callbackUrl: explicitCb || autoCb,
    notifyUrl: explicitNotify || autoNotify,
    callbackAuto: !explicitCb,
    notifyAuto: !explicitNotify,
  };
}

/** 收款是否可用：按协议检查各自凭据。 */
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
 * 易支付兼容协议 · 用户截图「能量星球 → 怎么接入」那一套
 *
 * 页面写的：接口地址 /payment/api/pay/create、兼容 /payment/api/submit.php、
 * 「签名方式 MD5，参数按字母排序后拼上密钥」；付款成功后 NodeLoc 会请求
 * 你的回调地址，验签通过、确认金额一致后再发货，并返回 success，
 * 没收到 success 会重试 5 次 —— 这是**服务端异步 notify**，不是浏览器回跳。
 *
 * 知识库补充口径：
 *   · 参与签名 = 所有**非空**字段，排除 sign / sign_type，按 key ASCII 升序
 *     拼 `k=v&...`；MD5 版在末尾**直接拼**商户密钥（不是 `&key=`），
 *     输出 32 位小写十六进制，发送 sign_type=MD5
 *   · V2 用 RSA(SHA256WithRSA) 对同一串签名、输出 base64，并带 10 位秒级
 *     timestamp；V2 成功应答 code=0，旧版 mapi.php 成功 code=1
 *   · 异步通知是**带签名的 GET**：核对 pid / out_trade_no / trade_no /
 *     money / trade_status=TRADE_SUCCESS 后返回纯文本 success
 *
 * 安全口径不变：无论 MD5 还是 RSA、无论同步 return 还是异步 notify，
 * 都不直接发货；服务端再主动查单确认，才幂等入账。
 * ========================================================================== */

/** 待签串：排除 sign / sign_type / 空值，按 key ASCII 升序拼 k=v&...（不 URL 编码）。 */
export function epayContent(fields: Record<string, string | number>): string {
  return Object.keys(fields)
    .filter((k) => k !== 'sign' && k !== 'sign_type' &&
      fields[k] !== '' && fields[k] !== undefined && fields[k] !== null)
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
  if (cfg.signType === 'RSA') {
    if (!cfg.platformPublicKey || !got) return false;
    try {
      const key = await importRsaPublic(cfg.platformPublicKey);
      const bin = atob(got);
      const sig = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) sig[i] = bin.charCodeAt(i);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig,
        new TextEncoder().encode(epayContent(fields)));
    } catch { return false; }
  }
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
  // V2 code=0 / 旧版 mapi.php code=1 / 少数实现直接 success:true
  const code = Number(data.code);
  const bizOk = data.success === true || code === 0 || code === 1 ||
                String(data.status).toLowerCase() === 'success';
  if (!bizOk) {
    return {
      ok: false, data,
      message: `NodeLoc 易支付接口失败：${String(data.msg || data.message || data.error || text).slice(0, 200)}`,
      status: res.status,
    };
  }
  return { ok: true, data, message: '', status: res.status };
}

function pickUrl(d: any): string {
  for (const k of ['payurl', 'pay_info', 'pay_url', 'payment_url', 'qrcode', 'url']) {
    const v = d?.[k];
    if (typeof v === 'string' && /^(https?:|weixin:|alipay:)/i.test(v)) return v;
  }
  return '';
}

/** 易支付下单：能量按应用汇率折成 money（元，两位小数）。 */
export async function createEpayOrder(
  cfg: NlPayConfig, energy: number, orderId: string, description: string, clientIp = '',
): Promise<NlPayResult> {
  const money = (energy / cfg.energyPerMoney).toFixed(2);
  const fields: Record<string, string> = {
    pid: cfg.epayPid,
    out_trade_no: orderId,
    name: description,
    money,
    notify_url: cfg.notifyUrl,
    return_url: cfg.callbackUrl,
  };
  if (clientIp) fields.clientip = clientIp;
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  const r = await epayPost(NL_EPAY_CREATE, fields, cfg);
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
  if (tradeNo) fields.trade_no = tradeNo;
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_QUERY, fields, cfg);
}

/** 全额退款：money 必须与原订单金额字符串一致。 */
export function refundEpayOrder(cfg: NlPayConfig, tradeNo: string, money: string) {
  const fields: Record<string, string> = { pid: cfg.epayPid, trade_no: tradeNo, money };
  if (cfg.signType === 'RSA') fields.timestamp = String(Math.floor(Date.now() / 1000));
  return epayPost(NL_EPAY_REFUND, fields, cfg);
}

/** 查单结果是否「已付款且订单号 / 金额都对得上」。 */
export function epayPaidMatches(
  txn: any, orderId: string, energy: number, energyPerMoney: number,
): boolean {
  const d = txn?.transaction || txn?.data || txn || {};
  const status = String(d.trade_status || d.status || '').toUpperCase();
  const okStatus = status === 'TRADE_SUCCESS' || status === 'SUCCESS' ||
                   status === 'COMPLETED' || status === 'PAID';
  const ref = String(d.out_trade_no ?? d.external_reference ?? '');
  const money = Number(d.money ?? d.amount);
  const expected = Number((energy / energyPerMoney).toFixed(2));
  return okStatus && ref === orderId && Number.isFinite(money) &&
         Math.abs(money - expected) < 0.005;
}
