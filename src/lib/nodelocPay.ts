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

export const NL_PAY_ORIGIN = 'https://www.nodeloc.com';
export const NL_PAY_CALLBACK_PATH = '/api/energy/callback';

/** 后台没配时的默认值：100 能量 = 100 积分；转出 3 积分 = 1 能量。 */
export const NL_PAY_DEFAULTS = {
  pointsPer100: 100,
  outPointsPerEnergy: 3,
  outMin: 10,
  outMax: 2000,
  packages: [100, 500, 1000] as number[],
};

export type NlPayConfig = {
  enabled: boolean;
  outEnabled: boolean;
  appId: string;
  token: string;
  pointsPer100: number;
  outPointsPerEnergy: number;
  outMin: number;
  outMax: number;
  packages: number[];
  callbackUrl: string;
  /** 回调地址是否由站点 origin 自动生成（后台只展示、不可编辑） */
  callbackAuto: boolean;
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
  const appId = g('nl_pay_app_id').trim();
  const token = g('nl_pay_token').trim();
  const explicitCb = g('nl_pay_callback_url').trim();
  let autoCb = '';
  if (requestUrl) {
    try {
      const u = new URL(NL_PAY_CALLBACK_PATH, requestUrl);
      u.protocol = 'https:';   // NodeLoc 只接受 HTTPS 回调
      autoCb = u.toString();
    } catch { /* 忽略非法 URL，用显式配置 */ }
  }
  const pkg = g('nl_pay_packages')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 100000);
  return {
    enabled: g('nl_pay_enabled') === '1',
    outEnabled: g('nl_pay_out_enabled') === '1',
    appId,
    token,
    pointsPer100: int(g('nl_pay_points_per_100'), NL_PAY_DEFAULTS.pointsPer100, 1, 100000),
    outPointsPerEnergy: int(g('nl_pay_out_points_per_energy'), NL_PAY_DEFAULTS.outPointsPerEnergy, 1, 100000),
    outMin: int(g('nl_pay_out_min_energy'), NL_PAY_DEFAULTS.outMin, 1, 100000),
    outMax: int(g('nl_pay_out_max_energy'), NL_PAY_DEFAULTS.outMax, 1, 100000),
    packages: pkg.length ? Array.from(new Set(pkg)).sort((a, b) => a - b) : NL_PAY_DEFAULTS.packages.slice(),
    callbackUrl: explicitCb || autoCb,
    callbackAuto: !explicitCb,
  };
}

/** 真正可用：开关打开 + pay_ 应用编号 + tk_ 令牌齐备。 */
export function payReady(cfg: NlPayConfig): boolean {
  return cfg.enabled && !!cfg.appId && !!cfg.token;
}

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
