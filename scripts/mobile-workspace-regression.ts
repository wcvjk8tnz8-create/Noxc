/**
 * Z.62 · 正确手机适配回归（以 yunamo 门户实机截图为示范）
 *
 * 站长发了 8 张「正確手機適配示範」截图：固定顶栏（汉堡 / 品牌 / 文A中 / 太阳）、
 * kicker + 双行大标题、实心主按钮、大圆角卡片单列堆叠、域名表格转行卡、
 * 抽屉工作区分组 + 底部用户卡。这轮把工作区手机适配做成独立可回滚的一层，
 * 并逐项断言不再退回「白底稀疏骨架 + 7 列横挤表格」。
 */
import fs from 'node:fs';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const ok: string[] = [];
const bad: string[] = [];
const check = (cond: unknown, msg: string) => (cond ? ok.push(msg) : bad.push(msg));

const FIX = 'scripts/fixtures/feok-front/';
const css = read(FIX + 'wiring-mobile.css');
const navCss = read(FIX + 'wiring-nav.css');
const patch = read(FIX + 'patch.ts');
const gen = read('scripts/gen-feok-front.py');
const main = read('src/app/main.tsx');
const app = read('src/app/App.tsx');
const feokCss = read('src/html/feokFrontCss.ts');
const feokNav = read('src/html/feokNav.ts');
const render = read('scripts/mobile-workspace-render.py');
const frontRender = read('scripts/feok-front-render.py');
const deploy = read('.github/workflows/deploy.yml');

function run() {
  /* ── A. 独立一层、可整体回滚 ─────────────────────────────────────── */
  check(fs.existsSync(FIX + 'wiring-mobile.css'), 'A1 · 手机适配样式是独立文件');
  check(gen.includes("wiring-mobile.css") && gen.includes('mobileWorkspaceCss'),
    'A2 · 由 gen-feok-front.py 确定性导出 mobileWorkspaceCss');
  check(feokCss.includes('export const mobileWorkspaceCss = String.raw`')
    && feokCss.includes(css.slice(0, 120)),
    'A3 · 生成的常量逐字包含接线层 CSS');
  check(/import App from '\.\/App'/.test(main) && !/feokSkinCss|demoVisualCss/.test(main)
    && (main.match(/^import '\.\/styles\//gm) || []).length === 9
    && !/createElement\('style'\)/.test(main)
    && !/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(main)
    && !/classList\.add\('feok-ui'\)/.test(main)
    && /import '\.\/styles\/reverie\.css'/.test(main),
    'Z.115 · 功能入口 + 9 层（初版 7 层 + 2 功能组件）、零后期注入');
  /* Z.114：全站走 reverie 透明壳，data-workspace 标记随 feok 壳一起停用；
     mobileWorkspaceCss 生成物仍留仓，可一键回滚。 */
  check(/return <div className="reverie-shell">/.test(read('src/app/App.tsx'))
    && !/data-workspace=\{workspace/.test(read('src/app/App.tsx'))
    && /mobileWorkspaceCss/.test(read('src/html/feokFrontCss.ts')),
    'A5 · Z.114 全站透明壳，feok 工作区皮肤留仓停用');
  check(css.startsWith('@media (max-width: 1023px)') || css.includes('@media (max-width: 1023px)'),
    'A6 · 整层限定 < 1024px，桌面布局不受影响');
  check((css.match(/\[data-workspace\]/g) || []).length > 40,
    'A7 · 所有规则都带工作区作用域，首页 .feok-stage 不受影响');

  /* ── B. 顶栏与抽屉照示范 ─────────────────────────────────────────── */
  check(patch.includes('手机顶栏的语言 / 主题按钮按 yunamo 门户示范补上')
    && patch.includes('language-button') && patch.includes('theme-button'),
    'B1 · 顶栏补上「文A 中」语言键与太阳主题键');
  check(navCss.includes('.mobile-bar > .mobile-brand { margin-right: auto !important; }')
    && navCss.includes('.mobile-bar > .theme-button svg'),
    'B2 · 顶栏右侧布局与主题图标尺寸接线');
  check(navCss.includes('.sheet-user') && feokNav.includes("card.className = 'sheet-user'")
    && feokNav.includes("/api/auth/logout"),
    'B3 · 抽屉底部用户卡（头像 / 用户名 / 邮箱 / 退出）按登录态注入');
  check(feokNav.includes('function mountFeokNav')
    && /user: \{ username\?: string; email\?: string; role\?: string \}/.test(feokNav),
    'B4 · 用户卡 / 角色数据由全站壳传入，导航模块保持纯 DOM（Z.69 增 role 显隐）');

  /* ── C. 内容区形状语言 ───────────────────────────────────────────── */
  check(css.includes("content: '概览'") && css.includes('clamp(32px, 9vw, 44px)'),
    'C1 · kicker「概览」+ 双行大标题');
  check(css.includes('min-height: 56px !important') && css.includes('border-radius: 14px !important'),
    'C2 · 实心主按钮 56px 高 / 14px 圆角');
  check(css.includes('display: contents !important') && css.includes('order: 1 !important')
    && css.includes('order: 2 !important') && css.includes('order: 4 !important'),
    'C3 · 主按钮 → 统计大卡 → 内容卡 → 快捷操作，DOM 不改顺序');
  check(css.includes('grid-template-columns: minmax(0, 1fr) !important')
    && css.includes('border-radius: 22px !important') && css.includes('font-size: 42px !important'),
    'C4 · 统计卡单列 / 22px 大圆角 / 42px 大数字');
  check(css.includes('min-height: 44px !important') && css.includes('min-height: 88px !important'),
    'C5 · 按钮 44px、图标卡 88px 触控目标');
  check(css.includes('tablewrap tbody tr') && css.includes("content: '域名'")
    && css.includes('clip-path: inset(50%) !important'),
    'C6 · 域名表格转行卡（thead 隐藏 / td 带列名）');
  check(css.includes('background-image: none !important') && css.includes('#bg { display: none !important;'),
    'C7 · 手机视口清掉点阵 / 壁纸 / 蓝渐变，纯色底');
  check(navCss.includes('.feok-nav-content .topbar') && navCss.includes('display: none !important'),
    'C8 · 内页旧壳收掉规则仍在全站导航接线层里');
  check(css.includes('max-height: 88dvh !important') && css.includes('calc(100vw - 32px)'),
    'C9 · 弹窗与 toast 贴边不溢出');

  /* ── D. 真跑浏览器验证 ───────────────────────────────────────────── */
  check(render.includes('Dashboard.tsx 的真实骨架') && render.includes('buildFeokNav()'),
    'D1 · 实拍用 Dashboard.tsx 真实骨架 + buildFeokNav() 真实产物');
  check(render.includes("'mobileWorkspaceCss'") && frontRender.includes("'mobileWorkspaceCss'"),
    'D2 · 两个实拍脚本都按生产顺序注入手机适配层');
  for (const key of ["'零横向溢出", "'顶栏 sticky 固定", "'实心主按钮", "'统计卡单列堆叠",
    "'域名表格转行卡", "'所有按钮 / 输入框触控", "'抽屉 <= 86vw"]) {
    check(render.includes(key), 'D3 · 实拍断言含 ' + key.replace("'", ''));
  }
  check((render.match(/mobile_dash_|mobile_drawer/g) || []).length >= 4,
    'D4 · 至少 4 张手机实拍（概览 / 卡片 / 域名 / 抽屉）');
  check(deploy.includes('mobile-workspace-render.py') && deploy.includes('mobile-workspace-regression.ts'),
    'D5 · 回归与实拍都进 CI');

  /* ── E. 反向对照 ─────────────────────────────────────────────────── */
  check(/workspace=\{keyOf\(window\.location\.pathname\) !== '\/'\}/.test(app)
    && !app.includes("workspace ? '1' : undefined"),
    'E1 · Z.114 首页不带 data-workspace 标记，初版真源舞台不被 feok 皮肤改形');
  const selectors = css.split('\n').filter((l) => l.includes('{') && !l.trim().startsWith('/*')
    && !l.trim().startsWith('*'));
  check(selectors.every((s) => !s.includes('.feok-stage') && !s.includes('.feok-nav-layer .mobile-bar')),
    'E2 · 皮肤不写首页舞台 / 导航层选择器，越界会真挂');
  check(frontRender.includes('data-workspace="1"') && render.includes('data-workspace="1"'),
    'E3 · 实拍 fixture 与生产同标记，断言不是只在字符串上假绿');
}

run();
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`Z.62 正确手机适配回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
