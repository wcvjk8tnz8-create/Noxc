/**
 * 「欠能量」闸门 · 暂时性限制
 *
 * 规则：用积分兑换过 NodeLoc 能量、且能量还没付回的账号，进入网页后
 * **任何功能都不可用**，直到付回等量能量（或站长确认线下追回）。
 * 付回完成 / 撤销 / 确认追回后自动解除，不是永久封禁。
 *
 * 判定口径：存在 kind='out' 且状态为 pending / processing / completed / disputed 的订单。
 *   · 付回单（kind='refund'）只有被服务端查单确认完成，原单才会变成
 *     refunded，届时自然不再命中；只生成收银台不算还清。
 *   · 管理员豁免（否则站长自己进不了后台解除）。
 *
 * 读取额度：闸门开关走 settingsCache（稳态 0 次 D1），债务状态按 user_id
 * 做 30 秒 isolate 缓存，写操作主动失效。静态资源 / 公开接口整段跳过，
 * 不会重演之前 1.52M/5M 的每请求查询问题。
 */
import { readSetting } from './settingsCache.js';

export const ENERGY_DEBT_GATE_KEY = 'nl_energy_debt_gate';
export const ENERGY_DEBT_CODE = 'ENERGY_DEBT_REQUIRED';
const DEBT_TTL = 30_000;

export type DebtOrder = {
  orderId: string;
  amount: number;
  points: number;
  status: string;
  createdAt: number;
  toUsername: string;
  paybackOrderId: string;
  paybackUrl: string;
};

export type EnergyDebt = {
  gateEnabled: boolean;
  blocked: boolean;
  totalEnergy: number;
  totalPoints: number;
  orders: DebtOrder[];
};

/** 站长可在「站点设置 → NodeLoc 能量兑换」临时关掉整个闸门；缺省开启。 */
export async function energyDebtGateEnabled(env: any): Promise<boolean> {
  const v = await readSetting(env, ENERGY_DEBT_GATE_KEY);
  return String(v ?? '1').trim() !== '0';
}

const cache = new Map<number, { at: number; data: EnergyDebt }>();

/* ── 全站「欠能量用户集合」缓存 ─────────────────────────────────────────
   闸门挂在每条非白名单 API 上。旧版对每个登录用户每个请求都跑一次
   `SELECT ... FROM nodeloc_energy_orders WHERE user_id = ?`（连子查询带出
   付回单），页面首屏 5~8 个接口就是 5~8 次 D1。绝大多数用户根本没有欠单。

   改成：每个 isolate / 每个 D1 binding 每 30 秒只查一次
   `SELECT DISTINCT user_id ...`，得到全站欠款用户集合；不在集合里的用户
   直接放行，0 次 per-user 查询。集合按 env.DB 隔离，回归多库不串数据。
   订单状态变更 / 闸门开关切换都会清掉它，不会把人锁住或漏锁。 */
type DebtorSet = { at: number; set: Set<number> };
let debtorCaches = new WeakMap<object, DebtorSet>();
const fallbackDebtors: DebtorSet = { at: 0, set: new Set() };

function debtorCacheFor(env: any): DebtorSet {
  const db = env?.DB;
  if (!db || typeof db !== 'object') return fallbackDebtors;
  let m = debtorCaches.get(db as object);
  if (!m) { m = { at: 0, set: new Set() }; debtorCaches.set(db as object, m); }
  return m;
}

/** 清空所有 isolate 缓存（改开关 / 回归时用）。 */
export function clearEnergyDebtCache(): void {
  cache.clear();
  debtorCaches = new WeakMap<object, DebtorSet>();
  fallbackDebtors.at = 0;
  fallbackDebtors.set.clear();
}

/** 用户状态变了（转出 / 付回确认 / 撤销 / 追回）立刻失效，不用等 30 秒。 */
export function invalidateEnergyDebt(userId: number | string): void {
  cache.delete(Number(userId));
  /* 集合可能刚加入或刚移除这个用户，必须整体作废 */
  debtorCaches = new WeakMap<object, DebtorSet>();
  fallbackDebtors.at = 0;
  fallbackDebtors.set.clear();
}

async function loadDebtorSet(env: any): Promise<Set<number>> {
  const box = debtorCacheFor(env);
  if (Date.now() - box.at < DEBT_TTL) return box.set;
  const set = new Set<number>();
  try {
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT user_id FROM nodeloc_energy_orders
        WHERE kind = 'out' AND status IN ('pending','processing','completed','disputed')`
    ).all();
    for (const r of (results || []) as any[]) {
      const id = Number(r?.user_id);
      if (Number.isFinite(id) && id > 0) set.add(id);
    }
  } catch { /* 表未建 / D1 抖动：fail-open，与原本 catch 口径一致，绝不误锁全站 */ }
  box.at = Date.now();
  box.set = set;
  return set;
}

/**
 * 读取某用户的债务状态。未登录 / 管理员 / 闸门关闭时 blocked=false。
 * 一条 SQL 同时带出每个欠单已生成的付回单（用于前端「继续付款」）。
 */
export async function getEnergyDebt(env: any, userId: number, role = ''): Promise<EnergyDebt> {
  const empty: EnergyDebt = {
    gateEnabled: false, blocked: false, totalEnergy: 0, totalPoints: 0, orders: [],
  };
  if (!userId || String(role) === 'admin') return { ...empty, gateEnabled: await energyDebtGateEnabled(env) };
  const gateEnabled = await energyDebtGateEnabled(env);
  if (!gateEnabled) return { ...empty, gateEnabled: false };
  const hit = cache.get(Number(userId));
  if (hit && Date.now() - hit.at < DEBT_TTL) return hit.data;

  /* 快路径：不在全站欠款集合里 → 直接返回空，连一次 per-user 查询都不打。
     集合本身由 loadDebtorSet 每 30 秒 / 每 isolate 只查一次。 */
  if (!(await loadDebtorSet(env)).has(Number(userId))) {
    const clean: EnergyDebt = { ...empty, gateEnabled: true };
    cache.set(Number(userId), { at: Date.now(), data: clean });
    return clean;
  }

  let data: EnergyDebt = { ...empty, gateEnabled: true };
  try {
    const { results } = await env.DB.prepare(
      `SELECT o.order_id, o.amount, o.points, o.status, o.created_at, o.to_username,
              (SELECT r.order_id FROM nodeloc_energy_orders r
                WHERE r.refund_of = o.order_id AND r.kind = 'refund'
                  AND r.status IN ('pending','settling','completed')
                ORDER BY r.created_at DESC LIMIT 1) AS payback_order_id,
              (SELECT r.payment_url FROM nodeloc_energy_orders r
                WHERE r.refund_of = o.order_id AND r.kind = 'refund'
                  AND r.status IN ('pending','settling','completed')
                ORDER BY r.created_at DESC LIMIT 1) AS payback_url
         FROM nodeloc_energy_orders o
        WHERE o.user_id = ? AND o.kind = 'out'
          AND o.status IN ('pending','processing','completed','disputed')
        ORDER BY o.created_at DESC LIMIT 100`
    ).bind(Number(userId)).all();
    const orders: DebtOrder[] = (results || []).map((o: any) => ({
      orderId: String(o.order_id),
      amount: Number(o.amount),
      points: Number(o.points),
      status: String(o.status),
      createdAt: Number(o.created_at),
      toUsername: String(o.to_username || ''),
      paybackOrderId: String(o.payback_order_id || ''),
      paybackUrl: String(o.payback_url || ''),
    }));
    data = {
      gateEnabled: true,
      blocked: orders.length > 0,
      totalEnergy: orders.reduce((s, o) => s + o.amount, 0),
      totalPoints: orders.reduce((s, o) => s + o.points, 0),
      orders,
    };
  } catch { /* 表未建 / D1 抖动：降级为不拦，绝不把全站误锁 */ }
  cache.set(Number(userId), { at: Date.now(), data });
  return data;
}
