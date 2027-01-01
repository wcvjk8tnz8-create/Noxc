/**
 * Z.147 · 站点策略（统一可调）
 *
 * 本系统开源、由站长授权他人部署。所有「定死了」的规则都收在这一个模块里，
 * 默认值即 Noxc 主站口径，部署者可在后台「站点设置 → 站点策略」一张卡里改，
 * 不需要改代码、不需要环境变量、不需要逐项翻菜单。
 *
 * 覆盖：
 *   · 邮箱注册开关（登录不受影响）
 *   · NodeLoc / GitHub 登录允许的邮箱域名、其它邮箱的更改宽限期
 *   · 同一 IP 段每周通过 NodeLoc / GitHub 注册的次数
 *   · 签到与兑换门槛（本站域名 / 合作域名 / fj.kg）
 *   · 短域名 NL 定价（2 字符 / 1 字符）
 *   · 界面圆角、风格切换独立页
 */
import { pickSettings } from './settingsCache.js';

export type SitePolicy = {
  emailSignupEnabled: boolean;
  oauthEmailDomains: string[];
  oauthEmailChangeDays: number;
  oauthIpWeeklyLimit: number;
  oauthFpWeeklyLimit: number;
  fingerprintEnabled: boolean;
  checkinPartnerRequired: number;
  checkinFjkgDays: number;
  checkinLastDayOff: boolean;
  shortLabelPrice: number;
  singleLabelPrice: number;
  roundCorners: boolean;
  /** 域名转移码有效期（小时），默认 72 */
  transferCodeTtlHours: number;
};

/** 永不从第三方登录允许清单里剔除的域名（站长口径：不要把 @nodeloc.com 封了） */
export const PROTECTED_OAUTH_EMAIL_DOMAINS = ['nodeloc.com'];

/** 后台即便把清单改成别的，受保护域名也强制并入，不追溯误伤 */
export function withProtectedDomains(list: string[]): string[] {
  return [...new Set([...list, ...PROTECTED_OAUTH_EMAIL_DOMAINS])];
}

export const POLICY_DEFAULTS: SitePolicy = {
  emailSignupEnabled: false,
  oauthEmailDomains: withProtectedDomains(['gmail.com', 'googlemail.com', 'qq.com', 'hotmail.com', 'outlook.com', 'foxmail.com']),
  oauthEmailChangeDays: 14,
  oauthIpWeeklyLimit: 1,
  oauthFpWeeklyLimit: 1,
  fingerprintEnabled: true,
  checkinPartnerRequired: 10,
  checkinFjkgDays: 30,
  checkinLastDayOff: true,
  shortLabelPrice: 100,
  singleLabelPrice: 200,
  roundCorners: true,
  transferCodeTtlHours: 72,
};

export const POLICY_KEYS = [
  'email_signup_enabled', 'oauth_email_domains', 'oauth_email_change_days',
  'oauth_ip_weekly_limit', 'oauth_fp_weekly_limit', 'fingerprint_enabled',
  'checkin_partner_required', 'checkin_fjkg_days',
  'checkin_last_day_off', 'short_label_price', 'single_label_price', 'round_corners',
  'transfer_code_ttl_hours',
] as const;

/** 这些值进 /api/config 是公开的（不含任何密钥），可安全下发前端。 */
export function publicPolicy(p: SitePolicy) {
  return {
    emailSignupEnabled: p.emailSignupEnabled,
    oauthEmailDomains: p.oauthEmailDomains,
    oauthEmailChangeDays: p.oauthEmailChangeDays,
    oauthFpWeeklyLimit: p.oauthFpWeeklyLimit,
    fingerprintEnabled: p.fingerprintEnabled,
    checkinPartnerRequired: p.checkinPartnerRequired,
    checkinFjkgDays: p.checkinFjkgDays,
    checkinLastDayOff: p.checkinLastDayOff,
    shortLabelPrice: p.shortLabelPrice,
    singleLabelPrice: p.singleLabelPrice,
    roundCorners: p.roundCorners,
    transferCodeTtlHours: p.transferCodeTtlHours,
    siteStylePath: '/site-style',
  };
}

/** 逗号分隔 → 规范化域名，去重去空；允许以 . 开头 */
export function parseDomains(raw: unknown): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const part of String(raw ?? '').split(/[,\n]/)) {
    const d = part.trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');
    if (!d || seen.has(d)) continue;
    seen.add(d); out.push(d);
  }
  return out;
}

function num(v: unknown, d: number, min = 0, max = 100000): number {
  const n = Number(v);
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.min(max, Math.max(min, Math.floor(n))) : d;
}
function bool(v: unknown, d: boolean): boolean {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === '') return d;
  return !['0', 'false', 'off', 'no'].includes(s);
}

export function policyFromMap(m: Record<string, string | undefined>): SitePolicy {
  const d = POLICY_DEFAULTS;
  return {
    emailSignupEnabled: bool(m.email_signup_enabled, d.emailSignupEnabled),
    oauthEmailDomains: withProtectedDomains(
      m.oauth_email_domains !== undefined && String(m.oauth_email_domains).trim()
        ? parseDomains(m.oauth_email_domains) : d.oauthEmailDomains),
    oauthEmailChangeDays: num(m.oauth_email_change_days, d.oauthEmailChangeDays, 0, 365),
    oauthIpWeeklyLimit: num(m.oauth_ip_weekly_limit, d.oauthIpWeeklyLimit, 0, 100),
    oauthFpWeeklyLimit: num(m.oauth_fp_weekly_limit, d.oauthFpWeeklyLimit, 0, 100),
    fingerprintEnabled: bool(m.fingerprint_enabled, d.fingerprintEnabled),
    checkinPartnerRequired: num(m.checkin_partner_required, d.checkinPartnerRequired, 0, 3650),
    checkinFjkgDays: num(m.checkin_fjkg_days, d.checkinFjkgDays, 0, 31),
    checkinLastDayOff: bool(m.checkin_last_day_off, d.checkinLastDayOff),
    shortLabelPrice: num(m.short_label_price, d.shortLabelPrice, 0, 100000),
    singleLabelPrice: num(m.single_label_price, d.singleLabelPrice, 0, 100000),
    roundCorners: bool(m.round_corners, d.roundCorners),
    transferCodeTtlHours: num(m.transfer_code_ttl_hours, d.transferCodeTtlHours, 1, 720),
  };
}

/** settings 查不到（表未建 / D1 抖动）时安全回落默认值，不让注册挂掉。 */
export async function sitePolicy(env: any): Promise<SitePolicy> {
  let m: Record<string, string> = {};
  try { m = (await pickSettings(env, POLICY_KEYS as unknown as string[])) as any; } catch { /* 回落默认 */ }
  return policyFromMap(m);
}

/** 邮箱域名是否在允许清单里（含子域） */
export function oauthEmailAllowed(mail: string, domains: string[]): boolean {
  const d = String(mail || '').trim().toLowerCase().split('@').pop() || '';
  return domains.some((x) => d === x || d.endsWith('.' + x));
}

/** IP 段：IPv4 取前三段 /24，IPv6 取前四组 /64，其它原样。 */
export function ipSegment(ip: string): string {
  const s = String(ip || '').trim().toLowerCase().split('%')[0];
  if (!s) return '';
  if (s.includes(':')) return s.split(':').slice(0, 4).join(':') + '/64';
  const p = s.split('.');
  return p.length === 4 ? p.slice(0, 3).join('.') + '/24' : s;
}

/** 自然周键（周一为一周起点，站点时区 UTC+8） */
export function weekKey(ts = Date.now()): string {
  const d = new Date(ts + 8 * 3600 * 1000);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

/** 站点时区的日历日 YYYY-MM-DD */
export function siteDay(ts = Date.now()): string {
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 31 号不能签到，1–30 号能；可由后台关闭这条限制。 */
export function checkinDayAllowed(day: string, p: SitePolicy): boolean {
  if (!p.checkinLastDayOff) return true;
  return Number(String(day).slice(-2)) <= 30;
}

/** 短域名 NL 定价：1 字符 / 2 字符；0 或空返回 0（表示不额外收费）。 */
export function shortLabelPriceOf(label: unknown, p: SitePolicy): number {
  const l = String(label ?? '').trim().toLowerCase();
  if (l.length === 1) return p.singleLabelPrice;
  if (l.length === 2) return p.shortLabelPrice;
  return 0;
}

/** 该后缀需要多少签到；返回 {total: 累计次数门槛, month: 当月天数门槛} */
export function checkinGateFor(root: string, partnerRoots: string[], p: SitePolicy) {
  const r = String(root || '').trim().toLowerCase().replace(/\.+$/, '');
  if (r === 'fj.kg') return { kind: 'fjkg' as const, total: 0, month: p.checkinFjkgDays };
  if (partnerRoots.includes(r)) return { kind: 'partner' as const, total: p.checkinPartnerRequired, month: 0 };
  return { kind: 'local' as const, total: 0, month: 0 };
}
