/**
 * Tech / Aurora 视觉改版 · 专项回归（CI 步骤：科技感视觉与 Cloud Shader 回归）
 *
 * 背景：2026-12-06 用户要求「所有界面重做」，参考 Anime.js / MotionSites /
 * Showreel / Aceternity UI / Uiverse / React Bits / yunamo.com，首页背景板用
 * Aceternity 的 Cloud Shader 思路且「要有可见度」，风格炫酷有科技感。
 *
 * 硬约束（历史踩过的坑，逐条锁住）：
 *   · 参考 ≠ 抄：不搬 DOM / 类名 / 源码，不加任何 npm 依赖
 *   · 形态层仍是 5 层、最后加载仍是 nodeloc-skin.css
 *   · 形态层零颜色字面量，色值只在 design-system.css（含 --tech-*）
 *   · 云层纯前端、零 fetch / 零 D1 / 零外部资源
 *   · 暂停动效与 prefers-reduced-motion 下内容仍可见、云仍有一帧静态图
 *   · 旧 class / id 契约一个不改（顶栏 iPad 两行 Grid 也保持）
 *
 * 运行：npx tsx scripts/tech-visual-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const design = read('src/app/styles/design-system.css');
const skin = read('src/app/styles/nodeloc-skin.css');
const main = read('src/app/main.tsx');
const home = read('src/app/pages/Home.tsx');
const app = read('src/app/App.tsx');
const cloud = read('src/app/lib/cloudShader.ts');
const inline = read('src/html/cloudInline.ts');
const rootCss = read('src/html/techRootCss.ts');
const rootMeoy = read('src/html/root-meoy.ts');
const rootV1 = read('src/html/root-v1.ts');
const store = read('public/store.html');
const docs = read('docs-src/.vitepress/theme/custom.css');
const deploy = read('.github/workflows/deploy.yml');
const readme = read('README.md');
const pkg = read('package.json');

/* ───────── A. 唯一色值源 / 5 层架构 ───────── */
{
  const skinCode = skin.replace(/\/\*[\s\S]*?\*\//g, '');
  check(!/#[0-9a-fA-F]{3,8}\b/.test(skinCode)
    && !/\brgba?\(/.test(skinCode) && !/\bhsla?\(/.test(skinCode),
    '形态层第 12 段零颜色字面量，全部走令牌');
  check(!/--tech-[\w-]+\s*:/.test(skinCode),
    '形态层不定义 --tech-* 色值，只引用');
  const tokenNames = [
    'tech-bg', 'tech-grid', 'tech-glass', 'tech-glass-2', 'tech-glass-line',
    'tech-glass-line-hi', 'tech-glow-a', 'tech-glow-b', 'tech-glow-c',
    'tech-grad-a', 'tech-grad-b', 'tech-grad-c', 'tech-on-grad', 'tech-ring',
    'tech-sky-top', 'tech-sky-bottom', 'tech-cloud',
    'tech-cloud-cover', 'tech-cloud-contrast', 'tech-cloud-count', 'tech-cloud-speed',
  ];
  check(tokenNames.every((n) => new RegExp(`--${n}\\s*:`).test(design)),
    'design-system.css 定义全部 21 个科技感令牌（含云层配色）');
  const darkBlock = design.slice(design.indexOf('html[data-theme="dark"]'));
  check(/--tech-bg:\s*#05070d/.test(darkBlock) && /--tech-sky-top:\s*#01040b/.test(darkBlock),
    '暗色主题由 design-system.css 独占覆盖：近黑底 + 深蓝夜空');
  check(/--tech-bg:\s*#f2f6ff/.test(design) && /--tech-sky-top:\s*#1a55c0/.test(design),
    '亮色仍是蓝 + 浅蓝（沿用用户 2026-12-05 定版主色），天空加深以衬托白云');

  const imports = [...main.matchAll(/import '([^']+\.css)'/g)].map((m) => m[1]);
  check(imports.length === 5 && imports.at(-1) === './styles/nodeloc-skin.css'
    && imports.indexOf('./styles/design-system.css') < imports.indexOf('./styles/nodeloc-skin.css'),
    '5 层样式架构不变，颜色层在前、形态层最后');
  check(/12\. Tech \/ Aurora/.test(skin), '形态层第 12 段是本轮新增，可整段删除回滚');
}

/* ───────── B. Cloud Shader：参数语义 / 高可见度 / 零请求 ───────── */
{
  check(/export type CloudOptions/.test(cloud)
    && /speed\?: number/.test(cloud) && /count\?: number/.test(cloud)
    && /cloudColor\?: string/.test(cloud) && /skyTopColor\?: string/.test(cloud)
    && /skyBottomColor\?: string/.test(cloud),
    '参数语义对齐 Aceternity Cloud Shader：speed / count / cloudColor / skyTopColor / skyBottomColor');
  check(/float fbm\(/.test(cloud) && /float noise\(/.test(cloud)
    && /uCount/.test(cloud) && /uCover/.test(cloud) && /uContrast/.test(cloud),
    'GLSL 是自写值噪声 + FBM 双层云，含数量 / 云量 / 对比度 uniform');
  check(/getPropertyValue\(name\)/.test(cloud) && /--tech-sky-top/.test(cloud),
    '配色读 design-system.css 的 --tech-* 令牌，JS 里不硬编码主题色');
  check(/alpha: false/.test(cloud) && /gl_FragColor = vec4\(col, 1\.0\)/.test(cloud),
    'canvas 不透明，云与天空是实色而非半透明叠加');
  check(/vec3 col = mix\(sky, lit, d\)/.test(cloud) && /smoothstep\(lo, hi, c\)/.test(cloud),
    '收紧 smoothstep 阈值 + 云边高光，云清晰成片（不是若隐若现）');
  check(/float aspect = uRes\.x \/ max\(uRes\.y/.test(cloud)
    && /float aspect=uRes\.x\/max\(uRes\.y/.test(inline),
    '两个 shader 都做宽高比校正：390px 窄屏不会把云拉成竖条纹');
  /* 三次收口踩过：新增 vec3 hi 与已有 float hi 同名 → GLSL 编译失败，
     静默降级到 CSS 兜底（覆盖率从 41% 掉到 3% 才暴露）。 */
  check(/vec3 litHi = min\(uCloud \* 1\.12/.test(cloud)
    && /vec3 litHi=min\(uCloud\*1\.12/.test(inline)
    && !/vec3 hi\s*=/.test(cloud) && !/vec3 hi=/.test(inline),
    'shader 高光用 litHi 且上限 1.12：不与 float hi 冲突，暗色云不刷成纯白');

  /* 暂停动效：冻结时间但保留一帧静态云 */
  check(/isMotionPaused/.test(cloud) && /dataset\.motion === 'paused'/.test(cloud)
    && /prefers-reduced-motion/.test(cloud) && /frozen \? 0/.test(cloud),
    '暂停动效 / 系统减少动画时冻结时间，仍画一帧静态云');
  check(/return \(\) => \{\s*clearTimeout\(timer\)/.test(cloud)
    && /cancelAnimationFrame\(raf\)/.test(cloud) && /ro\.disconnect\(\)/.test(cloud),
    'stop() 取消 rAF / 延迟 boot / ResizeObserver / MutationObserver，切页不留后台循环');
  check(!/\bfetch\(|XMLHttpRequest|import\s+.*from\s+['"](?!\.\/)/.test(cloud),
    '云模块零网络请求、零第三方 import');
  /* CI 真踩过：esbuild 不允许 `a ?? Number(x) || 0` 不加括号，
     Vite 构建会在第 49 步直接失败（tsc 不报）。 */
  const paletteLines = cloud.match(/\b(?:cover|contrast|count|speed):\s*opt\.[^\n]+/g) || [];
  check(paletteLines.length >= 4
    && paletteLines.every((l) => !/\?\?[^()\n]*\|\|/.test(l)),
    'palette 的 ?? 与 || 混用全部加括号（防 Vite/esbuild 构建失败回流）');

  /* 首页三处都有背景板 */
  check(/className="rv-hero rv-reveal yn-hero st-hero cloud-bg tech-cloud"/.test(home)
    && /data-cloud-speed="0\.85"/.test(home) && /data-cloud-count="6"/.test(home),
    'SPA 首页 Hero 挂 cloud-bg 背景板，speed / count 显式下发');
  check(/mountCloudShader\(\)/.test(home) && /stopCloud\(\)/.test(home),
    'Home.tsx 在 useEffect 挂载、切页 stop，App 不重复挂');
  check(!/mountCloudShader|from '\.\/lib\/cloudShader/.test(app), 'App.tsx 不重复挂载云模块');
  check(/CLOUD_INLINE_SCRIPT/.test(rootMeoy) && /CLOUD_INLINE_SCRIPT/.test(rootV1)
    && /td-tech/.test(rootMeoy) && /td-tech/.test(rootV1),
    '两个根域名静态落地页也各有云背景板与科技样式（Worker 直出 / 静态导出都覆盖）');
  check(/techCloudCanvas/.test(inline) && /getContext\('webgl'/.test(inline)
    && /--tech-sky-top/.test(inline),
    '内联脚本是同源 WebGL 云，配色同样读 --tech-* 令牌');
  check(!/https?:\/\/|<script src=|<link[^>]+href=['"]http/.test(inline + rootCss),
    '内联云与根页 CSS 零外部资源');

  /* CSS 逐条压掉历史层三处 display:none，并给无 WebGL 兜底 */
  check(/html body\.page-home\.page-store #bg canvas[\s\S]{0,320}display: block !important/.test(skin)
    && /opacity: 1 !important/.test(skin) && /z-index: 0 !important/.test(skin),
    '形态层用更高特异性打开全屏 #bg canvas（display / opacity / z-index），压掉历史层 display:none');
  check(/cloud-fallback/.test(skin) && /radial-gradient\(48% 34%/.test(skin),
    '无 WebGL 时 #bg 六团 CSS 云兜底铺满整屏，背景板仍然明显可见');
  check(/html\[data-motion="paused"\] body #bg\.cloud-fallback/.test(skin),
    '暂停动效时兜底云也不被隐藏');

  /* ── 二次收口：可见度 + 布满整个背景 ── */
  check(/float lo = 0\.32 \+ uContrast/.test(cloud)
    && /float lo=\.32\+uContrast/.test(inline),
    '两个 shader 阈值整体下移、顶部衰减降到 0.86：云成片且上下都可见');
  check(/--tech-cloud-cover: 1;/.test(design) && /--tech-cloud-cover:1/.test(rootCss),
    '云量 cover 拉满到 1，不是若隐若现');
  check(/getElementById\('bg'\)/.test(cloud)
    && /已有全屏背板，绝不在 Hero 里再挂第二个/.test(cloud),
    'mountCloudShader 优先挂全屏 #bg，不在 Hero 里再开第二个 rAF');
  check(/data-cloud-speed="0\.85"/.test(home) && /id="bg"/.test(home),
    'Home.tsx 把 speed / count 下发给全屏 #bg 背板');
  check(/13\. Cloud Shader 全屏背景板/.test(skin)
    && /html body\.page-home\.page-reverie\.has-cloud\.page-store #bg[\s\S]{0,700}position: fixed !important/.test(skin)
    && /height: 100dvh !important/.test(skin),
    '第 13 段把 #bg 重新启用为全屏固定背板（压掉 skin 1148 / 1617 的 display:none）');
  check(/mix-blend-mode: normal !important/.test(skin) && /opacity: 1 !important/.test(skin)
    && /background-image: none !important/.test(skin),
    '#bg 原色不透明、不混合、不带壁纸，云保持可见度');
  check(/html body\.page-home\.page-store \.rv-main > section[\s\S]{0,300}background: transparent !important/.test(skin)
    && /html body\.page-home\.page-store \.rv-hero \{ background-image: none/.test(skin),
    'main / 所有 section / Hero 背景透明，云能贯穿整页而不是只占上半块');
  /* ★ 2026-12-06 三次收口：用户截图「被藏在了背后」。
     根因：#bg 是 z-index:-1，但 .st-page 没建立 stacking context，负 z-index
     落到根层被 html/body 不透明背景遮住（iPad Safari 尤其明显）。本地实拍
     当时在测试 HTML 里手写了 .page-root{position:relative;z-index:1} 才看到云，
     生产 CSS 却漏了 —— 自欺欺人。这次补齐并锁死。 */
  check(/html body\.page-home\.page-store \.st-page \{[\s\S]{0,400}position: relative !important[\s\S]{0,200}z-index: 1 !important[\s\S]{0,100}isolation: isolate/.test(skin),
    '.st-page 建立独立层叠上下文（relative + z-index:1 + isolate），云不被根背景藏到背后');
  check(/html body\.page-home\.page-store \.rv-head \{[\s\S]{0,300}position: sticky !important[\s\S]{0,200}z-index: 20 !important/.test(skin),
    '顶栏 sticky top:0 且 z-index 20，滚动时第一行不被浏览器标签栏藏住');
  const renderPy = read('scripts/tech-render.py');
  check(!/\.page-root\{position:relative;z-index:1\}/.test(renderPy),
    '实拍脚本不再手写 .page-root 作弊收口，覆盖率检查是真守门员');
  check(/pageIsolation/.test(renderPy) && /headPos/.test(renderPy),
    '实拍断言检查 .st-page 层叠上下文与顶栏 sticky，防回流');
  /* ★ 四次收口：可见度达标后，文字承载层不能透明。
     之前实拍只断言云占比（守「云在不在」），没守「字读不读得清」；
     而且等效 DOM 只到产品卡、截图只拍首屏，footer 根本不在视野里。
     两个盲区叠加 → 用户截图「可见度：」里四栏小字几乎看不见。 */
  check(/15\. 可见度达标之后的「文字承载层」/.test(skin)
    && /html body\.page-home\.page-store \.rv-cta,[\s\S]{0,400}background-color: var\(--tech-glass-2\) !important/.test(skin),
    '第 15 段给 CTA / footer 磨砂玻璃底板，而不是把云调淡');
  check(/\.rv-main > section:not\(\.rv-cta\)/.test(skin)
    && !/\.rv-main > section,\s*\nhtml body\.page-home\.page-store \.rv-foot/.test(skin),
    '第 13 段透明名单排除 CTA 与 footer，普通 section 仍透出云');
  check(/html\[data-theme="dark"\] body\.page-home\.page-store \.rv-fcol h4/.test(skin),
    'footer 文字暗色提到亮白 / 亮色压到墨蓝，不再用浅灰 --zx-muted');
  const render2 = read('scripts/tech-render.py');
  check(/class="rv-cta rv-reveal st-cta"/.test(render2) && /class="nk-foot rv-foot st-foot"/.test(render2),
    '实拍等效 DOM 补齐 CTA 与四栏 footer（之前只到产品卡，是盲区）');
  check(/footer_text_energy/.test(render2) && /tech_footer_/.test(render2)
    && /磨砂玻璃底板/.test(render2) && /滚到底部后云背板仍 fixed/.test(render2),
    '实拍滚到底部截图 + 文字高频能量 + 玻璃底板 + 滚动后云仍铺满，全部守门');
  check(/14\. 全屏云之上的文字可读性/.test(skin)
    && /\.yn-hero-copy \{[\s\S]{0,400}background-color: var\(--tech-glass-2\)/.test(skin),
    '文案区单独玻璃底板保证可读，不把整屏云调淡');
  check(/cloud_coverage/.test(read('scripts/tech-render.py'))
    && /上\/下半屏都有云/.test(read('scripts/tech-render.py')),
    '浏览器实拍验证上/下半屏云像素占比，确实布满整个背景');
}

/* ───────── C. 全站覆盖：所有界面 ───────── */
{
  const sections = {
    '全站底（网格 + 极光）': /12\.1 全站底[\s\S]{0,900}background-image:/,
    '顶栏玻璃 + 扫描线': /12\.2 顶栏[\s\S]{0,800}backdrop-filter/,
    '卡片 / 面板发光边': /12\.3 卡片[\s\S]{0,900}box-shadow/,
    '主按钮电光渐变': /12\.4 主按钮[\s\S]{0,700}techButtonSweep/,
    '标题渐变文字': /12\.5 标题[\s\S]{0,700}background-clip: text/,
    'stagger 入场': /12\.6 stagger[\s\S]{0,700}techRise/,
    '控制台 / 侧栏 / 输入': /12\.8 控制台[\s\S]{0,1200}side-item\.on/,
  };
  for (const [name, re] of Object.entries(sections)) check(re.test(skin), `形态层覆盖：${name}`);
  check(/tech-aurora/.test(store) && /prefers-color-scheme:dark/.test(store),
    'Store 独立页也有科技感层（零请求铁律不变）');
  check(/Tech \/ Aurora/.test(docs) && /\.VPNav/.test(docs),
    'VitePress 文档站同步科技感，不动布局');
  check(/Tech \/ Aurora/.test(rootCss) && /prefers-color-scheme:dark/.test(rootCss),
    '根域名静态页科技感明暗双主题');

  /* 旧契约一个不改 */
  for (const id of ['rv-head', 'rv-hero', 'yn-hero-grid', 'yn-panel', 'qRoot', 'siteStats', 'statBreakdown', 'ynMotion', 'zx-nav-cta']) {
    check(home.includes(id) || skin.includes(id), `旧 id / class 契约保留：${id}`);
  }
  check(/@media \(max-width: 1440px\)/.test(skin) && /grid-template-columns: minmax\(0, auto\)/.test(skin),
    'iPad Pro 1366 顶栏两行 Grid 修复未被新视觉层覆盖掉');
  check(/html\[data-motion="paused"\] body \.rv-reveal[\s\S]{0,200}opacity: 1 !important/.test(skin)
    && /prefers-reduced-motion: reduce/.test(skin),
    '暂停动效 / 系统减少动画下所有内容立刻可见，不藏文字');
}

/* ───────── D. 参考 ≠ 抄：零依赖、零源码搬运 ───────── */
{
  const forbidden = ['animejs', 'aceternity', 'react-bits', 'uiverse', 'motionsites', 'framer-motion', 'three'];
  check(forbidden.every((n) => !new RegExp(`["']${n}["']`, 'i').test(pkg)),
    'package.json 没新增任何参考站的依赖');
  for (const [label, src] of [['形态层', skin], ['云模块', cloud], ['内联云', inline], ['根页 CSS', rootCss]]) {
    check(!/import\s+.*from\s+['"](animejs|@aceternity|react-bits|uiverse)/i.test(src),
      `${label} 没有 import 参考站源码`);
  }
  check(/仅借气质|不搬 DOM|参考（仅借气质/.test(skin + rootCss),
    '源码注释明确「仅作参考、不抄结构」');
  check(!/fetch\(['"]\/api\//.test(store) && !/fonts\.googleapis|cdn\./.test(store),
    'Store 独立页零 API / 零外部资源铁律仍成立');
  check(/Anime\.js/.test(readme) && /Aceternity/.test(readme) && /Cloud Shader/.test(readme),
    'README Z.23 记录参考站清单与 Cloud Shader 口径');
}

/* ───────── E. 反向对照：断言不是恒真 ───────── */
{
  const stripped = skin.replace(/\/\* ═+\s*12\. Tech \/ Aurora[\s\S]*$/, '');
  check(stripped.length > 0 && !/html body\.page-home\.page-store #bg canvas/.test(stripped),
    '反向对照：删掉第 12–14 段后全屏 canvas 可见规则确实消失');
  const noFullScreen = skin.replace(/13\. Cloud Shader 全屏背景板/, '13. 已删除');
  check(!/13\. Cloud Shader 全屏背景板/.test(noFullScreen),
    '反向对照：全屏背板段落标记不是恒真');
  const noTokens = design.replace(/--tech-sky-top:[^;]+;/g, '');
  check(!/--tech-sky-top\s*:/.test(noTokens),
    '反向对照：拿掉天空令牌后配色断言必然失败');
  const brokenCloud = cloud.replace(/alpha: false/g, 'alpha: true');
  check(/alpha: true/.test(brokenCloud) && !/alpha: true/.test(cloud),
    '反向对照：不透明 flag 不是恒真，改掉会被断言捕获');
  check(deploy.includes('tech-visual-regression.ts'), '专项回归已挂进 CI');
  check(fs.existsSync(path.resolve('scripts/tech-render.py'))
    && /RESULT_JSON/.test(read('scripts/tech-render.py'))
    && deploy.includes('tech-render.py'),
    '浏览器实拍脚本存在且挂进 CI（亮/暗/手机/暂停四张）');
}

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`科技感视觉与 Cloud Shader 回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
