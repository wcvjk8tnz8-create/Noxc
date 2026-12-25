/* Z.120：第三方域名接入已整体移除；WHOIS 的「外部域名」只是查询任意域名标签，
   常量改为本文件自有，不依赖被移除的接入路由。 */
const EXTERNAL_LABEL = '（外部域名）';
import { readSetting } from '../lib/settingsCache.js';
import { Hono } from 'hono';
import { ok, fail } from '../lib/util.js';
import { lookupLabel } from './subdomains.js';
import { matchRoot, defaultRoot } from '../lib/roots.js';
import { UNLIMITED_POINTS, ensurePoints, domainCost } from '../lib/points.js';
import { pointRules } from './points.js';
import { lookupExternal, isValidDomain, isDnsheDomain, getCached, getCachedAny, setCached } from '../lib/whoisExt.js';
import { detectHosting, customPanel } from '../lib/hosting.js';
import {
  loadPartnerConfig, partnerStatus, partnerRootFor, partnerWhoisLookup,
  partnerPublicWhois, partnerErrorMessage,
} from '../lib/partnerApi.js';

const app = new Hono();

const STATUS_TEXT = {
  pending: '审核中',
  approved: '已注册',
  rejected: '已驳回',
  suspended: '已停用',
  reserved: '系统保留',
  available: '可注册',
};

/** 邮箱脱敏：ab***@gmail.com */
function maskEmail(e) {
  const s = String(e || '');
  const at = s.indexOf('@');
  if (at < 1) return '***';
  const name = s.slice(0, at);
  const keep = Math.min(2, name.length);
  return name.slice(0, keep) + '***' + s.slice(at);
}

/** whois_holder: masked（默认，脱敏）| none（不显示）| full（完整，需谨慎）
 *  公开 WHOIS 是高频路径，走 settingsCache 统一入口，命中缓存 0 次 D1。 */
async function holderMode(env) {
  const v = String((await readSetting(env, 'whois_holder')) || 'masked').toLowerCase();
  return ['masked', 'none', 'full'].includes(v) ? v : 'masked';
}

/**
 * WHOIS 查询：公开接口，任何人都可查询某个子域名的注册状态。
 * 用法： /api/whois?name=me   或  /api/whois?name=me.meoy.top
 */
export const whoisHandler = async (c: any) => {
  const raw = String(c.req.query('name') || c.req.query('domain') || c.req.query('q') || c.req.query('fqdn') || '').trim().toLowerCase();
  if (!raw) return fail(c, '请输入要查询的域名');

  /* 合作方后缀（fj.kg / awa.bz）：走 Zerexa NOXC 接口查权威注册信息。
     必须放在 matchRoot / externalWhois 之前 —— 这些后缀不在本站 rootDomains
     里，旧逻辑会把 hello.fj.kg 当「外部域名」丢给 RDAP，而 PSL 类后缀
     在 RDAP 根本查不到。 */
  let pcfg: any = null;
  try { pcfg = await loadPartnerConfig(c.env); } catch { /* 配置读失败按普通域名处理 */ }
  const proot = pcfg ? partnerRootFor(pcfg.roots, raw) : '';
  if (proot) return partnerWhois(c, raw, proot, pcfg);

  // 多根域名：先判断输入属于哪个根域名
  const root = matchRoot(c.env, raw)?.domain || defaultRoot(c.env);

  // 归一化：允许写完整域名或只写标签
  let label = raw.replace(/\.+$/, '');
  if (root && label.endsWith('.' + root)) label = label.slice(0, -(root.length + 1));

  // 仍带点 → 外部域名（可查任意域名，含 DNSHE / .com 等）
  if (label.includes('.')) return externalWhois(c, label, root);

  // 必须把命中的根域名传下去：否则 re.nxyor.top 会按默认根域名查成 re.meoy.top，
  // 首页「一次查完所有后缀」就会把每张结果卡都显示成同一个域名。
  const r = await lookupLabel(c, label, root);
  if (!r.ok) return ok(c, { found: false, query: raw, label, fqdn: `${label}.${root}`, available: false, statusText: r.message, message: r.message });

  const u = c.get('user');
  const isAdmin = !!(u && u.role === 'admin');
  const isMine = !!(u && r.row && r.row.user_id === u.id);

  // 持有人可见性
  const mode = await holderMode(c.env);
  let holder = null;
  if (r.row && r.row.holder_email) {
    if (isAdmin || isMine) holder = r.row.holder_email;
    else if (mode === 'full') holder = r.row.holder_email;
    else if (mode === 'masked') holder = maskEmail(r.row.holder_email);
  }

  return ok(c, {
    query: raw,
    label,
    fqdn: r.fqdn || `${label}.${root}`,
    found: !!r.exists,
    exists: !!r.exists,
    available: r.available,
    status: r.status,
    statusText: STATUS_TEXT[r.status] || r.status,
    message: r.message,
    registeredAt: r.row?.created_at || null,
    recordCount: r.row?.record_count || 0,
    reason: r.row?.reason || '',
    holder,
    mine: isMine,
    canApply: r.available,
    reclaimable: !!r.reclaimable,
    rootDomain: root,
    ...(await (async () => {
      // 未登录时给出价格，登录后附带自己的余额
      const rules = await pointRules(c.env);
      const { cost, short } = domainCost(
        label,
        { domainCost: rules.domainCost, shortCost: rules.shortCost, shortLen: rules.shortLen },
        isAdmin
      );
      const pts = u && !isAdmin ? await ensurePoints(c.env.DB, u.id, rules) : null;
      return {
        cost: isAdmin ? 0 : cost,
        short,
        points: pts === null ? null : pts,
        unlimited: isAdmin,
        enough: isAdmin || pts === null || pts < 0 || pts >= cost,
        needLogin: !u,
      };
    })()),
  });
};
app.get('/whois', whoisHandler);

/* ---------------- Z.109 · 公开 WHOIS API（无需 key、可跨域、只读） ----------------
   /api/public/whois 是给第三方站点的标准端点：复用上面同一个 whoisHandler，
   数据逐字来自本站 /api/whois（本站子域名 / 合作方后缀 / 外部 RDAP·DNSHE），
   不另写一套查询逻辑，也不新编字段。与 /api/whois 的差别只有三层包装：
     · 去掉 success 壳，失败统一为 { error, message } + 对应 HTTP 状态
     · 补 api / endpoint / base / timestamp 元数据，方便第三方识别与排障
     · format=text 返回纯文本 WHOIS 风格（只拼真实字段，不补猜测值）
   跨域由 index.ts 的 publicCors 负责；不带 Allow-Credentials，持有人仍按
   whois_holder 的 masked / none / full 脱敏。 */
function whoisText(d: any, raw: string): string {
  const lines: string[] = [
    '% Noxc Public WHOIS API v1',
    '% Endpoint: /api/public/whois',
    '% Query: ' + raw,
    '% Source: ' + String(d.source || d.externalLabel || 'noxc'),
    '',
  ];
  const put = (k: string, v: any) => {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return;
    lines.push(k + ': ' + (Array.isArray(v) ? v.join(', ') : String(v)));
  };
  put('Domain Name', d.fqdn || d.domain || d.query || raw);
  put('Status', d.statusText || d.status || (d.registered === true ? '已注册'
    : d.registered === false ? '可注册' : (d.available ? '可注册' : '')));
  put('Registered', typeof d.registered === 'boolean' ? (d.registered ? 'yes' : 'no') : null);
  put('Available', typeof d.available === 'boolean' ? (d.available ? 'yes' : 'no') : null);
  put('Registrar', d.partnerName || d.registry || '');
  put('Created', d.createdAt || (d.registeredAt ? new Date(Number(d.registeredAt)).toISOString() : ''));
  put('Holder', d.holder || '');
  put('Name Server', d.nameservers || d.status);
  put('Root Domain', d.rootDomain || d.domainRoot || '');
  put('DNS Records', typeof d.recordCount === 'number' ? d.recordCount : null);
  if (d.rawWhois) lines.push('', 'Raw WHOIS:', String(d.rawWhois));
  const err = d.error || d.message;
  if (err) lines.push('', 'Error: ' + String(err));
  if (Array.isArray(d.externalLinks)) {
    lines.push('', 'Links:');
    for (const l of d.externalLinks) lines.push('  ' + String(l.name) + ' ' + String(l.url));
  }
  return lines.join('\n') + '\n';
}

app.get('/public/whois', async (c) => {
  const raw = String(c.req.query('name') || c.req.query('domain') || c.req.query('q') || c.req.query('fqdn') || '').trim();
  const format = String(c.req.query('format') || 'json').trim().toLowerCase();
  const res: any = await whoisHandler(c);
  const body: any = await res.json().catch(() => ({}));
  const base = new URL(c.req.url).origin;
  const meta = {
    api: 'noxc-public-whois-v1',
    endpoint: '/api/public/whois',
    base,
    timestamp: new Date().toISOString(),
    queriedAt: Date.now(),
  };
  const common = {
    'Cache-Control': 'no-store',
    'X-Whois-Api': 'noxc-public-whois-v1',
  };
  if (format === 'text' || format === 'txt') {
    return c.text(whoisText(body, raw), res.status || 200,
      { ...common, 'Content-Type': 'text/plain; charset=utf-8' });
  }
  /* 失败：统一成标准只读 API 的错误形状，HTTP 状态沿用内核判定 */
  if (!body?.success) {
    return c.json({ ...meta, error: body?.message || '查询失败',
      message: body?.message || '查询失败', ...(body?.needApiKey ? {} : {}) },
      res.status || 400, common);
  }
  const { success, ...data } = body;
  return c.json({ ...meta, ...data }, 200, common);
});

/* ---------------- 合作方域名 WHOIS（Zerexa / nic.fj.kg） ----------------
   数据源：对方 GET /api/noxc/domain（NOXC_API.md 里唯一的权威注册详情端点）。
   它强制 email 与所有者一致，本站用 partner_domains 里存的注册发起邮箱代查。

   三道口径：
   · 隐藏闸：站长没打开「显示可注册」时不请求对方、不泄漏接入事实
   · 脱敏：对方返回的 domain.email 是明文所有者邮箱，按 whois_holder 的
     masked / none / full 处理，管理员 / 本人可看全；缓存 key 带模式，
     防止管理员的完整邮箱被公开用户从缓存读到
   · 降级：对方挂了但有本地镜像 → 明确标 mirrorOnly，不冒充权威数据；
     没有本地镜像 → 不猜邮箱、不编状态，引导去对方控制台
*/
async function partnerWhois(c: any, raw: string, proot: string, cfg: any) {
  const st = partnerStatus(cfg);
  const u = c.get('user');
  const isAdmin = !!(u && u.role === 'admin');
  const base = {
    external: true,
    externalLabel: '合作方域名',
    partnerManaged: true,
    partnerName: cfg.partnerName,
    partnerRoot: proot,
    source: 'zerexa-openapi-whois',
    query: raw,
    domain: raw,
    fqdn: raw,
    rootDomain: proot,
    externalLinks: [
      { name: 'Zerexa 控制台', url: cfg.consoleUrl },
      { name: 'ICANN Lookup', url: `https://lookup.icann.org/en/lookup?name=${encodeURIComponent(raw)}` },
    ],
  };

  /* 隐藏时连一次对方请求都不发（与注册 /check /roots 的隐藏闸同一口径） */
  if (!st.visible) {
    return ok(c, {
      ...base,
      partnerHidden: true,
      registered: null,
      available: false,
      error: '该后缀尚未开放注册',
    });
  }

  const mode = await holderMode(c.env);
  const label = raw.endsWith('.' + proot) ? raw.slice(0, -(proot.length + 1)) : '';
  /* 缓存 key 带脱敏模式 + admin 标记，避免越权邮箱串缓存 */
  const cacheKey = `partner:${raw}:${mode}${isAdmin ? ':admin' : ''}`;
  const hit = await getCached(c.env.DB, cacheKey);
  if (hit) return ok(c, { ...base, ...hit, cached: true, cachedAt: hit.cachedAt });

  /* ① 以对方 /openapi.json 为真源：公开只读 WHOIS 端点，不需要 email，
        所以任意 fj.kg / awa.bz 域名都能查（不再限于本站注册过的）。 */
  const pub: any = cfg.whoisLookup
    ? await partnerPublicWhois(c.env, raw, cfg) : { skipped: true };
  /* ② 公开端点没配 / 挂了 → 才回退 /api/noxc/domain 代查（依赖镜像里的 owner_email） */
  const lk: any = (pub.skipped || !pub.ok)
    ? await partnerWhoisLookup(c.env, raw, cfg) : null;

  const isMine = !!(u && lk?.mirror && Number(lk.mirror.user_id) === Number(u.id));
  const maskHolder = (email: any) => {
    const e = String(email || '').trim();
    if (!e) return null;
    if (isAdmin || isMine) return e;
    if (mode === 'none') return null;
    if (mode === 'full') return e;
    return maskEmail(e);
  };

  let data: any;
  if (!pub.skipped && pub.ok) {
    if (pub.rawWhois) {
      /* 对方文档写明「WHOIS 默认文本」：原样展示，不猜注册状态。
         ★ 例外：404 + "No match" 是规范明确定义的「未登记」，保留该判定。 */
      data = {
        registered: pub.registered ?? null,
        available: pub.registered === false,
        authoritative: true,
        mirrorOnly: false,
        rawWhois: String(pub.rawWhois),
        source: 'zerexa-openapi-whois',
      };
      await setCached(c.env.DB, cacheKey, data);
    } else {
      data = {
        registered: pub.registered,
        available: pub.registered === false,
        authoritative: true,
        mirrorOnly: false,
        source: 'zerexa-openapi-whois',
        label,
        domainRoot: proot,
        nameservers: pub.nameservers || [],
        status: pub.status || [],
        createdAt: pub.createdAt || null,
        whoisPrivacy: pub.whoisPrivacy ?? null,
        holder: maskHolder(pub.holder),
        registry: pub.registry || '',
        consoleUrl: String(cfg.consoleUrl || ''),
      };
      if (!isMine) await setCached(c.env.DB, cacheKey, data);   // 本人完整邮箱不入共享缓存
    }
  } else if (lk?.ok && lk.domain) {
    const d = lk.domain;
    const ts = Number(d.created_at || d.noxc_created_at || 0);
    data = {
      registered: true,
      authoritative: true,
      mirrorOnly: false,
      source: 'zerexa-noxc',
      label: String(d.subdomain || label),
      domainRoot: String(d.domain || proot),
      nameservers: Array.isArray(d.nameservers) ? d.nameservers.map(String) : [],
      status: Array.isArray(d.statuses) ? d.statuses.map(String) : [],
      createdAt: ts ? new Date(ts).toISOString() : null,
      whoisPrivacy: (d.whoisPrivacy ?? d.whois_privacy_enabled ?? null) as boolean | null,
      holder: maskHolder(d.email),
      managedBy: String(d.managedBy || ''),
      manageable: !!d.manageable,
      consoleUrl: String(cfg.consoleUrl || ''),
    };
    if (!isMine) await setCached(c.env.DB, cacheKey, data);
  } else if (lk?.mirror) {
    /* 公开端点不可用、代查也失败但本地有镜像 → 明确标非权威，不冒充成功 */
    const ts = Number(lk.mirror.local_created_at || lk.mirror.mirror_at || 0);
    const stale = await getCachedAny(c.env.DB, cacheKey);
    data = {
      registered: true,
      authoritative: false,
      mirrorOnly: true,
      partnerUnavailable: true,
      partnerCode: String(lk.code || ''),
      source: 'zerexa-noxc',
      label,
      domainRoot: proot,
      nameservers: stale?.nameservers || [],
      status: [String(lk.mirror.local_status || '已注册')],
      createdAt: ts ? new Date(ts).toISOString() : null,
      holder: maskHolder(lk.mirror.owner_email),
      consoleUrl: String(lk.mirror.console_url || cfg.consoleUrl || ''),
      error: lk.code === 'DOMAIN_NOT_FOUND'
        ? '本站有该域名的注册镜像，但 Zerexa 侧查不到；两侧数据可能不同步，请以对方控制台为准'
        : `Zerexa 注册详情暂不可用：${partnerErrorMessage(String(lk.code || ''), String(lk.message || '')) || '请稍后再试'}。以下为本站镜像记录`,
    };
    /* 降级结果不写新鲜缓存，免得对方恢复后还一直显示旧镜像 */
  } else {
    const stale = await getCachedAny(c.env.DB, cacheKey);
    const why = pub.skipped
      ? String(lk?.message || '暂无法查询该合作域名的注册信息')
      : `公开 WHOIS 暂不可用（${pub.message || pub.code || '未知原因'}）${lk?.message ? '；' + lk.message : ''}`;
    data = {
      registered: null,
      authoritative: false,
      partnerCode: String(lk?.code || pub.code || ''),
      error: why,
      stale: stale || null,
    };
  }

  return ok(c, { ...base, ...data });
}

/* ---------------- 外部域名（可查任意域名） ---------------- */
async function externalWhois(c, domain, root) {
  if (!isValidDomain(domain)) return fail(c, '域名格式不正确');

  const dnshe = isDnsheDomain(domain);
  const cacheKey = domain;

  // 命中缓存直接返回（限流时的救命稻草）
  const hit = await getCached(c.env.DB, cacheKey);
  if (hit) {
    return ok(c, {
      external: true,
      externalLabel: EXTERNAL_LABEL,
      source: hit.source || (dnshe ? 'dnshe' : 'rdap'),
      query: domain,
      domain,
      rootDomain: root,
      ...hit,
      externalLinks: externalLinks(domain),
    });
  }

  const r = await lookupExternal(domain, c.env);
  if (!r.ok) {
    // 上游失败时，若有过期缓存也先用着
    const stale = await getCachedAny(c.env.DB, cacheKey);
    return ok(c, {
      external: true,
      externalLabel: EXTERNAL_LABEL,
      source: r.source,
      query: domain,
      domain,
      rootDomain: root,
      registered: null,
      error: r.error,
      rateLimited: !!r.rateLimited,
      stale: stale || null,
      externalLinks: externalLinks(domain),
    });
  }

  // 托管服务商识别：查 CNAME 指向，命中已知平台或自定义面板则展示
  let panel = null;
  try { panel = await customPanel(c.env); } catch { /* 忽略 */ }
  let host = { hosting: null, cname: null, source: 'none' };
  try { host = await detectHosting(domain, panel); } catch { /* 探测失败不阻断查询 */ }

  // 托管说明 + 滥用举报渠道（仿 DNSHE 公共域名说明页）
  const abuse = await abuseInfo(c.env);
  const enriched = {
    ...r,
    hosting: host.hosting,
    cname: host.cname,
    hostingSource: host.source,
    abuse: host.hosting ? { ...abuse, hosting: host.hosting } : abuse,
  };
  await setCached(c.env.DB, cacheKey, enriched);
  return ok(c, {
    external: true,
    externalLabel: EXTERNAL_LABEL,
    source: r.source,
    query: domain,
    domain,
    rootDomain: root,
    ...enriched,
    externalLinks: externalLinks(domain),
  });
}

/** 滥用举报渠道：后台「站点设置」可配置 */
async function abuseInfo(env) {
  let email = String(env.ABUSE_EMAIL || '').trim();
  let url = String(env.ABUSE_REPORT_URL || '').trim();
  if (!email) {
    try {
      const rows = await env.DB
        .prepare("SELECT key, value FROM settings WHERE key IN ('abuse_email','abuse_report_url')")
        .all();
      const m = Object.fromEntries((rows?.results || []).map((x) => [x.key, String(x.value || '').trim()]));
      email = m.abuse_email || '';
      url = m.abuse_report_url || '';
    } catch { /* 忽略 */ }
  }
  return { email: email || '', url: url || '' };
}

/**
 * 第三方查询站直达链接
 * DNSHE 托管服务主域是 dnshe.org；在其注册分发出来的域名后缀才是 .com。
 * 因此对外入口统一指向 .org（API / NS 等技术端点仍沿用官方 .com 地址）。
 */
function externalLinks(domain) {
  const d = encodeURIComponent(domain);
  return [
    { name: 'whois.dnshe.org', url: `https://whois.dnshe.org/?domain=${d}` },
    { name: 'ICANN Lookup', url: `https://lookup.icann.org/en/lookup?name=${d}` },
  ];
}

export default app;
