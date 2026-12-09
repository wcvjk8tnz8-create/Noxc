/**
 * 第三方站点接入 · API Key 数据层（单一真源）
 *
 * 站长第二轮口径：「所有人都可以用 api key，不是我给，是自动生成的；
 * 然后可以复制（我的意思是在新建密钥后仍然可以复制）」。
 *
 * 所以这一版：
 *   1) **不再需要管理员逐用户授权**：任何登录用户打开 /api-console，
 *      若一把 key 都没有就自动为他生成「默认密钥」，无需站长点任何按钮；
 *   2) **明文持久化**：除 SHA-256 哈希（用于 Bearer 校验）外，库里另存
 *      key_plain，列表接口把明文回给**本人**（该接口有登录态）。
 *      关掉页面、刷新、隔天回来都能再复制，不再「只显示一次」；
 *   3) 第三方站点服务器拿 `Authorization: Bearer nk_...` 调 /api/open/v1/*，
 *      就能以该用户的身份查询 / 注册本站域名 —— 域名归属、配额、积分、
 *      保留名 / NL 定价、暂停开关、AI 审核全部走与网页注册同一套判定。
 *
 * 权衡（站长明确要求可重复复制，照做）：明文进 D1 意味着数据库泄露即
 * key 泄露。因此列表接口只在登录态下返回本人 key，开放 API 的 /me 仍只回
 * 前缀；撤销 / 停用 / 封禁依然立即让 Bearer 失效，用户可自行撤销重发。
 *
 * 表用运行时 CREATE TABLE IF NOT EXISTS + 老库 ALTER 补列，不改 schema.sql、
 * 不触发 CI 的远程 D1 初始化。
 */
import { randomToken, sha256 } from './crypto.js';
import { now } from './util.js';

const ensured = new WeakSet<object>();

export const API_KEY_PREFIX = 'nk_';
export const API_KEY_SCOPES = ['domains:read', 'domains:create'] as const;
export const DEFAULT_KEY_NAME = '默认密钥';

export async function ensureApiTables(env: any): Promise<void> {
  const db = env?.DB;
  if (!db) return;
  if (db && typeof db === 'object' && ensured.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS api_keys (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL,
    name            TEXT NOT NULL,
    key_hash        TEXT NOT NULL UNIQUE,
    key_plain       TEXT NOT NULL DEFAULT '',
    key_prefix      TEXT NOT NULL,
    scopes          TEXT NOT NULL DEFAULT 'domains:read,domains:create',
    allowed_origins TEXT NOT NULL DEFAULT '',
    enabled         INTEGER NOT NULL DEFAULT 1,
    last_used_at    INTEGER,
    last_used_ip    TEXT,
    use_count       INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    revoked_at      INTEGER
  )`).run();
  /* 老库在建表时还没有 key_plain 列：CREATE TABLE IF NOT EXISTS 不会补列，
     显式 ALTER 一次；已存在时抛错直接忽略。新库由上面的定义带列。 */
  try {
    await db.prepare('ALTER TABLE api_keys ADD COLUMN key_plain TEXT NOT NULL DEFAULT \'\'').run();
  } catch { /* 列已存在 */ }
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash)').run();
  if (db && typeof db === 'object') ensured.add(db as object);
}

/** 允许来源归一：小写、去协议 / 路径 / 尾斜杠，逗号分隔。空 = 不限制。 */
export function parseAllowedOrigins(raw: unknown): string[] {
  const out: string[] = [];
  for (const seg of String(raw ?? '').split(/[\s,，;；]+/)) {
    let s = seg.trim().toLowerCase();
    if (!s) continue;
    s = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.+$/, '');
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 20);
}

export function originHost(raw: unknown): string {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.+$/, '');
  return s;
}

/** 配了白名单才校验；服务端到服务端调用通常不带 Origin，照样放行
 *  （白名单是浏览器来源约束，不是第二重密码）。带了 Origin 就必须命中。 */
export function originAllowed(allowed: string[], originHeader: unknown): boolean {
  if (!allowed.length) return true;
  const host = originHost(originHeader);
  if (!host) return true;
  return allowed.includes(host);
}

/**
 * 列表视图（只给登录态的本人）：含明文，随时可复制。
 * 撤销 / 停用状态照常回显；开放 API 鉴权另走 key_hash，不看这里的明文。
 */
export function publicKeyRow(r: any) {
  return {
    id: Number(r.id),
    name: String(r.name || ''),
    key: String(r.key_plain || ''),
    prefix: String(r.key_prefix || ''),
    scopes: String(r.scopes || ''),
    allowedOrigins: parseAllowedOrigins(r.allowed_origins),
    enabled: Number(r.enabled) === 1 && !r.revoked_at,
    revoked: !!r.revoked_at,
    lastUsedAt: r.last_used_at ? Number(r.last_used_at) : null,
    useCount: Number(r.use_count || 0),
    createdAt: Number(r.created_at || 0),
  };
}

export async function listApiKeys(env: any, userId: number) {
  await ensureApiTables(env);
  const { results } = await env.DB.prepare(
    'SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50'
  ).bind(userId).all();
  return (results || []).map(publicKeyRow);
}

/** 创建：明文与哈希都落库，之后列表接口可随时再取回明文复制。 */
export async function createApiKey(env: any, userId: number, name: string, originsRaw: unknown) {
  await ensureApiTables(env);
  const plain = API_KEY_PREFIX + randomToken(32);   // nk_ + 64 hex
  const hash = await sha256(plain);
  const prefix = plain.slice(0, 12) + '…';
  const origins = parseAllowedOrigins(originsRaw);
  const label = String(name || '').trim().slice(0, 60) || '未命名站点';
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO api_keys
     (user_id, name, key_hash, key_plain, key_prefix, scopes, allowed_origins, enabled, use_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
  ).bind(userId, label, hash, plain, prefix, API_KEY_SCOPES.join(','), origins.join(','), ts).run();
  const row: any = await env.DB.prepare('SELECT * FROM api_keys WHERE key_hash = ?').bind(hash).first();
  return { key: plain, record: publicKeyRow(row) };
}

/**
 * 自动生成：任何登录用户，只要一把 key 都还没有，就立刻发一把默认密钥。
 * 撤销 / 停用全部 key 后不会强行再塞一把（用户仍能点「新建」），
 * 避免把用户刚刚清空的操作又覆盖掉。
 */
export async function ensureDefaultApiKey(env: any, userId: number) {
  await ensureApiTables(env);
  const row: any = await env.DB.prepare(
    'SELECT id FROM api_keys WHERE user_id = ? LIMIT 1'
  ).bind(userId).first().catch(() => null);
  if (row) return { created: false, keys: await listApiKeys(env, userId) };
  const made = await createApiKey(env, userId, DEFAULT_KEY_NAME, '');
  return { created: true, key: made.key, keys: await listApiKeys(env, userId) };
}

export async function revokeApiKey(env: any, userId: number, id: number): Promise<boolean> {
  await ensureApiTables(env);
  const r: any = await env.DB.prepare(
    "UPDATE api_keys SET enabled = 0, revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL"
  ).bind(now(), id, userId).run().catch(() => null);
  return Number(r?.meta?.changes ?? 0) > 0;
}

export async function toggleApiKey(env: any, userId: number, id: number, enabled: boolean): Promise<boolean> {
  await ensureApiTables(env);
  const r: any = await env.DB.prepare(
    `UPDATE api_keys SET enabled = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
  ).bind(enabled ? 1 : 0, id, userId).run().catch(() => null);
  return Number(r?.meta?.changes ?? 0) > 0;
}

export type ApiKeyAuth = {
  user: any;
  keyRow: any;
  prefix: string;
  allowedOrigins: string[];
};

/**
 * 校验 Bearer key。返回构造成与 session 完全一致的 user（含 quota /
 * quotaUnlimited / raw），这样开放 API 能直接复用 createDomainCore。
 * 任何一环不过都返回 null，由路由统一回 401/403，不泄露账号是否存在。
 * 注意：这里只认 key_hash，不读 key_plain，明文列只服务于控制台复制。
 */
export async function verifyApiKey(c: any, raw: unknown): Promise<ApiKeyAuth | null> {
  const plain = String(raw || '').trim();
  if (!plain.startsWith(API_KEY_PREFIX) || plain.length < 40) return null;
  const hash = await sha256(plain);
  await ensureApiTables(c.env);
  const row: any = await c.env.DB.prepare(
    `SELECT k.*, u.email, u.role, u.status AS user_status, u.quota AS user_quota,
            u.ban_reason, u.created_at AS user_created_at
     FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = ?`
  ).bind(hash).first().catch(() => null);
  if (!row) return null;
  if (Number(row.enabled) !== 1 || row.revoked_at) return null;
  if (String(row.user_status) === 'banned') return null;

  const allowed = parseAllowedOrigins(row.allowed_origins);
  if (!originAllowed(allowed, c.req.header('origin'))) return null;

  /* 使用计数：每 60 秒最多落一次库，省掉高频调用里的固定写入。 */
  const ts = now();
  if (!row.last_used_at || ts - Number(row.last_used_at) > 60_000) {
    await c.env.DB.prepare(
      'UPDATE api_keys SET last_used_at = ?, last_used_ip = ?, use_count = use_count + 1 WHERE id = ?'
    ).bind(ts, String(c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || '').slice(0, 64), row.id)
      .run().catch(() => {});
  }

  const quota = row.role === 'admin' ? -1 : Number(row.user_quota);
  const user = {
    id: Number(row.user_id),
    email: String(row.email || ''),
    role: String(row.role || 'user'),
    status: String(row.user_status || 'active'),
    quota,
    quotaUnlimited: quota < 0 || row.role === 'admin',
    ban_reason: row.ban_reason,
    token: '',                       // API 调用没有 session，明确留空
    expiresAt: ts + 60_000,
    raw: { id: Number(row.user_id), email: row.email, role: row.role,
           status: row.user_status, quota: row.user_quota },
  };
  return { user, keyRow: row, prefix: String(row.key_prefix || ''), allowedOrigins: allowed };
}

/** 从 Authorization / X-Noxc-Api-Key 里取 key。 */
export function extractApiKey(c: any): string {
  const auth = String(c.req.header('authorization') || '');
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return String(c.req.header('x-noxc-api-key') || '').trim();
}

/** CORS：白名单命中才回显具体 Origin；未配白名单时回显请求 Origin 或 *。
 *  带 Bearer 的请求浏览器不会自动带凭据，这里不设 Allow-Credentials。 */
export function apiCorsHeaders(c: any, allowed: string[]): Record<string, string> {
  const origin = String(c.req.header('origin') || '');
  const host = originHost(origin);
  const allow = !allowed.length ? (origin || '*') : (host && allowed.includes(host) ? origin : 'null');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'Authorization, X-Noxc-Api-Key, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  };
}
