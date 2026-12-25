/**
 * CSRF 防护：cookie 会话的写请求必须同源。
 *
 * 规则（挂在 bootstrap 之后、energyDebtGuard 之前，那时 c.get('user')
 * 已是 cookie 登录态）：
 *   · 非 GET/HEAD/OPTIONS 且带 cookie 会话（c.get('user') 非空）才检查；
 *   · Origin 存在 → 必须与请求 URL 的 origin 完全相等，否则 403；
 *   · Origin 缺失但 Sec-Fetch-Site 为 same-site / cross-site → 403
 *     （浏览器跨站表单 / fetch 必然带这两个头之一）；
 *   · 两者皆缺 → 放行（原生 App / curl 等非浏览器客户端没有这两个头，
 *     它们也不存在被第三方页面借 cookie 发请求的 CSRF 面）。
 *
 * 豁免非 cookie 鉴权路径：Bearer 开放 API / 合作方接口、OAuth
 * token/revoke（客户端凭据鉴权）、NodeLoc 能量回调/通知（平台签名）、
 * App 一次性码 exchange。前端 fetch 已核实全为同源相对路径，
 * 无跨子域名合法调用，不会被误伤。
 */
import { fail } from '../lib/util.js';

const EXEMPT_EXACT = new Set([
  '/oauth/token',
  '/oauth/revoke',
  '/api/energy/callback',
  '/api/energy/notify',
  '/api/app/v1/auth/exchange',
]);
const EXEMPT_PREFIX = [
  /^\/api\/open\/v1(\/|$)/,
  /^\/api\/partner\/v1(\/|$)/,
];

export function isCsrfExempt(path: string): boolean {
  return EXEMPT_EXACT.has(path) || EXEMPT_PREFIX.some((r) => r.test(path));
}

/** 纯判定（回归可直接测）：返回 true = 拦截。 */
export function csrfBlocked(input: {
  method: string;
  path: string;
  hasSession: boolean;
  origin: string;
  secFetchSite: string;
  requestOrigin: string;
}): boolean {
  const method = String(input.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (!input.hasSession) return false;
  if (isCsrfExempt(input.path)) return false;
  const origin = String(input.origin || '').trim();
  if (origin) return origin !== input.requestOrigin;
  const sfs = String(input.secFetchSite || '').trim().toLowerCase();
  if (sfs === 'same-site' || sfs === 'cross-site') return true;
  return false;
}

export async function csrfGuard(c: any, next: () => Promise<void>): Promise<any> {
  let url: URL;
  try { url = new URL(c.req.url); } catch { return next(); }
  const blocked = csrfBlocked({
    method: c.req.method,
    path: url.pathname,
    hasSession: !!c.get('user'),
    origin: String(c.req.header('origin') || ''),
    secFetchSite: String(c.req.header('sec-fetch-site') || ''),
    requestOrigin: url.origin,
  });
  if (blocked) {
    return fail(c, '跨站请求已被拦截（CSRF）', 403, { code: 'CSRF_BLOCKED' });
  }
  return next();
}
