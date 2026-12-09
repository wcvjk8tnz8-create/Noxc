/**
 * 无限配额申请 · 数据层（单一真源）
 *
 * 背景：透过 API key 在第三方站点注册的子域名写进本站 subdomains 表，
 * user_id 就是 **key 绑定的那个账号**，因此照样占他的配额、扣他的积分。
 * 站长口径：「所以我觉得可以让用户申请无限配额，我在后台看」。
 *
 * 流程：
 *   1) 登录用户在前台提交一次申请（附理由），同一时间只能有一条 pending；
 *   2) 管理员在后台「配额申请」标签页看到列表（申请人 / 当前配额 / 已用
 *      域名 / 理由 / 时间），一键「批准」或「驳回」；
 *   3) 批准 = 把该用户的 users.quota 置为 -1（与后台「配额/角色」里
 *      手动填 -1 完全同一个语义），此后网页注册与开放 API 都不再受
 *      数量上限约束；驳回只记状态与理由，不动配额，用户可改理由重申。
 *
 * 表用运行时 CREATE TABLE IF NOT EXISTS，不改 schema.sql、不触发 CI 的
 * 远程 D1 初始化；老库首次用到时自动补齐。
 */
import { now } from './util.js';

const ensured = new WeakSet<object>();
export const UNLIMITED_QUOTA = -1;

export async function ensureQuotaRequestTable(env: any): Promise<void> {
  const db = env?.DB;
  if (!db) return;
  if (db && typeof db === 'object' && ensured.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS quota_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL,
    reason       TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
    review_note  TEXT NOT NULL DEFAULT '',
    reviewed_by  INTEGER,
    reviewed_at  INTEGER,
    created_at   INTEGER NOT NULL
  )`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_quota_req_user ON quota_requests(user_id, status)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_quota_req_status ON quota_requests(status, created_at)').run();
  if (db && typeof db === 'object') ensured.add(db as object);
}

export function publicRequest(r: any) {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    reason: String(r.reason || ''),
    status: String(r.status || 'pending'),
    reviewNote: String(r.review_note || ''),
    reviewedBy: r.reviewed_by ? Number(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? Number(r.reviewed_at) : null,
    createdAt: Number(r.created_at || 0),
    /* 管理端列表 JOIN 出来的字段（用户端没有就留空） */
    email: r.email ? String(r.email) : '',
    quota: r.quota === undefined ? null : Number(r.quota),
    used: r.used === undefined ? null : Number(r.used),
  };
}

/** 当前账号的配额概况 + 最近一次申请（前台「申请无限配额」区块用）。 */
export async function quotaOverview(env: any, userId: number) {
  await ensureQuotaRequestTable(env);
  const u: any = await env.DB.prepare(
    'SELECT id, email, role, quota FROM users WHERE id = ?'
  ).bind(userId).first().catch(() => null);
  if (!u) return null;
  const unlimited = u.role === 'admin' || Number(u.quota) < 0;
  const usedRow: any = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status <> 'rejected'"
  ).bind(userId).first().catch(() => ({ n: 0 }));
  const last: any = await env.DB.prepare(
    'SELECT * FROM quota_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1'
  ).bind(userId).first().catch(() => null);
  const pending: any = await env.DB.prepare(
    "SELECT id FROM quota_requests WHERE user_id = ? AND status = 'pending' LIMIT 1"
  ).bind(userId).first().catch(() => null);
  return {
    email: String(u.email || ''),
    quota: Number(u.quota),
    quotaUnlimited: unlimited,
    used: Number(usedRow?.n || 0),
    request: last ? publicRequest(last) : null,
    hasPending: !!pending,
    canApply: !unlimited && !pending,
  };
}

/**
 * 条件插入：单条 SQL 里判重，并发下也不会给同一用户塞出两条 pending。
 * 返回 null 表示已有待审申请 / 账号已无限（调用方决定回什么文案）。
 */
export async function submitQuotaRequest(env: any, userId: number, reason: string) {
  await ensureQuotaRequestTable(env);
  const u: any = await env.DB.prepare('SELECT role, quota FROM users WHERE id = ?')
    .bind(userId).first().catch(() => null);
  if (!u) return { error: '账号不存在' };
  if (u.role === 'admin' || Number(u.quota) < 0) return { error: '当前账号配额已不限量，无需申请' };

  const clean = String(reason || '').trim().slice(0, 300);
  if (clean.length < 4) return { error: '请简单说明用途（至少 4 个字）' };

  const ts = now();
  const res: any = await env.DB.prepare(
    `INSERT INTO quota_requests (user_id, reason, status, created_at)
     SELECT ?, ?, 'pending', ?
     WHERE NOT EXISTS (
       SELECT 1 FROM quota_requests WHERE user_id = ? AND status = 'pending'
     )`
  ).bind(userId, clean, ts, userId).run();
  if (Number(res?.meta?.changes ?? 0) < 1) {
    return { error: '你已有一条待审核的申请，请等待站长处理' };
  }
  const row: any = await env.DB.prepare(
    'SELECT * FROM quota_requests WHERE id = ?'
  ).bind(res.meta.last_row_id).first();
  return { record: publicRequest(row) };
}

/** 后台列表：JOIN 出邮箱、当前配额、已用域名数，站长一眼能判断该不该给。 */
export async function listQuotaRequests(env: any, limit = 200) {
  await ensureQuotaRequestTable(env);
  const { results } = await env.DB.prepare(
    `SELECT q.*, u.email, u.quota, u.role,
            (SELECT COUNT(*) FROM subdomains s WHERE s.user_id = q.user_id AND s.status <> 'rejected') AS used
     FROM quota_requests q JOIN users u ON u.id = q.user_id
     ORDER BY (q.status = 'pending') DESC, q.created_at DESC, q.id DESC
     LIMIT ?`
  ).bind(limit).all();
  return (results || []).map((r: any) => ({
    ...publicRequest(r),
    quotaUnlimited: r.role === 'admin' || Number(r.quota) < 0,
  }));
}

/** 批准 / 驳回。两条 UPDATE 串行：先落申请状态，再改配额；
 *  配额改动失败会把状态退回 pending，避免「显示已批准但配额没变」。 */
export async function reviewQuotaRequest(
  env: any, id: number, approve: boolean, by: number, note: string,
) {
  await ensureQuotaRequestTable(env);
  const row: any = await env.DB.prepare('SELECT * FROM quota_requests WHERE id = ?')
    .bind(id).first().catch(() => null);
  if (!row) return { error: '申请不存在' };
  if (String(row.status) !== 'pending') return { error: '该申请已处理，请勿重复操作' };

  const ts = now();
  const clean = String(note || '').trim().slice(0, 200);
  const upd: any = await env.DB.prepare(
    `UPDATE quota_requests SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?
     WHERE id = ? AND status = 'pending'`
  ).bind(approve ? 'approved' : 'rejected', clean, by, ts, id).run();
  if (Number(upd?.meta?.changes ?? 0) < 1) return { error: '该申请已被处理，请刷新列表' };

  if (approve) {
    const q: any = await env.DB.prepare('UPDATE users SET quota = ? WHERE id = ?')
      .bind(UNLIMITED_QUOTA, Number(row.user_id)).run().catch(() => null);
    if (!q || Number(q.meta?.changes ?? 0) < 1) {
      await env.DB.prepare(
        "UPDATE quota_requests SET status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?"
      ).bind(id).run().catch(() => {});
      return { error: '配额写入失败，申请已退回待审，请重试' };
    }
  }
  const after: any = await env.DB.prepare('SELECT * FROM quota_requests WHERE id = ?')
    .bind(id).first();
  return { record: publicRequest(after), userId: Number(row.user_id), approved: approve };
}
