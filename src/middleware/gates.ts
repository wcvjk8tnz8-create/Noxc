/**
 * 共享硬闸门：欠能量 + 广告到期续期。
 *
 * 网页 cookie 通道与 Bearer 通道（/api/open/v1）必须同口径：
 * 以前两道闸门只看 cookie 登录态，欠能量 / 广告到期用户拿 API key
 * 就能绕过全部功能限制。抽到这里后：
 *   · middleware/energyDebt.ts（网页）→ checkEnergyGate
 *   · index.ts 广告闸门（网页）→ checkAdGate
 *   · open API 鉴权注入 user 后 → checkGates（两道都复检）
 *   · partner 服务账号显式豁免（B2B 代注册通道，不套个人闸门）
 * 错误码 / 文案与网页一致，前端遮罩逻辑不用改。
 */
import { fail } from '../lib/util.js';
import { getEnergyDebt, ENERGY_DEBT_CODE } from '../lib/energyDebt.js';
import { hasPendingRenewal, AD_RENEWAL_CODE } from '../lib/ads.js';
import { isStaticAsset } from './bootstrap.js';

/** 欠能量放行：登录/登出/注册、能量兑换整套（含回调、通知、查单、付回）、公开探针。 */
const ENERGY_ALLOW_EXACT = new Set([
  '/api/health', '/api/config', '/api/stats',
  '/api/auth', '/api/energy',
  /* Z.109：公开 WHOIS 是只读公开接口，登录态欠能量也不该被功能闸门拦住 */
  '/api/whois', '/api/public/whois',
]);
const ENERGY_ALLOW_PREFIX = [
  /^\/api\/auth\//,
  /^\/api\/energy\//,
  /^\/api\/app\/v1\/auth\//,
  /^\/api\/avatar\//,
  /^\/oauth\//,
];

export function isEnergyDebtAllowed(path: string): boolean {
  return ENERGY_ALLOW_EXACT.has(path) || ENERGY_ALLOW_PREFIX.some((r) => r.test(path));
}

/** 广告续期闸门放行：弹窗自身、充值（余额不足时要能充 NL）、欠能量闸门与配置探针。 */
const AD_GATE_PUBLIC = [
  '/api/ads', '/api/ads/', '/api/energy/', '/api/admin/ads',
  '/api/config', '/api/stats',
  '/api/health', '/api/avatar/', '/api/auth/', '/api/oauth/', '/.well-known/',
  /* Z.109：公开 WHOIS 只读，不能被广告到期闸门当成功能接口挡住 */
  '/api/whois', '/api/public/whois',
];

export function isAdGateAllowed(path: string): boolean {
  return AD_GATE_PUBLIC.some((x) => path === x || path.startsWith(x));
}

/** 欠能量闸门：命中返回 403 Response，放行返回 null。管理员豁免。 */
export async function checkEnergyGate(c: any, u: any, path: string): Promise<any> {
  if (!path.startsWith('/api/') || isStaticAsset(path)) return null;
  if (isEnergyDebtAllowed(path)) return null;
  if (!u || !u.id || String(u.role) === 'admin') return null;
  const debt = await getEnergyDebt(c.env, Number(u.id), String(u.role || ''));
  if (!debt.blocked) return null;
  return c.json({
    success: false,
    code: ENERGY_DEBT_CODE,
    message: `你还有 ${debt.totalEnergy} 能量尚未付回，付回前暂时无法使用任何功能。`,
    debt,
  }, 403);
}

/** 广告到期续期闸门：命中返回 403 Response，放行返回 null。 */
export async function checkAdGate(c: any, u: any, path: string): Promise<any> {
  if (isAdGateAllowed(path)) return null;
  if (!u || !u.id) return null;
  let blocked = false;
  try { blocked = await hasPendingRenewal(c.env, Number(u.id)); } catch { return null; }
  if (!blocked) return null;
  return fail(c, '广告已到期，请先完成续期选择', 403, { code: AD_RENEWAL_CODE });
}

/**
 * 两道闸门复检（Bearer 通道注入 user 后调用）。
 * opts.exempt = partner 服务账号等显式豁免通道。
 */
export async function checkGates(
  c: any, u: any, path: string, opts: { exempt?: boolean } = {},
): Promise<any> {
  if (opts.exempt) return null;
  return (await checkEnergyGate(c, u, path)) || (await checkAdGate(c, u, path));
}
