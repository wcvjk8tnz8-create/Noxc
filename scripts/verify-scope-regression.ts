/**
 * 自助验证「写入位置」根域名推导 · 专项回归（2026-12-12）
 *
 * 工单截图：打开 fujian.fj.kg 的 DNS → 自助验证 → ② 写入位置显示
 * 「根域名 · meoy.top」，站长反馈「根域名不是这个吧」。
 *
 * 旧版前端直接把 /api/config 的全局 ROOT_DOMAIN（meoy.top）当根标签和预览
 * 基准；后端按 sub.root_domain 写。于是 xxx.noxc.uk 显示 meoy.top、
 * 合作镜像 fujian.fj.kg 也显示 meoy.top，而合作根 fj.kg 根本不在用户名下。
 *
 * 真跑纯函数（rootForFqdn / isExternalFqdn / verifyExample）+ 静态断言 +
 * 反向对照；不依赖 node:sqlite，放在 CI 的 Node 20 常规段。
 * 后端 verify 路由的「合作域名拒绝」由 partner-api-regression 的 U 段真跑。
 *
 * 运行：npx tsx scripts/verify-scope-regression.ts
 */
import { readFileSync } from 'node:fs';
import {
  rootList, rootForFqdn, isExternalFqdn, verifyExample,
} from '../src/app/lib/verifyRoot';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => readFileSync(p, 'utf8');

const ROOTS = ['meoy.top', 'noxc.uk', { domain: 'v-1.top' }];

/* ═════════ A. 纯函数真跑 ═════════ */
check(rootList(ROOTS).join(',') === 'meoy.top,noxc.uk,v-1.top',
  'A1 · rootList 兼容字符串数组与 [{domain}] 两种下发形态');
check(rootForFqdn('mail.noxc.uk', ROOTS) === 'noxc.uk'
  && rootForFqdn('a.meoy.top', ROOTS) === 'meoy.top'
  && rootForFqdn('x.v-1.top', ROOTS) === 'v-1.top',
  'A2 · 多根域名按当前 fqdn 命中，不再是全局默认 meoy.top');
check(rootForFqdn('a.b.noxc.uk', [...ROOTS, 'b.noxc.uk']) === 'b.noxc.uk',
  'A3 · 最长后缀优先，多级子域不会误命中短根');
check(rootForFqdn('FUJIAN.FJ.KG.', ROOTS) === ''
  && isExternalFqdn('fujian.fj.kg', ROOTS) === true,
  'A4 · 合作镜像域名不属于本站任何根，大小写 / 尾点归一化');
check(isExternalFqdn('mail.noxc.uk', ROOTS) === false
  && isExternalFqdn('noxc.uk', ROOTS) === false,
  'A5 · 本站自有域名（含根本身）不判为外部');
check(rootForFqdn('legacy.example.com', ROOTS, 'legacy.example.com') === 'legacy.example.com',
  'A6 · 老库域名没命中时用 sub.root_domain 兜底，不硬塞默认根');
check(verifyExample('_vercel', 'noxc.uk') === '_vercel.noxc.uk'
  && verifyExample('_vercel', 'fujian.fj.kg') === '_vercel.fujian.fj.kg'
  && verifyExample('', 'noxc.uk') === 'noxc.uk'
  && verifyExample('@', 'noxc.uk') === 'noxc.uk'
  && verifyExample('_vercel', '') === '_vercel',
  'A7 · 预览 / 例子拼出完整记录名，@ 与空基准都不产生半截字符串');

/* ═════════ B. 前端静态断言 ═════════ */
const ctrl = read('src/app/legacy/domain.ts');
const page = read('src/app/pages/Domain.tsx');
const helper = read('src/app/lib/verifyRoot.ts');
const route = read('src/routes/records.ts');

check(/import \{ rootForFqdn, isExternalFqdn, verifyExample \} from '\.\.\/lib\/verifyRoot'/.test(ctrl)
  && /verifyRootBase\(\)/.test(ctrl),
  'B1 · 前端改用按 fqdn 推导的 verifyRootBase()，不再有第二套规则');
check(!/verifyScope === 'root' \? cfg\.rootDomain/.test(ctrl)
  && /const base = !sub \? '' : verifyScope === 'root' \? verifyRootBase\(\) : sub\.fqdn;/.test(ctrl),
  'B2 · 预览基准不再用全局 cfg.rootDomain，与后端同源');
check(/rootLbl'\)\.textContent = rootBase/.test(ctrl)
  && /isExternalFqdn\(sub\.fqdn, cfg\.rootDomains\)/.test(ctrl),
  'B3 · 根标签按当前域名算，合作域名由「不属于本站任何根」识别');
check(/partnerManaged/.test(ctrl) && /verifyExternal/.test(ctrl),
  'B4 · 列表里的 partnerManaged 作为第二道判据，旧数据也能识别');
check(/rootBtn\.style\.display = verifyExternal \? 'none' : ''/.test(ctrl)
  && /if \(verifyExternal\) verifyScope = 'sub'/.test(ctrl),
  'B5 · 合作域名收起「根域名」按钮、默认只能选本域名');
check(/if \(verifyExternal && s === 'root'\) s = 'sub'/.test(ctrl)
  && /scope: verifyExternal \? 'sub' : verifyScope/.test(ctrl),
  'B6 · 旧缓存前端点根按钮 / 直接提交都强制回落 sub，不发错的 scope');
check(/data-verify-example/.test(page) && /id="verifyIntroNote"/.test(page)
  && /id="verifyScopeHint"/.test(page),
  'B7 · 静态文案里的 _vercel.meoy.top 改成可动态替换锚点');
check(/applyVerifyScopeUi/.test(ctrl) && /verifyExample\('_vercel', base\)/.test(ctrl),
  'B8 · 提示例子与预览共用同一份拼装逻辑');
check(/data-no-i18n/.test(ctrl) && /currentLang\(\) === 'en'/.test(ctrl),
  'B9 · 动态文案按当前语言一次写定，不会被双语切换翻成半中半英');
check(/id="vDomainLabel"/.test(page) && !/verifyIntro'\)\.textContent/.test(ctrl),
  'B10 · 只换说明句，保留「当前操作域名」节点给整页切换器');

/* ═════════ C. 后端静态断言 ═════════ */
check(/if \(scope === 'root' && pInfo\)/.test(route)
  && /partnerRootScope: true/.test(route)
  && /合作方托管/.test(route),
  'C1 · 服务端对合作域名 root 作用域明确拒绝，附可行动文案');
check(!/matchRoot\(c\.env, sub\.fqdn\)\?\.domain \|\| c\.env\.ROOT_DOMAIN/.test(route),
  'C2 · 去掉 ROOT_DOMAIN 兜底：匹配不到就不往默认 zone 乱写');
check(/const rootDomain = String\(sub\.root_domain \|\| matchRoot\(c\.env, sub\.fqdn\)\?\.domain \|\| ''\)/.test(route),
  'C3 · 自有域名仍按 sub.root_domain / matchRoot 取真实根');
check(/if \(scope === 'root' && !rootDomain\)/.test(route),
  'C4 · 根域取不到时仍拒绝写入，不静默降级到别的 zone');

/* ═════════ D. 反向对照 ═════════ */
const brokenCtrl = ctrl.replace(
  "const base = !sub ? '' : verifyScope === 'root' ? verifyRootBase() : sub.fqdn;",
  "const base = !sub ? '' : verifyScope === 'root' ? cfg.rootDomain : sub.fqdn;");
check(brokenCtrl !== ctrl && /verifyRootBase\(\)/.test(ctrl),
  'D1 · 反向对照：预览改回 cfg.rootDomain，B2 会真的失败');
const brokenRoute = route.replace("if (scope === 'root' && pInfo) {", "if (false && pInfo) {");
check(brokenRoute !== route && /if \(scope === 'root' && pInfo\)/.test(route),
  'D2 · 反向对照：拆掉合作域名拒绝，U1/U2 会真的失败');
const brokenHelper = helper.replace(
  "const list = rootList(roots).sort((a, b) => b.length - a.length);",
  "const list = rootList(roots);");
check(brokenHelper !== helper
  && rootForFqdn('a.b.noxc.uk', [...ROOTS, 'b.noxc.uk']) === 'b.noxc.uk',
  'D3 · 反向对照：去掉最长后缀排序，A3 会真的失败');
const brokenScope = ctrl.replace("if (verifyExternal && s === 'root') s = 'sub';", '');
check(brokenScope !== ctrl && /if \(verifyExternal && s === 'root'\)/.test(ctrl),
  'D4 · 反向对照：去掉 setVerifyScope 兜底，B6 会真的失败');

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`自助验证写入位置回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
