/**
 * 合作方深度接入 · nic.fj.kg / Zerexa Domains · 单一真源
 *
 * 契约来源：站长提供的 NOXC_API.md（2026-12-09）。
 * 与上一版「按 Noxc 开放 API v1 猜的预设」不同，对方真实接口是
 *   Authorization: Bearer <NOXC_API_TOKEN>
 *   POST /api/noxc/register   { email, subdomain, domain, nameservers, whoisPrivacy }
 *   GET  /api/noxc/quota      ?email=&domain=      （只读额度预检，不建号）
 *   GET  /api/noxc/domains    ?email=
 *   GET  /api/noxc/domain     ?email=&fqdn=
 *   POST /api/noxc/update / whois-privacy / dns/records / transfer / delete
 *   POST /api/noxc/hosted-zones (+ /hosted-zone, /hosted-zones/transfer, /hosted-zones/delete)
 * 错误统一 { success:false, code, error }；没配 token 时对方 503 NOXC_NOT_CONFIGURED。
 *
 * ★ 令牌安全：这串 token 是**业务凭据**，只从后台那一个框写进 settings、
 *   只留在 Worker 内存里、只回掩码。绝不写进源码 / 环境变量 / Worker Secret /
 *   提交信息 / 日志 / 浏览器。本文件不含任何真实令牌字面量。
 *
 * ★ 两道闸，刻意分开（2026-12-10 站长确认「zerexa 配置了」，恢复硬闸门）：
 *   · ready  = 开关开 + HTTPS base + 令牌 + 后缀 + NS ≥ 2 + **联调测试真的通过**
 *   · visible = ready && displayRoots（后台手动「显示可注册」）
 *   联调要通，前提是**对方先在 Zerexa Worker 配好 NOXC_API_TOKEN**；
 *   对方 503 NOXC_NOT_CONFIGURED 时联调不通过、显示开关自动收回。
 *   （Z.32.2 曾按「单方面探测」放宽，已被 Z.32.4 取代；旧的端点污染修复保留。）
 *   接口没做完 / 没配凭据 / 没测通时，fj.kg 与 awa.bz **完全不出现在**
 *   /api/config、注册页后缀菜单、/check、开放 API /roots，直接指定也会被拒。
 *
 * 配置存 settings 的单个 JSON key，走统一配置缓存（写操作即时失效），
 * 避免 /check 每次直查 D1。镜像表 partner_domains 运行时建表，不改
 * schema.sql、不触发 CI 远程 DDL。
 */
import { randomToken, hashPassword } from './crypto.js';
import { now } from './util.js';
import { readSetting, invalidateSettings } from './settingsCache.js';
import { normalizeDomain } from './roots.js';
import { ensureDefaultApiKey, listApiKeys } from './apiKeys.js';

export const PARTNER_CONFIG_KEY = 'partner_api_config';
export const PARTNER_DEFAULT_ROOTS = ['fj.kg', 'awa.bz'];
export const PARTNER_SERVICE_EMAIL = 'partner-zerexa@service.noxc.local';
/** NOXC_API.md 明确给出的 Zerexa DNS NS（也确认了聊天截图里 zereza 是笔误） */
export const ZEREXA_NAMESERVERS = ['ns1.dns.zerexa.net', 'ns2.dns.zerexa.net'];

/** 真实契约的全部端点；后台只暴露三个常改的，其余内置，避免填错 */
export interface PartnerEndpoints {
  quota: string;
  register: string;
  domains: string;
  domain: string;
  update: string;
  whoisPrivacy: string;
  dnsRecords: string;
  transfer: string;
  deleteDomain: string;
  hostedZones: string;
  hostedZone: string;
  hostedTransfer: string;
  hostedDelete: string;
}

export const PARTNER_ENDPOINTS: PartnerEndpoints = {
  quota: '/api/noxc/quota',
  register: '/api/noxc/register',
  domains: '/api/noxc/domains',
  domain: '/api/noxc/domain',
  update: '/api/noxc/update',
  whoisPrivacy: '/api/noxc/whois-privacy',
  dnsRecords: '/api/noxc/dns/records',
  transfer: '/api/noxc/transfer',
  deleteDomain: '/api/noxc/delete',
  hostedZones: '/api/noxc/hosted-zones',
  hostedZone: '/api/noxc/hosted-zone',
  hostedTransfer: '/api/noxc/hosted-zones/transfer',
  hostedDelete: '/api/noxc/hosted-zones/delete',
};

export interface PartnerCfg {
  enabled: boolean;
  displayRoots: boolean;
  baseUrl: string;
  token: string;
  protocol: 'zerexa-noxc-v1' | 'generic';
  roots: string[];
  endpoints: PartnerEndpoints;
  nameservers: string[];
  whoisPrivacy: boolean;
  partnerName: string;
  consoleUrl: string;
  lastTestAt: number;
  lastTestOk: boolean;
  lastTestMessage: string;
  serviceUserId: number;
  /* 以对方 /openapi.json 为真源：公开只读 WHOIS 端点（不需要 email / EMAIL_MISMATCH） */
  whoisLookup: string;
  whoisParam: string;
  whoisNeedsAuth: boolean;
  /* 从 OpenAPI 解析：WHOIS 默认文本，需显式加 format=json 才拿结构化数据 */
  whoisJsonParam: string;
  /* 公开查名端点 /api/check-subdomain（x-audience: public，无需登录/email） */
  checkPath: string;
  checkLabelParam: string;
  checkRootParam: string;
  /* 公开「后缀列表」端点 GET /api/domains：站长据此勾选开放哪几个合作后缀 */
  rootsPath: string;
  /* 每个合作后缀的类型：dns / psl / web3 / handshake / third，
     从对方 /api/domains 的 domainSettings.network|mode 解析，供注册页标注 */
  rootKinds: Record<string, string>;
  openapiSyncedAt: number;
  openapiPathCount: number;
  openapiWhoisCandidates: string[];
}

export function defaultPartnerConfig(): PartnerCfg {
  return {
    enabled: false,
    displayRoots: false,
    baseUrl: 'https://nic.fj.kg',
    token: '',
    protocol: 'zerexa-noxc-v1',
    roots: [...PARTNER_DEFAULT_ROOTS],
    endpoints: { ...PARTNER_ENDPOINTS },
    nameservers: [...ZEREXA_NAMESERVERS],
    whoisPrivacy: true,
    partnerName: 'Zerexa Domains / nic.fj.kg',
    consoleUrl: 'https://nic.fj.kg',
    lastTestAt: 0,
    lastTestOk: false,
    lastTestMessage: '',
    serviceUserId: 0,
    whoisLookup: '',
    whoisParam: 'domain',
    whoisNeedsAuth: false,
    whoisJsonParam: '',
    checkPath: '',
    checkLabelParam: 'subdomain',
    checkRootParam: 'domain',
    rootsPath: '',
    rootKinds: {},
    openapiSyncedAt: 0,
    openapiPathCount: 0,
    openapiWhoisCandidates: [],
  };
}

/** 合作后缀既可以是带点的（fj.kg / awa.bz），也可以是**单标签**的
 *  handshake / web3 TLD（3fmc、mikufans 等，`xxx.3fmc` 就是完整域名）。
 *  旧版强制 includes('.') 会把这类后缀全部丢掉，这里放宽为 DNS 标签正则。 */
const PARTNER_ROOT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
export function cleanPartnerRoots(raw: unknown, limit = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of Array.isArray(raw) ? raw : String(raw || '').split(/[\s,，]+/)) {
    const d = normalizeDomain(p);
    if (d && PARTNER_ROOT_RE.test(d) && !seen.has(d)) { seen.add(d); out.push(d); }
  }
  return out.slice(0, limit);
}
/* 与 /partner/config 保存上限保持一致（40）：Zerexa 的 web3 / handshake
   单标签后缀数量不少，加载时截断会让后台勾了却不出现在注册页。 */
function cleanRoots(raw: unknown): string[] { return cleanPartnerRoots(raw, 40); }

/** 从对方 domainSettings 判定后缀类型（web3 / handshake / psl / dns / third）。
 *  · network / mode 里含 web3|handshake|chain|blockchain → web3
 *  · 单标签后缀（不含点）默认视作 handshake / web3 TLD
 *  · thirdPartyDomains 里的 → third
 *  · mode=psl → psl，其余 → dns */
export function partnerRootKind(domain: string, settings: any, thirdParty: boolean): string {
  const d = normalizeDomain(domain);
  const st = settings && typeof settings === 'object' ? (settings[d] || {}) : {};
  const hay = `${String(st.network || '')} ${String(st.mode || '')} ${String(st.type || '')}`.toLowerCase();
  if (/web3|handshake|chain|blockchain|ens|hns/.test(hay)) return 'web3';
  if (thirdParty) return 'third';
  if (String(st.mode || '').toLowerCase() === 'psl') return 'psl';
  if (!d.includes('.')) return 'handshake';
  return 'dns';
}

/** NS 2–10 个主机名；默认 Zerexa DNS。文档要求必须能解析到 A/AAAA。 */
export function cleanNameservers(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,，]+/);
  const out: string[] = [];
  const re = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
  for (const n of arr) {
    const v = normalizeDomain(n);
    if (v && re.test(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 10);
}

function mergeEndpoints(raw: any, def: PartnerEndpoints): PartnerEndpoints {
  const ep = raw && typeof raw === 'object' ? raw : {};
  const out = { ...def };
  for (const k of Object.keys(def) as (keyof PartnerEndpoints)[]) {
    const v = String(ep[k] ?? '').trim();
    if (v) out[k] = v.startsWith('/') ? v : '/' + v;
  }
  /* 旧版前端（强清缓存前的缓存包）会发 roots/check/create 三个字段。
     ★ 一律忽略，绝不拿它们覆盖真实契约端点 —— 否则 register 会被写成
       /api/open/v1/domains，联调与注册就打到了不存在的路径。
     新版前端只发 PARTNER_ENDPOINTS 白名单里的 key。 */
  return out;
}

export async function loadPartnerConfig(env: any): Promise<PartnerCfg> {
  const def = defaultPartnerConfig();
  let raw: any = null;
  try { raw = JSON.parse(String((await readSetting(env, PARTNER_CONFIG_KEY)) || '{}')); }
  catch { raw = {}; }
  if (!raw || typeof raw !== 'object') raw = {};

  /* 旧协议值归一：线上还没打开过 displayRoots，迁移是安全的 */
  const protocol = raw.protocol === 'generic' ? 'generic' : 'zerexa-noxc-v1';
  const rootsRaw = raw.roots ?? def.roots;
  const roots = cleanRoots(rootsRaw);
  const ns = cleanNameservers(raw.nameservers ?? def.nameservers);
  return {
    enabled: !!raw.enabled,
    displayRoots: !!raw.displayRoots,
    baseUrl: String(raw.baseUrl || def.baseUrl).trim().replace(/\/+$/, ''),
    token: String(raw.token || '').trim(),
    protocol,
    roots: roots.length ? roots : [...def.roots],
    endpoints: mergeEndpoints(raw.endpoints, def.endpoints),
    nameservers: ns.length >= 2 ? ns : [...def.nameservers],
    whoisPrivacy: raw.whoisPrivacy === undefined ? true : !!raw.whoisPrivacy,
    partnerName: String(raw.partnerName || def.partnerName).slice(0, 80),
    consoleUrl: String(raw.consoleUrl || def.consoleUrl).trim().replace(/\/+$/, ''),
    lastTestAt: Number(raw.lastTestAt) || 0,
    lastTestOk: !!raw.lastTestOk,
    lastTestMessage: String(raw.lastTestMessage || '').slice(0, 300),
    serviceUserId: Number(raw.serviceUserId) || 0,
    /* 旧库没有这些字段：归一化回填，绝不把 undefined 写回 settings */
    whoisLookup: String(raw.whoisLookup || '').trim(),
    whoisParam: String(raw.whoisParam || 'domain').trim() || 'domain',
    whoisNeedsAuth: !!raw.whoisNeedsAuth,
    whoisJsonParam: String(raw.whoisJsonParam || '').trim(),
    checkPath: String(raw.checkPath || '').trim(),
    checkLabelParam: String(raw.checkLabelParam || 'subdomain').trim() || 'subdomain',
    checkRootParam: String(raw.checkRootParam || 'domain').trim() || 'domain',
    rootsPath: String(raw.rootsPath || '').trim(),
    rootKinds: raw.rootKinds && typeof raw.rootKinds === 'object'
      ? Object.fromEntries(Object.entries(raw.rootKinds).slice(0, 40)
          .map(([k, v]) => [normalizeDomain(k), String(v).slice(0, 20)])) : {},
    openapiSyncedAt: Number(raw.openapiSyncedAt) || 0,
    openapiPathCount: Number(raw.openapiPathCount) || 0,
    openapiWhoisCandidates: Array.isArray(raw.openapiWhoisCandidates)
      ? raw.openapiWhoisCandidates.map(String).slice(0, 10) : [],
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

/**
 * 接口是否真的做完：本站配置齐 + **联调测试真的通过**。
 * 联调通过的前提是对方已在其 Worker 配置并启用 NOXC_API_TOKEN；
 * 对方 503 时联调不通过 → ready=false → 显示开关自动收回。
 * displayRoots 始终由站长手动打开。
 */
export function partnerStatus(cfg: PartnerCfg) {
  const hasBase = !validatePartnerUrl(cfg.baseUrl);
  const ready = cfg.enabled && hasBase && !!cfg.token && cfg.roots.length > 0
    && cfg.nameservers.length >= 2 && cfg.lastTestOk;
  return {
    ready,
    visible: ready && cfg.displayRoots,
    hasBase,
    hasToken: !!cfg.token,
    tested: !!cfg.lastTestOk,
    lastTestOk: !!cfg.lastTestOk,
    lastTestAt: cfg.lastTestAt,
    lastTestMessage: cfg.lastTestMessage,
    missing: [
      !cfg.enabled && '总开关未开',
      !hasBase && '接口地址未配或不合法',
      !cfg.token && 'NOXC_API_TOKEN 未填',
      !cfg.roots.length && '合作根域名未配',
      cfg.nameservers.length < 2 && 'NS 至少需要 2 台',
      !cfg.lastTestOk && '联调测试未通过（对方需先在 Zerexa Worker 配置 NOXC_API_TOKEN）',
    ].filter(Boolean) as string[],
  };
}

/** 后台 GET 用：令牌只回掩码，绝不把明文塞进公开响应。 */
export function publicPartnerConfig(cfg: PartnerCfg) {
  return {
    ...cfg,
    token: '',
    tokenMasked: cfg.token ? maskSecret(cfg.token) : '',
    status: partnerStatus(cfg),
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

/** 从标准 OpenAPI 3 文档里挑出 whois 相关操作（不写死任何路径）。
 *
 * ★ 真实 openapi.json（2026-11-21）里 `/api/domain` 的 description 也提到
 *   「WHOIS 隐私情况」，但它只是域名配置查询、不是 WHOIS 端点。若只按
 *   description 关键字匹配，它会排在 /api/whois 前面被误选。所以：
 *   · 只认 GET
 *   · 必须路径或 summary 含 whois（description 提到不算）
 *   · 按「路径含 whois > summary 含 whois > operationId > x-audience:public」打分
 *
 * 同时解析 format 参数：`/api/whois` 默认返回纯文本，规范写明加
 * `format=json` 或 `Accept: application/json` 才返回结构化数据。 */
export interface OpenApiWhoisHit {
  path: string;
  param: string;
  method: string;
  summary: string;
  score: number;
  jsonParam: string;
  audience: string;
}
export function parseOpenApiWhois(spec: any): OpenApiWhoisHit[] {
  const paths = spec && typeof spec.paths === 'object' ? spec.paths : {};
  const out: OpenApiWhoisHit[] = [];
  const PARAM_RE = /^(domain|fqdn|name|q)$/i;
  for (const [p, item] of Object.entries(paths) as [string, any][]) {
    if (!item || typeof item !== 'object') continue;
    const op = item.get;                       /* ★ 只认 GET 查询端点 */
    if (!op || typeof op !== 'object') continue;
    const pl = p.toLowerCase();
    const summary = String(op.summary || '').toLowerCase();
    const opid = String(op.operationId || '').toLowerCase();
    /* description 不算：否则 /api/domain「WHOIS 隐私情况」会混进来 */
    if (!/whois/.test(pl) && !/whois/.test(summary) && !/whois/.test(opid)) continue;

    let score = 0;
    if (/\/whois(\/|$)/.test(pl)) score += 20;
    else if (/whois/.test(pl)) score += 10;
    if (/whois/.test(summary)) score += 6;
    if (/whois/.test(opid)) score += 4;
    if (op['x-audience'] === 'public') score += 3;

    const params = [...(Array.isArray(item.parameters) ? item.parameters : []),
      ...(Array.isArray(op.parameters) ? op.parameters : [])];
    const q = params.find((x: any) => x && x.in === 'query' && PARAM_RE.test(String(x.name || '')));
    let param = q ? String(q.name) : 'domain';
    const tpl = /\{([a-z0-9_]+)\}/i.exec(p);
    if (tpl) param = tpl[1];
    const fmt = params.find((x: any) => x && x.in === 'query'
      && /^(format|json|type)$/i.test(String(x.name || ''))
      && /json/i.test(String(x.description || '')));
    const jsonParam = fmt ? `${String(fmt.name)}=json` : '';
    out.push({
      path: p, param, method: 'GET',
      summary: String(op.summary || op.operationId || '').slice(0, 120),
      score, jsonParam, audience: String(op['x-audience'] || ''),
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 10);
}

/** 从同一份规范里挑「公开查名」端点（x-audience: public + 可用性语义）。
 *  真实规范：GET /api/check-subdomain?subdomain=&domain= → { available, fqdn }。
 *  这是公开接口，**不需要登录、不需要 email**，比 /api/noxc/quota 更适合
 *  在 /check 阶段判断「名字是否已被对方注册」。 */
/** 从规范里挑「公开后缀列表」端点（真实契约：GET /api/domains，
 *  x-audience: public，响应含 domains[] / defaultDomain / domainSettings /
 *  thirdPartyDomains / hostedDns）。用来让站长勾选本站开放哪几个合作后缀，
 *  不再靠手填字符串猜。 */
export function parseOpenApiRoots(spec: any): string {
  const paths = spec && typeof spec.paths === 'object' ? spec.paths : {};
  for (const [p, item] of Object.entries(paths) as [string, any][]) {
    const op = item?.get;
    if (!op || op['x-audience'] !== 'public') continue;
    const hay = `${p} ${op.summary || ''} ${op.description || ''}`.toLowerCase();
    if (!/domains|suffix|后缀/.test(hay)) continue;
    return p;
  }
  return '';
}

export interface OpenApiCheckHit {
  path: string; labelParam: string; rootParam: string; summary: string;
}
export function parseOpenApiCheck(spec: any): OpenApiCheckHit | null {
  const paths = spec && typeof spec.paths === 'object' ? spec.paths : {};
  for (const [p, item] of Object.entries(paths) as [string, any][]) {
    const op = item?.get;
    if (!op || op['x-audience'] !== 'public') continue;
    const hay = `${p} ${op.summary || ''} ${op.operationId || ''} ${op.description || ''}`.toLowerCase();
    if (!/check|availab|可用性/.test(hay)) continue;
    const params = [...(Array.isArray(item?.parameters) ? item.parameters : []),
      ...(Array.isArray(op.parameters) ? op.parameters : [])]
      .filter((x: any) => x && x.in === 'query');
    const label = params.find((x: any) => /^(subdomain|label|name|q)$/i.test(String(x.name || '')));
    const root = params.find((x: any) => /^(domain|root|suffix)$/i.test(String(x.name || '')));
    if (!label) continue;
    return {
      path: p,
      labelParam: String(label.name),
      rootParam: root ? String(root.name) : 'domain',
      summary: String(op.summary || ''),
    };
  }
  return null;
}

/**
 * 以对方的 /openapi.json 为真源拉一次规范（站长 2026-12-10：「其实你应该看这个」）。
 * 沙盒/文档解析出口拿不到该文件，但 **Worker 出口可以** —— 所以做成运行时同步，
 * 由站长在后台点一下，而不是我在代码里猜端点。
 * 公开只读端点优先不带 token；401/403 时带 NOXC_API_TOKEN 再试一次。
 */
export async function fetchPartnerOpenApi(env: any, cfg: PartnerCfg) {
  const base = String(cfg.baseUrl || '').replace(/\/+$/, '');
  const url = `${base}/openapi.json`;
  const attempts: { headers: Record<string, string>; auth: boolean }[] = [
    { headers: { Accept: 'application/json, application/yaml, text/plain, */*', 'User-Agent': 'Noxc-OpenAPI-Sync/1' }, auth: false },
  ];
  if (cfg.token) attempts.push({
    headers: { Accept: 'application/json, application/yaml, */*', 'User-Agent': 'Noxc-OpenAPI-Sync/1', Authorization: `Bearer ${cfg.token}` }, auth: true,
  });
  let last = '';
  for (const a of attempts) {
    let res: Response;
    try { res = await fetch(url, { headers: a.headers }); }
    catch (e: any) { last = `连接失败：${String(e?.message || e).slice(0, 120)}`; continue; }
    const text = await res.text();
    if (!res.ok) { last = `HTTP ${res.status}${text ? ' · ' + text.slice(0, 120) : ''}`; continue; }
    let spec: any = null;
    try { spec = JSON.parse(text); } catch { /* 可能是 YAML，暂不内置解析器 */ }
    if (!spec || typeof spec !== 'object' || !spec.paths || typeof spec.paths !== 'object') {
      last = `响应不是可解析的 OpenAPI JSON（前 120 字：${text.slice(0, 120)}）`;
      continue;
    }
    const hits = parseOpenApiWhois(spec);
    const chk = parseOpenApiCheck(spec);
    const rootsPath = parseOpenApiRoots(spec);
    return {
      ok: true as const,
      specVersion: String(spec.openapi || spec.swagger || ''),
      pathCount: Object.keys(spec.paths).length,
      paths: Object.keys(spec.paths).slice(0, 80),
      whois: hits,
      check: chk,
      rootsPath,
      authUsed: a.auth,
      message: `已从 ${url} 读到 ${Object.keys(spec.paths).length} 个端点，识别到 ${hits.length} 个 WHOIS 操作${chk ? `、公开查名 ${chk.path}` : ''}`,
    };
  }
  return { ok: false as const, message: `同步 OpenAPI 失败：${last || '未知原因'}`, pathCount: 0, paths: [], whois: [] as OpenApiWhoisHit[], check: null as OpenApiCheckHit | null, rootsPath: '' as string, specVersion: '', authUsed: false };
}

/** 公开只读 WHOIS：按 /openapi.json 解析出的端点查询。
 *
 * 真实契约（openapi.json 2026-11-21, GET /api/whois, x-audience: public）：
 * · `domain` 必填（也接受 fqdn / name）；默认返回**纯文本**，加 `format=json`
 *   或 `Accept: application/json` 才返回 JSON
 * · **404 = 未登记域名**，文本模式 `No match`、JSON 模式 `found:false`
 *   —— 是合法的「未注册」应答，绝不能当成接口故障去回退代查
 * · JSON 字段：success / found / domain / **statuses[]** / privacy_protected /
 *   registrant_email / nameservers / registered_at
 *   （不是 status 字符串，也没有 display_domain / registry）
 */
export async function partnerPublicWhois(env: any, fqdn: string, cfg: PartnerCfg) {
  const rawPath = String(cfg.whoisLookup || '').trim();
  if (!rawPath) return { skipped: true as const };
  let path = rawPath.startsWith('/') ? rawPath : '/' + rawPath;
  const tpl = /\{([a-z0-9_]+)\}/i;
  const usedTpl = tpl.test(path);
  if (usedTpl) path = path.replace(tpl, encodeURIComponent(fqdn));
  let url = cfg.baseUrl + path;
  const q = new URLSearchParams();
  if (!usedTpl) q.set(cfg.whoisParam || 'domain', fqdn);
  /* 规范明确：默认文本，必须显式要 JSON。参数名与值都从 OpenAPI 解析。 */
  if (cfg.whoisJsonParam) {
    const [k, v] = cfg.whoisJsonParam.split('=');
    if (k && v) q.set(k, v);
  }
  const qsStr = q.toString();
  if (qsStr) url += (url.includes('?') ? '&' : '?') + qsStr;

  const headers: Record<string, string> = {
    Accept: 'application/json',       /* 双保险：规范也认这个头 */
    'User-Agent': 'Noxc-WHOIS/1',
  };
  if (cfg.whoisNeedsAuth && cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

  let res: Response;
  try { res = await fetch(url, { headers }); }
  catch (e: any) {
    return { ok: false as const, code: 'PARTNER_UNREACHABLE', message: `合作方 WHOIS 连接失败：${String(e?.message || e).slice(0, 120)}` };
  }
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = null; }

  /* ★ 404 是「该域名未登记」的合法应答，不是上游故障 */
  if (res.status === 404) {
    if (data && (data.found === false || data.success === false)) {
      return { ok: true as const, authoritative: true, source: 'zerexa-openapi-whois',
        registered: false, available: true, code: '', message: '' };
    }
    if (!data && /no match|not found|未找到/i.test(text)) {
      return { ok: true as const, authoritative: true, source: 'zerexa-openapi-whois',
        registered: false, available: true, rawWhois: text.slice(0, 2000) };
    }
  }
  if (!res.ok) {
    return { ok: false as const, code: String(data?.code || `HTTP_${res.status}`),
      message: String(data?.error || data?.message || `HTTP ${res.status}`).slice(0, 200) };
  }
  if (!data) {
    /* 纯文本 WHOIS：原样回传，不猜注册状态 */
    return { ok: true as const, rawWhois: text.slice(0, 8000), registered: null,
      authoritative: true, source: 'zerexa-openapi-whois' };
  }
  if (data.success === false && data.found !== false) {
    return { ok: false as const, code: String(data.code || ''),
      message: String(data.error || data.message || '查询失败') };
  }
  const found = data.found === undefined ? null : !!data.found;
  return {
    ok: true as const,
    authoritative: true,
    source: 'zerexa-openapi-whois',
    registered: found,
    available: found === false,
    domain: String(data.domain || fqdn),
    holder: String(data.registrant_email || '').trim() || null,
    nameservers: Array.isArray(data.nameservers) ? data.nameservers.map(String) : [],
    status: Array.isArray(data.statuses) ? data.statuses.map(String) : [],
    createdAt: data.registered_at ? String(data.registered_at) : null,
    whoisPrivacy: typeof data.privacy_protected === 'boolean' ? data.privacy_protected : null,
    code: String(data.code || ''),
    message: String(data.error || data.message || ''),
  };
}

/** 公开查名：GET /api/check-subdomain?subdomain=&domain=（不需要登录 / email）。
 *  /check 阶段就能知道名字是否被对方占用，不用等提交时 409 DOMAIN_TAKEN。 */
export async function partnerCheckSubdomain(env: any, label: string, root: string, cfg: PartnerCfg) {
  const p = String(cfg.checkPath || '').trim();
  if (!p) return { skipped: true as const };
  const q = new URLSearchParams();
  q.set(cfg.checkLabelParam || 'subdomain', label);
  q.set(cfg.checkRootParam || 'domain', root);
  const url = cfg.baseUrl + (p.startsWith('/') ? p : '/' + p) + '?' + q.toString();
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'Noxc-Check/1' } });
  } catch (e: any) {
    return { ok: false as const, available: true, message: `查名连接失败：${String(e?.message || e).slice(0, 120)}` };
  }
  let d: any = null;
  try { d = await res.json(); } catch { d = null; }
  if (!res.ok || !d || d.success === false) {
    return { ok: false as const, available: true,
      message: String(d?.error || d?.message || `HTTP ${res.status}`) };
  }
  return { ok: true as const, available: d.available !== false,
    fqdn: String(d.fqdn || d.displayFqdn || `${label}.${root}`) };
}

/** 从 Zerexa 公开接口拉取「实际可注册的后缀清单」。
 *  GET /api/domains 是 x-audience: public，不需要 token。
 *  返回全部后缀 + 元信息（默认后缀 / 定价 / 是否第三方），供后台勾选；
 *  **只拉取、不自动开放** —— 是否让用户注册由站长勾选后写进 cfg.roots。 */
export async function fetchPartnerRoots(env: any, cfg: PartnerCfg) {
  const p = String(cfg.rootsPath || '/api/domains').trim();
  const url = cfg.baseUrl + (p.startsWith('/') ? p : '/' + p);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Noxc-Roots/1' },
    });
  } catch (e: any) {
    return { ok: false as const, message: `拉取后缀失败：${String(e?.message || e).slice(0, 120)}`, roots: [] as any[] };
  }
  let d: any = null;
  try { d = await res.json(); } catch { d = null; }
  if (!res.ok || !d || d.success === false) {
    return { ok: false as const,
      message: String(d?.error || d?.message || `HTTP ${res.status}`).slice(0, 200), roots: [] as any[] };
  }
  const all = [
    ...(Array.isArray(d.domains) ? d.domains : []),
    ...(Array.isArray(d.thirdPartyDomains) ? d.thirdPartyDomains : []),
  ].map(String).map((x) => normalizeDomain(x)).filter(Boolean);
  const seen = new Set<string>();
  const roots = all.filter((x) => { if (seen.has(x)) return false; seen.add(x); return true; }).slice(0, 40);
  const settings = d.domainSettings && typeof d.domainSettings === 'object' ? d.domainSettings : {};
  const thirds = (Array.isArray(d.thirdPartyDomains) ? d.thirdPartyDomains : []).map(String);
  const rootsOut = roots.map((domain) => {
    const st = settings[domain] || {};
    const thirdParty = thirds.includes(domain);
    return {
      domain,
      isDefault: String(d.defaultDomain || '') === domain,
      mode: String(st.mode || ''),
      network: String(st.network || ''),
      unitAmount: Number(st.unitAmount ?? 0),
      nodelocUnitAmount: Number(st.nodelocUnitAmount ?? 0),
      thirdParty,
      kind: partnerRootKind(domain, settings, thirdParty),
    };
  });
  const kinds: Record<string, string> = {};
  for (const x of rootsOut) kinds[x.domain] = x.kind;
  return {
    ok: true as const,
    roots: rootsOut,
    kinds,
    defaultDomain: String(d.defaultDomain || ''),
    hostedDns: !!d.hostedDns?.enabled,
    nameservers: Array.isArray(d.hostedDns?.nameservers) ? d.hostedDns.nameservers.map(String) : [],
    message: `已从 Zerexa 读到 ${roots.length} 个可注册后缀`,
  };
}

/** 在已配置的合作后缀里做最长匹配：xxx.fj.kg → fj.kg（不会把 bz 误判成 awa.bz）。 */
export function partnerRootFor(roots: string[], fqdn: string): string {
  const d = normalizeDomain(fqdn);
  let best = '';
  for (const r of roots || []) {
    const n = normalizeDomain(r);
    if (n && (d === n || d.endsWith('.' + n)) && n.length > best.length) best = n;
  }
  return best;
}

/**
 * 合作域名 WHOIS 数据源（2026-12-10 新增）。
 *
 * 对方 NOXC_API.md 没有独立的 whois 端点；权威注册信息在
 *   GET /api/noxc/domain?email=&fqdn=
 * 但该端点**强制校验 email 与域名所有者一致**（EMAIL_MISMATCH），
 * 公开 WHOIS 查询者当然不知道所有者邮箱。所以这里用本站 `partner_domains`
 * 里存的注册发起邮箱代查 —— 本站本来就是注册发起方，凭据合法。
 *
 * ★ 返回的 `domain.email` 是所有者明文邮箱：调用方（whois.ts）**必须**
 *   按 whois_holder 的 masked / none / full 口径脱敏后才能吐给公开接口，
 *   绝不原样返回。缓存里也只存脱敏后的结果。
 *
 * 不是通过本站注册的域名（Zerexa 侧自己用户注册）本地没有镜像 → 拿不到
 * email → 不猜、不编，明确回 NOT_LOCAL_MIRROR 让前端引导去对方控制台。
 */
export async function partnerWhoisLookup(env: any, fqdn: string, cfg?: PartnerCfg) {
  /* 公开 WHOIS 是高频路径：调用方已加载过配置就直接复用，省一次 settings 全表读。 */
  const conf = cfg || await loadPartnerConfig(env);
  const root = partnerRootFor(conf.roots, fqdn);
  if (!root) return { notPartner: true as const };

  let mirror: any = null;
  try {
    mirror = await env.DB.prepare(
      `SELECT pd.partner_fqdn, pd.partner_id, pd.owner_email, pd.console_url, pd.created_at AS mirror_at,
              s.status AS local_status, s.created_at AS local_created_at, s.user_id
         FROM partner_domains pd
         LEFT JOIN subdomains s ON s.id = pd.subdomain_id
        WHERE pd.partner_fqdn = ?`
    ).bind(normalizeDomain(fqdn)).first();
  } catch { /* 表还没建（没注册过任何合作域名）→ 当作无镜像 */ }

  if (!mirror) {
    return {
      ok: false as const, code: 'NOT_LOCAL_MIRROR',
      message: '该域名不是通过本站注册的，本站没有它的所有者信息，无法代查 Zerexa 侧注册详情',
      root, cfg: conf, mirror: null,
    };
  }
  const target = String(mirror.partner_fqdn || normalizeDomain(fqdn));
  const email = String(mirror.owner_email || '');
  if (!email) {
    return {
      ok: false as const, code: 'MIRROR_EMAIL_MISSING',
      message: '本站镜像记录缺少所有者邮箱，无法向 Zerexa 代查注册详情',
      root, cfg: conf, mirror,
    };
  }

  const call = await partnerCall(env, conf,
    `${conf.endpoints.domain}?${qs({ email, fqdn: target })}`);
  return {
    ok: call.ok,
    domain: (call.data?.domain || null) as any,
    code: call.code,
    message: call.message,
    status: call.status,
    root, cfg: conf, mirror,
  };
}

function joinUrl(base: string, path: string): string {
  const p = String(path || '').trim();
  if (/^https?:\/\//i.test(p)) return p;
  return base + (p.startsWith('/') ? p : '/' + p);
}

/** 通用请求：Bearer 只在这里拼，token 不出 Worker。 */
export async function partnerCall(
  env: any, cfg: PartnerCfg, path: string, init: RequestInit = {},
) {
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
    return {
      ok: false, status: 0, data: null as any, code: 'PARTNER_UNREACHABLE',
      message: `合作方接口连接失败：${String(e?.message || e).slice(0, 120)}`,
    };
  }
  let data: any = null;
  try { data = await res.json(); } catch { data = null; }
  /* 真实契约错误体：{ success:false, code, error } */
  return {
    ok: res.ok && data?.success !== false,
    status: res.status,
    data,
    code: String(data?.code || (res.ok ? '' : `HTTP_${res.status}`)).slice(0, 80),
    message: String(data?.error || data?.message || (res.ok ? '' : `HTTP ${res.status}`)).slice(0, 200),
  };
}

function qs(params: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return q.toString();
}

/** 错误文案：把对方 code 透给用户，别包装成一句「合作方失败」。 */
export function partnerErrorMessage(code: string, fallback: string): string {
  const known: Record<string, string> = {
    NOXC_NOT_CONFIGURED: '对方尚未配置 NOXC_API_TOKEN，接口整体禁用',
    NOXC_UNAUTHORIZED: '令牌缺失或错误（NOXC_UNAUTHORIZED）',
    QUOTA_EXCEEDED: '对方账号普通域名额度已用完（QUOTA_EXCEEDED）',
    PSL_QUOTA_EXCEEDED: '对方账号 PSL 额度已用完（PSL_QUOTA_EXCEEDED）',
    WEB3_QUOTA_EXCEEDED: '对方账号 Web3 上限已满（WEB3_QUOTA_EXCEEDED）',
    DOMAIN_TAKEN: '该名称在对方已被注册（DOMAIN_TAKEN）',
    DOMAIN_RESERVED: '该名称被待支付订单占用（DOMAIN_RESERVED）',
    DOMAIN_BUSY: '对方正在并发处理，稍后重试（DOMAIN_BUSY）',
    ACCOUNT_BUSY: '对方账号正在处理，稍后重试（ACCOUNT_BUSY）',
    ACCOUNT_BANNED: '该邮箱在对方被封禁（ACCOUNT_BANNED）',
    INVALID_SUBDOMAIN: '前缀不合法或过长（INVALID_SUBDOMAIN）',
    INVALID_DOMAIN: '该后缀在对方不可注册（INVALID_DOMAIN）',
    INVALID_NAMESERVERS: 'NS 数量/格式不合法或无法解析（INVALID_NAMESERVERS）',
    INVALID_PARAMETERS: '缺少字段或邮箱格式不合法（INVALID_PARAMETERS）',
    EMAIL_MISMATCH: '邮箱与域名所有者不一致（EMAIL_MISMATCH）',
    NOT_NOXC_DOMAIN: '该域名不是 NOXC 注册的，不能通过这组接口管理',
    CUSTOM_NAMESERVERS: '域名未委派到 Zerexa DNS，不能管理解析记录',
    HOSTED_DNS_NOT_CONFIGURED: '对方 Zerexa DNS 托管未配置',
  };
  return known[code] ? `${known[code]}` : (fallback || (code ? `合作方返回 ${code}` : '合作方接口失败'));
}

/**
 * 额度预检（只读，文档明确「预检不会真的创建账号」）。
 * ★ 2026-12-10 校正：真实 openapi.json 里**有**公开查名接口
 *   GET /api/check-subdomain（x-audience: public），/check 阶段会先调它
 *   判断名字是否被占用；本函数只负责「账号额度够不够」，两者职责分开。
 */
export async function partnerQuotaCheck(env: any, email: string, root: string) {
  const cfg = await loadPartnerConfig(env);
  if (!partnerStatus(cfg).ready) return { ok: false, canRegister: false, message: '合作方接口尚未就绪' };
  const r = await partnerCall(env, cfg,
    `${cfg.endpoints.quota}?${qs({ email, domain: root })}`);
  const d = r.data || {};
  const canRegister = r.ok && d.canRegister !== false && !d.banned;
  return {
    ok: canRegister,
    canRegister,
    banned: !!d.banned,
    code: r.code,
    message: r.ok ? (canRegister ? '可注册' : partnerErrorMessage(r.code, '对方额度不足'))
      : partnerErrorMessage(r.code, r.message),
    accountExists: !!d.accountExists,
    willCreateAccount: !!d.willCreateAccount,
    accountStatus: String(d.accountStatus || ''),
    account: d.account || null,
    quota: d.quota || null,
    raw: d,
  };
}

/** 在对方站点真正注册域名。nameservers 是必填字段，默认走 Zerexa DNS。 */
export async function partnerCreate(
  env: any, params: { email: string; label: string; root: string; note?: string },
) {
  /* params.note 只写本地 subdomains 备注，不转发给对方（文档 register 无此字段） */
  const cfg = await loadPartnerConfig(env);
  if (!partnerStatus(cfg).ready) {
    return { ok: false, message: '合作方接口尚未就绪', code: 'PARTNER_NOT_READY', taken: false };
  }
  const r = await partnerCall(env, cfg, cfg.endpoints.register, {
    method: 'POST',
    body: JSON.stringify({
      email: params.email,
      subdomain: params.label,
      domain: params.root,
      nameservers: cfg.nameservers,
      whoisPrivacy: cfg.whoisPrivacy,
    }),
  });
  const d = r.data || {};
  const okCreate = r.ok && d.success !== false;
  return {
    ok: okCreate,
    fqdn: String(d.fqdn || d.displayFqdn || `${params.label}.${params.root}`),
    partnerId: String(d.fqdn || ''),
    alreadyRegistered: !!d.alreadyRegistered,
    account: d.account || null,
    quota: d.quota || null,
    managedBy: String(d.managedBy || 'noxc'),
    partnerName: cfg.partnerName,
    consoleUrl: cfg.consoleUrl,
    nameservers: cfg.nameservers,
    code: r.code,
    message: okCreate ? '' : partnerErrorMessage(r.code, r.message),
    taken: r.code === 'DOMAIN_TAKEN' || r.code === 'DOMAIN_RESERVED',
  };
}

/** 删除对方域名（本地释放时同步调用，否则对方额度不释放、用户后台还挂着）。 */
export async function partnerDeleteDomain(env: any, email: string, fqdn: string) {
  const cfg = await loadPartnerConfig(env);
  const r = await partnerCall(env, cfg, cfg.endpoints.deleteDomain, {
    method: 'POST', body: JSON.stringify({ email, fqdn }),
  });
  const alreadyGone = r.status === 404 || r.code === 'DOMAIN_NOT_FOUND';
  return {
    ok: r.ok || alreadyGone,
    alreadyGone,
    code: r.code,
    message: partnerErrorMessage(r.code, r.message),
  };
}

/* ── 其余管理端点：全部按真实契约封装，供以后接 UI / 单独接口用 ──
   本轮不接「注册页 NS 选择」（Z.33 明确暂不做），但客户端不能缺。 */

/** 带配置的管理调用：一次读配置，逐端点复用，Bearer 只在这里拼。 */
export async function partnerManage(
  env: any, key: keyof PartnerEndpoints,
  opts: { method?: string; query?: Record<string, string>; body?: any } = {},
) {
  const cfg = await loadPartnerConfig(env);
  const path = cfg.endpoints[key] || PARTNER_ENDPOINTS[key];
  const suffix = opts.query ? `?${qs(opts.query)}` : '';
  return partnerCall(env, cfg, path + suffix, {
    method: opts.method || 'GET',
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

/**
 * 联调测试：向对方发两个只读请求，验证 **对方确实已配置并启用接口**。
 * 不注册、不建号；文档明确 quota 预检不会创建影子账号，用它验证最安全。
 * 对方未配置（503 NOXC_NOT_CONFIGURED）时联调不通过，显示开关自动收回，
 * 避免拿一个对方还没启用的后缀开放给用户注册。
 */
export async function partnerTest(env: any) {
  const cfg = await loadPartnerConfig(env);
  if (!cfg.enabled) return { ok: false, message: '请先启用合作方接入总开关' };
  const urlErr = validatePartnerUrl(cfg.baseUrl);
  if (urlErr) return { ok: false, message: urlErr };
  if (!cfg.token) return { ok: false, message: '请填写 NOXC_API_TOKEN' };
  if (!cfg.roots.length) return { ok: false, message: '请填写合作根域名' };
  if (cfg.nameservers.length < 2) return { ok: false, message: 'NS 至少需要 2 台' };

  const probeEmail = 'noxc-probe@' + (cfg.roots[0] || 'example.invalid');
  const quotaCall = await partnerCall(env, cfg,
    `${cfg.endpoints.quota}?${qs({ email: probeEmail, domain: cfg.roots[0] })}`);
  const listCall = await partnerCall(env, cfg,
    `${cfg.endpoints.domains}?${qs({ email: probeEmail })}`);
  const ok = quotaCall.ok && listCall.ok;
  const message = ok
    ? `连通成功：${cfg.baseUrl} · Bearer 有效 · 后缀 ${cfg.roots.join('、')} · 额度预检与域名列表只读通过（对方已配置并启用接口）`
    : `联调失败：${partnerErrorMessage(quotaCall.code, quotaCall.message) || partnerErrorMessage(listCall.code, listCall.message) || '请检查地址、令牌与端点路径'}`;
  cfg.lastTestAt = now();
  cfg.lastTestOk = ok;
  cfg.lastTestMessage = message;
  if (!ok) cfg.displayRoots = false;
  await writePartnerConfig(env, cfg);
  return {
    ok, message,
    quotaType: quotaCall.data?.quota?.type || '',
    willCreateAccount: !!quotaCall.data?.willCreateAccount,
  };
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
    owner_email   TEXT NOT NULL DEFAULT '',
    console_url   TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL
  )`).run();
  /* 老库补列：CREATE TABLE IF NOT EXISTS 不会给已存在的表加列 */
  try {
    await db.prepare("ALTER TABLE partner_domains ADD COLUMN owner_email TEXT NOT NULL DEFAULT ''").run();
  } catch { /* 列已存在 */ }
  if (typeof db === 'object') ensured.add(db);
}

export async function markPartnerDomain(
  env: any, subdomainId: number, root: string, fqdn: string, partnerId: string, ownerEmail: string,
) {
  await ensurePartnerTables(env);
  const cfg = await loadPartnerConfig(env);
  await env.DB.prepare(
    `INSERT INTO partner_domains
       (subdomain_id, partner_root, partner_name, partner_fqdn, partner_id, owner_email, console_url, created_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(subdomain_id) DO UPDATE SET
       partner_fqdn = excluded.partner_fqdn, partner_id = excluded.partner_id,
       owner_email = excluded.owner_email`
  ).bind(subdomainId, root, cfg.partnerName, fqdn, partnerId, String(ownerEmail || ''), cfg.consoleUrl, now()).run();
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
    ownerEmail: String(r.owner_email || ''),
    consoleUrl: String(r.console_url),
  } : { partnerManaged: false };
}

/** 合作域名 DNS 托管信息。
 *
 * 旧版在这里「拦下并让用户跳对方控制台」；站长 2026-12-10 要求改为
 * **本站 Worker 带 Bearer 直接调对方 /api/noxc/dns/records**，用户在
 * Noxc 的「DNS 记录」页就能增删改，不再来回跳站点。返回 null = 本站域名。 */
export async function partnerDnsManaged(env: any, subdomainId: number) {
  const info = await partnerDomainInfo(env, subdomainId);
  return info.partnerManaged ? info : null;
}

/** 对方记录对象（openapi.json 的 POST 响应 example 用 content / ttl / priority）。 */
export type PartnerDnsRecord = {
  name: string;
  type: string;
  content: string;
  ttl?: number;
  priority?: number;
};

/** 调对方 POST /api/noxc/dns/records。
 *  body: { email, fqdn, action: create|update|delete, id?, record? }
 *  email 必须是镜像表里记下的注册发起邮箱，否则对方 403 EMAIL_MISMATCH。
 *  record.name 是**完整记录名**（如 www.hello.fj.kg），不是相对 host。
 *  对方每次成功返回更新后的完整 records[]，据此挑出远端 id 供后续改/删。 */
export async function partnerDnsWrite(
  env: any, info: any, action: 'create' | 'update' | 'delete',
  record?: PartnerDnsRecord, id?: string,
) {
  const body: any = {
    email: String(info.ownerEmail || ''),
    fqdn: String(info.partnerFqdn || ''),
    action,
  };
  if (id) body.id = String(id);
  if (record) body.record = record;
  const r = await partnerManage(env, 'dnsRecords', { method: 'POST', body });
  if (!r.ok) {
    return {
      ok: false as const, records: [] as any[],
      code: r.code,
      message: partnerErrorMessage(r.code, r.message),
      status: r.status,
    };
  }
  return {
    ok: true as const,
    records: Array.isArray(r.data?.records) ? r.data.records : [] as any[],
    code: '', message: '', status: r.status,
  };
}

/** 调对方 GET /api/noxc/dns/records?email=&fqdn= 拉权威记录列表。
 *  用于「DNS 记录」页打开时把对方控制台里改过的记录同步回本地镜像。
 *  失败时返回 ok:false，调用方**不动本地数据**（绝不因对方 503 清空列表）。 */
export async function partnerDnsRead(env: any, info: any) {
  const r = await partnerManage(env, 'dnsRecords', {
    method: 'GET',
    query: { email: String(info.ownerEmail || ''), fqdn: String(info.partnerFqdn || '') },
  });
  if (!r.ok) {
    return {
      ok: false as const, records: [] as any[],
      code: r.code,
      message: partnerErrorMessage(r.code, r.message),
    };
  }
  return {
    ok: true as const,
    records: Array.isArray(r.data?.records) ? r.data.records : [] as any[],
    code: '', message: '',
  };
}

/** 改合作域名的 NS 委派（不是往 zone 里写 NS 记录）。
 *
 * 真实契约 `POST /api/noxc/update`：
 *   { email, fqdn, nameservers: string[] }
 * 「域名托管 / NS 委派」页面里用户选 Cloudflare、DNSHE 等服务商时，
 * 对 fj.kg / awa.bz / 3fmc 这类合作域名应该改**注册项本身的 NS**，
 * 而不是往本站 Cloudflare Zone 写 NS 记录 —— 后者正是截图里
 * 「根域名 fujian.fj.kg 未配置可用的 DNS 后端」的根源。
 * email 必须是注册发起邮箱，否则对方 403 EMAIL_MISMATCH。 */
export async function partnerUpdateNameservers(
  env: any, info: any, nameservers: string[],
) {
  const r = await partnerManage(env, 'update', {
    method: 'POST',
    body: {
      email: String(info.ownerEmail || ''),
      fqdn: String(info.partnerFqdn || ''),
      nameservers: nameservers.map((x) => String(x)).slice(0, 10),
    },
  });
  if (!r.ok) {
    return {
      ok: false as const,
      code: r.code,
      message: partnerErrorMessage(r.code, r.message),
    };
  }
  return { ok: true as const, code: '', message: '', data: r.data };
}

/** 兼容旧调用点：不再拦截，统一返回 null。 */
export async function partnerDnsBlock(_env: any, _subdomainId: number): Promise<string | null> {
  return null;
}

/* ───────────────────── 给 zerexa 的专用服务账号 ───────────────────── */

/** 单独开一组接口用的服务账号：无限配额、独立邮箱、可复制的 API key，幂等。 */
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
    const pwd = await hashPassword(randomToken(20));
    const made: any = await env.DB.prepare(
      `INSERT INTO users (email, password_hash, role, status, quota, created_at)
       VALUES (?, ?, 'user', 'active', -1, ?)`
    ).bind(PARTNER_SERVICE_EMAIL, pwd, now()).run();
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
      'GET  /api/partner/v1/dns/records?fqdn=',
      'POST /api/partner/v1/dns/records',
      'GET  /api/partner/v1/nameservers?fqdn=',
      'POST /api/partner/v1/nameservers',
    ],
  };
}
