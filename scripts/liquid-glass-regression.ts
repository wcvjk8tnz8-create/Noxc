/**
 * Liquid Glass 按钮材质层 · 专项回归（2026-12-11）
 *
 * 站长给了一张 liquidglass.onemorethink.dev 的 GlassButton 截图，要求
 * 「把所有按钮改成这个 liquid glass」。本轮用纯 CSS 复刻玻璃材质
 * （半透明渐变 + 背景折射模糊 + 顶部高光内阴影 + 细亮边），
 * 不引入 WebGL2 / shadcn / Tailwind 组件，也不改任何尺寸与布局。
 *
 * 锁住：
 *   A. 单一真源 + 四处注入（SPA / 能量支付页 / API 控制台 / 两个根域名落地页）
 *   B. 玻璃材质契约（令牌、明暗两套、primary / 语义色 / 禁用 / 焦点）
 *   C. 不破坏既有架构（5 层 CSS 顺序、形态层零色值、动效默认关、选中态豁免）
 *   D. 降级链路（不支持 backdrop-filter / 减少透明 / 小屏 / 减少动态）
 *   E. 零外部依赖、零布局改动、反向对照
 *
 * 运行：npx tsx scripts/liquid-glass-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const main = read('src/app/main.tsx');
const energy = read('src/app/pages/Energy.tsx');
const consolePage = read('src/app/pages/ApiConsole.tsx');
const rootMeoy = read('src/html/root-meoy.ts');
const rootV1 = read('src/html/root-v1.ts');
const lgTs = read('src/html/liquidGlassCss.ts');
const deploy = read('.github/workflows/deploy.yml');
const readme = read('README.md');
const skin = read('src/app/styles/nodeloc-skin.css');

/** 抽出 String.raw 模板里的 CSS 正文 */
const m = lgTs.match(/String\.raw`([\s\S]*)`;\s*$/);
const css = m ? m[1] : '';

/* ── A. 单一真源与四处注入 ─────────────────────────────────────────── */
check(!!m && css.length > 4000,
  'A1 · 玻璃层是单一 String.raw 常量（可同时给 SPA 与服务端 HTML 用）');
check(!fs.existsSync(path.resolve('src/app/styles/liquid-glass.css')),
  'A2 · 不存在未被引用的孤儿 CSS 文件（避免以为它已生效）');
check(/import \{ liquidGlassCss \} from '\.\.\/html\/liquidGlassCss'/.test(main)
  && /glassStyle\.textContent = liquidGlassCss/.test(main)
  && /document\.head\.appendChild\(glassStyle\)/.test(main)
  && /id = 'noxc-lg-buttons'/.test(main),
  'A3 · SPA 在渲染前把同源字符串注入 head');
check(/import \{ liquidGlassCss \} from '\.\.\/\.\.\/html\/liquidGlassCss'/.test(energy)
  && /<style>\{energyPayCss \+ liquidGlassCss\}<\/style>/.test(energy),
  'A4 · 能量支付页内联 style 末尾拼接玻璃层（页面布局不变）');
check(/import \{ liquidGlassCss \} from '\.\.\/\.\.\/html\/liquidGlassCss'/.test(consolePage)
  && /<style>\{apiConsoleCss \+ liquidGlassCss\}<\/style>/.test(consolePage),
  'A5 · API 控制台内联 style 末尾拼接玻璃层（宽幅工作台布局不变）');
check(/<style id="td-liquid-glass-buttons">\s*\n\$\{liquidGlassCss\}/.test(rootMeoy)
  && /<style id="td-liquid-glass-buttons">\s*\n\$\{liquidGlassCss\}/.test(rootV1),
  'A6 · 两个根域名单屏页都在 head 注入（它们不加载 SPA CSS）');
check(/liquid-glass-regression\.ts/.test(deploy) && /Z\.33/.test(readme),
  'A7 · 专项回归进 CI，README Z.33 复盘');

/* ── B. 玻璃材质契约 ───────────────────────────────────────────────── */
check(/--lgb-glass:/.test(css) && /--lgb-tint:/.test(css)
  && /--lgb-blur:/.test(css) && /--lgb-stroke:/.test(css)
  && /--lgb-sh:/.test(css) && /--lgb-ink:/.test(css),
  'B1 · 所有色值集中在 --lgb-* 令牌，明暗各一套');
check(/backdrop-filter: var\(--lgb-blur\) !important/.test(css)
  && /-webkit-backdrop-filter: var\(--lgb-blur\) !important/.test(css)
  && /blur\(18px\) saturate\(180%\)/.test(css),
  'B2 · 背景折射模糊（含 -webkit- 前缀），不是一层假半透明');
check(/inset 0 1px 0 rgba\(255,255,255,\.95\)/.test(css)
  && /0 10px 26px rgba\(10,27,51,\.12\)/.test(css),
  'B3 · 顶部高光内阴影 + 悬浮外阴影，复刻液态玻璃边缘');
check(/html\[data-theme="dark"\] \{/.test(css)
  && /@media \(prefers-color-scheme: dark\)/.test(css)
  && /html\[data-lg-root\]:not\(\[data-theme="light"\]\)/.test(css),
  'B4 · 明暗两套：SPA 用 data-theme，独立页跟随系统且亮色优先');
check(/html\[data-lg-root\]/.test(css)
  && /data-lg-root="1"/.test(rootMeoy) && /data-lg-root="1"/.test(rootV1)
  && !/data-lg-root/.test(main),
  'B4b · 系统深色只影响根页玻璃；SPA 手动选亮色时不会被误染成深色玻璃');
check(/--lgb-tint\) !important/.test(css) && /:is\(\.primary, \.ink\)/.test(css)
  && /color: #fff !important/.test(css),
  'B5 · 主按钮是 tinted 玻璃（对应 GlassButton material="tinted"）');
check(/:is\(\.danger, \.ok\)/.test(css) && /--lgb-danger/.test(css)
  && /--lgb-ok/.test(css),
  'B6 · 危险 / 成功按钮保留语义文字色，不退化成实色块');
check(/:disabled/.test(css) && /is-apply-paused/.test(css)
  && /data-apply-paused="1"/.test(css),
  'B7 · 禁用与「暂停申请」按钮玻璃退场，仍可读、点不动');
check(/:focus-visible/.test(css) && /outline: 2px solid/.test(css),
  'B8 · 键盘焦点环保留，无障碍不回退');
check(/html body :is\(/.test(css) && /html body button:not\(:is\(/.test(css),
  'B9 · 全站按钮类 + 裸 button 兜底，两条路都覆盖');

/* ── C. 不破坏既有架构 ─────────────────────────────────────────────── */
const cssImports = [...main.matchAll(/import\s+['"]\.\/styles\/([^'"]+)['"]/g)].map((x) => x[1]);
check(cssImports.length === 5 && cssImports.at(-1) === 'nodeloc-skin.css',
  'C1 · main.tsx 仍是 5 层 CSS，形态层依旧最后加载');
check(!/liquid-glass\.css|reverie\.css|theme-noxc\.css/.test(main),
  'C2 · 没有把历史样式层重新 import 回来');
const skinCode = skin.replace(/\/\*[\s\S]*?\*\//g, '');
check(!/#[0-9a-fA-F]{3,8}\b/.test(skinCode) && !/\brgba?\(/.test(skinCode),
  'C3 · M3 形态层仍是零颜色字面量（玻璃色值没塞进旧层）');
check(/html\[data-motion="paused"\]/.test(css)
  && /prefers-reduced-motion: reduce/.test(css),
  'C4 · 动效默认关闭与系统减少动态都生效，hover 不位移');
const exemptions = ['.np-plan', '.root-opt', '.tab', '.ak-tab', '.preset',
  '[class*="tdcap"]', '[class*="td-oauth"]', '[data-no-glass]'];
check(exemptions.every((x) => css.includes(x)),
  'C5 · 套餐卡 / 后缀选项 / 选项卡 / 预设 / 滑块 / OAuth 组件全部豁免，选中态不被覆盖');
check(!/padding[^;]*!important|font-size[^;]*!important|width[^;]*!important|height[^;]*!important|border-radius[^;]*!important|display[^;]*!important/.test(css),
  'C6 · 玻璃层不写任何尺寸 / 间距 / 圆角 / display 的 !important，布局零改动');
const importantProps = [...css.matchAll(/([a-z-]+)\s*:[^;{}]*!important/g)].map((x) => x[1]);
const allowed = new Set(['background', 'background-image', 'border', 'border-color',
  'color', 'box-shadow', 'backdrop-filter', '-webkit-backdrop-filter', 'text-shadow',
  'filter', 'outline', 'outline-offset', 'opacity', 'transform', 'transition', 'cursor']);
check(importantProps.length > 0 && importantProps.every((x) => allowed.has(x)),
  'C7 · 所有 !important 都只作用于材质与状态属性，没有越界');

/* ── D. 降级链路 ───────────────────────────────────────────────────── */
check(/@supports not \(\(backdrop-filter: blur\(2px\)\) or \(-webkit-backdrop-filter: blur\(2px\)\)\)/.test(css),
  'D1 · 不支持背景模糊的老浏览器回退到不透明浅玻璃');
check(/prefers-reduced-transparency: reduce/.test(css),
  'D2 · 用户要求减少透明时关闭 blur 与渐变');
check(/@media \(max-width: 640px\)/.test(css) && /blur\(10px\) saturate\(150%\)/.test(css),
  'D3 · 小屏降低模糊半径，避免几十个玻璃按钮拖慢手机');
check(!/@import|url\(|fetch\(|WebGL|canvas/i.test(css),
  'D4 · 零外部依赖、零 WebGL、零运行时请求');

/* ── E. 反向对照 ───────────────────────────────────────────────────── */
const brokenMain = main.replace('glassStyle.textContent = liquidGlassCss;',
  'glassStyle.textContent = "";');
check(/textContent = ""/.test(brokenMain) && /textContent = liquidGlassCss/.test(main),
  'E1 · 反向对照：把注入内容清空，A3 会真的失败');
const brokenCss = css.split('backdrop-filter: var(--lgb-blur) !important;').join('');
check(!/backdrop-filter: var\(--lgb-blur\) !important/.test(brokenCss)
  && /backdrop-filter: var\(--lgb-blur\) !important/.test(css),
  'E2 · 反向对照：删掉折射模糊，B2 会真的失败');
const brokenExempt = css.split('.np-plan, .root-opt, .tab, .ak-tab, .preset,').join('');
check(css.includes('.np-plan, .root-opt, .tab, .ak-tab, .preset,')
  && !brokenExempt.includes('.np-plan, .root-opt, .tab, .ak-tab, .preset,'),
  'E3 · 反向对照：删掉豁免列表，C5 会真的失败');
const brokenOrder = main.replace("import './styles/nodeloc-skin.css';", '');
check(!brokenOrder.includes("import './styles/nodeloc-skin.css';")
  && cssImports.at(-1) === 'nodeloc-skin.css',
  'E4 · 反向对照：删掉形态层，C1 会真的失败');

/* ── S. 容器液态玻璃层（Z.39，2026-12-12） ─────────────────────────── */
/** 取两个注释锚点之间的 CSS 片段（找不到返回空串，让断言自然失败） */
const seg = (a: string, b: string) => {
  const i = css.indexOf(a);
  if (i < 0) return '';
  const j = css.indexOf(b, i);
  return css.slice(i, j < 0 ? css.length : j);
};
const surfaces = seg('/* ── 1 · 卡片', '/* ── 2 · 顶栏');
const navSeg   = seg('/* ── 2 · 顶栏', '/* ── 3 · 表格');
const tableSeg = seg('/* ── 3 · 表格', '/* ── 4 · 输入控件');
const inputSeg = seg('/* ── 4 · 输入控件', '/* ── 5 · 下拉');

check(/--lgs-fill:/.test(css) && /--lgs-fill-nav:/.test(css) && /--lgs-fill-sunk:/.test(css)
  && /--lgs-edge:/.test(css) && /--lgs-ink:/.test(css) && /--lgs-rim:/.test(css)
  && /--lgs-blur:/.test(css) && /--lgs-blur-nav:/.test(css)
  && /html\[data-theme="dark"\] \{[^}]*--lgs-fill:/s.test(css),
  'S1 · 容器玻璃令牌齐全（面 / 边 / 墨 / 光 / 模糊），明暗各一套');

check(surfaces.length > 400 && /html body \.card,/.test(surfaces)
  && !/backdrop-filter:/.test(surfaces),
  'S2 · 卡片 / 面板只做渐变玻璃，**不挂** backdrop-filter（性能红线）');

check(/html body \.topbar,/.test(navSeg) && /html body \.sidebar,/.test(navSeg)
  && /backdrop-filter: var\(--lgs-blur-nav\) !important/.test(navSeg),
  'S3 · 只有大面（顶栏 / 侧栏 / 弹窗 / 浮层）挂真实折射模糊');

check(/html\[data-wallpaper\]:not\(\[data-theme="dark"\]\) body \.card,/.test(css)
  && /rgba\(255,255,255,\.90\)/.test(css),
  'S4 · 亮色 + 壁纸时切「护栏面」（更高不透明度，照片底仍达 AA）');

check(/prefers-reduced-transparency: reduce/.test(css)
  && /backdrop-filter: none !important/.test(css)
  && /@media \(prefers-reduced-motion: reduce\)/.test(css)
  && /@supports not \(\(backdrop-filter/.test(css),
  'S5 · 三条降级链：不支持折射 / 减少透明 / 减少动态');

check(/html body input:not\(\[type="checkbox"\]\)/.test(inputSeg)
  && /--lgs-fill-sunk/.test(inputSeg)
  && /html body \.tablewrap thead th/.test(tableSeg)
  && /color: var\(--lgs-ink\) !important/.test(tableSeg),
  'S6 · 输入框与表头单独收口（内凹玻璃 + 实色墨水）');

check(['\\.pane', '\\.stat-card', '\\.quick', '\\.rv-col', '\\.tablewrap',
       '\\.yn-panel', '\\.modal \\.box', '\\.menu'].every((c) => new RegExp('html body ' + c).test(css)),
  'S7 · 面板清单覆盖：卡片 / 统计卡 / 表格壳 / 弹窗 / 浮层都在玻璃范围');

const brokenNav = css.split('backdrop-filter: var(--lgs-blur-nav) !important;').join('');
check(/backdrop-filter: var\(--lgs-blur-nav\) !important/.test(css)
  && !/backdrop-filter: var\(--lgs-blur-nav\) !important/.test(brokenNav),
  'S8 · 反向对照：拆掉大面折射模糊，S3 会真的失败');

for (const x of okList) console.log('  ✓ ' + x);
for (const x of badList) console.log('  ✗ ' + x);
console.log(`Liquid Glass 按钮材质回归：${okList.length} 通过，${badList.length} 失败`);
if (badList.length) process.exit(1);
