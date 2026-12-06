// ============================================================
//  积分
//  - 每日签到领取 / 申请子域名消耗 / 单字域名消耗：默认值见 pointDefaults.ts
//    （+30 / 60 / 300），数据库 settings 优先
//  - 可按根域名单独设置消耗积分，允许 0（该后缀免费）
//  - 管理员无限（points = -1）
//  - 老用户的已有子域名不追溯扣分
// ============================================================

import { normalizeDomain } from './roots.js';
import { POINT_DEFAULTS } from './pointDefaults.js';

export const UNLIMITED_POINTS = -1;

/** 管理员积分对外唯一符号：所有页面、后台、订单、流水都只显示它，绝不渲染内部余额。 */
export const ADMIN_POINTS_LABEL = '♾️';

/**
 * 管理员内部真实余额 = 100000000000000000000000 分（10^23）。
 *
 * 为什么不是抽象的「无限」：站长要求它确实是一个可以扣减的数额，用于把积分
 * 兑换成 NodeLoc 能量；但明面上永远只显示 ♾️。
 *
 * 为什么用 TEXT + BigInt：
 *   · SQLite INTEGER 是 64 位有符号，上限约 9.22e18，装不下 10^23
 *   · JS Number 只有 2^53 精度，10^23 无法精确表示
 * 所以单独建 admin_points 表，balance 存十进制字符串；user_points.points 里
 * 管理员仍保留 -1 哨兵，让所有既有「不消耗 / 不发放」判定保持不变。
 * 展示层一律走 ADMIN_POINTS_LABEL，任何接口都不输出这个裸数。
 */
export const ADMIN_POINTS_BALANCE = '100000000000000000000000';
export const ADMIN_POINTS_BIGINT = 10n ** 23n;

// isolate 内只建一次表；跨 isolate 靠 IF NOT EXISTS 幂等。
// 避免管理员每次打开配置页都发一次 DDL（D1 写入额度敏感）。
const adminPointsTableReady = new Set<string>();
async function ensureAdminPointsTable(db) {
  const key = 'admin_points_v1';
  if (adminPointsTableReady.has(key)) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS admin_points (
       user_id    INTEGER PRIMARY KEY,
       balance    TEXT NOT NULL,       -- 十进制字符串，BigInt 计算
       updated_at INTEGER NOT NULL
     )`
  ).run();
  adminPointsTableReady.add(key);
}

/** 读取管理员真实余额；首次访问按 10^23 初始化（幂等）。 */
export async function getAdminPoints(db, userId): Promise<bigint> {
  await ensureAdminPointsTable(db);
  const row: any = await db.prepare('SELECT balance FROM admin_points WHERE user_id = ?')
    .bind(userId).first();
  if (row) {
    try { return BigInt(String(row.balance)); } catch { return ADMIN_POINTS_BIGINT; }
  }
  await db.prepare(
    'INSERT OR IGNORE INTO admin_points (user_id, balance, updated_at) VALUES (?,?,?)'
  ).bind(userId, ADMIN_POINTS_BALANCE, Date.now()).run();
  const again: any = await db.prepare('SELECT balance FROM admin_points WHERE user_id = ?')
    .bind(userId).first();
  try { return BigInt(String(again?.balance || ADMIN_POINTS_BALANCE)); }
  catch { return ADMIN_POINTS_BIGINT; }
}

/**
 * 管理员积分增减（真扣真回滚）。
 * point_logs.balance 是 INTEGER，写不下大数 —— 这里只记 -1 哨兵，
 * detail 写明本次变动量且**不出现裸余额数字**；展示层恒为 ♾️。
 * @returns 变动后的真实余额（BigInt）
 */
export async function adjustAdminPoints(db, userId, delta: bigint, reason: string, detail = ''): Promise<bigint> {
  const cur = await getAdminPoints(db, userId);
  const next = cur + delta;
  if (next < 0n) throw new Error('管理员积分不足');
  await db.prepare('UPDATE admin_points SET balance = ?, updated_at = ? WHERE user_id = ?')
    .bind(next.toString(), Date.now(), userId).run();
  await db.prepare(
    'INSERT INTO point_logs (user_id, delta, balance, reason, detail, created_at) VALUES (?,?,?,?,?,?)'
  ).bind(
    userId,
    Number(delta > 0n ? delta : -delta) * (delta > 0n ? 1 : -1),
    UNLIMITED_POINTS,
    reason,
    `♾️ · ${delta > 0n ? '+' : '-'}${Number(delta > 0n ? delta : -delta)} · ${String(detail || '').slice(0, 240)}`,
    Date.now(),
  ).run();
  return next;
}

/**
 * 统一积分增减入口（能量兑换 / 退款 / 回滚都走这里）。
 *
 * 管理员：user_points.points 仍是 -1 哨兵，真实余额在 admin_points 里用 BigInt
 * 加减（10^23），对外只给 ADMIN_POINTS_LABEL，绝不返回那个裸数。
 * 普通用户：走既有 addPoints(number)。
 * @returns 展示用余额字符串：管理员恒为 ♾️，普通用户为数字
 */
export async function applyPointsDelta(
  db, userId, delta: number, reason: string, detail = '',
): Promise<{ display: string; unlimited: boolean }> {
  const role: any = await db.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first().catch(() => null);
  if (String(role?.role || '') === 'admin') {
    await adjustAdminPoints(db, userId, BigInt(Math.trunc(delta)), reason, detail);
    return { display: ADMIN_POINTS_LABEL, unlimited: true };
  }
  const n = await addPoints(db, userId, delta, reason, detail);
  return { display: String(n), unlimited: false };
}

/** 管理员是否已配置真实余额（读取时顺手幂等初始化 10^23）。 */
export async function adminPointsReady(db, userId): Promise<bigint> {
  const role: any = await db.prepare('SELECT role FROM users WHERE id = ?').bind(userId).first().catch(() => null);
  return String(role?.role || '') === 'admin' ? getAdminPoints(db, userId) : 0n;
}

/** 解析「按根域名的积分覆盖」：meoy.top:5,v-1.top:0
 *  只接受合法域名 + 0~100000 的整数；非法项静默跳过。 */
export function parseRootCosts(raw) {
  const map = {};
  for (const seg of String(raw || '').split(',')) {
    const i = String(seg || '').search(/[:=]/);
    if (i <= 0) continue;
    const d = normalizeDomain(seg.slice(0, i));
    const s = String(seg.slice(i + 1)).trim();
    if (!d || !/^[a-z0-9.-]+$/i.test(d) || !/^\d+$/.test(s)) continue;
    const n = Number(s);
    if (Number.isFinite(n) && n >= 0 && n <= 100000) map[d] = n;
  }
  return map;
}

/** 序列化回 settings；空对象返回空串（等于关闭所有覆盖） */
export function serializeRootCosts(map) {
  return Object.entries(map || {})
    .filter(([d, n]) => d && Number.isFinite(Number(n)))
    .map(([d, n]) => `${normalizeDomain(d)}:${Number(n)}`)
    .filter((s) => !s.startsWith(':'))
    .join(',');
}

/** 读取用户积分；从未初始化则按 initial_points 初始化 */
export async function getPoints(db, userId, initial = POINT_DEFAULTS.initial) {
  const row = await db.prepare('SELECT points FROM user_points WHERE user_id = ?').bind(userId).first();
  if (row) return row.points;
  await db
    .prepare('INSERT INTO user_points (user_id, points, updated_at) VALUES (?,?,?)')
    .bind(userId, initial, Date.now())
    .run();
  return initial;
}

/**
 * 首次初始化积分时给老用户补偿：
 * 按其「已有的、计入额度」的子域名数 × 单个域名价格发放，
 * 保证老用户升级后资产不缩水（已有域名不会被扣分或回收）。
 * 新用户（0 个域名）拿到的是 initial_points。
 */
export async function ensurePoints(db, userId, { initial = POINT_DEFAULTS.initial, domainCost = POINT_DEFAULTS.domainCost } = {}) {
  const row = await db.prepare('SELECT points FROM user_points WHERE user_id = ?').bind(userId).first();
  if (row) return row.points;
  const cnt = await db
    .prepare("SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status <> 'rejected'")
    .bind(userId)
    .first();
  const granted = Math.max(initial, (cnt?.n || 0) * domainCost);
  await db
    .prepare('INSERT INTO user_points (user_id, points, updated_at) VALUES (?,?,?)')
    .bind(userId, granted, Date.now())
    .run();
  await db
    .prepare(
      'INSERT INTO point_logs (user_id, delta, balance, reason, detail, created_at) VALUES (?,?,?,?,?,?)'
    )
    .bind(userId, granted, granted, 'grant', '开通积分：新用户初始额度 / 老用户按已有域名补偿', Date.now())
    .run();
  return granted;
}

/** 直接设置余额（管理员用；-1 表示无限） */
export async function setPoints(db, userId, points) {
  await db
    .prepare(
      `INSERT INTO user_points (user_id, points, updated_at) VALUES (?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET points = excluded.points, updated_at = excluded.updated_at`
    )
    .bind(userId, points, Date.now())
    .run();
}

/**
 * 增减积分并记录流水。
 * @returns {number} 变动后的余额
 */
export async function addPoints(db, userId, delta, reason, detail = '') {
  const cur = await getPoints(db, userId);
  if (cur === UNLIMITED_POINTS) return UNLIMITED_POINTS; // 无限额度不做变动
  const next = Math.max(0, cur + delta);
  await db
    .prepare(
      `INSERT INTO user_points (user_id, points, updated_at) VALUES (?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET points = excluded.points, updated_at = excluded.updated_at`
    )
    .bind(userId, next, Date.now())
    .run();
  await db
    .prepare(
      'INSERT INTO point_logs (user_id, delta, balance, reason, detail, created_at) VALUES (?,?,?,?,?,?)'
    )
    .bind(userId, delta, next, reason, String(detail || '').slice(0, 300), Date.now())
    .run();
  return next;
}

/** 站点时区下的今天 YYYY-MM-DD */
export function todayStr(tzOffsetMinutes = 480) {
  // 默认 UTC+8（中国 / 香港）
  const now = new Date(Date.now() + tzOffsetMinutes * 60000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function hasCheckedIn(db, userId, day) {
  const r = await db
    .prepare('SELECT id FROM checkins WHERE user_id = ? AND day = ?')
    .bind(userId, day)
    .first();
  return !!r;
}

/** 签到记录（幂等：同一天只有一个） */
export async function recordCheckin(db, userId, day, points) {
  await db
    .prepare('INSERT INTO checkins (user_id, day, points, created_at) VALUES (?,?,?,?)')
    .bind(userId, day, points, Date.now())
    .run();
}

/**
 * 域名消耗：单字（长度 <= shortLen）用高价，其余用普通价。
 * 若该根域名在 rootCosts 里有显式配置（可为 0 = 免费），则直接覆盖最终价，
 * 不再叠加单字加价 —— 这样「某个后缀免费」可以稳定生效。
 * 管理员返回 0（不消耗）。
 */
export function domainCost(
  label,
  { domainCost = POINT_DEFAULTS.domainCost, shortCost = POINT_DEFAULTS.shortCost, shortLen = POINT_DEFAULTS.shortLen, rootCosts = {} } = {},
  isAdmin = false,
  root = '',
) {
  const short = String(label || '').length <= Number(shortLen);
  const key = normalizeDomain(root);
  const override = key ? rootCosts[key] : undefined;
  /* 管理员免消耗，但仍然返回真实的 short 标志：积分池判定只按「是否单字」，
     与价格、与是否管理员都无关。否则管理员自建单字域名会被误标成 normal 池，
     /check 的 pool 字段与申请记录的 apply_pool 就跟池口径对不上了。 */
  if (isAdmin) return { cost: 0, short, rootOverride: override !== undefined };
  if (override !== undefined) return { cost: Number(override), short, rootOverride: true };
  return { cost: short ? Number(shortCost) : Number(domainCost), short, rootOverride: false };
}
