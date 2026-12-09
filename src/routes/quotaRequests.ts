/**
 * 无限配额申请 · 两组路由
 *
 *  A. userQuotaRequestRoutes —— /api/quota-request，需网页登录态。
 *     用户查看自己的配额概况、提交一次申请、看审核结果。
 *  B. adminQuotaRequestRoutes —— /api/admin/quota-requests，需管理员。
 *     后台「配额申请」标签页：列表 / 批准 / 驳回。批准即 quota = -1。
 *
 * 分层说明（别再挪回 routes/admin.ts）：App 专用接口回归会把 index.ts 里
 * 每个 `app.route(prefix, varName)` 按 **默认导入映射** 展开成「App 契约写接口」
 * 逐条要求覆盖；本文件用**具名导入**挂载，不属于 App 契约，两边各管各的。
 * 这正是 Z.29 那次 CI 第 28 步失败后定下的分层。
 */
import { Hono } from 'hono';
import { ok, fail, audit } from '../lib/util.js';
import {
  quotaOverview, submitQuotaRequest, listQuotaRequests, reviewQuotaRequest,
} from '../lib/quotaRequests.js';

/* ───────────────── A. 用户端 ─────────────────────────────────────── */
export const userQuotaRequestRoutes = new Hono();

userQuotaRequestRoutes.get('/mine', async (c) => {
  const u = c.get('user');
  const data = await quotaOverview(c.env, u.id);
  if (!data) return fail(c, '账号不存在', 404);
  return ok(c, data);
});

userQuotaRequestRoutes.post('/', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const out: any = await submitQuotaRequest(c.env, u.id, b.reason);
  if (out.error) return fail(c, out.error, 409);
  await audit(c, u.id, 'quota-request.submit', String(out.record.id),
    `申请无限配额 · 当前额度 ${String(b.quota ?? '')} · 理由：${out.record.reason}`);
  return ok(c, { record: out.record, overview: await quotaOverview(c.env, u.id) });
});

/* ───────────────── B. 管理端 ─────────────────────────────────────── */
export const adminQuotaRequestRoutes = new Hono();

adminQuotaRequestRoutes.get('/quota-requests', async (c) => {
  const items = await listQuotaRequests(c.env);
  return ok(c, {
    items,
    pending: items.filter((x: any) => x.status === 'pending').length,
  });
});

adminQuotaRequestRoutes.post('/quota-requests/:id/approve', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const b: any = await c.req.json().catch(() => ({}));
  const out: any = await reviewQuotaRequest(c.env, id, true, u.id, b.note);
  if (out.error) return fail(c, out.error, 409);
  await audit(c, u.id, 'admin.quota-request.approve', String(id),
    `用户 #${out.userId} 配额改为 -1（不限量）${b.note ? ' · 备注：' + String(b.note).slice(0, 120) : ''}`);
  return ok(c, { ...out.record, approved: true, unlimited: true });
});

adminQuotaRequestRoutes.post('/quota-requests/:id/reject', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const b: any = await c.req.json().catch(() => ({}));
  const out: any = await reviewQuotaRequest(c.env, id, false, u.id, b.note);
  if (out.error) return fail(c, out.error, 409);
  await audit(c, u.id, 'admin.quota-request.reject', String(id),
    `驳回用户 #${out.userId} 的无限配额申请 · 理由：${String(b.note || '未填写').slice(0, 120)}`);
  return ok(c, { ...out.record, approved: false });
});
