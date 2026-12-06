import { Hono } from 'hono';
import { pickSettings } from '../lib/settingsCache.js';
import { POINT_DEFAULTS } from '../lib/pointDefaults.js';
import { ensureShowcaseReward } from '../lib/showcaseReward.js';
import { ensureComboReward, comboRewardStatus } from '../lib/comboReward.js';
import { ok, fail, now, audit } from '../lib/util.js';
import {
  SHORT_INITIAL_DEFAULT, POOL_NORMAL, POOL_SHORT,
  ensurePoolSchema, getShortPoints, normalizePool,
} from '../lib/pointPools.js';
import {
  UNLIMITED_POINTS,
  getPoints,
  ensurePoints,
  addPoints,
  todayStr,
  hasCheckedIn,
  recordCheckin,
  domainCost,
  parseRootCosts,
  ADMIN_POINTS_LABEL, getAdminPoints,
} from '../lib/points.js';

const app = new Hono();

/** 读取积分规则设置
 *
 * 旧版每次查价 / 查余额 / WHOIS / 兑换预览都跑一次 `SELECT ... WHERE key IN (...)`，
 * 是高频路径上最隐蔽的一笔 D1 rows read。改走 settingsCache 统一入口：
 * 命中 isolate 缓存时 0 次 D1，冷启动也只共用那 1 次全表读取。
 * 后台保存设置会统一 invalidateSettings()，口径与 /api/config 一致。 */
export async function pointRules(env) {
  const m = await pickSettings(env, [
    'checkin_points', 'domain_cost', 'short_domain_cost',
    'short_domain_len', 'initial_points', 'root_point_costs', 'short_initial_points',
  ]);
  const num = (k, d) => {
    const n = Number(m[k]);
    return Number.isFinite(n) && m[k] !== undefined && m[k] !== '' ? n : d;
  };
  return {
    checkin: Math.max(0, num('checkin_points', POINT_DEFAULTS.checkin)),
    domainCost: Math.max(0, num('domain_cost', POINT_DEFAULTS.domainCost)),
    shortCost: Math.max(0, num('short_domain_cost', POINT_DEFAULTS.shortCost)),
    shortLen: Math.max(1, num('short_domain_len', POINT_DEFAULTS.shortLen)),
    initial: Math.max(0, num('initial_points', POINT_DEFAULTS.initial)),
    // 单字积分池独立初始额度，默认 0（与 normal 池的 initial 完全无关）
    shortInitial: Math.max(0, num('short_initial_points', SHORT_INITIAL_DEFAULT)),
    rootCosts: parseRootCosts(m.root_point_costs),
  };
}

/** 我的积分概览（登录即可访问）。纯数据版供 /api/app/v1/bootstrap 复用，
    避免 App 专用接口另写一套补发奖励 / 余额 / 流水规则而跑偏。 */
export async function pointsSnapshot(c) {
  const u = c.get('user');
  const rules = await pointRules(c.env);
  const isAdmin = u.role === 'admin';
  /* 存量用户：功能上线前就已经开启展示的，进控制台 / 签到地时自动补发一次，
     不需要重新点开关。奖励本身失败不影响积分接口返回。 */
  if (!isAdmin) {
    try {
      const bonus = await ensureShowcaseReward(c.env, u.id);
      if (bonus > 0) await audit(c, u.id, 'points.showcase_reward', 'showcase',
        `用户案例展示奖励补发 +${bonus}`);
    } catch { /* 降级：积分照常返回 */ }
    /* 组合任务：绑定 NodeLoc + Star 项目都完成才补发一次 3000 积分。
       惰性补发放在这里，存量用户不用重新做任务；失败不影响积分接口返回。 */
    try {
      const combo = await ensureComboReward(c.env, u.id);
      if (combo > 0) await audit(c, u.id, 'points.combo_reward', 'combo',
        `组合任务奖励 +${combo}（NodeLoc 绑定 + Star 项目）`);
    } catch { /* 降级：积分照常返回 */ }
  }
  // 管理员明面恒为 ♾️；真实余额在 admin_points（10^23，BigInt）里，只在本行
  // 幂等初始化，绝不通过任何接口回传裸数。
  if (isAdmin) await getAdminPoints(c.env.DB, u.id);
  const points = isAdmin ? UNLIMITED_POINTS : await ensurePoints(c.env.DB, u.id, rules);
  /* 单字积分池：与 normal 完全隔离。管理员两池都恒为 ♾️，不读库、不建行。
     ensurePoolSchema() 在 isolate 内只做一次 DDL/PRAGMA，热路径最多 1 row read。 */
  await ensurePoolSchema(c.env.DB);
  const shortPoints = isAdmin
    ? UNLIMITED_POINTS
    : await getShortPoints(c.env.DB, u.id, rules.shortInitial);
  const day = todayStr();
  const checked = await hasCheckedIn(c.env.DB, u.id, day);

  const { results: logs } = await c.env.DB.prepare(
    `SELECT delta, balance, reason, detail, pool, created_at
     FROM point_logs WHERE user_id = ? ORDER BY id DESC LIMIT 20`
  )
    .bind(u.id)
    .all();
  /* 按池拆开：前端「普通积分」列表只看 normal，「单字积分」列表只看 short。
     老流水没有 pool 列时由 SELECT 的默认值兜底为 normal（迁移已补列）。 */
  const allLogs = (logs || []).map((r: any) => ({ ...r, pool: normalizePool(r?.pool) }));

  return {
    points,
    pointsLabel: isAdmin ? ADMIN_POINTS_LABEL : String(points),
    shortPoints,
    shortPointsLabel: isAdmin ? ADMIN_POINTS_LABEL : String(shortPoints),
    poolLabels: { normal: POOL_NORMAL, short: POOL_SHORT },
    unlimited: isAdmin,
    rules,
    today: day,
    checkedIn: checked,
    canCheckIn: !checked,
    logs: allLogs.filter((r: any) => r.pool === POOL_NORMAL),
    shortLogs: allLogs.filter((r: any) => r.pool === POOL_SHORT),
  };
}

app.get('/me', async (c) => ok(c, await pointsSnapshot(c)));

/**
 * 组合任务奖励状态（奖励中心用）。
 * 默认只读不写；带 ?check=1 时主动复核并补发一次，让「两个任务都做完了」
 * 的用户点一下就能立即看到 3000 入账，不用等下次访问积分接口。
 * 管理员恒返回只读状态，不参与发放。
 */
app.get('/rewards', async (c) => {
  const u = c.get('user');
  const isAdmin = u.role === 'admin';
  let granted = 0;
  if (!isAdmin && String(c.req.query('check') || '').trim() === '1') {
    try {
      granted = await ensureComboReward(c.env, u.id);
      if (granted > 0) await audit(c, u.id, 'points.combo_reward', 'combo',
        `组合任务奖励 +${granted}（奖励中心主动领取）`);
    } catch { /* 降级：状态照常返回 */ }
  }
  const status = await comboRewardStatus(c.env, u.id);
  return ok(c, { ...status, isAdmin, granted, unlimited: isAdmin });
});

/** 每日签到 */
app.post('/checkin', async (c) => {
  const u = c.get('user');
  const rules = await pointRules(c.env);
  const day = todayStr();

  if (await hasCheckedIn(c.env.DB, u.id, day)) return fail(c, '今天已经签到过了，明天再来');

  const isAdmin = u.role === 'admin';
  const before = isAdmin ? UNLIMITED_POINTS : await ensurePoints(c.env.DB, u.id, rules);

  // 先记签到（唯一索引兜底并发），再入账
  try {
    await recordCheckin(c.env.DB, u.id, day, rules.checkin);
  } catch (e) {
    const msg = String(e?.message || e);
    if (/UNIQUE|constraint/i.test(msg)) return fail(c, '今天已经签到过了');
    throw e;
  }

  const after = isAdmin
    ? UNLIMITED_POINTS
    : await addPoints(c.env.DB, u.id, rules.checkin, 'checkin', `每日签到 ${day}`);

  await audit(c, u.id, 'points.checkin', `+${rules.checkin}`, day);
  return ok(c, {
    gained: isAdmin ? 0 : rules.checkin,
    points: after,
    unlimited: isAdmin,
    before,
    day,
  });
});

/** 预查询：申请某名称需要多少积分（前端实时提示） */
app.get('/cost', async (c) => {
  const u = c.get('user');
  const rules = await pointRules(c.env);
  const label = String(c.req.query('label') || '').toLowerCase();
  if (!label) return fail(c, '缺少 label');
  const isAdmin = u.role === 'admin';
  const { cost, short } = domainCost(
    label,
    { domainCost: rules.domainCost, shortCost: rules.shortCost, shortLen: rules.shortLen },
    isAdmin
  );
  const points = isAdmin ? UNLIMITED_POINTS : await ensurePoints(c.env.DB, u.id, rules);
  return ok(c, {
    label,
    cost,
    short,
    points,
    unlimited: isAdmin,
    enough: isAdmin || points >= cost,
    shortCost: rules.shortCost,
    domainCost: rules.domainCost,
  });
});

export default app;
