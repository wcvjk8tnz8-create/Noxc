/**
 * Z.106 · 本站自有域名免费注册 + 自动审核 · 真跑回归（纯 JS MemDB，兼容 CI Node 20）
 *
 * 站长口径：「现在不需要10NL注册noxc域名 免费 自动审核」。
 *
 * 覆盖：
 *   A 静态契约（开关、wrangler 默认、config 字段、后台开关、前端文案）
 *   B 报价层 nlOfferOf（自有后缀 free / 合作后缀仍 50 NL）
 *   C 真跑 createDomainCore（不扣 NL/积分、有效期照常；合作后缀仍被 NL 硬闸拦）
 *   H 真跑 AI 自动审核三态（真调用 aiReviewDetailed + Workers AI mock：
 *     通过→approved / 驳回→rejected / 无 AI→免审核放行且明确标注）
 *   D /check 免费时 cost/pay=0、freeMode、无兑换卡
 *   E /api/energy/reserved/redeem 免费后缀被拒，不再收 10 NL
 *   F 一键回滚：后台写 free_register_enabled=0 → 恢复 10 NL 硬闸 + 原审核
 *   G 反向对照
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import { createDomainCore, checkLabelFor } from '../src/routes/subdomains.js';
import { nlOfferOf, freeLocalRoot, reservedNlConfig } from '../src/lib/reservedNl.js';
import { freeRegisterEnabled, FREE_REGISTER_KEY } from '../src/lib/freeRegister.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { energyRoutes } from '../src/routes/energy.js';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));

/* ── A. 静态契约 ── */
const gift = read('src/lib/freeRegister.ts');
const lib = read('src/lib/reservedNl.ts');
const core = read('src/routes/subdomains.ts');
const idx = read('src/index.ts');
const wr = read('wrangler.toml');
const admin = read('src/routes/admin.ts');
const adminUi = read('src/app/legacy/admin.ts');
const home = read('src/app/legacy/home.ts');
const reg = read('src/app/legacy/register.ts');
const ci = read('.github/workflows/deploy.yml');
const appTs = read('src/routes/app.ts');

check(/FREE_REGISTER_KEY = 'free_register_enabled'/.test(gift) && /FREE_REGISTER/.test(gift),
  'A1 开关库存在，settings 键与部署变量都接上');
check(/^FREE_REGISTER = "1"$/m.test(wr), 'A2 生产部署变量默认开启，即时生效');
check(/^NL_FLAT_PRICE = "10"$/m.test(wr), 'A3 旧的 10 NL 变量仍在（回滚用，不删）');
check(/freeLocalRoot/.test(lib) && /partnerRoots\.includes/.test(lib),
  'A4 免费范围由合作方白名单排除，合作后缀不受影响');
check(/const freeReg = !isAdmin && !paidNl && \(await freeRegistrationRoot/.test(core) &&
  /const autoApprove = freeReg \? \(aiApproved \|\| freeAiUnavailable\)/.test(core),
  'A5 createDomainCore 免费分支：AI 通过才叫自动审核通过');
check(/\}, \{\s*forceRoot: freeReg,/.test(core)
  && !/!freeReg\) \{\s*\n\s*try \{\s*\n\s*const out = await aiReviewDetailed/.test(core),
  'A6 免费注册强制送审：真调用 aiReviewDetailed（forceRoot），不再跳过 AI');
check(/free-ai-pass/.test(core) && /free-ai-reject/.test(core) && /free-ai-unavailable/.test(core),
  'A6b 审批来源可枚举：AI 通过 / AI 驳回 / AI 未生效降级（不冒充已审）');
check(/opts: \{ forceRoot\?: boolean; budgetMs\?: number \}/.test(read('src/lib/aiReview.ts'))
  && /if \(!forced && \(!root \|\| !rootInAiList/.test(read('src/lib/aiReview.ts')),
  'A6c 强制送审绕过 ai_review_roots 名单限制，本站自有后缀也能被审');
check(/opts\.source === 'api' \? \{ budgetMs: 8000 \}/.test(core),
  'A6d Z.121：API key 代注册用短 AI 预算，网页免费注册仍用完整预算');
check(/const payable = \(isAdmin \|\| paidNl \|\| freeReg \|\| localNlocRoot\) \? 0 : dc\.payable;/.test(core) &&
  /const dc = !isAdmin && !freeReg && pool === POOL_NORMAL/.test(core),
  'A7 免费注册不扣积分、不消耗优惠码');
check(/const localNlocRoot = reqRoot === 'nloc\.im'/.test(core),
  'A7a 免费分支只给本站自有后缀 nloc.im 兜底，不放宽其它来源');
check(idx.includes('freeRegister,') && idx.includes('nlFlatEnabled: !freeRegister') &&
  idx.includes('freeRegister ? 0 : Number'),
  'A8 /api/config 下发 freeRegister + 不再宣称 NL 统一价 + 自有后缀价 0');
check(appTs.includes("'nlFlatPrice', 'freeRegister'"), 'A9 App 契约白名单带上免费开关');
check(admin.includes('admin.free-register') && admin.includes('FREE_REGISTER_KEY'),
  'A10 后台设置可一键开/关，写审计 + 失效配置缓存');
check(adminUi.includes('id="sFreeRegister"') && adminUi.includes('freeRegister:'),
  'A11 后台 UI 有免费注册勾选项并进保存 payload');
check(home.includes('cfg.freeRegister') && /AI 自动审核即时开通/.test(home),
  'A12 首页价格行在免费模式下显示「免费 · 自动审核即时开通」');
check(reg.includes('cfg.freeRegister') && /提交后 AI 自动审核，通过即开通/.test(reg),
  'A13 注册页横幅 / FAQ / 后缀价签 / 确认卡都认免费开关，且写明 AI 自动审核');
check(ci.includes('free-register-regression.ts'), 'A14 本回归进 CI 真跑');

/* ── 内存 D1：settings 表 + subdomains 表 + 审计 ── */
type Row = Record<string, any>;
const settings = new Map<string, string>();
const subs: Row[] = [];
const audits: Row[] = [];
const pointLogs: Row[] = [];
let subId = 0;
const PARTNER_ROOTS = ['fj.kg', 'awa.bz', '3fmc'];

class MemDB {
  log: string[] = [];
  prepare(sql: string) {
    const self = this;
    const h = {
      bind: (...a: any[]) => ({
        first: async () => self.exec('first', sql, a),
        all: async () => ({ results: self.exec('all', sql, a) }),
        run: async () => self.exec('run', sql, a),
      }),
      first: async () => self.exec('first', sql, []),
      all: async () => ({ results: self.exec('all', sql, []) }),
      run: async () => self.exec('run', sql, []),
    };
    return h;
  }
  exec(mode: string, sql: string, a: any[]): any {
    const s = sql.replace(/\s+/g, ' ').trim();
    const up = s.toUpperCase();
    this.log.push(s);
    const done = (n = 0, last = 0) => ({ success: true, meta: { changes: n, last_row_id: last } });
    const one = (v: any) => mode === 'first' ? (v ?? null) : (v == null ? [] : (Array.isArray(v) ? v : [v]));
    const rows = (v: any[]) => mode === 'first' ? (v[0] ?? null) : v;
    if (/^SELECT KEY, VALUE FROM SETTINGS/.test(up))
      return rows([...settings].map(([key, value]) => ({ key, value })));
    if (/^SELECT VALUE FROM SETTINGS WHERE KEY = \?/.test(up))
      return one(settings.has(String(a[0])) ? { value: settings.get(String(a[0])) } : null);
    if (/^INSERT INTO SETTINGS/.test(up)) {
      const v = /VALUES \(\?, \?\)/.test(up) ? String(a[1]) : (/VALUES \(\?, '1'\)/.test(up) ? '1' : String(a[1]));
      settings.set(String(a[0]), v); return done(1);
    }
    if (/^DELETE FROM SETTINGS WHERE KEY = \?/.test(up)) return done(settings.delete(String(a[0])) ? 1 : 0);
    if (/^SELECT .* FROM SUBDOMAINS (S )?LEFT JOIN USERS/.test(up) && /WHERE S\.FQDN = \?/.test(up))
      return one(subs.find((x) => x.fqdn === String(a[0])));
    if (/^SELECT .* FROM SUBDOMAINS WHERE FQDN = \?/.test(up))
      return one(subs.find((x) => x.fqdn === String(a[0])));
    if (/^SELECT ID, STATUS FROM SUBDOMAINS WHERE FQDN = \?/.test(up))
      return one(subs.find((x) => x.fqdn === String(a[0])));
    if (/^SELECT COUNT\(\*\) AS N FROM SUBDOMAINS WHERE USER_ID = \?/.test(up))
      return one({ n: subs.filter((x) => x.user_id === Number(a[0]) && ['pending','approved','suspended'].includes(x.status)).length });
    if (/^SELECT ID, FQDN, CREATED_AT FROM SUBDOMAINS WHERE USER_ID = \? AND STATUS = 'PENDING'/.test(up))
      return one(subs.find((x) => x.user_id === Number(a[0]) && x.status === 'pending'));
    if (/^INSERT INTO SUBDOMAINS \(/.test(up)) {
      const id = ++subId;
      subs.push({
        id, label: String(a[0]), root_domain: String(a[1]), fqdn: String(a[2]),
        user_id: Number(a[3]), status: String(a[4]), note: String(a[5]),
        reason: String(a[6]), expires_at: a[7], perpetual: Number(a[8]),
        created_at: Number(a[9]), updated_at: Number(a[10]), reviewed_at: a[11],
      });
      return done(1, id);
    }
    if (/^UPDATE SUBDOMAINS SET APPLY_COST/.test(up)) return done(1);
    if (/^INSERT INTO AUDIT_LOG/.test(up)) { audits.push({ action: a[1], detail: a[3] }); return done(1); }
    if (/^SELECT .* FROM ROOT_REG_LIMITS|^SELECT .* FROM USER_ROOT_REG_COUNT|USER_ROOT_REG/.test(up)) return rows([]);
    if (/^CREATE |^ALTER |^PRAGMA |^INSERT OR IGNORE INTO/.test(up)) return done(0);
    /* first/all 绝不返回 meta 对象：lookupLabel 会把非空 row 误判成「已注册」 */
    if (mode === 'first') return null;
    if (mode === 'all') return [];
    return done(0);
  }
}
const db = new MemDB();
const env: any = {
  DB: db, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk,meoy.top',
  NL_FLAT_PRICE: '10', FREE_REGISTER: '1', REQUIRE_APPROVAL: '1',
  CAPTCHA_ENABLED: '0', CF_MOCK: '1',
};
const setSetting = (k: string, v: string) => { settings.set(k, v); invalidateSettings(); };

const USER: any = { id: 7, email: 'u@x.com', role: 'user', status: 'active', quota: 55, quotaUnlimited: false };
const app = new Hono();
app.post('/create', async (c) => {
  const out = await createDomainCore(c, USER, await c.req.json(), { source: 'web' });
  return out;
});
app.get('/check', async (c) => {
  const ctx: any = c;
  ctx.get = (k: string) => k === 'user' ? USER : undefined;
  const out = await checkLabelFor(ctx, USER, c.req.query('label'), c.req.query('root'), '');
  return c.json({ success: true, ...out });
});
const post = async (body: any) => await (await app.request('/create', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}, env)).json() as any;
const chk = async (label: string, root: string) => await (await app.request(
  `/check?label=${label}&root=${root}`, {}, env)).json() as any;

/* /api/energy/reserved/redeem 真跑 */
const energyApp = new Hono();
energyApp.use('*', async (c, next) => { c.set('user', USER); await next(); });
energyApp.route('/api/energy', energyRoutes);
const redeem = async (body: any) => await (await energyApp.request('/api/energy/reserved/redeem', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}, env)).json() as any;

async function main() {
  setSetting('partner_api_config', JSON.stringify({
    roots: PARTNER_ROOTS, enabled: true, displayRoots: true, lastTestOk: true,
    baseUrl: 'https://nic.fj.kg', token: 'tok', nameservers: ['a.ns.test', 'b.ns.test'],
  }));
  setSetting('nl_partner_nl_enabled', '1');
  setSetting('nl_partner_nl_prices', JSON.stringify({ 'fj.kg': 0 }));
  /* Z.111：本回归守的是 Z.106「合作后缀仍走 NL 收银台」的历史契约，
     把合作后缀单独限时免费窗口的截止时间设成过去，按原口径测；
     窗口内行为由 scripts/fjkg-free-window-regression.ts 真跑覆盖。 */
  setSetting('nl_partner_free_end', '1');

  /* ── B. 报价层 ── */
  check(await freeRegisterEnabled(env) === true, 'B1 开关默认开启（部署变量 FREE_REGISTER=1）');
  check(await freeLocalRoot(env, 'noxc.uk') === true && await freeLocalRoot(env, 'fj.kg') === false,
    'B2 自有后缀免费，合作后缀不免费');
  const oFree = await nlOfferOf(env, 'hello', false, true, 'noxc.uk');
  check(oFree.freeMode && oFree.source === 'free' && !oFree.enabled && !oFree.exclusive &&
    oFree.price === 0 && !oFree.flatMode,
    `B3 自有后缀无 NL 报价，实测 ${JSON.stringify({source:oFree.source,price:oFree.price,flat:oFree.flatMode})}`);
  /* 合作方限时价有促销 / 常规两阶段，按真实时间切换；断言跟随当前阶段价，
     避免促销窗口结束后 CI 永久报红。守的仍是「合作后缀不免费、仍专售」。 */
  const sched: any = (await reservedNlConfig(env)).partnerSchedule;
  const stagePrice = Date.now() < Number(sched?.endsAt || 0)
    ? Number(sched.promoPrice) : Number(sched.regularPrice);
  const oPartner = await nlOfferOf(env, 'hello', false, true, 'fj.kg');
  check(!oPartner.freeMode && oPartner.partnerMode && oPartner.price === stagePrice && oPartner.exclusive,
    `B4 合作后缀仍按当前阶段限时价且专售，实测 ${oPartner.price}/${oPartner.partnerMode}`);

  /* ── C. 真跑 createDomainCore ── */
  const r = await post({ label: 'hello', root: 'noxc.uk', note: 'test' });
  check(r.success === true, `C1 免费注册成功，实测 ${JSON.stringify(r).slice(0,300)}`);
  check(r.status === 'approved' && r.approvalSource === 'free-ai-unavailable',
    `C2 未配 AI 时降级免审核即时开通（诚实标注），实测 ${r.status}/${r.approvalSource}`);
  check(r.pay === 0 && r.cost === 0 && r.discount === 0,
    `C3 不收 10 NL、不扣积分，实测 pay=${r.pay} cost=${r.cost}`);
  check(r.approvalSource === 'free-ai-unavailable' && !r.aiReviewed
    && String(r.aiSkipText || '').length > 0,
    `C3b 未配 AI 时降级免审核放行，但明确标注「AI 未生效」不冒充已审：${r.approvalSource} / ${r.aiSkipText}`);
  const row = subs.find((x) => x.fqdn === 'hello.noxc.uk');
  check(!!row && row.status === 'approved' && Number(row.expires_at) > Date.now(),
    'C4 落库 approved + 有效期照常起算（免费不等于永久）');
  check(audits.some((a) => a.action === 'subdomain.create' &&
    /本站自有后缀免费注册/.test(a.detail)),
    'C5 审计留痕写明免费与本次审批来源');
  const partnerTry = await post({ label: 'zdom', root: 'fj.kg' });
  check(!partnerTry.success && (partnerTry.nlRequired || partnerTry.partnerRequired),
    'C6 合作后缀仍被 NL 收银台硬闸拦住，不免费');
  check(!subs.some((x) => x.fqdn === 'zdom.fj.kg'), 'C7 合作后缀没被免费开通');

  /* ── D. /check ── */
  const ckFree = await chk('world', 'noxc.uk');
  check(ckFree.freeMode === true && ckFree.cost === 0 && ckFree.pay === 0 && ckFree.enough === true,
    `D1 /check 自有后缀免费，实测 ${JSON.stringify({free:ckFree.freeMode,cost:ckFree.cost,pay:ckFree.pay})}`);
  check(ckFree.nlReserve?.freeMode === true && !ckFree.nlOnly && !ckFree.nlReserve?.flatMode,
    'D2 /check 不返回 NL 兑换卡（flatMode / nlOnly 都关）');
  const ckPartner = await chk('world', 'fj.kg');
  check(!ckPartner.freeMode && ckPartner.nlOnly === true,
    'D3 /check 合作后缀仍只给 NL 兑换');

  /* ── E. 兑换单 ── */
  const rd = await redeem({ label: 'hello2', root: 'noxc.uk' });
  check(!rd.success && /免费注册/.test(rd.message),
    `E1 免费后缀不再生成 10 NL 兑换单，实测 ${rd.message}`);

  /* ── H. AI 自动审核三态真跑（真调 aiReviewDetailed + Workers AI mock） ── */
  const aiEnv = { ...env, AI: { run: async (_m: string, _b: any) => '{"approve":true,"reason":"用途正常"}' } };
  const savedEnv = (app as any);
  /* 用同一个 app，但请求时换 env：Hono app.request 第三参数即 env */
  const postAi = async (body: any, e: any) => await (await app.request('/create', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, e)).json() as any;
  const pass = await postAi({ label: 'ai-pass', root: 'noxc.uk', note: '个人博客' }, aiEnv);
  check(pass.success === true && pass.status === 'approved'
    && pass.approvalSource === 'free-ai-pass' && pass.aiReviewed === true,
    `H1 AI 真调用且通过 → 自动审核即时开通，实测 ${pass.status}/${pass.approvalSource}/ai=${pass.aiReviewed}`);
  check(/AI 自动审核通过/.test(audits.map((a) => a.detail).join(' | ')),
    'H2 审计写明 AI 自动审核通过、模型与耗时');
  const rejEnv = { ...env, AI: { run: async () => '{"approve":false,"reason":"用途违规"}' } };
  const rej = await postAi({ label: 'ai-reject', root: 'noxc.uk', note: 'spam' }, rejEnv);
  check(rej.success === true && rej.status === 'rejected'
    && rej.approvalSource === 'free-ai-reject',
    `H3 AI 驳回 → 不写入开通（rejected），实测 ${rej.status}/${rej.approvalSource}`);
  check(!subs.some((x) => x.fqdn === 'ai-reject.noxc.uk' && x.status === 'approved'),
    'H4 AI 驳回没有产生 approved 域名');
  /* 无 AI binding + 无 Key：降级免审核放行，但绝不冒充已审 */
  const noAi = await postAi({ label: 'ai-unavailable', root: 'noxc.uk' }, env);
  check(noAi.approvalSource === 'free-ai-unavailable' && noAi.aiReviewed === false
    && String(noAi.aiSkipText || '').length > 0,
    `H5 AI 不可用降级放行且明确标注未审，实测 ${noAi.approvalSource}/${noAi.aiSkipText}`);

  /* ── F. 一键回滚 ── */
  setSetting(FREE_REGISTER_KEY, '0');
  check(await freeRegisterEnabled(env) === false, 'F1 后台取消勾选后开关关闭');
  const oBack = await nlOfferOf(env, 'hello3', false, true, 'noxc.uk');
  check(oBack.flatMode && oBack.price === 10 && oBack.exclusive,
    `F2 报价恢复 10 NL 统一价，实测 ${oBack.price}`);
  const rBack = await post({ label: 'hello3', root: 'noxc.uk' });
  check(!rBack.success && rBack.nlRequired && rBack.nlPrice === 10,
    `F3 普通注册恢复「必须用 10 NL」硬闸，实测 ${JSON.stringify(rBack).slice(0,200)}`);
  const rBackCheck = await chk('hello3', 'noxc.uk');
  check(!rBackCheck.freeMode && rBackCheck.nlReserve?.flatMode === true,
    'F4 /check 恢复 NL 兑换卡');
  setSetting(FREE_REGISTER_KEY, '1');
  check(await freeRegisterEnabled(env) === true, 'F5 再勾回去立即恢复免费');

  /* ── G. 反向对照 ── */
  const broken = core.replace('const autoApprove = freeReg ? (aiApproved || freeAiUnavailable)',
    'const autoApprove = freeReg ? true');
  check(!/const autoApprove = freeReg \? \(aiApproved \|\| freeAiUnavailable\)/.test(broken),
    'G1 反向：撤掉「AI 通过才算通过」会被 A5 抓到');
  const broken2 = wr.replace('FREE_REGISTER = "1"', 'FREE_REGISTER = "0"');
  check(!/^FREE_REGISTER = "1"$/m.test(broken2), 'G2 反向：部署变量改 0 会被 A2 抓到');
  const brokenScope = lib.replace('return !cfg.partnerRoots.includes(normalizeRoot(root));', 'return true;');
  check(brokenScope !== lib && !/return !cfg\.partnerRoots\.includes\(normalizeRoot\(root\)\)/.test(brokenScope),
    'G3 反向：放开合作后缀范围会被 A4 抓到');
  const brokenCore = core.replace(
    'const freeReg = !isAdmin && !paidNl && (await freeRegistrationRoot(c.env, reqRoot) || localNlocRoot);',
    'const freeReg = false;');
  check(brokenCore !== core && !/const freeReg = !isAdmin && !paidNl && \(await freeRegistrationRoot/.test(brokenCore),
    'G4 反向：撤掉范围判定会被 A5 抓到');

  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`Z.106 免费注册 + 自动审核真跑回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
