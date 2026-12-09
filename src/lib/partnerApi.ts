/**
 * 合作方深度接入 · nic.fj.kg（站长 zerexa）· 单一真源
 *
 * 站长口径：「接入 nic.fj.kg 的 api 接口…应该是 fj.kg 和 awa.bz 这两个根域名
 * 可以在 noxc 注册，不过等做完接口那些你再显示可注册」。聊天截图里对方提议
 * 「各开一个无限额的账户，互相通过 api 请求」或「深度接入，单独开接口」，
 * 站长回「這個可行」选的是后者。
 *
 * 所以这一版做两件事：
 *   A) Noxc → nic.fj.kg：按可配置适配器调对方接口注册 fj.kg / awa.bz，
 *      本地只留一条「镜像域名」挂到当前 Noxc 账号名下（配额 / 积分 /
 *      审计 / 我的域名与网页完全同口径），DNS 由合作方控制台管理。
 *   B) zerexa → Noxc：单独开一组 /api/partner/v1/* 接口，配一个无限配额的
 *      专用服务账号 + 可复制的 API key，对方服务器能直接在 Noxc 侧注册。
 *
 * ★ 两道闸，刻意分开：
 *   · ready  = 开关开 + HTTPS base + 令牌 + 后缀 + **联调测试真的通过**
 *   · visible = ready && displayRoots（后台手动「显示可注册」）
 *   接口没做完 / 没配凭据 / 没测通时，fj.kg 与 awa.bz **完全不出现在**
 *   /api/config、注册页后缀菜单、/check、开放 API /roots，直接指定也会被拒。
 *   这就是站长说的「等做完接口那些你再显示可注册」。
 *
 * 配置存 settings 的单个 JSON key，走统一配置缓存（写操作会立即失效），
 * 避免 /check 每次都直查 D1；令牌只回掩码、留空保留旧值；
 * 镜像表 partner_domains 运行时建表，不改 schema.sql、不触发 CI 远程 DDL。
 */
import { randomToken, hashPassword } from './crypto.js';
import { now } from './util.js';
import { readSetting, invalidateSettings } from './settingsCache.js';
import { normalizeDomain } from './roots.js';
import { ensureDefaultApiKey, listApiKeys } from './apiKeys.js';

export const PARTNER_CONFIG_KEY = 'partner_api_config';
export const PARTNER_DEFAULT_ROOTS = ['fj.kg', 'awa.bz'];
export const PARTNER_SERVICE_EMAIL = 'partner-zerexa@service.noxc.local';

export interface PartnerCfg {
  enabled: boolean;
  displayRoots: boolean;
  baseUrl: string;
  token: string;
  protocol: 'noxc-open-v1' | 'generic';
  roots: string[];
  endpoints: { roots: string; check: string; create: string };
  partnerName: string;
  consoleUrl: string;
  lastTestAt: number;
  lastTestOk: boolean;
  lastTestMessage: string;
  serviceUserId: number;
}

export function defaultPartnerConfig(): PartnerCfg {
  return {
    enabled: false,
    displayRoots: false,
    baseUrl: 'https://nic.fj.kg',
    token: '',
    protocol: 'noxc-open-v1',
    roots: [...PARTNER_DEFAULT_ROOTS],
    endpoints: {
      roots: '/api/open/v1/roots',
      check: '/api/open/v1/check',
      create: '/api/open/v1/domains',
    },
    partnerName: 'zerexa / nic.fj.kg',
    consoleUrl: 'https://nic.fj.kg',
    lastTestAt: 0,
    lastTestOk: false,
    lastTestMessage: '',
    serviceUserId: 0,
  };
}

function cleanRoots(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of Array.isArray(raw) ? raw : String(raw || '').split(/[\s,，]+/)) {
    const d = normalizeDomain(p);
    if (d && d.includes('.') && !seen.has(d)) { seen.add(d); out.push(d); }
  }
  return out.slice(0, 8);
}

export async function loadPartnerConfig(env: any): Promise<PartnerCfg> {
  const def = defaultPartnerConfig();
  let raw: any = null;
  try { raw = JSON.parse(String((await readSetting(env, PARTNER_CONFIG_KEY)) || '{}')); }
  catch { raw = {}; }
  if (!raw || typeof raw !== 'object') raw = {};
  const ep = raw.endpoints && typeof raw.endpoints === 'object' ? raw.endpoints : {};
  return {
    enabled: !!raw.enabled,
    displayRoots: !!raw.displayRoots,
    baseUrl: String(raw.baseUrl || def.baseUrl).trim().replace(/\/+$/, ''),
    token: String(raw.token || '').trim(),
    protocol: raw.protocol === 'generic' ? 'generic' : 'noxc-open-v1',
    roots: cleanRoots(raw.roots ?? def.roots),
    endpoints: {
      roots: String(ep.roots || def.endpoints.roots).trim(),
      check: String(ep.check || def.endpoints.check).trim(),
      create: String(ep.create || def.endpoints.create).trim(),
    },
    partnerName: String(raw.partnerName || def.partnerName).slice(0, 80),
    consoleUrl: String(raw.consoleUrl || def.consoleUrl).trim().replace(/\/+$/, ''),
    lastTestAt: Number(raw.lastTestAt) || 0,
    lastTestOk: !!raw.lastTestOk,
    lastTestMessage: String(raw.lastTestMessage || '').slice(0, 300),
    serviceUserId: Number(raw.serviceUserId) || 0,
  };
}

export async function writePartnerConfig(env: any, cfg: PartnerCfg): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(PARTNER_CONFIG_KEY, JSON.stringify(cfg)).run();
  invalidateSettings();
}

export function validatePartnerUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return '合作方接口地址必须是 HTTPS';
    if (!u.hostname.includes('.')) return '合作方接口地址不合法';
    return null;
  } catch { return '合作方接口地址不合法'; }
}

/** 接口是否真的做完：凭据齐 + 联调通过。displayRoots 单独由站长点开。 */
export function partnerStatus(cfg: PartnerCfg) {
  const hasBase = !validatePartnerUrl(cfg.baseUrl);
  const ready = cfg.enabled && hasBase && !!cfg.token && cfg.roots.length > 0 && cfg.lastTestOk;
  return {
    ready,
    visible: ready && cfg.displayRoots,
    hasBase,
    hasToken: !!cfg.token,
    tested: !!cfg.lastTestOk,
    missing: [
      !cfg.enabled && '总开关未开',
      !hasBase && '接口地址未配或不合法',
      !cfg.token && '对方 API 令牌未填',
      !cfg.roots.length && '合作根域名未配',
      !cfg.lastTestOk && '联调测试未通过',
    ].filter(Boolean) as string[],
  };
}

/** 后台 GET 用：令牌只回掩码，绝不把明文塞进公开响应。 */
export function publicPartnerConfig(cfg: PartnerCfg) {
  const st = partnerStatus(cfg);
  return {
    ...cfg,
    token: '',
    tokenMasked: cfg.token ? maskSecret(cfg.token) : '',
    status: st,
  };
}

export function maskSecret(v: string): string {
  const s = String(v || '');
  if (s.length <= 8) return '••••••••';
  return s.slice(0, 4) + '••••••••' + s.slice(-4);
}

/** 当前真正「可显示 / 可注册」的合作后缀；隐藏时返回空数组。 */
export async function partnerVisibleRoots(env: any): Promise<string[]> {
  const cfg = await loadPartnerConfig(env);
  return partnerStatus(cfg).visible ? cfg.roots : [];
}

/** 是否为已配置的合作后缀（即使还隐藏着，也用于给出「尚未开放」而非「未配置」）。 */
export async function isConfiguredPartnerRoot(env: any, root: string): Promise<boolean> {
  const cfg = await loadPartnerConfig(env);
  return cfg.roots.includes(normalizeDomain(root));
}

/* ─────────────────────────── HTTP 适配器 ─────────────────────────── */

function joinUrl(base: string, path: string): string {
  const p = String(path || '').trim();
  if (/^https?:\/\//i.test(p)) return p;
  return base + (p.startsWith('/') ? p : '/' + p);
}

async function callPartner(env: any, cfg: PartnerCfg, path: string, init: RequestInit = {}) {
  const url = joinUrl(cfg.baseUrl, path);
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${cfg.token}`,
    'Accept': 'application/json',
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> || {}),
  };
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e: any) {
    return { ok: false, status: 0, data: null as any, message: `合作方接口连接失败：${String(e?.message || e).slice(0, 120)}` };
  }
  let data: any = null;
  try { data = await res.json(); } catch { data = null; }
  return {
    ok: res.ok,
    status: res.status,
    data,
    message: String(data?.message || data?.error || (res.ok ? '' : `HTTP ${res.status}`)).slice(0, 200),
  };
}

/** 查询对方某个名称是否可注册。Noxc 开放 API 预设与通用协议都用同一套宽容解析。 */
export async function partnerCheck(env: any, label: string, root: string) {
  const cfg = await loadPartnerConfig(env);
  if (!partnerStatus(cfg).ready) return { ok: false, available: false, message: '合作方接口尚未就绪' };
  const q = new URLSearchParams({ label, root });
  const r = await callPartner(env, cfg, `${cfg.endpoints.check}?${q.toString()}`);
  const d = r.data || {};
  const available = cfg.protocol === 'noxc-open-v1'
    ? (d.success !== false && d.available !== false)
    : (d.success !== false && (d.available ?? true) !== false);
  return {
    ok: r.ok && available,
    available: !!(r.ok && available),
    taken: r.status === 409 || /已注册|占用|exists|taken/i.test(r.message),
    message: r.message || (available ? '可注册' : '该名称在合作方已被注册'),
    raw: d,
  };
}

/** 在对方站点真正创建域名。返回 fqdn / 对方侧 id，供本地镜像与排错。 */
export async function partnerCreate(env: any, label: string, root: string, note: string) {
  const cfg = await loadPartnerConfig(env);
  if (!partnerStatus(cfg).ready) return { ok: false, message: '合作方接口尚未就绪', taken: false };
  const r = await callPartner(env, cfg, cfg.endpoints.create, {
    method: 'POST',
    body: JSON.stringify({ label, root, note: String(note || '').slice(0, 200) }),
  });
  const d = r.data || {};
  const okCreate = r.ok && d.success !== false;
  return {
    ok: okCreate,
    fqdn: String(d.fqdn || d.domain || `${label}.${root}`),
    partnerId: String(d.id ?? d.domainId ?? ''),
    partnerName: cfg.partnerName,
    consoleUrl: cfg.consoleUrl,
    message: r.message || (okCreate ? '' : '合作方注册失败'),
    taken: r.status === 409 || /已注册|占用|exists|taken/i.test(r.message),
  };
}

/**
 * 联调测试：只做「列后缀 + 用一个随机名称查可用性」，**不真注册**。
 * 通过后 lastTestOk = true，才允许打开「显示可注册」。
 */
export async function partnerTest(env: any) {
  const cfg = await loadPartnerConfig(env);
  if (!cfg.enabled) return { ok: false, message: '请先启用合作方接入总开关' };
  const urlErr = validatePartnerUrl(cfg.baseUrl);
  if (urlErr) return { ok: false, message: urlErr };
  if (!cfg.token) return { ok: false, message: '请填写对方提供的 API 令牌' };
  if (!cfg.roots.length) return { ok: false, message: '请填写合作根域名' };

  const rootsCall = await callPartner(env, cfg, cfg.endpoints.roots);
  const probe = 'noxc-probe-' + randomToken(4);
  const checkCall = await callPartner(env, cfg,
    `${cfg.endpoints.check}?${new URLSearchParams({ label: probe, root: cfg.roots[0] }).toString()}`);
  const ok = rootsCall.ok && checkCall.ok;
  const message = ok
    ? `连通成功：${cfg.baseUrl} · 后缀 ${cfg.roots.join('、')} · 查询接口正常`
    : `联调失败：${rootsCall.message || checkCall.message || '请检查地址、令牌与端点路径'}`;
  cfg.lastTestAt = now();
  cfg.lastTestOk = ok;
  cfg.lastTestMessage = message;
  /* 测试没过就顺手关掉显示，避免上次测通过、这次改坏地址还挂着可注册 */
  if (!ok) cfg.displayRoots = false;
  await writePartnerConfig(env, cfg);
  return { ok, message, rootsEcho: Array.isArray(rootsCall.data?.roots) ? rootsCall.data.roots : [] };
}

/* ───────────────────── 本地镜像表（不改 schema.sql） ───────────────────── */

const ensured = new WeakSet<object>();

export async function ensurePartnerTables(env: any): Promise<void> {
  const db = env?.DB;
  if (!db) return;
  if (typeof db === 'object' && ensured.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS partner_domains (
    subdomain_id  INTEGER PRIMARY KEY,
    partner_root  TEXT NOT NULL,
    partner_name  TEXT NOT NULL,
    partner_fqdn  TEXT NOT NULL,
    partner_id    TEXT NOT NULL DEFAULT '',
    console_url   TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL
  )`).run();
  if (typeof db === 'object') ensured.add(db);
}

export async function markPartnerDomain(
  env: any, subdomainId: number, root: string, fqdn: string, partnerId: string,
) {
  await ensurePartnerTables(env);
  const cfg = await loadPartnerConfig(env);
  await env.DB.prepare(
    `INSERT INTO partner_domains (subdomain_id, partner_root, partner_name, partner_fqdn, partner_id, console_url, created_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(subdomain_id) DO UPDATE SET partner_fqdn = excluded.partner_fqdn, partner_id = excluded.partner_id`
  ).bind(subdomainId, root, cfg.partnerName, fqdn, partnerId, cfg.consoleUrl, now()).run();
}

export async function partnerDomainInfo(env: any, subdomainId: number) {
  await ensurePartnerTables(env);
  const r: any = await env.DB.prepare('SELECT * FROM partner_domains WHERE subdomain_id = ?')
    .bind(subdomainId).first().catch(() => null);
  return r ? {
    partnerManaged: true,
    partnerRoot: String(r.partner_root),
    partnerName: String(r.partner_name),
    partnerFqdn: String(r.partner_fqdn),
    consoleUrl: String(r.console_url),
  } : { partnerManaged: false };
}

/** DNS 写入前的统一拦截：合作方管理的域名不写本站 Cloudflare Zone。 */
export async function partnerDnsBlock(env: any, subdomainId: number): Promise<string | null> {
  const info = await partnerDomainInfo(env, subdomainId);
  return info.partnerManaged
    ? `该域名由合作方 ${info.partnerName} 管理，DNS 记录请在对方控制台添加：${info.consoleUrl}`
    : null;
}

/* ───────────────────── 给 zerexa 的专用服务账号 ───────────────────── */

/**
 * 单独开一组接口用的服务账号：无限配额、独立邮箱、可复制的 API key。
 * 重复调用幂等（不会重复建号 / 重复发 key）。
 */
export async function ensurePartnerServiceAccount(env: any) {
  const cfg = await loadPartnerConfig(env);
  let uid = cfg.serviceUserId;
  let user: any = uid
    ? await env.DB.prepare('SELECT id, email, quota, status FROM users WHERE id = ?').bind(uid).first().catch(() => null)
    : null;
  if (!user) {
    user = await env.DB.prepare('SELECT id, email, quota, status FROM users WHERE email = ?')
      .bind(PARTNER_SERVICE_EMAIL).first().catch(() => null);
  }
  if (!user) {
    const ts = now();
    const pwd = await hashPassword(randomToken(20));
    const made: any = await env.DB.prepare(
      `INSERT INTO users (email, password_hash, role, status, quota, created_at)
       VALUES (?, ?, 'user', 'active', -1, ?)`
    ).bind(PARTNER_SERVICE_EMAIL, pwd, ts).run();
    uid = Number(made.meta?.last_row_id);
  } else {
    uid = Number(user.id);
  }
  await env.DB.prepare('UPDATE users SET quota = -1 WHERE id = ?').bind(uid).run();
  await ensureDefaultApiKey(env, uid);
  const keys = await listApiKeys(env, uid);
  cfg.serviceUserId = uid;
  await writePartnerConfig(env, cfg);
  return {
    userId: uid,
    email: PARTNER_SERVICE_EMAIL,
    quotaUnlimited: true,
    apiKey: keys[0]?.key || '',
    keyPrefix: keys[0]?.prefix || '',
    endpoints: [
      'GET  /api/partner/v1/status',
      'GET  /api/partner/v1/roots',
      'GET  /api/partner/v1/check?label=&root=',
      'GET  /api/partner/v1/domains',
      'POST /api/partner/v1/domains',
    ],
  };
}
