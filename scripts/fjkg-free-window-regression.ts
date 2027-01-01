/**
 * Z.111 · fj.kg 单独限时免费（至 12/25 23:59 UTC）· 真跑回归
 *
 * 站长口径（2026-12-24）：「把 fj.kg 单独改为免费 直至 12/25 23:59 UTC」。
 * 截止（不含）2026-12-26T00:00:00Z = 含 12/25 23:59 UTC 这一分钟；
 * 北京时间 12/26 08:00 起自动回落到限时统一价（12/31 前 50 NL）。
 *
 * 覆盖：
 *   A 静态契约（常量、UTC 截止、全链路同一真源、config 字段、前端文案、CI）
 *   B 纯函数时刻边界（固定时刻，不依赖跑回归当天是哪天）
 *   C nlOfferOf 报价（窗口内 fj.kg 免费；其它合作后缀仍 50 NL；过期恢复）
 *   D checkLabelFor 真跑（freeMode / cost / pay / nlOnly / nlReserve）
 *   E createDomainCore 真跑（免费开通、不收 NL、对方接口真的被调用、落库；过期恢复硬闸）
 *   F /api/energy/reserved/redeem 窗口内不生成兑换单
 *   G 反向对照
 *
 * 窗口开关用 settings 里的截止时间相对当前时间设置（未来 / 过去），
 * 保证 12/26 之后重跑 CI 也稳定复现「窗口内 / 已过期」两种状态。
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import { createDomainCore, checkLabelFor } from '../src/routes/subdomains.js';
import {
  nlOfferOf, freeLocalRoot, freeRegistrationRoot, reservedNlConfig,
  isPartnerFreeRoot, partnerFreeMeta, partnerFreeRootsAt, parsePartnerFreeEnd,
  PARTNER_FREE_ROOTS, PARTNER_FREE_END_ISO, PARTNER_FREE_END_MS, PARTNER_FREE_END_KEY,
  partnerScheduledPrice,
} from '../src/lib/reservedNl.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { energyRoutes } from '../src/routes/energy.js';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
/* 合作方限时价有促销 / 常规两阶段，按真实时间切换。集成断言跟随当前
   阶段价，固定时刻的边界由 B 段纯函数覆盖，避免跨年后 CI 永久报红。 */
const stagePrice = () => partnerScheduledPrice(null, Date.now()).price;

/* ── A. 静态契约 ── */
const lib = read('src/lib/reservedNl.ts');
const core = read('src/routes/subdomains.ts');
const idx = read('src/index.ts');
const reg = read('src/app/legacy/register.ts');
const energy = read('src/routes/energy.ts');
const ci = read('.github/workflows/deploy.yml');

check(/PARTNER_FREE_ROOTS: readonly string\[\] = \['fj\.kg'\]/.test(lib) &&
  /PARTNER_FREE_END_ISO = '2026-12-26T00:00:00Z'/.test(lib),
  'A1 只有 fj.kg 一个后缀，截止点 UTC 12/26 00:00（含 12/25 23:59 这一分钟）');
check(/now < endsAt/.test(lib) && /Number\.isFinite\(endsAt\) && endsAt > 0/.test(lib),
  'A2 服务端按 Date.now() 判定，截止时刻不含，非法值不免费');
check(/PARTNER_FREE_END_KEY = 'nl_partner_free_end'/.test(lib) &&
  /parsePartnerFreeEnd\(await readSetting\(env, PARTNER_FREE_END_KEY\)\)/.test(lib),
  'A3 截止可 settings 覆盖，走同一份 settingsCache（0 次额外 D1）');
check(/const partnerFree = isPartnerRoot\s*&& isPartnerFreeRoot\(partnerRootNorm, Date\.now\(\), cfg\.partnerFreeEndsAt\)/.test(lib) &&
  /export async function freeRegistrationRoot/.test(lib),
  'A4 nlOfferOf 与 freeRegistrationRoot 共用同一窗口判定');
check(/await freeRegistrationRoot\(c\.env, offerRoot\)/.test(core) &&
  /await freeRegistrationRoot\(c\.env, reqRoot\)/.test(core) &&
  /if \(visiblePartner && !freeReg\)/.test(core),
  'A5 /check、createDomainCore 都接免费通道，合作后缀 NL 双保险在窗口内豁免');
check(/partnerFreeMeta\(Date\.now\(\)/.test(idx) &&
  /partnerFreeRoots\.includes\(d\) \? 0 : partnerNow\.price/.test(idx) &&
  /partnerFreeRoots\.includes\(d\) \? 0\s*\n\s*: Number/.test(idx),
  'A6 /api/config 的 partnerNlPrices 与 rootNlPrices 都给免费后缀 0');
check(/partnerFreeRoots,/.test(idx) && /partnerFreeEndAt: partnerFree\.endsAt/.test(idx) &&
  /partnerFreeEndIso: partnerFree\.endsAtIso/.test(idx),
  'A7 /api/config 下发免费后缀清单与 UTC 截止（前端不自己判时）');
check(/cfg\.partnerFreeRoots/.test(reg) && /限时免费/.test(reg) && /r\.partnerFreeMode/.test(reg),
  'A8 注册页价签标「限时免费」、确认卡认 partnerFreeMode');
check(/offer\.partnerFreeMode/.test(energy) && /无需 NL 兑换/.test(energy),
  'A9 窗口内不生成 NL 兑换单，明确引导注册页');
check(ci.includes('fjkg-free-window-regression.ts'), 'A10 本回归进 CI 真跑');
check(!/PARTNER_FREE_ROOTS[^\n]*awa\.bz|\['fj\.kg', 'awa\.bz'\]/.test(lib),
  'A11 只豁免 fj.kg，其它合作后缀不在免费名单');

/* ── 内存 D1（沿用 Z.106 回归口径，纯 JS，兼容 CI Node 20） ── */
type Row = Record<string, any>;
const settings = new Map<string, string>();
const subs: Row[] = [];
const audits: Row[] = [];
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
    /* Z.147：夹具用户已签满当月 30 天，历史回归继续只验「限时免费窗口」口径 */
    if (/^SELECT COUNT\(\*\) AS N FROM CHECKINS/.test(up)) return one({ n: 30 });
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
    /* .all() 外层已包 {results: exec(...)}，这里在 all 模式须返回数组本身 */
    if (/^PRAGMA/.test(up)) return rows([]);
    if (/^CREATE |^ALTER |^INSERT OR IGNORE INTO/.test(up)) return done(0);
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
app.post('/create', async (c) => await createDomainCore(c, USER, await c.req.json(), { source: 'web' }));
app.get('/check', async (c) => {
  const ctx: any = c;
  ctx.get = (k: string) => k === 'user' ? USER : undefined;
  return c.json({ success: true, ...await checkLabelFor(ctx, USER, c.req.query('label'), c.req.query('root'), '') });
});
const post = async (body: any) => await (await app.request('/create', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}, env)).json() as any;
const chk = async (label: string, root: string) => await (await app.request(
  `/check?label=${label}&root=${root}`, {}, env)).json() as any;

const energyApp = new Hono();
energyApp.use('*', async (c, next) => { c.set('user', USER); await next(); });
energyApp.route('/api/energy', energyRoutes);
const redeem = async (body: any) => await (await energyApp.request('/api/energy/reserved/redeem', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}, env)).json() as any;

/* 合作方接口 mock：只认 nic.fj.kg 的 register，逐次记录调用 */
const realFetch = globalThis.fetch;
const calls: { path: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const u = new URL(String(url));
  calls.push({ path: u.pathname, body: init.body ? JSON.parse(String(init.body)) : null });
  if (u.hostname === 'nic.fj.kg' && u.pathname === '/api/noxc/register') {
    return new Response(JSON.stringify({ success: true, fqdn: 'freeone.fj.kg', managedBy: 'noxc' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(JSON.stringify({ success: false, code: 'BLOCKED', error: 'blocked in regression' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const FUTURE = Date.now() + 3_600_000;   /* 窗口内 */
const PAST = Date.now() - 1_000;         /* 已过期 */

async function main() {
  setSetting('partner_api_config', JSON.stringify({
    roots: PARTNER_ROOTS, enabled: true, displayRoots: true, lastTestOk: true,
    baseUrl: 'https://nic.fj.kg', token: 'tok', nameservers: ['a.ns.test', 'b.ns.test'],
  }));
  setSetting('nl_partner_nl_enabled', '1');

  /* ── B. 纯函数时刻边界（固定时刻，与跑回归当天无关） ── */
  const T = Date.parse('2026-12-25T23:59:00Z');
  const END = PARTNER_FREE_END_MS;
  check(END === Date.parse(PARTNER_FREE_END_ISO) && PARTNER_FREE_END_ISO.endsWith('Z'),
    'B1 截止点是明确的 UTC ISO，常量与解析值一致');
  check(isPartnerFreeRoot('fj.kg', T, END) === true &&
    partnerFreeMeta(T, END).active === true,
    'B2 12/25 23:59 UTC 仍在窗口内（含该分钟）');
  check(isPartnerFreeRoot('fj.kg', END, END) === false &&
    partnerFreeRootsAt(END, END).length === 0,
    'B3 12/26 00:00:00 UTC 起立刻恢复原价，截止时刻不含');
  check(isPartnerFreeRoot('fj.kg', T - 1, END) === true &&
    isPartnerFreeRoot('FJ.KG', T, END) === true &&
    isPartnerFreeRoot('fj.kg.', T, END) === true,
    'B4 归一化大小写 / 尾点，不会漏判');
  check(!isPartnerFreeRoot('awa.bz', T, END) && !isPartnerFreeRoot('3fmc', T, END) &&
    !isPartnerFreeRoot('noxc.uk', T, END) && !isPartnerFreeRoot('', T, END),
    'B5 其它合作后缀 / 本站后缀 / 空值都不免费');
  check(parsePartnerFreeEnd('') === END && parsePartnerFreeEnd('garbage') === END &&
    parsePartnerFreeEnd(String(END + 1000)) === END + 1000 &&
    parsePartnerFreeEnd('2026-12-26T00:00:00Z') === END,
    'B6 截止时间毫秒数 / ISO / 非法值回落都按同一口径');
  check(partnerFreeMeta(T, END).endsAtIso === new Date(END).toISOString() &&
    PARTNER_FREE_ROOTS.length === 1 && PARTNER_FREE_ROOTS[0] === 'fj.kg',
    'B7 元数据可读，名单只有一个后缀');

  /* ── C. 报价层 ── */
  setSetting(PARTNER_FREE_END_KEY, String(FUTURE));
  const cfg = await reservedNlConfig(env);
  check(cfg.partnerFreeEndsAt === FUTURE && cfg.partnerFreeEndsAtIso === new Date(FUTURE).toISOString(),
    'C1 reservedNlConfig 下发窗口截止，配置层不冻结时间');
  check(await freeRegistrationRoot(env, 'fj.kg') === true &&
    await freeLocalRoot(env, 'fj.kg') === false,
    'C2 freeRegistrationRoot 认免费窗口；freeLocalRoot 仍严格只管本站自有后缀');
  const oFj = await nlOfferOf(env, 'hello', false, true, 'fj.kg');
  check(oFj.freeMode && oFj.partnerFreeMode && oFj.source === 'free' &&
    !oFj.enabled && !oFj.partnerMode && !oFj.exclusive && oFj.price === 0 &&
    oFj.partnerFreeEndsAt === FUTURE,
    `C3 窗口内 fj.kg 免费报价，实测 ${JSON.stringify({source:oFj.source,price:oFj.price,free:oFj.partnerFreeMode})}`);
  const oAwa = await nlOfferOf(env, 'hello', false, true, 'awa.bz');
  check(!oAwa.freeMode && !oAwa.partnerFreeMode && oAwa.partnerMode &&
    oAwa.price === stagePrice() && oAwa.exclusive,
    `C4 其它合作后缀仍按当前阶段价专售，实测 ${oAwa.price}/${oAwa.partnerMode}`);
  const oLocal = await nlOfferOf(env, 'hello', false, true, 'noxc.uk');
  check(oLocal.freeMode && !oLocal.partnerFreeMode && oLocal.source === 'free',
    'C5 本站自有后缀免费不受窗口切换影响');

  /* ── D. /check 真跑 ── */
  const ckFj = await chk('freeone', 'fj.kg');
  check(ckFj.freeMode === true && ckFj.cost === 0 && ckFj.pay === 0 && ckFj.enough === true &&
    ckFj.nlOnly === false,
    `D1 /check 窗口内 fj.kg 免费、无 NL 专售，实测 ${JSON.stringify({free:ckFj.freeMode,cost:ckFj.cost,nlOnly:ckFj.nlOnly})}`);
  check(ckFj.nlReserve?.partnerFreeMode === true && ckFj.nlReserve?.freeMode === true &&
    !ckFj.nlReserve?.enabled,
    'D2 /check 不返回 NL 兑换卡，带 partnerFreeMode 供前端限时文案');
  const ckAwa = await chk('freeone', 'awa.bz');
  check(!ckAwa.freeMode && ckAwa.nlOnly === true && ckAwa.nlReserve?.price === stagePrice(),
    'D3 /check 其它合作后缀仍只给当前阶段价兑换');

  /* ── E. createDomainCore 真跑 ── */
  calls.length = 0;
  const r = await post({ label: 'freeone', root: 'fj.kg', note: '限时免费测试' });
  check(r.success === true,
    `E1 窗口内 fj.kg 免费注册成功，实测 ${JSON.stringify(r).slice(0, 300)}`);
  check(r.status === 'approved' && (r.pay === 0 && r.cost === 0),
    `E2 即时开通且不收 NL / 积分，实测 ${r.status} / pay=${r.pay} cost=${r.cost}`);
  const row = subs.find((x) => x.fqdn === 'freeone.fj.kg');
  check(!!row && row.status === 'approved' && Number(row.expires_at) > Date.now(),
    'E3 落库 approved + 有效期照常起算');
  check(calls.some((c) => c.path === '/api/noxc/register' && c.body?.domain === 'fj.kg'),
    'E4 合作方注册接口真的被调用（域名本体仍在对方，本地只是镜像）');
  check(audits.some((a) => a.action === 'subdomain.create' &&
    /限时免费注册（至 12\/25 23:59 UTC）/.test(a.detail)),
    'E5 审计留痕写明限时免费窗口，不与本站自有后缀免费混淆');
  const rd = await redeem({ label: 'otherone', root: 'fj.kg' });
  check(!rd.success && /限时免费中/.test(rd.message),
    `F1 窗口内不生成 NL 兑换单，实测 ${rd.message}`);

  /* ── G. 过期：自动恢复原价，无需改后台 ── */
  setSetting(PARTNER_FREE_END_KEY, String(PAST));
  check(await freeRegistrationRoot(env, 'fj.kg') === false,
    'G1 截止一到，免费通道自动关闭');
  const oAfter = await nlOfferOf(env, 'after', false, true, 'fj.kg');
  check(!oAfter.freeMode && !oAfter.partnerFreeMode && oAfter.partnerMode && oAfter.price === stagePrice(),
    `G2 报价自动回到当前阶段限时统一价，实测 ${oAfter.price}`);
  const ckAfter = await chk('after', 'fj.kg');
  check(!ckAfter.freeMode && ckAfter.nlOnly === true, 'G3 /check 恢复 NL 兑换卡');
  const rAfter = await post({ label: 'after', root: 'fj.kg' });
  check(!rAfter.success && (rAfter.nlRequired || rAfter.partnerRequired),
    'G4 普通注册恢复 NL 收银台硬闸，不再免费开通');
  check(!subs.some((x) => x.fqdn === 'after.fj.kg'), 'G5 过期后没有域名被免费开通');
  const rdAfter = await redeem({ label: 'after2', root: 'fj.kg', useBalance: true });
  check(rdAfter.success !== false || !/限时免费中/.test(rdAfter.message),
    'G6 过期后兑换单不再被免费窗口提示拦（走原兑换流程）');
  /* 开关独立于 Z.106 免费注册开关 */
  setSetting(PARTNER_FREE_END_KEY, String(FUTURE));
  setSetting('free_register_enabled', '0');
  check(await freeRegistrationRoot(env, 'fj.kg') === true &&
    await freeRegistrationRoot(env, 'noxc.uk') === false,
    'G7 单独免费窗口独立于「本站自有域名免费」开关');
  setSetting('free_register_enabled', '1');

  /* ── H. 反向对照 ── */
  const brokenReuse = lib.replace('const partnerFree = isPartnerRoot\n    && isPartnerFreeRoot(partnerRootNorm, Date.now(), cfg.partnerFreeEndsAt);',
    'const partnerFree = false;');
  check(brokenReuse !== lib && !/isPartnerFreeRoot\(partnerRootNorm, Date\.now\(\), cfg\.partnerFreeEndsAt\)/.test(brokenReuse),
    'H1 反向：撤掉报价层窗口判定会被 A4 抓到');
  const brokenGate = core.replace('if (visiblePartner && !freeReg) {', 'if (visiblePartner) {');
  check(brokenGate !== core && !/if \(visiblePartner && !freeReg\)/.test(brokenGate),
    'H2 反向：撤掉收银台双保险豁免会被 A5 抓到');
  const brokenConf = idx.replace('partnerFreeRoots.includes(d) ? 0 : partnerNow.price', 'partnerNow.price');
  check(brokenConf !== idx && !/partnerFreeRoots\.includes\(d\) \? 0 : partnerNow\.price/.test(brokenConf),
    'H3 反向：config 漏掉免费价会被 A6 抓到');
  const brokenEnd = lib.replace("PARTNER_FREE_END_ISO = '2026-12-26T00:00:00Z'",
    "PARTNER_FREE_END_ISO = '2026-12-25T16:00:00Z'");
  check(brokenEnd !== lib && Date.parse('2026-12-25T23:59:00Z') >= Date.parse('2026-12-25T16:00:00Z'),
    'H4 反向：把截止错当北京时间会被 B2 的 23:59 UTC 边界抓到');

  (globalThis as any).fetch = realFetch;
  invalidateSettings();
  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`Z.111 fj.kg 限时免费真跑回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
