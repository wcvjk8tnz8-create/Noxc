/**
 * 服务端硬闸门：欠能量账号的所有功能接口一律 403。
 *
 * 前端遮挡层只是体验，绕过前端直接打 API 也会被这里拦住。
 * 只放行「付回能量所必需」的接口，以及公开探针 / 登录态接口，
 * 否则用户既看不到欠款、也付不回去，会变成死锁。
 *
 * 必须挂在唯一 bootstrap 之后：那时 c.get('user') 已经就绪，
 * 且静态资源 / 公开接口已被 bootstrap 判定过，这里再跳过一次零成本。
 *
 * 判定本体在 middleware/gates.ts（与 Bearer 通道共用同一份口径，
 * 避免 cookie 拦、API key 放行的绕过面）。
 */
import { checkEnergyGate } from './gates.js';

export { isEnergyDebtAllowed } from './gates.js';

export async function energyDebtGuard(c: any, next: () => Promise<void>): Promise<any> {
  let path = '/';
  try { path = new URL(c.req.url).pathname; } catch { return next(); }
  // HTML 页面 / 静态资源不拦（前端遮挡层负责），只管 API —— checkEnergyGate 内判定
  const blocked = await checkEnergyGate(c, c.get('user'), path);
  if (blocked) return blocked;
  return next();
}
