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
import { ok, fail, audit } from '../lib/util.js';
import {
  loadPartnerConfig, writePartnerConfig, publicPartnerConfig, partnerStatus,
  partnerTest, validatePartnerUrl, partnerVisibleRoots, ensurePartnerServiceAccount,
  defaultPartnerConfig, cleanNameservers, PARTNER_ENDPOINTS, partnerManage,
  partnerErrorMessage,
} from '../lib/partnerApi.js';
import { listRoots, defaultRoot, normalizeDomain } from '../lib/roots.js';
import { verifyApiKey, extractApiKey, listApiKeys } from '../lib/apiKeys.js';
import { checkLabelFor, createDomainCore } from './subdomains.js';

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
  const roots: string[] = (Array.isArray(rootsRaw) ? rootsRaw : String(rootsRaw).split(/[\s,，]+/))
    .map((x: any) => normalizeDomain(x)).filter((x: string) => x.includes('.')).slice(0, 8);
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
  /* 兼容旧前端字段名（roots/check/create） */
  if (ep.create && !ep.register) nextEndpoints.register = String(ep.create).startsWith('/') ? ep.create : '/' + ep.create;
  const nextProtocol = b.protocol === 'generic' ? 'generic' : 'zerexa-noxc-v1';
  const nextNs = b.nameservers === undefined ? cfg.nameservers : cleanNameservers(b.nameservers);
  if (nextNs.length < 2) return fail(c, 'NS 至少需要 2 台主机名（文档要求 2–10 台且能解析到 A/AAAA）');
  const nextWhois = b.whoisPrivacy === undefined ? cfg.whoisPrivacy : !!b.whoisPrivacy;

  /* 任何影响接口的字段变了，联调结论立即作废，显示开关同步收回 ——
     避免「改了地址/令牌却还挂着上次测通过的可注册后缀」。 */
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

partnerAdminRoutes.post('/partner/test', async (c) => {
  const u = c.get('user');
  const out = await partnerTest(c.env);
  await audit(c, u.id, 'admin.partner.test', 'nic.fj.kg', out.message);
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
