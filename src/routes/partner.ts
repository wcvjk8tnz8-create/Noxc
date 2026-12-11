/**
 * 合作方深度接入 · 两组路由（具名导入，不进 App 契约扫描）
 *
 *  A. partnerAdminRoutes —— /api/admin/partner/*，管理员（requireAdmin 在 index.ts
 *     的统一段落里）。配置、联调测试、显示开关、专用服务账号。
 *  B. partnerServiceRoutes —— /api/partner/v1/*，**单独开给 zerexa 的一组接口**，
 *     用专用服务账号的 Bearer API key 鉴权，可查 / 注册 Noxc 自己的根域名。
 *
 * 分层理由同 Z.29 / Z.31：App 专用接口回归按「默认导入映射」展开写接口逐条
 * 要求覆盖，具名导入不进那张表；这里全部用具名导出挂载。
 */
import { Hono } from 'hono';
import { ok, fail, audit, now } from '../lib/util.js';
import {
  loadPartnerConfig, writePartnerConfig, publicPartnerConfig, partnerStatus,
  partnerTest, validatePartnerUrl, partnerVisibleRoots, ensurePartnerServiceAccount,
  defaultPartnerConfig, cleanNameservers, PARTNER_ENDPOINTS, partnerManage,
  partnerErrorMessage, partnerDnsBlock, fetchPartnerOpenApi, fetchPartnerRoots,
  cleanPartnerRoots,
} from '../lib/partnerApi.js';
import { invalidateSettings, readSetting } from '../lib/settingsCache.js';
import {
  RESERVED_NL_KEYS, parsePartnerNlPrices, serializePartnerNlPrices,
  PARTNER_NL_DEFAULT_PRICES, partnerScheduledPrice, reservedNlConfig,
} from '../lib/reservedNl.js';
import { listRoots, defaultRoot, normalizeDomain, matchRoot } from '../lib/roots.js';
import { verifyApiKey, extractApiKey, listApiKeys } from '../lib/apiKeys.js';
import { checkLabelFor, createDomainCore } from './subdomains.js';
import { RECORD_TYPES, buildRecord, resolveHost } from '../lib/records.js';
import { cfCreate, cfUpdate, cfDelete, cfErrorMessage } from '../lib/cf.js';
import { dnsPauseConfig, dnsPauseBlockMessage } from '../lib/dnsPause.js';
import { dnsUnlimited } from '../lib/aiReview.js';

/* ───────────────── A. 管理端 ─────────────────────────────────────── */
export const partnerAdminRoutes = new Hono();

partnerAdminRoutes.get('/partner', async (c) => {
  const cfg = await loadPartnerConfig(c.env);
  const svc: any = cfg.serviceUserId
    ? await c.env.DB.prepare('SELECT id, email, quota, status FROM users WHERE id = ?')
      .bind(cfg.serviceUserId).first().catch(() => null)
    : null;
  let svcKey = '';
  if (svc) {
    const keys = await listApiKeys(c.env, Number(svc.id));
    svcKey = keys[0]?.key || '';
  }
  return ok(c, {
    config: publicPartnerConfig(cfg),
    serviceAccount: svc ? {
      userId: Number(svc.id), email: String(svc.email), quota: Number(svc.quota),
      status: String(svc.status), apiKey: svcKey,
    } : null,
    /* 给对方登记用的地址清单（不含任何密钥） */
    inboundEndpoints: [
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
  });
});

partnerAdminRoutes.post('/partner/config', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const cfg = await loadPartnerConfig(c.env);
  const def = defaultPartnerConfig();

  const nextBase = String(b.baseUrl ?? cfg.baseUrl).trim().replace(/\/+$/, '');
  const err = validatePartnerUrl(nextBase);
  if (err) return fail(c, err);

  const rootsRaw = b.roots === undefined ? cfg.roots : b.roots;
  /* 单标签后缀（handshake / web3 TLD 如 3fmc、mikufans）同样合法 */
  const roots: string[] = cleanPartnerRoots(rootsRaw, 40);
  if (b.enabled !== false && !roots.length) return fail(c, '至少填写一个合作根域名');

  const tokenTouched = Object.prototype.hasOwnProperty.call(b, 'token')
    || Object.prototype.hasOwnProperty.call(b, 'clearToken');
  const nextToken = b.clearToken ? '' : (b.token ? String(b.token).trim() : cfg.token);
  const ep = b.endpoints && typeof b.endpoints === 'object' ? b.endpoints : {};
  /* 真实契约 13 个端点：后台只暴露 3 个常改的，其余用文档内置值；
     显式传了就覆盖，避免以后对方改路径还得发版。 */
  const nextEndpoints = { ...cfg.endpoints };
  for (const k of Object.keys(PARTNER_ENDPOINTS) as (keyof typeof PARTNER_ENDPOINTS)[]) {
    const v = String(ep[k] ?? '').trim();
    if (v) nextEndpoints[k] = v.startsWith('/') ? v : '/' + v;
  }
  /* 旧前端缓存包发来的 roots/check/create 一律忽略：它们不属于真实契约，
     绝不覆盖 /api/noxc/* 端点（否则后台旧界面会把注册路径写坏）。 */
  const nextProtocol = b.protocol === 'generic' ? 'generic' : 'zerexa-noxc-v1';
  const nextNs = b.nameservers === undefined ? cfg.nameservers : cleanNameservers(b.nameservers);
  if (nextNs.length < 2) return fail(c, 'NS 至少需要 2 台主机名（文档要求 2–10 台且能解析到 A/AAAA）');
  const nextWhois = b.whoisPrivacy === undefined ? cfg.whoisPrivacy : !!b.whoisPrivacy;
  /* 公开只读 WHOIS 端点（由 /openapi.json 同步，或站长手填）。
     它与注册链路完全独立，**不算 interfaceChanged**：改 WHOIS 路径不该
     清空联调结论、更不该把已开放的两个后缀收回去。 */
  const nextWhoisLookup = b.whoisLookup === undefined ? cfg.whoisLookup : String(b.whoisLookup).trim();
  const nextWhoisParam = b.whoisParam === undefined ? cfg.whoisParam
    : (String(b.whoisParam).trim() || 'domain');
  const nextWhoisNeedsAuth = b.whoisNeedsAuth === undefined ? cfg.whoisNeedsAuth : !!b.whoisNeedsAuth;
  const nextWhoisJsonParam = b.whoisJsonParam === undefined ? cfg.whoisJsonParam : String(b.whoisJsonParam).trim();
  const nextCheckPath = b.checkPath === undefined ? cfg.checkPath : String(b.checkPath).trim();
  const nextRootsPath = b.rootsPath === undefined ? cfg.rootsPath : String(b.rootsPath).trim();
  const nextRootKinds = b.rootKinds && typeof b.rootKinds === 'object'
    ? Object.fromEntries(Object.entries(b.rootKinds).slice(0, 40)
        .map(([k, v]) => [normalizeDomain(k), String(v).slice(0, 20)]))
    : cfg.rootKinds;
  /* 合作后缀 NL 定价（2026-12-11 站长口径）：所有后缀统一按限时价，
     50 NL 到 12/31（北京时间），之后 150 NL。服务端按 Date.now() 自动切，
     不依赖后台手动改价。这张表从此只承担「0 = 关闭该后缀」一个语义，
     其余值在保存时一律规范化成当前阶段的统一价，避免老库残留的
     fj.kg=500 / 其它=100 让后台与注册页显示错价。 */
  const rawPrices = b.partnerNlPrices === undefined
    ? await readSetting(c.env, RESERVED_NL_KEYS.partnerPrices)
    : String(b.partnerNlPrices);
  const priceMap: Record<string, number> = (rawPrices === undefined || String(rawPrices).trim() === '')
    ? { ...PARTNER_NL_DEFAULT_PRICES } : parsePartnerNlPrices(rawPrices);
  const cfgNl = await reservedNlConfig(c.env);
  const scheduled = partnerScheduledPrice(cfgNl.partnerSchedule, Date.now());
  for (const r of roots) {
    const cur = priceMap[r];
    priceMap[r] = cur === 0 ? 0 : scheduled.price;
  }
  /* 只保留本次开放的后缀：取消勾选的后缀不该继续留在定价表里 */
  for (const k of Object.keys(priceMap)) {
    if (!roots.includes(k)) delete priceMap[k];
  }

  /* 任何影响接口的字段变了，探测结论作废、显示开关同步收回 ——
     这是本站自身的一致性保护（避免拿着旧地址/旧令牌开放注册），
     与「对方要不要配置」无关。 */
  const interfaceChanged = nextBase !== cfg.baseUrl || nextToken !== cfg.token
    || nextProtocol !== cfg.protocol || JSON.stringify(nextEndpoints) !== JSON.stringify(cfg.endpoints)
    || JSON.stringify(roots) !== JSON.stringify(cfg.roots)
    || JSON.stringify(nextNs) !== JSON.stringify(cfg.nameservers);
  const nextEnabled = b.enabled === undefined ? cfg.enabled : !!b.enabled;
  const wantVisible = b.displayRoots === undefined ? cfg.displayRoots : !!b.displayRoots;

  const next = {
    ...cfg,
    enabled: nextEnabled,
    baseUrl: nextBase,
    token: nextToken,
    protocol: nextProtocol,
    roots,
    endpoints: nextEndpoints,
    nameservers: nextNs,
    whoisPrivacy: nextWhois,
    whoisLookup: nextWhoisLookup,
    whoisParam: nextWhoisParam,
    whoisNeedsAuth: nextWhoisNeedsAuth,
    whoisJsonParam: nextWhoisJsonParam,
    checkPath: nextCheckPath,
    rootsPath: nextRootsPath,
    rootKinds: nextRootKinds,
    partnerName: String(b.partnerName ?? cfg.partnerName).slice(0, 80) || def.partnerName,
    consoleUrl: String(b.consoleUrl ?? cfg.consoleUrl).trim().replace(/\/+$/, '') || def.consoleUrl,
    displayRoots: wantVisible,
  };
  if (interfaceChanged || !nextEnabled) {
    next.lastTestOk = false;
    next.lastTestAt = 0;
    next.lastTestMessage = '';
    next.displayRoots = false;
  }

  const st = partnerStatus(next);
  /* 同一次保存里刚改了地址 / 令牌 / 端点就想顺手打开显示：联调结论已作废，
     显示绝不给开。但**不丢掉刚填的凭据** —— 先把配置落库（显示强制关），
     再回 409 让站长去点「联调测试」，否则他得把整张表重填一遍。 */
  const canDisplay = st.ready && wantVisible && !interfaceChanged;
  next.displayRoots = canDisplay;
  /* 定价表与类型标注存进 settings：与 reservedNl.ts 单真源，绝不复制两份 */
  const priceValue = serializePartnerNlPrices(priceMap);
  await c.env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(RESERVED_NL_KEYS.partnerPrices, priceValue).run();
  await c.env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(RESERVED_NL_KEYS.partnerEnabled, '1').run();
  invalidateSettings();
  await writePartnerConfig(c.env, next);
  await audit(c, u.id, 'admin.partner.config', 'nic.fj.kg',
    `enabled=${next.enabled} displayRoots=${next.displayRoots} roots=${roots.join(',')} base=${nextBase} ns=${nextNs.join('+')}${tokenTouched ? ' token=***' : ''}`);
  if (wantVisible && !canDisplay) {
    const missing = interfaceChanged
      ? [...st.missing, '接口字段刚变更，需重新联调测试']
      : st.missing;
    return fail(c, `配置已保存，但接口还没做完，不能显示可注册：${missing.join('、')}`, 409,
      { partnerNotReady: true, missing, config: publicPartnerConfig(next) });
  }
  return ok(c, { config: publicPartnerConfig(next), status: partnerStatus(next) });
});

/**
 * 以对方 /openapi.json 为真源做一次同步（站长 2026-12-10 指定）。
 * 我这边（沙盒 / 文档解析出口）读不到该文件，但 Worker 出口能读；
 * 解析出 whois 操作后自动写入公开只读端点，路径不写死在代码里。
 */
/** 从 Zerexa 公开接口拉取可注册后缀清单（只拉取，不改变任何开关）。
 *  站长在独立「合作方接入」页勾选后，再走 /partner/config 保存 roots。 */
partnerAdminRoutes.post('/partner/roots', async (c) => {
  const u = c.get('user');
  const cfg = await loadPartnerConfig(c.env);
  const out = await fetchPartnerRoots(c.env, cfg);
  if (!out.ok) return fail(c, out.message, 502, { partnerRootsFailed: true });
  await audit(c, u.id, 'admin.partner.roots', 'nic.fj.kg', out.message);
  const rawPrices = await readSetting(c.env, RESERVED_NL_KEYS.partnerPrices);
  const prices = (rawPrices === undefined || String(rawPrices).trim() === '')
    ? { ...PARTNER_NL_DEFAULT_PRICES } : parsePartnerNlPrices(rawPrices);
  const cfgNlRoots = await reservedNlConfig(c.env);
  const scheduledRoots = partnerScheduledPrice(cfgNlRoots.partnerSchedule, Date.now());
  const effectivePrices: Record<string, number> = {};
  for (const d of out.roots.map((x: any) => String(x.domain || ''))) {
    if (!d) continue;
    effectivePrices[d] = prices[d] === 0 ? 0 : scheduledRoots.price;
  }
  return ok(c, {
    roots: out.roots,
    kinds: out.kinds,
    defaultDomain: out.defaultDomain,
    hostedDns: out.hostedDns,
    nameservers: out.nameservers,
    configured: cfg.roots,
    prices: effectivePrices,
    defaultPrice: scheduledRoots.price,
    scheduled: {
      price: scheduledRoots.price, phase: scheduledRoots.phase,
      promoPrice: scheduledRoots.promoPrice, regularPrice: scheduledRoots.regularPrice,
      endsAt: scheduledRoots.endsAt, endsAtIso: scheduledRoots.endsAtIso,
    },
    message: out.message,
  });
});

partnerAdminRoutes.post('/partner/openapi', async (c) => {
  const u = c.get('user');
  const cfg = await loadPartnerConfig(c.env);
  const out = await fetchPartnerOpenApi(c.env, cfg);
  if (!out.ok) return fail(c, out.message, 502, { openapiSyncFailed: true });

  const next = { ...cfg };
  next.openapiSyncedAt = Date.now();
  next.openapiPathCount = out.pathCount;
  next.openapiWhoisCandidates = out.whois.map((h) =>
    `${h.method} ${h.path} · ${h.param}${h.summary ? ' · ' + h.summary : ''}`);
  /* parseOpenApiWhois 已按分数排好序：真实的 /api/whois（路径含 whois）
     排第一，/api/domain 只因 description 提到「WHOIS 隐私」不会被误选。 */
  const chosen = out.whois[0];
  if (chosen) {
    next.whoisLookup = chosen.path;
    next.whoisParam = chosen.param;
    next.whoisJsonParam = chosen.jsonParam || '';
  }
  /* 公开查名端点：/check 阶段据此判断名字是否被对方占用 */
  if (out.check) {
    next.checkPath = out.check.path;
    next.checkLabelParam = out.check.labelParam;
    next.checkRootParam = out.check.rootParam;
  }
  if (out.rootsPath) next.rootsPath = out.rootsPath;
  /* 不带 token 读不到、带 token 才读到 → 这个规范文件本身需要鉴权 */
  if (out.authUsed) next.whoisNeedsAuth = true;
  await writePartnerConfig(c.env, next);
  await audit(c, u.id, 'admin.partner.openapi', 'nic.fj.kg',
    `${out.message} · WHOIS=${chosen ? chosen.path : '未识别'}${out.check ? ' · CHECK=' + out.check.path : ''}`);
  return ok(c, {
    config: publicPartnerConfig(next),
    specVersion: out.specVersion,
    pathCount: out.pathCount,
    whois: out.whois,
    check: out.check,
    rootsPath: out.rootsPath,
    message: chosen
      ? `${out.message}；已自动采用 GET ${chosen.path}${chosen.jsonParam ? '（' + chosen.jsonParam + '）' : ''} 作为公开 WHOIS 端点${out.check ? '，公开查名 ' + out.check.path : ''}`
      : `${out.message}；规范里没有识别到 WHOIS 端点，可在下方手动填写`,
  });
});

partnerAdminRoutes.post('/partner/test', async (c) => {
  const u = c.get('user');
  const out = await partnerTest(c.env);
  await audit(c, u.id, 'admin.partner.test', 'nic.fj.kg', out.message);
  /* 对方尚未配置 → 联调不通过 → 502，前端弹「操作失败」并收回显示开关。
     站长确认「zerexa 配置了」后，这次联调就会通过。 */
  if (!out.ok) return fail(c, out.message, 502, { partnerTestFailed: true });
  return ok(c, out);
});

partnerAdminRoutes.post('/partner/visibility', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const cfg = await loadPartnerConfig(c.env);
  const want = !!b.visible;
  const st = partnerStatus(cfg);
  if (want && !st.ready) {
    return fail(c, `接口还没做完，不能显示可注册：${st.missing.join('、')}`, 409,
      { partnerNotReady: true, missing: st.missing });
  }
  cfg.displayRoots = want;
  await writePartnerConfig(c.env, cfg);
  await audit(c, u.id, 'admin.partner.visibility', 'nic.fj.kg',
    want ? '打开「显示可注册」：fj.kg / awa.bz 出现在注册页' : '关闭「显示可注册」：合作后缀立即隐藏');
  return ok(c, { visible: want && st.ready, status: partnerStatus(cfg) });
});

/* 真实契约 13 个管理端点的受控代理：token 只留在 Worker，
   前端拿不到也看不到；只有管理员能调，且端点必须在白名单里。 */
partnerAdminRoutes.post('/partner/manage', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const key = String(b.key || '');
  if (!(key in PARTNER_ENDPOINTS)) return fail(c, '未知的合作方端点', 400, { partnerBadEndpoint: true });
  const method = String(b.method || 'GET').toUpperCase();
  if (!['GET', 'POST'].includes(method)) return fail(c, '只支持 GET / POST');
  const r = await partnerManage(c.env, key as any, {
    method,
    query: b.query && typeof b.query === 'object' ? b.query : undefined,
    body: b.body,
  });
  await audit(c, u.id, 'admin.partner.manage', key, `${method} · ${r.status} ${r.code}`);
  if (!r.ok) return fail(c, partnerErrorMessage(r.code, r.message), r.status >= 400 ? r.status : 502,
    { partnerCode: r.code, partnerFailed: true });
  return ok(c, { status: r.status, code: r.code, data: r.data });
});

partnerAdminRoutes.post('/partner/service-account', async (c) => {
  const u = c.get('user');
  const out = await ensurePartnerServiceAccount(c.env);
  await audit(c, u.id, 'admin.partner.service-account', String(out.userId),
    '为 zerexa 创建/复用无限配额专用服务账号并生成可复制 API key');
  return ok(c, out);
});

/* ───────────────── B. 单独开给合作方的接口组 ─────────────────────── */
export const partnerServiceRoutes = new Hono();

partnerServiceRoutes.use('*', async (c, next) => {
  const cfg = await loadPartnerConfig(c.env);
  if (!cfg.enabled || !cfg.serviceUserId) {
    return fail(c, '合作方接口尚未启用', 403, { partnerDisabled: true });
  }
  const raw = extractApiKey(c);
  if (!raw) return fail(c, '需要 Bearer API key', 401, { needApiKey: true });
  const a = await verifyApiKey(c, raw);
  if (!a || Number(a.user.id) !== cfg.serviceUserId) {
    return fail(c, '该 key 不是合作方专用服务账号的密钥', 403, { partnerKeyMismatch: true });
  }
  c.set('user', a.user);
  c.set('partnerAuth', a);
  await next();
});

partnerServiceRoutes.get('/status', async (c) => {
  const cfg = await loadPartnerConfig(c.env);
  const u = c.get('user');
  return ok(c, {
    partner: cfg.partnerName,
    consoleUrl: cfg.consoleUrl,
    serviceEmail: u.email,
    quotaUnlimited: true,
    visibleRoots: await partnerVisibleRoots(c.env),
    keyPrefix: c.get('partnerAuth').prefix,
  });
});

partnerServiceRoutes.get('/roots', async (c) => {
  return ok(c, { default: defaultRoot(c.env), roots: listRoots(c.env).map((r) => r.domain) });
});

partnerServiceRoutes.get('/check', async (c) => {
  const u = c.get('user');
  const label = c.req.query('label');
  const root = c.req.query('root') || defaultRoot(c.env);
  const data = await checkLabelFor(c, u, label, root, c.req.query('discountCode'));
  return ok(c, { ...data, via: 'partner-api' });
});

partnerServiceRoutes.get('/domains', async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(
    'SELECT id, fqdn, label, root_domain, status, note, created_at FROM subdomains WHERE user_id = ? ORDER BY created_at DESC LIMIT 200'
  ).bind(u.id).all();
  return ok(c, { items: results || [] });
});

partnerServiceRoutes.post('/domains', async (c) => {
  const u = c.get('user');
  const a = c.get('partnerAuth');
  const body: any = await c.req.json().catch(() => ({}));
  const root = String(body.root || defaultRoot(c.env)).trim().toLowerCase();
  /* 合作后缀归对方管，别让专用接口反过来再调一次对方 API（会绕圈）。 */
  if ((await partnerVisibleRoots(c.env)).includes(root)) {
    const cfg = await loadPartnerConfig(c.env);
    return fail(c, `${root} 由合作方 ${cfg.partnerName} 管理，请在对方控制台注册`, 409,
      { partnerRootNotHere: true });
  }
  return createDomainCore(c, u, body, {
    source: 'partner-api',
    skipCaptcha: true,
    keyPrefix: a.prefix,
  });
});

/* ───────── B2. DNS 记录 / NS 委派（合作方专用，2026-12-10 补） ─────────
   user94 反馈「你那边给我的文档没有 DNS 写入也没有改 NS 的接口」：
   把网页控制台的同一套记录链路（buildRecord / cfCreate / 验证锁 /
   暂停解析 / 记录数上限 / 审计）以服务端接口形式开放给合作专用 key。
   ★ 作用域严格收在「专用服务账号名下、由 A 组注册」的 Noxc 自有域名；
     fj.kg / awa.bz 这类合作镜像域名本来就在对方侧管理，一律拦下。
   ★ 与 Z.33「注册页选 Spaceship / 托管到 zerexa」是两件事：这里只给
     合作方服务端开 API，注册页那个选择器仍按站长交代的「暂不做」保持关闭。
   ★ NS 委派能否在根域后端生效取决于上游（部分后端不允许非 apex NS）；
     写失败会原样透传后端错误，绝不假装已生效。
*/
const PARTNER_MAX_RECORDS = 50;

function partnerRecordShape(r: any) {
  return {
    id: Number(r.id),
    name: String(r.name),
    host: String(r.host),
    type: String(r.type),
    content: String(r.content || ''),
    ttl: Number(r.ttl),
    priority: r.priority ?? null,
    proxied: !!r.proxied,
    verifyLock: !!r.verify_lock,
  };
}

async function partnerRootOf(c: any, sub: any): Promise<string> {
  return String(sub.root_domain || matchRoot(c.env, sub.fqdn)?.domain || c.env.ROOT_DOMAIN || '').trim();
}

/** 只认「合作专用服务账号名下」的域名；返回 row 或 error + 标志字段。 */
async function partnerOwned(c: any, ref: any) {
  const cfg = await loadPartnerConfig(c.env);
  const k = String(ref ?? '').trim().toLowerCase();
  if (!k) return { error: '请提供 fqdn 或域名 id' };
  const row: any = /^\d+$/.test(k)
    ? await c.env.DB.prepare('SELECT * FROM subdomains WHERE id = ?').bind(Number(k)).first()
    : await c.env.DB.prepare('SELECT * FROM subdomains WHERE fqdn = ?').bind(k).first();
  if (!row) return { error: '域名不存在', status: 404, flag: 'domainNotFound' };
  if (Number(row.user_id) !== Number(cfg.serviceUserId)) {
    return { error: '该域名不属于合作方专用服务账号，不能通过本接口管理', status: 403, flag: 'notPartnerDomain' };
  }
  const pBlock = await partnerDnsBlock(c.env, Number(row.id));
  if (pBlock) return { error: pBlock, status: 409, flag: 'partnerManaged' };
  if (row.status === 'pending') return { error: '子域名仍在审核中，审核通过后才能操作 DNS', status: 403, flag: 'domainPending' };
  if (row.status === 'suspended') return { error: '子域名已被停用', status: 403, flag: 'domainSuspended' };
  return { row };
}

const partnerFail = (c: any, o: any) => {
  const extra: any = {};
  if (o.flag) extra[o.flag] = true;
  return fail(c, o.error, o.status || 400, extra);
};

/** 根域名迁移 / 暂停解析期间禁止写，与网页控制台同一条闸门（服务账号不豁免）。 */
async function partnerDnsPauseBlock(c: any, sub: any): Promise<string> {
  try {
    const cfg = await dnsPauseConfig(c.env);
    return dnsPauseBlockMessage(await partnerRootOf(c, sub) || sub.fqdn, cfg, false) || '';
  } catch { return ''; }
}

/* ---- 读取记录 ---- */
partnerServiceRoutes.get('/dns/records', async (c) => {
  const owned = await partnerOwned(c, c.req.query('fqdn') || c.req.query('id'));
  if (owned.error) return partnerFail(c, owned);
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY verify_lock DESC, type, host, id'
  ).bind(owned.row.id).all();
  return ok(c, {
    fqdn: String(owned.row.fqdn),
    records: (results || []).map(partnerRecordShape),
    maxRecords: PARTNER_MAX_RECORDS,
    recordTypes: Object.keys(RECORD_TYPES).filter((t) => !(RECORD_TYPES as any)[t].readonly),
  });
});

/* ---- 增 / 改 / 删记录 ---- */
partnerServiceRoutes.post('/dns/records', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const owned = await partnerOwned(c, b.fqdn || b.id);
  if (owned.error) return partnerFail(c, owned);
  const sub = owned.row;
  const action = String(b.action || '').toLowerCase();
  if (!['create', 'update', 'delete'].includes(action)) {
    return fail(c, 'action 只能是 create / update / delete', 400, { actionInvalid: true });
  }
  const pause = await partnerDnsPauseBlock(c, sub);
  if (pause) return fail(c, pause, 403, { dnsPaused: true });
  const root = await partnerRootOf(c, sub);
  const r = b.record && typeof b.record === 'object' ? b.record : {};

  if (action === 'create') {
    const type = String(r.type || '').toUpperCase();
    if (!RECORD_TYPES[type] || (RECORD_TYPES as any)[type].readonly) {
      return fail(c, '不支持的记录类型，或该类型为系统托管', 400, { recordTypeInvalid: true });
    }
    let unlimited = false;
    try { unlimited = await dnsUnlimited(c.env, root); } catch { /* 回落原限制 */ }
    if (!unlimited) {
      const cnt: any = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM dns_records WHERE subdomain_id = ?')
        .bind(sub.id).first();
      if (Number(cnt?.n || 0) >= PARTNER_MAX_RECORDS) {
        return fail(c, `单个子域名最多 ${PARTNER_MAX_RECORDS} 条记录`, 409, { recordLimit: true });
      }
    }
    const hostRes = resolveHost(r.name || r.host, sub.fqdn, sub.label);
    if (!hostRes.ok) return fail(c, hostRes.error, 400, { hostInvalid: true });
    const built = buildRecord(type, r, sub.fqdn);
    if (!built.ok) return fail(c, built.error, 400, { recordInvalid: true });
    const locked = await c.env.DB.prepare(
      'SELECT id FROM dns_records WHERE name = ? AND type = ? AND verify_lock = 1'
    ).bind(hostRes.name, type).first();
    if (locked) return fail(c, '该记录名正在被「根域名验证」占用', 409, { verifyLocked: true });
    /* 幂等：同名 / 同类型 / 同值直接返回已有记录，不往上游写第二条 */
    const dup: any = await c.env.DB.prepare(
      `SELECT * FROM dns_records
       WHERE subdomain_id = ? AND name = ? AND type = ? AND content = ?
         AND IFNULL(data, '') = ? LIMIT 1`
    ).bind(sub.id, hostRes.name, type, built.content || '', built.data ? JSON.stringify(built.data) : '').first();
    if (dup) return ok(c, { record: partnerRecordShape(dup), duplicate: true });
    const cf = await cfCreate(c.env, { ...built.payload, name: hostRes.name }, root);
    if (!cf.ok) return fail(c, `DNS 写入失败：${cfErrorMessage(cf)}`, 502, { cf: cf.errors, dnsUpstreamFailed: true });
    const ins = await c.env.DB.prepare(
      `INSERT INTO dns_records
       (subdomain_id, cf_record_id, type, host, name, content, data, ttl, proxied, priority, comment,
        verify_lock, verify_preset, locked_at, locked_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      sub.id, cf.result.id, type, hostRes.host, hostRes.name, built.content || '',
      built.data ? JSON.stringify(built.data) : null, built.ttl, built.proxied, built.priority,
      r.comment ? String(r.comment).slice(0, 200) : null, 0, null, null, null, now(), now()
    ).run();
    await audit(c, u.id, 'partner.record.create', hostRes.name, `${type} · ${sub.fqdn} · 合作方专用接口`);
    const fresh = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(ins.meta?.last_row_id).first();
    return ok(c, { record: partnerRecordShape(fresh) }, 201);
  }

  const rid = Number(r.id);
  if (!rid) return fail(c, 'update / delete 需要带 record.id', 400, { recordIdRequired: true });
  const rec: any = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(rid).first();
  if (!rec || Number(rec.subdomain_id) !== Number(sub.id)) {
    return fail(c, '记录不存在或不属于该域名', 404, { recordNotFound: true });
  }
  if (rec.verify_lock) return fail(c, '该记录已被「根域名验证」锁定', 403, { verifyLocked: true });

  if (action === 'delete') {
    const cf = await cfDelete(c.env, rec.cf_record_id, root);
    if (!cf.ok) return fail(c, `DNS 删除失败：${cfErrorMessage(cf)}`, 502, { cf: cf.errors, dnsUpstreamFailed: true });
    await c.env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(rid).run();
    await audit(c, u.id, 'partner.record.delete', rec.name, `${rec.type} · ${sub.fqdn} · 合作方专用接口`);
    return ok(c, { deleted: true });
  }

  const type = String(r.type || rec.type).toUpperCase();
  if (!RECORD_TYPES[type] || (RECORD_TYPES as any)[type].readonly) {
    return fail(c, '不支持的记录类型，或该类型为系统托管', 400, { recordTypeInvalid: true });
  }
  const hostRes = resolveHost(r.name ?? r.host ?? rec.host, sub.fqdn, sub.label);
  if (!hostRes.ok) return fail(c, hostRes.error, 400, { hostInvalid: true });
  const merged = { ...r, content: r.content !== undefined ? r.content : rec.content };
  const built = buildRecord(type, merged, sub.fqdn);
  if (!built.ok) return fail(c, built.error, 400, { recordInvalid: true });
  const cf = await cfUpdate(c.env, rec.cf_record_id, { ...built.payload, name: hostRes.name }, root);
  if (!cf.ok) return fail(c, `DNS 更新失败：${cfErrorMessage(cf)}`, 502, { cf: cf.errors, dnsUpstreamFailed: true });
  const newRemoteId = cf.result?.id && cf.result.id !== rec.cf_record_id ? cf.result.id : null;
  await c.env.DB.prepare(
    `UPDATE dns_records SET type=?, host=?, name=?, content=?, data=?, ttl=?, proxied=?, priority=?, comment=?, updated_at=?, cf_record_id=? WHERE id=?`
  ).bind(
    type, hostRes.host, hostRes.name, built.content || '', built.data ? JSON.stringify(built.data) : null,
    built.ttl, built.proxied, built.priority,
    r.comment !== undefined ? String(r.comment).slice(0, 200) : rec.comment,
    now(), newRemoteId || rec.cf_record_id, rid
  ).run();
  await audit(c, u.id, 'partner.record.update', hostRes.name, `${type} · ${sub.fqdn} · 合作方专用接口`);
  const fresh = await c.env.DB.prepare('SELECT * FROM dns_records WHERE id = ?').bind(rid).first();
  return ok(c, { record: partnerRecordShape(fresh) });
});

/* ---- 读取当前 NS 委派 ---- */
partnerServiceRoutes.get('/nameservers', async (c) => {
  const owned = await partnerOwned(c, c.req.query('fqdn') || c.req.query('id'));
  if (owned.error) return partnerFail(c, owned);
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM dns_records WHERE subdomain_id = ? AND type = 'NS' ORDER BY content"
  ).bind(owned.row.id).all();
  return ok(c, {
    fqdn: String(owned.row.fqdn),
    nameservers: (results || []).map((x: any) => String(x.content)),
    delegated: (results || []).length > 0,
  });
});

/* ---- 改 NS：整体替换该子域的 NS 记录集合（先建后删，失败不破坏旧委派） ---- */
partnerServiceRoutes.post('/nameservers', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const owned = await partnerOwned(c, b.fqdn || b.id);
  if (owned.error) return partnerFail(c, owned);
  const sub = owned.row;
  const ns = cleanNameservers(b.nameservers);
  if (ns.length < 2) return fail(c, 'nameservers 需要 2–10 台合法主机名', 400, { nsInvalid: true });
  const pause = await partnerDnsPauseBlock(c, sub);
  if (pause) return fail(c, pause, 403, { dnsPaused: true });
  const root = await partnerRootOf(c, sub);
  const old = await c.env.DB.prepare("SELECT * FROM dns_records WHERE subdomain_id = ? AND type = 'NS'")
    .bind(sub.id).all();
  const oldRows: any[] = old.results || [];
  const keep = new Set(ns);

  /* 先补齐新集合里还没有的 NS。任一台写入失败就整体返回，旧委派原样保留。 */
  for (const n of ns) {
    if (oldRows.some((x) => String(x.content).toLowerCase() === n)) continue;
    const built = buildRecord('NS', { content: n, ttl: 1 }, sub.fqdn);
    if (!built.ok) return fail(c, built.error, 400, { nsInvalid: true });
    const cf = await cfCreate(c.env, { ...built.payload, name: sub.fqdn }, root);
    if (!cf.ok) {
      return fail(c, `NS 写入失败：${cfErrorMessage(cf)}。根域后端可能不允许为非 apex 名称添加 NS 委派，旧委派保持不变`,
        502, { cf: cf.errors, nsUpstreamFailed: true });
    }
    await c.env.DB.prepare(
      `INSERT INTO dns_records
       (subdomain_id, cf_record_id, type, host, name, content, data, ttl, proxied, priority, comment,
        verify_lock, verify_preset, locked_at, locked_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      sub.id, cf.result.id, 'NS', '@', sub.fqdn, n, null, 1, false, null,
      'partner NS delegation', 0, null, null, null, now(), now()
    ).run();
  }
  /* 新集合全部落库后，才删掉不在集合里的旧 NS。单条删除失败只记警告，不回滚。 */
  const warnings: string[] = [];
  for (const x of oldRows) {
    if (keep.has(String(x.content).toLowerCase())) continue;
    const cf = await cfDelete(c.env, x.cf_record_id, root);
    if (cf.ok) await c.env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(x.id).run();
    else warnings.push(`${x.content}: ${cfErrorMessage(cf)}`);
  }
  await audit(c, u.id, 'partner.nameservers', String(sub.fqdn),
    `委派到 ${ns.join(', ')} · 合作方专用接口${warnings.length ? ' · 警告 ' + warnings.join(' | ') : ''}`);
  return ok(c, {
    fqdn: String(sub.fqdn),
    nameservers: ns,
    delegated: true,
    warnings,
    note: '子域委派后，本站该子域的其它记录将不再被上游递归解析；解析记录请改由委派目标 DNS 管理。',
  });
});
