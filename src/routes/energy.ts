/**
 * NodeLoc 能量兑换 · 网页端
 *
 * 两个方向（后台可分别开关，默认都关闭，需先在「站点设置 → NodeLoc 能量兑换」
 * 填好支付应用编号与令牌）：
 *
 *   ① 能量 → 积分：下单 /payment/pay/{id}/process → 跳 NodeLoc 收银台 →
 *      浏览器回调 /api/energy/callback（验签）→ 服务端主动 query 确认
 *      completed + 比对订单号与金额 → 幂等 addPoints 入账
 *   ② 积分 → 能量：绑定 NodeLoc 后，用 /payment/transfer/{id} 从应用主余额
 *      向用户转能量；先扣积分，接口失败立即回滚
 *
 * 回调绝不当作到账凭证（官方文档明确：用户可能关闭页面，必须服务端查单）。
 * 令牌只存在于 settings 表与本次请求内存，不下发浏览器。
 */
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import { addPoints, getPoints, ensurePoints, UNLIMITED_POINTS } from '../lib/points.js';
import { pointRules } from './points.js';
import { invalidateSettings } from '../lib/settingsCache.js';
import {
  nlPayConfig, payReady, outReady, maskToken, verifyCallback,
  createOrder, queryOrder, refundOrder, transferEnergy, paidMatches,
  NL_PAY_DEFAULTS,
} from '../lib/nodelocPay.js';

const app = new Hono();
const admin = new Hono();

/** 幂等建表：与 abuse / appAuth 同口径，不依赖部署脚本先跑 migration。 */
async function ensureTable(env: any) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS nodeloc_energy_orders (
       order_id TEXT PRIMARY KEY,
       user_id INTEGER NOT NULL,
       kind TEXT NOT NULL,
       amount INTEGER NOT NULL,
       points INTEGER NOT NULL,
       transaction_id TEXT,
       payment_url TEXT,
       status TEXT NOT NULL,
       to_user_id TEXT,
       to_username TEXT,
       fee INTEGER,
       total_deduction INTEGER,
       detail TEXT,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL,
       paid_at INTEGER
     )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_nle_user ON nodeloc_energy_orders(user_id, created_at)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_nle_status ON nodeloc_energy_orders(status)').run();
}

function randHex(n: number): string {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function orderId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randHex(5).toUpperCase()}`;
}

const userOf = (c: any): any => c.get('user') || null;
const loginFirst = (c: any) => fail(c, '请先登录后再使用能量兑换', 401);
const notReady = (c: any) => fail(c, 'NodeLoc 能量兑换尚未启用，请等待站长在站点设置里配置支付应用', 400);

function publicShape(order: any) {
  return {
    orderId: order.order_id,
    userId: Number(order.user_id),
    kind: order.kind,
    amount: Number(order.amount),
    points: Number(order.points),
    status: order.status,
    transactionId: order.transaction_id || '',
    toUsername: order.to_username || '',
    fee: order.fee ?? null,
    totalDeduction: order.total_deduction ?? null,
    detail: order.detail || '',
    createdAt: Number(order.created_at),
    paidAt: order.paid_at ? Number(order.paid_at) : null,
  };
}

/** 查单确认后幂等入账：重复回调 / 重复点「检查支付」只加一次积分。 */
async function settle(c: any, id: string): Promise<{ ok: boolean; duplicate?: boolean; message: string; order?: any }> {
  const env = c.env;
  await ensureTable(env);
  const o: any = await env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return { ok: false, message: '订单不存在' };
  if (o.kind !== 'in') return { ok: false, message: '该订单不是能量兑换积分订单' };
  if (o.status === 'completed') return { ok: true, duplicate: true, message: '订单已入账', order: o };
  if (o.status !== 'pending' || !o.transaction_id) return { ok: false, message: '订单不是待支付状态' };

  const cfg = await nlPayConfig(env, c.req.url);
  const q = await queryOrder(cfg, String(o.transaction_id));
  if (!q.ok) return { ok: false, message: q.message };
  if (!paidMatches(q.data, o.order_id, Number(o.amount))) {
    return { ok: false, message: 'NodeLoc 订单未完成，或订单号 / 金额与本站不一致，暂不入账' };
  }
  const d = q.data?.transaction || q.data?.data || q.data || {};
  const upd = await env.DB.prepare(
    `UPDATE nodeloc_energy_orders
     SET status = 'completed', paid_at = ?, updated_at = ?,
         fee = ?, total_deduction = ?
     WHERE order_id = ? AND status = 'pending'`
  ).bind(
    now(), now(),
    Number(d.platform_fee ?? 0) || 0,
    Number(d.merchant_points ?? 0) || 0,
    id,
  ).run();
  // D1 的 meta.changes 为 0 表示并发下已被另一请求先入账，绝不重复加分
  if (Number(upd.meta?.changes ?? 1) === 0) {
    return { ok: true, duplicate: true, message: '订单已入账', order: o };
  }
  const after = await addPoints(env.DB, Number(o.user_id), Number(o.points),
    'nodeloc_energy', `NodeLoc 能量兑换 ${Number(o.amount)} 能量 → +${Number(o.points)} 积分（${id}）`);
  await audit(c, Number(o.user_id), 'energy.recharge', id,
    `${Number(o.amount)} 能量 → +${Number(o.points)} 积分，余额 ${after}`);
  return { ok: true, message: '兑换成功，积分已入账', order: o };
}

/* ---------------- 公开：配置 / 回调 ---------------- */

app.get('/config', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  const u = userOf(c);
  let bound: any = null;
  if (u) {
    const b: any = await c.env.DB.prepare(
      'SELECT sub, username FROM oauth_bindings WHERE provider = ? AND user_id = ?'
    ).bind('nodeloc', u.id).first().catch(() => null);
    if (b) bound = { userId: String(b.sub || ''), username: String(b.username || '') };
  }
  return ok(c, {
    enabled: payReady(cfg),
    outEnabled: outReady(cfg),
    packages: cfg.packages,
    pointsPer100: cfg.pointsPer100,
    outPointsPerEnergy: cfg.outPointsPerEnergy,
    outMin: cfg.outMin,
    outMax: cfg.outMax,
    callbackUrl: cfg.callbackUrl,
    appId: cfg.appId || '',
    bound,
    loggedIn: !!u,
    origin: 'https://www.nodeloc.com',
  });
});

/** 浏览器 GET 回调：只验签 + 触发查单，成功与否一律 302 回独立页，不暴露 500。 */
app.get('/callback', async (c) => {
  const q = c.req.query();
  let state = 'failed';
  let msg = '';
  try {
    const cfg = await nlPayConfig(c.env, c.req.url);
    if (!cfg.token) {
      msg = '站点尚未配置 NodeLoc 支付令牌';
    } else if (!(await verifyCallback(q as Record<string, string>, cfg.token))) {
      msg = '回调签名校验失败';
    } else {
      const id = String(q.external_reference || '');
      const r = await settle(c, id);
      state = r.ok ? 'ok' : 'pending';
      msg = r.message;
    }
  } catch (e) {
    msg = `回调处理异常：${String(e).slice(0, 120)}`;
  }
  const url = new URL('/energy', c.req.url);
  url.searchParams.set('order', String(q.external_reference || ''));
  url.searchParams.set('state', state);
  if (msg) url.searchParams.set('msg', msg.slice(0, 160));
  return c.redirect(url.toString(), 302);
});

/* ---------------- 用户：下单 / 查单 / 转出 ---------------- */

app.post('/orders', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return notReady(c);
  const body = await c.req.json().catch(() => ({}));
  const amount = Number(body?.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) return fail(c, '能量数量必须是 1–100000 的整数');
  if (cfg.packages.length && !cfg.packages.includes(amount)) {
    return fail(c, `请选择站长设定的套餐：${cfg.packages.join(' / ')} 能量`);
  }
  const points = Math.max(1, Math.floor(amount * cfg.pointsPer100 / 100));
  await ensureTable(c.env);
  const pending: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM nodeloc_energy_orders WHERE user_id = ? AND kind = 'in' AND status = 'pending'"
  ).bind(u.id).first();
  if (Number(pending?.n || 0) >= 5) return fail(c, '待支付订单过多，请先完成或等待 30 分钟自动过期');

  const id = orderId('NLE');
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?)`
  ).bind(id, u.id, 'in', amount, points, t, t).run();

  const r = await createOrder(cfg, amount, id, `Noxc 积分兑换 · ${amount} 能量`);
  if (!r.ok || !r.data?.payment_url || !r.data?.transaction_id) {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind((r.message || '下单失败').slice(0, 300), now(), id).run();
    return fail(c, r.message || 'NodeLoc 下单失败，请稍后重试', 502);
  }
  await c.env.DB.prepare(
    'UPDATE nodeloc_energy_orders SET transaction_id = ?, payment_url = ?, updated_at = ? WHERE order_id = ?'
  ).bind(String(r.data.transaction_id), String(r.data.payment_url), now(), id).run();
  await audit(c, u.id, 'energy.order.create', id, `${amount} 能量 → ${points} 积分（待支付）`);
  return ok(c, {
    orderId: id,
    paymentUrl: String(r.data.payment_url),
    amount, points,
    expiresIn: 1800,
  });
});

app.post('/orders/:id/check', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (Number(o.user_id) !== Number(u.id) && u.role !== 'admin') return fail(c, '无权操作该订单', 403);
  if (o.status === 'completed') return ok(c, { status: 'completed', order: publicShape(o) });
  const r = await settle(c, id);
  const fresh: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  return ok(c, { status: fresh?.status || o.status, checked: r.ok, message: r.message, order: publicShape(fresh || o) });
});

app.get('/orders', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  await ensureTable(c.env);
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM nodeloc_energy_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
  ).bind(u.id).all();
  return ok(c, { items: (results || []).map(publicShape) });
});

/** 积分 → 能量：先扣积分，官方 transfer 失败立即原额回滚。 */
app.post('/withdraw', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!outReady(cfg)) return fail(c, '积分兑换能量尚未启用，请等待站长配置支付应用', 400);
  if (u.role === 'admin') return fail(c, '管理员积分不计入兑换');
  const amount = Number((await c.req.json().catch(() => ({})))?.amount);
  if (!Number.isInteger(amount) || amount < cfg.outMin || amount > cfg.outMax) {
    return fail(c, `能量数量必须是 ${cfg.outMin}–${cfg.outMax} 的整数`);
  }
  const b: any = await c.env.DB.prepare(
    'SELECT sub, username FROM oauth_bindings WHERE provider = ? AND user_id = ?'
  ).bind('nodeloc', u.id).first();
  const toId = String(b?.sub || '').trim();
  const toName = String(b?.username || '').trim();
  if (!toId || !toName) return fail(c, '请先在「个人资料」绑定 NodeLoc 账号，转能量需要用户 ID 与用户名同时匹配');

  const points = amount * cfg.outPointsPerEnergy;
  const rules = await pointRules(c.env);
  const before = await ensurePoints(c.env.DB, u.id, rules);
  if (before === UNLIMITED_POINTS) return fail(c, '无限积分账号不参与兑换');
  if (before < points) return fail(c, `积分不足：需要 ${points}，当前 ${before}`);

  await ensureTable(c.env);
  const t = now();
  const id = orderId('NLW');
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const cnt: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM nodeloc_energy_orders WHERE user_id = ? AND kind = 'out' AND created_at >= ?"
  ).bind(u.id, todayStart.getTime()).first();
  if (Number(cnt?.n || 0) >= 5) return fail(c, '今天兑换次数已达上限（5 次），明天再来');

  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, to_user_id, to_username, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?,?,?)`
  ).bind(id, u.id, 'out', amount, points, toId, toName, t, t).run();
  const afterDebit = await addPoints(c.env.DB, u.id, -points, 'nodeloc_energy_out',
    `积分兑换 ${amount} 能量（${id}，待 NodeLoc 确认）`);

  const r = await transferEnergy(cfg, toId, toName, amount, id);
  if (!r.ok) {
    const back = await addPoints(c.env.DB, u.id, points, 'nodeloc_energy_rollback',
      `NodeLoc 转账失败回滚（${id}）：${r.message.slice(0, 160)}`);
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind(r.message.slice(0, 300), now(), id).run();
    await audit(c, u.id, 'energy.withdraw.failed', id, `${r.message.slice(0, 200)}；积分已回滚到 ${back}`);
    return fail(c, `${r.message}（积分已原额退回）`, 502);
  }
  const d = r.data || {};
  await c.env.DB.prepare(
    `UPDATE nodeloc_energy_orders
     SET status = 'completed', transaction_id = ?, fee = ?, total_deduction = ?, paid_at = ?, updated_at = ?
     WHERE order_id = ?`
  ).bind(
    String(d.transaction_id || ''), Number(d.fee ?? 0) || 0,
    Number(d.total_deduction ?? 0) || 0, now(), now(), id,
  ).run();
  await audit(c, u.id, 'energy.withdraw', id,
    `-${points} 积分 → ${amount} 能量给 ${toName}(${toId})，余额 ${afterDebit}`);
  return ok(c, {
    orderId: id, amount, points, balance: afterDebit,
    fee: Number(d.fee ?? 0) || 0,
    totalDeduction: Number(d.total_deduction ?? 0) || 0,
    toUsername: toName,
  });
});

/* ---------------- 管理端：配置 / 订单 / 补单 / 退款 ---------------- */

admin.get('/config', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  await ensureTable(c.env);
  const s: any = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN kind = 'in' AND status = 'completed' THEN amount ELSE 0 END) AS energyIn,
            SUM(CASE WHEN kind = 'in' AND status = 'completed' THEN points ELSE 0 END) AS pointsIn,
            SUM(CASE WHEN kind = 'out' AND status = 'completed' THEN amount ELSE 0 END) AS energyOut
     FROM nodeloc_energy_orders`
  ).first().catch(() => ({}));
  return ok(c, {
    enabled: cfg.enabled,
    outEnabled: cfg.outEnabled,
    appId: cfg.appId,
    tokenSet: !!cfg.token,
    tokenMasked: maskToken(cfg.token),
    pointsPer100: cfg.pointsPer100,
    outPointsPerEnergy: cfg.outPointsPerEnergy,
    outMin: cfg.outMin,
    outMax: cfg.outMax,
    packages: cfg.packages.join(','),
    callbackUrl: cfg.callbackUrl,
    callbackUrlExplicit: !cfg.callbackAuto,
    callbackPath: '/api/energy/callback',
    ready: payReady(cfg),
    outReady: outReady(cfg),
    stats: {
      total: Number(s?.total || 0),
      energyIn: Number(s?.energyIn || 0),
      pointsIn: Number(s?.pointsIn || 0),
      energyOut: Number(s?.energyOut || 0),
    },
  });
});

admin.post('/config', async (c) => {
  const u = userOf(c);
  const b = await c.req.json().catch(() => ({}));
  const set = async (k: string, v: unknown) => {
    await c.env.DB.prepare(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(k, String(v ?? '')).run();
  };
  if (b.enabled !== undefined) await set('nl_pay_enabled', b.enabled ? '1' : '0');
  if (b.outEnabled !== undefined) await set('nl_pay_out_enabled', b.outEnabled ? '1' : '0');
  if (b.appId !== undefined) await set('nl_pay_app_id', String(b.appId).trim().slice(0, 120));
  if (b.token !== undefined && String(b.token).trim()) await set('nl_pay_token', String(b.token).trim().slice(0, 300));
  if (b.clearToken) await set('nl_pay_token', '');
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : d;
  };
  if (b.pointsPer100 !== undefined) await set('nl_pay_points_per_100', num(b.pointsPer100, NL_PAY_DEFAULTS.pointsPer100, 1, 100000));
  if (b.outPointsPerEnergy !== undefined) await set('nl_pay_out_points_per_energy', num(b.outPointsPerEnergy, NL_PAY_DEFAULTS.outPointsPerEnergy, 1, 100000));
  if (b.outMin !== undefined) await set('nl_pay_out_min_energy', num(b.outMin, NL_PAY_DEFAULTS.outMin, 1, 100000));
  if (b.outMax !== undefined) await set('nl_pay_out_max_energy', num(b.outMax, NL_PAY_DEFAULTS.outMax, 1, 100000));
  if (b.packages !== undefined) {
    const list = String(b.packages).split(',').map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 100000);
    await set('nl_pay_packages', Array.from(new Set(list)).slice(0, 12).join(','));
  }
  if (b.callbackUrl !== undefined) {
    const v = String(b.callbackUrl).trim();
    if (v && !/^https:\/\//i.test(v)) return fail(c, '回调地址必须是 https:// 开头');
    await set('nl_pay_callback_url', v.slice(0, 300));
  }
  // 写操作立刻失效配置缓存：保存即生效，不用等 30 秒、不用重新部署
  invalidateSettings();
  const cfg = await nlPayConfig(c.env, c.req.url);
  await audit(c, u?.id, 'admin.energy.config', 'site',
    `enabled=${cfg.enabled ? 1 : 0} out=${cfg.outEnabled ? 1 : 0} app=${cfg.appId || '(空)'} token=${cfg.token ? '已配置' : '未配置'}`);
  return ok(c, { ready: payReady(cfg), outReady: outReady(cfg), tokenMasked: maskToken(cfg.token) });
});

admin.get('/orders', async (c) => {
  await ensureTable(c.env);
  const status = String(c.req.query('status') || '').trim();
  const userId = Number(c.req.query('userId') || 0);
  let sql = 'SELECT * FROM nodeloc_energy_orders';
  const where: string[] = [];
  const args: any[] = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (userId) { where.push('user_id = ?'); args.push(userId); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY created_at DESC LIMIT 100';
  const { results } = await c.env.DB.prepare(sql).bind(...args).all();
  return ok(c, { items: (results || []).map(publicShape) });
});

admin.post('/orders/:id/check', async (c) => {
  const r = await settle(c, c.req.param('id'));
  await audit(c, userOf(c)?.id, 'admin.energy.check', c.req.param('id'), r.message);
  return ok(c, { ok: r.ok, duplicate: !!r.duplicate, message: r.message });
});

/** 全额退款：官方只支持全额；已入账积分做负向调整（余额不足时归零）。 */
admin.post('/orders/:id/refund', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (o.kind !== 'in' || o.status !== 'completed' || !o.transaction_id) {
    return fail(c, '只有已完成入账的能量兑换订单可以退款');
  }
  const cfg = await nlPayConfig(c.env, c.req.url);
  const r = await refundOrder(cfg, String(o.transaction_id), Number(o.amount));
  if (!r.ok) return fail(c, r.message, 502);
  const after = await addPoints(c.env.DB, Number(o.user_id), -Number(o.points),
    'nodeloc_energy_refund', `NodeLoc 订单退款回滚 -${Number(o.points)} 积分（${id}）`);
  await c.env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET status = 'refunded', detail = ?, updated_at = ? WHERE order_id = ?"
  ).bind('已全额退款，能量原路退回付款人', now(), id).run();
  await audit(c, userOf(c)?.id, 'admin.energy.refund', id,
    `退款 ${Number(o.amount)} 能量，回滚 ${Number(o.points)} 积分，用户余额 ${after}`);
  return ok(c, { orderId: id, refundedEnergy: Number(o.amount), rolledBackPoints: Number(o.points), balance: after });
});

export const energyRoutes = app;
export const energyAdminRoutes = admin;
export default app;
