/**
 * Z.128 · 开放登录：所有人都能申请接入 Noxc OAuth，AI 自动审核
 *
 * 站长口径：「单独写一个类似 NodeLoc 开放登录的页面，noxc 的 oauth 可以给
 * 所有人申请，然后 ai 审核」。协议层（授权码 + PKCE S256 / token / userinfo）
 * 早在 Z.102 就完整，但应用登记一直只能在「站点设置」由管理员手动做。
 * 这一层把登记开放给**任何登录用户**：提交申请 → AI 审核 → 通过即自动
 * 创建 oauth_apps 行（owner_user_id = 申请人）并回一次 client_secret。
 *
 * 与域名免费注册（Z.106 / Z.127）同口径：
 *   · 审核走 aiReviewOAuthApp（同一套网关 / 模型 / 预算 / 解析）；
 *   · AI 真的给出结论才叫「AI 审核通过 / 驳回」，写进审计与返回；
 *   · AI 未生效（没 Key / binding / 网关抖动）时降级免审核放行并**明写**，
 *     不冒充已审，也不把申请人卡进人工队列；
 *   · 驳回只留申请档案（含原因），不生成 client_id，不占任何唯一约束，
 *     名字 / 回调地址立即可以被别人重新申请。
 *
 * 表用运行时 CREATE TABLE IF NOT EXISTS（与 oauthProvider.ts 同口径），
 * 不动 schema.sql、不触发 CI 的远程 D1 初始化。
 */
import { now } from './util.js';
import { aiReviewOAuthApp } from './aiReview.js';
import {
  OAUTH_SCOPES, OAUTH_ENDPOINTS, OAUTH_MAX_REDIRECTS,
  ensureOAuthTables, parseRedirectUris, normalizeScopes, oauthAppPublic,
  createOAuthApp, rotateOAuthSecret, setOAuthAppEnabled,
} from './oauthProvider.js';

export const MAX_APPS_PER_USER = 5;
export const MAX_NOTE = 500;
export const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'revoked'] as const;

const ensured = new WeakSet<object>();

export async function ensureAppRequestTables(env: any): Promise<void> {
  const db = env?.DB;
  if (!db) return;
  await ensureOAuthTables(env);
  if (typeof db === 'object' && ensured.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS oauth_app_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    homepage TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    redirect_uris TEXT NOT NULL,
    scopes TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT NOT NULL DEFAULT '',
    approval_source TEXT NOT NULL DEFAULT '',
    ai_model TEXT NOT NULL DEFAULT '',
    ai_skip_text TEXT NOT NULL DEFAULT '',
    app_id INTEGER,
    client_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER
  )`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_app_requests_owner ON oauth_app_requests(owner_user_id, created_at)').run();
  if (typeof db === 'object') ensured.add(db as object);
}

async function logAudit(env: any, userId: number | null, action: string, target: string, detail = '') {
  try {
    await env.DB.prepare(
      'INSERT INTO audit_log (user_id, action, target, detail, ip, created_at) VALUES (?,?,?,?,?,?)'
    ).bind(userId ?? null, action, String(target).slice(0, 200), String(detail).slice(0, 1000), '', now()).run();
  } catch { /* 审计失败不影响申请结果 */ }
}

/** 申请档案的公开形状：绝不下发 secret 或 hash */
function requestPublic(r: any) {
  let redirects: string[] = [];
  try { redirects = JSON.parse(r.redirect_uris || '[]'); } catch { /* 脏数据按空处理 */ }
  return {
    id: Number(r.id), name: String(r.name || ''), homepage: String(r.homepage || ''),
    note: String(r.note || ''), redirectUris: redirects,
    scopes: String(r.scopes || '').split(' ').filter(Boolean),
    status: String(r.status || 'pending'), reason: String(r.reason || ''),
    approvalSource: String(r.approval_source || ''),
    aiModel: String(r.ai_model || ''), aiSkipText: String(r.ai_skip_text || ''),
    appId: r.app_id === null || r.app_id === undefined ? null : Number(r.app_id),
    clientId: String(r.client_id || ''),
    clientHint: String(r.client_id || '').slice(0, 12) + (r.client_id ? '…' : ''),
    createdAt: Number(r.created_at || 0), reviewedAt: Number(r.reviewed_at || 0) || null,
  };
}

/** 输入校验单一真源：提交与（未来的）改稿复用，不另写一套判定。 */
export function validateAppRequestBody(body: any): { error?: string; value?: any } {
  const name = String(body?.name ?? '').trim().slice(0, 80);
  const homepage = String(body?.homepage ?? '').trim().slice(0, 200);
  const note = String(body?.note ?? '').trim().slice(0, MAX_NOTE);
  if (name.length < 2) return { error: '应用名称至少 2 个字符' };
  if (note.length < 4) return { error: '用途说明至少 4 个字符，AI 需要据此判断接入用途' };
  if (homepage) {
    try {
      const h = new URL(homepage);
      if ((h.protocol !== 'https:' && h.protocol !== 'http:') || h.username || h.password || h.hash)
        return { error: '主页必须是合法的 http(s) 地址（不含 #fragment / 账号密码）' };
    } catch { return { error: '主页必须是合法的 http(s) 地址' }; }
  }
  const redirectUris = parseRedirectUris(body?.redirectUris);
  if (!redirectUris.length) {
    return { error: `请填至少一个合法的 https 回调地址（本地联调可用 http://localhost，最多 ${OAUTH_MAX_REDIRECTS} 个）` };
  }
  const scopes = normalizeScopes(body?.scopes);
  if (!scopes.length) return { error: '至少选择一个 scope' };
  return { value: { name, homepage, note, redirectUris, scopes } };
}

/** 提交申请：AI 审核 → 通过即登记应用；驳回只留档案。 */
export async function submitAppRequest(env: any, userId: number, body: any = {}): Promise<any> {
  await ensureAppRequestTables(env);
  const v = validateAppRequestBody(body);
  if (v.error) return { error: v.error };
  const { name, homepage, note, redirectUris, scopes } = v.value;

  /* 防滥用：每人同时最多 1 个审核中、累计 5 个有效申请（含已通过）。 */
  const { results: active } = await env.DB.prepare(
    "SELECT id, status FROM oauth_app_requests WHERE owner_user_id = ? AND status IN ('pending','approved')"
  ).bind(userId).all();
  const list = active || [];
  if (list.some((x: any) => x.status === 'pending')) {
    return { error: '你已有一个审核中的接入申请，请等审核完成后再提交' };
  }
  if (list.length >= MAX_APPS_PER_USER) {
    return { error: `每人最多申请 ${MAX_APPS_PER_USER} 个 OAuth 应用，请先删除不再使用的应用` };
  }

  /* 先落 pending 档案：AI 审核可能耗时数秒，这一步同时挡住并发重复提交。 */
  const ts = now();
  const ins: any = await env.DB.prepare(
    `INSERT INTO oauth_app_requests
     (owner_user_id, name, homepage, note, redirect_uris, scopes, status, created_at)
     VALUES (?,?,?,?,?,?, 'pending', ?)`
  ).bind(userId, name, homepage, note, JSON.stringify(redirectUris), scopes.join(' '), ts).run();
  const reqId = Number(ins?.meta?.last_row_id || 0);
  const failRequest = async (status: string, reason: string, source: string, model = '', skipText = '') => {
    await env.DB.prepare(
      `UPDATE oauth_app_requests SET status = ?, reason = ?, approval_source = ?,
         ai_model = ?, ai_skip_text = ?, reviewed_at = ? WHERE id = ?`
    ).bind(status, String(reason).slice(0, 200), source, model, String(skipText).slice(0, 300), now(), reqId).run();
    const row: any = await env.DB.prepare('SELECT * FROM oauth_app_requests WHERE id = ?').bind(reqId).first();
    return { request: requestPublic(row), created: false };
  };

  let ai: any = null; let diag: any = null;
  try {
    const out = await aiReviewOAuthApp(env, { name, homepage, note, redirectUris }, { budgetMs: 12000 });
    ai = out.verdict; diag = out.diag;
  } catch { /* 网关异常按 AI 未生效降级，不卡申请人 */ }

  const aiApproved = !!ai?.approve;
  const aiRejected = !!ai && !ai.approve;
  const aiUnavailable = !ai;
  const approvalSource = aiRejected ? 'ai-reject'
    : aiApproved ? 'ai-pass' : 'ai-unavailable';
  const skipText = aiUnavailable ? `AI 自动审核未生效（${diag?.skipText || '审核模块异常'}）：本次降级为免审核即时放行，未冒充已审` : '';
  const model = String(ai?.model || diag?.model || '');

  /* AI 明确驳回：不生成 client_id，名字与回调地址立即释放（Z.127 同口径） */
  if (aiRejected) {
    const out = await failRequest('rejected', String(ai.reason || 'AI 审核未通过'), approvalSource, model, '');
    await logAudit(env, userId, 'oauth.app-request.rejected', name,
      `AI 自动审核驳回 · ${ai.reason}${model ? ` · 模型 ${model}` : ''} · 名称已释放`);
    return { ...out, aiReviewed: true, aiReason: String(ai.reason || ''), approvalSource, model };
  }

  /* 通过（含 AI 未生效降级）→ 真正登记应用。复用管理端 createOAuthApp：
     回调校验、scope 归一、secret 只回一次、50 个全局上限全部同源。 */
  let created: any;
  try {
    created = await createOAuthApp(env, userId, { name, homepage, redirectUris, scopes });
  } catch (e: any) {
    const out = await failRequest('rejected', `登记失败：${String(e?.message || '请稍后重试').slice(0, 120)}`, 'create-failed', model, skipText);
    return { ...out, aiReviewed: !!ai, approvalSource };
  }
  if (created.error) {
    const out = await failRequest('rejected', created.error, 'create-failed', model, skipText);
    return { ...out, aiReviewed: !!ai, approvalSource };
  }
  const app = created.app;
  await env.DB.prepare(
    `UPDATE oauth_app_requests SET status = 'approved', reason = ?, approval_source = ?,
       ai_model = ?, ai_skip_text = ?, app_id = ?, client_id = ?, reviewed_at = ? WHERE id = ?`
  ).bind(
    aiApproved ? String(ai.reason || '') : skipText, approvalSource, model,
    aiUnavailable ? skipText : '', Number(app.id), String(app.clientId), now(), reqId
  ).run();
  const row: any = await env.DB.prepare('SELECT * FROM oauth_app_requests WHERE id = ?').bind(reqId).first();
  await logAudit(env, userId, 'oauth.app-request.approved', String(app.clientId),
    `${name} · ${approvalSource}${aiApproved ? ` · 模型 ${model} · ${ai.reason}` : ''}${aiUnavailable ? ` · ${skipText}` : ''}`);
  return {
    request: requestPublic(row), app, clientSecret: created.clientSecret, created: true,
    aiReviewed: !!ai, aiReason: ai ? String(ai.reason || '') : '', approvalSource,
    aiSkipText: skipText, model,
  };
}

/** 我的开放登录页视图：申请档案 / 我的应用 / 我授权过的 / 接口信息 */
export async function myOpenLoginView(env: any, userId: number): Promise<any> {
  await ensureAppRequestTables(env);
  const reqs: any = await env.DB.prepare(
    'SELECT * FROM oauth_app_requests WHERE owner_user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100'
  ).bind(userId).all();
  const apps: any = await env.DB.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM oauth_consents c WHERE c.app_id = a.id) AS consent_count
     FROM oauth_apps a WHERE a.owner_user_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 100`
  ).bind(userId).all();
  const consents: any = await env.DB.prepare(
    `SELECT c.app_id, c.scopes, c.created_at, a.name, a.client_id, a.homepage
     FROM oauth_consents c LEFT JOIN oauth_apps a ON a.id = c.app_id
     WHERE c.user_id = ? ORDER BY c.created_at DESC LIMIT 100`
  ).bind(userId).all();
  return {
    requests: (reqs.results || []).map(requestPublic),
    apps: (apps.results || []).map((r: any) => ({
      ...oauthAppPublic(r), consentCount: Number(r.consent_count || 0),
      revoked: !!r.revoked_at,
    })),
    consents: (consents.results || []).map((r: any) => ({
      appId: Number(r.app_id), name: String(r.name || ''), homepage: String(r.homepage || ''),
      clientId: String(r.client_id || ''), scopes: String(r.scopes || '').split(' ').filter(Boolean),
      createdAt: Number(r.created_at || 0),
    })),
    scopes: [...OAUTH_SCOPES], endpoints: OAUTH_ENDPOINTS, pkce: 'S256 强制',
    maxAppsPerUser: MAX_APPS_PER_USER,
  };
}

/** owner 校验：任何自助操作都必须先过这一关，不能操作别人的应用 */
async function myApp(env: any, userId: number, appId: number): Promise<any> {
  await ensureAppRequestTables(env);
  return env.DB.prepare('SELECT * FROM oauth_apps WHERE id = ? AND owner_user_id = ?')
    .bind(appId, userId).first();
}

export async function updateMyApp(env: any, userId: number, appId: number, body: any = {}): Promise<any> {
  const app = await myApp(env, userId, appId);
  if (!app) return { error: '应用不存在或不属于你' };
  const name = String(body?.name ?? '').trim().slice(0, 80);
  if (name.length < 2) return { error: '应用名称至少 2 个字符' };
  const homepage = String(body?.homepage ?? '').trim().slice(0, 200);
  if (homepage) {
    try {
      const h = new URL(homepage);
      if ((h.protocol !== 'https:' && h.protocol !== 'http:') || h.username || h.password || h.hash)
        return { error: '主页必须是合法的 http(s) 地址' };
    } catch { return { error: '主页必须是合法的 http(s) 地址' }; }
  }
  const note = String(body?.note ?? '').trim().slice(0, MAX_NOTE);
  await env.DB.prepare('UPDATE oauth_apps SET name = ?, homepage = ? WHERE id = ?')
    .bind(name, homepage, appId).run();
  /* 回调地址 / scope 不允许自助改：它们经过 AI 审核与精确匹配校验，
     改了等于绕过审核。名称与主页属展示信息，可自助修改并同步档案。 */
  const req: any = await env.DB.prepare(
    "SELECT id FROM oauth_app_requests WHERE app_id = ? AND owner_user_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 1"
  ).bind(appId, userId).first();
  if (req) {
    await env.DB.prepare('UPDATE oauth_app_requests SET name = ?, homepage = ?, note = ? WHERE id = ?')
      .bind(name, homepage, note || '', Number(req.id)).run();
  }
  await logAudit(env, userId, 'oauth.app-request.update', String(app.client_id), `修改应用资料 ${name}`);
  return { ok: true };
}

/** 「删除」= 停用 + 作废全部 token + 档案标 revoked；不物理删行，留审计可查。 */
export async function disableMyApp(env: any, userId: number, appId: number): Promise<any> {
  const app = await myApp(env, userId, appId);
  if (!app) return { error: '应用不存在或不属于你' };
  const out: any = await setOAuthAppEnabled(env, appId, false);
  if (out.error) return { error: out.error };
  await env.DB.prepare(
    "UPDATE oauth_app_requests SET status = 'revoked', reason = '申请人主动删除应用', reviewed_at = ? WHERE app_id = ?"
  ).bind(now(), appId).run();
  await logAudit(env, userId, 'oauth.app-request.revoke', String(app.client_id),
    `删除应用 ${app.name} · 已停用并作废该应用全部 token`);
  return { ok: true };
}

export async function rotateMyAppSecret(env: any, userId: number, appId: number): Promise<any> {
  const app = await myApp(env, userId, appId);
  if (!app) return { error: '应用不存在或不属于你' };
  if (Number(app.enabled) !== 1 || app.revoked_at) return { error: '应用已停用，不能轮换密钥' };
  const out: any = await rotateOAuthSecret(env, appId);
  if (out.error) return { error: out.error };
  await logAudit(env, userId, 'oauth.app-request.rotate', String(app.client_id), '轮换 client_secret 并作废全部 token');
  return { clientSecret: out.clientSecret };
}

/** 撤销「我授权过的」：删 consent + 作废该应用下本人的 token */
export async function revokeMyConsent(env: any, userId: number, appId: number): Promise<any> {
  await ensureAppRequestTables(env);
  const del: any = await env.DB.prepare('DELETE FROM oauth_consents WHERE app_id = ? AND user_id = ?')
    .bind(appId, userId).run();
  if (Number(del?.meta?.changes ?? 0) === 0) return { error: '没有找到该授权记录' };
  await ensureOAuthTables(env);
  await env.DB.prepare('UPDATE oauth_tokens SET revoked_at = ? WHERE app_id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(now(), appId, userId).run().catch(() => {});
  await logAudit(env, userId, 'oauth.consent.revoke', String(appId), '撤销对第三方应用的 Noxc 登录授权');
  return { ok: true };
}
