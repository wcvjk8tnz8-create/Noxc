import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import { validateLabel } from '../lib/records.js';
import { reservedLabelsOf } from '../lib/reserved.js';
import { nlOfferOf, freeRegistrationRoot } from '../lib/reservedNl.js';
import { cfDelete, cfErrorMessage } from '../lib/cf.js';
import { UNLIMITED_POINTS, ensurePoints, addPoints, domainCost, isPointsInsufficient } from '../lib/points.js';
import { pointRules } from './points.js';
import { singleCharRegBlocked, SINGLE_CHAR_BLOCK_MESSAGE } from '../lib/singleChar.js';
import { expiryRules, computeExpiry, expiryState, renewExpiry, migrateLegacyPerpetual, ensureExpiryColumns } from '../lib/expiry.js';
import { defaultRoot, isAllowedRoot, listRoots } from '../lib/roots.js';
/* 合作方深度接入：隐藏闸 / 对方可用性 / 代注册 / 本地镜像 */
import {
  partnerVisibleRoots, isConfiguredPartnerRoot, partnerQuotaCheck, partnerCreate,
  partnerCheckSubdomain, loadPartnerConfig,
  partnerDeleteDomain, partnerDomainInfo,
  markPartnerDomain, ensurePartnerTables,
} from '../lib/partnerApi.js';
import { rootRegLimitOf, userRootRegCount, bumpRootRegCount } from '../lib/rootLimits.js';
import { applyGate, isRootApplyPaused, rootApplyMessage } from '../lib/applyGate.js';
import { aiReviewDetailed } from '../lib/aiReview.js';
import { dnsPauseConfig, dnsPauseFields } from '../lib/dnsPause.js';
import { ensureAiColumns, queueAiBatch } from '../lib/aiBatch.js';
import { captchaEnabled, consumePass } from '../lib/captcha.js';
import { ensureShowcaseColumns, cleanShowcaseInput } from '../lib/showcase.js';
import { ensureShowcaseReward } from '../lib/showcaseReward.js';
import { resolveDiscountCode, consumeDiscountCode, rollbackDiscountCode, normCode } from '../lib/discountCode.js';
import {
  poolForShort, POOL_SHORT, POOL_NORMAL, POOL_LABEL,
  ensurePoolSchema, getShortPoints, addPoolPoints,
} from '../lib/pointPools.js';

const app = new Hono();

// 取一条子域名并校验归属（管理员可跨用户操作）
export async function loadSubdomain(c, id, { admin = false } = {}) {
  const row = await c.env.DB.prepare('SELECT * FROM subdomains WHERE id = ?').bind(id).first();
  if (!row) return { error: '子域名不存在' };
  const u = c.get('user');
  if (!admin && row.user_id !== u.id) return { error: '无权操作该子域名' };
  return { row };
}

/**
 * 查询某个名称的可用性，返回详细信息。
 * 关键：结果必须与「真正提交申请」时的判定一致，否则会出现
 * “页面显示可注册、点申请却说已被注册”的不一致。
 */
export async function lookupLabel(c, rawLabel, rootOverride) {
  const v = validateLabel(rawLabel);
  if (!v.ok) return { ok: false, fqdn: '', available: false, message: v.error };

  // 多根域名：未指定时用默认根域名
  const root = String(rootOverride || defaultRoot(c.env)).toLowerCase().replace(/\.+$/, '');
  const fqdn = `${v.label}.${root}`;
  const u = c.get('user');
  const isAdmin = !!(u && u.role === 'admin');
  const myId = u ? u.id : null;

  const row = await c.env.DB.prepare(
    `SELECT s.id, s.label, s.fqdn, s.status, s.user_id, s.created_at, s.reason,
            (SELECT COUNT(*) FROM dns_records r WHERE r.subdomain_id = s.id) AS record_count,
            u.email AS holder_email
     FROM subdomains s LEFT JOIN users u ON u.id = s.user_id
     WHERE s.fqdn = ?`
  )
    .bind(fqdn)
    .first();

  // 与 /check、真正提交、/api/whois 共用同一份名单：
  // 代码基线 + 环境变量（追加）+ 后台「额外保留域名」（追加）
  const isReserved = (await reservedLabelsOf(c.env)).has(v.label);

  // 每个分支都带上 isReserved：提交申请直接复用，不再查第二次名单，
  // 也避免两处解析在极端时序下得出不同结论。
  // 1) 已存在且不是「被驳回」→ 占用
  if (row && row.status !== 'rejected') {
    return {
      ok: true, fqdn, available: false, message: '该子域名已被注册', isReserved,
      status: row.status, exists: true, row, isAdmin, isMine: myId && row.user_id === myId,
    };
  }
  /* Z.127 · 被驳回的名字必须释放：不再区分本人/管理员，任何人都能注册。
     存量 rejected 行标 reclaimable，提交时由 createDomainCore 真正删除
     （含 DNS）；bootstrap 另有一次整批 sweep。旧实现只放行本人，
     别人一律被判占用且提示原申请人正在处理，名字被永久锁死。 */
  if (row && row.status === 'rejected') {
    return {
      ok: true, fqdn, available: true,
      message: '该名称此前申请被驳回，现已释放，可重新申请', isReserved,
      status: 'rejected', exists: true, row, isAdmin,
      isMine: myId && row.user_id === myId, reclaimable: true,
    };
  }
  // 3) 保留域名
  if (isReserved && !isAdmin) {
    return { ok: true, fqdn, available: false, message: '该名称为系统保留，不可申请', status: 'reserved', exists: false, isAdmin, isReserved };
  }
  return {
    ok: true, fqdn, available: true, isReserved,
    message: isReserved ? '保留域名 · 管理员可用' : '可以注册',
    status: 'available', exists: false, isAdmin,
  };
}

// 可用性检查 · 单一真源：网页 /check 与开放 API /v1/check 共用同一份判定，
// 避免「第三方站点查询说可注册、真下单却被拒」。
export async function checkLabelFor(c, u, rawLabel, rawRoot, rawDc) {
  /* ★ 合作方后缀：接口没做完 / 没测通时完全不可注册，也不出现在后缀菜单。
     可见之后还要实时问对方一次可用性 —— 本地只存镜像，对方已注册的名字
     本地表里根本没有，不能只看 lookupLabel 就说「可注册」。 */
  const qRoot0 = String(rawRoot || '').trim().toLowerCase().replace(/\.+$/, '');
  /* Z.122：/check 与真正提交共用同一份禁令，避免「显示可注册、提交才失败」。 */
  const scBlocked = await singleCharRegBlocked(c.env, rawLabel);
  const visiblePartner = (await partnerVisibleRoots(c.env)).includes(qRoot0);
  const hiddenPartner = !visiblePartner && !!qRoot0 && await isConfiguredPartnerRoot(c.env, qRoot0);
  let partnerAvail = true;
  let partnerMsg = '';
  let partnerQuota: any = null;
  if (visiblePartner) {
    /* ★ 2026-12-10 按真实 openapi.json 校正：对方**有**公开查名接口
       GET /api/check-subdomain?subdomain=&domain=（x-audience: public），
       不需要登录、不需要 email。/check 阶段就能判名字是否被对方占用，
       不用等提交时 409 DOMAIN_TAKEN。未登录的公开首页查询同样生效。 */
    const pcfg = await loadPartnerConfig(c.env);
    const pc: any = await partnerCheckSubdomain(c.env, String(rawLabel || '').trim().toLowerCase(), qRoot0, pcfg);
    if (pc.ok && !pc.available) {
      partnerAvail = false;
      partnerMsg = `该名称在 Zerexa 已被注册（${pc.fqdn || ''}）`;
    } else if (!pc.ok && !pc.skipped) {
      /* 查名端点挂了不硬判可注册，但也不冒充成功：交给提交时的对方校验兜底 */
      partnerMsg = `合作方查名暂不可用（${pc.message}），提交时以对方结果为准`;
    }
    /* 额度预检仍需登录（要带用户邮箱），与公开查名分开 */
    if (u && u.email) {
      const pq = await partnerQuotaCheck(c.env, String(u.email), qRoot0);
      if (!pq.canRegister && !pq.unavailable) {
        partnerAvail = false;
        partnerMsg = pq.message || partnerMsg;
      } else if (pq.unavailable) {
        /* Z.120 · NodeLoc 反馈「不管输入什么都显示域名不可用」：合作方额度
           预检接口一抖（限流/超时/未就绪）就被当成额度不足，整个后缀所有
           前缀全变红。这里与查名端点同口径 —— 拿不到结果不硬判可注册，
           交给提交时的对方校验兜底，只在页面上给一句软提示。 */
        partnerMsg = `合作方额度预检暂不可用（${pq.message}），提交时以对方结果为准`;
      }
      partnerQuota = {
        canRegister: pq.canRegister,
        banned: pq.banned,
        code: pq.code,
        accountExists: pq.accountExists,
        willCreateAccount: pq.willCreateAccount,
        accountStatus: pq.accountStatus,
        quotaType: pq.quota?.type || '',
        remaining: pq.quota?.remaining ?? null,
        nameCheck: pc.skipped ? 'notConfigured' : (pc.ok ? (pc.available ? 'available' : 'taken') : 'unavailable'),
      };
    } else {
      partnerQuota = {
        needLogin: true,
        nameCheck: pc.skipped ? 'notConfigured' : (pc.ok ? (pc.available ? 'available' : 'taken') : 'unavailable'),
      };
    }
  }
  const r = await lookupLabel(c, rawLabel, rawRoot);
  const isAdmin = !!(u && u.role === 'admin');
  const rules = await pointRules(c.env);
  const label = String(rawLabel || '').toLowerCase();
  const { cost, short, rootOverride } = domainCost(
    label,
    { domainCost: rules.domainCost, shortCost: rules.shortCost, shortLen: rules.shortLen, rootCosts: rules.rootCosts },
    isAdmin,
    String(rawRoot || '')
  );
  /* ★ 积分池隔离：单字域名只认 short 池，正常域名只认 normal 池。
     rootOverride 只覆盖价格，不改变池（a.xxx 即使 0 分仍归 short 池）。
     /check 只返回「本次对应的那一池」余额，不额外读另一池，避免多一次 D1。 */
  const pool = poolForShort(short);
  await ensurePoolSchema(c.env.DB);
  let points = UNLIMITED_POINTS;
  if (u && !isAdmin) {
    points = pool === POOL_SHORT
      ? await getShortPoints(c.env.DB, u.id, rules.shortInitial)
      : await ensurePoints(c.env.DB, u.id, rules);
  }
  /* DC 积分优惠码只属于 normal 池：单字域名不得用普通券抵扣单字积分，
     否则两池会串味。这里只读预览，不消耗券、不把域名判成不可注册。 */
  // rawDc 由调用方传入（网页取 query、开放 API 取 query）
  const dc = u && !isAdmin && pool === POOL_NORMAL
    ? await resolveDiscountCode(c.env.DB, rawDc, u.id, cost)
    : {
        row: null, discount: 0, payable: isAdmin ? 0 : cost, code: '',
        reason: pool === POOL_SHORT ? '单字域名使用独立的单字积分，积分优惠码不适用' : '',
      };
  const payable = isAdmin ? 0 : dc.payable;
  const gate = await applyGate(c.env);
  const qRoot = String(rawRoot || '').trim().toLowerCase().replace(/\.+$/, '');
  const rootPaused = isRootApplyPaused(gate, qRoot) && !isAdmin;
  /* ★ 指定根域名用 NL 注册：把当前查询的后缀传进报价，
     命中站长指定的后缀时整条后缀按 20 NL（≈60 积分）走收银台，
     其它后缀不受影响。/check、普通申请拦截、下单三处口径一致。 */
  const offerRoot = qRoot || defaultRoot(c.env);
  /* Z.106：本站自有后缀免费 + 自动审核，前端据此显示「免费即时开通」，
     不再显示积分消耗 / NL 兑换卡。
     Z.111：合作后缀单独限时免费窗口内也走这条分支（只有 fj.kg、
     截止 12/25 23:59 UTC），窗口结束自动恢复 NL 兑换卡。 */
  const freeReg = !isAdmin && !hiddenPartner
    && await freeRegistrationRoot(c.env, offerRoot);
  const nlOffer = !isAdmin && r.ok
    ? await nlOfferOf(c.env, label, !!r.isReserved, !!r.available, offerRoot)
    : null;
  return {
    available: hiddenPartner ? false : (r.available && partnerAvail && !scBlocked),
    singleCharBlocked: !!scBlocked,
    applyPaused: (gate.paused || rootPaused || hiddenPartner) && !isAdmin,
    applyPausedMessage: rootPaused ? rootApplyMessage(qRoot, gate.message) : gate.message,
    rootApplyPaused: rootPaused,
    root: qRoot,
    message: hiddenPartner ? `根域名 ${qRoot} 尚未开放注册（合作方接口联调中）`
      : scBlocked ? SINGLE_CHAR_BLOCK_MESSAGE
        : !partnerAvail ? `合作方：${partnerMsg || '该名称不可注册'}`
          : (partnerMsg ? `${r.message}（${partnerMsg}）` : r.message),
    partnerNote: partnerAvail && partnerMsg ? partnerMsg : '',
    partnerHidden: !!hiddenPartner,
    partnerManaged: visiblePartner,
    partnerQuota,
    fqdn: r.fqdn,
    status: r.status,
    cost: isAdmin || freeReg ? 0 : cost,
    freeMode: !!freeReg,
    short,
    rootOverride: !!rootOverride,
    pool,
    poolLabel: POOL_LABEL[pool],
    points,
    discountApplicable: pool === POOL_NORMAL,
    isAdmin: !!isAdmin,
    unlimited: isAdmin || u === null ? isAdmin : false,
    pay: isAdmin || freeReg ? 0 : payable,
    discount: dc.discount,
    discountCode: dc.code,
    discountReason: dc.reason,
    discountValid: !!dc.row,
    enough: isAdmin || !u || freeReg || points < 0 || points >= payable,
    /* ★ NL 指定域名：不再只服务系统保留名。后台价格表写了 `abc=20`，
       注册页输入 abc 就会拿到 20 NL（≈60 积分，按 1:3）的报价；
       保留名仍按默认价走。/check 与下单、查单确认共用 nlOfferOf，
       页面显示多少就扣多少。管理员不弹兑换。 */
    nlReserve: nlOffer,
    // 专售标记：前端只给 NL 兑换按钮，不显示「提交注册」
    nlOnly: !hiddenPartner && !!(nlOffer && nlOffer.enabled && nlOffer.exclusive),
  };
}

app.get('/check', async (c) => {
  const u = c.get('user');
  return ok(c, await checkLabelFor(
    c, u, c.req.query('label'), c.req.query('root'), c.req.query('discountCode')));
});

// 计入配额的状态：被驳回（rejected）不占额度
export const QUOTA_STATUSES = "('pending','approved','suspended')";

// 我的子域名列表（同时兼容 /api/subdomains 与 /api/subdomains/）
export async function listMineData(c) {
  const u = c.get('user');
  await ensurePartnerTables(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT s.*, (SELECT COUNT(*) FROM dns_records r WHERE r.subdomain_id = s.id) AS record_count,
            (SELECT p.partner_fqdn FROM partner_domains p WHERE p.subdomain_id = s.id) AS partner_fqdn,
            (SELECT p.console_url FROM partner_domains p WHERE p.subdomain_id = s.id) AS partner_console_url,
            (SELECT p.partner_name FROM partner_domains p WHERE p.subdomain_id = s.id) AS partner_name
     FROM subdomains s WHERE s.user_id = ?
     ORDER BY (s.status = 'rejected'), s.created_at DESC`
  )
    .bind(u.id)
    .all();
  // 被驳回的不计入已用额度
  const used = results.filter((s) => s.status !== 'rejected').length;
  const rejected = results.length - used;

  // 一次性迁移：迁移前已注册的域名设为永久（不追溯 1 年有效期）
  await ensureExpiryColumns(c.env);
  await migrateLegacyPerpetual(c.env);
  const rules = await expiryRules(c.env);
  const pauseCfg = await dnsPauseConfig(c.env);
  const pending = await c.env.DB
    .prepare("SELECT id, fqdn FROM subdomains WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
    .bind(u.id)
    .first();

  /* Z.76 · 「开通中」：用 NL 付款确认了、但域名还没真正开通的兑换单
     （合作方注册失败 / 写入冲突等）在「我的域名」里显示成一行 status='provisioning'，
     前端把操作按钮换成「自助补发」。数据直接从 nodeloc_energy_orders 派生，
     不新增表、也不伪造 subdomains 行；已退款 / 已开通的不算。 */
  const have = new Set(results.map((s: any) => String(s.fqdn || '').toLowerCase()));
  const provisioning: any[] = [];
  try {
    const ord: any = await c.env.DB.prepare(
      `SELECT order_id, target_fqdn, target_label, target_root, amount, status, detail, created_at, updated_at
       FROM nodeloc_energy_orders
       WHERE user_id = ? AND kind = 'reserved' AND target_fqdn IS NOT NULL AND target_fqdn <> ''
         AND status IN ('failed', 'redeeming', 'completed')
       ORDER BY created_at DESC LIMIT 20`
    ).bind(u.id).all();
    for (const o of ord.results || []) {
      const fq = String((o as any).target_fqdn || '').toLowerCase();
      if (!fq || have.has(fq)) continue;
      const detail = String((o as any).detail || '');
      if (/refund:(manual|done)/.test(detail)) continue;     // 已退回 NL 的不再显示
      have.add(fq);
      const row = {
        id: 0,
        label: (o as any).target_label || fq.split('.')[0],
        root_domain: (o as any).target_root || '',
        fqdn: (o as any).target_fqdn,
        user_id: u.id,
        status: 'provisioning',
        note: '', reason: '',
        expires_at: null, renewed_at: null, perpetual: 0,
        created_at: Number((o as any).created_at || 0),
        updated_at: Number((o as any).updated_at || 0),
        reviewed_at: null, reviewed_by: null,
        record_count: 0, partner_fqdn: null, partner_console_url: null, partner_name: '',
        partnerManaged: false,
        countsTowardQuota: false,
        expiry: {},
        provisionOrderId: String((o as any).order_id || ''),
        provisionAmount: Number((o as any).amount || 0),
        provisionState: String((o as any).status || 'failed'),
      };
      provisioning.unshift({
        ...row,
        ...dnsPauseFields(row.root_domain || row.fqdn, pauseCfg),
      });
    }
  } catch { /* 订单表还没建：老库没有兑换单，直接跳过 */ }

  return {
    items: [
      ...provisioning,
      ...results.map((s) => ({
        ...s,
        partnerManaged: !!s.partner_fqdn,
        /* 暂停解析只是展示状态，status 仍是 approved：统计/续期/配额不受影响 */
        ...dnsPauseFields(s.root_domain || s.fqdn, pauseCfg),
        countsTowardQuota: s.status !== 'rejected',
        expiry: expiryState(s, { renewWindowDays: rules.renewWindowDays }),
      })),
    ],
    migrationNotice: pauseCfg.roots.length ? pauseCfg.notice : '',
    dnsPausedRoots: pauseCfg.roots,
    quota: u.quota,
    quotaUnlimited: !!u.quotaUnlimited,
    used,
    rejected,
    // 单域名队列：前端据此禁用申请入口
    pendingApplication: pending ? { id: pending.id, fqdn: pending.fqdn } : null,
    validDays: rules.validDays,
    renewWindowDays: rules.renewWindowDays,
  };
}

const listMine = async (c) => ok(c, await listMineData(c));

app.get('/', listMine);
/* 旧前端缓存会请求 /api/subdomains/mine?limit=200；这条必须在 /:id 之前注册，
   否则 mine 被当成域名 id 查库 → 404「子域名不存在」，待审申请永远读不到。 */
app.get('/mine', listMine);

// 申请子域名
export const createDomainCore = async (c, u, body, opts: any = {}) => {
  /* 网页注册与「第三方站点用 API key 代注册」共用这一份判定：
     暂停 / NL 专售 / 占用 / 配额 / 单域名队列 / 后缀次数 / 积分池 /
     AI 审核 / 有效期 / 审计，一个都不绕过。opts.skipCaptcha 只给开放 API，
     因为第三方站点服务器没法过本站滑块验证（滑块不是 API 的鉴权手段）。 */
  await ensureExpiryColumns(c.env);
  // 旧库补齐 AI 批量审核用的列；失败也不影响申请（退分会回退查积分流水）
  await ensureAiColumns(c.env);

  /* 后台可暂停新申请（维护 / 防滥用）。管理员自建不受限：
     管理员是「开通」而非「申请」，停掉它会连后台都无法补发域名。 */
  const gate = await applyGate(c.env);
  if (gate.paused && u.role !== 'admin') return fail(c, gate.message, 403, { applyPaused: true });

  const { label, note, root: rootReq, captchaToken, discountCode } = body || {};
  const isAdmin = u.role === 'admin';
  /* ★ NL 收银台已确认到账后的开通旁路：跳过滑块、跳过积分扣费、
     跳过「必须走 NL」拦截，但**保留** quota / 占用 / AI / partnerCreate /
     镜像标记 / 审计。settle() 用它把合作域名真正注册到 Zerexa，
     而不是只在本地插一条没有 DNS 的空记录。 */
  const paidNl = !!opts.paidNl;

  /* 滑块验证：管理员「开通」不拦，普通用户必须先拿到一次性 passToken。
     放在 label 校验之前 —— 未通过验证不给探测名称是否可用的机会。
     与 /api/config、/captcha 共用同一份开关判定，关掉即全链路放行。 */
  if (!paidNl && !opts.skipCaptcha && !isAdmin && (await captchaEnabled(c.env))) {
    if (!(await consumePass(c.env, captchaToken, u.id))) {
      return fail(c, '请先完成滑块验证', 403, { captchaRequired: true });
    }
  }

  const v = validateLabel(label);
  if (!v.ok) return fail(c, v.error);
  /* Z.122 · 从现在开始禁止注册单字符域名。放在所有报价 / 积分 / AI 审核之前：
     拦下就不产生任何扣费、送审或合作方代注册。管理员自建与已付款 NL 兑换单
     按口径豁免；网页、开放 API、合作方 B2B 通道一律走这里，无旁路。 */
  if (!isAdmin && !paidNl && await singleCharRegBlocked(c.env, v.label)) {
    return fail(c, SINGLE_CHAR_BLOCK_MESSAGE, 403, { singleCharBlocked: true });
  }

  // 与 /check、/api/whois 使用同一套判定，避免「显示可注册、提交却说已注册」
  // 根域名：body.root 指定或取默认；非法则报错（提前声明，下面多处复用）
  const reqRoot = String(rootReq || defaultRoot(c.env)).toLowerCase().replace(/\.+$/, '');
  /* Z.106 · 本站自有后缀免费 + 自动审核。
     Z.111 · 合作后缀单独限时免费窗口：窗口内 fj.kg 同样走免费分支，
     窗口结束立刻恢复 NL 收银台（不写库、不需定时任务）。
     管理员自建 / NL 已付款旁路不参与（各自有自己的口径）。 */
  const freeReg = !isAdmin && !paidNl && await freeRegistrationRoot(c.env, reqRoot);
  const visiblePartner = (await partnerVisibleRoots(c.env)).includes(reqRoot);
  const hiddenPartner = !visiblePartner && await isConfiguredPartnerRoot(c.env, reqRoot);
  if (hiddenPartner)
    return fail(c, `根域名 ${reqRoot} 尚未开放注册（合作方接口联调中）`, 403,
      { partnerHidden: true, root: reqRoot });
  if (rootReq && !isAllowedRoot(c.env, reqRoot) && !visiblePartner)
    return fail(c, `根域名 ${reqRoot} 未配置，可选：${listRoots(c.env).map((r) => r.domain).join('、')}`);

  /* 按后缀单独暂停新申请：只拦「新建」这一个动作，已注册域名的
     DNS / 续期 / 转移 / 展示全部不变；其它后缀照常开放。
     管理员是「开通」而非「申请」，不拦（否则后台无法补发域名）。
     放在配额/积分校验之前，避免拦下却已经扣了分。 */
  if (isRootApplyPaused(gate, reqRoot) && u.role !== 'admin') {
    return fail(c, rootApplyMessage(reqRoot, gate.message), 403, {
      applyPaused: true, rootApplyPaused: true, root: reqRoot,
    });
  }

  const lk = await lookupLabel(c, v.label, reqRoot);
  if (!lk.ok) return fail(c, lk.message);
  /* Z.121 ·「api key 有时候 failed to create domain」的放大链：
     调用方在 AI 网关慢 / 自己超时后重试，服务端其实已经把域名写进库了。
     重试时 lookupLabel 先判「该子域名已被注册」(409)，原来的
     「单域名队列」幂等分支根本走不到 —— 越重试越像 failed。
     在占用判定之前给 API 通道一条同名本人 pending 的 200 幂等返回。 */
  if (opts.source === 'api' && !lk.available && lk.row
      && String(lk.row.status) === 'pending' && lk.isMine) {
    return ok(c, {
      id: lk.row.id, fqdn: lk.row.fqdn, status: 'pending',
      idempotent: true, created: false, aiQueued: queueAiBatch(c, 'api-retry'),
    });
  }
  /* ★ NL 专售：后台「指定域名」列出的名称必须走 NodeLoc 收银台，
     否则用户能用普通积分 / 免费渠道绕过站长定的 NL 价格。
     放在占用校验之前，提示更明确；管理员自建不受限。 */
  if (!isAdmin && !paidNl && !freeReg) {
    const nl = await nlOfferOf(c.env, v.label, !!lk.isReserved, !!lk.available, reqRoot);
    /* ★ 取消积分制度（2026-12-13）：全站 NL 统一价启用时，普通申请 /
       免费后缀 / 优惠码 / 用户 API key 一律不得拿走域名，只能走 NodeLoc
       收银台。放在积分余额、DC 抵扣、AI 审核之前 —— 报价链路万一异常
       （enabled=false）也拦得住，绝不静默退回积分支付。
       唯一豁免是合作方站长的 B2B 代注册接口（opts.source='partner-api'）：
       那是「我方上架后缀给 zerexa」的对端通道，用专用无限额服务账号，
       本来就不扣积分、不走本站收银台，不属于用户注册。 */
    const partnerApiSource = opts.source === 'partner-api';
    if (nl.flatMode && !partnerApiSource) {
      return fail(c,
        `本站域名统一使用 NL 支付：请在注册页点「用 ${nl.price} NL 兑换」前往 NodeLoc 收银台（积分 / 免费 / 优惠码已停用）`,
        409, { nlRequired: true, nlPrice: nl.price, flatRequired: true });
    }
    /* 同一条 B2B 豁免也要覆盖旧的「逐名/指定后缀专售」分支，否则 zerexa
       站长调 /api/partner/v1/domains 上架本站后缀时会被要求去用 NL 兑换。 */
    if (nl.enabled && nl.exclusive && !partnerApiSource) {
      return fail(c,
        `该域名需使用 ${nl.price} NL（≈${nl.pointsEquivalent} 积分）兑换，请在注册页点「用 NL 兑换」`,
        409, { nlRequired: true, nlPrice: nl.price, pointsEquivalent: nl.pointsEquivalent });
    }
    /* 双保险：合作后缀一律必须走 NL 收银台。万一报价链路异常没给出
       exclusive，也不能让用户用积分 / 免费 / 优惠码把域名拿走。 */
    /* Z.111：免费窗口内的合作后缀不走 NL 收银台，由上面的 freeReg 分支
       直接用免费通道开通；窗口结束后这条双保险原样生效。 */
    if (visiblePartner && !freeReg) {
      return fail(c,
        `合作方域名必须使用 NodeLoc 能量收银台兑换（${nl.price || nl.partnerPrice || 100} NL / 个），请在注册页点「用 NL 兑换」`,
        409, { nlRequired: true, nlPrice: nl.price || nl.partnerPrice || 100, partnerRequired: true });
    }
  }
  if (!lk.available) return fail(c, lk.message, 409);
  // 直接复用 lookupLabel 的判定：一次申请只查一次名单，审计与返回值不再另算
  const isReserved = !!lk.isReserved;

  /* Z.127：被驳回同名记录一律回收（含别人来注册），让出 fqdn 唯一约束 */
  const dup = lk.reclaimable && lk.row ? lk.row : null;

  /* 单域名队列：同一时间只能有一个待审核申请。
     管理员申请是即时开通（不产生 pending），因此不受此限制。 */
  if (!isAdmin) {
    const pending = await c.env.DB.prepare(
      "SELECT id, fqdn, created_at FROM subdomains WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
    )
      .bind(u.id)
      .first();
    if (pending) {
      /* Z.121：调用方在上一次请求超时后重试，其实第一次已经写入了 pending。
         同名重试不该再回 409「已有一个待审核申请」，否则越重试越像
         "failed to create domain"。返回同一条申请的 200 幂等响应；
         不同名仍按原规则拦，单域名队列语义不破。 */
      if (opts.source === 'api'
          && String(pending.fqdn || '').toLowerCase() === `${v.label}.${reqRoot}`) {
        return ok(c, {
          id: pending.id, fqdn: pending.fqdn, status: 'pending',
          idempotent: true, created: false, aiQueued: queueAiBatch(c, 'api-retry'),
        });
      }
      return fail(
        c,
        `你已有一个待审核的申请（${pending.fqdn}），同一时间只能申请一个域名。请等待审核完成，或被驳回后再申请。`,
        409,
        { pendingId: pending.id, pendingFqdn: pending.fqdn }
      );
    }
  }

  // 配额检查（被驳回的不计入），必须在清理旧记录之前，避免校验失败却已删数据
  const used = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status IN ${QUOTA_STATUSES}`
  )
    .bind(u.id)
    .first();
  // 管理员（或 quota 为 -1 的用户）不受配额限制
  if (u.quota >= 0 && (used?.n || 0) >= u.quota)
    return fail(c, `已达上限，每个账号最多持有 ${u.quota} 个子域名`);

  /* 按根域名限制「每个账号能注册几次」（后台「站点设置」里逐个后缀配置）。
     口径：独立累计表，释放域名不退还次数；从功能启用后开始计，不回溯历史，
     所以已注册用户的已有域名一个都不动。管理员是「开通」不是申请，不受限。
     被驳回视为未受理，不计数；校验放在扣积分之前，避免拦下却已扣分。 */
  const rootLimit = await rootRegLimitOf(c.env, reqRoot);
  if (!isAdmin && rootLimit !== null && rootLimit >= 0) {
    const regCount = await userRootRegCount(c.env.DB, u.id, reqRoot);
    if (regCount >= rootLimit) {
      return fail(c,
        `该后缀每人最多注册 ${rootLimit} 次，你已注册 ${regCount} 次（释放域名不退还次数）`,
        403,
        { rootRegLimited: true, root: reqRoot, limit: rootLimit, used: regCount });
    }
  }

  // 积分校验：普通域名一个价，单字域名更贵；可按根域名覆盖（含 0 免费）；管理员不消耗
  const rules = await pointRules(c.env);
  const { cost, short, rootOverride } = domainCost(
    v.label,
    { domainCost: rules.domainCost, shortCost: rules.shortCost, shortLen: rules.shortLen, rootCosts: rules.rootCosts },
    isAdmin,
    reqRoot
  );
  /* ★ 积分池隔离：单字域名只从 short 池扣，正常域名只从 normal 池扣。
     DC 码属于 normal 池，单字域名填了必须明确拦下 —— 不能让普通券
     凭空抵扣单字积分，也不能静默忽略让用户误以为用上了。 */
  const pool = poolForShort(short);
  const dcFilled = !!normCode(discountCode);
  if (pool === POOL_SHORT && dcFilled && !isAdmin) {
    return fail(c, '单字域名使用独立的单字积分，积分优惠码（DC）不适用', 400,
      { discountInvalid: true, pool, short: true });
  }
  const dc = !isAdmin && !freeReg && pool === POOL_NORMAL
    ? await resolveDiscountCode(c.env.DB, discountCode, u.id, cost)
    : { row: null, discount: 0, payable: cost, reason: '', code: '' };
  /* 「本次免费，券未使用」只是提示；其余不可用原因必须拦下，
     否则用户会以为用了券、实际却按原价扣分。 */
  if (dcFilled && !isAdmin && !freeReg && !dc.row && !/不消耗积分/.test(dc.reason)) {
    return fail(c, dc.reason, 400, { discountInvalid: true });
  }
  const payable = (isAdmin || paidNl || freeReg) ? 0 : dc.payable;
  await ensurePoolSchema(c.env.DB);
  let points = UNLIMITED_POINTS;
  if (!isAdmin && !paidNl) {
    points = pool === POOL_SHORT
      ? await getShortPoints(c.env.DB, u.id, rules.shortInitial)
      : await ensurePoints(c.env.DB, u.id, rules);
    if (points >= 0 && points < payable) {
      return fail(
        c,
        `${POOL_LABEL[pool]}不足：${short ? '单字域名' : '该子域名'}需要 ${payable} 分，当前 ${points} 分${dc.discount > 0 ? `（已用优惠码抵扣 ${dc.discount} 分）` : ''}`,
        402,
        { need: payable, have: points, short, discount: dc.discount, pool }
      );
    }
  }

  // 清掉此前被驳回的同名记录（连同其 DNS），再重新申请
  if (dup) {
    const oldRecs = await c.env.DB.prepare('SELECT id, cf_record_id FROM dns_records WHERE subdomain_id = ?')
      .bind(dup.id)
      .all();
    for (const r of oldRecs.results || []) {
      if (r.cf_record_id) await cfDelete(c.env, r.cf_record_id, dup.fqdn || reqRoot);
    }
    await c.env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(dup.id).run();
    await c.env.DB.prepare('DELETE FROM subdomains WHERE id = ?').bind(dup.id).run();
    await audit(c, u.id, 'subdomain.rejected-release', `${v.label}.${reqRoot}`,
      '释放此前被驳回的同名记录（含 DNS），名称重新开放注册');
  }

  // 多根域名：允许 body.root 指定，必须是已配置的根域名之一
  const fqdn = `${v.label}.${reqRoot}`;

  // AI 自动审核：只要配置生效就尝试，不再绑死 REQUIRE_APPROVAL。
  // 之前若 CI 变量把 REQUIRE_APPROVAL 设成 0，AI 会被整段跳过 —— 这是
  // 「AI 没有自动审核」最常见的原因。现在即使全局免审核，AI 仍能驳回违规申请。
  // 失败时返回带原因的诊断，前端与审计日志都会写明为什么没自动审核。
  let ai = null;
  let aiDiag: any = null;
  /* 已付款 NL 兑换不再走 AI 审核：钱已经收了，不该被模型驳回后还得退款。
     Z.106.1：免费注册**必须真调用 AI**（强制把本站自有后缀纳入送审名单），
     「自动审核」不再是免审核的遮羞布；AI 结论直接决定开通 / 驳回。 */
  if (!isAdmin && !paidNl) {
    try {
      const out = await aiReviewDetailed(c.env, {
        fqdn, label: v.label, root: reqRoot, note: String(note || ''),
      }, {
        forceRoot: freeReg,
        /* Z.121 / Z.123：API key 与合作方 B2B 代注册都是服务到服务调用。
           AI 网关抖动时同步审核最多拖 48s：开放 API 侧变成
           "failed to create domain"；feok 侧 HTTP 客户端只有 20s 超时，
           支付回调直接报 "registration provider request failed"。
           API 通道 8s、合作方通道 6s（给后续改 NS 委派留足余量）；
           超时走既有 free-ai-unavailable 免审核放行（来源写进审计，
           后台队列继续重试），网页通道预算不变。 */
        ...(opts.source === 'api' ? { budgetMs: 8000 }
          : opts.source === 'partner-api' ? { budgetMs: 6000 } : {}),
      });
      ai = out.verdict;
      aiDiag = out.diag;
    } catch { /* 失败即降级，不卡申请 */ }
  }
  const aiApproved = !!ai?.approve;
  const aiRejected = !!ai && !ai.approve;
  const aiElapsedMs = Number(aiDiag?.elapsedMs || 0);
  const noApprovalRequired = c.env.REQUIRE_APPROVAL !== '1';

  // 明确「是谁让这个域名通过的」。以前只要 REQUIRE_APPROVAL ≠ 1 就直接
  // approved 并写 reviewed_at，界面显示「审核通过，已即时开通」—— 但 AI
  // 可能压根没调用（没 Key / 名单外 / 网关失败）。用户看到「秒过」却以为
  // 是 AI 审的，就是这个语义混淆。现在来源可枚举、可审计、可显示耗时。
  /* 免费 + AI 未生效（没配 Key / binding / 网关抖动）：不假装审过，
     降级为「免审核即时放行」并在审批来源、审计和前端诊断里明写，
     不把用户卡进人工队列；站长可在后台「AI 自动审核」看到未生效原因。 */
  const freeAiUnavailable = freeReg && !ai;
  /* Z.121：免费分支里 AI 未生效其实已经即时放行，但 explainAiSkip 写的是
     「已回落人工审核」，API 调用方会误以为域名还在排队、从而报 failed。
     覆盖成诚实文案，附上原诊断便于站长查网关。 */
  const skipTextOut = freeAiUnavailable
    ? `AI 自动审核未生效（${aiDiag?.skipText || '审核模块异常'}）：本次降级为免审核即时放行，未冒充已审`
    : (aiDiag?.skipText || '');
  const approvalSource = aiRejected ? (freeReg ? 'free-ai-reject' : 'ai-reject')
    : aiApproved ? (freeReg ? 'free-ai-pass' : 'ai-pass')
      : isAdmin ? 'admin'
        : paidNl ? 'nl-paid'
          : freeAiUnavailable ? 'free-ai-unavailable'
            : noApprovalRequired ? 'no-approval-required'
              : 'pending-manual';

  // 免费：AI 通过才算「自动审核通过」；AI 未生效则诚实标注的免审核放行
  const autoApprove = freeReg ? (aiApproved || freeAiUnavailable)
    : (noApprovalRequired || isAdmin || aiApproved || paidNl);
  const status = aiRejected ? 'rejected' : autoApprove ? 'approved' : 'pending';
  const statusReason = aiRejected ? String(ai.reason || 'AI 审核未通过').slice(0, 200) : '';

  // 有效期：管理员的域名永久有效；其余即时开通的现在起算，待审核的等批准时再起算
  const expRules = await expiryRules(c.env);
  const isPerpetual = isAdmin ? 1 : 0;
  const expiresAt = isAdmin ? null : (autoApprove ? computeExpiry({ validDays: expRules.validDays }) : null);

  /* 券的占位放在域名写入前：AI 驳回 / 管理员自建都不消耗。
     先写 log（本人去重凭据）再条件累加用量，并发下不会超发；
     域名唯一约束撞车时下面会完整回滚，绝不出现「券没了域名也没拿到」。 */
  const useDiscount = !!dc.row && !isAdmin && !freeReg && !aiRejected;
  let dcLogId = 0;
  if (useDiscount) {
    try {
      dcLogId = (await consumeDiscountCode(c.env.DB, dc.row, u.id, dc.discount, now())).logId;
    } catch (e: any) {
      if (String(e?.message || '') === 'coupon_used_by_user') {
        return fail(c, '你已经使用过这个优惠码了', 409, { discountInvalid: true });
      }
      return fail(c, '优惠码已被用完，请换一张或去掉优惠码重试', 409, { discountExhausted: true });
    }
  }

  /* 积分改为「先扣后发」：条件原子扣减在域名写入 / 合作方创建之前完成。
     旧版先写域名再 clamp 扣分，并发下余额被另一笔花掉时域名已开通却少扣。
     现在扣减失败直接拒绝（域名未写、券回滚）；后续任一步失败原额退分。 */
  let pointsAfter = UNLIMITED_POINTS;
  let pointsCharged = 0;
  if (!isAdmin && !paidNl && !aiRejected && payable > 0) {
    try {
      pointsAfter = await addPoolPoints(
        c.env.DB, u.id, pool, -payable, 'apply',
        `${fqdn}${short ? '（单字域名 · 单字积分池）' : ''}${dc.discount > 0 ? ` · DC 码 ${dc.code} 抵扣 ${dc.discount} 分` : ''}`,
        { isAdmin: false },
      );
      pointsCharged = payable;
    } catch (e: any) {
      if (useDiscount) await rollbackDiscountCode(c.env.DB, dc.row, u.id, dcLogId);
      if (isPointsInsufficient(e)) {
        return fail(c, `${POOL_LABEL[pool]}不足，请刷新余额后重试`, 402,
          { need: payable, pool });
      }
      throw e;
    }
  }
  const refundCharge = async () => {
    if (pointsCharged > 0) {
      await addPoolPoints(c.env.DB, u.id, pool, pointsCharged, 'refund',
        `${fqdn} 注册未完成，退回积分`).catch(() => null);
      pointsCharged = 0;
    }
    if (useDiscount) await rollbackDiscountCode(c.env.DB, dc.row, u.id, dcLogId);
  };

  /* ★ 合作后缀：先在对方站点真正创建，成功后才写本地镜像。
     AI 已判定驳回就不再打扰对方；任何失败都不写库、不扣分，券原额回滚。 */
  let partnerResp: any = null;
  if (visiblePartner && !aiRejected) {
    partnerResp = await partnerCreate(c.env, {
      email: String(u.email || ''), label: v.label, root: reqRoot,
      note: String(note || ''),
    });
    if (!partnerResp.ok) {
      await refundCharge();
      return fail(c,
        `合作方注册失败：${partnerResp.message || '请稍后重试'}${partnerResp.code ? ` [${partnerResp.code}]` : ''}`,
        502, {
          partnerFailed: true, partnerTaken: !!partnerResp.taken,
          partnerCode: partnerResp.code || '',
        });
    }
  }

  /* Z.127 · AI 驳回不再写 subdomains 行：驳回 = 立即释放名字，
     不留 status='rejected' 占住 fqdn 唯一约束。审计与结果照常返回。 */
  let res: any = null;
  if (!aiRejected) {
  try {
    res = await c.env.DB.prepare(
      `INSERT INTO subdomains (label, root_domain, fqdn, user_id, status, note, reason, expires_at, perpetual, created_at, updated_at, reviewed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        v.label, reqRoot, fqdn, u.id, status, String(note || '').slice(0, 300), statusReason,
        expiresAt, isPerpetual, now(), now(),
        // reviewed_at 语义是「审核发生的时间」：只有 AI 真的给出结论才写。
        // 免审核直接开通 / 管理员自建不算审核，不写，避免冒充已审。
        (aiApproved || aiRejected) ? now() : null
      )
      .run();
  } catch (e) {
    await refundCharge();
    // 并发：同一瞬间被别人抢先注册（label / fqdn 唯一约束兜底）
    const msg = String(e && e.message ? e.message : e);
    if (/UNIQUE|constraint/i.test(msg))
      return fail(c, '手慢一步，该子域名刚刚被他人注册，请换一个名称', 409);
    throw e;
  }
  }
  const createdId = res ? Number(res.meta?.last_row_id) : null;

  /* 本地这条只是「镜像」：域名本体在合作方，DNS 记录也归对方管理。
     标记失败不影响已开通的域名（下次进列表会再查一次，按未标记展示）。 */
  if (visiblePartner && partnerResp?.ok) {
    try {
      await markPartnerDomain(c.env, Number(createdId), reqRoot,
        partnerResp.fqdn || fqdn, String(partnerResp.partnerId || ''), String(u.email || ''));
    } catch { /* 镜像标记失败不回滚已成功的注册 */ }
  }

  /* 累计该用户在该后缀的申请次数。AI 驳回视为未受理，不计数；
     管理员自建不计（也不受限）。计数失败不阻断已经写入的域名。 */
  if (!isAdmin && !aiRejected) {
    await bumpRootRegCount(c.env.DB, u.id, reqRoot, now());
  }

  /* 积分已在域名写入前原子扣减（见上方 pointsCharged），这里不再扣第二次 */

  const detail = [status, `来源 ${approvalSource}`,
    opts.source === 'api' ? `API key ${String(opts.keyPrefix || '').slice(0, 24)} 代注册`
      : opts.source === 'partner-api' ? `合作方专用接口 ${String(opts.keyPrefix || '').slice(0, 24)} 代注册`
        : paidNl ? `NodeLoc 能量收银台已付款 ${String(opts.paidNlAmount || '')} NL 兑换` : '网页注册'];
  if (paidNl) detail.push('已付款 NL 兑换 · 不扣本站积分');
  if (freeReg) {
    /* Z.111：合作后缀限时免费与本站自有后缀免费共用通道，文案要能区分 */
    const freeDetail = visiblePartner
      ? `${reqRoot} 限时免费注册（至 12/25 23:59 UTC）· 不走 NL 收银台、不扣积分`
      : '本站自有后缀免费注册 · 不走 NL 收银台、不扣积分';
    detail.push(freeDetail);
    if (aiApproved) detail.push(`AI 自动审核通过 → 即时开通 · 模型 ${ai.model || '自动探测'} · 耗时 ${aiElapsedMs}ms · ${ai.reason}`);
    else if (aiRejected) detail.push(`AI 自动审核驳回，不写入开通 · 模型 ${ai.model || '自动探测'} · ${ai.reason}`);
    else detail.push(skipTextOut);
  }
  if (visiblePartner) detail.push(`合作方 ${partnerResp?.partnerName || 'nic.fj.kg'} 接口代注册 · 本地仅镜像`);
  if (isAdmin) detail.push('管理员自建，免审核（AI 未调用）');
  else if (ai) detail.push(`AI 自动审核：${aiApproved ? '通过' : '驳回'} · 模型 ${ai.model || '自动探测'} · 耗时 ${aiElapsedMs}ms · ${ai.reason}`);
  else if (noApprovalRequired) detail.push(`全局免审核直接开通，AI 未参与（${aiDiag?.skipText || '未触发'}）`);
  else detail.push(`AI 未触发：${aiDiag?.skipText || '审核模块异常，已回落人工审核'}${aiDiag?.attempts?.length ? ' · ' + aiDiag.attempts.join(' | ').slice(0, 240) : ''}`);
  if (!isAdmin && !aiRejected) {
    if (payable === 0) detail.push(dc.discount > 0
      ? `DC 码 ${dc.code} 全额抵扣 ${dc.discount} 分`
      : rootOverride ? `${reqRoot} 单独设为 0 分（免费）` : '积分为 0，免费开通');
    else detail.push(`消耗 ${payable} ${POOL_LABEL[pool]}${short ? '（单字域名）' : ''}${dc.discount > 0 ? `（DC 码 ${dc.code} 抵扣 ${dc.discount} 分）` : ''}`);
  }
  if (isReserved) detail.push('保留域名');

  /* 记录本次申请实际扣掉的积分。AI 事后（cron / 新申请批处理）驳回时据此退还，
     保持与「提交时同步 AI 驳回不扣分」一致的语义。列不存在时静默跳过，
     refundableCost 会自动回退查 point_logs。 */
  try {
    if (createdId !== null) {
      await c.env.DB.prepare('UPDATE subdomains SET apply_cost = ?, apply_pool = ? WHERE id = ?')
        .bind(isAdmin || aiRejected ? 0 : payable, pool, createdId)
        .run();
    }
  } catch { /* 旧库尚未补齐该列：不影响申请 */ }

  /* 有新申请时自动审核「所有」待审域名，而不只是这一条：
     提交瞬间的同步 AI 判定可能因网关抖动失败，历史积压的 pending 也该一起重试。
     挂到 waitUntil，不拖慢接口响应；与整点 cron 靠 ai_claim_at 原子锁互斥。 */
  const aiQueued = !isAdmin && !paidNl && queueAiBatch(c, 'new-request');
  if (aiQueued) detail.push('已排队后台审核全部待审域名');

  await audit(c, u.id, 'subdomain.create', fqdn, detail.join(' · '));
  // 注意：创建子域名时不会写入任何 DNS 记录，用户需要时再自行添加
  return ok(c, {
    id: createdId,
    fqdn,
    status,
    created: status !== 'rejected',
    /** Z.121：AI 驳回给调用方一句可直接展示的原因，别只留一个 status 让人猜「failed」 */
    ...(aiRejected ? { message: `AI 审核未通过：${statusReason || '请修改用途说明后再试'}` } : {}),
    aiReviewed: !!ai,
    aiReason: ai ? String(ai.reason || '') : '',
    aiModel: ai ? String(ai.model || '') : '',
    aiElapsedMs,
    approvalSource,
    aiSkip: isAdmin ? 'admin' : ai ? null : (aiDiag?.skipReason || 'unavailable'),
    aiSkipText: isAdmin ? '管理员免审核' : skipTextOut,
    aiAttempts: aiDiag?.attempts || [],
    aiQueued,
    reserved: isReserved,
    cost: isAdmin || freeReg ? 0 : (aiRejected ? 0 : cost),
    pay: isAdmin || freeReg ? 0 : (aiRejected ? 0 : payable),
    discount: isAdmin || freeReg || aiRejected ? 0 : dc.discount,
    discountCode: dc.code,
    short,
    pool,
    poolLabel: POOL_LABEL[pool],
    points: pointsAfter,
    partnerManaged: visiblePartner,
    partnerConsoleUrl: visiblePartner ? String(partnerResp?.consoleUrl || '') : '',
    partnerAccount: visiblePartner ? partnerResp?.account || null : null,
    partnerQuotaUsed: visiblePartner ? partnerResp?.quota || null : null,
    partnerAlreadyRegistered: visiblePartner ? !!partnerResp?.alreadyRegistered : false,
    partnerNameservers: visiblePartner ? partnerResp?.nameservers || [] : [],
  });
};

const createMine = async (c) => {
  const u = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  return createDomainCore(c, u, body, { source: 'web' });
};

app.post('/', createMine);

// 子域名详情（含 DNS 记录）
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  // 旧库补齐展示列：必须在 SELECT * 之前，详情页开关才能读到 showcase* 字段
  await ensureShowcaseColumns(c.env);
  const { row, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY verify_lock DESC, type, host, id'
  )
    .bind(id)
    .all();
  const pauseCfg = await dnsPauseConfig(c.env);
  return ok(c, {
    subdomain: { ...row, ...dnsPauseFields(row.root_domain || row.fqdn, pauseCfg) },
    records: results,
    migrationNotice: dnsPauseFields(row.root_domain || row.fqdn, pauseCfg).dnsPaused ? pauseCfg.notice : '',
  });
});

// 编辑备注 / 用户案例展示设置（全部是可选字段，未传的不覆盖）
/** Z.94 · 域名字段更新核心：网页端与开放 API 共用（备注 / 用户案例展示）。 */
export async function patchDomainCore(c, id) {

  const { row, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);
  const body = await c.req.json().catch(() => ({}));
  await ensureShowcaseColumns(c.env);
  const showcase = cleanShowcaseInput(body);
  const sets: string[] = [];
  const vals: any[] = [];
  if (body.note !== undefined) {
    sets.push('note = ?');
    vals.push(String(body.note || '').slice(0, 300));
  }
  // 键来自白名单映射，不拼接用户输入，避免 SQL 注入
  for (const k of ['showcase', 'showcase_title', 'showcase_desc', 'showcase_emoji']) {
    if (showcase[k] !== undefined) { sets.push(`${k} = ?`); vals.push(showcase[k]); }
  }
  sets.push('updated_at = ?');
  vals.push(now(), id);
  await c.env.DB.prepare(`UPDATE subdomains SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...vals)
    .run();

  /* 用户案例展示奖励：发给「域名所有者」而不是当前操作者（管理员可代改别人的域名）。
     每账号一次性；关闭展示不回收；存量已展示用户由 /api/points/me 惰性补发。 */
  let showcaseReward = 0;
  if (showcase.showcase === 1) {
    try {
      showcaseReward = await ensureShowcaseReward(c.env, Number(row.user_id));
      if (showcaseReward > 0) {
        await audit(c, c.get('user')?.id ?? Number(row.user_id), 'points.showcase_reward',
          String(row.fqdn || ''), `用户案例展示奖励 +${showcaseReward}`);
      }
    } catch { /* 奖励失败不能影响展示开关本身保存成功 */ }
  }
  return ok(c, { showcaseReward });
}

app.patch('/:id', async (c) => patchDomainCore(c, Number(c.req.param('id'))));

/** Z.93 · 续期核心：网页端与开放 API 共用同一段，不另写旁路。
    仅在到期前 renewWindowDays 天内可续；每次续一个周期（默认 1 年）。
    永久域名无需续期。 */
export async function renewDomainCore(c, u, id) {
  const sub = await c.env.DB.prepare('SELECT * FROM subdomains WHERE id = ?').bind(id).first();
  if (!sub) return fail(c, '子域名不存在', 404);
  if (sub.user_id !== u.id && u.role !== 'admin') return fail(c, '无权操作', 403);

  if (sub.status !== 'approved') return fail(c, '只有已注册的域名可以续期');

  const rules = await expiryRules(c.env);
  const st = expiryState(sub, { renewWindowDays: rules.renewWindowDays });
  if (st.perpetual) return fail(c, '该域名为永久有效，无需续期');
  if (st.expired) return fail(c, '域名已过期，无法续期。请重新申请。', 410);
  if (!st.canRenew) {
    return fail(
      c,
      `当前不在续期窗口内：仅在到期前 ${rules.renewWindowDays} 天内可续期（还剩 ${st.daysLeft} 天）`
    );
  }

  const r = renewExpiry(sub, { validDays: rules.validDays });
  if (!r.ok) return fail(c, r.message);

  await c.env.DB.prepare('UPDATE subdomains SET expires_at = ?, renewed_at = ?, updated_at = ? WHERE id = ?')
    .bind(r.expiresAt, now(), now(), id)
    .run();
  await audit(c, u.id, 'subdomain.renew', sub.fqdn, `续期 ${rules.validDays} 天，新到期 ${new Date(r.expiresAt).toISOString().slice(0, 10)}`);

  const fresh = await c.env.DB.prepare('SELECT * FROM subdomains WHERE id = ?').bind(id).first();
  return ok(c, {
    id,
    fqdn: sub.fqdn,
    expiresAt: r.expiresAt,
    expiry: expiryState(fresh, { renewWindowDays: rules.renewWindowDays }),
  });
}

app.post('/:id/renew', async (c) => renewDomainCore(c, c.get('user'), Number(c.req.param('id'))));

// 释放子域名（同时把其在 Cloudflare 上的记录全部删除）
/** Z.94 · 释放域名核心：网页端与开放 API 共用（含合作方镜像同步删）。
    不可恢复，调用方必须自己做好二次确认。 */
export async function deleteDomainCore(c, u, id) {

  const { row, error } = await loadSubdomain(c, id);
  if (error) return fail(c, error, 404);

  /* ★ 合作方镜像域名：先删对方域名，否则对方后台还挂着、额度不释放，
     本地却已经消失。对方 404 DOMAIN_NOT_FOUND 视为已删除，可继续。
     网络/权限失败时不静默删本地，避免两边不一致；管理员 ?force=1 可强制。 */
  let partnerWarn = '';
  const pInfo = await partnerDomainInfo(c.env, id);
  if (pInfo.partnerManaged) {
    const del = await partnerDeleteDomain(c.env, pInfo.ownerEmail, pInfo.partnerFqdn);
    if (!del.ok && !(c.req.query('force') === '1' && u.role === 'admin')) {
      return fail(c, `合作方删除失败，本地域名保持不变：${del.message}${del.code ? ` [${del.code}]` : ''}`,
        502, { partnerDeleteFailed: true, partnerCode: del.code });
    }
    if (del.alreadyGone) partnerWarn = '合作方域名已不存在，直接清理本地镜像';
    else if (!del.ok) partnerWarn = '管理员强制释放，合作方删除失败：' + del.message;
    await c.env.DB.prepare('DELETE FROM partner_domains WHERE subdomain_id = ?').bind(id).run().catch(() => {});
  }

  const recs = await c.env.DB.prepare('SELECT * FROM dns_records WHERE subdomain_id = ?').bind(id).all();
  const errs = [];
  for (const r of recs.results) {
    if (r.cf_record_id) {
      const res = await cfDelete(c.env, r.cf_record_id, row.fqdn || row.root_domain);
      if (!res.ok) errs.push(`${r.name}/${r.type}: ${cfErrorMessage(res)}`);
    }
  }
  if (recs.results.length) await c.env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(id).run();
  await c.env.DB.prepare('DELETE FROM subdomains WHERE id = ?').bind(id).run();
  await audit(c, u.id, 'subdomain.delete', row.fqdn,
    [partnerWarn, errs.join(' | ')].filter(Boolean).join(' · ') || (pInfo.partnerManaged ? '合作方域名已同步删除' : ''));
  return ok(c, { warnings: errs, partnerSynced: !!pInfo.partnerManaged });
}

app.delete('/:id', async (c) => deleteDomainCore(c, c.get('user'), Number(c.req.param('id'))));

export default app;
