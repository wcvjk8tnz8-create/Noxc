/**
 * 多备用网址 OAuth · 按访问域名选对应的一套应用凭据
 *
 * 问题（2026-12-06 站长口径）：
 *   「有时候可能有备用网址，所以用 OAuth 登陆会对应不上」。
 *   旧实现只有**一套** `client_id / client_secret / redirect_uri`：
 *     · 后台填了固定回调（如 https://noxc.uk/oauth/github/callback），从备用
 *       网址 nic.299282.xyz 发起登录 → provider 把 code 回调到 noxc.uk，
 *       而一次性 state 的 HttpOnly Cookie 种在 nic.299282.xyz 上 →
 *       state_mismatch，登录失败，且用户莫名跳到了主域名。
 *     · 不填固定回调、按当前 origin 生成 → Cookie 对得上，但 GitHub /
 *       NodeLoc 应用管理页只登记了主域名的回调 URI → provider 直接拒绝。
 *
 * 解法：每个备用网址在 GitHub / NodeLoc 各建一个 OAuth App，后台按「域名 →
 * 一组凭据」配置多组。授权时按当前请求 host **精确**选组，且该组的回调
 * 地址 host 必须恒等于当前 host：
 *   发起域名 = 回调域名 = Cookie 域名 → state 校验通过、会话种在原域名，
 *   用户仍停留在自己打开的备用网址上，不会「对应不上」。
 *
 * **身份仍然归并**：oauth_bindings 按 provider 侧的稳定 id（GitHub user id /
 * NodeLoc uid）唯一，不同域名的 OAuth App 拿到的是同一个 id，所以一个人不会
 * 因为换备用网址就变成两个本地账号。多组配置只是凭据与回调不同。
 *
 * 安全边界：
 *   · 未配置当前 host → 明确报错，**绝不回落到别的域名的那组**（回落正是
 *     旧版「对应不上」的根因）
 *   · 默认单套若填了固定回调且 host ≠ 当前 host，同样明确拒绝
 *   · 回调地址强制 https、path 必须是固定的 callbackPath、host 必须等于该组
 *     host；非法项静默跳过，绝不让管理员误填一个「看起来能存」的跨域配置
 *   · Secret 只经服务端保存，后台设置接口只回掩码
 *   · 配置存在 settings 表的 JSON key 里，**不改 schema.sql、不加列、不建表**
 *     （D1 95% 时不能再触发一次远程初始化）
 */
import { readSetting } from './settingsCache.js';

export type OAuthProfile = {
  /** 小写 host，可带端口；不带 scheme / 路径 */
  host: string;
  clientId: string;
  clientSecret: string;
  /** https 绝对回调地址，host 恒等于上面的 host */
  redirectUri: string;
};

/** 防止误填把 settings 行撑爆 */
export const MAX_OAUTH_PROFILES = 20;

/** 只接受纯 host（可带端口），拒绝 scheme / 路径 / 通配 / 空格 */
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/;

export function normalizeHost(v: unknown): string {
  return String(v ?? '').trim().toLowerCase();
}

export function validHost(v: unknown): boolean {
  const h = normalizeHost(v);
  return h.length > 0 && h.length <= 253 && HOST_RE.test(h);
}

/** 当前请求的 host（含端口，小写）。Worker 在反代后 c.req.url 仍是用户访问的 URL。 */
export function requestHost(c: any): string {
  try {
    return new URL(c.req.url).host.toLowerCase();
  } catch {
    return '';
  }
}

/** 解析后台保存的 JSON；坏数据一律降级为空数组，绝不让登录页挂掉。 */
export function parseOAuthProfiles(raw: unknown, callbackPath: string): OAuthProfile[] {
  let arr: any;
  try {
    arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: OAuthProfile[] = [];
  const seen = new Set<string>();
  for (const item of arr.slice(0, MAX_OAUTH_PROFILES)) {
    if (!item || typeof item !== 'object') continue;
    const host = normalizeHost(item.host);
    const clientId = String(item.clientId ?? '').trim().slice(0, 200);
    if (!validHost(host) || !clientId || seen.has(host)) continue;
    const rawUri = String(item.redirectUri ?? '').trim();
    const redirectUri = rawUri || `https://${host}${callbackPath}`;
    if (!/^https:\/\//i.test(redirectUri)) continue;
    let u: URL;
    try { u = new URL(redirectUri); } catch { continue; }
    /* 硬约束：回调 host 必须等于该组 host、path 必须是本站回调路径。
       这一条从源头堵死「跨域名回调 → state Cookie 对不上」。 */
    if (u.host.toLowerCase() !== host || u.pathname !== callbackPath) continue;
    u.protocol = 'https:';
    out.push({
      host,
      clientId,
      clientSecret: String(item.clientSecret ?? '').trim().slice(0, 300),
      redirectUri: u.toString(),
    });
    seen.add(host);
  }
  return out;
}

export function serializeOAuthProfiles(profiles: OAuthProfile[]): string {
  return JSON.stringify(profiles.map((p) => ({
    host: p.host,
    clientId: p.clientId,
    clientSecret: p.clientSecret,
    redirectUri: p.redirectUri,
  })));
}

/** 按 host 精确匹配；找不到返回 null（调用方必须明确拒绝，不许回落）。 */
export function selectOAuthProfile(profiles: OAuthProfile[], host: string): OAuthProfile | null {
  const h = normalizeHost(host);
  return profiles.find((p) => p.host === h) || null;
}

export type ResolvedCredentials = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** 命中的备用网址组；null = 用默认单套 */
  profileHost: string | null;
  /** 当前 host 没有对应配置（或默认回调指向别的域名），必须拒绝授权 */
  hostMismatch: boolean;
};

/**
 * 按当前 host 解析最终凭据。
 * 有 profiles 时**只认精确匹配**，没匹配到就 hostMismatch=true，绝不回落默认组。
 */
export function resolveCredentials(
  base: { clientId: string; clientSecret: string; redirectUri: string },
  profiles: OAuthProfile[],
  host: string,
): ResolvedCredentials {
  if (profiles.length) {
    const p = selectOAuthProfile(profiles, host);
    if (!p) {
      return { ...base, profileHost: null, hostMismatch: true };
    }
    return {
      clientId: p.clientId,
      clientSecret: p.clientSecret,
      redirectUri: p.redirectUri,
      profileHost: p.host,
      hostMismatch: false,
    };
  }
  /* 向后兼容：没配多组时仍用默认单套。但固定回调若指向别的域名，
     一样会跨域名丢 Cookie —— 明确拒绝，不要用「看起来能跑」的错配置。 */
  const fixed = String(base.redirectUri || '').trim();
  if (fixed) {
    try {
      const u = new URL(fixed);
      if (u.host.toLowerCase() !== normalizeHost(host)) {
        return { ...base, profileHost: null, hostMismatch: true };
      }
    } catch {
      return { ...base, profileHost: null, hostMismatch: true };
    }
  }
  return { ...base, profileHost: null, hostMismatch: false };
}

/** 回调地址是否落在当前请求域名上（/start 与 /callback 各校验一次）。 */
export function callbackHostMatches(c: any, redirectUri: string): boolean {
  try {
    return new URL(redirectUri).host.toLowerCase() === requestHost(c);
  } catch {
    return false;
  }
}

/**
 * 后台提交的多组配置 → 校验 + 合并旧 Secret。
 * Secret 输入框留空 = 保留该行原有的 Secret（后台设置接口只回掩码，不下发明文）。
 */
export function mergeSubmittedProfiles(
  existing: OAuthProfile[],
  submitted: unknown,
  callbackPath: string,
): { profiles?: OAuthProfile[]; error?: string } {
  if (!Array.isArray(submitted)) return { error: '备用网址配置格式不正确' };
  if (submitted.length > MAX_OAUTH_PROFILES) {
    return { error: `最多可配置 ${MAX_OAUTH_PROFILES} 组备用网址` };
  }
  const oldSecret = new Map(existing.map((p) => [`${p.host}|${p.clientId}`, p.clientSecret]));
  const rows = (submitted as any[])
    .map((r) => {
      const host = normalizeHost(r?.host);
      const clientId = String(r?.clientId ?? '').trim().slice(0, 200);
      let secret = String(r?.clientSecret ?? '').trim().slice(0, 300);
      if (!secret) secret = oldSecret.get(`${host}|${clientId}`) || '';
      return {
        host,
        clientId,
        clientSecret: secret,
        redirectUri: String(r?.redirectUri ?? '').trim(),
      };
    })
    /* 整行留空 = 删除该组 */
    .filter((r) => r.host || r.clientId);

  for (const r of rows) {
    if (!validHost(r.host)) {
      return { error: `备用网址「${r.host}」不合法：只填域名（可带端口），不要带 https:// 或路径` };
    }
    if (!r.clientId) return { error: `备用网址 ${r.host} 缺少 Client ID` };
    if (!r.clientSecret) {
      return { error: `备用网址 ${r.host} 缺少 Client Secret（已配置过的留空即可保留）` };
    }
    if (r.redirectUri && !/^https:\/\//i.test(r.redirectUri)) {
      return { error: `备用网址 ${r.host} 的回调地址必须以 https:// 开头` };
    }
  }
  const parsed = parseOAuthProfiles(rows, callbackPath);
  if (parsed.length !== rows.length) {
    return { error: '有重复域名，或回调地址的域名/路径与该组不匹配（回调须为 https://<该域名>' + callbackPath + '）' };
  }
  return { profiles: parsed };
}

/** 后台设置接口用：脱敏后的多组配置 + 每个域名该登记的回调地址清单。 */
export function publicProfiles(profiles: OAuthProfile[], mask: (v: string) => string) {
  return profiles.map((p) => ({
    host: p.host,
    clientId: p.clientId,
    secretSet: !!p.clientSecret,
    secretMasked: mask(p.clientSecret),
    redirectUri: p.redirectUri,
    callbackUrl: p.redirectUri,
  }));
}

/** 从 settings 读多组配置（走统一缓存层，命中 0 次 D1；写操作会失效缓存）。 */
export async function loadOAuthProfiles(env: any, key: string, callbackPath: string): Promise<OAuthProfile[]> {
  try {
    return parseOAuthProfiles(await readSetting(env, key), callbackPath);
  } catch {
    return [];
  }
}
