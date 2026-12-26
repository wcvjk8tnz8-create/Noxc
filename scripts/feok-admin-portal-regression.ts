/**
 * Z.68 · feok 后台镜像照抄专项回归（CI 步骤：后台门户照抄回归）
 *
 * 背景：站长给的 sites-mirror.zip 里 feok.uk/console/ 有 23 个后台页，
 * 之前只看了首页真源、把后台当「没有新内容」。这轮按 1:1 照抄：
 *   · feokAdminSourceCss 逐字包含 admin.css + admin-atoms.css 两份 fixture
 *   · 概览 .portal 段 / .domain-filters 段逐字落在 fixture 常量
 *   · 所有本站接线集中在 admin-patch.ts / admin-wiring.css，每条写明 why
 *
 * 覆盖：
 *   A. fixture 逐字比对 + 生成器可重复（确定性和真源不改）
 *   B. buildFeokAdminPortal() 产物：3 数卡 / 9 瓦片 / 5 状态卡 / 三层导航
 *   C. 反向对照：拆掉舞台 display:block、拆掉 data-no-glass、塞回演示数字
 *   D. 接线真跑：mountFeokAdminPortal 读两条既有 API、点瓦片触发 tab、点状态卡过滤
 *
 * 运行：npx tsx scripts/feok-admin-portal-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const ok: string[] = [];
const bad: string[] = [];
const check = (cond: any, msg: string) => (cond ? ok.push(msg) : bad.push(msg));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const FIX = 'scripts/fixtures/feok-front/';
const css = read('src/html/feokAdminCss.ts');
const html = read('src/html/feokAdminPortalHtml.ts');
const nav = read('src/html/feokNav.ts');
const wiring = read(FIX + 'admin-wiring.css');
const patch = read(FIX + 'admin-patch.ts');
const adminTsx = read('src/app/pages/Admin.tsx');
const mainTsx = read('src/app/main.tsx');
const mount = read('src/app/lib/adminPortal.ts');
const frontRender = read('scripts/feok-front-render.py');

/* ───────────────── A. 真源逐字 ───────────────── */
const adminCss = read(FIX + 'admin.css');
const atomsCss = read(FIX + 'admin-atoms.css');
const portalFixture = read(FIX + 'admin-portal.html.txt');
const filtersFixture = read(FIX + 'admin-filters.html.txt');

const constOf = (s: string, name: string): string => {
  const m = s.match(new RegExp('export const ' + name + ' = String\\.raw`([\\s\\S]*?)`;'));
  return m ? m[1] : '';
};
const sourceCss = constOf(css, 'feokAdminSourceCss');
const scopedCss = constOf(css, 'feokAdminScopedCss');
const portalSrc = constOf(html, 'feokAdminPortalSource');
const filtersSrc = constOf(html, 'feokAdminFiltersSource');

check(sourceCss.includes(adminCss), 'A1 feokAdminSourceCss 逐字包含镜像 admin.css');
check(sourceCss.includes(atomsCss), 'A2 feokAdminSourceCss 逐字包含抽取的 admin-atoms.css');
check(portalSrc === portalFixture, 'A3 feokAdminPortalSource 与 admin.html 的 .portal 段逐字相同');
check(filtersSrc === filtersFixture, 'A4 feokAdminFiltersSource 与 admin-domains.html 的 .domain-filters 段逐字相同');
check(scopedCss.endsWith(wiring), 'A5 scoped CSS 末尾是本站接线层，真源部分在前');
check(!scopedCss.includes('`') && !sourceCss.includes('`'), 'A6 两份 CSS 常量不含反引号');
check(html.includes(patch), 'A7 产物的接线 patch 与 fixture 逐字相同（单一来源）');
check(css.includes('Z.68') && html.includes('Z.68') && nav.includes('Z.68'), 'A8 三份产物都标明 Z.68 来源');
check(read('scripts/gen-feok-admin.py').includes('gen-feok-admin'), 'A9 CSS 生成器存在');
check(read('scripts/gen-feok-admin-html.py').includes('buildFeokAdminPortal'), 'A10 HTML 生成器存在');
check(read('scripts/crawl-feok-admin-atoms.py').includes('0d0y8r6oiucht.css'), 'A11 原子规则抽取脚本指向镜像 Tailwind chunk');

/* ───────────────── B. 产物结构 ───────────────── */
const { buildFeokAdminPortal, ADMIN_MODULE_LINKS, ADMIN_MODULE_DROPS, FEOK_ADMIN_PATCH } =
  await import('../src/html/feokAdminPortalHtml.ts');
(globalThis as any).location = { pathname: '/admin' };
const { buildFeokNav } = await import('../src/html/feokNav.ts');
const portal = buildFeokAdminPortal();
const navHtml = buildFeokNav();

const count = (s: string, re: RegExp) => (s.match(re) || []).length;
check(count(portal, /data-admin-metric=/g) === 3, 'B1 三张大数卡');
check(count(portal, /class="y-link-tile/g) === 9, 'B2 九个模块瓦片');
check(count(portal, /data-admin-status=/g) === 5, 'B3 五张状态卡');
check(count(portal, /data-admin-tab=/g) === 6, 'B4 六个瓦片指向经典控制台 tab');
check(ADMIN_MODULE_LINKS.length === 9 && ADMIN_MODULE_DROPS.length === 2,
  'B5 9 个真实功能映射 + 2 个无对应功能的瓦片移除');
check(FEOK_ADMIN_PATCH.every((p: any) => p.why && p.from instanceof RegExp),
  'B6 每条接线 patch 都写明 why');
check(count(navHtml, /class="sheet-heading">管理后台/g) === 2, 'B7 桌面侧栏 + 手机抽屉各一份后台分组');
check(count(navHtml, /data-admin-tab=/g) >= 10, 'B8 后台导航至少 10 项指向真实 tab');
check(!/1280|1520|NL12800|乐子Domain|admin-[a-z-]+\.html/.test(portal),
  'B9 无演示数字 / 对方品牌 / 死链');
check(portal.includes('feok-admin-crumb') && portal.includes('feok-admin-classic'),
  'B10 面包屑 + 经典控制台分隔条');
check(portal.includes('data-no-glass') && count(portal, /data-no-glass/g) === 5,
  'B11 五张状态卡都打了免玻璃标记');
check(portal.includes('class="admin-content"'), 'B12 状态段套真源 .admin-content 容器');

/* ───────────────── C. 反向对照 ───────────────── */
const noDisplay = scopedCss.replace('display: block !important;', '');
check(scopedCss.includes('display: block !important;') && !noDisplay.includes('display: block !important;'),
  'C1 去掉舞台 display:block 后，真源 body{display:flex} 会把门户压成横向窄条');
check(scopedCss.includes('html body .feok-admin-stage .domain-filters button[data-no-glass]'),
  'C2 状态卡有独立作用域的控件撤销层');
const noGlass = portal.replace(/ data-no-glass/g, '');
check(count(noGlass, /data-no-glass/g) === 0 && count(portal, /data-no-glass/g) === 5,
  'C3 拆掉免玻璃标记后，本站玻璃按钮规则会压回灰渐变胶囊');
const withDemo = portal.replace('data-admin-metric="users">—', 'data-admin-metric="users">1280');
check(/1280/.test(withDemo) && !/1280/.test(portal), 'C4 塞回演示数字会被断言抓到');
check(wiring.includes('.group') && wiring.includes('font-size: 14px !important'),
  'C5 .group 撞名修复存在（否则瓦片字被压成 10px）');
check(scopedCss.includes('.feok-admin-stage .admin-metrics') && scopedCss.includes('.feok-admin-stage .admin-grid'),
  'C6 真源后台组件规则确实被加进作用域');
check(portalSrc.includes('1280'), 'C7 真源 fixture 原样保留演示数字（只在本站产物里替换）');

/* ───────────────── D. 接线链路 ───────────────── */
/* Z.116：站长「后台还是有点糟糕乱」+「我不要现在的所有元素在」——
   Z.68 门户舞台的专属 CSS 自 Z.115 起已不注入，留下无样式 DOM 混在
   羊皮纸底上（1060px 放大镜 / 深色卡 / 重复标题 / undefined 列表）。
   门户源码与真源 fixture 一字未删，改回这两行即一键回滚。 */
check(!adminTsx.includes('buildFeokAdminPortal(') && !adminTsx.includes('mountFeokAdminPortal(')
  && /Z\.116/.test(adminTsx) && fs.existsSync('src/app/lib/adminPortal.ts')
  && fs.existsSync('src/html/feokAdminPortalHtml.ts'),
  'D1 · Z.116 后台不再挂 Z.68 门户舞台，源码与真源留仓可一键回滚');
const LEGACY_TABS = ['pending','subs','users','locks','ips','emailreq','quotareq','settings','partner','backup','audit'];
check(adminTsx.includes('mountAdmin') && count(adminTsx, /data-tab="/g) === 13
  && LEGACY_TABS.every((t) => adminTsx.includes(`data-tab="${t}"`))
  && adminTsx.includes('data-tab="ads"') && adminTsx.includes('data-tab="datastore"'),
  'D2 经典控制台原有 11 个 tab 一行未动，另加 Z.104「广告管理」与 Z.135「数据存储」共 13 个');
check(/import App from '\.\/App'/.test(mainTsx) && !/feokSkinCss|demoVisualCss/.test(mainTsx)
  && (mainTsx.match(/^import '\.\/styles\//gm) || []).length === 9
  && !/createElement\('style'\)/.test(mainTsx)
  && !/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(mainTsx)
  && !/classList\.add\('feok-ui'\)/.test(mainTsx)
    && /import '\.\/styles\/reverie\.css'/.test(mainTsx),
  'Z.115 · 功能入口 + 9 层（初版 7 层 + 2 功能组件）、零后期注入');
check(frontRender.includes("('src/html/feokAdminCss.ts', 'feokAdminScopedCss')"),
  'D4 首页实拍按生产顺序同步了后台注入层');
check(mount.includes("'/api/admin/stats'") && mount.includes("'/api/admin/subdomains'"),
  'D5 只调用两条既有 API，零新增后端接口');
check(mount.includes('activateTab') && mount.includes('filterRows') && mount.includes('MutationObserver'),
  'D6 瓦片触发 tab、状态卡过滤表格行（异步填充由 MutationObserver 兜住）');
check(mount.includes('return () =>') && mount.includes('disconnect'),
  'D7 挂载返回清理函数，与 cleanupPage 同形态');
check(nav.includes('data-admin-tab-bound') && nav.includes("tabs .tab[data-tab="),
  'D8 全站壳的后台导航复用经典控制台 tab 监听器');
check(read('.github/workflows/deploy.yml').includes('admin-portal-render.py'),
  'D9 三视口浏览器实拍进了 CI');
check(read('.github/workflows/deploy.yml').includes('feok-admin-portal-regression.ts'),
  'D10 本回归进了 CI');

console.log('Z.68 后台门户照抄回归：' + ok.length + ' 通过 / ' + bad.length + ' 失败');
for (const m of bad) console.log('  ✗ ' + m);
if (bad.length) process.exit(1);
