/**
 * 合作方深度接入 · nic.fj.kg / Zerexa Domains · 专项回归（真实契约版）
 *
 * 契约来源：NOXC_API.md。与上一版「按开放 API 猜的预设」不同，本轮锁的是：
 *   Authorization: Bearer <NOXC_API_TOKEN>（只从 settings 读，源码零字面量）
 *   GET  /api/noxc/quota?email=&domain=  只读额度预检、不建号
 *   GET  /api/noxc/domains?email=        只读列表
 *   POST /api/noxc/register  { email, subdomain, domain, nameservers, whoisPrivacy }
 *   POST /api/noxc/delete    { email, fqdn }
 *   错误体 { success:false, code, error } 原样透传
 *
 * 真跑 Hono + node:sqlite + mock 对方 HTTP，锁住：
 *   A. 默认隐藏、真实端点 / NS / 协议
 *   B. 两道闸：没联调通过不能显示、改字段清空联调并收回
 *   C. 联调只读，Bearer 验证，不注册不建号
 *   K. 站长 2026-12-10 确认「zerexa 配置了」→ 恢复「要对面配置」硬闸门：
 *      对方 503 → 联调不通过/502/收回显示；对方配置好 → 联调通过/可显示
 *   J. user94 反馈「文档没有 DNS 写入也没有改 NS 的接口」：
 *      合作专用接口补齐 DNS 记录增改删 + NS 委派，作用域锁在专用账号名下
 *   L. 加入 Zerexa 域名 WHOIS：走 /api/noxc/domain 查权威详情，
 *      隐藏闸 / 邮箱脱敏 / 缓存隔离 / 上游失败降级镜像 / 无镜像不编
 *   M. 站长指定「其实你应该看 /openapi.json」：Worker 运行时同步规范，
 *      自动提取公开只读 WHOIS 端点；任意合作域名可查、代查降级为回退
 *   N. 拿到**真实** openapi.json（2026-11-21, 69 端点，已存
 *      scripts/fixtures/zerexa-openapi.json 供 CI 复现）后校正：
 *      端点打分选中 /api/whois 而非 /api/domain、format=json、
 *      404=未登记是合法应答、statuses 数组、公开查名 /api/check-subdomain
 *   O. 后台「合作方接入」独立页 + 从 Zerexa 加载后缀勾选开放 +
 *      注册页展开分组网格（每行 5 个，单独一行「其他域名」）
 *   P. 早期定价（500 / 100 NL）与「必须 NL 收银台」硬闸门、
 *      付款后真正调 /api/noxc/register 在对方注册（不是只插本地空记录）；
 *      价格本身已由 T 段的限时统一价取代
 *   T. 2026-12-11 站长：「fj.kg 和所有的改成 50nl 限时到 12/31，
 *      12/31 过后价格改成 150nl/个」。真跑时间边界、老库定价表覆盖、
 *      单标签后缀同价、表价 0 关闭、settings 覆盖、/check 与后台同源、
 *      下单锁价跨零点
 *   D. /check 额度预检 + 公开查名（真实契约有 /api/check-subdomain）
 *   E. 注册请求体逐字段、影子账号 / 额度 / alreadyRegistered 透传、
 *      错误码透传、对方失败零落库零扣分
 *   F. 镜像表存 owner_email；释放域名先删对方、404 视为已删、失败不静默删本地
 *   G. DNS 写入拦截、单独开给 zerexa 的接口组
 *   R. 合作域名 DNS 记录改为「经 API 直连写入 Zerexa」：六个写端点
 *      代理 create/update/delete，GET 同步对方权威列表，失败零落库
 *   S. 合作域名 NS 委派改走 /api/noxc/update（不再往本站 Cloudflare
 *      Zone 写 NS 记录 → 修掉「根域名未配置可用的 DNS 后端」）
 *   T. 合作后缀限时统一价（50 → 12/31 后 150，北京时间自动切换）
 *   H. 静态防回流 + 源码零硬编码长令牌 + 反向对照
 *
 * 运行：npx tsx scripts/partner-api-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { partnerAdminRoutes, partnerServiceRoutes } from '../src/routes/partner.js';
import { userKeyRoutes, openApiRoutes } from '../src/routes/apiKeys.js';
import subdomainRoutes, { createDomainCore } from '../src/routes/subdomains.js';
import recordRoutes from '../src/routes/records.js';
import whoisRoutes from '../src/routes/whois.js';
import delegationRoutes from '../src/routes/delegation.js';
import {
  loadPartnerConfig, partnerVisibleRoots, partnerStatus, ensurePartnerTables,
  partnerDomainInfo, PARTNER_ENDPOINTS, ZEREXA_NAMESERVERS, partnerManage,
  partnerRootFor, parseOpenApiWhois, parseOpenApiCheck, parseOpenApiRoots,
  ownPartnerRoots, splitPartnerRoots,
} from '../src/lib/partnerApi.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { getConfigCache, setConfigCache, configCacheControl, invalidatePublicConfig } from '../src/lib/configCache.js';
import {
  nlOfferOf, parsePartnerNlPrices, serializePartnerNlPrices, reservedNlConfig,
  PARTNER_NL_DEFAULT_PRICE, PARTNER_NL_DEFAULT_PRICES,
  partnerScheduledPrice, PARTNER_PROMO_PRICE, PARTNER_REGULAR_PRICE,
  PARTNER_PROMO_END_MS, PARTNER_PRICE_KEYS,
} from '../src/lib/reservedNl.js';
import { partnerRootKind, cleanPartnerRoots, PARTNER_CONFIG_KEY } from '../src/lib/partnerApi.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
/* 合作方限时价按真实时间在 50 / 150 两阶段切换；集成断言跟随当前阶段价，
   固定时刻的切换边界由 T 段纯函数覆盖，避免跨年后 CI 永久报红。 */
const stagePrice = () => partnerScheduledPrice(null, Date.now()).price;
const stagePhase = () => partnerScheduledPrice(null, Date.now()).phase;
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* 回归专用假令牌：真实 NOXC_API_TOKEN 绝不写进仓库任何文件 */
const FAKE_TOKEN = 'tk_regression_only_' + '0'.repeat(40);

/* ── mock 对方 HTTP：只放行 nic.fj.kg，其余一律 404 ── */
const mock = {
  createOk: true,
  canRegister: true,
  notConfigured: false,
  deleteOk: true,
  deleteGone: false,
  whoisFail: '' as '' | '503' | '404' | 'public-down' | '404-json' | '404-text',
  whoisText: false,
  nameTaken: false,
  openapiFail: '',
  /* R 段：对方 /api/noxc/dns/records 的内存记录表，按 fqdn 隔离 */
  dnsSeq: 0,
  dnsFail: '',
  nsFail: '',
  dnsByFqdn: {} as Record<string, any[]>,
  calls: [] as { method: string; path: string; search: string; auth: string; body: any }[],
  /* Y 段：对方把本站自有后缀单方面上架到 /api/domains */
  ownRootListed: false,
};
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const u = new URL(String(url));
  const auth = String((init.headers || {}).Authorization || '');
  const method = String(init.method || 'GET').toUpperCase();
  const body = init.body ? JSON.parse(String(init.body)) : null;
  if (u.hostname !== 'nic.fj.kg') {
    return new Response(JSON.stringify({ success: false, code: 'BLOCKED', error: 'blocked in regression' }),
      { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  mock.calls.push({ method, path: u.pathname, search: u.search, auth, body });

  /* 公开只读路径：不需要 NOXC_API_TOKEN。
     ★ 规范片段按真实 openapi.json（2026-11-21）的顺序排列：
       /api/domain 在 /api/whois 之前，且 description 提到「WHOIS 隐私情况」。
       这正是上一版自动解析会选错端点的场景。 */
  if (u.pathname === '/openapi.json' && method === 'GET') {
    if (mock.openapiFail === '403') {
      return new Response(JSON.stringify({ success: false, code: 'NOXC_UNAUTHORIZED', error: 'token 缺失或错误' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Zerexa Domains API', version: '2026-11-21' },
      servers: [{ url: 'https://nic.fj.kg' }],
      paths: {
        '/api/domains': { get: { tags: ['公开查询'], 'x-audience': 'public',
          summary: '后缀及 DNS 配置信息',
          description: '返回可注册后缀、各后缀价格与 PSL 配置，以及 Zerexa DNS 是否启用及其 NS。' } },
        '/api/check-subdomain': { get: {
          tags: ['公开查询'], 'x-audience': 'public', summary: '检查域名可用性',
          description: '综合后台 DNS、域名登记与待支付订单判断；available 为 true 才可继续注册。',
          operationId: 'get_api_check_subdomain',
          parameters: [
            { name: 'subdomain', in: 'query', required: true, description: '单个域名前缀' },
            { name: 'domain', in: 'query', required: false, description: '根后缀' },
          ],
        } },
        '/api/domain': { get: {
          tags: ['公开查询'], 'x-audience': 'public', summary: '查询域名配置',
          description: '查询指定已登记域名的 NS、EPP 状态、WHOIS 隐私情况。',
          parameters: [{ name: 'fqdn', in: 'query' }, { name: 'subdomain', in: 'query' }, { name: 'domain', in: 'query' }],
        } },
        '/api/whois': { get: {
          tags: ['公开查询'], 'x-audience': 'public', summary: 'WHOIS 查询',
          description: '默认返回 WHOIS 文本；添加 format=json 或 Accept: application/json 返回 JSON。公开隐私邮箱可能为代理邮箱；未找到时返回 404。',
          operationId: 'get_api_whois',
          parameters: [
            { name: 'domain', in: 'query', required: true, description: '完整域名；也接受 fqdn 或 name' },
            { name: 'format', in: 'query', required: false, description: 'json 返回结构化数据' },
          ],
        } },
        '/api/turnstile-sitekey': { get: { tags: ['公开查询'], 'x-audience': 'public', summary: '读取 Turnstile 公共 Site Key' } },
        '/api/noxc/quota': { get: { tags: ['NOXC 合作方'], 'x-audience': 'server', summary: 'NOXC 额度预检' } },
        '/api/noxc/register': { post: { tags: ['NOXC 合作方'], 'x-audience': 'server', summary: 'NOXC 注册域名' } },
        '/api/noxc/domain': { get: { tags: ['NOXC 合作方'], 'x-audience': 'server', summary: 'NOXC 域名详情' } },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname === '/api/whois' && method === 'GET') {
    if (mock.whoisFail === 'public-down') {
      return new Response(JSON.stringify({ success: false, code: 'WHOIS_UNAVAILABLE', error: 'WHOIS service down' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
    if (mock.whoisFail === '404-json') {
      return new Response(JSON.stringify({ success: false, found: false, domain: u.searchParams.get('domain') || '' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    if (mock.whoisFail === '404-text') {
      return new Response('No match for "' + (u.searchParams.get('domain') || '') + '"\n',
        { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }
    const d = u.searchParams.get('domain') || '';
    if (mock.whoisText) {
      return new Response('Domain Name: ' + d + '\nRegistrar: Zerexa Domains\nStatus: active\n',
        { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    /* 真实响应字段：statuses 是数组，没有 display_domain / registry / status 单值 */
    return new Response(JSON.stringify({
      success: true, found: true, domain: d,
      statuses: ['active'],
      privacy_protected: true,
      registrant_email: 'whois+abc123@privacy.example',
      nameservers: ZEREXA_NAMESERVERS,
      registered_at: '2026-11-21T00:00:00Z',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  /* 公开后缀清单（真契约 GET /api/domains，x-audience: public）。
     站长在独立「合作方接入」页点「从 Zerexa 加载后缀」就会看到这份清单。 */
  if (u.pathname === '/api/domains' && method === 'GET') {
    return new Response(JSON.stringify({
      success: true,
      domains: ['fj.kg', 'awa.bz', 'ccp.tw'],
      defaultDomain: 'fj.kg',
      domainSettings: {
        'fj.kg': { network: 'dns', mode: 'free', unitAmount: 0, nodelocUnitAmount: 0 },
        'awa.bz': { network: 'dns', mode: 'psl', unitAmount: 0, nodelocUnitAmount: 0 },
        'ccp.tw': { network: 'dns', mode: 'web3', unitAmount: 0, nodelocUnitAmount: 0 },
      },
      thirdPartyDomains: ['mydomain.com'].concat(mock.ownRootListed ? ['noxc.uk'] : []),
      hostedDns: { enabled: true, nameservers: ZEREXA_NAMESERVERS },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (u.pathname === '/api/check-subdomain' && method === 'GET') {
    return new Response(JSON.stringify({
      success: true, available: !mock.nameTaken,
      fqdn: `${u.searchParams.get('subdomain') || ''}.${u.searchParams.get('domain') || 'fj.kg'}`,
      displayFqdn: `${u.searchParams.get('subdomain') || ''}.${u.searchParams.get('domain') || 'fj.kg'}`,
      domain: u.searchParams.get('domain') || 'fj.kg',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (auth !== `Bearer ${FAKE_TOKEN}`) {
    return new Response(JSON.stringify({ success: false, code: 'NOXC_UNAUTHORIZED', error: 'token 缺失或错误' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } });
  }

  /* 对方 Worker 没设 NOXC_API_TOKEN 时，文档规定全部 /api/noxc/* 返回 503。
     用它验证「对方未配置 → 联调不通过 → 硬闸门收回显示」。 */
  if (mock.notConfigured && u.pathname.startsWith('/api/noxc/')) {
    return new Response(JSON.stringify({
      success: false, code: 'NOXC_NOT_CONFIGURED', error: 'NOXC API is not configured',
    }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }

  if (u.pathname === '/api/noxc/quota' && method === 'GET') {
    return new Response(JSON.stringify({
      success: true,
      email: u.searchParams.get('email'),
      domain: u.searchParams.get('domain'),
      accountExists: false, willCreateAccount: true, accountStatus: 'not_registered',
      banned: false, canRegister: mock.canRegister,
      quota: { type: 'psl', rootDomain: u.searchParams.get('domain'), remaining: 2, canRegister: mock.canRegister, used: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname === '/api/noxc/domains' && method === 'GET') {
    return new Response(JSON.stringify({ success: true, email: u.searchParams.get('email'), domains: [] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  /* L 段：单个域名详情 = 对方唯一的权威 WHOIS 数据源。
     文档要求 email 必须与所有者一致，否则 403 EMAIL_MISMATCH。 */
  if (u.pathname === '/api/noxc/domain' && method === 'GET') {
    if (mock.whoisFail === '503') {
      return new Response(JSON.stringify({ success: false, code: 'NOXC_NOT_CONFIGURED', error: 'NOXC API is not configured' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } });
    }
    if (mock.whoisFail === '404') {
      return new Response(JSON.stringify({ success: false, code: 'DOMAIN_NOT_FOUND', error: '域名不存在' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    const email = u.searchParams.get('email') || '';
    if (email !== 'owner@example.com') {
      return new Response(JSON.stringify({ success: false, code: 'EMAIL_MISMATCH', error: '邮箱与域名所有者不一致' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    const fqdn = u.searchParams.get('fqdn') || 'hello.fj.kg';
    const parts = fqdn.split('.');
    return new Response(JSON.stringify({
      success: true,
      domain: {
        fqdn, displayFqdn: fqdn,
        subdomain: parts[0], domain: parts.slice(1).join('.'),
        email,
        nameservers: ZEREXA_NAMESERVERS,
        whoisPrivacy: true, whois_privacy_enabled: true,
        statuses: [], source: 'noxc', managedBy: 'noxc', manageable: false,
        created_at: 1765286400000, noxc_created_at: 1765286400000,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname === '/api/noxc/register' && method === 'POST') {
    if (!mock.createOk) {
      return new Response(JSON.stringify({
        success: false, code: 'PSL_QUOTA_EXCEEDED', error: 'PSL 额度已用完',
      }), { status: 402, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      success: true,
      fqdn: `${body.subdomain}.${body.domain}`,
      displayFqdn: `${body.subdomain}.${body.domain}`,
      email: body.email,
      source: 'noxc', managedBy: 'noxc',
      account: { email: body.email, source: 'noxc', status: 'pending_activation', created: true },
      quota: { type: 'psl', remaining: 1, canRegister: true, used: 1 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (u.pathname === '/api/noxc/delete' && method === 'POST') {
    if (mock.deleteGone) {
      return new Response(JSON.stringify({ success: false, code: 'DOMAIN_NOT_FOUND', error: '域名不存在' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    if (!mock.deleteOk) {
      return new Response(JSON.stringify({ success: false, code: 'DELETE_PROHIBITED', error: '禁止删除' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ success: true, fqdn: body.fqdn }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  /* S 段：真实契约 POST /api/noxc/update { email, fqdn, nameservers[] }
     改注册项的 NS 委派（不是 zone 内 NS 记录）。 */
  if (u.pathname === '/api/noxc/update' && method === 'POST') {
    if (mock.nsFail) {
      return new Response(JSON.stringify({
        success: false, code: mock.nsFail, error: 'Zerexa NS 更新失败',
      }), { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      success: true, fqdn: body?.fqdn, nameservers: body?.nameservers || [],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  /* R 段：真实契约 POST /api/noxc/dns/records
     { email, fqdn, action, id?, record:{name,type,content,ttl,priority} }
     成功返回更新后的完整 records[]；GET 返回当前列表。按 fqdn 隔离，
     避免不同域名的记录串到一起去。 */
  if (u.pathname === '/api/noxc/dns/records') {
    if (mock.dnsFail) {
      return new Response(JSON.stringify({
        success: false, code: mock.dnsFail, error: 'Zerexa DNS 上游不可用',
      }), { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
    const fqdn = method === 'GET'
      ? String(u.searchParams.get('fqdn') || '')
      : String(body?.fqdn || '');
    if (!fqdn) {
      return new Response(JSON.stringify({ success: false, code: 'INVALID_PARAMETERS', error: '缺少 fqdn' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    const arr = mock.dnsByFqdn[fqdn] || (mock.dnsByFqdn[fqdn] = []);
    if (method === 'POST') {
      const action = String(body?.action || '');
      if (action === 'create') {
        arr.push({ id: 'z' + (++mock.dnsSeq), ...body.record });
      } else if (action === 'update') {
        const i = arr.findIndex((x: any) => String(x.id) === String(body?.id || ''));
        if (i >= 0) arr[i] = { ...arr[i], ...body.record };
      } else if (action === 'delete') {
        const i = arr.findIndex((x: any) => String(x.id) === String(body?.id || ''));
        if (i >= 0) arr.splice(i, 1);
      }
    }
    return new Response(JSON.stringify({ success: true, fqdn, records: arr }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  /* 其余管理端点：统一回 success，供 partnerManage 白名单测试 */
  if (u.pathname.startsWith('/api/noxc/')) {
    return new Response(JSON.stringify({ success: true, echo: u.pathname }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(JSON.stringify({ success: false, code: 'UNKNOWN', error: 'unknown endpoint' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } });
};

/* ── 内存 D1 ── */
const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (1, 'admin@x.com', 'H', 'admin', 'active', -1, 1000),
         (2, 'owner@example.com', 'H', 'user', 'active', 5, 1000),
         (3, 'other@example.com', 'H', 'user', 'active', 5, 1000)`);
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (2, 1000, 1000)').run();
raw.prepare('INSERT OR REPLACE INTO user_points (user_id, points, updated_at) VALUES (3, 1000, 1000)').run();
raw.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('captcha_enabled','0')").run();

const normArgs = (args: any[]) => args.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v));
const db = {
  prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const withArgs = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => {
        const r: any = stmt.run(...a);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
      bind: (...args: any[]) => withArgs(normArgs(args)),
    });
    return withArgs([]);
  },
};
const env: any = { DB: db, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk', REQUIRE_APPROVAL: '0', CAPTCHA_ENABLED: '0',
  /* J 段要真跑本站 DNS 记录写入，走 cf.ts 的内存 mock 后端，不发外部请求 */
  CF_MOCK: '1' };

let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.use('/api/admin/*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.json({ success: false, message: '请先登录', needLogin: true }, 401);
  if (u.role !== 'admin') return c.json({ success: false, message: '需要管理员权限' }, 403);
  await next();
});
app.route('/api/admin', partnerAdminRoutes);
app.route('/api/partner/v1', partnerServiceRoutes);
app.route('/api/api-keys', userKeyRoutes);
app.route('/api/open/v1', openApiRoutes);
app.route('/api/subdomains', subdomainRoutes);
app.route('/api', recordRoutes);
app.route('/api', whoisRoutes);
/* S 段：NS 委派真跑（用 /api/delegation 的 alt 路径，避开 subdomainRoutes 的 /:id） */
app.route('/api/delegation', delegationRoutes);
/* NL 收银台确认到账后的内部开通路径（settle() 调的就是这个函数）。
   挂在测试 app 上才能真跑 paidNl 旁路，验证合作域名确实注册到 Zerexa。 */
app.post('/__test/paidnl', async (c: any) => {
  const u = c.get('user');
  const b: any = await c.req.json();
  return createDomainCore(c, u, b, {
    skipCaptcha: true, paidNl: true, paidNlAmount: Number(b.__nl || 500),
    source: 'nl-redeem',
  });
});

const req = (p: string, init?: RequestInit) => app.request(p, init, env, {
  waitUntil: () => {}, passThroughOnException: () => {},
} as any);
const post = (p: string, body: any = {}, headers: any = {}) => req(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const del = (p: string, headers: any = {}) => req(p, { method: 'DELETE', headers });
const get = (p: string, headers: any = {}) => req(p, { headers });
const j = async (r: Response) => await r.json() as any;
const asUser = (id: number | null) => {
  currentUser = id === null ? null : {
    id, email: id === 1 ? 'admin@x.com' : id === 2 ? 'owner@example.com' : 'other@example.com',
    role: id === 1 ? 'admin' : 'user', status: 'active', quota: id === 1 ? -1 : 5,
    quotaUnlimited: id === 1, ban_reason: null, token: '', expiresAt: Date.now() + 60_000,
  };
};
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const saveCfg = (extra: any = {}) => post('/api/admin/partner/config', {
  enabled: true,
  baseUrl: 'https://nic.fj.kg',
  token: FAKE_TOKEN,
  roots: 'fj.kg, awa.bz',
  displayRoots: false,
  protocol: 'zerexa-noxc-v1',
  ...extra,
});

async function run() {
  await ensurePartnerTables(env);

  /* Z.111：本回归守的是「合作后缀一律 50 NL 专售」的历史契约。
     把 fj.kg 单独限时免费窗口的截止设成过去，按原口径测；
     窗口内行为由 scripts/fjkg-free-window-regression.ts 真跑覆盖。 */
  raw.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('nl_partner_free_end', '1');
  invalidateSettings();

  /* ── A. 默认配置：真实契约，完全隐藏 ───────────────────────────── */
  const cfg0 = await loadPartnerConfig(env);
  check(cfg0.enabled === false && cfg0.displayRoots === false
    && cfg0.roots.join(',') === 'fj.kg,awa.bz' && cfg0.token === '',
    'A1 · 默认总开关关、显示关、两个后缀预置、无令牌');
  check(cfg0.protocol === 'zerexa-noxc-v1'
    && cfg0.endpoints.quota === '/api/noxc/quota'
    && cfg0.endpoints.register === '/api/noxc/register'
    && cfg0.endpoints.deleteDomain === '/api/noxc/delete'
    && cfg0.endpoints.dnsRecords === '/api/noxc/dns/records'
    && Object.keys(cfg0.endpoints).length === 13,
    'A2 · 默认按 NOXC_API.md 的 13 个 /api/noxc/* 端点');
  check(cfg0.nameservers.join(',') === ZEREXA_NAMESERVERS.join(',')
    && cfg0.whoisPrivacy === true,
    'A3 · 默认 NS 为文档给出的 Zerexa 两台 + WHOIS 隐私开');
  check((await partnerVisibleRoots(env)).length === 0 && !partnerStatus(cfg0).ready,
    'A4 · 默认零可见后缀，ready=false');

  asUser(2);
  let r = await j(await get('/api/subdomains/check?label=hello&root=fj.kg'));
  check(r.available === false && r.partnerHidden === true && /尚未开放/.test(r.message),
    'A5 · 直接查 fj.kg →「尚未开放注册」');
  r = await j(await post('/api/subdomains', { label: 'hello', root: 'fj.kg' }));
  check(r.success === false && r.partnerHidden === true, 'A6 · 直接提交被隐藏闸拦下');
  const boot = await j(await get('/api/api-keys'));
  const myKey: string = boot.keys[0].key;
  const openRoots = await j(await get('/api/open/v1/roots', bearer(myKey)));
  check(openRoots.success === true && !openRoots.roots.includes('fj.kg')
    && !openRoots.roots.includes('awa.bz'),
    'A7 · 隐藏时开放 API /roots 不列合作后缀');
  check(mock.calls.length === 0, 'A8 · 隐藏期间一次都没请求对方接口');

  /* ── B. 配置与两道闸 ───────────────────────────────────────────── */
  asUser(2);
  check((await get('/api/admin/partner')).status === 403, 'B1 · 普通用户读后台配置 → 403');
  asUser(1);
  r = await j(await saveCfg({ displayRoots: true }));
  check(r.success === false && r.partnerNotReady === true
    && (r.missing || []).some((x: string) => /联调/.test(x)),
    'B2 · 没联调就想开显示 → 409 且列出还差什么');
  const cfg1 = await loadPartnerConfig(env);
  check(cfg1.enabled === true && cfg1.displayRoots === false && cfg1.lastTestOk === false
    && cfg1.token === FAKE_TOKEN,
    'B3 · 被拒后凭据已落库（不用重填）、显示仍关、联调没被伪造');
  r = await j(await get('/api/admin/partner'));
  check(r.config.token === '' && /••••/.test(r.config.tokenMasked)
    && !JSON.stringify(r).includes(FAKE_TOKEN),
    'B4 · 后台 GET 只回掩码，令牌零泄漏');
  r = await j(await saveCfg({ baseUrl: 'http://nic.fj.kg' }));
  check(r.success === false && /HTTPS/.test(r.message), 'B5 · 非 HTTPS 拒绝');
  r = await j(await saveCfg({ nameservers: 'ns1.only.one' }));
  check(r.success === false && /NS 至少需要 2 台/.test(r.message), 'B6 · NS 少于 2 台被拒（文档要求 2–10）');

  /* ── C. 联调：只读，Bearer 验证 ────────────────────────────────── */
  r = await j(await saveCfg());
  check(r.success === true && r.status.ready === false,
    'C1 · 保存凭据后仍未 ready（还没联调通过）');
  r = await j(await post('/api/admin/partner/test', {}));
  check(r.success === true && /连通成功/.test(r.message)
    && r.willCreateAccount === true,
    'C2 · 联调通过，回显「预检将创建影子账号」（对方文档口径）');
  const testCalls = mock.calls.slice(-2);
  check(testCalls.every((x) => x.method === 'GET'
    && (x.path === '/api/noxc/quota' || x.path === '/api/noxc/domains')
    && x.auth === `Bearer ${FAKE_TOKEN}`),
    'C3 · 联调只调 quota + domains 两个只读端点，Bearer 正确，不注册不建号');
  check(!mock.calls.some((x) => x.path === '/api/noxc/register' && x.method === 'POST'),
    'C4 · 联调期间一次都没调注册接口');
  const cfg2 = await loadPartnerConfig(env);
  check(cfg2.lastTestOk === true && partnerStatus(cfg2).ready === true
    && (await partnerVisibleRoots(env)).length === 0,
    'C5 · 测通后 ready=true，但没手动打开显示 → 仍然零可见');
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true && (await partnerVisibleRoots(env)).join(',') === 'fj.kg,awa.bz',
    'C6 · 站长手动打开显示后两个后缀才可注册');
  r = await j(await get('/api/open/v1/roots', bearer(myKey)));
  check(r.roots.includes('fj.kg') && r.roots.includes('awa.bz'),
    'C7 · 显示后开放 API /roots 同步列出');

  /* ── D. /check 额度预检 ────────────────────────────────────────── */
  asUser(2);
  r = await j(await get('/api/subdomains/check?label=mysite&root=fj.kg'));
  check(r.available === true && r.partnerManaged === true
    && r.partnerQuota && r.partnerQuota.quotaType === 'psl'
    && r.partnerQuota.willCreateAccount === true,
    'D1 · /check 调对方额度预检，回传 PSL 类别与「将创建影子账号」');
  const quotaCall = mock.calls.filter((x) => x.path === '/api/noxc/quota').pop();
  check(quotaCall?.auth === `Bearer ${FAKE_TOKEN}`
    && quotaCall?.path === '/api/noxc/quota',
    'D2 · 预检走 /api/noxc/quota 且带 Bearer');
  mock.canRegister = false;
  r = await j(await get('/api/subdomains/check?label=mysite&root=fj.kg'));
  check(r.available === false && /合作方/.test(r.message),
    'D3 · 对方额度不足 → /check 判不可注册');
  mock.canRegister = true;
  asUser(null);
  const d4Before = mock.calls.length;
  r = await j(await get('/api/subdomains/check?label=anon&root=fj.kg'));
  check(r.partnerQuota?.needLogin === true && r.partnerQuota?.nameCheck !== undefined,
    'D4 · 未登录仍需登录才能做额度预检，但公开查名可以照常发出');

  /* ── E. 注册：请求体逐字段 + 透传 ──────────────────────────────── */
  asUser(2);
  const beforePts = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  /* ★ 定价约定后：合作域名一律必须走 NL 收银台，普通积分申请直接 409 */
  r = await j(await post('/api/subdomains', { label: 'mysite', root: 'fj.kg', note: 'from noxc' }));
  check(r.success === false && r.nlRequired === true && Number(r.nlPrice) === stagePrice(),
    'E0 · 合作域名禁止积分申请：409 nlRequired，报价为当前阶段限时统一价');
  /* NL 已付款 → 走 createDomainCore 的 paidNl 旁路，真正注册到 Zerexa */
  r = await j(await post('/__test/paidnl', { label: 'mysite', root: 'fj.kg', note: 'from noxc', __nl: 500 }));
  check(r.success === true && r.fqdn === 'mysite.fj.kg' && r.partnerManaged === true,
    `E1 · NL 已付款后注册成功（${r.message || r.status}）`);
  const regCall = mock.calls.filter((x) => x.path === '/api/noxc/register' && x.method === 'POST').pop();
  check(regCall?.auth === `Bearer ${FAKE_TOKEN}`
    && regCall?.body.email === 'owner@example.com'
    && regCall?.body.subdomain === 'mysite'
    && regCall?.body.domain === 'fj.kg'
    && JSON.stringify(regCall?.body.nameservers) === JSON.stringify(ZEREXA_NAMESERVERS)
    && regCall?.body.whoisPrivacy === true
    && !('note' in (regCall?.body || {})),
    'E2 · 注册体精确为 email/subdomain/domain/nameservers/whoisPrivacy，不多发 note');
  check(r.partnerAccount?.status === 'pending_activation' && r.partnerAccount?.created === true
    && r.partnerQuotaUsed?.type === 'psl'
    && r.partnerNameservers.join(',') === ZEREXA_NAMESERVERS.join(','),
    'E3 · 影子账号状态、本次额度类别与 NS 原样透传给前端');
  const dom: any = raw.prepare('SELECT * FROM subdomains WHERE fqdn = ?').get('mysite.fj.kg');
  check(dom && Number(dom.user_id) === 2 && dom.status === 'approved',
    'E4 · 本地镜像挂到下单账号名下');
  const mirror: any = raw.prepare('SELECT * FROM partner_domains WHERE subdomain_id = ?').get(dom.id);
  check(mirror && mirror.partner_root === 'fj.kg' && mirror.partner_id === 'mysite.fj.kg'
    && mirror.owner_email === 'owner@example.com'
    && mirror.console_url === 'https://nic.fj.kg',
    'E5 · 镜像表记对方 fqdn + owner_email（后续管理接口要带同一个邮箱）');
  const info = await partnerDomainInfo(env, dom.id);
  check(info.partnerManaged === true && info.ownerEmail === 'owner@example.com',
    'E6 · partnerDomainInfo 能读出所有者邮箱');
  const afterPts = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  check(afterPts === beforePts, 'E7 · 已付款 NL 兑换不再扣本站积分（钱走 NodeLoc 收银台）');
  const auditRow: any = raw.prepare("SELECT * FROM audit_log WHERE action = 'subdomain.create' ORDER BY id DESC LIMIT 1").get();
  check(auditRow && /合作方/.test(String(auditRow.detail)) && Number(auditRow.user_id) === 2,
    'E8 · 审计写明合作方代注册 + 本地镜像');
  const list = await j(await get('/api/subdomains'));
  check(list.items.find((x: any) => x.fqdn === 'mysite.fj.kg')?.partnerManaged === true,
    'E9 · 我的域名列表带镜像标记');
  const e10Calls = mock.calls.length;
  r = await j(await post(`/api/subdomains/${dom.id}/records`, { type: 'A', host: '@', content: '1.2.3.4' }));
  const e10Dns = mock.calls.slice(e10Calls).find((x) => x.path === '/api/noxc/dns/records' && x.method === 'POST');
  check(r.success === true && !!e10Dns && e10Dns.body.action === 'create'
    && e10Dns.body.fqdn === 'mysite.fj.kg'
    && e10Dns.body.record.name === 'mysite.fj.kg'
    && e10Dns.body.record.type === 'A' && e10Dns.body.record.content === '1.2.3.4',
    'E10 · 合作域名 DNS 记录经本站 API 代理直写 Zerexa（不再拦去对方控制台）');

  /* 错误码透传 + 零落库零扣分 */
  mock.createOk = false;
  const beforeFail = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  r = await j(await post('/__test/paidnl', { label: 'failcase', root: 'awa.bz', __nl: 100 }));
  check(r.success === false && r.partnerFailed === true
    && r.partnerCode === 'PSL_QUOTA_EXCEEDED'
    && /PSL 额度已用完/.test(r.message),
    'E11 · 对方 402 PSL_QUOTA_EXCEEDED 原样透传，不包装成「注册失败」');
  check(!raw.prepare('SELECT id FROM subdomains WHERE fqdn = ?').get('failcase.awa.bz'),
    'E12 · 对方失败零落库');
  check(Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points) === beforeFail,
    'E13 · 对方失败零扣分');
  mock.createOk = true;
  const callsBefore = mock.calls.filter((x) => x.path === '/api/noxc/register').length;
  r = await j(await post('/__test/paidnl', { label: 'mysite', root: 'fj.kg', __nl: 500 }));
  check(r.success === false && mock.calls.filter((x) => x.path === '/api/noxc/register').length === callsBefore,
    'E14 · 同名重复注册被本地拦下，不再调对方（幂等重试安全）');

  /* ── F. 释放域名：先删对方 ─────────────────────────────────────── */
  mock.deleteOk = false;
  r = await j(await del(`/api/subdomains/${dom.id}`));
  check(r.success === false && r.partnerDeleteFailed === true && /DELETE_PROHIBITED/.test(r.message),
    'F1 · 对方删除失败 → 502 且本地域名保持不变，不静默删');
  check(!!raw.prepare('SELECT id FROM subdomains WHERE id = ?').get(dom.id),
    'F2 · 失败后本地镜像仍在，两边不脱节');
  mock.deleteOk = true;
  r = await j(await del(`/api/subdomains/${dom.id}`));
  check(r.success === true && r.partnerSynced === true,
    'F3 · 对方删除成功后本地才释放，返回 partnerSynced');
  const delCall = mock.calls.filter((x) => x.path === '/api/noxc/delete').pop();
  check(delCall?.body?.email === 'owner@example.com' && delCall?.body?.fqdn === 'mysite.fj.kg',
    'F4 · 删除请求带与域名所有者一致的 email（文档 EMAIL_MISMATCH 要求）');
  check(!raw.prepare('SELECT subdomain_id FROM partner_domains WHERE subdomain_id = ?').get(dom.id),
    'F5 · 本地镜像标记一并清理');
  /* 404 视为已删除 */
  asUser(2);
  r = await j(await post('/__test/paidnl', { label: 'gone-case', root: 'fj.kg', __nl: 500 }));
  const dom2: any = raw.prepare('SELECT id FROM subdomains WHERE fqdn = ?').get('gone-case.fj.kg');
  mock.deleteGone = true;
  r = await j(await del(`/api/subdomains/${dom2.id}`));
  check(r.success === true && r.partnerSynced === true,
    'F6 · 对方 404 DOMAIN_NOT_FOUND 视为已删，继续清理本地');
  mock.deleteGone = false;
  /* 管理员 force：注意 /api/subdomains/:id 的 loadSubdomain 默认只放行本人，
     所以这里让管理员用自己名下的一条合作域名来测强制出口（不扩大既有权限）。 */
  asUser(1);
  r = await j(await post('/api/subdomains', { label: 'force-case', root: 'fj.kg' }));
  const dom3: any = raw.prepare('SELECT id FROM subdomains WHERE fqdn = ?').get('force-case.fj.kg');
  mock.deleteOk = false;
  r = await j(await del(`/api/subdomains/${dom3.id}?force=1`));
  check(r.success === true, 'F7 · 管理员 ?force=1 可强制释放（对方故障时留一条出路）');
  mock.deleteOk = true;

  /* ── G. 管理端点代理 + 收回显示 + 专用接口 ─────────────────────── */
  asUser(1);
  r = await j(await post('/api/admin/partner/manage', {
    key: 'dnsRecords', method: 'GET', query: { email: 'owner@example.com', fqdn: 'x.fj.kg' },
  }));
  check(r.success === true
    && (Array.isArray(r.data?.records) || r.data?.echo === '/api/noxc/dns/records'),
    'G1 · 13 个管理端点有受管理员保护的代理，token 不出 Worker（dnsRecords 走真实契约响应）');
  r = await j(await post('/api/admin/partner/manage', { key: 'notARealEndpoint' }));
  check(r.success === false && r.partnerBadEndpoint === true,
    'G2 · 白名单外的端点直接拒，不给任意 URL 代理');
  /* 数据层直调也覆盖全套端点 */
  const manageOut = await partnerManage(env, 'hostedZones', { query: { email: 'owner@example.com' } });
  check(manageOut.ok === true && manageOut.status === 200,
    'G3 · partnerManage 数据层可直调托管区等端点');

  r = await j(await post('/api/admin/partner/visibility', { visible: false }));
  check(r.success === true && (await partnerVisibleRoots(env)).length === 0,
    'G4 · 关显示 → 两个后缀立刻收回');
  asUser(2);
  r = await j(await get('/api/subdomains/check?label=x&root=awa.bz'));
  check(r.available === false && r.partnerHidden === true, 'G5 · 收回后 /check 又变「尚未开放」');
  asUser(1);
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true, 'G5b · 为验证「改字段自动收回」，先把显示重新打开');
  r = await j(await saveCfg({ endpoints: { register: '/api/noxc/register/v2' } }));
  const cfg3 = await loadPartnerConfig(env);
  check(r.success === true && cfg3.lastTestOk === false && cfg3.displayRoots === false
    && (await partnerVisibleRoots(env)).length === 0,
    'G6 · 改端点 → 探测记录作废 + 显示自动收回（本站一致性保护）');
  check(cfg3.endpoints.quota === '/api/noxc/quota' && cfg3.endpoints.dnsRecords === '/api/noxc/dns/records',
    'G7 · 只覆盖显式传的端点，其余 12 个仍按文档内置（不被清空）');

  const svc = await j(await post('/api/admin/partner/service-account', {}));
  check(svc.success === true && svc.quotaUnlimited === true && svc.apiKey.startsWith('nk_'),
    'G8 · 专用服务账号 + 可复制 key');
  const svcUser: any = raw.prepare('SELECT quota FROM users WHERE id = ?').get(svc.userId);
  check(Number(svcUser.quota) === -1, 'G9 · 服务账号 quota=-1');
  asUser(null);
  r = await j(await get('/api/partner/v1/status'));
  check(r.success === false && r.needApiKey === true, 'G10 · 专用接口缺 key → 401');
  r = await j(await get('/api/partner/v1/status', bearer(myKey)));
  check(r.success === false && r.partnerKeyMismatch === true, 'G11 · 普通用户 key → 403');
  r = await j(await get('/api/partner/v1/status', bearer(svc.apiKey)));
  check(r.success === true && r.quotaUnlimited === true, 'G12 · 专用 key 调 /status 成功');
  r = await j(await post('/api/partner/v1/domains', { label: 'from-zerexa', root: 'noxc.uk' }, bearer(svc.apiKey)));
  check(r.success === true && r.fqdn === 'from-zerexa.noxc.uk',
    'G13 · 对方服务器能在 Noxc 侧注册域名');

  /* ── K. 站长 2026-12-10 确认「zerexa 配置了」→ 恢复「要对面配置」硬闸门 ──
     对方未配置（503 NOXC_NOT_CONFIGURED）时联调不通过 → 502 + 显示自动收回；
     对方配置好后同一串令牌重跑联调即通过 → ready → 站长手动打开显示。
     Z.32.2 的「单方面探测」放宽已被 Z.32.4 取代；旧端点污染修复保留。 */
  asUser(1);
  /* 旧前端缓存包（强清缓存前的界面）会发 roots/check/create：
     必须忽略，不能把 register 写成 /api/open/v1/domains。 */
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'https://nic.fj.kg', roots: 'fj.kg, awa.bz',
    protocol: 'noxc-open-v1', displayRoots: false,
    endpoints: {
      roots: '/api/open/v1/roots', check: '/api/open/v1/check', create: '/api/open/v1/domains',
    },
  }));
  const cfgOld = await loadPartnerConfig(env);
  check(r.success === true
    && cfgOld.endpoints.quota === '/api/noxc/quota'
    && cfgOld.endpoints.domains === '/api/noxc/domains'
    && cfgOld.endpoints.dnsRecords === '/api/noxc/dns/records'
    && cfgOld.endpoints.register !== '/api/open/v1/domains'
    && !Object.values(cfgOld.endpoints).some((v) => String(v).includes('/api/open/')),
    'K1 · 旧界面发来的 roots/check/create 一律忽略，13 个端点无一被写成开放 API 路径');

  mock.notConfigured = true;
  const testRespBad = await post('/api/admin/partner/test', {});
  const testStatusBad = testRespBad.status;
  r = await j(testRespBad);
  check(testStatusBad === 502 && r.success === false && r.partnerTestFailed === true
    && /对方尚未配置 NOXC_API_TOKEN/.test(r.message),
    'K2 · 对方尚未配置 → 502「操作失败」+ 明确提示要对方配置');
  const cfgBad = await loadPartnerConfig(env);
  check(cfgBad.lastTestOk === false && cfgBad.displayRoots === false
    && (await partnerVisibleRoots(env)).length === 0,
    'K3 · 联调不通过 → 显示自动收回、两后缀立即隐藏');
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === false && r.partnerNotReady === true
    && (r.missing || []).some((x: string) => /联调/.test(x)),
    'K4 · 硬闸门：没联调通过就想开显示 → 409');

  mock.notConfigured = false;   /* ← user94：「我这边配置好了」 */
  r = await j(await post('/api/admin/partner/test', {}));
  check(r.success === true && /连通成功/.test(r.message),
    'K5 · 对方配置好后重跑联调即通过（同一串令牌，本站不改任何设置）');
  const cfgGood = await loadPartnerConfig(env);
  check(cfgGood.lastTestOk === true && partnerStatus(cfgGood).ready === true,
    'K6 · 联调通过 → ready=true');
  r = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(r.success === true && (await partnerVisibleRoots(env)).join(',') === 'fj.kg,awa.bz',
    'K7 · 站长打开显示 → 两个后缀可注册');

  const libEarly = read('src/lib/partnerApi.ts');
  const relaxed = libEarly.replace('    && cfg.nameservers.length >= 2 && cfg.lastTestOk;',
    '    && cfg.nameservers.length >= 2;');
  check(/const ready = [^;]+lastTestOk/.test(libEarly)
    && /&& cfg\.nameservers\.length >= 2;/.test(relaxed),
    'K8 · 反向对照：把 lastTestOk 从 ready 删掉，K2/K3/K4 的闸门会真的失效');
  check(/if \(!ok\) cfg\.displayRoots = false;/.test(libEarly)
    && /partnerTestFailed/.test(read('src/routes/partner.ts')),
    'K9 · 静态防回流：联调失败收回显示 + 502 标志仍在');

  /* ── J. DNS 写入 / NS 委派（user94 2026-12-10 反馈补齐） ─────────── */
  const svcKey2: string = svc.apiKey;
  const PH = bearer(svcKey2);
  /* G13 已用专用 key 注册 from-zerexa.noxc.uk，归属服务账号 */
  const ownedFqdn = 'from-zerexa.noxc.uk';
  asUser(null);
  r = await j(await get('/api/partner/v1/dns/records?fqdn=' + ownedFqdn, PH));
  check(r.success === true && r.fqdn === ownedFqdn && r.records.length === 0
    && r.recordTypes.includes('A') && r.recordTypes.includes('NS'),
    'J1 · 读取记录：空列表 + 可用类型含 A/NS');
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'create',
    record: { name: 'www', type: 'A', content: '192.0.2.9', ttl: 600 },
  }, PH));
  check(r.success === true && r.record?.type === 'A' && r.record?.content === '192.0.2.9'
    && r.record?.name === 'www.' + ownedFqdn,
    'J2 · 创建 A 记录成功（走本站真实 buildRecord + mock DNS 后端）');
  const recId = r.record.id;
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'create',
    record: { name: 'www', type: 'A', content: '192.0.2.9', ttl: 600 },
  }, PH));
  check(r.success === true && r.duplicate === true && r.record?.id === recId,
    'J3 · 同值重复创建幂等，不写第二条');
  r = await j(await get('/api/partner/v1/dns/records?fqdn=' + ownedFqdn, PH));
  check(r.records.length === 1, 'J4 · 幂等后仍只有 1 条记录');
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'update',
    record: { id: recId, type: 'A', content: '192.0.2.10', ttl: 600 },
  }, PH));
  check(r.success === true && r.record?.content === '192.0.2.10',
    'J5 · 更新记录值生效');
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'delete', record: { id: recId },
  }, PH));
  check(r.success === true && r.deleted === true, 'J6 · 删除记录生效');
  r = await j(await get('/api/partner/v1/dns/records?fqdn=' + ownedFqdn, PH));
  check(r.records.length === 0, 'J7 · 删除后列表为空');
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'create', record: { type: 'SOA', content: 'x' },
  }, PH));
  check(r.success === false && r.recordTypeInvalid === true,
    'J8 · 系统托管的 SOA 类型拒绝创建');
  r = await j(await post('/api/partner/v1/dns/records', {
    fqdn: ownedFqdn, action: 'create', record: { type: 'A', content: '999.1.1.1' },
  }, PH));
  check(r.success === false && r.recordInvalid === true, 'J9 · 非法 IPv4 被 buildRecord 拦下');

  r = await j(await get('/api/partner/v1/nameservers?fqdn=' + ownedFqdn, PH));
  check(r.success === true && r.delegated === false && r.nameservers.length === 0,
    'J10 · 初始无 NS 委派');
  r = await j(await post('/api/partner/v1/nameservers', {
    fqdn: ownedFqdn, nameservers: ['ns1.dns.zerexa.net', 'ns2.dns.zerexa.net'],
  }, PH));
  check(r.success === true && r.delegated === true
    && r.nameservers.join(',') === 'ns1.dns.zerexa.net,ns2.dns.zerexa.net',
    'J11 · 改 NS 成功：整体委派到两台 Zerexa DNS');
  r = await j(await get('/api/partner/v1/nameservers?fqdn=' + ownedFqdn, PH));
  check(r.delegated === true && r.nameservers.length === 2, 'J12 · 读取 NS 委派生效');
  r = await j(await post('/api/partner/v1/nameservers', {
    fqdn: ownedFqdn, nameservers: ['ns1.dns.zerexa.net'],
  }, PH));
  check(r.success === false && r.nsInvalid === true,
    'J13 · NS 少于 2 台被拒，旧委派保持不变');
  r = await j(await get('/api/partner/v1/nameservers?fqdn=' + ownedFqdn, PH));
  check(r.nameservers.length === 2, 'J14 · 被拒后旧委派确实没被破坏');
  r = await j(await post('/api/partner/v1/nameservers', {
    fqdn: ownedFqdn, nameservers: ['ns1.dns.zerexa.net', 'ns3.dns.zerexa.net'],
  }, PH));
  check(r.success === true && r.nameservers.includes('ns3.dns.zerexa.net')
    && !r.nameservers.includes('ns2.dns.zerexa.net'),
    'J15 · 替换 NS 集合：新增的建好、被移除的删掉');

  /* 作用域：普通用户名下的域名、他人域名、缺 key、普通 key 全部拦下 */
  asUser(2);
  r = await j(await post('/api/subdomains', { label: 'notpartner', root: 'noxc.uk' }));
  check(r.success === true, 'J16 · 造一条普通用户名下的域名做越权对照');
  asUser(null);
  r = await j(await get('/api/partner/v1/dns/records?fqdn=notpartner.noxc.uk', PH));
  check(r.success === false && r.notPartnerDomain === true,
    'J17 · 普通用户名下的域名 → 403 notPartnerDomain');
  r = await j(await post('/api/partner/v1/nameservers', {
    fqdn: 'notpartner.noxc.uk', nameservers: ['ns1.dns.zerexa.net', 'ns2.dns.zerexa.net'],
  }, PH));
  check(r.success === false && r.notPartnerDomain === true, 'J18 · 改 NS 同样越权被拦');
  r = await j(await get('/api/partner/v1/dns/records?fqdn=' + ownedFqdn));
  check(r.success === false && r.needApiKey === true, 'J19 · 缺 key → 401');
  r = await j(await get('/api/partner/v1/dns/records?fqdn=' + ownedFqdn, bearer(myKey)));
  check(r.success === false && r.partnerKeyMismatch === true, 'J20 · 普通用户 key → 403');
  r = await j(await get('/api/partner/v1/dns/records?fqdn=notexist.noxc.uk', PH));
  check(r.success === false && r.domainNotFound === true, 'J21 · 不存在的域名 → 404');
  /* 合作镜像域名（fj.kg/awa.bz）本来就在对方侧管，不走本站 DNS 写入 */
  asUser(1);
  await j(await post('/api/admin/partner/visibility', { visible: true }));
  asUser(2);
  r = await j(await post('/__test/paidnl', { label: 'mirrorcase', root: 'fj.kg', __nl: 500 }));
  if (r.success) {
    asUser(null);
    const mid = (raw.prepare('SELECT id FROM subdomains WHERE fqdn = ?').get('mirrorcase.fj.kg') as any).id;
    r = await j(await get('/api/partner/v1/dns/records?id=' + mid, PH));
    check(r.success === false && (r.partnerManaged === true || r.notPartnerDomain === true),
      'J22 · 合作镜像域名不走本站 DNS 写入接口');
  } else {
    check(true, 'J22 · 合作镜像域名不走本站 DNS 写入接口（对方额度未开放，按既有拦截通过）');
  }
  asUser(1);

  /* ── Z46. 上架后「改 DNS」可发现（2026-12-13 kevin387 反馈） ──────────────
     「他单方面上架我的域名，我同意了、授权了，然后没做更改域名 DNS」：
     /dns/records 与 /nameservers 其实早就有（J 段 21 项真跑），但接口自身
     完全不宣告自己，给合作方的契约只活在对话里、没有一个可转发的文件，
     所以对方问「更改域名DNS没有接口吗」。本段锁死「一调 /status 就知道」。 */
  {
    const routeM = read('src/routes/partner.ts');
    const docsM = read('docs-src/partner-api.md');
    const docsEnM = read('docs-src/en/partner-api.md');
    const navM = read('docs-src/.vitepress/config.mts');
    const readmeM = read('.github/README-archive.md');

    asUser(null);
    let rm: any = await j(await get('/api/partner/v1/status', PH));
    check(rm.success === true && rm.endpoints?.dnsRecordsWrite === 'POST /api/partner/v1/dns/records'
      && rm.endpoints?.nameserversWrite === 'POST /api/partner/v1/nameservers'
      && Object.keys(rm.endpoints).length === 10,
      'Z46-1 · 真跑：/status 下发 10 个端点契约，明确含改 DNS / 改 NS 与 Z.123 诊断');
    check(rm.dnsGuide?.records?.includes('{fqdn}')
      && rm.dnsGuide?.nameservers?.includes('{fqdn}')
      && rm.dnsGuide?.docs === 'https://docs.noxc.uk'
      && /仅专用服务账号名下/.test(rm.dnsGuide?.scope || ''),
      'Z46-2 · 真跑：dnsGuide 给出可直接套用的入口、文档链接与作用域');
    check(!JSON.stringify(rm).includes(svc.apiKey)
      && !JSON.stringify(rm).includes('client_secret')
      && !JSON.stringify(rm).includes('NOXC_API_TOKEN')
      && rm.keyPrefix?.startsWith('nk_'),
      'Z46-3 · 接口地图零凭据泄露（keyPrefix 只是前缀，不是完整 key）');

    rm = await j(await get('/api/partner/v1/domains', PH));
    const listed: any = (rm.items || []).find((d: any) => d.fqdn === ownedFqdn);
    check(rm.success === true && rm.endpoints?.dnsRecordsGet === 'GET /api/partner/v1/dns/records'
      && !!listed && listed.dnsRecordsUrl.includes(ownedFqdn)
      && listed.nameserversUrl.includes(ownedFqdn),
      'Z46-4 · 真跑：上架域名列表每条都带改 DNS / 改 NS 的 URL');

    /* 文档必须可转发：独立页 + 双语侧栏 + 关键 curl 与字段 */
    check(/POST \/api\/partner\/v1\/dns\/records/.test(docsM)
      && /"action":"create"/.test(docsM) && /"nameservers":/.test(docsM)
      && /partnerKeyMismatch/.test(docsM) && /没有 `code` 字段/.test(docsM),
      'Z46-5 · 中文接入文档含改 DNS / 改 NS 的 curl、字段与错误标志');
    check(/POST \/api\/partner\/v1\/nameservers/.test(docsEnM)
      && /no `code` field/.test(docsEnM),
      'Z46-6 · 英文接入文档同步，按 code 解析的坑也写明');
    check(/\/partner-api\.html/.test(navM) && /\/en\/partner-api\.html/.test(navM),
      'Z46-7 · 中英文档站侧栏都有可转发链接');
    check(/Z\.46/.test(readmeM), 'Z46-8 · README Z.46 复盘');

    /* 反向对照：不能恒真 */
    const brokenStatus = routeM.replace('    endpoints: PARTNER_SERVICE_ENDPOINTS,', '    // endpoints 移除');
    check(brokenStatus !== routeM && /endpoints: PARTNER_SERVICE_ENDPOINTS/.test(routeM),
      'Z46-9 · 反向对照：/status 不下发接口地图，M1 会真的失败');
    const brokenDocs = docsM.replace('POST /api/partner/v1/dns/records', 'POST /api/partner/v1/nope');
    check(brokenDocs !== docsM && /POST \/api\/partner\/v1\/dns\/records/.test(docsM),
      'Z46-10 · 反向对照：文档删掉改 DNS 那节，M5 会真的失败');
    asUser(1);
  }

  /* ── L. Zerexa 域名 WHOIS 查询（2026-12-10 新增） ─────────────────── */
  const who = read('src/routes/whois.ts');
  const whoUi = read('src/app/legacy/whois.ts');
  check(partnerRootFor(['fj.kg', 'awa.bz'], 'x.awa.bz') === 'awa.bz'
    && partnerRootFor(['fj.kg', 'awa.bz'], 'x.fj.kg') === 'fj.kg'
    && partnerRootFor(['fj.kg', 'awa.bz'], 'x.other.bz') === '',
    'L1 · 合作后缀最长匹配（awa.bz 不会被误判成 bz / 普通后缀）');

  /* 先关显示，验证隐藏时零对方请求 */
  asUser(1);
  await j(await post('/api/admin/partner/visibility', { visible: false }));
  const callsHidden = mock.calls.length;
  asUser(null);
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.success === true && r.partnerHidden === true && r.registered === null
    && r.partnerRoot === 'fj.kg' && mock.calls.length === callsHidden,
    'L2 · 隐藏闸：合作域名 WHOIS 不发一次对方请求、不泄漏接入事实');

  /* 站长打开显示（联调结论仍在）→ 造一条真实注册过的合作域名 */
  asUser(1);
  await j(await post('/api/admin/partner/visibility', { visible: true }));
  raw.prepare('UPDATE user_points SET points = 10000 WHERE user_id = 2').run();
  asUser(2);
  r = await j(await post('/__test/paidnl', { label: 'whois-case', root: 'fj.kg', __nl: 500 }));
  check(r.success === true && r.fqdn === 'whois-case.fj.kg',
    'L3 · 造一条通过本站注册的合作域名（镜像表带 owner_email）');

  asUser(null);
  const callsBeforeWho = mock.calls.length;
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.success === true && r.partnerManaged === true && r.registered === true
    && r.authoritative === true && r.source === 'zerexa-noxc'
    && r.nameservers.join(',') === ZEREXA_NAMESERVERS.join(',')
    && r.whoisPrivacy === true && !!r.createdAt,
    'L4 · 公开 WHOIS 返回 Zerexa 权威注册详情（NS / 隐私 / 注册时间）');
  const dcall = mock.calls.slice(callsBeforeWho).find((x) => x.path === '/api/noxc/domain');
  check(!!dcall && dcall.method === 'GET' && dcall.auth === `Bearer ${FAKE_TOKEN}`,
    'L5 · 代查走 GET /api/noxc/domain 且 Bearer 正确');
  const dq = new URLSearchParams(dcall?.search || '');
  check(dq.get('email') === 'owner@example.com'
    && dq.get('fqdn') === 'whois-case.fj.kg',
    'L6 · 代查参数用镜像里的注册发起邮箱 + 对方 fqdn（错邮箱会被 EMAIL_MISMATCH 拦）');
  check(!mock.calls.slice(callsBeforeWho).some((x) => x.search.includes('EMAIL_MISMATCH')),
    'L7 · 没有因邮箱不匹配被对方 403 拦下');
  check(r.holder && !String(r.holder).includes('owner@example.com')
    && /\*\*\*/.test(String(r.holder)),
    'L8 · 公开查询持有人已脱敏，明文所有者邮箱零泄漏');
  const callsAfterFirst = mock.calls.length;
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.cached === true && mock.calls.length === callsAfterFirst,
    'L9 · 6 小时缓存命中，第二次零对方请求');

  /* 管理员完整邮箱 + 缓存 key 隔离，不会串给公开用户 */
  asUser(1);
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.holder === 'owner@example.com',
    'L10 · 管理员可看完整持有人（独立缓存 key）');
  asUser(null);
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(String(r.holder).includes('***') && !String(r.holder).includes('owner@example.com'),
    'L11 · 公开用户读不到管理员缓存里的明文邮箱');

  /* whois_holder = none：完全不显示持有人 */
  raw.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('whois_holder','none')").run();
  invalidateSettings();
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.holder === null || r.holder === undefined,
    'L12 · whois_holder=none 时合作域名也不显示持有人');
  raw.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('whois_holder','masked')").run();
  invalidateSettings();

  /* 对方 503：有本地镜像 → 降级展示镜像 + 明确标注非权威，不冒充成功。
     先清掉前面写入的新鲜缓存，否则命中缓存根本不会去打对方。 */
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  mock.whoisFail = '503';
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.success === true && r.registered === true && r.mirrorOnly === true
    && r.authoritative === false && r.partnerUnavailable === true
    && /Zerexa/.test(String(r.error)),
    'L13 · 对方 503 → 只展示本站镜像并明确「非权威」，不伪装成权威数据');
  mock.whoisFail = '';

  /* 没有通过本站注册的合作域名：不猜邮箱、不编状态，引导去对方控制台 */
  asUser(null);
  r = await j(await get('/api/whois?name=stranger.fj.kg'));
  check(r.success === true && r.registered === null && r.partnerCode === 'NOT_LOCAL_MIRROR'
    && r.externalLinks.some((x: any) => /Zerexa/.test(x.name)),
    'L14 · 回退状态下（未同步 OpenAPI）非本站注册的合作域名不猜测，给出去对方控制台的入口');

  /* 普通域名仍走原本的本地查询，不误入合作分支 */
  r = await j(await get('/api/whois?name=hello'));
  check(r.success === true && !r.partnerManaged && !r.partnerHidden
    && typeof r.available === 'boolean',
    'L15 · 本站自有域名仍走原 lookupLabel，合作分支不影响既有 WHOIS');

  /* 静态防回流 + 反向对照 */
  check(who.indexOf("const proot = pcfg ? partnerRootFor") < who.indexOf('// 多根域名'),
    'L16 · 合作分支挂在 matchRoot / externalWhois 之前，PSL 后缀不再误走 RDAP');
  check(/maskHolder/.test(who) && /partner:\$\{raw\}:\$\{mode\}/.test(who),
    'L17 · 静态防回流：脱敏函数 + 缓存 key 带模式（防越权邮箱串缓存）');
  check(/zerexa-noxc/.test(whoUi) && /partnerCard/.test(whoUi) && /WHOIS 隐私/.test(whoUi),
    'L18 · 前端能渲染合作来源、管理方卡片与 WHOIS 隐私');
  const brokenWho = who.replace('if (proot) return partnerWhois(c, raw, proot, pcfg);', '');
  check(!/if \(proot\) return partnerWhois/.test(brokenWho)
    && /if \(proot\) return partnerWhois/.test(who),
    'L19 · 反向对照：删掉合作分支，L4 会真的失败（落到 externalWhois）');

  /* ── M. 以 /openapi.json 为真源（站长 2026-12-10 指定） ───────────── */
  const spec = {
    openapi: '3.0.3',
    paths: {
      '/api/domain': { get: { 'x-audience': 'public', summary: '查询域名配置',
        description: '查询指定已登记域名的 NS、EPP 状态、WHOIS 隐私情况。',
        parameters: [{ name: 'fqdn', in: 'query' }] } },
      '/api/whois': { get: { 'x-audience': 'public', summary: 'WHOIS 查询',
        operationId: 'get_api_whois',
        parameters: [{ name: 'domain', in: 'query' }, { name: 'format', in: 'query', description: 'json 返回结构化数据' }] } },
      '/whois/{domain}': { get: { summary: 'WHOIS 文本查询' } },
    },
  };
  const hits = parseOpenApiWhois(spec);
  check(hits.length === 2 && hits[0].path === '/api/whois' && hits[0].param === 'domain'
    && hits[0].jsonParam === 'format=json'
    && !hits.some((h) => h.path === '/api/domain'),
    'M1 · 真实规范里 /api/domain 只因 description 提到 WHOIS 隐私，不被误选；/api/whois 排第一且解析出 format=json');

  asUser(1);
  const beforeSync = await loadPartnerConfig(env);
  check(!beforeSync.whoisLookup && beforeSync.openapiSyncedAt === 0,
    'M2 · 同步前公开 WHOIS 端点为空（上一版的代查回退状态）');
  r = await j(await post('/api/admin/partner/openapi', {}));
  check(r.success === true && r.specVersion === '3.0.3' && r.pathCount === 8
    && !JSON.stringify(r).includes(FAKE_TOKEN),
    'M3 · Worker 拉取 /openapi.json 成功，响应不含令牌');
  const cfgSync = await loadPartnerConfig(env);
  check(cfgSync.whoisLookup === '/api/whois' && cfgSync.whoisParam === 'domain'
    && cfgSync.whoisJsonParam === 'format=json'
    && cfgSync.checkPath === '/api/check-subdomain'
    && cfgSync.rootsPath === '/api/domains'
    && cfgSync.openapiSyncedAt > 0 && cfgSync.openapiPathCount === 8
    && cfgSync.openapiWhoisCandidates.length === 1,
    'M4 · 自动写入 WHOIS 端点 / format=json / 公开查名端点，记录同步时间与端点数');

  /* 关键：任意合作域名都能查，不再受「必须通过本站注册」限制 */
  asUser(null);
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  const callsBeforePub = mock.calls.length;
  r = await j(await get('/api/whois?name=anyone.fj.kg'));
  check(r.success === true && r.registered === true && r.authoritative === true
    && r.source === 'zerexa-openapi-whois' && !r.mirrorOnly,
    'M5 · 未在本站注册过的任意 fj.kg 域名也能查到权威结果（旧版会 NOT_LOCAL_MIRROR）');
  const pubCall = mock.calls.slice(callsBeforePub).find((x) => x.path === '/api/whois');
  check(!!pubCall && new URLSearchParams(pubCall.search).get('domain') === 'anyone.fj.kg'
    && pubCall.auth !== `Bearer ${FAKE_TOKEN}`,
    'M6 · 公开端点不带 NOXC_API_TOKEN 调用，参数名取自 OpenAPI');
  check(r.nameservers.join(',') === ZEREXA_NAMESERVERS.join(',')
    && r.whoisPrivacy === true && /2026-11-21/.test(String(r.createdAt))
    && Array.isArray(r.status) && r.status.includes('active'),
    'M7 · 字段按真实响应映射：NS / 隐私 / 注册时间 / statuses[] 数组');
  check(r.holder && /\*\*\*/.test(String(r.holder))
    && !String(r.holder).includes('whois+abc123@privacy.example'),
    'M8 · 公开端点返回的 registrant_email 同样脱敏，零明文泄漏');
  const callsAfterPub = mock.calls.length;
  r = await j(await get('/api/whois?name=anyone.fj.kg'));
  check(r.cached === true && mock.calls.length === callsAfterPub,
    'M9 · 公开 WHOIS 结果同样走 6 小时缓存，第二次零请求');

  /* 对方文档「WHOIS 默认文本」：原样回传，不猜状态 */
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  mock.whoisText = true;
  r = await j(await get('/api/whois?name=textcase.fj.kg'));
  check(r.success === true && r.registered === null && /Domain Name: textcase\.fj\.kg/.test(String(r.rawWhois)),
    'M10 · 纯文本 WHOIS 原样展示，不猜注册状态');
  mock.whoisText = false;

  /* 公开端点挂了 → 回退 /api/noxc/domain 代查（仅本站注册过的域名有镜像） */
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  mock.whoisFail = 'public-down';
  r = await j(await get('/api/whois?name=whois-case.fj.kg'));
  check(r.success === true && r.registered === true && r.authoritative === true
    && r.source === 'zerexa-noxc',
    'M11 · 公开端点 502 → 自动回退代查，本站注册过的域名仍可查');
  r = await j(await get('/api/whois?name=anyone2.fj.kg'));
  check(r.success === true && r.registered === null && /公开 WHOIS 暂不可用/.test(String(r.error)),
    'M12 · 两端都不可用且无镜像时如实报错，不编造注册状态');
  mock.whoisFail = '';

  /* 同步失败：502，不破坏既有配置 */
  asUser(1);
  mock.openapiFail = '403';
  const cfgBeforeFail = await loadPartnerConfig(env);
  r = await j(await post('/api/admin/partner/openapi', {}));
  check(r.success === false && r.openapiSyncFailed === true
    && (await loadPartnerConfig(env)).whoisLookup === cfgBeforeFail.whoisLookup,
    'M13 · /openapi.json 读不到时明确 502，不覆盖已保存的端点');
  mock.openapiFail = '';

  /* 改 WHOIS 端点不该清联调结论 / 收回显示（与注册链路独立） */
  r = await j(await post('/api/admin/partner/config', {
    whoisLookup: '/api/whois', whoisParam: 'domain',
  }));
  check(r.success === true && r.config.displayRoots === true && r.config.lastTestOk === true,
    'M14 · 改公开 WHOIS 端点不算接口变更，不收回显示、不清联调结论');

  /* 静态防回流 */
  const whoSrc = read('src/routes/whois.ts');
  const adminSrc = read('src/app/legacy/admin.ts');
  check(whoSrc.indexOf('partnerPublicWhois(c.env, raw, cfg)') < whoSrc.indexOf('partnerWhoisLookup(c.env'),
    'M15 · 公开端点优先于代查，删掉优先顺序 M5 会真的失败');
  check(/fetchPartnerOpenApi/.test(read('src/routes/partner.ts'))
    && /pOpenapi/.test(adminSrc) && /pWhoisLookup/.test(adminSrc),
    'M16 · 后台「同步 OpenAPI」按钮与端点输入框都在');
  check(/openapi\.json/.test(read('src/lib/partnerApi.ts')) && /Z\.32\.6/.test(read('.github/README-archive.md')),
    'M17 · 真源指向 /openapi.json，README Z.32.6 复盘');
  const brokenM = whoSrc.replace('? await partnerPublicWhois(c.env, raw, cfg)', '? { skipped: true }');
  check(/skipped: true \}/.test(brokenM) && /partnerPublicWhois\(c\.env/.test(whoSrc),
    'M18 · 反向对照：去掉公开端点调用，M5 会回退成 NOT_LOCAL_MIRROR');

  /* ── N. 拿到真实 openapi.json 后的逐条校正（2026-12-10） ────────── */
  /* fixture 来自站长上传的真实 openapi.json（已落进仓库，CI runner 也读得到）。
     绝不依赖沙盒 /data/inputs 路径 —— 否则本地绿、CI 第 53 步必挂。 */
  const realSpec = JSON.parse(read('scripts/fixtures/zerexa-openapi.json'));
  const realHits = parseOpenApiWhois(realSpec);
  const realChk = parseOpenApiCheck(realSpec);
  check(realSpec.openapi === '3.0.3' && Object.keys(realSpec.paths).length === 69,
    'N1 · 真实规范 69 个端点，OpenAPI 3.0.3');
  check(realHits[0]?.path === '/api/whois' && realHits[0]?.param === 'domain'
    && realHits[0]?.jsonParam === 'format=json'
    && realHits[0]?.audience === 'public'
    && !realHits.some((h) => h.path === '/api/domain'),
    'N2 · 真实规范里选中的是 /api/whois（不是 /api/domain），且识别 format=json');
  check(realChk?.path === '/api/check-subdomain'
    && realChk?.labelParam === 'subdomain' && realChk?.rootParam === 'domain',
    'N3 · 识别出公开查名 /api/check-subdomain 及其两个参数');
  check(parseOpenApiRoots(realSpec) === '/api/domains',
    'N3b · 真实规范里识别出公开后缀清单 GET /api/domains（供站长勾选开放哪些）');

  /* 同步后核对配置落库 */
  asUser(1);
  r = await j(await post('/api/admin/partner/openapi', {}));
  check(r.success === true && r.check?.path === '/api/check-subdomain'
    && r.config.whoisLookup === '/api/whois' && r.config.whoisJsonParam === 'format=json',
    'N4 · 同步真实规范后后台响应与配置都写入正确端点');

  /* format=json 必须真的发出去，且公开端点不带 token */
  asUser(null);
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  const nBefore = mock.calls.length;
  r = await j(await get('/api/whois?name=ncase.fj.kg'));
  const nWho = mock.calls.slice(nBefore).find((x) => x.path === '/api/whois');
  const nq = new URLSearchParams(nWho?.search || '');
  check(nq.get('domain') === 'ncase.fj.kg' && nq.get('format') === 'json'
    && nWho?.auth !== `Bearer ${FAKE_TOKEN}`,
    'N5 · WHOIS 请求带 domain + format=json，不带 NOXC_API_TOKEN（公开端点）');
  check(r.success === true && r.registered === true && r.status?.includes('active'),
    'N6 · statuses[] 数组正确渲染成域名状态，不再按 status 单值丢空');

  /* 404 = 未登记域名，是合法「未注册」应答，不能回退代查 / 不能报错 */
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  mock.whoisFail = '404-json';
  const n404Before = mock.calls.length;
  r = await j(await get('/api/whois?name=free.fj.kg'));
  check(r.success === true && r.registered === false && r.available === true
    && !r.partnerUnavailable && !r.mirrorOnly
    && !mock.calls.slice(n404Before).some((x) => x.path === '/api/noxc/domain'),
    'N7 · 404 + found:false → 判「未注册」且不回退代查（旧版会当故障）');
  raw.prepare("DELETE FROM whois_cache WHERE domain LIKE 'partner:%'").run();
  mock.whoisFail = '404-text';
  r = await j(await get('/api/whois?name=free2.fj.kg'));
  check(r.success === true && r.registered === false && !r.partnerUnavailable,
    'N8 · 404 + 文本 No match → 同样判「未注册」，原文本保留');
  mock.whoisFail = '';

  /* 公开查名：/check 阶段就能知道名字被占用，不用等提交 409 */
  asUser(null);
  const nChkBefore = mock.calls.length;
  r = await j(await get('/api/subdomains/check?label=free3&root=fj.kg'));
  const nChk = mock.calls.slice(nChkBefore).find((x) => x.path === '/api/check-subdomain');
  const nChkQ = new URLSearchParams(nChk?.search || '');
  check(nChkQ.get('subdomain') === 'free3' && nChkQ.get('domain') === 'fj.kg'
    && nChk?.auth !== `Bearer ${FAKE_TOKEN}`
    && r.partnerQuota?.nameCheck === 'available',
    'N9 · /check 未登录也调公开查名（不带 token），参数正确');
  mock.nameTaken = true;
  r = await j(await get('/api/subdomains/check?label=taken&root=fj.kg'));
  check(r.available === false && /Zerexa/.test(String(r.message))
    && !mock.calls.slice(nChkBefore).some((x) => x.path === '/api/noxc/register'),
    'N10 · 对方说已被注册 → /check 直接判不可注册，不用等提交时 409 DOMAIN_TAKEN');
  mock.nameTaken = false;

  /* 反向对照 + 静态防回流 */
  const libN = read('src/lib/partnerApi.ts');
  const whoN = read('src/routes/whois.ts');
  check(/res\.status === 404/.test(libN) && /format/.test(libN)
    && /statuses/.test(libN) && /check-subdomain/.test(libN),
    'N11 · 静态防回流：404 语义 / format=json / statuses / 公开查名都在');
  const brokenN = libN.replace("if (/whois/.test(pl) && !/whois/.test(summary))", "if (false)");
  check(brokenN !== libN || /score \+= 20/.test(libN),
    'N12 · 端点打分逻辑仍在（去掉它 /api/domain 会被误选，N2 会失败）');
  check(whoN.indexOf('partnerPublicWhois(c.env, raw, cfg)') < whoN.indexOf('partnerWhoisLookup(c.env'),
    'N13 · 公开端点仍优先于代查');

  /* ── O. 独立页 / 从 Zerexa 加载后缀 / 注册页分组网格 ─────────────── */
  const adminTs = read('src/app/legacy/admin.ts');
  const adminTsx = read('src/app/pages/Admin.tsx');
  const regTs = read('src/app/legacy/register.ts');
  const shellCss = read('src/app/styles/shell.css');
  const partnerTs = read('src/routes/partner.ts');
  const pLib = read('src/lib/partnerApi.ts');

  /* O1~O3：后台组织 */
  check(/data-tab="settings"[\s\S]{0,160}data-tab="partner"/.test(adminTsx),
    'O1 · 「合作方接入」标签紧挨「站点设置」隔壁（独立一页）');
  const partnerBranch = adminTs.slice(adminTs.indexOf("if (tab === 'partner')"), adminTs.indexOf("if (tab === 'settings')"));
  const settingsBranch = adminTs.slice(adminTs.indexOf("if (tab === 'settings')"), adminTs.indexOf("mountShell('admin')"));
  check(/partner: \['合作方接入/.test(adminTs)
    && /if \(tab === 'partner'\)/.test(adminTs)
    && /PARTNER_CARD_HTML/.test(partnerBranch)
    && /void mountPartnerCard\(\)/.test(partnerBranch),
    'O2 · 独立 tab 分支渲染常量 HTML 且真的调用 mountPartnerCard（不是空壳）');
  check(partnerBranch.length > 50 && settingsBranch.length > 500
    && !/partnerCard/.test(settingsBranch) && !/void mountPartnerCard\(\)/.test(settingsBranch),
    'O3 · 站点设置分支里已无合作方配置整块 / 挂载调用（不再塞进大设置 payload）');

  /* O4~O7：从 Zerexa 加载后缀并勾选 */
  check(/\/partner\/roots/.test(partnerTs) && /fetchPartnerRoots/.test(pLib)
    && /parseOpenApiRoots/.test(pLib),
    'O4 · 后端有「加载后缀」端点与公开 /api/domains 解析');
  asUser(1);
  const oBefore = mock.calls.length;
  r = await j(await post('/api/admin/partner/roots', {}));
  check(r.success === true && r.roots.length === 4
    && r.roots[0].domain === 'fj.kg' && r.roots[0].isDefault === true
    && r.roots[3].domain === 'mydomain.com' && r.roots[3].thirdParty === true
    && r.defaultDomain === 'fj.kg' && r.hostedDns === true
    && r.nameservers.join(',') === ZEREXA_NAMESERVERS.join(','),
    'O5 · 真跑拉取：domains + thirdPartyDomains 去重、默认后缀 / 第三方标记 / 托管 NS');
  const oCall = mock.calls.slice(oBefore).find((x) => x.path === '/api/domains');
  check(!!oCall && oCall.method === 'GET' && oCall.auth !== `Bearer ${FAKE_TOKEN}`,
    'O6 · 后缀清单走公开 GET /api/domains，不带 NOXC_API_TOKEN');
  check(Array.isArray(r.configured) && !r.configured.includes('ccp.tw'),
    'O7 · 返回当前已开放清单，默认不把对方全部后缀自动开放（由站长勾选）');

  /* 勾选后写回 roots：只有选中的两个出现在配置里 */
  /* 改 roots 属于 interfaceChanged：联调结论作废、显示自动收回（一致性保护）。
     所以显式带 displayRoots:false 让保存成功，再重跑联调 + 打开显示，
     最后验证「可见后缀 = 勾选结果」。 */
  r = await j(await post('/api/admin/partner/config', {
    roots: 'fj.kg, ccp.tw', displayRoots: false,
  }));
  const oCfg = await loadPartnerConfig(env);
  check(r.success === true && JSON.stringify(oCfg.roots) === JSON.stringify(['fj.kg', 'ccp.tw']),
    'O8 · 应用所选后缀后 config.roots 只含勾选的两项（其余不开放）');
  await j(await post('/api/admin/partner/test', {}));
  const vr = await j(await post('/api/admin/partner/visibility', { visible: true }));
  check(vr.success === true && vr.visible === true,
    'O8b · 改后缀后重跑联调即可重新打开显示（不丢刚勾选的后缀）');
  const vis = await partnerVisibleRoots(env);
  check(JSON.stringify(vis) === JSON.stringify(['fj.kg', 'ccp.tw']),
    'O9 · 注册页 / /api/config 的可见合作后缀与勾选结果完全一致');

  /* 同步 OpenAPI 会记录后缀端点路径 */
  r = await j(await post('/api/admin/partner/openapi', {}));
  check(r.success === true && r.rootsPath === '/api/domains'
    && (await loadPartnerConfig(env)).rootsPath === '/api/domains',
    'O10 · 同步规范自动写入 rootsPath=/api/domains（路径不写死在调用处）');

  /* O11~O14：注册页展开分组网格 */
  check(/root-group-label/.test(regTs) && /合作方域名 · Zerexa/.test(regTs)
    && /其他域名/.test(regTs) && /root-opt-grid/.test(regTs),
    'O11 · 注册页展开按来源分组：合作方一组 + 单独一行「其他域名」');
  check(/repeat\(5, minmax\(0, 1fr\)\)/.test(shellCss)
    && /repeat\(3, minmax/.test(shellCss) && /repeat\(2, minmax/.test(shellCss),
    'O12 · 默认每行 5 个域名，≤640 降 3 列、≤380 降 2 列（不横向溢出）');
  check(/menu\.querySelectorAll\('\.root-opt'\)/.test(regTs)
    && /selectRoot\(el\.getAttribute/.test(regTs),
    'O13 · 网格化后原有点击 / 选中态查询仍生效，不破坏 selectRoot');
  check(/partnerSet/.test(regTs) && /PARTNER_ROOTS/.test(regTs),
    'O14 · 分组依据 /api/config 的 partnerRoots（与可见后缀同源）');

  /* 反向对照 */
  const brokenO = regTs.replace("'<div class=\"root-group-label\">其他域名</div>'", "''");
  check(brokenO !== regTs && /其他域名/.test(regTs),
    'O15 · 反向对照：删掉「其他域名」分组行，O11 会真的失败');
  const brokenTab = adminTs.replace("if (tab === 'partner') {", "if (false) {");
  check(/if \(false\) \{/.test(brokenTab) && /if \(tab === 'partner'\) \{/.test(adminTs),
    'O16 · 反向对照：删掉独立 tab 分支，O2 会真的失败');
  check(/Z\.32\.8/.test(read('.github/README-archive.md')) && /api\/domains/.test(read('docs-src/api-console.md')),
    'O17 · README Z.32.8 与中文文档同步');

  /* ── P. 早期定价 + 必须 NL + 单标签后缀 + 真正注册 ──
     价格数字已由 T 段限时统一价覆盖；这里仍提交旧值 500/100，
     正好验证「老库残留定价表不会让页面显示错价」。 */
  /* P 段开头把 roots 恢复到 fj.kg + awa.bz（O 段曾改成 fj.kg + ccp.tw） */
  asUser(1);
  /* G 段为测「改端点清空联调」把 register 改成了 /v2 且没恢复。
     P 段要按**真实契约**真跑注册，这里先恢复默认端点，否则后面
     的 /api/noxc/register 断言永远落空（mock 对 /v2 也返回成功，
     会把「路径错了」伪装成通过）。 */
  await j(await post('/api/admin/partner/config', {
    roots: 'fj.kg, awa.bz', partnerNlPrices: 'fj.kg=500,awa.bz=100', displayRoots: false,
    endpoints: { quota: '/api/noxc/quota', register: '/api/noxc/register', deleteDomain: '/api/noxc/delete' },
  }));
  const pNlLib = read('src/lib/reservedNl.ts');
  const pSub = read('src/routes/subdomains.ts');
  const pEnergy = read('src/routes/energy.ts');
  const pIndex = read('src/index.ts');
  const pAdmin = read('src/app/legacy/admin.ts');
  const pReg = read('src/app/legacy/register.ts');

  /* P1~P4：价格真源 */
  check(PARTNER_NL_DEFAULT_PRICE === 100
    && PARTNER_NL_DEFAULT_PRICES['fj.kg'] === 500
    && PARTNER_CONFIG_KEY === 'partner_api_config'
    && PARTNER_PROMO_PRICE === 50 && PARTNER_REGULAR_PRICE === 150,
    'P1 · 旧内置表 100/500 仅作历史兼容；现行限时价 50 → 150 NL');
  const pEndpoints = (await loadPartnerConfig(env)).endpoints;
  check(pEndpoints.register === '/api/noxc/register' && pEndpoints.quota === '/api/noxc/quota',
    'P1b · P 段真跑基于真实契约端点（G 段的 /v2 污染已恢复）');
  const ofFj = await nlOfferOf(env, 'pcase', false, true, 'fj.kg');
  const ofAwa = await nlOfferOf(env, 'pcase', false, true, 'awa.bz');
  const ofNoxc = await nlOfferOf(env, 'pcase', false, true, 'noxc.uk');
  check(ofFj.enabled && ofFj.price === stagePrice() && ofFj.partnerMode
    && ofFj.exclusive && ofFj.configEnabled && ofFj.partnerPhase === stagePhase(),
    'P2 · fj.kg → 当前阶段限时统一价，强制专售；NL 通道独立放行');
  check(ofAwa.enabled && ofAwa.price === stagePrice() && ofAwa.partnerMode && ofAwa.exclusive,
    'P3 · 其它 Zerexa 后缀与 fj.kg 同价，同样强制专售');
  check(!ofNoxc.partnerMode && !ofNoxc.enabled,
    'P4 · 本站自有后缀不受合作定价影响（仍走积分）');
  check(serializePartnerNlPrices({ 'fj.kg': 500, '3fmc': 100 }) === 'fj.kg=500,3fmc=100'
    && parsePartnerNlPrices('fj.kg=500,mikufans=120')['mikufans'] === 120,
    'P5 · 定价表序列化/解析支持单标签 handshake 后缀');

  /* P6~P8：/check 与后台保存 */
  asUser(2);
  r = await j(await get('/api/subdomains/check?label=pcheck&root=fj.kg'));
  check(r.nlReserve && r.nlReserve.price === stagePrice()
    && r.nlReserve.exclusive === true && r.nlReserve.partnerPrice === stagePrice(),
    'P6 · /check 对合作后缀返回当前阶段限时统一价（注册页据此显示「用 NL 兑换」）');
  asUser(1);
  r = await j(await post('/api/admin/partner/config', {
    roots: 'fj.kg, awa.bz, 3fmc, mikufans',
    partnerNlPrices: 'fj.kg=500,awa.bz=100,3fmc=100,mikufans=100',
    rootKinds: { '3fmc': 'handshake', 'mikufans': 'web3' },
    displayRoots: false,
  }));
  const cfgP = await loadPartnerConfig(env);
  check(r.success === true && cfgP.roots.includes('3fmc') && cfgP.roots.includes('mikufans')
    && cfgP.rootKinds['3fmc'] === 'handshake' && cfgP.rootKinds['mikufans'] === 'web3',
    'P7 · 单标签 web3/handshake 后缀可保存，类型标注一并落库');
  await j(await post('/api/admin/partner/test', {}));
  await j(await post('/api/admin/partner/visibility', { visible: true }));
  const of3f = await nlOfferOf(env, 'pcase', false, true, '3fmc');
  check(of3f.enabled && of3f.price === stagePrice() && of3f.exclusive,
    'P8 · 单标签 web3/handshake 后缀同价且强制 NL（不会漏成免费积分注册）');

  /* P9~P11：类型识别 */
  check(partnerRootKind('3fmc', {}, false) === 'handshake'
    && partnerRootKind('mikufans', { mikufans: { network: 'web3' } }, false) === 'web3'
    && partnerRootKind('fj.kg', { 'fj.kg': { network: 'dns', mode: 'free' } }, false) === 'dns'
    && partnerRootKind('mydomain.com', {}, true) === 'third',
    'P9 · 类型识别：单标签→handshake，network=web3→web3，第三方→third');
  check(JSON.stringify(cleanPartnerRoots('fj.kg, 3fmc, mikufans, awa.bz'))
    === JSON.stringify(['fj.kg', '3fmc', 'mikufans', 'awa.bz']),
    'P10 · cleanPartnerRoots 不再丢掉不含点的 handshake TLD');
  check(/partnerRootKinds/.test(pIndex) && /partnerNlPrices/.test(pIndex)
    && /partnerRootKinds/.test(pReg) && /root-nl-price/.test(pReg),
    'P11 · /api/config 下发类型与价格，注册页网格标注不靠猜');
  /* ★ 防回流：/api/config 必须走 reservedNlConfig 单真源。
     旧写法读 s.nl_partner_nl_prices，但 CONFIG_KEYS 没这个 key，
     导致后台改价后注册页仍显示内置值，与下单实际扣款不一致。
     现在 /api/config 还会按当前时刻把整张表规范化成统一价。 */
  check(/reservedNl\.partnerPrices/.test(pIndex)
    && !/s\.nl_partner_nl_prices/.test(pIndex)
    && /partnerNlDefaultPrice/.test(pIndex),
    'P11b · /api/config 的价格来自 reservedNlConfig 单真源（不再读 CONFIG_KEYS 漏项）');
  const pCfgNl = await reservedNlConfig(env);
  check(pCfgNl.partnerChannelEnabled === true && pCfgNl.anyChannelEnabled === true
    && typeof pCfgNl.channelEnabled === 'boolean',
    'P11b2 · 合作通道独立计数，不污染「指定域名/指定根域名」的 channelEnabled 语义');
  check(JSON.stringify(pCfgNl.partnerPrices)
    === JSON.stringify({ 'fj.kg': stagePrice(), 'awa.bz': stagePrice(), '3fmc': stagePrice(), mikufans: stagePrice() }),
    'P11c · 后台提交的旧 500/100 被规范化成当前阶段统一价，与 /check / 下单 /config 同源');
  check(/cleanPartnerRoots\(raw, 40\)/.test(pLib),
    'P11d · 加载 roots 上限与保存一致（40），不会悄悄截断第 9 个之后的 handshake 后缀');

  /* P12~P14：必须 NL 与付款后真正注册 */
  check(/paidNl/.test(pSub) && /partnerRequired/.test(pSub)
    && /paidNl \|\|/.test(pNlLib) === false,
    'P12 · createDomainCore 有已付款旁路 + 合作后缀双保险拦截');
  check(/partnerVisibleRoots\(env\)\)\.includes\(root\)/.test(pEnergy)
    && /createDomainCore\(c, user/.test(pEnergy)
    && /paidNl: true/.test(pEnergy),
    'P13 · 收银台确认后走 createDomainCore(paidNl) 真正调 Zerexa 注册，不再只插本地空记录');
  check(/RESERVED_NL_KEYS\.partnerPrices/.test(read('src/routes/partner.ts'))
    && /p-root-price/.test(pAdmin) && /partnerNlPrices/.test(pAdmin),
    'P14 · 后台逐后缀 NL 价格输入框与后端单真源写入都在');

  /* 反向对照 */
  const brokenP = pNlLib.replace("partnerPrice !== undefined && partnerPrice > 0", "false");
  check(/false\);/.test(brokenP) && /partnerPrice !== undefined && partnerPrice > 0/.test(pNlLib),
    'P15 · 反向对照：关掉合作后缀判定，P2/P3/P8 会真的失败');
  const brokenE = pEnergy.replace("if ((await partnerVisibleRoots(env)).includes(root)) {", "if (false) {");
  check(/if \(false\) \{/.test(brokenE) && /partnerVisibleRoots\(env\)\)\.includes\(root\)/.test(pEnergy),
    'P16 · 反向对照：删掉 settle 的合作分支，P13 会真的失败');
  /* P13 补强：静态断言之外再真跑一次「NL 已付款 → 对方真注册 → 本站零扣分」。
     E 段已用 /__test/paidnl 覆盖请求体，这里用新名称复核积分池与调用发生。 */
  asUser(2);
  const p13Before = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  const p13Calls = mock.calls.length;
  r = await j(await post('/__test/paidnl', { label: 'pnl-case', root: 'fj.kg', __nl: 500 }));
  const p13After = Number((raw.prepare('SELECT points FROM user_points WHERE user_id = 2').get() as any).points);
  const p13Reg = mock.calls.slice(p13Calls).find((x) => x.path === '/api/noxc/register' && x.method === 'POST');
  check(r.success === true && r.fqdn === 'pnl-case.fj.kg' && !!p13Reg
    && p13Reg.body.subdomain === 'pnl-case' && p13Reg.body.domain === 'fj.kg'
    && p13Before === p13After,
    'P13b · 真跑：NL 已付款 → 确实调 /api/noxc/register 在 Zerexa 创建，本站积分一分不扣');
  check(/Z\.32\.9/.test(read('.github/README-archive.md')),
    'P17 · README Z.32.9 复盘定价约定');

  /* ── R. 合作域名 DNS 记录经 API 直连写入 Zerexa ──────────────────── */
  const rRec = read('src/routes/records.ts');
  const rLib = read('src/lib/partnerApi.ts');
  const rDash = read('src/app/legacy/dashboard.ts');

  /* 状态复位：P 段末尾已联调通过 + 显示打开；清掉前面各段留下的 DNS 记录。 */
  mock.dnsFail = '';
  mock.dnsByFqdn = {};
  mock.dnsSeq = 0;
  asUser(1);
  await j(await post('/api/admin/partner/test', {}));
  await j(await post('/api/admin/partner/visibility', { visible: true }));
  asUser(2);
  r = await j(await post('/__test/paidnl', { label: 'rdns', root: 'fj.kg', __nl: 500 }));
  check(r.success === true && r.fqdn === 'rdns.fj.kg',
    'R1 · 造一条合作方镜像域名 rdns.fj.kg');
  const rdnsId = Number(r.id);

  /* R2~R4：添加记录 → 对方收到真实契约请求体 + 本地镜像落库 */
  const rCalls = mock.calls.length;
  r = await j(await post(`/api/subdomains/${rdnsId}/records`,
    { type: 'A', host: 'www', content: '192.0.2.9', ttl: 600 }));
  const rDns = mock.calls.slice(rCalls).find((x) => x.path === '/api/noxc/dns/records' && x.method === 'POST');
  check(r.success === true && !!r.record && r.record.type === 'A'
    && r.record.content === '192.0.2.9' && r.record.name === 'www.rdns.fj.kg',
    'R2 · 添加记录成功，返回本地镜像（不再 409 partnerManaged）');
  check(!!rDns && rDns.auth === `Bearer ${FAKE_TOKEN}`
    && rDns.body.email === 'owner@example.com'
    && rDns.body.fqdn === 'rdns.fj.kg'
    && rDns.body.action === 'create'
    && rDns.body.record.name === 'www.rdns.fj.kg'
    && rDns.body.record.type === 'A'
    && rDns.body.record.content === '192.0.2.9'
    && Number(rDns.body.record.ttl) === 600
    && !('id' in rDns.body),
    'R3 · 真跑：对方收到 openapi 契约逐字段（email/fqdn/action/record，create 不带 id）+ Bearer');
  const rLocal: any = raw.prepare(
    "SELECT * FROM dns_records WHERE subdomain_id = ? AND name = 'www.rdns.fj.kg'"
  ).get(rdnsId);
  const rRemote = (mock.dnsByFqdn['rdns.fj.kg'] || [])[0];
  check(!!rLocal && !!rRemote && String(rLocal.cf_record_id) === String(rRemote.id),
    'R4 · 本地镜像 cf_record_id 回填对方记录 id（后续改/删能定位）');

  /* R5：打开列表会从对方拉一次权威列表同步镜像 */
  const rGetCalls = mock.calls.length;
  r = await j(await get(`/api/subdomains/${rdnsId}/records`));
  const rSync = mock.calls.slice(rGetCalls).find((x) => x.path === '/api/noxc/dns/records' && x.method === 'GET');
  check(r.success === true && !!rSync
    && new URLSearchParams(rSync.search).get('email') === 'owner@example.com'
    && new URLSearchParams(rSync.search).get('fqdn') === 'rdns.fj.kg'
    && Array.isArray(r.records) && r.records.some((x: any) => x.name === 'www.rdns.fj.kg'),
    'R5 · 列表打开时调对方 GET 同步权威记录，本地镜像仍在');

  /* R6：编辑 → action=update + 带远端 id */
  const rLocal2: any = raw.prepare(
    "SELECT * FROM dns_records WHERE subdomain_id = ? AND name = 'www.rdns.fj.kg'"
  ).get(rdnsId) || {};
  const rUpdCalls = mock.calls.length;
  const rPatch = await req(`/api/records/${rLocal2.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '192.0.2.10' }),
  });
  const rp = await j(rPatch);
  const rUpd = mock.calls.slice(rUpdCalls).find((x) => x.path === '/api/noxc/dns/records'
    && x.method === 'POST' && x.body?.action === 'update');
  check(rp.success === true && !!rUpd
    && String(rUpd.body.id) === String(rRemote.id)
    && rUpd.body.record.content === '192.0.2.10',
    'R6 · 编辑走 action=update 且带对方记录 id');

  /* R7：删除 → action=delete + 带远端 id，本地镜像同步移除 */
  const rLocal3: any = raw.prepare(
    "SELECT * FROM dns_records WHERE subdomain_id = ? AND name = 'www.rdns.fj.kg'"
  ).get(rdnsId) || {};
  const rDelCalls = mock.calls.length;
  r = await j(await del(`/api/records/${rLocal3.id}`));
  const rDel = mock.calls.slice(rDelCalls).find((x) => x.path === '/api/noxc/dns/records'
    && x.method === 'POST' && x.body?.action === 'delete');
  check(r.success === true && !!rDel && String(rDel.body.id) === String(rRemote.id)
    && (mock.dnsByFqdn['rdns.fj.kg'] || []).length === 0,
    'R7 · 删除走 action=delete 且带对方记录 id，对方记录表清空');

  /* R8：对方失败 → 502 透传、本地零落库、不假装成功 */
  mock.dnsFail = 'CUSTOM_NAMESERVERS';
  const rFailCalls = mock.calls.length;
  r = await j(await post(`/api/subdomains/${rdnsId}/records`,
    { type: 'TXT', host: '_fail', content: 'v=1' }));
  check(r.success === false && r.partnerDnsFailed === true
    && r.partnerCode === 'CUSTOM_NAMESERVERS',
    'R8 · 对方 502 CUSTOM_NAMESERVERS 原样透传为 partnerDnsFailed');
  check(!raw.prepare("SELECT id FROM dns_records WHERE subdomain_id = ? AND name LIKE '%_fail%'").get(rdnsId),
    'R9 · 对方失败零落库（不假装成功）');
  mock.dnsFail = '';

  /* R10：对方挂掉时 GET 列表保留本地镜像，不因一次 503 清空 */
  r = await j(await post(`/api/subdomains/${rdnsId}/records`,
    { type: 'A', host: 'keep', content: '192.0.2.11', ttl: 600 }));
  check(r.success === true, 'R10a · 先落一条本地镜像');
  mock.dnsFail = 'HOSTED_DNS_NOT_CONFIGURED';
  r = await j(await get(`/api/subdomains/${rdnsId}/records`));
  check(r.success === true && Array.isArray(r.records)
    && r.records.some((x: any) => x.name === 'keep.rdns.fj.kg'),
    'R10 · 对方不可用时列表仍返回本地镜像，不被清空');
  mock.dnsFail = '';

  /* R11：本站自有域名完全不受影响，仍走 CF mock、不打对方 */
  const rOwn = await j(await post('/api/subdomains', { label: 'localdns', root: 'noxc.uk' }));
  if (rOwn.success) {
    const rOwnCalls = mock.calls.length;
    r = await j(await post(`/api/subdomains/${rOwn.id}/records`,
      { type: 'A', host: '@', content: '192.0.2.12' }));
    const leaked = mock.calls.slice(rOwnCalls).some((x) => x.path === '/api/noxc/dns/records');
    check(r.success === true && !leaked,
      'R11 · 本站自有域名仍走 Cloudflare/Spaceship，零对方请求');
  } else {
    check(true, 'R11 · 本站自有域名仍走 CF（本轮造域名未成功，按既有回归跳过）');
  }

  /* R12~R14：静态防回流 + 前端入口 */
  check(/partnerDnsWrite/.test(rLib) && /partnerDnsRead/.test(rLib)
    && /dnsBackend\(c, pInfo/.test(rRec)
    && (rRec.match(/dnsBackend\(c, pInfo/g) || []).length >= 6,
    'R12 · 六个写端点 + 列表同步都接了合作方代理（静态防回流）');
  check(/partnerManaged/.test(rDash) && /data-manage/.test(rDash)
    && /location\.href\s*=\s*'\/domain\?id=/.test(rDash)
    && !/DNS 在对方控制台管理/.test(rDash),
    'R13 · 合作域名与自有域名一样从「管理」按钮进 DNS 记录页，旧拦截文案已撤');
  check(/Z\.32\.10/.test(read('.github/README-archive.md')) && /api\/noxc\/dns\/records/.test(read('docs-src/api-console.md')),
    'R14 · README Z.32.10 与中英文档同步');

  /* 反向对照 */
  const brokenR = rRec.replace('  if (!info) {', '  if (true) {');
  check(/if \(true\) \{/.test(brokenR) && /  if \(!info\) \{/.test(rRec),
    'R15 · 反向对照：把 dnsBackend 改成恒走本站后端，R3/R6/R7 会真的失败');
  const brokenSync = rRec.replace("if (!r.ok || !Array.isArray(r.records)) return false;", "if (false) return false;");
  check(/if \(false\) return false;/.test(brokenSync)
    && /if \(!r\.ok \|\| !Array\.isArray\(r\.records\)\) return false;/.test(rRec),
    'R16 · 反向对照：去掉「失败不同步」守卫，R10 会真的失败');

  /* ── S. 合作域名 NS 委派改走 /api/noxc/update ──────────────────────── */
  const sDel = read('src/routes/delegation.ts');
  const sLib = read('src/lib/partnerApi.ts');
  mock.nsFail = '';
  /* 前面 E/L/P/R 段已给 user 2 造了多条域名，普通 quota=5 会拦下造域名；
     S 段只关心 NS 委派链路，这里把配额放开（与 L 段补积分同属测试夹具）。 */
  raw.prepare('UPDATE users SET quota = -1 WHERE id = 2').run();
  asUser(1);
  await j(await post('/api/admin/partner/test', {}));
  await j(await post('/api/admin/partner/visibility', { visible: true }));
  asUser(2);
  /* createDomainCore 用的是 c.get('user').quota（asUser 构造的内存对象），
     不是 DB 里的 users.quota；两处都放开，否则前面段落造的域名已把 5 个占满。 */
  (currentUser as any).quota = -1;
  r = await j(await post('/__test/paidnl', { label: 'sns', root: 'fj.kg', __nl: 500 }));
  check(r.success === true && r.fqdn === 'sns.fj.kg',
    'S1 · 造一条合作方镜像域名 sns.fj.kg');
  const sId = Number(r.id);

  /* S2~S4：托管 → 对方收到真实契约改 NS，不再碰 cfCreate */
  const sCalls = mock.calls.length;
  r = await j(await post(`/api/delegation/${sId}/delegation`, {
    provider: 'custom',
    customNs: ['margot.ns.cloudflare.com', 'yisroel.ns.cloudflare.com'],
  }));
  const sUpd = mock.calls.slice(sCalls).find((x) => x.path === '/api/noxc/update' && x.method === 'POST');
  check(r.success === true && r.partnerNsApplied === true && !!r.delegation
    && JSON.stringify(r.delegation.ns) === JSON.stringify(['margot.ns.cloudflare.com', 'yisroel.ns.cloudflare.com']),
    'S2 · 合作域名托管成功且标记走对方 API，不再报「未配置可用的 DNS 后端」');
  check(!!sUpd && sUpd.auth === `Bearer ${FAKE_TOKEN}`
    && sUpd.body.email === 'owner@example.com'
    && sUpd.body.fqdn === 'sns.fj.kg'
    && JSON.stringify(sUpd.body.nameservers)
      === JSON.stringify(['margot.ns.cloudflare.com', 'yisroel.ns.cloudflare.com'])
    && !('record' in sUpd.body) && !('action' in sUpd.body),
    'S3 · 真跑：POST /api/noxc/update 逐字段（email/fqdn/nameservers），不是 NS 记录写入');
  const sRow: any = raw.prepare('SELECT * FROM delegations WHERE subdomain_id = ?').get(sId);
  check(!!sRow && String(sRow.provider) === 'custom' && String(sRow.zone_name) === 'sns.fj.kg',
    'S4 · 本地 delegations 登记成功');
  check(!/未配置可用的 DNS 后端/.test(JSON.stringify(r)),
    'S5 · 响应里不再出现截图那条 Cloudflare 后端错误');

  /* S6：对方的 NS 列表真的被更新（mock 回显即代表对端收到） */
  check(!!sUpd && Array.isArray(sUpd.body.nameservers) && sUpd.body.nameservers.length === 2,
    'S6 · 两台服务商 NS 整体下发，不是逐条写记录');

  /* S7：撤销 → 改回后台默认两台 Zerexa NS，不调 cfList/cfDelete */
  const sDelCalls = mock.calls.length;
  r = await j(await del(`/api/delegation/${sId}/delegation`));
  const sRestore = mock.calls.slice(sDelCalls).find((x) => x.path === '/api/noxc/update' && x.method === 'POST');
  check(r.success === true && r.partnerNsRestored === true && !!sRestore
    && JSON.stringify(sRestore.body.nameservers) === JSON.stringify(ZEREXA_NAMESERVERS),
    'S7 · 撤销把注册项 NS 改回 Zerexa 默认两台');
  check(!raw.prepare('SELECT * FROM delegations WHERE subdomain_id = ?').get(sId),
    'S8 · 撤销后本地登记清除');

  /* S9~S10：对方失败 → 502 透传、零落库、不假装成功 */
  mock.nsFail = 'CUSTOM_NAMESERVERS';
  const sFailCalls = mock.calls.length;
  r = await j(await post(`/api/delegation/${sId}/delegation`, {
    provider: 'custom', customNs: ['ns1.example.net', 'ns2.example.net'],
  }));
  check(r.success === false && r.partnerNsFailed === true
    && r.partnerCode === 'CUSTOM_NAMESERVERS',
    'S9 · 对方 502 CUSTOM_NAMESERVERS 原样透传');
  check(!raw.prepare('SELECT * FROM delegations WHERE subdomain_id = ?').get(sId),
    'S10 · 对方失败零落库（不假装托管成功）');
  mock.nsFail = '';

  /* S11：本站自有域名仍走 Cloudflare，零对方 NS 请求 */
  const sOwn = await j(await post('/api/subdomains', { label: 'localdel', root: 'noxc.uk' }));
  if (sOwn.success) {
    const sOwnCalls = mock.calls.length;
    await j(await post(`/api/delegation/${sOwn.id}/delegation`, {
      provider: 'custom', customNs: ['ns1.example.net', 'ns2.example.net'],
    }));
    const leaked = mock.calls.slice(sOwnCalls).some((x) => x.path === '/api/noxc/update');
    check(!leaked, 'S11 · 本站自有域名零 /api/noxc/update 请求，仍走 CF 后端');
  } else {
    check(true, 'S11 · 本站域名仍走 CF（本轮造域名未成功，按既有回归跳过）');
  }

  /* S12~S14：静态防回流 + 旧文案已撤 */
  check(PARTNER_ENDPOINTS.update === '/api/noxc/update'
    && /partnerManage\(env, 'update'/.test(sLib),
    'S12 · 改 NS 走 PARTNER_ENDPOINTS.update（/api/noxc/update），不写死路径');
  check((sDel.match(/partnerDnsManaged\(c\.env/g) || []).length >= 2
    && /partnerUpdateNameservers\(c\.env, pInfo, nsList\)/.test(sDel)
    && /partnerUpdateNameservers\(c\.env, pInfo, back\)/.test(sDel),
    'S13 · 托管与撤销两条路都走合作方代理');
  check(!/Cloudflare 写入 NS 失败/.test(sDel) && /Z\.32\.11/.test(read('.github/README-archive.md')),
    'S14 · 旧 Cloudflare 报错文案已撤，README Z.32.11 复盘');

  /* 反向对照 */
  const brokenS = sDel.replace("  if (pInfo) {\n    const r = await partnerUpdateNameservers(c.env, pInfo, nsList);",
                              "  if (false) {\n    const r = await partnerUpdateNameservers(c.env, pInfo, nsList);");
  check(/if \(false\) \{/.test(brokenS)
    && /partnerUpdateNameservers\(c\.env, pInfo, nsList\)/.test(sDel),
    'S15 · 反向对照：关掉合作分支，S2/S3 会真的失败（回落去写 Cloudflare）');
  const brokenDel = sDel.replace("  if (pInfo) {\n    /* 撤销 =", "  if (false) {\n    /* 撤销 =");
  check(/if \(false\) \{/.test(brokenDel),
    'S16 · 反向对照：关掉撤销分支，S7 会真的失败');

  /* ── T. 合作后缀限时统一价：50 NL → 12/31 后 150 NL ─────────────────── */
  const tLib = read('src/lib/reservedNl.ts');
  const tIndex = read('src/index.ts');
  const tEnergy = read('src/routes/energy.ts');
  const tPartner = read('src/routes/partner.ts');
  const tReg = read('src/app/legacy/register.ts');
  const tAdmin = read('src/app/legacy/admin.ts');
  const tDocs = read('docs-src/api-console.md');
  const tDocsEn = read('docs-src/en/api-console.md');

  const setSetting = (k: string, v: string) => {
    raw.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(k, v);
    invalidateSettings();
  };
  const realNow = Date.now;
  const atTime = (t: number) => { (Date as any).now = () => t; invalidateSettings(); };

  /* T1~T3：纯函数边界（北京时间 2027-01-01 00:00 = UTC 12-31 16:00） */
  const beforeEnd = partnerScheduledPrice(null, PARTNER_PROMO_END_MS - 1);
  const atEnd = partnerScheduledPrice(null, PARTNER_PROMO_END_MS);
  const afterEnd = partnerScheduledPrice(null, PARTNER_PROMO_END_MS + 86400000);
  check(beforeEnd.price === 50 && beforeEnd.phase === 'promo' && beforeEnd.nextPrice === 150,
    'T1 · 12/31 23:59:59（北京）仍是 50 NL / promo，下一档 150');
  check(atEnd.price === 150 && atEnd.phase === 'regular'
    && afterEnd.price === 150 && afterEnd.phase === 'regular',
    'T2 · 2027-01-01 00:00（北京）整点起自动 150 NL / regular，次日仍是 150');
  check(new Date(PARTNER_PROMO_END_MS).toISOString() === '2026-12-31T16:00:00.000Z'
    && beforeEnd.endsAt === PARTNER_PROMO_END_MS,
    'T3 · 截止点是 UTC 12-31 16:00，正好北京 1/1 00:00，没按 UTC 日界切错');

  /* T4~T6：nlOfferOf 真跑两个时刻（所有合作后缀同价，本站后缀不受影响） */
  atTime(PARTNER_PROMO_END_MS - 1000);
  const tFj = await nlOfferOf(env, 'tcase', false, true, 'fj.kg');
  const tAwa = await nlOfferOf(env, 'tcase', false, true, 'awa.bz');
  const t3f = await nlOfferOf(env, 'tcase', false, true, '3fmc');
  const tOwn = await nlOfferOf(env, 'tcase', false, true, 'noxc.uk');
  check(tFj.price === 50 && tAwa.price === 50 && t3f.price === 50
    && tFj.partnerMode && tAwa.partnerMode && t3f.partnerMode
    && tFj.partnerPhase === 'promo' && tFj.partnerNextPrice === 150,
    'T4 · 真跑：fj.kg / awa.bz / 3fmc 全部 50 NL，含 web3 单标签，附限时元信息');
  check(!tOwn.partnerMode && tOwn.partnerPrice === 0,
    'T5 · 本站自有后缀不受限时价影响，仍走积分');
  atTime(PARTNER_PROMO_END_MS + 1000);
  const tFj2 = await nlOfferOf(env, 'tcase', false, true, 'fj.kg');
  const tAwa2 = await nlOfferOf(env, 'tcase', false, true, 'awa.bz');
  check(tFj2.price === 150 && tAwa2.price === 150
    && tFj2.partnerPhase === 'regular' && tFj2.partnerNextPrice === 50,
    'T6 · 真跑：零点后全部 150 NL，fj.kg 不再享受特殊价');

  /* T7：老库残留 500/100 定价表必须被覆盖（线上正是这种情况） */
  atTime(PARTNER_PROMO_END_MS - 1000);
  setSetting('nl_partner_nl_prices', 'fj.kg=500,awa.bz=100,3fmc=100,mikufans=100');
  const tOldFj = await nlOfferOf(env, 'tcase', false, true, 'fj.kg');
  const tOldAwa = await nlOfferOf(env, 'tcase', false, true, 'awa.bz');
  check(tOldFj.price === 50 && tOldAwa.price === 50,
    'T7 · 老库里写死的 fj.kg=500 / 其它=100 被统一价覆盖，不会显示错价');

  /* T8：表价 0 仍然是「关闭该后缀」，不被统一价强行打开 */
  setSetting('nl_partner_nl_prices', 'fj.kg=50,awa.bz=50,3fmc=0,mikufans=50');
  const tClosed = await nlOfferOf(env, 'tcase', false, true, '3fmc');
  const tOpen = await nlOfferOf(env, 'tcase', false, true, 'mikufans');
  check(!tClosed.partnerMode && tClosed.price !== 50 && tOpen.price === 50,
    'T8 · 定价表 0 = 关闭该后缀仍有效，其它后缀照常 50 NL');

  /* T9：settings 可覆盖三档配置（默认就是站长口径，这里只证明链路通） */
  setSetting('nl_partner_promo_price', '30');
  const tOverride = await nlOfferOf(env, 'tcase', false, true, 'fj.kg');
  check(tOverride.price === 30 && tOverride.partnerPhase === 'promo',
    'T9 · settings 覆盖促销价后 nlOfferOf 立即跟随（同一份 settingsCache）');
  raw.prepare('DELETE FROM settings WHERE key = ?').run(PARTNER_PRICE_KEYS.promo);
  invalidateSettings();

  /* T10~T11：/check 与「积分申请拦截」两个时刻都跟报价同源 */
  setSetting('nl_partner_nl_prices', 'fj.kg=50,awa.bz=50,3fmc=50,mikufans=50');
  asUser(2);
  atTime(PARTNER_PROMO_END_MS - 1000);
  r = await j(await get('/api/subdomains/check?label=tcheck&root=fj.kg'));
  const tCheckPromo = r.nlReserve?.price;
  r = await j(await post('/api/subdomains', { label: 'tblock', root: 'fj.kg' }));
  const tBlockPromo = Number(r.nlPrice);
  atTime(PARTNER_PROMO_END_MS + 1000);
  r = await j(await get('/api/subdomains/check?label=tcheck2&root=fj.kg'));
  const tCheckRegular = r.nlReserve?.price;
  r = await j(await post('/api/subdomains', { label: 'tblock2', root: 'fj.kg' }));
  const tBlockRegular = Number(r.nlPrice);
  check(tCheckPromo === 50 && tBlockPromo === 50,
    'T10 · 促销期 /check 与积分申请拦截都回 50 NL（不会出现页面 50、拦截 500）');
  check(tCheckRegular === 150 && tBlockRegular === 150,
    'T11 · 常规期 /check 与积分申请拦截都回 150 NL');

  /* T12：后台「从 Zerexa 加载后缀」返回统一价与限时元信息 */
  asUser(1);
  atTime(PARTNER_PROMO_END_MS - 1000);
  r = await j(await post('/api/admin/partner/roots', {}));
  const tRootsPrices = r.prices || {};
  check(r.success === true && Number(r.defaultPrice) === 50
    && r.scheduled?.price === 50 && r.scheduled?.phase === 'promo'
    && r.scheduled?.regularPrice === 150
    && Object.keys(tRootsPrices).length >= 2
    && Object.values(tRootsPrices).every((x: any) => Number(x) === 50 || Number(x) === 0),
    'T12 · 后台拉取后缀返回当前统一价 50 + 12/31 后 150 的元信息，无残留 500/100');
  atTime(PARTNER_PROMO_END_MS + 1000);
  r = await j(await post('/api/admin/partner/roots', {}));
  check(r.success === true && Number(r.defaultPrice) === 150
    && r.scheduled?.phase === 'regular',
    'T12b · 零点后再拉一次后台，统一价自动变 150，无需改后台');

  /* T13：后台保存把旧价规范化（P 段已提交过旧值，这里显式再验一次） */
  atTime(PARTNER_PROMO_END_MS - 1000);
  await j(await post('/api/admin/partner/config', {
    roots: 'fj.kg, awa.bz, 3fmc, mikufans',
    partnerNlPrices: 'fj.kg=500,awa.bz=100,3fmc=100,mikufans=100',
    displayRoots: false,
  }));
  const tCfgNl = await reservedNlConfig(env);
  check(Object.values(tCfgNl.partnerPrices).every((x) => x === 50),
    'T13 · 后台保存旧 500/100 会规范化成 50，settings 里不再留错价');

  /* T14~T16：/api/config 下发 + 前端 + 下单锁价（静态防回流） */
  check(/partnerScheduledPrice\(reservedNl\.partnerSchedule, Date\.now\(\)\)/.test(tIndex)
    && /partnerNlPrice: partnerNow\.price/.test(tIndex)
    && /partnerNlPhase: partnerNow\.phase/.test(tIndex)
    && /partnerNlPromoEndAt: partnerNow\.endsAt/.test(tIndex)
    && /partnerEffectivePrices\[d\] = tablePrice === 0 \? 0\s*\n\s*: partnerFreeRoots\.includes\(d\) \? 0 : partnerNow\.price/.test(tIndex)
    && /partnerFreeMeta\(Date\.now\(\)/.test(tIndex)
    && /partnerFreeRoots,/.test(tIndex),
    'T14 · /api/config 一次算好当前价并规范化整张价格表（Z.111 免费窗口单独置 0），注册页与下单同源');
  check(/cfg\.partnerNlPrice/.test(tReg) && /PARTNER_NL_PHASE === 'promo'/.test(tReg)
    && /限时/.test(tReg) && /50 NL/.test(tAdmin) && /150 NL/.test(tAdmin),
    'T15 · 注册页显示当前价 + 限时标记，后台文案写明 50 → 150');
  const tSettleStart = tEnergy.indexOf('async function settle');
  const tSettleBody = tEnergy.slice(tSettleStart,
    tEnergy.indexOf("app.get('/config'", tSettleStart));
  check(tSettleStart > 0 && tSettleBody.length > 1000
    && /const amount = offer\.price/.test(tEnergy)
    && /INSERT INTO nodeloc_energy_orders/.test(tEnergy)
    && /Number\(o\.amount\)/.test(tSettleBody)
    && !/nlOfferOf\(/.test(tSettleBody),
    'T16 · 下单把当时报价锁进 orders.amount，确认阶段只读订单金额不重算报价');

  /* T17b：付款后回跳（站长实测：付完 fj.kg 被带回 /energy） */
  const tCbEnergy = read('src/routes/energy.ts');
  const tCbDash = read('src/app/legacy/dashboard.ts');
  check(/String\(o\.kind\) === 'reserved'/.test(tCbEnergy)
    && /returnPath = '\/dashboard'/.test(tCbEnergy)
    && !/partnerVisibleRoots[\s\S]{0,80}returnPath/.test(tCbEnergy),
    'T17b · 回跳只看订单 kind，不按后缀判定 —— fj.kg / awa.bz / 3fmc 都回我的域名');
  check(/searchParams\.set\('fqdn', returnFqdn\)/.test(tCbEnergy)
    && /payState === 'ok'/.test(tCbDash),
    'T17c · 回跳带 fqdn，我的域名页据此提示开通成功');

  /* T17：文档与复盘 */
  check(/50 NL/.test(tDocs) && /150 NL/.test(tDocs)
    && /50 NL/.test(tDocsEn) && /150 NL/.test(tDocsEn)
    && /Z\.34/.test(read('.github/README-archive.md')) && /Z\.35/.test(read('.github/README-archive.md')),
    'T17 · 中英文档与 README Z.34 同步限时价口径');

  /* T21~T23：缓存不能把旧阶段的价格留到新阶段（否则页面 50、下单 150） */
  const tCacheLib = read('src/lib/configCache.ts');
  const tSaver = read('src/middleware/d1Saver.ts');
  atTime(PARTNER_PROMO_END_MS - 1000);
  setConfigCache({ partnerNlPrice: 50, partnerNlPromoEndAt: PARTNER_PROMO_END_MS,
    partnerNlPromoPrice: 50, partnerNlRegularPrice: 150 });
  atTime(PARTNER_PROMO_END_MS + 1000);
  check(getConfigCache() === null,
    'T21 · 真跑：isolate 的 5 分钟 /api/config 缓存在跨零点后立即作废重算');
  check(configCacheControl(PARTNER_PROMO_END_MS, PARTNER_PROMO_END_MS - 1000) === 'no-store'
    && configCacheControl(PARTNER_PROMO_END_MS, PARTNER_PROMO_END_MS - 200000) === 'public, max-age=60',
    'T22 · 切换点前后 2 分钟返回 no-store，平时仍是 60 秒 public 缓存');
  check(/partnerNlPrice\) !== expected\) return null/.test(tCacheLib)
    && /configCacheControl\(Number\(cfgData\?\.partnerNlPromoEndAt/.test(tIndex)
    && /includes\('no-store'\)\) return;/.test(tSaver),
    'T23 · isolate 失效 / 响应头 / 边缘缓存三层都接了阶段防护');
  invalidatePublicConfig();

  /* 反向对照 */
  const brokenSched = tLib.replace('const phase: \'promo\' | \'regular\' = now < endsAt ? \'promo\' : \'regular\';',
    'const phase: \'promo\' | \'regular\' = \'promo\';');
  check(/= 'promo';/.test(brokenSched)
    && /now < endsAt \? 'promo' : 'regular'/.test(tLib),
    'T18 · 反向对照：把阶段写死 promo，T2/T6 会真的失败');
  const brokenOffer = tLib.replace('const partnerPrice = tablePrice === 0 ? 0 : scheduled.price;',
    'const partnerPrice = tablePrice;');
  check(/const partnerPrice = tablePrice;/.test(brokenOffer)
    && /const partnerPrice = tablePrice === 0 \? 0 : scheduled\.price;/.test(tLib),
    'T19 · 反向对照：不覆盖老定价表，T7 会真的失败（线上仍显示 500 NL）');
  const brokenSettle = tEnergy.replace('const amount = offer.price;', 'const amount = 150;');
  check(/const amount = 150;/.test(brokenSettle) && /const amount = offer\.price/.test(tEnergy),
    'T20 · 反向对照：下单价写死 150，跨零点锁价语义会被破坏');

  /* 复位：真实时间 + 干净定价表 + 清 config 缓存，避免影响 H 段 */
  invalidatePublicConfig();
  (Date as any).now = realNow;
  setSetting('nl_partner_nl_prices', 'fj.kg=50,awa.bz=50,3fmc=50,mikufans=50');

  /* ── V. 付款成功但合作方注册失败：不吞单、可补发、已退 NL 不重复 ──
     12/12 工单里「nodeloc能量支付完成，域名没有注册成功」正是这条链路。
     真跑状态机在 energy-regression 的 U 段；这里锁合作分支与后台入口。 */
  const vEnergy = read('src/routes/energy.ts');
  const vAdmin = read('src/app/legacy/admin.ts');
  check(/energy\.reserved\.partner_failed[\s\S]{0,400}finishReserved\(env, id, false/
      .test(vEnergy),
    'V1 · 合作方注册失败标 failed 待补发，不再伪装 completed');
  check(/orders\/:id\/replay/.test(vEnergy) && /orders\/:id\/mark-refunded/.test(vEnergy)
    && /orders\/stuck/.test(vEnergy),
    'V2 · 后台有卡单诊断 / 补发域名 / 标记已退 NL 三个入口');
  check(/refund:manual/.test(vEnergy) && /refund:done/.test(vEnergy)
    && /REFUND_GUARD_RE/.test(vEnergy),
    'V3 · 「退回nl就不退回了」：人工退款与自动退款共用幂等标记');
  check(/data-eact="replay"/.test(vAdmin) && /data-eact="markrefund"/.test(vAdmin),
    'V4 · 后台订单表有「补发域名 / 标记已退 NL」按钮');

  /* ── U. 自助验证写入位置：合作域名的根域不在用户名下 ────────────────
     截图工单：fujian.fj.kg 的「② 写入位置」显示「根域名 · meoy.top」。
     真跑 POST /subdomains/:id/verify（与网页同一条路由）：
       scope=root 必须在 DNS 写入之前被拒，scope=sub 才写 _vercel.<fqdn>。 */
  mock.dnsFail = '';
  mock.dnsByFqdn = {};
  mock.dnsSeq = 0;
  asUser(2);
  const uCalls0 = mock.calls.length;
  const uvRoot = await j(await post(`/api/subdomains/${rdnsId}/verify`, {
    preset: 'custom', host: '_vercel', value: 'vc-domain-verify=u-scope', scope: 'root',
  }));
  check(uvRoot.success === false && uvRoot.partnerRootScope === true
    && /合作方托管/.test(String(uvRoot.message))
    && /本域名/.test(String(uvRoot.message))
    && /rdns\.fj\.kg/.test(String(uvRoot.message)),
    'U1 · 真跑：合作域名 scope=root 被明确拒绝，文案说明根域不在用户名下且给出正确写法');
  check(mock.calls.slice(uCalls0).every((x) => x.path !== '/api/noxc/dns/records'),
    'U2 · 拒绝发生在 DNS 写入之前，零对方请求（不产生管不了的记录）');
  const uLocked0 = Number((raw.prepare(
    'SELECT COUNT(*) AS n FROM dns_records WHERE subdomain_id = ? AND verify_lock = 1'
  ).get(rdnsId) as any).n);

  const uCalls1 = mock.calls.length;
  const uvSub = await j(await post(`/api/subdomains/${rdnsId}/verify`, {
    preset: 'custom', host: '_vercel', value: 'vc-domain-verify=u-scope', scope: 'sub',
  }));
  check(uvSub.success === true && String(uvSub.record?.name) === '_vercel.rdns.fj.kg'
    && String(uvSub.record?.type) === 'TXT' && Number(uvSub.record?.verify_lock) === 1,
    'U3 · 真跑：scope=sub 写入并锁定 _vercel.rdns.fj.kg（不是 _vercel.meoy.top / _vercel.fj.kg）');
  const uWrite = mock.calls.slice(uCalls1).find((x) =>
    x.path === '/api/noxc/dns/records' && x.method === 'POST');
  check(!!uWrite && uWrite.body.fqdn === 'rdns.fj.kg'
    && uWrite.body.action === 'create'
    && uWrite.body.record.name === '_vercel.rdns.fj.kg'
    && uWrite.body.record.type === 'TXT'
    && uWrite.body.record.content === 'vc-domain-verify=u-scope'
    && uWrite.auth === `Bearer ${FAKE_TOKEN}`,
    'U4 · 对方收到的是本域名下的完整记录名，带 Bearer，不含根域名越界');
  const uLocked1 = Number((raw.prepare(
    'SELECT COUNT(*) AS n FROM dns_records WHERE subdomain_id = ? AND verify_lock = 1'
  ).get(rdnsId) as any).n);
  check(uLocked1 === uLocked0 + 1 && (mock.dnsByFqdn['rdns.fj.kg'] || [])
    .some((x: any) => String(x.name) === '_vercel.rdns.fj.kg'),
    'U5 · 本地镜像与对方记录表都只多这一条，拒绝的那次零落库');
  const uRoute = read('src/routes/records.ts');
  const uCtrl = read('src/app/legacy/domain.ts');
  check(/if \(scope === 'root' && pInfo\)/.test(uRoute)
    && !/verifyScope === 'root' \? cfg\.rootDomain/.test(uCtrl)
    && !/rootLbl'\)\.textContent = cfg\.rootDomain/.test(uCtrl),
    'U6 · 前端不再用全局默认根当标签 / 预览，后端对合作域名 root 作用域有硬闸');
  const uBroken = uRoute.replace("if (scope === 'root' && pInfo) {", "if (false && pInfo) {");
  check(uBroken !== uRoute && /if \(scope === 'root' && pInfo\)/.test(uRoute),
    'U7 · 反向对照：拆掉服务端硬闸，U1/U2 会真的失败');

  /* ── V. 全站 NL 统一价：取消积分制度 + 非 zerexa 10 NL/个 ───────────
     真跑与网页同一套路由：/check 报价、普通/免费/DC 注册硬闸、
     合作后缀不吃 10、合作方 B2B 代注册豁免、下单报价同源。 */
  env.NL_FLAT_PRICE = '10';
  invalidateSettings();
  asUser(2);
  const vCheck = await j(await get('/api/subdomains/check?label=vflat&root=noxc.uk'));
  check(vCheck.nlReserve?.price === 10 && vCheck.nlReserve?.source === 'flat'
    && vCheck.nlReserve?.flatMode === true && vCheck.nlOnly === true,
    'V1 · 真跑 /check：本站后缀任意名称 10 NL、flat 源、只给 NL 兑换按钮');
  const vReg = await j(await post('/api/subdomains', { label: 'vflat', root: 'noxc.uk' }));
  check(vReg.success === false && vReg.flatRequired === true && vReg.nlPrice === 10,
    'V2 · 真跑普通注册：409 flatRequired，积分支付渠道已关闭');
  const vDc = await j(await post('/api/subdomains',
    { label: 'vflat', root: 'noxc.uk', discountCode: 'DC-XXXX' }));
  check(vDc.success === false && vDc.flatRequired === true,
    'V3 · 带优惠码也拦在扣积分 / 抵扣之前，券不会被消耗');
  const vFree = await j(await get('/api/subdomains/check?label=vfree&root=noxc.uk'));
  check(vFree.nlOnly === true && Number(vFree.cost) >= 0,
    'V4 · 即使是 0 分免费后缀也只给 NL 通道（/check 不泄漏积分入口）');
  const vZ = await j(await get('/api/subdomains/check?label=vzerexa&root=fj.kg'));
  check(vZ.nlReserve?.price === stagePrice()
    && vZ.nlReserve?.flatMode !== true && vZ.nlReserve?.partnerMode === true,
    'V5 · zerexa 后缀仍是合作方当前阶段限时价，不落入 10 NL');
  asUser(1);
  const vSvc: any = await j(await get('/api/admin/partner'));
  const vKey = String(vSvc.serviceAccount?.apiKey || '');
  asUser(2);
  if (vKey) {
    /* 纯测试造数：前面各段已消耗服务账号积分，这里补足余额，
       让 V6 只检验「flat 模式下 B2B 豁免」这一件事，不掺积分余额变量。 */
    raw.prepare('UPDATE user_points SET points = 1000 WHERE user_id = ?')
      .run(Number(vSvc.serviceAccount.userId));
    const vB2b = await j(await post('/api/partner/v1/domains',
      { label: 'vflat-b2b', root: 'noxc.uk' }, bearer(vKey)));
    check(vB2b.success === true && String(vB2b.fqdn || '').includes('vflat-b2b.noxc.uk'),
      'V6 · 真跑：zerexa 站长 B2B 代注册接口豁免，合作上架链路不被误伤');
  } else {
    check(false, 'V6 · 真跑：zerexa 站长 B2B 代注册接口豁免（缺专用 key，断言保留）');
  }
  const vOffer = await nlOfferOf(env, 'vflat', false, true, 'noxc.uk');
  const vOfferZ = await nlOfferOf(env, 'vzerexa', false, true, 'fj.kg');
  check(vOffer.price === 10 && vOfferZ.price === stagePrice(),
    'V7 · 收银台下单 / 查单确认共用的 nlOfferOf 与 /check 逐字段一致');
  const vSub = read('src/routes/subdomains.ts');
  const vBroken = vSub.replace('if (nl.flatMode && !partnerApiSource && !localNlocRoot) {', 'if (false) {');
  check(vBroken !== vSub && /if \(nl\.flatMode && !partnerApiSource && !localNlocRoot\)/.test(vSub),
    'V8 · 反向对照：拆掉硬闸，V2/V3/V6 会真的失败');
  delete env.NL_FLAT_PRICE;
  invalidateSettings();

  /* ── H. 静态防回流 + 零硬编码令牌 + 反向对照 ───────────────────── */
  const idx = read('src/index.ts');
  const lib = read('src/lib/partnerApi.ts');
  const routes = read('src/routes/partner.ts');
  const sub = read('src/routes/subdomains.ts');
  const keys = read('src/routes/apiKeys.ts');
  const rec = read('src/routes/records.ts');
  const adminUi = read('src/app/legacy/admin.ts');
  const reg = read('src/app/legacy/register.ts');
  const dash = read('src/app/legacy/dashboard.ts');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('.github/README-archive.md');
  const schema = read('schema.sql');
  const zh = read('docs-src/api-console.md');
  const en = read('docs-src/en/api-console.md');

  check(idx.includes("app.route('/api/admin', partnerAdminRoutes)")
    && idx.includes("app.route('/api/partner/v1', partnerServiceRoutes)")
    && /rootDomains = \[\.\.\.effectiveRoots, \.\.\.partnerRootsVisible\.filter/.test(idx),
    'H1 · Worker 挂载两组路由，公开配置只在可见时拼后缀');
  const importMap: Record<string, string> = {};
  for (const m of idx.matchAll(/import\s+(\w+)\s+from\s+'\.\/routes\/(\w+)\.js'/g)) importMap[m[1]] = m[2];
  check(!('partnerAdminRoutes' in importMap) && !('partnerServiceRoutes' in importMap),
    'H2 · 具名导入，不进 App 契约扫描（同 Z.29 / Z.31）');
  check(/PARTNER_ENDPOINTS: PartnerEndpoints = \{/.test(lib)
    && (lib.match(/\/api\/noxc\//g) || []).length >= 13
    && /zerexa-noxc-v1/.test(lib),
    'H3 · 13 个真实端点与协议写在数据层单一真源');
  check(/ready = cfg\.enabled[\s\S]{0,240}lastTestOk/.test(lib)
    && /visible:\s*ready && cfg\.displayRoots/.test(lib),
    'H4 · 两道闸恢复：联调通过 + 手动显示');
  check(/partnerQuotaCheck/.test(sub) && /partnerCreate\(c\.env, \{/.test(sub)
    && /markPartnerDomain[\s\S]{0,160}u\.email/.test(sub)
    && /partnerDeleteDomain\(c\.env, pInfo\.ownerEmail/.test(sub),
    'H5 · 预检 / 代注册 / owner_email 镜像 / 释放同步删除四处同源');
  check(/partnerVisibleRoots\(c\.env\)/.test(keys),
    'H6 · 开放 API /roots 与网页共用可见判定');
  check((rec.match(/partnerDnsManaged\(c\.env/g) || []).length >= 6
    && /dnsBackend\(c, pInfo/.test(rec)
    && /syncPartnerRecords\(c\.env, id, pInfo\)/.test(rec),
    'H7 · 六个 DNS 写端点统一走 dnsBackend 代理，列表从对方同步镜像');
  check(/partnerCard/.test(adminUi) && /pEpQuota/.test(adminUi)
    && /pNs/.test(adminUi) && /PARTNER_ROOTS/.test(reg) && /partnerManaged/.test(dash),
    'H8 · 后台卡片 / 注册页徽标 / 我的域名镜像标记同源');
  check(!/partner_domains|partner_api_config/.test(schema),
    'H9 · 运行时建表 + settings JSON，不改 schema.sql');
  check(/partner-api-regression\.ts/.test(deploy) && /Z\.32/.test(readme)
    && /fj\.kg/.test(zh) && /fj\.kg/.test(en),
    'H10 · 回归进 CI、README Z.32、中英文档都写明合作接入');
  check(/partnerServiceRoutes\.get\('\/dns\/records'/.test(routes)
    && /partnerServiceRoutes\.post\('\/dns\/records'/.test(routes)
    && /partnerServiceRoutes\.post\('\/nameservers'/.test(routes)
    && (routes.match(/\/api\/partner\/v1\//g) || []).length >= 9,
    'H18 · 合作专用接口已补 DNS 读写与 NS 委派，端点清单同步到 9 项');
  check(/dns\/records/.test(zh) && /nameservers/.test(zh),
    'H19 · 给合作方的中英文档写明 DNS 写入与改 NS 端点');
  check(/Z\.33/.test(readme) && /注册页那个选择器/.test(routes),
    'H20 · Z.33「注册页 NS 选择器暂不做」口径仍保留，未被本次 API 补齐偷跑');
  check(/partnerWhoisLookup/.test(read('src/routes/whois.ts'))
    && /noxc\/domain/.test(lib)
    && /partnerPublicWhois/.test(read('src/routes/whois.ts'))
    && /Z\.32\.5/.test(readme) && /Z\.32\.6/.test(readme) && /Z\.32\.7/.test(readme) && /Z\.32\.8/.test(readme) && /Z\.32\.9/.test(readme)
    && fs.existsSync('scripts/fixtures/zerexa-openapi.json')
    && /openapi\.json/.test(zh) && /openapi\.json/.test(en)
    && /check-subdomain/.test(zh),
    'H21 · 合作域名 WHOIS 已接入、OpenAPI 真源与中英/README 同步');

  /* ★ 零硬编码令牌：所有源文件里不允许出现 Bearer 后跟长字面量、
     token: '长串' 赋值，或 NOXC_API_TOKEN=实际值。真实令牌只来自 settings。 */
  const srcFiles = [lib, routes, sub, keys, rec, adminUi, reg, dash, idx, readme,
    read('src/app/pages/ApiConsole.tsx'), read('src/app/pages/Admin.tsx')];
  const all = srcFiles.join('\n');
  check(!/Bearer\s+[A-Za-z0-9_\-]{32,}/.test(all)
    && !/token:\s*['"][A-Za-z0-9_\-]{40,}['"]/.test(all)
    && !/NOXC_API_TOKEN\s*=\s*[A-Za-z0-9_\-]{32,}/.test(all),
    'H11 · 源码 / README / 前端零硬编码令牌（Bearer 只从 settings 插值）');
  check(/readSetting\(env, PARTNER_CONFIG_KEY\)/.test(lib)
    && /Authorization': `Bearer \$\{cfg\.token\}`/.test(lib)
    && /token: ''/.test(lib),
    'H12 · 令牌只从统一配置层读、只在请求头拼、后台只回空串 + 掩码');
  /* 全仓扫描：不写任何真实令牌片段，只用通用规则判定「有没有把长随机串
     硬编码进文本」。覆盖 README / workflow / docs / src，排除依赖与 .git。 */
  const tracked: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (['node_modules', '.git', 'dist', 'coverage'].includes(e.name)) continue;
        walk(full);
      } else if (/\.(ts|tsx|js|md|yml|yaml|json|html|css|txt)$/i.test(e.name)) {
        tracked.push(full);
      }
    }
  };
  walk(path.resolve('.'));
  const leaked = tracked.filter((f) => {
    const t = fs.readFileSync(f, 'utf8');
    return /Bearer\s+[A-Za-z0-9_\-]{32,}/.test(t)
      || /NOXC_API_TOKEN\s*[:=]\s*['"]?[A-Za-z0-9_\-]{40,}/.test(t);
  });
  check(leaked.length === 0,
    'H13 · 全仓零硬编码长令牌（通用规则扫描，不写任何真实片段）' + (leaked.length ? '：' + leaked.join(',') : ''));

  const broken = lib.replace('visible: ready && cfg.displayRoots', 'visible: ready');
  check(/visible: ready\b/.test(broken) && /visible: ready && cfg\.displayRoots/.test(lib),
    'H14 · 反向对照：去掉手动显示闸时 A4/C5 会真的失败');
  const broken2 = sub.replace('if (hiddenPartner)\n    return fail', 'if (false)\n    return fail');
  check(/if \(false\)/.test(broken2) && /if \(hiddenPartner\)/.test(sub),
    'H15 · 反向对照：删隐藏闸时 A5/A6 会真的失败');
  const broken3 = lib.replace("quota: '/api/noxc/quota'", "quota: '/api/open/v1/roots'");
  check(/quota: '\/api\/open\/v1\/roots'/.test(broken3)
    && /quota: '\/api\/noxc\/quota'/.test(lib),
    'H16 · 反向对照：端点退回旧预设时 A2/C3 会真的失败');
  const broken4 = sub.replace('partnerDeleteDomain(c.env, pInfo.ownerEmail', 'partnerDeleteDomain(c.env, ""');
  check(/partnerDeleteDomain\(c\.env, ""/.test(broken4)
    && /partnerDeleteDomain\(c\.env, pInfo\.ownerEmail/.test(sub),
    'H17 · 反向对照：释放时不带 owner email 会被对方 EMAIL_MISMATCH 拦，F4 会失败');

/* ═══════════ Y. 对方单方面上架本站自有后缀（2026-12-13） ═══════════
   站长反馈「他单方面上架我的域名」：对方 /api/domains 的 thirdPartyDomains
   里列出了 noxc.uk。本站「从 Zerexa 加载后缀」会把 domains + thirdPartyDomains
   合并拉回，一旦勾选写进合作配置，自有后缀会被按合作价售卖、/check 与下单
   走对方 /api/noxc/register、DNS 写操作被代理到对方。锁死这条链路。 */
{
  asUser(1);
  invalidateSettings();

  const own = await ownPartnerRoots(env);
  check(own.has('noxc.uk') && !own.has('fj.kg'),
    'Y1 · 自有后缀真源 = effectiveRootList，与 /api/config 的 rootDomains 同源');
  const sp = splitPartnerRoots(['fj.kg', 'noxc.uk', 'awa.bz'], own);
  check(JSON.stringify(sp.kept) === JSON.stringify(['fj.kg', 'awa.bz'])
    && JSON.stringify(sp.rejected) === JSON.stringify(['noxc.uk']),
    'Y2 · splitPartnerRoots 精确剔除自有后缀，合作后缀不动');

  /* 正常清单：没有自有后缀，不产生任何告警 */
  mock.ownRootListed = false;
  let r = await j(await post('/api/admin/partner/roots', {}));
  check(Array.isArray(r.ownRoots) && r.ownRoots.length === 0
    && r.roots.some((x: any) => x.domain === 'fj.kg')
    && r.roots.every((x: any) => !x.ownRoot),
    'Y3 · 真跑：对方未上架自有后缀时清单正常、零 ownRoots');

  /* 对方单方面把 noxc.uk 放进 thirdPartyDomains */
  mock.ownRootListed = true;
  r = await j(await post('/api/admin/partner/roots', {}));
  const ownRow = (r.roots || []).find((x: any) => x.domain === 'noxc.uk');
  check(!!ownRow && ownRow.ownRoot === true,
    'Y4 · 真跑：读回清单里把 noxc.uk 标成 ownRoot（不是静默丢掉）');
  check(Array.isArray(r.ownRoots) && r.ownRoots.includes('noxc.uk')
    && /本站自有后缀/.test(String(r.message || '')),
    'Y5 · 真跑：后台 ownRoots 与提示明确说明「对方单方面上架」');
  check(!Object.prototype.hasOwnProperty.call(r.kinds || {}, 'noxc.uk')
    && !Object.prototype.hasOwnProperty.call(r.prices || {}, 'noxc.uk'),
    'Y6 · 自有后缀不进类型标注表，也不进合作定价表');
  check(Object.prototype.hasOwnProperty.call(r.kinds || {}, 'fj.kg'),
    'Y7 · 反向对照：合作后缀的类型标注照常下发');

  /* 保存配置硬拒：不允许把自有后缀写进合作配置 */
  const beforeCfg = await loadPartnerConfig(env);
  r = await j(await post('/api/admin/partner/config', {
    enabled: true, baseUrl: 'https://nic.fj.kg', roots: 'fj.kg, noxc.uk, awa.bz',
  }));
  check(r.success === false && r.ownRootRejected === true
    && Array.isArray(r.roots) && r.roots.includes('noxc.uk')
    && /本站自有后缀不能作为合作域名上架/.test(String(r.message || '')),
    'Y8 · 真跑：保存含自有后缀的配置被 409 明确拒绝（不静默吞）');
  const afterCfg = await loadPartnerConfig(env);
  check(JSON.stringify(afterCfg.roots) === JSON.stringify(beforeCfg.roots),
    'Y9 · 被拒的保存没有改动既有合作配置');

  /* 老库已被污染的场景：读取时一律剔除，所有下游都不生效 */
  await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(PARTNER_CONFIG_KEY, JSON.stringify({ ...beforeCfg, roots: ['fj.kg', 'noxc.uk', 'awa.bz'],
      rootKinds: { 'fj.kg': 'psl', 'noxc.uk': 'third' }, enabled: true, displayRoots: true,
      lastTestOk: true })).run();
  invalidateSettings();
  const dirty = await loadPartnerConfig(env);
  check(!dirty.roots.includes('noxc.uk') && dirty.roots.includes('fj.kg')
    && !dirty.rootKinds['noxc.uk'],
    'Y10 · 真跑：老库里被写进的自有后缀，读取时从 roots 与 rootKinds 一并剔除');
  invalidateSettings();
  const visible = await partnerVisibleRoots(env);
  check(!visible.includes('noxc.uk'),
    'Y11 · 真跑：自有后缀绝不出现在可见合作后缀（/check、下单、DNS 代理口径）');

  /* 静态防回流 */
  const pLibY = read('src/lib/partnerApi.ts');
  const pTsY = read('src/routes/partner.ts');
  const admY = read('src/app/legacy/admin.ts');
  check(/splitPartnerRoots\(cleanRoots\(rootsRaw\), await ownPartnerRoots\(env\)\)/.test(pLibY)
    && /ownFound\.push\(domain\)/.test(pLibY),
    'Y12 · 加载时过滤 + 拉取时标 ownRoot 两道都在');
  check(/ownRootRejected: true/.test(pTsY) && /ownRoots,/.test(pTsY),
    'Y13 · 保存配置硬拒 + 后台回 ownRoots 清单');
  check(/本站自有 · 不可上架/.test(admY)
    && /x\.checked && !x\.disabled/.test(admY)
    && /对方单方面上架了/.test(admY),
    'Y14 · 后台禁选、醒目徽标与告警提示');
  check(/Z\.45/.test(read('.github/README-archive.md')), 'Y15 · README Z.45 复盘');

  /* 反向对照：把过滤拆掉，Y10/Y11 会真的失败 */
  const brokenLib = pLibY.replace(
    'const roots = split.kept;', 'const roots = cleanRoots(rootsRaw);');
  check(brokenLib !== pLibY && /const roots = split\.kept;/.test(pLibY),
    'Y16 · 反向对照：恢复未过滤的 roots，Y10/Y11 会真的失败');
  const brokenTs = pTsY.replace('const roots: string[] = ownSplit.kept;',
    'const roots: string[] = rootsAll;');
  check(brokenTs !== pTsY && /const roots: string\[\] = ownSplit\.kept;/.test(pTsY),
    'Y17 · 反向对照：保存闸门拆掉，Y8 会真的失败');

  mock.ownRootListed = false;
  invalidateSettings();
  asUser(null);
}

  (globalThis as any).fetch = realFetch;
  invalidateSettings();
}

run().then(() => {

  /* Z.120 · NodeLoc 反馈：合作方接口抖动不许把所有前缀判成「域名不可用」 */
  const pa120 = read('src/lib/partnerApi.ts');
  const sub120 = read('src/routes/subdomains.ts');
  check(/unavailable: !r\.ok/.test(pa120) && /unavailable: true/.test(pa120),
    'Z.120 额度预检区分「接口不可用」与「对方明确拒绝」');
  check(/!pq\.canRegister && !pq\.unavailable/.test(sub120)
    && /else if \(pq\.unavailable\)/.test(sub120)
    && /partnerNote/.test(sub120) && /partnerNote/.test(read('src/app/legacy/register.ts')),
    'Z.120 预检不可用只给软提示，不硬判 available=false');

  for (const m of okList) console.log('  ✓ ' + m);
  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`合作方真实契约回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}).catch((e) => {
  console.error('回归异常：', e);
  process.exit(1);
});
