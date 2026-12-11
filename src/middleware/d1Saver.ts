/**
 * D1 省流层 · 跨 isolate 缓存公开 GET 整响应（2026-12-06 额度 95% 紧急）
 *
 * 为什么这一层是关键：
 *   settingsCache / sessionCache / configCache 都是 **isolate 内**缓存。
 *   Cloudflare 每次请求可能落到不同 isolate，多地区冷启动时每个新 isolate
 *   的首个请求仍要跑 1 次 `SELECT key,value FROM settings`（几十行）+
 *   可能的 sessions JOIN。请求量一大，这些「冷启动首请求」就是配额放大器。
 *
 *   这里用 **Cache API**（`caches.default`）把公开 GET 的整份响应存到
 *   Cloudflare 边缘缓存，跨 isolate 共享：命中后请求根本不进 Worker 业务逻辑，
 *   bootstrap / buildConfigData / publicStats 一次都不跑 → **0 rows read**。
 *
 * 边界（很紧，宁可少缓存也不串味）：
 *   · 只缓存纯公开、不含任何用户态的接口（白名单）
 *   · 带 Cookie 的请求一律不缓存、不读缓存
 *   · `?_=<ts>` 强制刷新（后台保存后前端带的 cache-buster）一律绕过，
 *     保证「保存即生效」不被边缘缓存拖住
 *   · 写操作 / 非 200 / 带 Set-Cookie 的响应不入库
 *   · Cache API 不可用（本地回归、非 CF 运行时）静默降级，零影响
 *   · 后台写操作已有全局中间件 invalidatePublicConfig / invalidateSettings；
 *     边缘副本靠 60 秒 TTL 自然过期，不额外引入失效接口调用
 *
 * 60 秒是权衡：公开配置 / 统计本来就是「最多滞后一个快照周期」的口径，
 * 60 秒不会让站点显示错得离谱的数据，却能把高频公开接口压成每分钟 1 次 D1。
 */

/** 纯公开、无用户态、可安全跨用户共享的 GET 接口 */
const PUBLIC_CACHE_EXACT = new Set([
  '/api/health',
  '/api/config',
  '/api/stats',
  '/api/terms',
  '/api/rules',
  '/api/showcase',
  '/api/delegation/providers',
]);

export const SAVER_TTL_SECONDS = 60;
export const SAVER_HEADER = 'X-Noxc-D1-Saver';

export function isCacheablePublicGet(
  path: string, method: string, hasCookie: boolean, forceFresh: boolean,
): boolean {
  return method === 'GET' && !hasCookie && !forceFresh && PUBLIC_CACHE_EXACT.has(path);
}

/** 供回归断言：白名单里绝不能出现带用户态的路径 */
export function publicCacheWhitelist(): string[] {
  return [...PUBLIC_CACHE_EXACT];
}

export async function d1Saver(c: any, next: () => Promise<void>): Promise<any> {
  let path = '/';
  let forceFresh = false;
  try {
    const u = new URL(c.req.url);
    path = u.pathname;
    forceFresh = u.searchParams.has('_');
  } catch { /* 畸形 URL：不缓存 */ }
  const hasCookie = !!c.req.header('cookie');
  if (!isCacheablePublicGet(path, c.req.method, hasCookie, forceFresh)) return next();

  const cache = (globalThis as any).caches?.default;
  if (!cache) return next();   // 本地回归 / 非 CF 运行时：静默降级

  /* key 用无 Cookie 的 Request：我们只对无 Cookie 请求生效，raw 本身就是干净的。
     包含查询串，避免 /api/terms?lang=en 与默认版互相覆盖。 */
  const key = new Request(c.req.url, { method: 'GET' });
  try {
    const hit: Response | undefined = await cache.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set(SAVER_HEADER, 'HIT');
      return res;
    }
  } catch { return next(); }

  await next();

  try {
    const res: Response = c.res;
    if (!res || res.status !== 200 || res.headers.has('set-cookie')) return;
    /* /api/config 在限时价切换点前后会主动返回 no-store：此时既不写边缘
       缓存、也不把响应头改回 public，否则 60 秒边缘缓存会让页面显示旧价。 */
    if ((res.headers.get('Cache-Control') || '').includes('no-store')) return;
    /* Cache API 对 `private` 响应不放行缓存；这些接口本就是公开数据（/api/config
       已有 publicCors），统一改成 public：原响应给浏览器、副本给边缘缓存，
       两边共用同一份口径，不会出现「边缘存了浏览器却没存」。 */
    try { res.headers.set('Cache-Control', `public, max-age=${SAVER_TTL_SECONDS}`); } catch { /* 不可写 */ }
    const copy = res.clone();
    copy.headers.set('Cache-Control', `public, max-age=${SAVER_TTL_SECONDS}`);
    const put = cache.put(key, copy);
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
    else await put;   // 没有 waitUntil 的环境（回归）同步等，保证可断言
  } catch { /* 缓存写入失败不能影响响应本身 */ }
}
