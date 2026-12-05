/**
 * 保留域名 · NodeLoc 能量（NL）兑换定价（单一真源）
 *
 * 系统保留名称（www / mail / admin …）普通用户原本完全不能申请。
 * 开启后，用户可以用 NodeLoc 能量在官方收银台「买」下某个保留名称；
 * 价格由站长在「站点设置 → 保留域名」自定义：
 *   · 默认价 nl_reserved_nl_default：所有保留名统一价（默认 100 NL）
 *   · 逐名价 nl_reserved_nl_prices：`www=500,mail=300,ai=1000`
 *     命中逐名价时覆盖默认价；把某个名称设为 0 = 该名称不开放兑换。
 *
 * 判定只读 settingsCache（稳态 0 次 D1），/check、下单、查单确认三处
 * 共用 reservedNlPriceOf，避免「页面显示一个价、实际扣另一个价」。
 * 所有价格都是「能量整数」，不是钱、不是本站积分。
 */
import { readSetting } from './settingsCache.js';

export const RESERVED_NL_KEYS = {
  enabled: 'nl_reserved_nl_enabled',
  defaultPrice: 'nl_reserved_nl_default',
  prices: 'nl_reserved_nl_prices',
} as const;

export const RESERVED_NL_DEFAULT_PRICE = 100;
const MAX_PRICE = 1_000_000;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** 逐名定价表：`www=500,mail=300,ai=0`，非法项静默丢弃。 */
export function parseReservedNlPrices(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const seg of String(raw ?? '').split(/[\s,，;；]+/)) {
    const i = seg.search(/[:=]/);
    if (i <= 0) continue;
    const label = seg.slice(0, i).trim().toLowerCase();
    const n = Number(seg.slice(i + 1).trim());
    if (!LABEL_RE.test(label) || !Number.isInteger(n) || n < 0 || n > MAX_PRICE) continue;
    out[label] = n;
  }
  return out;
}

/** 存库前序列化（去重、去空格、去掉默认价可省略；保留 0 = 显式关闭）。 */
export function serializeReservedNlPrices(map: Record<string, number>): string {
  return Object.entries(map || {})
    .filter(([l, n]) => LABEL_RE.test(l) && Number.isInteger(n) && n >= 0 && n <= MAX_PRICE)
    .map(([l, n]) => `${l}=${n}`)
    .join(',')
    .slice(0, 4000);
}

function clampPrice(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_PRICE ? n : fallback;
}

/** 后台展示用完整配置。 */
export async function reservedNlConfig(env: any) {
  const enabled = String(await readSetting(env, RESERVED_NL_KEYS.enabled) ?? '0').trim() === '1';
  const defaultPrice = clampPrice(
    await readSetting(env, RESERVED_NL_KEYS.defaultPrice), RESERVED_NL_DEFAULT_PRICE,
  );
  const prices = parseReservedNlPrices(await readSetting(env, RESERVED_NL_KEYS.prices));
  return { enabled, defaultPrice, prices };
}

/**
 * 某个保留名称的兑换价。price <= 0（含逐名设 0 / 默认设 0）表示不开放。
 * 返回 source 便于前端写清「按默认价 / 按单独定价」。
 */
export async function reservedNlPriceOf(env: any, label: string) {
  const cfg = await reservedNlConfig(env);
  const l = String(label || '').trim().toLowerCase();
  const custom = cfg.prices[l];
  const price = custom !== undefined ? custom : cfg.defaultPrice;
  return {
    enabled: cfg.enabled && price > 0,
    configEnabled: cfg.enabled,
    price: price > 0 ? price : 0,
    defaultPrice: cfg.defaultPrice,
    source: custom !== undefined ? 'custom' : 'default',
  };
}
