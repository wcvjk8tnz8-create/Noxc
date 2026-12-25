/**
 * Noxc · 单字域名积分池（与正常域名积分完全隔离）
 *
 * 2026-12-06 站长口径：「单字域名注册和正常域名注册的积分是隔离的」。
 * 这里是**两套独立余额**，不是只分开记账：
 *
 *   · normal 池 → 既有的 `user_points`，签到 / 初始积分 / 展示 / Star /
 *     组合奖励 / DC 码 / 能量兑换 / 退款全部只进这一池，历史逻辑一行不改
 *   · short 池  → 新表 `short_points`，只由管理员单独发放，默认 0
 *   · 单字域名（label 长度 <= short_domain_len）只查 / 只扣 short 池
 *   · 正常域名只查 / 只扣 normal 池；两池余额、流水、退款、后台统计互不相通
 *   · 管理员两池都恒为 ♾️，不消耗、不发放
 *
 * 「按根域名单独定价」（rootOverride）只覆盖**价格**，不改变池：
 * `a.noxc.uk` 即使某后缀设为 0 分，仍归 short 池（0 分不产生扣减）。
 *
 * 为什么默认 0 而不是自动分账：站长之前被「积分→能量」刷过一次，
 * 任何自动把签到/奖励按比例划进新池的逻辑都会凭空放大可消费额度。
 * 默认 0 = 单字域名默认不可自助注册，直到站长给指定账号发放。
 * 后台可配 `short_initial_points` 给新用户一个初始单字额度。
 *
 * D1 读取额度敏感：建表 / 补列只在 isolate 内做一次（Set 幂等），
 * 之后热路径每个余额查询最多额外 1 row read。
 */

import { UNLIMITED_POINTS, PointsInsufficientError } from './points.js';
import { POINT_DEFAULTS } from './pointDefaults.js';

export type PointPool = 'normal' | 'short';

export const POOL_NORMAL: PointPool = 'normal';
export const POOL_SHORT: PointPool = 'short';

export const POOL_LABEL: Record<PointPool, string> = {
  normal: '普通积分',
  short: '单字积分',
};

/** 单字域名判定的唯一入口：只按「是否单字」，与价格覆盖无关。 */
export function poolForShort(short: boolean): PointPool {
  return short ? POOL_SHORT : POOL_NORMAL;
}

/** 校验外部传入的池名，非法值一律回落到 normal，避免 SQL 拼接任意值。 */
export function normalizePool(raw: unknown): PointPool {
  return String(raw || '') === POOL_SHORT ? POOL_SHORT : POOL_NORMAL;
}

/** 新用户单字池初始额度；管理员可在后台「站点设置 → 积分规则」调整。 */
export const SHORT_INITIAL_DEFAULT = 0;

// ────────────────────────────────────────────────────────────────────────
// 幂等迁移：旧库补 short_points 表 + point_logs.pool / subdomains.apply_pool
// ────────────────────────────────────────────────────────────────────────
const poolSchemaReady = new Set<string>();

async function hasColumn(db, table: string, column: string): Promise<boolean> {
  try {
    const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
    return (results || []).some((r: any) => String(r?.name) === column);
  } catch {
    return false; // 表不存在时由 CREATE TABLE IF NOT EXISTS 兜底
  }
}

/**
 * 每次涉及池的读写前调一次；isolate 内只跑一次 PRAGMA/DDL。
 * SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，所以必须先 PRAGMA 检测。
 */
export async function ensurePoolSchema(db): Promise<void> {
  const key = 'point_pools_v1';
  if (poolSchemaReady.has(key)) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS short_points (
       user_id    INTEGER PRIMARY KEY,
       points     INTEGER NOT NULL DEFAULT 0,
       updated_at INTEGER NOT NULL
     )`
  ).run();
  if (!(await hasColumn(db, 'point_logs', 'pool'))) {
    await db.prepare(
      `ALTER TABLE point_logs ADD COLUMN pool TEXT NOT NULL DEFAULT 'normal'`
    ).run();
  }
  if (!(await hasColumn(db, 'subdomains', 'apply_pool'))) {
    await db.prepare(
      `ALTER TABLE subdomains ADD COLUMN apply_pool TEXT NOT NULL DEFAULT 'normal'`
    ).run();
  }
  /* 不建 pool 索引：旧库补列发生在这里，而 schema.sql 的 CREATE INDEX
     会先于本函数执行并因列不存在而让 D1 初始化整体失败。单人流水最多
     20 条，复用 idx_point_logs_user 即可。 */
  poolSchemaReady.add(key);
}

/** 测试用：清空 isolate 缓存，让回归可以验证迁移幂等。 */
export function resetPoolSchemaCache(): void {
  poolSchemaReady.clear();
}

// ────────────────────────────────────────────────────────────────────────
// short 池读写（normal 池仍走 points.ts 的 getPoints / addPoints）
// ────────────────────────────────────────────────────────────────────────

/** 读单字池；从未初始化则按 shortInitial 建行（默认 0）。 */
export async function getShortPoints(db, userId, shortInitial = SHORT_INITIAL_DEFAULT): Promise<number> {
  await ensurePoolSchema(db);
  const row: any = await db.prepare('SELECT points FROM short_points WHERE user_id = ?')
    .bind(userId).first();
  if (row) return Number(row.points);
  const init = Math.max(0, Math.trunc(Number(shortInitial) || 0));
  await db.prepare(
    'INSERT OR IGNORE INTO short_points (user_id, points, updated_at) VALUES (?,?,?)'
  ).bind(userId, init, Date.now()).run();
  const again: any = await db.prepare('SELECT points FROM short_points WHERE user_id = ?')
    .bind(userId).first();
  return Number(again?.points ?? init);
}

/**
 * 按池增减积分并记流水（流水 pool 字段与余额表一一对应）。
 * 管理员（normal 池为 -1 哨兵）直接返回 ♾️ 语义的 -1，不写任何余额。
 */
export async function addPoolPoints(
  db, userId, pool: PointPool, delta: number, reason: string, detail = '',
  opts: { isAdmin?: boolean; allowOverdraft?: boolean } = {},
): Promise<number> {
  const p = normalizePool(pool);
  const d = Math.trunc(Number(delta) || 0);
  // 管理员：user_points 里是 -1 哨兵，两个池都不做变动。
  // 调用方已知 isAdmin 时直接短路，省掉热路径一次 D1 读取。
  if (opts.isAdmin) return UNLIMITED_POINTS;
  await ensurePoolSchema(db);
  const sentinel: any = await db.prepare('SELECT points FROM user_points WHERE user_id = ?')
    .bind(userId).first().catch(() => null);
  if (Number(sentinel?.points) === UNLIMITED_POINTS) return UNLIMITED_POINTS;

  let next: number;
  if (p === POOL_SHORT) {
    /* 条件原子 UPDATE + RETURNING（与 normal 池同口径）：并发扣减不双花，
       余额不足整笔不执行并抛错，不再读-算-clamp-写静默少扣。
       allowOverdraft 只给退款回滚类路径（归零不卡死）。 */
    const cur = await getShortPoints(db, userId);
    const allow = opts.allowOverdraft ? 1 : 0;
    const row: any = await db.prepare(
      `UPDATE short_points
          SET points = CASE WHEN ? = 1 THEN MAX(0, points + ?) ELSE points + ? END,
              updated_at = ?
        WHERE user_id = ? AND (? = 1 OR points + ? >= 0)
        RETURNING points`
    ).bind(allow, d, d, Date.now(), userId, allow, d).first();
    if (!row) throw new PointsInsufficientError(`单字积分不足：需要 ${-d}，当前 ${cur}`);
    next = Number(row.points);
  } else {
    // 复用既有 addPoints，保证 normal 池的「老用户补偿 / 流水口径」零变化
    const { addPoints } = await import('./points.js');
    return addPoints(db, userId, d, reason, detail, { allowOverdraft: opts.allowOverdraft });
  }
  await db.prepare(
    `INSERT INTO point_logs (user_id, delta, balance, reason, detail, pool, created_at)
     VALUES (?,?,?,?,?,?,?)`
  ).bind(userId, d, next, reason, String(detail || '').slice(0, 300), p, Date.now()).run();
  return next;
}

/** 管理员后台直接设置某一池的余额；返回设置后的值。 */
export async function setPoolPoints(
  db, userId, pool: PointPool, value: number, reason = '管理员设置',
): Promise<number> {
  const p = normalizePool(pool);
  const n = Math.max(0, Math.trunc(Number(value) || 0));
  const cur = p === POOL_SHORT
    ? await getShortPoints(db, userId)
    : await (async () => {
        const { getPoints } = await import('./points.js');
        return getPoints(db, userId, POINT_DEFAULTS.initial);
      })();
  return addPoolPoints(db, userId, p, n - cur, 'admin_set', reason);
}

/**
 * AI 驳回 / 后台驳回时，把本次申请扣的积分**退回原池**。
 * `apply_pool` 缺失（老记录）一律按 normal 处理，与历史流水一致。
 */
export async function refundToPool(
  db, userId, pool: PointPool, amount: number, detail: string,
): Promise<number> {
  return addPoolPoints(db, userId, pool, Math.abs(Math.trunc(Number(amount) || 0)), 'refund', detail);
}
