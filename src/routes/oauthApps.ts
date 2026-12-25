/**
 * Z.128 · 开放登录用户端路由（需登录，任何登录用户都能申请接入）
 *
 * /api/oauth-apps 与 /api/admin/oauth/* 分开：管理端仍由站长登记 / 停用，
 * 这里只给「申请人本人」看自己的档案、应用、授权记录并自助操作，
 * owner 校验在数据层单一真源（myApp），路由侧不复制。
 */
import { Hono } from 'hono';
import { ok, fail } from '../lib/util.js';
import {
  myOpenLoginView, submitAppRequest, updateMyApp, disableMyApp,
  rotateMyAppSecret, revokeMyConsent,
} from '../lib/oauthAppRequests.js';

export const oauthAppsRoutes = new Hono();

const uid = (c: any) => Number(c.get('user')?.id || 0);
const body = async (c: any) => await c.req.json().catch(() => ({}));

oauthAppsRoutes.get('/', async (c) => {
  const u = uid(c);
  if (!u) return fail(c, '请先登录', 401);
  return ok(c, await myOpenLoginView(c.env, u));
});

oauthAppsRoutes.post('/', async (c) => {
  const u = uid(c);
  if (!u) return fail(c, '请先登录', 401);
  const out: any = await submitAppRequest(c.env, u, await body(c));
  if (out.error) return fail(c, out.error, 409);
  return ok(c, out);
});

oauthAppsRoutes.patch('/:id', async (c) => {
  const out: any = await updateMyApp(c.env, uid(c), Number(c.req.param('id')), await body(c));
  if (out.error) return fail(c, out.error, out.error.includes('不存在') ? 404 : 400);
  return ok(c, out);
});

oauthAppsRoutes.delete('/:id', async (c) => {
  const out: any = await disableMyApp(c.env, uid(c), Number(c.req.param('id')));
  if (out.error) return fail(c, out.error, out.error.includes('不存在') ? 404 : 400);
  return ok(c, out);
});

oauthAppsRoutes.post('/:id/rotate', async (c) => {
  const out: any = await rotateMyAppSecret(c.env, uid(c), Number(c.req.param('id')));
  if (out.error) return fail(c, out.error, out.error.includes('不存在') ? 404 : 400);
  return ok(c, out);
});

oauthAppsRoutes.delete('/consent/:appId', async (c) => {
  const out: any = await revokeMyConsent(c.env, uid(c), Number(c.req.param('appId')));
  if (out.error) return fail(c, out.error, 404);
  return ok(c, out);
});
