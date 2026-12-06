import { randomToken } from '../lib/crypto.js';
import { now, clientIp, fail } from '../lib/util.js';

export const COOKIE = 'sh_session';
export const UNLIMITED = -1; // quota 为 -1 表示不限量
const TTL_MS = 30 * 24 * 3600 * 1000; // 默认 30 天
const TTL_REMEMBER_MS = 90 * 24 * 3600 * 1000; // 记住我：90 天
const TTL_SHORT_MS = 24 * 3600 * 1000; // 未勾选：1 天

/** 登录态 isolate 缓存：一个页面首屏常并发打 4~6 个 /api/* GET，
 *  旧版每个请求都跑一次 `sessions JOIN users`，是 D1 rows read 的线性放大器。
 *  这里按 (D1 binding, token) 缓存 15 秒：
 *    · 同一页面内的所有接口共用 1 次 JOIN
 *    · 15 秒上限，封禁 / 改角色 / 配额变更最多滞后 15 秒
 *    · 任何成功的写操作（含后台封禁）由 index.ts 统一 clearSessionCache()
 *    · 登出由 destroySession 精确失效该 token
 *    · 带 ?_= 的强制刷新请求也清一次，保证「保存即生效」跨 isolate 不卡
 *  WeakMap 按 env.DB 隔离，回归里多个内存库不会互相串用户。 */
/* 紧急省流（2026-12-06 D1 95%）：15 秒 → 5 分钟。
   每个新 isolate 首个带 Cookie 请求都要跑一次 sessions JOIN users，
   多地区冷启动就是线性放大器。写操作统一 clearSessionCache()、
   登出 invalidateSession(token)、后台带 ?_= 强制刷新都仍即时失效；
   跨 isolate 的封禁 / 改角色最多滞后 5 分钟（额度 95% 时接受此权衡）。
   可用环境变量 NOXC_SESSION_TTL_MS 调回小值。 */
export const SESSION_CACHE_TTL = 300_000;
export function sessionCacheTtl(env?: any): number {
  const n = Number(env?.NOXC_SESSION_TTL_MS);
  return Number.isFinite(n) && n >= 1000 && n <= 3_600_000 ? n : SESSION_CACHE_TTL;
}
const SESSION_CACHE_MAX = 4000;
type SessionHit = { at: number; user: any };
let sessionCaches = new WeakMap<object, Map<string, SessionHit>>();
const fallbackSessions = new Map<string, SessionHit>();

function sessionMapFor(env: any): Map<string, SessionHit> {
  const db = env?.DB;
  if (!db || typeof db !== 'object') return fallbackSessions;
  let m = sessionCaches.get(db as object);
  if (!m) { m = new Map(); sessionCaches.set(db as object, m); }
  return m;
}

/** 失效会话（登出）。WeakMap 没有遍历 API，整体换掉即可：
 *  写操作本来就清全场，这里多清一次代价可忽略。 */
export function invalidateSession(token?: string): void {
  if (!token) { clearSessionCache(); return; }
  fallbackSessions.delete(token);
  sessionCaches = new WeakMap<object, Map<string, SessionHit>>();
}

/** 全量清空：写操作中间件 / ?_= 强制刷新调用 */
export function clearSessionCache(): void {
  fallbackSessions.clear();
  sessionCaches = new WeakMap<object, Map<string, SessionHit>>();
}

export async function createSession(c, userId, remember = true) {
  const token = randomToken(32);
  const ttl = remember ? TTL_REMEMBER_MS : TTL_SHORT_MS;
  const expires = now() + ttl;
  await c.env.DB.prepare(
    'INSERT INTO sessions (token, user_id, expires_at, created_at, ip, ua) VALUES (?,?,?,?,?,?)'
  )
    .bind(token, userId, expires, now(), clientIp(c), (c.req.header('user-agent') || '').slice(0, 200))
    .run();
  return { token, expires, maxAge: Math.floor(ttl / 1000) };
}

export function setSessionCookie(c, token, maxAge = TTL_MS / 1000) {
  const secure = new URL(c.req.url).protocol === 'https:' ? 'Secure; ' : '';
  c.header(
    'Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; ${secure}SameSite=Lax; Path=/; Max-Age=${Math.floor(maxAge)}`,
    { append: true }
  );
}

export function clearSessionCookie(c) {
  const secure = new URL(c.req.url).protocol === 'https:' ? 'Secure; ' : '';
  c.header('Set-Cookie', `${COOKIE}=; HttpOnly; ${secure}SameSite=Lax; Path=/; Max-Age=0`, { append: true });
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

// 解析登录态，把 user 挂到上下文（不强制）
// 抽成纯函数：bootstrap 中间件只对需要登录态的路径调用它，
// 静态资源 / SPA HTML / 文档页一律跳过，省掉一次 JOIN 查询。
export async function loadUser(c): Promise<void> {
  c.set('user', null);
  const token = parseCookies(c.req.header('cookie'))[COOKIE];
  if (!token) return;

  const cache = sessionMapFor(c.env);
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < sessionCacheTtl(c.env)) {
    const u = hit.user;
    if (u && Number(u.expiresAt) >= now()) { c.set('user', u); return; }
    cache.delete(token);   // 会话已过期，重新查库
  }

  /* u.* 一次带齐 /api/auth/me 需要的 created_at 等字段：
     raw 挂在 context 上，/me 不用再单独 SELECT * FROM users（又省 1 次 D1）。 */
  const row = await c.env.DB.prepare(
    `SELECT s.user_id, s.expires_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`
  )
    .bind(token)
    .first();
  if (!row || row.expires_at < now()) return;
  // quota < 0 表示不限量；管理员始终不限量
  const quota = row.role === 'admin' ? UNLIMITED : row.quota;
  const user = {
    id: row.user_id,
    email: row.email,
    role: row.role,
    status: row.status,
    quota,
    quotaUnlimited: quota < 0 || row.role === 'admin',
    ban_reason: row.ban_reason,
    token,
    expiresAt: row.expires_at,
    raw: { ...row, id: row.user_id },
  };
  c.set('user', user);
  cache.set(token, { at: Date.now(), user });
  if (cache.size > SESSION_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

/** 兼容既有挂载点：Hono 中间件形式 */
export async function attachUser(c, next) {
  await loadUser(c);
  return next();
}

export async function requireAuth(c, next) {
  const u = c.get('user');
  if (!u) return fail(c, '请先登录', 401, { needLogin: true });
  if (u.status === 'banned') return fail(c, `账号已被封禁：${u.ban_reason || '违规使用'}`, 403, { banned: true });
  return next();
}

export async function requireAdmin(c, next) {
  const u = c.get('user');
  if (!u) return fail(c, '请先登录', 401, { needLogin: true });
  if (u.role !== 'admin') return fail(c, '需要管理员权限', 403);
  return next();
}

export async function destroySession(c, token) {
  await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  invalidateSession(token);
}
