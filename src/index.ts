import { effectiveRootList } from './lib/rootStore.js';
import { dnsProvider, backendFor } from './lib/cf.js';
import { recordTypesFor } from './lib/providerDns.js';
import { parsePausedRoots as parseDnsPausedRoots, DNS_PAUSED_DEFAULT } from './lib/dnsPause.js';
import { allSettings } from './lib/settingsCache.js';
import { DEFAULT_MESSAGE } from './lib/applyGate.js';
import { loadAiConfig } from './lib/aiReview.js';
import { runAiReviewBatch } from './lib/aiBatch.js';
import { emailRuleHint, emailRuleOf } from './lib/emailRule.js';
import { DEFAULT_FOOTER_ICP_HTML } from './lib/footerIcp.js';
import { DEFAULT_FOOTER_CONTACT_HTML } from './lib/footerContact.js';
import { reservedLabelsOf } from './lib/reserved.js';
import { reservedNlConfig, RESERVED_NL_DEFAULT_PRICE, PARTNER_NL_DEFAULT_PRICE,
  PARTNER_NL_DEFAULT_PRICES, partnerScheduledPrice, DEFAULT_PARTNER_PRICE_SCHEDULE,
  partnerFreeMeta, PARTNER_FREE_END_MS } from './lib/reservedNl.js';
import { publicStats, invalidatePublicStats } from './lib/publicStats.js';
import { publicCors } from './lib/publicCors.js';
import { getConfigCache, setConfigCache, CONFIG_CACHE_CONTROL, configCacheControl, invalidatePublicConfig } from './lib/configCache.js';
import { pickSettings, invalidateSettings } from './lib/settingsCache.js';
import { parsePausedRoots } from './lib/applyGate.js';
import { nodelocEnabled } from './lib/nodeloc.js';
import { githubEnabled } from './lib/github.js';
import { expiryRules } from './lib/expiry.js';
import { rootPageFor } from './html/rootPages.js';
import { spaFallbackPaths } from './lib/spaRoutes.js';
import { Hono } from 'hono';
import pointRoutes from './routes/points.js';
import redeemRoutes from './routes/redeem.js';
import { requireAuth, requireAdmin, clearSessionCache } from './middleware/auth.js';
import { bootstrap } from './middleware/bootstrap.js';
import { d1Saver } from './middleware/d1Saver.js';
import { energyDebtGuard } from './middleware/energyDebt.js';
import { csrfGuard } from './middleware/csrf.js';
import { checkAdGate } from './middleware/gates.js';
import { ok, fail, defaultQuotaOf } from './lib/util.js';
import { RECORD_TYPES, TTL_CHOICES, VERIFY_PRESETS, HOSTING_NS_PRESETS, TYPE_NAMES } from './lib/records.js';
import authRoutes from './routes/auth.js';
import nodelocRoutes from './routes/nodeloc.js';
import githubRoutes from './routes/github.js';
import termsRoutes from './routes/terms.js';
import whoisRoutes from './routes/whois.js';
import delegationRoutes from './routes/delegation.js';
import subdomainRoutes from './routes/subdomains.js';
import captchaRoutes from './routes/captcha.js';
import { captchaEnabled } from './lib/captcha.js';
import recordRoutes from './routes/records.js';
import adminRoutes from './routes/admin.js';
import chatRoutes from './routes/chat.js';
import notificationRoutes from './routes/notifications.js';
import profileRoutes from './routes/profile.js';
import ticketRoutes from './routes/tickets.js';
import transferRoutes from './routes/transfer.js';
import abuseRoutes from './routes/abuse.js';
import backupRoutes from './routes/backup.js';
import dataStoreRoutes from './routes/dataStore.js';
import emailRequestRoutes from './routes/emailRequests.js';
import showcaseRoutes from './routes/showcase.js';
import { createAppRoutes } from './routes/app.js';
import appAuthRoutes, { authorizePage } from './routes/appAuth.js';
import { energyRoutes, energyAdminRoutes } from './routes/energy.js';
import { checkLabelFor } from './routes/subdomains.js';
import { userKeyRoutes, openApiRoutes } from './routes/apiKeys.js';
import { userQuotaRequestRoutes, adminQuotaRequestRoutes } from './routes/quotaRequests.js';
import { partnerAdminRoutes, partnerServiceRoutes } from './routes/partner.js';
import { oauthProviderRoutes, oauthDiscoveryRoutes, oauthAdminRoutes, oauthPublicRoutes } from './routes/oauthProvider.js';
import { oauthAppsRoutes } from './routes/oauthApps.js';
import { passkeyRoutes } from './routes/passkey.js';
import { adsRoutes, adsAdminRoutes } from './routes/ads.js';
import { sweepExpiredAds } from './lib/ads.js';
import { freeRegisterEnabled } from './lib/freeRegister.js';
import { partnerV2AdminRoutes } from './routes/partnerV2.js';
import { partnerVisibleRoots, loadPartnerConfig } from './lib/partnerApi.js';

const app = new Hono();

/* Z.132 · 文档站独立部署在 docs.noxc.uk；站内所有「服务文档」入口与 /docs* 旧路径统一外跳。 */
const DOCS_SITE = 'https://docs.noxc.uk';

/**
 * 服务文档静态资源的取用：ASSETS 的 html_handling 会把
 *   /docs/index.html → /docs/、/docs/foo.html → /docs/foo
 * 这类路径做规范化 3xx。如果直接把 3xx 交回浏览器，下一轮请求又进 Worker，
 * Worker 又把路径改写回 /docs/index.html，就形成 Safari 报的
 * 「太多重新导向」无限循环（/docs 改 VitePress 后真实踩过）。
 *
 * 这里在 Worker 内部跟随这些 3xx，只把最终的 200/404 返回给浏览器；
 * 记录访问过的 path，检测到自指立即停下并回 404，绝不外吐 3xx。
 */
async function docsAsset(c: any, startPath: string): Promise<Response> {
  let url = new URL(startPath, c.req.url);
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++) {
    const key = url.pathname;
    if (seen.has(key)) break;            // 内部自指循环，停止
    seen.add(key);
    const res = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
    if (res.status < 300 || res.status >= 400) return res;
    const loc = res.headers.get('location');
    if (!loc) return res;
    url = new URL(loc, url);
  }
  return new Response('docs asset redirect loop', { status: 404 });
}

// /api/xxx/ 与 /api/xxx 等价（去掉结尾斜杠后重新分发）
app.use('/api/*', async (c, next) => {
  const url = new URL(c.req.url);
  if (url.pathname.length > 1 && url.pathname.endsWith('/') && !c.req.header('x-rewrite')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
    const headers = new Headers(c.req.raw.headers);
    headers.set('x-rewrite', '1');
    const req = new Request(url.toString(), { method: c.req.method, headers, body: c.req.raw.body });
    return app.fetch(req, c.env, c.executionCtx);
  }
  return next();
});

/**
 * whois.<根域名> 服务端重定向（不依赖前端 JS，最可靠）
 *  - /            → /whois.html
 *  - /google      → /whois.html?name=google
 *
 * 铁律：WHOIS 页本身（/whois.html、/whois、带查询串）永不被重定向，
 * 且不受任何登录态影响。下面的白名单在任何其它判断之前生效。
 */
app.use('*', async (c, next) => {
  let u;
  try { u = new URL(c.req.url); } catch { return next(); }
  const p = u.pathname;

  // ① WHOIS 页与接口、静态资源：绝对放行，任何 host 都不重定向
  if (/^\/whois(\.html)?$/i.test(p)) return next();
  if (p.startsWith('/api/')) return next();
  if (/\.(css|js|png|jpg|jpeg|webp|ico|svg|json|txt|woff2?)$/i.test(p)) return next();

  const seg = u.hostname.toLowerCase().split('.');
  if (seg.length < 3 || seg[0] !== 'whois') return next();

  // ② 只接管入口页（/ 与 /index.html）
  const root = p.replace(/^\/+|\/+$/g, '');
  if (root === '' || root === 'index.html') {
    return c.redirect('/whois.html', 302);
  }

  // ③ whois.<域>/<名称> 直接查询：仅限单一路径段且不是任何已知页面
  const KNOWN = new Set(['whois', 'whois.html', 'dashboard', 'dashboard.html',
    'admin', 'admin.html', 'domain', 'domain.html', 'terms', 'terms.html', 'index.html',
    'docs', 'docs.html']);
  if (!KNOWN.has(root.toLowerCase()) && !/[./]/.test(root) && !u.search) {
    return c.redirect(`/whois.html?name=${encodeURIComponent(root)}`, 302);
  }
  return next();
});

/* 请求引导（唯一入口）：静态资源整段跳过 D1、按需加载登录态、
   合并动态根域名、跨 isolate 幂等补列。详见 middleware/bootstrap.ts。
   放在 whois 重定向之后 —— 被 302 提前返回的请求一次库都不用查。 */
/* ★ D1 省流第一道：跨 isolate 缓存公开 GET 整响应。
   必须挂在 bootstrap 之前 —— 命中后 Worker 业务逻辑（含 settings 全表读、
   公开统计快照）一次都不跑，是 0 rows read，不只是「少读几行」。 */
app.use('*', d1Saver);

app.use('*', bootstrap);

/* CSRF：cookie 会话写请求必须同源（Origin / Sec-Fetch-Site 判定，
   Bearer 与平台回调路径豁免）。挂在 bootstrap 后（登录态已就绪）、
   欠能量闸门前。详见 middleware/csrf.ts。 */
app.use('*', csrfGuard);

/* 欠能量闸门：用积分兑换过能量但没付回的账号，除「付回能量」所需接口外，
   所有功能 API 一律 403。前端另有全屏遮挡层；这里是绕过前端也躲不掉的硬保证。
   静态资源 / 公开探针 / 管理员整段跳过，债务状态带 30 秒 isolate 缓存。 */
app.use('*', energyDebtGuard);

/* Z.132 · 旧文档站（VitePress / feok.uk 形态静态页）已下线，文档统一在
   https://docs.noxc.uk。任何 /docs* 路径只做一次 302 外跳，不再碰 ASSETS，
   也因此彻底避开旧版 ASSETS 规范化 + Worker 改写形成的自指重定向循环。 */
app.get('/docs/dnshe', (c) => c.redirect(DOCS_SITE, 302));
app.get('/docs/dnshe.html', (c) => c.redirect(DOCS_SITE, 302));

// 健康检查
app.get('/api/health', (c) =>
  ok(c, { ok: true, root: c.env.ROOT_DOMAIN, mock: c.env.CF_MOCK === '1', time: new Date().toISOString() })
);

// 头像读取代理（未配置 R2 公开域名时走这里；已配置则可直连 R2）
app.get('/api/avatar/:key', async (c) => {
  const key = String(c.req.param('key') || '');
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(key)) return c.text('bad key', 400);
  /* 工单图片与头像同桶：tk- 前缀是鉴权读取的工单图，公开代理必须拒绝，
     否则拿到 key 就能绕过工单归属校验读截图。 */
  if (key.startsWith('tk-')) return c.text('not found', 404);
  // 与上传一致：绑定存在即启用（R2 由 CI 自动绑定）
  if (!c.env.AVATARS) {
    return c.text('avatar storage not configured', 404);
  }
  const obj = await c.env.AVATARS.get(key);
  if (!obj) return c.text('not found', 404);
  const headers = new Headers();
  headers.set('Content-Type', obj.httpMetadata?.contentType || 'image/png');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(obj.body, { headers });
});

/**
 * 公开只读接口跨域：根域名静态页挂在 meoy.top / v-1.top 等独立域上，
 * 需要 fetch 官网的 /api/config 才能拿到「全部生效后缀」；
 * Z.109 起 /api/whois 与 /api/public/whois 也允许第三方站点跨域查询。
 * 这些都只读、不含任何密钥或账号信息；其余 /api/* 保持同源，不受影响。
 * 实现抽到 lib/publicCors.ts，index.ts 与回归读同一份源码。
 */
/* 任何写操作成功后立即让 /api/config 的整响应缓存失效。
   一处覆盖全部写路径（设置 / 根域名 / 暂停名单 / 审核 / 登录绑定…），
   不用在十几个路由里逐个加，也不会漏。统计快照只在会影响
   subdomains / users 的写路径失效，其余写操作只清内存缓存。 */
app.use('*', async (c, next) => {
  await next();
  try {
    if (c.req.method === 'GET' || c.res.status >= 400) return;
    const reqPath = new URL(c.req.url).pathname;
    /* Z.102.1 省流：OAuth 协议端点只写自己的 token / consent / audit 表，
       既不改 settings 也不改 sessions。以前每次换 token 都会把配置与登录态
       isolate 缓存全清，逼下一个请求重读 settings 全表（D1 放大器）。 */
    if (/^\/oauth\/(token|revoke|authorize\/decision)$/.test(reqPath)) return;
    invalidatePublicConfig();
    /* 统一配置层也要失效：后台改了任何 settings（暂停名单 / 根域名 / 公告 /
       积分规则…），本 isolate 的 30 秒缓存必须立刻作废，否则「保存即生效」会
       被缓存拖住。跨 isolate 由前端 ?_= 强制 fresh 兜底。 */
    invalidateSettings();
    /* 登录态 isolate 缓存同步失效：后台封禁 / 改角色 / 改配额 / 用户自己改资料
       后，下一次请求必须重新读 sessions JOIN users，不能拿 15 秒前的旧 user。 */
    clearSessionCache();
    const p = reqPath;
    if (/^\/api\/(admin\/)?subdomains/.test(p)
      || /^\/api\/auth\/register/.test(p)
      /* Z.102 的 /oauth/token、/oauth/userinfo 与公开统计无关：原来写 /^\/oauth\//
         会让每次换 token 都白跑一次统计快照失效。只保留真正会建用户的
         NodeLoc / GitHub 登录回调。 */
      || /^\/oauth\/(nodeloc|github)\//.test(p)
      || /^\/api\/admin\/users/.test(p)
      || /^\/api\/admin\/backup\/import\/(users|subdomains)/.test(p)) {
      /* 备份汇入会新增用户 / 域名，公开统计快照必须同步失效，否则首页数字滞后 */
      await invalidatePublicStats(c.env);
    }
  } catch { /* 失效失败不能影响写操作本身 */ }
});

app.use('/api/config', publicCors);
app.use('/api/stats', publicCors);
/* Z.109 · 公开 WHOIS API：任意来源可读（只读、无需 key、不带凭据）。
   /api/whois 是既有网页端点，/api/public/whois 是给第三方站点的标准端点。 */
app.use('/api/whois', publicCors);
app.use('/api/public/whois', publicCors);

// 前端初始化配置
// 公开配置（含站点品牌，登录页也要用）
async function buildConfigData(c: any) {
  /* 白名单挑字段：整张 settings 只在 Worker 内存里，绝不下发敏感 key。
     统一配置层命中缓存时这里是 0 次 D1，未命中也只 1 次全表读。 */
  const CONFIG_KEYS = ['site_name','logo_url','favicon_url','footer_icp_html','footer_contact_html','font_body','font_display','mail_verify_required','mail_provider','mail_from','apply_paused','apply_paused_message','ai_review_roots','dns_unlimited_roots','default_quota','announcement','root_apply_paused','dns_paused_roots','dns_migration_notice'] as const;
  const s = await pickSettings(c.env, CONFIG_KEYS);
  // 注册是否需要邮箱验证码（后台开启且邮件服务已配置时才真正启用）
  const mailOk = !!(String(s.mail_provider || c.env.MAIL_PROVIDER || '').trim()
    && String(c.env.MAIL_API_KEY || '').trim());
  const verifyRequired =
    String(c.env.MAIL_VERIFY_REQUIRED || s.mail_verify_required || '0').trim() === '1';

  /* 性能优化：以下子项彼此独立，旧版逐个 await 串行累加延迟（GitHub / NodeLoc
     开关各要读若干配置、公开统计要查两张表）。现在一次性并发发起，冷缓存时
     /api/config 的耗时从「若干次往返相加」压到「最慢的那一次」。
     各函数内部仍走 settingsCache，命中缓存时 0 次 D1，并发不会放大读取量。 */
  const [effectiveRoots, ai, emailRule, reserved, reservedNl, captcha, nodeloc, github,
    expiry, quota, stats, partnerRootsVisible, partnerCfg, freeRegister, dnsCfg] = await Promise.all([
    effectiveRootList(c.env).then((r) => r.map((x) => x.domain)),
    loadAiConfig(c.env).catch(() => null),
    emailRuleOf(c.env),
    reservedLabelsOf(c.env).then((r) => [...r]),
    reservedNlConfig(c.env).catch(() => ({
      enabled: false, defaultPrice: RESERVED_NL_DEFAULT_PRICE, prices: {},
      allNames: false, exclusive: true, pointsPerEnergy: 3,
      partnerEnabled: true, partnerPrices: { ...PARTNER_NL_DEFAULT_PRICES },
      partnerDefaultPrice: PARTNER_NL_DEFAULT_PRICE,
      partnerSchedule: { ...DEFAULT_PARTNER_PRICE_SCHEDULE },
      partnerRoots: [], partnerChannelEnabled: false,
      channelEnabled: false, anyChannelEnabled: false,
    })),
    captchaEnabled(c.env),
    nodelocEnabled(c.env),
    githubEnabled(c.env),
    expiryRules(c.env),
    defaultQuotaOf(c.env),
    publicStats(c.env),
    partnerVisibleRoots(c.env).catch(() => []),
    loadPartnerConfig(c.env).catch(() => null),
    /* Z.106：与 nlOfferOf / createDomainCore 同一份开关，走 settingsCache，0 次额外 D1 */
    freeRegisterEnabled(c.env),
    dnsProvider(c.env),
  ]);

  /* 合作方后缀：只有联调通过 + 站长打开显示才拼进 rootDomains。
     hidden 时注册页、首页、/check、开放 API /roots 全部看不到。 */
  const rootDomains = [...effectiveRoots, ...partnerRootsVisible.filter((d) => !effectiveRoots.includes(d))];

  /* 合作后缀一律按「此刻」的限时统一价，覆盖老库里残留的
     fj.kg=500 / 其它=100 定价表；表里显式 0 仍表示关闭该后缀。 */
  const partnerNow = partnerScheduledPrice(reservedNl.partnerSchedule, Date.now());
  /* Z.111 · 合作后缀单独限时免费（fj.kg，至 12/25 23:59 UTC）。
     与 nlOfferOf / freeRegistrationRoot 用同一份 reservedNlConfig 里的
     partnerFreeEndsAt，服务端按当前时刻判定，切换瞬间全链路同步。 */
  const partnerFree = partnerFreeMeta(Date.now(),
    Number(reservedNl?.partnerFreeEndsAt) || PARTNER_FREE_END_MS);
  const partnerFreeRoots = partnerFree.active
    ? partnerFree.roots.filter((d) => partnerRootsVisible.includes(d)) : [];
  const partnerEffectivePrices: Record<string, number> = {};
  for (const d of partnerRootsVisible) {
    const tablePrice = (reservedNl.partnerPrices || {})[d];
    partnerEffectivePrices[d] = tablePrice === 0 ? 0
      : partnerFreeRoots.includes(d) ? 0 : partnerNow.price;
  }

  return {
    signupEmailRule: emailRule,
    signupEmailHint: emailRuleHint(emailRule),
    rootDomain: rootDomains[0] || c.env.ROOT_DOMAIN,
    rootDomains,
    /* 公开可读的合作后缀信息与控制台地址（绝不含令牌 / 端点细节） */
    partnerRoots: partnerRootsVisible,
    /* ★ 合作后缀限时统一价：服务端按当前时刻算一次，下面所有下发字段
       与 nlOfferOf（/check / 下单 / 查单）用同一个 partnerScheduledPrice，
       切换零点不会出现「页面 50 NL、下单 150 NL」。 */
    /* 后缀类型标注（web3 / handshake / psl / dns / third）与 NL 价格，
       注册页据此在展开网格里标注类型、显示当前统一价 */
    partnerRootKinds: partnerCfg
      ? Object.fromEntries(Object.entries(partnerCfg.rootKinds || {})
        /* 自有后缀即使被对方标注成 third，也绝不下发类型徽标 */
        .filter(([k]) => !effectiveRoots.includes(String(k).toLowerCase())))
      : {},
    /* 与 nlOfferOf（/check、下单、查单确认）共用同一份 reservedNlConfig，
       不再另从 CONFIG_KEYS 的 s 里读 —— 那个列表没收录这个 key，
       会让后台改过的价格永远下发不出去。 */
    partnerNlPrices: partnerEffectivePrices,
    partnerNlDefaultPrice: partnerNow.price,
    /* 限时价元信息：注册页/后台据此显示「限时 50 NL · 12/31 后 150 NL」 */
    partnerNlPrice: partnerNow.price,
    partnerNlPhase: partnerNow.phase,
    partnerNlPromoPrice: partnerNow.promoPrice,
    partnerNlRegularPrice: partnerNow.regularPrice,
    partnerNlNextPrice: partnerNow.nextPrice,
    partnerNlPromoEndAt: partnerNow.endsAt,
    partnerNlPromoEndIso: partnerNow.endsAtIso,
    /* Z.111 · 单独限时免费后缀清单与截止（UTC），前端据下标「限时免费」 */
    partnerFreeRoots,
    partnerFreeActive: partnerFreeRoots.length > 0,
    partnerFreeEndAt: partnerFree.endsAt,
    partnerFreeEndIso: partnerFree.endsAtIso,
    partnerConsoleUrl: partnerCfg ? partnerCfg.consoleUrl : '',
    partnerName: partnerCfg ? partnerCfg.partnerName : '',
    // 系统保留名称：公开名单，注册页 / WHOIS 可即时提示；管理员仍可自建
    reservedLabels: reserved,
    // 保留域名 NL 兑换：只下发价格表与开关，不下发任何支付凭据
    reservedNl,
    /* 全站 NL 统一价（取消积分制度）：前端与第三方据此显示「10 NL/个」；
       与 /check、下单、查单确认共用同一份 reservedNlConfig，零额外 D1。 */
    nlFlatPrice: Number(reservedNl?.flatPrice || 0),
    /* Z.106 · 本站自有域名免费注册 + 自动审核：前端据此切换价格行 / 兑换卡；
       合作后缀的价格仍由 partnerNlPrices / rootNlPrices 单独下发，一字不动。 */
    freeRegister,
    nlFlatEnabled: !freeRegister && !!reservedNl?.flatChannelEnabled,
    // 注册滑块验证：前端据此决定是否渲染，后端注册接口用同一份判定
    captchaEnabled: captcha,
    // NodeLoc 第三方登录：只有后台开启且凭据齐备才显示按钮，不下发任何密钥
    nodelocEnabled: nodeloc,
    // GitHub 第三方登录 / 绑定：同样只下发布尔值，Secret 与 access_token 绝不出 Worker
    githubEnabled: github,
    // 存储绑定状态：只给布尔值，方便一眼确认 KV / R2 是否已自动挂上
    kvBound: !!c.env.KV,
    avatarUpload: !!c.env.AVATARS,
    /* 积分制度已取消：后缀菜单改为显示每个根域名的 NL 价格。
       本站自有后缀 = 全站统一价，zerexa 合作后缀 = 合作方限时价。
       与 /check、下单、查单共用同一份 reservedNlConfig，零额外 D1。 */
    rootNlPrices: Object.fromEntries(effectiveRoots.map((d) => [
      d, (partnerRootsVisible.includes(d)
        ? (partnerFreeRoots.includes(d) ? 0
          : Number((partnerEffectivePrices || {})[d] || partnerNow.price))
        : (freeRegister ? 0 : Number(reservedNl?.flatPrice || 0))),
    ])),
    // 域名有效期 / 续期窗口（窗口留空时按有效期一半自动推算）：首页与注册须知据此渲染
    expiry,
    allowSignup: c.env.ALLOW_SIGNUP !== '0',
    requireApproval: c.env.REQUIRE_APPROVAL === '1',
    applyPaused: String(c.env.APPLY_PAUSED || s.apply_paused || '').trim() === '1',
    applyPausedMessage: String(s.apply_paused_message || '').trim() || DEFAULT_MESSAGE,
    // 按后缀单独暂停：公开名单（不含任何敏感信息），首页 / 注册页据此标注与锁定。
    // 环境变量 ROOT_APPLY_PAUSED 与后台设置取并集，与注册接口的 applyGate 同口径。
    pausedRoots: parsePausedRoots([
      String(c.env.ROOT_APPLY_PAUSED || ''), String(s.root_apply_paused || ''),
    ].join(',')),
    rootApplyPausedFromEnv: parsePausedRoots(c.env.ROOT_APPLY_PAUSED || '').length > 0,
    recordTypes: TYPE_NAMES.map((k) => ({ key: k, ...RECORD_TYPES[k] })),
    /* Z.125 · 面板实拍「要对应」：图1 = AnyNS，图2+图3 = Spaceship。
       每份清单由后端真常量生成（规格仍复用 RECORD_TYPES），前端下拉按当前
       域名的后端取对应那份，不再一律给 13 种并集让服务端事后拒绝。 */
    recordTypesByProvider: Object.fromEntries(
      ['cloudflare', 'anyns', 'seus', 'spaceship'].map((k) => [
        k, recordTypesFor(k).map((x) => ({ key: x, ...RECORD_TYPES[x] })),
      ])),
    /* 每个生效根域名的实际后端，前端据此选清单；与 DNS 写接口 backendFor 同源 */
    rootBackends: Object.fromEntries(rootDomains.map((d) => [d, backendFor(c.env, dnsCfg, d)])),
    ttlChoices: TTL_CHOICES,
    verifyPresets: VERIFY_PRESETS,
    // 托管服务 NS 预设：NS 也是普通 DNS 记录，前端不写死服务器名
    hostingNsPresets: HOSTING_NS_PRESETS,
    siteName: s.site_name || 'Noxc',
    logoUrl: s.logo_url || '/img/logo.jpg',
    faviconUrl: s.favicon_url || '/favicon.ico',
    // 站点公告：后台「站点设置 → 站点公告」的纯文本，留空则不渲染。
    // 以前漏在 SELECT 清单外，前端永远读到 undefined，公告条一次都没出现过。
    // 只回纯文本（不解析 HTML），前端用 textContent 渲染，管理员写什么就显示什么。
    announcement: String(s.announcement || '').trim().slice(0, 300),
    // 「暂停解析」：meoy.top 迁移已完成，默认名单为空、解析正常。
    // 名单与提示仍由后台配置驱动（通用维护开关），但代码不再塞默认值。
    // 不含任何密钥；管理令牌只留在服务端，绝不下发浏览器。
    dnsPausedRoots: parseDnsPausedRoots(s.dns_paused_roots === undefined ? DNS_PAUSED_DEFAULT : s.dns_paused_roots),
    migrationNotice: String(s.dns_migration_notice || '').trim().slice(0, 300),
    // 只给布尔：Worker Secret 或后台「站点设置」任一配了管理令牌即为 true，
    // 但令牌本体绝不进公开配置（后台 GET 也只回掩码）。
    anynsBackendEnabled: !!String(c.env.ANYNS_API_TOKEN || '').trim()
      || !!String((await allSettings(c.env)).get('anyns_api_token') || '').trim(),
    seusBackendEnabled: !!String((await allSettings(c.env)).get('seus_api_token') || '').trim(),
    fontBody: s.font_body || 'system',
    fontDisplay: s.font_display || 'system',
    // 首页展示的额度跟着后台「站点设置」走，与注册同一逐级回落口径
    defaultQuota: quota,
    // 首页「注册人数 / 已开通域名」：随 /api/config 一次返回，不新增首屏请求
    publicStats: stats,
    // 页脚备案链接：首次部署即显示（审核要求），后台可覆盖；管理员主动清空则隐藏
    footerIcpHtml: s.footer_icp_html === undefined ? DEFAULT_FOOTER_ICP_HTML : String(s.footer_icp_html),
    // 页脚联系方式：首次部署即显示（Telegram 邀请链接），后台可覆盖；管理员主动清空则隐藏
    footerContactHtml: s.footer_contact_html === undefined ? DEFAULT_FOOTER_CONTACT_HTML : String(s.footer_contact_html),
    // 仅名单，不含任何 AI 接口地址或密钥
    aiReviewRoots: String(s.ai_review_roots || 'v-1.top').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    dnsUnlimitedRoots: String(s.dns_unlimited_roots || 'v-1.top').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    aiStatus: ai ? {
      enabled: ai.enabled,
      ready: ai.configured,
      provider: ai.provider,
      roots: ai.roots,
      model: ai.model || '',
      modelSelected: !!ai.model,
    } : { enabled: false, ready: false, provider: 'custom', roots: [], model: '', modelSelected: false },
    // 邮箱验证码：mailOk 表示邮件服务已配置（可发送），verifyRequired 表示后台开了注册验证
    mailOk,
    mailVerifyRequired: verifyRequired,
    verifyRequired: verifyRequired && mailOk,
  };
}

/* 公开配置：整响应缓存 30 秒 + 浏览器私有缓存 30 秒。
   所有字段都是公开配置，不含登录态数据，可安全跨请求复用。
   /api/app/v1/bootstrap 复用同一份缓存，App 冷启动不会多打一遍 D1。 */
async function configData(c: any, bypass = false) {
  const hit = bypass ? null : getConfigCache();
  const data = hit ?? await buildConfigData(c);
  if (!hit) setConfigCache(data);
  return data;
}

app.get('/api/config', async (c) => {
  /* 后台保存后前端会带 ?_=<ts> 强制刷新：必须绕过 isolate 缓存，
     否则落到旧 isolate 会返回 30 秒内的旧配置，破坏「保存即生效」。 */
  const cfgData: any = await configData(c, !!c.req.query('_'));
  const res = ok(c, cfgData);
  res.headers.set('Cache-Control', configCacheControl(Number(cfgData?.partnerNlPromoEndAt || 0)));
  return res;
});


// 公开统计（与 /api/config 同源同口径，便于根域名静态页 / 第三方读取）
app.get('/api/stats', async (c) => {
  const res = ok(c, await publicStats(c.env));
  res.headers.set('Cache-Control', 'public, max-age=60');
  return res;
});

/* Z.104 · 广告推广位：用户端自己判登录态（/active 与 /logo/:key 公开），
   所以整个子应用必须在 requireAuth 段之前挂，内部按路径分别校验。 */
app.route('/api/ads', adsRoutes);

// 认证
/* NodeLoc OAuth 必须先于 /api/auth 挂载：Hono 按注册顺序匹配，
   否则 /api/auth 子应用会先把 /nodeloc/start 吞成 404。
   同时注册 /oauth/nodeloc 前缀，便于在 NodeLoc 应用里登记直观的回调地址。 */
app.route('/api/auth/nodeloc', nodelocRoutes);
app.route('/oauth/nodeloc', nodelocRoutes);
/* GitHub OAuth 同样必须先于 /api/auth 挂载，否则会被子应用吞成 404。
   回调地址在 GitHub OAuth App 里登记为 https://<域名>/oauth/github/callback。 */
app.route('/api/auth/github', githubRoutes);
app.route('/oauth/github', githubRoutes);
/* Z.103 · Passkey（WebAuthn 真实现）：注册绑号需登录，登录两条公开。
   ★ 必须先于 /api/auth 挂载：Hono 子应用会把它之后的 /api/auth/passkey/*
   整条吞成 404（与 /api/auth/nodeloc、/api/auth/github 同一条踩坑）。 */
app.route('/api/auth/passkey', passkeyRoutes);
app.route('/api/auth', authRoutes);
/* Z.102 · Noxc OAuth Provider（本站作为授权服务器，不是 NodeLoc / GitHub 客户端）：
   第三方站点用 Noxc 账号登录，授权码 + PKCE S256；挂在 /api/auth 之后、
   /api/admin/* 鉴权之后。/.well-known 自动发现单独挂前缀。 */
app.route('/oauth', oauthProviderRoutes);
app.route('/.well-known', oauthDiscoveryRoutes);
app.route('/api/oauth', oauthPublicRoutes);
// 第三方邮箱注册申请：公开，不需要登录（管理员审批接口在 /api/admin 下）
app.route('/api', emailRequestRoutes);
app.route('/api/notifications', notificationRoutes);
app.route('/api', termsRoutes);
// WHOIS 公开查询（无需登录）
app.route('/api', whoisRoutes);
// 用户案例展示：公开只读，默认不展示，只有用户主动开启的域名会出现
app.route('/api', showcaseRoutes);

/* Noxc 手机版（完全原生 App）专用接口：一次拿全四个 tab 的数据。
   挂在 requireAuth 之前 —— bootstrap 自己判断登录态，未登录也要能拿到公告/统计。 */
app.route('/api/app/v1', createAppRoutes(
  (c) => configData(c),
  /* 管理后台概览复用现有 /api/admin/* 端点：转发原始 Cookie 与 env，
     服务端 requireAdmin 照常生效，App 专用层不复制任何查询逻辑。 */
  async (c, path) => {
    const req = new Request(new URL(path, c.req.url), {
      method: 'GET',
      headers: c.req.raw.headers,
    });
    const res = await app.fetch(req, c.env, c.executionCtx);
    return await res.json().catch(() => ({}));
  },
));

/* App 浏览器授权登录：/issue 需登录（自己判 c.get('user')），/exchange 公开。
   挂在 requireAuth 段之前，避免 /exchange 被拦截（凭一次性码换会话）。 */
app.route('/api/app/v1/auth', appAuthRoutes);

// 需要登录的接口
// 滑块验证独立前缀也要登录：未登录领不到挑战，也就没法为别人刷票据
app.use('/api/captcha', requireAuth);
app.use('/api/captcha/*', requireAuth);
app.use('/api/points/*', requireAuth);
app.use('/api/redeem/*', requireAuth);
app.use('/api/subdomains/*', requireAuth);
app.use('/api/delegation/*', requireAuth);
app.use('/api/records/*', requireAuth);
app.use('/api/soa', requireAuth);
app.use('/api/admin/*', requireAuth, requireAdmin);
app.use('/api/chat/*', requireAuth);
app.use('/api/profile/*', requireAuth);
app.use('/api/tickets/*', requireAuth);
app.use('/api/transfer/*', requireAuth);
/* Z.128 · 开放登录：任何登录用户都能申请接入 Noxc OAuth（AI 自动审核） */
app.use('/api/oauth-apps', requireAuth);
app.use('/api/oauth-apps/*', requireAuth);

/* Z.104 · 广告到期「必须续期」服务端硬闸门。
   前端的不可关闭弹窗由 /api/ads/renewal-gate 驱动；这里兜住绕过前端直接打
   功能 API 的情况：名下有 expired 且 decision_pending 的广告时，所有非白名单
   接口统一 403 + ADS_RENEWAL_REQUIRED，前端 api.req 见到就强制重挂遮罩。
   白名单只放行弹窗自身、充值（余额不足时要能充 500 NL）、欠能量闸门与配置探针。 */
/* 判定本体在 middleware/gates.ts，与 Bearer 通道共用（open API 注入
   user 后复检同一份口径，广告到期不能拿 API key 绕过）。 */
app.use('/api/*', async (c, next) => {
  let p = '/';
  try { p = new URL(c.req.url).pathname; } catch { return next(); }
  const blocked = await checkAdGate(c, c.get('user'), p);
  if (blocked) return blocked;
  return next();
});

// 独立前缀，且必须早于 recordRoutes 的 /subdomains/:id/verify：
// 旧 /api/subdomains/captcha/verify 会被 :id 当成域名查库，回「子域名不存在」
app.route('/api/captcha', captchaRoutes);
app.route('/api/points', pointRoutes);
app.route('/api/redeem', redeemRoutes);
app.route('/api', recordRoutes);
app.route('/api/profile', profileRoutes);
app.route('/api/tickets', ticketRoutes);
app.route('/api/transfer', transferRoutes);
app.route('/api/subdomains', subdomainRoutes);
// NS 委派：/api/delegation/providers 与 /api/subdomains/:id/delegation
app.route('/api/delegation', delegationRoutes);
app.route('/api/subdomains', delegationRoutes);
/* NodeLoc 能量兑换：用户端 /api/energy（含公开回调），管理端 /api/admin/energy。
   管理端挂在 /api/admin/* 的 requireAdmin 之后、adminRoutes 之前。 */
app.route('/api/admin/ads', adsAdminRoutes);
app.route('/api/admin/energy', energyAdminRoutes);
app.route('/api/energy', energyRoutes);
/* 无限配额申请（后台审核）：具名导入，不进 App 契约扫描 */
app.route('/api/admin', adminQuotaRequestRoutes);
/* 合作方深度接入后台：配置 / 联调 / 显示开关 / 专用服务账号 */
app.route('/api/admin', partnerAdminRoutes);
/* 站点设置里的「Noxc OAuth 应用」：登记 / 轮换 / 停用，受 /api/admin/* 的 requireAdmin 保护 */
app.route('/api/admin/oauth', oauthAdminRoutes);
/* Z.128 · 我的应用 / 我授权过的 / 申请接入（用户端，AI 审核后自动登记） */
app.route('/api/oauth-apps', oauthAppsRoutes);
/* 方向 B · 乐子Domain 协议 v2 客户端：管理员联调 / 对账 / 注册 / 改 NS。
   具名导入同 partner.ts，不进 App 契约扫描；key 只从 Worker 环境变量取。 */
app.route('/api/admin', partnerV2AdminRoutes);
app.route('/api/admin', adminRoutes);
/* 数据备份：子域名 / 用户 CSV + 站点设置 JSON，可重新汇入（仅管理员） */
app.route('/api/admin/backup', backupRoutes);
/* Z.135 · 后台数据存储：D1 / Supabase 双源并存、CSV 汇出汇入、按表渐进迁移 */
app.route('/api/admin/datastore', dataStoreRoutes);
app.route('/api/chat', chatRoutes);

// 滥用举报：提交与配置公开，管理端点要求管理员
app.use('/api/abuse/admin', requireAuth, requireAdmin);
app.use('/api/abuse/admin/*', requireAuth, requireAdmin);
app.use('/api/abuse/mine', requireAuth);
app.route('/api/abuse', abuseRoutes);

/* 开放 API v1：第三方站点服务端用 Bearer API key 调用，不走 session。
   必须挂在 /api/* 兜底之前；它自己用 verifyApiKey 鉴权，不套 requireAuth。
   注册域名复用 createDomainCore，与网页注册同一套配额 / 积分 / 审核判定。 */
app.route('/api/open/v1', openApiRoutes);
/* 单独开给合作方 zerexa 的一组接口：Bearer 专用服务账号 key，
   挂在 /api/* 兜底之前；普通用户 key 一律 403。 */
app.route('/api/partner/v1', partnerServiceRoutes);

/* 无限配额申请：需网页登录态，用户查看概况 / 提交申请 / 看结果 */
app.use('/api/quota-request', requireAuth);
app.use('/api/quota-request/*', requireAuth);
app.route('/api/quota-request', userQuotaRequestRoutes);

/* 用户自己的 API 控制台：需要网页登录态，登录后自动生成默认密钥。 */
app.use('/api/api-keys', requireAuth);
app.use('/api/api-keys/*', requireAuth);
app.route('/api/api-keys', userKeyRoutes);

/** Z.137 · 旧结算页（含未清缓存的旧 bundle）一直调 POST /api/check，
    但服务端从来没挂过它 —— 落到 /api/* 兜底回 404「接口不存在」，
    报价拿不到、按钮永远灰着，自然「创建不了订单也不能支付」。
    这里补一个同源别名，与 GET /api/subdomains/check 共用 checkLabelFor；
    新版前端已改成直接调真实接口，这条只为兼容旧缓存与外部调用。 */
app.post('/api/check', requireAuth, async (c) => {
  const b: any = await c.req.json().catch(() => ({}));
  return ok(c, await checkLabelFor(c, c.get('user'), b?.label, b?.root, b?.discountCode));
});

// API 兜底
app.all('/api/*', (c) => fail(c, '接口不存在', 404));

/* App 浏览器授权页：Worker 直出 HTML，不依赖前端构建链。
   必须早于末尾的 app.all('*') SPA 回落，否则会被 ASSETS 当成前端路由处理。 */
app.get('/app-authorize', (c) => {
  const res = c.html(authorizePage());
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
});

// 静态资源：run_worker_first = true 时由 Worker 回落到 ASSETS
// 注意：不要自己改写路径（补 index.html、去 .html 等）。
// ASSETS 自带规范化（/xxx.html ⇄ /xxx），Worker 再改一次就会形成自指 307 循环。
/* SPA 回落：Vite 只产出一个 index.html，所有页面路径都由 React 接管。
   注意：静态资源（/assets、/css、/img…）仍原样交给 ASSETS。
   清单来自 lib/spaRoutes.ts（唯一来源），不再手写第二份 —— 以前 /report
   与 /abuse 只加在前端 ROUTES、没加进这里，直接打开就被 ASSETS 判 404
   空 body，整页白屏。新增页面只需改 SPA_PAGE_NAMES。 */
const SPA_PATHS = new Set(spaFallbackPaths());
app.all('*', async (c) => {
  const reqUrl = new URL(c.req.url);
  const path = reqUrl.pathname.replace(/\/+$/, '') || '/';
  // 根域名落地页由 TypeScript 模板直出：两个域名既可以指到本 Worker，
  // 也可以 npm run emit:root-pages 导出后继续挂静态托管，不必再往仓库放 .html。
  if (path === '/' || path === '/index.html') {
    const rootPage = rootPageFor(reqUrl.hostname);
    if (rootPage) return c.html(rootPage);
  }
  /* Z.132 · 文档入口外跳到 docs.noxc.uk：/docs、/docs/、/docs.html 与所有
     /docs/* 旧书签都只 302 一次。不再读取 dist/client/docs/ 静态产物，也不
     再调用历史遗留的 docsAsset()（保留函数仅供重定向循环回归做反向对照）。 */
  if (path === '/docs' || path === '/docs/' || path === '/docs.html' || path.startsWith('/docs/')) {
    return c.redirect(DOCS_SITE, 302);
  }
  if (SPA_PATHS.has(path) || SPA_PATHS.has(path + '.html')) {
    const url = new URL('/', c.req.url);
    const shell = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
    /* Z.67：照抄 feok-sub next.config.ts 的账户路由口径。HTML 外壳只有一份、
       带内容 hash 的 /assets/* 仍 immutable，所以 no-store 不会拖慢重复访问，
       却能避免 OAuth 回调后浏览器拿回旧控制台壳、显示出上一登录态的页面。 */
    const res = new Response(shell.body, shell);
    res.headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
    res.headers.set('CDN-Cache-Control', 'no-store');
    return res;
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

app.notFound((c) => fail(c, '页面不存在', 404));

/**
 * 定时触发：每小时整点把所有待审域名重新交给 AI 判定一次
 * （wrangler.toml [triggers] crons = ["0 * * * *"]）。
 * 除了 cron，新申请提交时也会立即跑同一套批处理，所以网关偶尔超时
 * 留下的 pending 不会被永久挂住。两条路径靠 ai_claim_at 原子锁互斥，
 * 不会重复调用模型或重复批准。
 */
/* ctx / scheduledController 由 Workers 运行时提供，形状由运行时保证。
   这里用 any 承接，避免依赖全局类型声明（本地无 workers-types 时会误报
   TS2304，而 CI 已把 TS2304 设为阻断项）。 */
export default {
  fetch: (request: Request, env: any, ctx: any) => app.fetch(request, env, ctx),
  async scheduled(_controller: any, env: any, ctx: any) {
    ctx.waitUntil(runAiReviewBatch(env, 'cron'));
    /* Z.104：每小时把到期广告落库成 expired，立起「待决策」标记。
       展示接口本身也带 expires_at > now，cron 晚跑不会漏出过期广告。 */
    ctx.waitUntil(sweepExpiredAds(env).catch(() => 0));
  },
};
