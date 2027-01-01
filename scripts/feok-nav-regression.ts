/**
 * Z.61 · 全站共享 feok 导航 + logo 还原回归
 *
 * 站长反馈：侧栏照抄了但 dashboard 界面没跟着改、导航项背后没做、
 * 还把 Noxc 的 logo 换成了对方的 mark。这轮把导航从首页抽成全站唯一一份，
 * 接回本站真实路由、还原 logo，并逐项断言不再回退。
 */
import fs from 'node:fs';
import { buildFeokNav, mountFeokNav } from '../src/html/feokNav.ts';
import { buildFeokFront } from '../src/html/feokFrontHtml.ts';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const ok: string[] = [];
const bad: string[] = [];
const check = (cond: unknown, msg: string) => (cond ? ok.push(msg) : bad.push(msg));

const FIX = 'scripts/fixtures/feok-front/';
const navTs = read('src/html/feokNav.ts');
const navFixture = read(FIX + 'nav.html.txt');
const patch = read(FIX + 'patch.ts');
const wiring = read(FIX + 'wiring-nav.css');
const app = read('src/app/App.tsx');
const mainTsx = read('src/app/main.tsx');
const home = read('src/app/pages/Home.tsx');
const css = read('src/html/feokFrontCss.ts');
const deploy = read('.github/workflows/deploy.yml');

function runChecks() {
  const nav = buildFeokNav();
  const front = buildFeokFront();

  /* ── A. 导航原文逐字照抄 ────────────────────────────────────────── */
  check(navTs.includes(navFixture), 'A1 · 源码导航 fixture 逐字出现在 feokNavHtml 常量中');
  check(navFixture.includes('<header class="mobile-bar">')
    && navFixture.includes('<dialog id="site-drawer"')
    && navFixture.includes('<aside class="desktop-sidebar"')
    && navFixture.includes('skip-link'),
    'A2 · 导航含 skip-link / 手机顶栏 / 抽屉 / 桌面侧栏四部分');
  check(nav !== navFixture && nav.includes('/img/logo.jpg'),
    'A3 · buildFeokNav() 走的是真实 patch，不是原样返回 fixture（反向对照）');
  check(typeof mountFeokNav === 'function', 'A4 · 导航交互由共享模块导出，首页与内页不再各写一份');

  /* ── B. logo 还原（站长的明确要求） ────────────────────────────────── */
  check(patch.includes("src=\"/img/logo.jpg\" data-logo-img")
    && /src="\\\/brand\\\/lezidomain-mark\\.png"/.test(patch),
    'B1 · patch 把对方 brand mark 换回本站 /img/logo.jpg');
  check(patch.includes('applyBranding'),
    'B2 · logo 接 applyBranding 的后台 logo_url，默认仍是本站图');
  check(nav.includes('/img/logo.jpg') && !nav.includes('lezidomain-mark')
    && front.includes('/img/logo.jpg') === false,
    'B3 · 导航产物用本站 logo；首页正文不含品牌 mark（导航由全站壳提供）');
  check(fs.existsSync('public/img/logo.jpg'), 'B4 · 本站 logo 文件存在');
  check(nav.includes('data-logo-img') && nav.includes('>Noxc<'),
    'B5 · 品牌名与 logo 都本站化');

  /* ── C. 导航项背后有真实页面，无死链 ─────────────────────────────── */
  const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const internal = hrefs.filter((h) => h.startsWith('/') && h !== '/');
  const routes = read('src/lib/spaRoutes.ts');
  /* Z.109：独立静态页（public/*.html）由 ASSETS 直出，刻意不进 SPA 回落清单；
     这类链接改验真实文件存在，其余导航项仍必须在 SPA 清单里，无死链口径不变。 */
  for (const h of [...new Set(internal)]) {
    const name = h.replace(/^\//, '').replace(/\.html$/, '');
    const standalone = h.endsWith('.html') && fs.existsSync('public/' + name + '.html');
    check(standalone || routes.includes("'" + name + "'"),
      'C1 · 导航 ' + h + (standalone ? ' 有 ASSETS 直出的真实静态页' : ' 在 SPA 回落清单里有真实页面'));
  }
  /* Z.155：/sponsor 已是真实赞助页，从死链清单里转正（C1 会校验它在 SPA 清单） */
  for (const dead of ['/status', '/domain-health', '/pages/documentation']) {
    check(!internal.includes(dead), 'C2 · 死链 ' + dead + ' 已从导航移除');
  }
  check(internal.includes('/sponsor') && routes.includes("'sponsor'"),
    'C2b · /sponsor 真源导航入口不再被删，背后有真实 SPA 页');
  for (const [href, label] of [
    ['/dashboard', '仪表盘'], ['/register', '注册域名'], ['/whois', '域名查询'],
    ['/profile', '个人资料'], ['/rewards', '奖励'], ['/energy', '能量支付'],
  ]) {
    check(new RegExp('href="' + href.replace('/', '\\/') + '"[\\s\\S]{0,400}<span>' + label + '</span>').test(nav),
      'C3 · 工作区入口 ' + href + '（' + label + '）在导航里');
  }
  check((nav.match(/工作区/g) || []).length === 2,
    'C4 · 桌面侧栏与手机抽屉各一份工作区分组');
  check(nav.includes('href="https://docs.noxc.uk"') && nav.includes('href="/announcements"')
    && nav.includes('https://github.com/wcvjk8tnz8-create/Noxc'),
    'C5 · 文档外跳 docs.noxc.uk、公告 / GitHub 都接到本站真实目标（公告是 Z.65 独立真页，不再指 /dashboard）');
  check(patch.includes('域名健康除外') && patch.includes('状态除外') && patch.includes('赞助除外'),
    'C6 · 上游真源 patch 的三项「除外」逐条写明原因（fixture 保持照抄）');
  check(!front.includes('赞助除外') && nav.includes('href="/sponsor"')
    && (nav.match(/href="\/sponsor"/g) || []).length >= 2,
    'C6b · Z.155 本站 PATCH 不再删赞助入口：抽屉与桌面侧栏各一份');

  /* ── D. 全站壳：首页与 dashboard 共用一份导航 ────────────────────── */
  /* Z.114：全站回到 b58c18d 初版，feok 导航源码与接线仍留仓（可一键回滚），
     但任何页面都不再挂 buildFeokNav 产物，统一走 reverie 透明壳。 */
  check(/function YunamoShell/.test(app)
    && /return <div className="yunamo-shell">/.test(app)
    && !/buildFeokNav|mountFeokNav/.test(app),
    'D1 · yunamo 全站壳，feok 导航源码留仓可一键回滚');
  check(/<YunamoShell>/.test(app) && (app.match(/<YunamoShell>/g) || []).length === 1
    && !/isHome/.test(app),
    'D2 · 所有路由（含首页与 dashboard）都过同一层壳，不做首页特例');
  check(!front.includes('mobile-bar') && !front.includes('desktop-sidebar'),
    'D3 · 首页正文不再自带第二份导航');
  check(patch.includes('FEOK_HOME_TRIM_NAV') && patch.includes('全站壳注入一份'),
    'D4 · 首页 nav 摘除是显式 patch，原文 fixture 不动');
  check(/import App from '\.\/App'/.test(mainTsx) && !/feokSkinCss|demoVisualCss/.test(mainTsx)
    && (mainTsx.match(/^import '\.\/styles\//gm) || []).length === 6
    && /yunamoRealCss/.test(mainTsx)
    && !/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(mainTsx)
    && /import '\.\/styles\/yunamo\.css'/.test(mainTsx),
    'yunamo · 功能入口 + 6 层底座、yunamo.css 收口、hero 真源注入');
  check(css.includes('export const feokNavScopedCss')
    && (css.match(/\.feok-nav-layer/g) || []).length > 800,
    'D6 · 导航 CSS 用独立作用域，不与首页 .feok-stage 混');
  check(wiring.includes('.feok-nav-layer :is(.mobile-bar')
    && !wiring.includes('.feok-nav-stage :is(button'),
    'D7 · 控件撤销规则只作用于导航子树，不会改内页内容区的按钮');
  check(wiring.includes('.feok-nav-content .topbar') && wiring.includes('display: none !important')
    && wiring.includes('margin-left: 0 !important'),
    'D8 · 内页旧 topbar / sidebar 收掉、.main 左边距归零');
  check(!home.includes('showModal') && !home.includes('closeDrawer'),
    'D9 · 首页不再重复挂一份导航交互');
  check(/feok-front-render\.py/.test(deploy) && /feok-nav-regression\.ts/.test(deploy),
    'D10 · 全站导航回归与浏览器实拍都进 CI');

  /* ── E. 反向对照 ─────────────────────────────────────────────────── */
  check(!nav.includes('lezidomain-mark') && read(FIX + 'home.html.txt').includes('lezidomain-mark'),
    'E1 · 原文 fixture 仍保留源码 mark，logo 还原只发生在 patch 层');
  check(navFixture.includes('href="/status"') && !nav.includes('href="/status"'),
    'E2 · 死链在原文里存在、在接线产物里被移除，断言会真挂');
  check(navTs.includes("from './feokFrontHtml.ts'"),
    'E3 · 导航与首页共用 FEOK_FRONT_PATCH，不会两边漂移');
}

runChecks();
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`Z.61 全站导航与 logo 还原回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
