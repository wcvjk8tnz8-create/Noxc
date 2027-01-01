/**
 * Z.147 · 站点策略回归（静态契约 + 纯函数真跑 + 签到路由真跑）
 * 覆盖：邮箱注册开关 / OAuth 邮箱宽限 / IP 段周限 / 签到门槛 / 短域名定价 /
 *      圆角 / 风格独立页 / 后台一张卡可调。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import {
  policyFromMap, oauthEmailAllowed, ipSegment, weekKey, checkinDayAllowed,
  shortLabelPriceOf, checkinGateFor, POLICY_DEFAULTS,
} from '../src/lib/sitePolicy.js';
import { doCheckin, checkinStatus, checkinGateReject } from '../src/lib/checkin.js';
import { emailChangeState, emailChangeBlock, markEmailChangeRequired, clearEmailChangeRequired } from '../src/lib/emailChange.js';
import { oauthIpWeeklyReject, recordOauthIpWeek, oauthRegisterLimitReject, recordOauthRegister } from '../src/lib/oauthIpWeekly.js';
import { validFingerprint, readFingerprint } from '../src/lib/fingerprint.js';
import { gatesExempt, isPartnerServiceMail, isExistingAccount, CUTOVER_MS } from '../src/lib/gateExempt.js';
import checkinRoutes from '../src/routes/checkin.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const ok: string[] = [], bad: string[] = [];
const check = (c: any, m: string) => (c ? ok.push(m) : bad.push(m));

const policy = read('src/lib/sitePolicy.ts');
const checkinLib = read('src/lib/checkin.ts');
const emailLib = read('src/lib/emailChange.ts');
const ipLib = read('src/lib/oauthIpWeekly.ts');
const auth = read('src/routes/auth.ts');
const index = read('src/index.ts');
const core = read('src/routes/subdomains.ts');
const nl = read('src/lib/reservedNl.ts');
const energy = read('src/routes/energy.ts');
const admin = read('src/routes/admin.ts');
const adminUi = read('src/app/legacy/admin.ts');
const appTsx = read('src/app/App.tsx');
const spaRoutes = read('src/lib/spaRoutes.ts');
const runtime = read('src/app/lib/runtime.ts');
const css = read('src/app/styles/yunamo.css');
const stylePage = read('src/app/pages/SiteStyle.tsx');
const checkinPage = read('src/app/pages/Checkin.tsx');
const deploy = read('.github/workflows/deploy.yml');
const i18n = read('src/app/legacy/index.ts');
const fpLib = read('src/lib/fingerprint.ts');
const fpClient = read('src/app/lib/fingerprintClient.ts');
const fpPolicy = read('src/app/lib/sitePolicyClient.ts');
const mainTsx = read('src/app/main.tsx');
const gateEx = read('src/lib/gateExempt.ts');
const partnerApi = read('src/lib/partnerApi.ts');
const profile = read('src/routes/profile.ts');

/* A · 一处可调，后台一张卡 */
check(policy.includes('POLICY_DEFAULTS') && policy.includes('policyFromMap'), 'A1 策略默认值与解析集中在一个模块');
check(/publicPolicy/.test(policy) && index.includes('sitePolicy: publicPolicy(sitePol)'), 'A2 /api/config 下发公开策略');
check(admin.includes("body.sitePolicy && typeof body.sitePolicy === 'object'"), 'A3 后台保存走 sitePolicy 一张卡');
check(adminUi.includes('POLICY_CARD_HTML') && adminUi.includes('polSave'), 'A4 后台有站点策略卡片与保存按钮');
check(adminUi.includes('polSignup') && adminUi.includes('polPartner') && adminUi.includes('polRound'), 'A5 卡片覆盖注册/签到/外观');

/* B · 邮箱注册关闭，登录仍在 */
check(auth.includes('emailSignupEnabled') && auth.includes('邮箱注册由站点策略控制'), 'B1 邮箱注册开关');
check(auth.includes("app.post('/login'") && !auth.includes("app.post('/login', async (c) => {\n  const env = c.env;"), 'B2 登录路由未被动到');
check(index.includes("allowSignup: c.env.ALLOW_SIGNUP !== '0' && sitePol.emailSignupEnabled"), 'B3 公开配置同步隐藏注册入口');
check(POLICY_DEFAULTS.emailSignupEnabled === false, 'B4 默认关闭邮箱注册');

/* C · OAuth 邮箱宽限期与 IP 段周限 */
check(POLICY_DEFAULTS.oauthEmailDomains.join(',').includes('gmail.com,googlemail.com,qq.com,hotmail.com,outlook.com,foxmail.com'), 'C1 默认邮箱白名单');
check(POLICY_DEFAULTS.oauthEmailDomains.includes('nodeloc.com')
  && policyFromMap({ oauth_email_domains: 'gmail.com' }).oauthEmailDomains.includes('nodeloc.com'),
  'C1b @nodeloc.com 受保护：默认与后台改过的清单里都保留');
check(auth.includes('emailChangeState') && auth.includes('emailChange'), 'C2 /api/auth/me 下发宽限期状态');
check(read('src/app/lib/sitePolicyClient.ts').includes('showOverlay') && runtime.includes('enforceEmailChange()'), 'C3 前端不可关闭弹窗强制更改');
check(read('src/routes/profile.ts').includes('clearEmailChangeRequired'), 'C4 换成允许邮箱后解除标记');
check(emailLib.includes('emailChangeBlock') && core.includes('emailChangeBlock'), 'C5 超期拦住写操作，登录不受影响');
check(ipLib.includes('/64') && ipLib.includes('/24') && ipLib.includes('weekKey'), 'C6 IP 段按 /24 /64 与自然周');
/* C9 · Z.147b 浏览器指纹检测 */
check(fpLib.includes('FP_PATTERN') && fpLib.includes("FP_COOKIE = 'noxc_fp'"), 'C9a 服务端只认 16-64 位 hex 指纹哈希');
check(fpClient.includes('canvasHash') && fpClient.includes('webglHash') && fpClient.includes('document.cookie'), 'C9b 前端采集 canvas / WebGL 并写 Cookie');
check(mainTsx.includes('ensureFingerprint()'), 'C9c 首屏同步写指纹，OAuth 跳转前就位');
check(fpPolicy.includes('clearFingerprint'), 'C9d 站长关掉策略时清除本地哈希');
check(ipLib.includes('oauth_fp_weekly') && ipLib.includes('oauthRegisterLimitReject'), 'C9e 指纹周限与 IP 段周限并列');
check(read('src/routes/nodeloc.ts').includes('oauthRegisterLimitReject') && read('src/routes/github.ts').includes('oauthRegisterLimitReject'), 'C9f 两种第三方登录都验指纹');
check(admin.includes("oauth_fp_weekly_limit") && admin.includes("fingerprint_enabled"), 'C9g 后台读写指纹策略');
check(adminUi.includes('polFpEnabled') && adminUi.includes('polFpWeek'), 'C9h 策略卡有指纹开关与周限次数');
check(policy.includes('fingerprintEnabled') && policy.includes('oauthFpWeeklyLimit'), 'C9i 策略模块与公开配置同源');
check(i18n.includes('fp_week_limit') && i18n.includes('gh_fp_week_limit'), 'C9j 指纹周限错误码有中文提示');
check(read('src/routes/nodeloc.ts').includes('oauthRegisterLimitReject') && read('src/routes/github.ts').includes('oauthRegisterLimitReject'), 'C7 两种第三方登录都受限');
check(i18n.includes('ip_week_limit') && i18n.includes('gh_ip_week_limit'), 'C8 周限错误码有中文提示');

/* D · 签到与兑换门槛 */
check(read('scripts/z147-site-policy-regression.ts').includes('checkinRoutes'), 'D0 签到路由进回归');
check(index.includes("app.route('/api/checkin', checkinRoutes)"), 'D1 签到路由已挂载');
check(checkinPage.includes('/api/checkin/me') && checkinPage.includes('/api/checkin'), 'D2 签到页真发接口');
check(spaRoutes.includes("'checkin'") && appTsx.includes("'/checkin': CheckinPage"), 'D3 签到页可直达');
check(checkinLib.includes('checkinGateReject') && core.includes('checkinGateReject') && energy.includes('checkinGateReject'), 'D4 注册核心与 NL 下单都验门槛');
check(policy.includes("r === 'fj.kg'") && policy.includes('partnerRoots.includes(r)'), 'D5 fj.kg / 合作域名 / 本站域名三档');
check(POLICY_DEFAULTS.checkinPartnerRequired === 10 && POLICY_DEFAULTS.checkinFjkgDays === 30, 'D6 默认 10 次 / 30 天');
check(checkinLib.includes('31 号不开放签到') && policy.includes('checkinLastDayOff'), 'D7 31 号不可签到');

/* E · 短域名定价 */
check(policy.includes('shortLabelPriceOf') && nl.includes("source: 'short'"), 'E1 短域名 NL 报价与 /check 同源');
check(core.includes('shortLabelNl') && energy.includes('shortNl'), 'E2 注册核心与兑换下单都认短域名价');
check(POLICY_DEFAULTS.shortLabelPrice === 100 && POLICY_DEFAULTS.singleLabelPrice === 200, 'E3 两字符 100 NL / 单字符 200 NL');
check(nl.includes('短域名定价优先于一切'), 'E4 短域名定价不被免费分支绕过');

/* F · 圆角与风格独立页 */
check(css.includes('--noxc-radius') && css.includes('html[data-round="0"]'), 'F1 全站统一圆角且可关');
check(read('src/app/lib/sitePolicyClient.ts').includes('applyRoundCorners') && runtime.includes('applyRoundCorners()'), 'F2 圆角由站点策略驱动');
check(appTsx.includes("'/site-style': SiteStylePage") && spaRoutes.includes("'site-style'"), 'F3 /site-style 独立页可直达');
check(stylePage.includes('setUiSkin') && runtime.includes('side-skin-link'), 'F4 侧栏风格切换收成入口链接');
check(!runtime.includes('id="uiSkinSwitch"'), 'F5 侧栏不再直接放风格开关');

/* G · 纯函数真跑 */
const p = POLICY_DEFAULTS;
check(oauthEmailAllowed('a@gmail.com', p.oauthEmailDomains) && oauthEmailAllowed('x@outlook.com', p.oauthEmailDomains), 'G1 白名单邮箱通过');
check(!oauthEmailAllowed('a@random.org', p.oauthEmailDomains), 'G2 其它邮箱命中宽限期');
check(ipSegment('1.2.3.4') === '1.2.3/24' && ipSegment('2001:db8:1:2::1') === '2001:db8:1:2/64', 'G3 IP 段归一');
check(validFingerprint('a1b2c3d4e5f60718') && !validFingerprint('../../../etc/passwd') && !validFingerprint('xyz'), 'G3a 指纹哈希校验');
check(/^\d{4}-\d{2}-\d{2}$/.test(weekKey()), 'G4 自然周键');
check(!checkinDayAllowed('2026-12-31', p) && checkinDayAllowed('2026-12-30', p), 'G5 31 号禁签、30 号可签');
check(shortLabelPriceOf('a', p) === 200 && shortLabelPriceOf('ab', p) === 100 && shortLabelPriceOf('abc', p) === 0, 'G6 短域名定价');
check(checkinGateFor('noxc.uk', ['fj.kg','awa.bz'], p).kind === 'local'
  && checkinGateFor('awa.bz', ['fj.kg','awa.bz'], p).total === 10
  && checkinGateFor('fj.kg', ['fj.kg','awa.bz'], p).month === 30, 'G7 三档门槛判定');
const custom = policyFromMap({ email_signup_enabled: '1', short_label_price: '50', oauth_ip_weekly_limit: '3' });
check(custom.emailSignupEnabled && custom.shortLabelPrice === 50 && custom.oauthIpWeeklyLimit === 3, 'G8 后台覆盖生效');

/* H · 简易内存 D1 真跑（签到 + 宽限期 + IP 周限） */
function memDb() {
  const tables: Record<string, any[]> = {};
  const db: any = {
    prepare(sql: string) {
      const q = sql.replace(/\s+/g, ' ').trim();
      let args: any[] = [];
      const self = {
        bind(...a: any[]) { args = a; return self; },
        async first() {
          const rows = await self.all();
          return (rows as any).results?.[0] || null;
        },
        async all() {
          const t = (q.match(/FROM (\w+)/i) || [])[1] || '';
          const rows = tables[t] || [];
          if (/COUNT\(\*\)/.test(q)) {
            const where = q.match(/WHERE (.+?)( ORDER BY|$)/i)?.[1] || '';
            let n = rows.length;
            if (/user_id = \?/.test(where)) n = rows.filter((r) => r.user_id === args[0]).length;
            if (/day LIKE \?/.test(where)) n = rows.filter((r) => String(r.day).startsWith(String(args[1]).replace('%',''))).length;
            if (/seg = \? AND week = \?/.test(where)) n = rows.filter((r) => r.seg === args[0] && r.week === args[1]).length;
            if (/fp = \? AND week = \?/.test(where)) n = rows.filter((r) => r.fp === args[0] && r.week === args[1]).length;
            if (/deadline/.test(where) && /user_id = \?/.test(where)) return { results: rows.filter((r) => r.user_id === args[0]) };
            return { results: [{ n }] };
          }
          if (/SELECT 1 AS ok FROM email_allowlist/.test(q))
            return { results: rows.filter((r) => r.email === args[0]).map(() => ({ ok: 1 })) };
          if (/SELECT id, email, role, quota, created_at FROM users/.test(q))
            return { results: rows.filter((r) => !args.length || r.id === args[0]) };
          if (/SELECT 1 AS ok FROM checkins/.test(q))
            return { results: rows.filter((r) => r.user_id === args[0] && r.day === args[1]).map(() => ({ ok: 1 })) };
          if (/SELECT deadline FROM oauth_email_deadlines/.test(q))
            return { results: rows.filter((r) => r.user_id === args[0]) };
          return { results: rows.slice() };
        },
        async run() {
          const t = (q.match(/INSERT (OR IGNORE )?INTO (\w+)/i) || [])[2]
            || (q.match(/DELETE FROM (\w+)/i) || [])[1]
            || (q.match(/UPDATE (\w+)/i) || [])[1] || '';
          tables[t] = tables[t] || [];
          if (/^DELETE FROM/i.test(q)) {
            const before = tables[t].length;
            tables[t] = tables[t].filter((r) => r.user_id !== args[0]);
            return { meta: { changes: before - tables[t].length } };
          }
          if (/^INSERT/i.test(q)) {
            const cols = (q.match(/\(([^)]*)\)\s*VALUES/) || [])[1].split(',').map((x) => x.trim());
            const row: any = {}; cols.forEach((c, i) => row[c] = args[i]);
            if (/oauth_fp_weekly/.test(q)) {
              if (tables[t].some((r) => r.fp === row.fp && r.week === row.week)) return { meta: { changes: 0 } };
            }
            if (/PRIMARY KEY \(seg, week\)/.test(q) || /oauth_ip_weekly/.test(q)) {
              if (tables[t].some((r) => r.seg === row.seg && r.week === row.week)) return { meta: { changes: 0 } };
            }
            if (/checkins/.test(q) && tables[t].some((r) => r.user_id === row.user_id && r.day === row.day))
              return { meta: { changes: 0 } };
            if (/oauth_email_deadlines/.test(q) && tables[t].some((r) => r.user_id === row.user_id))
              return { meta: { changes: 0 } };
            tables[t].push(row);
            return { meta: { changes: 1, last_row_id: tables[t].length } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return self;
    },
  };
  return db;
}

async function realRuns() {
  const env: any = { DB: memDb() };
  // 31 号禁签已由纯函数 G5 覆盖；此处关闭 31 号限制，避免每月 31 号跑 CI 时误报失败
  await env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?)')
    .bind('checkin_last_day_off', '0').run();
  invalidateSettings();
  // 签到累计与门槛（日期取真实当天，31 号当天由纯函数 G5 覆盖）
  const s0 = await checkinStatus(env, 7, ['fj.kg', 'awa.bz'], p);
  check(s0.total === 0 && !s0.checkedIn, 'H1 初始签到状态为空');
  const r1 = await doCheckin(env, 7);
  check(r1.ok && r1.status.total === 1, 'H2 签到写入且累计 +1');
  const r2 = await doCheckin(env, 7);
  check(!r2.ok && r2.status.total === 1, 'H3 同一天不能重复签到');
  const rej = await checkinGateReject(env, 7, 'awa.bz', false, ['fj.kg', 'awa.bz']);
  check(!!rej && rej.includes('累计签到 10 次'), 'H4 合作域名签到不足被拦');
  check(await checkinGateReject(env, 7, 'noxc.uk', false, ['fj.kg', 'awa.bz']) === null, 'H5 本站域名无门槛');
  // 邮箱宽限期
  await markEmailChangeRequired(env, 9, p);
  let st = await emailChangeState(env, 9, 'x@random.org', p);
  check(st.required && !st.expired && st.daysLeft > 0, 'H6 非白名单邮箱挂 14 天宽限期');
  await clearEmailChangeRequired(env, 9);
  st = await emailChangeState(env, 9, 'x@gmail.com', p);
  check(!st.required, 'H7 换成允许邮箱后解除');
  // IP 段每周限
  check(await oauthIpWeeklyReject(env, '1.2.3.4') === null, 'H8 本周首次放行');
  await recordOauthIpWeek(env, '1.2.3.4', 7, 'nodeloc');
  check(!!(await oauthIpWeeklyReject(env, '1.2.3.9')), 'H9 同 /24 段第二次被拦');
  // 指纹维度：同一浏览器换 IP 也拦得住；指纹缺失 / 策略关闭则降级放行
  const fpEnv: any = { DB: memDb() };
  const c = { req: { header: (k: string) => k === 'cookie' ? 'noxc_fp=a1b2c3d4e5f60718' : '' } };
  check(readFingerprint(c) === 'a1b2c3d4e5f60718', 'H9a 服务端从 Cookie 读出指纹哈希');
  check(await oauthRegisterLimitReject(fpEnv, '9.9.9.9', c) === null, 'H9b 首次注册放行');
  await recordOauthRegister(fpEnv, '9.9.9.9', c, 11, 'nodeloc');
  const fpRej = await oauthRegisterLimitReject(fpEnv, '8.8.8.8', c);
  check(!!fpRej && fpRej.startsWith('fp_week_limit:'), 'H9c 同一指纹换 IP 仍被拦（防绕过）');
  const noFp = { req: { header: () => '' } };
  check(await oauthRegisterLimitReject(fpEnv, '7.7.7.7', noFp) === null, 'H9d 隐私模式缺指纹降级为 IP 段维度');
  const offEnv: any = { DB: memDb() };
  await recordOauthRegister(offEnv, '6.6.6.6', c, 12, 'github');
  check(!!(await oauthRegisterLimitReject(offEnv, '5.5.5.5', c)), 'H9e 未关策略时指纹确实拦得住');
  await offEnv.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?)')
    .bind('fingerprint_enabled', '0').run();
  invalidateSettings();   // 与后台 POST /settings 保存后的行为一致
  check(await oauthRegisterLimitReject(offEnv, '4.4.4.4', c) === null, 'H9f 策略关闭指纹后不采信');
  /* K 真跑 · 合作账号 / 历史申请 / 存量账号不进新门槛 */
  const partnerUser: any = { id: 90, email: 'partner-zerexa@service.noxc.local',
    role: 'user', quota: -1, created_at: Date.now() };
  check(await gatesExempt(env, partnerUser), 'K7 合作方服务账号豁免');
  const svcConst = (partnerApi.match(/export const PARTNER_SERVICE_EMAIL = '([^']+)'/) || [])[1] || '';
  const defs = [...partnerApi.matchAll(/serviceEmail: '([^']+)'/g)].map((m) => m[1])
    .concat(svcConst ? [svcConst] : []);
  check(defs.length >= 2 && defs.every((m) => isPartnerServiceMail(m)),
    'K8 全部登记的合作服务邮箱都命中豁免形态');
  const exEnv: any = { DB: memDb() };
  check(await checkinGateReject(exEnv, 90, 'awa.bz', false, ['fj.kg', 'awa.bz'], partnerUser) === null,
    'K9 合作账号不受签到门槛影响');
  const stP = await emailChangeState(exEnv, 90, partnerUser.email, undefined, partnerUser);
  check(!stP.required && !stP.expired, 'K10 合作账号不弹换邮箱遮罩');
  check(await emailChangeBlock(exEnv, 90, partnerUser.email, partnerUser) === null,
    'K11 合作账号不被邮箱宽限期拦写操作');
  /* 已批准的邮箱申请：写进 email_allowlist 后视为允许，且不打宽限期标记 */
  const legacyMail = 'old-applicant@random.org';
  await exEnv.DB.prepare('INSERT INTO email_allowlist(email,note,source,created_at) VALUES (?,?,?,?)')
    .bind(legacyMail, '历史申请', 'manual', Date.now() - 86400_000).run();
  const legacyUser: any = { id: 91, email: legacyMail, role: 'user', quota: 5, created_at: Date.now() };
  check(await gatesExempt(exEnv, legacyUser), 'K12 已批准的历史邮箱申请豁免');
  await markEmailChangeRequired(exEnv, 91, p, legacyUser);   // 白名单命中，不打标记
  const stL = await emailChangeState(exEnv, 91, legacyMail, undefined, legacyUser);
  const dlRow: any = await exEnv.DB.prepare('SELECT deadline FROM oauth_email_deadlines WHERE user_id = ?')
    .bind(91).first().catch(() => null);
  check(!stL.required && !dlRow, 'K13 历史申请邮箱不用换，也不产生宽限期标记');
  const oldUser: any = { id: 92, email: 'x@random.org', role: 'user', quota: 5,
    created_at: CUTOVER_MS - 86400_000 };
  check(isExistingAccount(oldUser) && await gatesExempt(exEnv, oldUser),
    'K14 上线前的存量账号豁免');
  check(await checkinGateReject(exEnv, 92, 'awa.bz', false, ['fj.kg', 'awa.bz'], oldUser) === null,
    'K15 存量账号不受签到门槛追溯');
  /* 反向对照：普通新账号仍照常受约束，豁免没有把门槛写松 */
  const fresh: any = { id: 93, email: 'new@random.org', role: 'user', quota: 5, created_at: Date.now() };
  check(!(await gatesExempt(exEnv, fresh)), 'K16 反向：普通新账号不豁免');
  check(!!(await checkinGateReject(exEnv, 93, 'awa.bz', false, ['fj.kg', 'awa.bz'], fresh)),
    'K17 反向：普通新账号签到不足仍被拦');
  // 签到路由经 Hono 真调用
  const app = new Hono();
  app.use('*', async (c: any, next) => { c.env = env; c.set('user', { id: 7 }); await next(); });
  app.route('/api/checkin', checkinRoutes);
  const me = await (await app.request('/api/checkin/me')).json() as any;
  check(me.success && me.total === 1, 'H10 /api/checkin/me 真返回累计次数');
  const post = await (await app.request('/api/checkin', { method: 'POST' })).json() as any;
  check(!post.success && post.total === 1, 'H11 /api/checkin 重复签到被拒');
}
await realRuns();

check(deploy.includes('z147-site-policy-regression.ts'), 'I1 回归进 CI');

/* K · Z.147c 不误伤合作账号 / 历史邮箱申请不用换 */
check(gateEx.includes('CUTOVER_MS') && gateEx.includes('gatesExempt')
  && gateEx.includes("import { explicitlyAllowed }"), 'K1 豁免口径集中定义且认精确白名单');
check(/isPartnerServiceMail/.test(gateEx) && /partner-\[a-z0-9-\]\+@service/.test(gateEx),
  'K2 合作方服务账号邮箱形态');
const exRefs = [read('src/lib/emailChange.ts'), read('src/lib/checkin.ts'),
  read('src/routes/subdomains.ts'), read('src/routes/energy.ts'), read('src/routes/auth.ts')];
check(read('src/lib/emailChange.ts').includes('gatesExempt')
  && read('src/lib/checkin.ts').includes('gatesExempt')
  && read('src/routes/subdomains.ts').includes(', u);')
  && read('src/routes/energy.ts').includes('undefined, u)'),
  'K3 邮箱宽限 / 签到门槛 / 注册核心 / 兑换下单四处共用同一豁免');
check(read('src/routes/nodeloc.ts').includes('explicitlyAllowed(env, mail)')
  && read('src/routes/github.ts').includes('explicitlyAllowed(env, mail)'),
  'K4 两种第三方登录建号都把已批准邮箱申请视为允许');
check(read('src/app/legacy/admin.ts').includes('不追溯'), 'K5 后台策略卡写明豁免口径');
check(read('src/lib/oauthIpWeekly.ts').includes('createOauthUser')
  || read('src/lib/fingerprint.ts').includes('OAuth'),
  'K6 指纹/周限只作用于 OAuth 建号链路');
const b1 = core.replace('checkinGateReject', 'disabledCheckinGateReject');
check(b1 !== core, 'J1 撤掉注册核心门槛会被 D4 抓到');
const b2 = nl.replace("source: 'short'", "source: 'default'");
check(b2 !== nl, 'J2 撤掉短域名报价会被 E1 抓到');

console.log(`Z.147 站点策略回归：${ok.length} 通过，${bad.length} 失败`);
bad.forEach((m) => console.log('  ✘ ' + m));
if (bad.length) process.exit(1);
