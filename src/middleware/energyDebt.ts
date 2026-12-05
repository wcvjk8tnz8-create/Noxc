/**
 * 服务端硬闸门：欠能量账号的所有功能接口一律 403。
 *
 * 前端遮挡层只是体验，绕过前端直接打 API 也会被这里拦住。
 * 只放行「付回能量所必需」的接口，以及公开探针 / 登录态接口，
 * 否则用户既看不到欠款、也付不回去，会变成死锁。
 *
 * 必须挂在唯一 bootstrap 之后：那时 c.get('user') 已经就绪，
 * 且静态资源 / 公开接口已被 bootstrap 判定过，这里再跳过一次零成本。
 */
import { getEnergyDebt, ENERGY_DEBT_CODE } from '../lib/energyDebt.js';
import { isStaticAsset } from './bootstrap.js';

/** 放行：登录/登出/注册、能量兑换整套（含回调、通知、查单、付回）、公开探针。 */
const ALLOW_EXACT = new Set([
  '/api/health', '/api/config', '/api/stats',
  '/api/auth', '/api/energy',
]);
const ALLOW_PREFIX = [
  /^\/api\/auth\//,
  /^\/api\/energy\//,
  /^\/api\/app\/v1\/auth\//,
  /^\/api\/avatar\//,
  /^\/oauth\//,
];

export function isEnergyDebtAllowed(path: string): boolean {
  return ALLOW_EXACT.has(path) || ALLOW_PREFIX.some((r) => r.test(path));
}

export async function energyDebtGuard(c: any, next: () => Promise<void>): Promise<any> {
  let path = '/';
  try { path = new URL(c.req.url).pathname; } catch { return next(); }

  // HTML 页面 / 静态资源不拦（前端遮挡层负责），只管 API
  if (!path.startsWith('/api/') || isStaticAsset(path)) return next();
  if (isEnergyDebtAllowed(path)) return next();

  const u: any = c.get('user');
  if (!u || !u.id || String(u.role) === 'admin') return next();

  const debt = await getEnergyDebt(c.env, Number(u.id), String(u.role || ''));
  if (!debt.blocked) return next();

  return c.json({
    success: false,
    code: ENERGY_DEBT_CODE,
    message: `你还有 ${debt.totalEnergy} 能量尚未付回，付回前暂时无法使用任何功能。`,
    debt,
  }, 403);
}
