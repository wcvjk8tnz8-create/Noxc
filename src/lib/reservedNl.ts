/**
 * 指定域名 · NodeLoc 能量（NL）定价（单一真源）
 *
 * 旧版只服务「系统保留名称」：普通用户原本不能申请 www/mail/admin…，
 * 开启后可以用 NL 在官方收银台买下。现在按站长要求扩展到**任意指定域名**：
 * 后台价格表里写 `abc=20`，abc 就能（且只能，默认）用 20 NL 买。
 *
 * 三个层次，互不串味：
 *   1) 逐名定价表 nl_reserved_nl_prices 命中 → 用该价，**不论是不是保留名**；
 *      `abc=0` 显式关闭；命中的名称默认「NL 专售」，普通积分申请被拒，
 *      避免「用积分/免费渠道绕过 NL 定价」。
 *   2) 系统保留名 → 用默认价 nl_reserved_nl_default（默认 20 NL），旧行为保留。
 *   3) nl_reserved_nl_all=1 → 所有**可用**名称都按默认价开放 NL 入口。
 *
 * NL ↔ 积分比例对齐能量充值：nlPayConfig.pointsPer100（默认 300，即
 * 100 NL = 300 积分、1 NL = 3 积分）。同一份 settingsCache Map 顺带读出，
 * **0 次额外 D1**。于是 `abc=20` 在注册页会显示「20 NL ≈ 60 积分」。
 * 下单仍按 NL 整数走 NodeLoc 收银台，等值积分只是展示与审计口径，
 * 不扣本站积分、不进积分池。
 *
 * 判定只读 settingsCache（稳态 0 次 D1），/check、普通申请拦截、下单、
 * 查单确认四处共用 nlOfferOf，避免「页面显示一个价、实际扣另一个价」。
 *
 * 2026-12-06 追加「指定根域名用 NL 注册」：站长选一个后缀（如 noxc.uk），
 * 该后缀下**所有可用名称**一律按 nl_root_nl_price（默认 20 NL）走收银台，
 * 其它后缀仍走积分。价格优先级：逐名定价 > 后缀价 > 保留名默认价。
 * NL ↔ 积分比例与能量充值同真源（默认 1 NL = 3 积分），于是
 * 20 NL ≈ 60 积分 —— 正好「用 20 NL 买一个子域名」。
 *
 * 2026-12-11 追加「合作后缀限时统一价」：站长要求 fj.kg 与**所有**
 * Zerexa 后缀（含 3fmc / mikufans 等 web3 单标签）统一 50 NL / 个，
 * 限时到 2026-12-31（含当天，北京时间），2027-01-01 00:00 起自动变
 * 150 NL / 个。服务端按 Date.now() 判定，**不依赖后台手动改价**；
 * /check、下单、查单确认、/api/config 全部走同一个
 * partnerScheduledPrice()，切换瞬间不会出现「页面 50、下单 150」。
 * 下单时把当时的价锁进 nodeloc_energy_orders.amount，确认阶段只读
 * 订单金额、不重算报价，所以跨零点付款仍按锁定的 50 NL 发货。
 */
import { readSetting } from './settingsCache.js';
import { NL_PAY_DEFAULTS } from './nodelocPay.js';

export const RESERVED_NL_KEYS = {
  enabled: 'nl_reserved_nl_enabled',
  defaultPrice: 'nl_reserved_nl_default',
  prices: 'nl_reserved_nl_prices',
  /** 所有可用名称都按默认价开放 NL 入口（默认关，只开放指定/保留名） */
  allNames: 'nl_reserved_nl_all',
  /** 指定名单 / 全开模式下的名称必须走 NL 通道，普通积分申请被拒（默认开） */
  exclusive: 'nl_reserved_nl_exclusive',
  /** 指定一个根域名：该后缀下所有可用名称都用 NL 注册（默认关） */
  rootEnabled: 'nl_root_nl_enabled',
  /** 哪个后缀（小写、不带点） */
  rootDomain: 'nl_root_nl_domain',
  /** 该后缀每个子域名多少 NL（默认 20 ≈ 60 积分） */
  rootPrice: 'nl_root_nl_price',
  /* ★ Zerexa 合作后缀：整条后缀强制走 NL 收银台，价格按后缀分别设定。
     与 zerexa 站长约定（2026-12-10）：fj.kg = 500 NL，其它 Zerexa 后缀
     （含 web3 / handshake 类如 3fmc / mikufans）= 100 NL。
     付款进本站站长账（不是对方账），积分 / 免费 / 优惠码一律不可绕过。 */
  partnerEnabled: 'nl_partner_nl_enabled',
  partnerPrices: 'nl_partner_nl_prices',
  partnerDefaultPrice: 'nl_partner_nl_default',
} as const;

/** 默认 20 NL ≈ 60 积分（1:3），对应「用 20 NL 买一个子域名」 */
export const RESERVED_NL_DEFAULT_PRICE = 20;
/** 指定根域名模式的独立默认价，同样是 20 NL ≈ 60 积分。
    独立于「保留名默认价」，避免旧库里那个 100 NL 默认值把新口径带偏。 */
export const RESERVED_NL_ROOT_DEFAULT_PRICE = 20;
/** 其它 Zerexa 后缀默认 100 NL / 个（站长与 user94 约定） */
export const PARTNER_NL_DEFAULT_PRICE = 100;
/** fj.kg 单独 500 NL / 个；老库没写过定价表时的内置默认值。
 *  ★ 2026-12-11 起这张表只用于「0 = 关闭该后缀」，实际价格一律由
 *    partnerScheduledPrice() 的限时统一价覆盖（见下方常量）。 */
export const PARTNER_NL_DEFAULT_PRICES: Record<string, number> = { 'fj.kg': 500 };

/* ── 合作后缀限时统一价 ───────────────────────────────────────────────
   站长 2026-12-11：「fj.kg 和所有的改成 50nl 限时到 12/31，12/31 过后
   价格改成 150nl/个」。按北京时间（UTC+8）判定：
     促销 = now < 2027-01-01 00:00:00 +08:00 = 2026-12-31T16:00:00Z
   到点自动切，不需要任何人来改后台、不需要定时任务、不写库。
   三个数都允许用 settings 覆盖（同一份 settingsCache，0 次额外 D1），
   但默认值就是站长要的 50 / 150 / 12-31。                              */
export const PARTNER_PROMO_PRICE = 50;
export const PARTNER_REGULAR_PRICE = 150;
/** 促销截止（不含）：北京时间 2027-01-01 00:00:00 */
export const PARTNER_PROMO_END_ISO = '2026-12-31T16:00:00Z';
export const PARTNER_PROMO_END_MS = Date.parse(PARTNER_PROMO_END_ISO);

export const PARTNER_PRICE_KEYS = {
  promo: 'nl_partner_promo_price',
  regular: 'nl_partner_regular_price',
  end: 'nl_partner_promo_end',
} as const;

export type PartnerPriceSchedule = {
  promoPrice: number;
  regularPrice: number;
  /** 促销截止时间戳（毫秒，不含） */
  endsAt: number;
  endsAtIso: string;
};

export const DEFAULT_PARTNER_PRICE_SCHEDULE: PartnerPriceSchedule = {
  promoPrice: PARTNER_PROMO_PRICE,
  regularPrice: PARTNER_REGULAR_PRICE,
  endsAt: PARTNER_PROMO_END_MS,
  endsAtIso: PARTNER_PROMO_END_ISO,
};

/** settings 里的截止时间：毫秒数或 ISO 字符串都接受，非法值回落内置默认。 */
export function parsePartnerPromoEnd(v: unknown): number {
  const raw = String(v ?? '').trim();
  if (!raw) return PARTNER_PROMO_END_MS;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : PARTNER_PROMO_END_MS;
}

export type PartnerEffectivePrice = {
  price: number;
  phase: 'promo' | 'regular';
  promoPrice: number;
  regularPrice: number;
  endsAt: number;
  endsAtIso: string;
  /** 当前阶段结束后/开始前对应的另一档价格，给前端做「限时」提示 */
  nextPrice: number;
};

/** 纯函数：给定配置与时刻，算出此刻合作后缀该收多少 NL。
 *  /check、下单、查单、/api/config、后台共用这一处，绝不各算各的。 */
export function partnerScheduledPrice(
  schedule?: Partial<PartnerPriceSchedule> | null,
  now: number = Date.now(),
): PartnerEffectivePrice {
  const positive = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 && n <= MAX_PRICE ? n : fallback;
  };
  const promoPrice = positive(schedule?.promoPrice, PARTNER_PROMO_PRICE);
  const regularPrice = positive(schedule?.regularPrice, PARTNER_REGULAR_PRICE);
  const endsAt = Number.isFinite(Number(schedule?.endsAt)) && Number(schedule?.endsAt) > 0
    ? Number(schedule?.endsAt) : PARTNER_PROMO_END_MS;
  const phase: 'promo' | 'regular' = now < endsAt ? 'promo' : 'regular';
  return {
    price: phase === 'promo' ? promoPrice : regularPrice,
    phase, promoPrice, regularPrice, endsAt,
    endsAtIso: new Date(endsAt).toISOString(),
    nextPrice: phase === 'promo' ? regularPrice : promoPrice,
  };
}
/** 100 NL 兑换多少积分的默认比例（1:3 → 300）；管理员可在能量后台改 */
export const NL_POINTS_PER_100_KEY = 'nl_pay_points_per_100';
const MAX_PRICE = 1_000_000;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** 逐名定价表：`abc=20,www=500,ai=0`，非法项静默丢弃。 */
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

/** 存库前序列化（去重、去空格、保留 0 = 显式关闭）。 */
/** 根域名归一：小写、去尾点、去首尾空白。不接受 scheme / 路径。 */
export function normalizeRoot(v: unknown): string {
  return String(v ?? '').trim().toLowerCase().replace(/\.+$/, '');
}

export function serializeReservedNlPrices(map: Record<string, number>): string {
  return Object.entries(map || {})
    .filter(([l, n]) => LABEL_RE.test(l) && Number.isInteger(n) && n >= 0 && n <= MAX_PRICE)
    .map(([l, n]) => `${l}=${n}`)
    .join(',')
    .slice(0, 4000);
}

/** 合作后缀定价表：`fj.kg=500,awa.bz=100,3fmc=100`。
 *  后缀允许单标签（handshake / web3 TLD 如 3fmc、mikufans），
 *  也允许带点（fj.kg、awa.bz）。0 = 显式关闭该后缀的 NL 通道。 */
const PARTNER_ROOT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
export function parsePartnerNlPrices(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const seg of String(raw ?? '').split(/[\s,，;；]+/)) {
    const i = seg.search(/[:=]/);
    if (i <= 0) continue;
    const root = normalizeRoot(seg.slice(0, i));
    const n = Number(seg.slice(i + 1).trim());
    if (!PARTNER_ROOT_RE.test(root) || !Number.isInteger(n) || n < 0 || n > MAX_PRICE) continue;
    out[root] = n;
  }
  return out;
}
export function serializePartnerNlPrices(map: Record<string, number>): string {
  return Object.entries(map || {})
    .filter(([r, n]) => PARTNER_ROOT_RE.test(normalizeRoot(r))
      && Number.isInteger(n) && n >= 0 && n <= MAX_PRICE)
    .map(([r, n]) => `${normalizeRoot(r)}=${n}`).join(',').slice(0, 4000);
}

function clampPrice(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_PRICE ? n : fallback;
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** 1 NL = 多少积分（展示 / 审计口径）。与能量充值同真源。 */
export async function nlPointsPerEnergy(env: any): Promise<number> {
  const per100 = clampInt(
    await readSetting(env, NL_POINTS_PER_100_KEY),
    NL_PAY_DEFAULTS.pointsPer100, 1, 100000,
  );
  return per100 / 100;
}

/** 后台展示用完整配置。 */
export async function reservedNlConfig(env: any) {
  const enabled = String(await readSetting(env, RESERVED_NL_KEYS.enabled) ?? '0').trim() === '1';
  const defaultPrice = clampPrice(
    await readSetting(env, RESERVED_NL_KEYS.defaultPrice), RESERVED_NL_DEFAULT_PRICE,
  );
  const prices = parseReservedNlPrices(await readSetting(env, RESERVED_NL_KEYS.prices));
  const allNames = String(await readSetting(env, RESERVED_NL_KEYS.allNames) ?? '0').trim() === '1';
  const exclusive = String(await readSetting(env, RESERVED_NL_KEYS.exclusive) ?? '1').trim() !== '0';
  /* 指定根域名：独立于「逐名 / 保留名 / 全开」那一组开关，两种模式可单独开。 */
  const rootEnabled = String(await readSetting(env, RESERVED_NL_KEYS.rootEnabled) ?? '0').trim() === '1';
  const rootDomain = normalizeRoot(await readSetting(env, RESERVED_NL_KEYS.rootDomain));
  const rootPrice = clampPrice(
    await readSetting(env, RESERVED_NL_KEYS.rootPrice), RESERVED_NL_ROOT_DEFAULT_PRICE,
  );
  /* 合作后缀定价：老库没写过 → 用内置默认表（fj.kg=500）；
     默认价 100 覆盖所有已开放但表里没单独写的 Zerexa 后缀。 */
  const partnerRaw = await readSetting(env, RESERVED_NL_KEYS.partnerPrices);
  const partnerPrices = partnerRaw === undefined || String(partnerRaw).trim() === ''
    ? { ...PARTNER_NL_DEFAULT_PRICES } : parsePartnerNlPrices(partnerRaw);
  const partnerEnabled = String(await readSetting(env, RESERVED_NL_KEYS.partnerEnabled) ?? '1').trim() !== '0';
  const partnerDefaultPrice = clampPrice(
    await readSetting(env, RESERVED_NL_KEYS.partnerDefaultPrice), PARTNER_NL_DEFAULT_PRICE,
  );
  /* 限时统一价配置：三个 key 都从同一份 settingsCache 读，稳态 0 次额外 D1。
     这里只返回「配置」不算「此刻价格」——各调用点用各自的 Date.now() 调
     partnerScheduledPrice()，避免配置层把时间冻结在缓存里。 */
  const endsAt = parsePartnerPromoEnd(await readSetting(env, PARTNER_PRICE_KEYS.end));
  const partnerSchedule: PartnerPriceSchedule = {
    promoPrice: clampPrice(await readSetting(env, PARTNER_PRICE_KEYS.promo), PARTNER_PROMO_PRICE) || PARTNER_PROMO_PRICE,
    regularPrice: clampPrice(await readSetting(env, PARTNER_PRICE_KEYS.regular), PARTNER_REGULAR_PRICE) || PARTNER_REGULAR_PRICE,
    endsAt,
    endsAtIso: new Date(endsAt).toISOString(),
  };
  /* ★ channelEnabled 必须保持原义：只代表「指定域名 / 指定根域名」两种模式。
     把它跟合作通道合并会让「关掉指定根域名模式 = NL 通道整体关闭」这条既有
     契约失效，也会让 /reserved/config 在所有站点上永远显示已启用。
     合作通道单独算：只有 partner_api_config 里真有开放后缀时才算启用。 */
  let partnerRoots: string[] = [];
  try {
    const rawCfg = JSON.parse(String(await readSetting(env, 'partner_api_config') || '{}'));
    if (Array.isArray(rawCfg.roots)) partnerRoots = rawCfg.roots.map((x: any) => normalizeRoot(x)).filter(Boolean);
  } catch { /* 没配置过合作方 → 空数组 */ }
  const partnerChannelEnabled = partnerEnabled && partnerRoots.length > 0;
  const channelEnabled = enabled || rootEnabled;
  const pointsPerEnergy = await nlPointsPerEnergy(env);
  return {
    enabled, defaultPrice, prices, allNames, exclusive,
    rootEnabled, rootDomain, rootPrice,
    partnerEnabled, partnerPrices, partnerDefaultPrice, partnerSchedule,
    partnerRoots, partnerChannelEnabled,
    /** 指定域名 / 指定根域名 两模式的开关（保持原义，回归 P13 依赖） */
    channelEnabled,
    /** 任一 NL 通道可用： /reserved/config 用这个，合作通道独立也放行 */
    anyChannelEnabled: channelEnabled || partnerChannelEnabled,
    pointsPerEnergy,
  };
}

export type NlOffer = {
  /** 是否可以走 NL 通道（价格 > 0 且总开关开） */
  enabled: boolean;
  /** 总开关（不含价格判断），后台界面用 */
  configEnabled: boolean;
  price: number;
  defaultPrice: number;
  /** custom = 逐名指定；partner = 合作后缀限时统一价；
      root = 指定后缀统一价；default = 保留名默认价 */
  source: 'custom' | 'partner' | 'root' | 'default';
  /** 当前名称是否命中「指定根域名用 NL 注册」 */
  rootMode: boolean;
  /** 生效的指定后缀（后台展示用） */
  rootDomain: string;
  /** 该名称是否由站长明确指定（逐名表命中），决定专售拦截 */
  listed: boolean;
  /** 是否系统保留名 */
  isReserved: boolean;
  /** 是否必须用 NL（普通积分申请被拒） */
  exclusive: boolean;
  /** 当前后缀是否为「合作方 NL 专售」 */
  partnerMode: boolean;
  /** 此刻合作后缀统一价（未启用/非合作后缀为 0），用于前端限时提示与兜底文案 */
  partnerPrice: number;
  /** promo = 限时 50 NL 阶段；regular = 12/31 之后 150 NL；'' = 非合作后缀 */
  partnerPhase: 'promo' | 'regular' | '';
  /** 限时截止时间戳（毫秒），前端可自己算倒计时 */
  partnerPromoEndAt: number;
  /** 另一档价格（限时阶段给 150，常规阶段回显 50） */
  partnerNextPrice: number;
  /** 1 NL 折多少积分 */
  pointsPerEnergy: number;
  /** 等值积分 = price × pointsPerEnergy（向下取整，仅展示/审计） */
  pointsEquivalent: number;
};

/**
 * 某个名称的 NL 报价（/check、下单、查单确认共用）。
 * @param isReserved 是否系统保留名（由 lookupLabel 一次查好传入，避免重复读名单）
 * @param available  名称是否空闲；已占用的普通名称不给报价（下单必冲突）
 */
export async function nlOfferOf(
  env: any, label: string, isReserved = false, available = true, root = '',
): Promise<NlOffer> {
  const cfg = await reservedNlConfig(env);
  const l = String(label || '').trim().toLowerCase();
  /* ★ 合作方后缀：整条后缀强制 NL 收银台。价格一律由限时统一价决定。
     白名单以 partner_api_config 里实际开放的 roots 为准（settingsCache，
     稳态 0 次额外 D1）—— 即使站长用旧后台保存 roots、定价表还没同步，
     也不会出现「能用积分免费注册合作域名」的漏洞。
     web3 / handshake 单标签后缀（3fmc / mikufans）同样命中。
     这里的 key 字面量与 partnerApi.ts 的 PARTNER_CONFIG_KEY 一致，
     回归里有断言防漂移；刻意不 import 以避免模块环。 */
  const partnerRootNorm = normalizeRoot(root);
  /* 复用 reservedNlConfig 里读好的合作后缀白名单，避免重复解析 settings */
  const partnerRoots: string[] = cfg.partnerRoots || [];
  const isPartnerRoot = !!(partnerRootNorm && partnerRoots.includes(partnerRootNorm));
  const tableHit = Object.prototype.hasOwnProperty.call(cfg.partnerPrices, partnerRootNorm);
  const tablePrice = tableHit ? cfg.partnerPrices[partnerRootNorm] : cfg.partnerDefaultPrice;
  /* ★ 限时统一价（2026-12-11 站长口径）：所有合作后缀一律按当前阶段价，
     fj.kg 与 web3 单标签后缀同价，覆盖老库里残留的 fj.kg=500 / 其它=100。
     表里显式写 0 仍然有效 = 关闭该后缀 NL 通道，其余值一律不参与定价。 */
  const scheduled = partnerScheduledPrice(cfg.partnerSchedule, Date.now());
  const partnerPrice = tablePrice === 0 ? 0 : scheduled.price;
  const partnerMode = !!(partnerRootNorm && cfg.partnerEnabled && isPartnerRoot
    && partnerPrice !== undefined && partnerPrice > 0);
  /* ★ 指定根域名：当前查询/申请的后缀命中 → 该后缀下所有可用名称按 rootPrice 走 NL。
     不传 root（旧调用点）时行为与之前完全一致，不误伤其它后缀。 */
  const rootNorm = normalizeRoot(root);
  const rootMatch = !!(rootNorm && cfg.rootEnabled && cfg.rootDomain
    && rootNorm === cfg.rootDomain);
  /* 逐名定价表只在「逐名/保留名模式」开启时生效：只开根域名模式时，
     之前残留的价格表不该悄悄改写该后缀的统一价（两种模式互不干扰）。 */
  const custom = cfg.enabled ? cfg.prices[l] : undefined;
  const listed = custom !== undefined;
  /* 价格优先级：逐名 > 后缀 > 保留名默认价 */
  const price = listed ? custom : partnerMode ? partnerPrice!
    : rootMatch ? cfg.rootPrice : cfg.defaultPrice;

  /* 名单里显式写 0 = 这个名称彻底不开放 NL（即使它是保留名/全开/指定后缀） */
  const hardOff = listed && price <= 0;
  /* 只有「对应模式真的开着」才给报价：只开了根域名模式时，
     别的后缀上的保留名不能顺带拿到 NL 报价。 */
  const eligible = partnerMode || rootMatch
    || (cfg.enabled && (listed || isReserved || (cfg.allNames && available)));
  /* 合作后缀不依赖「指定域名/指定根域名」总开关：它自己就是一条独立通道 */
  const channelOn = partnerMode || cfg.channelEnabled;
  const enabled = channelOn && !hardOff && price > 0 && eligible
    && (isReserved || available);

  return {
    enabled,
    configEnabled: partnerMode || cfg.channelEnabled,
    price: price > 0 ? price : 0,
    defaultPrice: cfg.defaultPrice,
    source: listed ? 'custom' : partnerMode ? 'partner'
      : rootMatch ? 'root' : 'default',
    rootMode: rootMatch,
    partnerMode,
    partnerPrice: isPartnerRoot ? scheduled.price : 0,
    partnerPhase: isPartnerRoot ? scheduled.phase : '',
    partnerPromoEndAt: isPartnerRoot ? scheduled.endsAt : 0,
    partnerNextPrice: isPartnerRoot ? scheduled.nextPrice : 0,
    rootDomain: cfg.rootDomain,
    listed,
    isReserved: !!isReserved,
    /* 指定后缀下**一律专售**（含系统保留名），否则能用积分/免费渠道绕过；
       关闭全局 exclusive 开关则允许积分并行。 */
    /* 合作后缀一律专售：关掉全局 exclusive 也不允许积分并行，
       否则用户能用免费/优惠码渠道绕过站长与对方定好的 NL 价格。 */
    exclusive: partnerMode || (cfg.exclusive && (rootMatch || (!isReserved && (listed || cfg.allNames)))),
    pointsPerEnergy: cfg.pointsPerEnergy,
    pointsEquivalent: price > 0 ? Math.floor(price * cfg.pointsPerEnergy) : 0,
  };
}

/** 后台保存校验：逐名定价里若出现系统保留名之外的名称，也要能配 */
export function isNlListed(prices: Record<string, number>, label: string): boolean {
  return Object.prototype.hasOwnProperty.call(prices, String(label || '').trim().toLowerCase());
}

/** 向后兼容：旧调用点仍取「保留名价格」，内部统一走 nlOfferOf。 */
export async function reservedNlPriceOf(env: any, label: string) {
  const o = await nlOfferOf(env, label, true, true);
  return {
    enabled: o.enabled,
    configEnabled: o.configEnabled,
    price: o.price,
    defaultPrice: o.defaultPrice,
    source: o.source,
    pointsPerEnergy: o.pointsPerEnergy,
    pointsEquivalent: o.pointsEquivalent,
  };
}
