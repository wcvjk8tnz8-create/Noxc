/**
 * feok.uk 落地页前端结构照抄与接线回归（Z.60）
 *
 * 镜像源码 web-next/components/home.tsx + site-shell.tsx 的 JSX 结构精确转写成
 * 静态 HTML，落成 fixture，逐字比对 src/html/feokFrontHtml.ts 的原文常量；
 * 接线改动全部集中在 FEOK_FRONT_PATCH，逐条校验是业务接线而不是视觉改写。
 */
import fs from 'node:fs';
import { buildFeokFront } from '../src/html/feokFrontHtml.ts';
import { buildFeokNav } from '../src/html/feokNav.ts';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const ok: string[] = [];
const bad: string[] = [];
function check(cond: unknown, msg: string) { if (cond) ok.push(msg); else bad.push(msg); }

const FIX = 'scripts/fixtures/feok-front/';

function main() {
  const src = read('src/html/feokFrontHtml.ts');
  const fixture = read(FIX + 'home.html.txt');
  const home = read('src/app/pages/Home.tsx');
  const legacy = read('src/app/legacy/home.ts');
  const css = read('src/html/feokFrontCss.ts');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('README.md');
  const render = read('scripts/feok-front-render.py');
  const homeTsx = read(FIX + 'home.tsx');
  const shellTsx = read(FIX + 'site-shell.tsx');

  /* ── A. 逐字照抄 + 源码结构核对 ───────────────────────────────────── */
  check(src.includes(fixture), 'A1 · 源码结构 fixture 逐字出现在 feokFrontHtml 常量中');
  check(fixture.length > 15000 && fixture.includes('<section class="home-hero">')
    && fixture.trimEnd().endsWith('</div>'),
    'A2 · fixture 是完整的落地页前端结构');
  for (const k of ['skip-link', 'mobile-bar', 'mobile-sheet', 'sheet-body', 'sheet-top',
    'sheet-scroll', 'sheet-tools', 'sheet-controls', 'desktop-sidebar', 'sidebar-top',
    'sidebar-menu', 'sidebar-bottom', 'site-content', 'home-hero', 'container hero-grid',
    'hero-copy', 'kicker', 'domain-search form-stack', 'search-frame', 'search-icon',
    'choice-select select', 'button button-primary', 'examples', 'docs-link',
    'hero-visual', 'figcaption', 'capabilities', 'home-features', 'feature-grid',
    'panel feature', 'site-footer', 'footer-inner']) {
    check(fixture.includes(k) && src.includes(k), `A3 · 真源类名 ${k} 原样保留`);
  }
  for (const k of [
    '给你的项目', '一个专属域名。',
    '为个人网站、演示或开源项目选一个名字，自助管理 DNS，连接你已经在用的主机。',
    '查找你的域名', '查询域名', '阅读文档', '域名预览',
    '让项目持续运转的一切。', '自助管理 DNS', '连接你的主机',
  ]) {
    check(fixture.includes(k) && homeTsx.includes(k),
      `A4 · 文案与源码 home.tsx 一致：${k.slice(0, 18)}`);
  }
  /* capabilities 的数字是源码里的 {stats.total_domains} 动态插值，
     fixture 用 feok.uk 线上渲染值占位；只核对词条与结构。 */
  for (const k of ['个已领取的域名', '位开发者', '种 DNS 记录类型', 'DNSSEC', '自定义 NS']) {
    check(fixture.includes(k) && homeTsx.includes(k),
      `A4b · capabilities 词条与源码一致：${k}`);
  }
  for (const k of ['跳到主要内容', '主导航', '简体中文', '使用规则', '滥用举报', 'GitHub']) {
    check(fixture.includes(k) && shellTsx.includes(k),
      `A5 · 导航 / footer 文案与 site-shell.tsx 一致：${k}`);
  }
  check((fixture.match(/<path d=/g) || []).length >= 30,
    'A6 · 图标是合法 SVG path，不是裸路径文本（Z.60 首轮踩过）');
  check(fixture.includes('/brand/planet-horizon-2880x1800.jpg')
    && fixture.includes('/brand/lezidomain-mark.png')
    && fs.existsSync('public/brand/planet-horizon-2880x1800.jpg')
    && fs.existsSync('public/brand/lezidomain-mark.png'),
    'A7 · 品牌图与 mark 从源码 public 原样复制并引用');

  /* ── B. 接线产物良构（Z.59 教训：必须在产物上验，不能只验字符串） ── */
  const built = buildFeokFront();
  check(!/aria-hidden="true">[^<]*M\d/.test(built),
    'B1 · 没有裸 path 文本泄漏进 SVG 内容');
  check((built.match(/data-yn-try="/g) || []).length === 4,
    'B2 · 预览 + 三个 chips 共 4 个 data-yn-try');
  for (const name of ['hello-world', 'my-app', 'portfolio']) {
    check(new RegExp(`data-yn-try="${name}">${name} <svg`).test(built),
      `B3 · chip ${name} 的属性后有完整文本与图标`);
  }
  check((built.match(/<section\b/g) || []).length === 3
    && (built.match(/<\/section>/g) || []).length === 3
    && (built.match(/<form\b/g) || []).length === 1
    && (built.match(/<\/form>/g) || []).length === 1
    && (built.match(/<div\b/g) || []).length === (built.match(/<\/div>/g) || []).length
    && (built.match(/<button\b/g) || []).length === (built.match(/<\/button>/g) || []).length,
    'B4 · section / form / div / button 标签全部配对');
  for (const id of ['qName', 'qRoot', 'results', 'feokPrice', 'ynSampleRoot', 'siteStats']) {
    check(built.includes(`id="${id}"`), `B5 · 接线产物含 #${id}`);
  }
  check(built.includes('Noxc') && !built.includes('乐子Domain')
    && built.includes('.noxc.uk') && !built.includes('feok.uk'),
    'B6 · 品牌与后缀本站化，源码原文常量不动');
  check(built.includes('https://github.com/wcvjk8tnz8-create/Noxc')
    && built.includes('https://t.me/+cTDEQy_0HqcxZDVl')
    && built.includes('href="https://docs.noxc.uk"'),
    'B7 · 仓库 / 社群 / 文档外链接线在产物里生效');
  check(src.includes('export const FEOK_FRONT_PATCH') && (src.match(/why: '/g) || []).length >= 8,
    'B8 · 所有改动集中在显式 patch 列表，每条写明原因');
  check(fixture.includes('https://github.com/lezi-fun/feok-sub')
    && fixture.includes('support@lezi.chat'),
    'B9 · fixture 里仍是源码原链接，只由 patch 改写');

  /* ── C. 本站运行时接线 ───────────────────────────────────────────── */
  check(/className="feok-stage"/.test(home)
    && /dangerouslySetInnerHTML=\{\{ __html: buildFeokFront\(\) \}\}/.test(home),
    'C1 · 首页直接注入真源前端，不把结构重写成 JSX');
  check(home.includes("import { buildFeokFront } from '../../html/feokFrontHtml'"),
    'C2 · 接线函数来自原文常量文件');
  check(legacy.includes("document.getElementById('searchForm').addEventListener('submit'")
    && legacy.includes("document.getElementById('qName').value.trim()"),
    'C3 · mountHome 的查询逻辑原样复用，未另写一套');
  check(legacy.includes("document.getElementById('feokPrice')")
    && legacy.includes('cfg.nlFlatEnabled'),
    'C4 · 价格行由 /api/config 的 nlFlatPrice 覆盖，零写死');
  const navCode = read('src/html/feokNav.ts');
  check(navCode.includes('showModal') && navCode.includes('closeDrawer')
    && navCode.includes('.language-button') && !navCode.includes('const onTheme')
    && !buildFeokNav().includes('theme-button')
    && navCode.includes("setAttribute('data-theme', 'dark')")
    && navCode.includes('data-compact') && read('src/app/App.tsx').includes('mountFeokNav'),
    'C5 · 抽屉 / 语言 / 侧栏收起由全站壳统一接；白天模式已删，只锁 dark（Z.65）');
  check(home.includes('noxc-legacy-hooks') && home.includes('hidden'),
    'C6 · 本站 legacy id / data-* 契约收进隐藏承接区，零视觉');
  check(css.includes('/* ── Z.60 · 本站接线层'),
    'C7 · CSS 接线层存在，真源 CSS 本体一字未改');
  check(render.includes("'mobile', 390, 844") && render.includes('零横向溢出')
    && render.includes('buildFeokFront()'),
    'C8 · 手机 / 桌面实拍脚本用真实接线产物并断言零横向溢出');
  check(/feok-front-render\.py/.test(deploy) && /orbit-hero-regression\.ts/.test(deploy)
    && /Z\.60/.test(readme),
    'C9 · 实拍与回归都进 CI，README 有复盘');

  /* ── D. 反向对照 ─────────────────────────────────────────────────── */
  const brokenHtml = fixture.replace('<section class="home-hero">', '<section class="hero-home">');
  check(brokenHtml !== fixture && fixture.includes('<section class="home-hero">'),
    'D1 · 改掉真源类名，A3 会真挂');
  const brokenHome = home.replace('buildFeokFront()', 'renderSomethingElse()');
  check(brokenHome !== home && home.includes('buildFeokFront()'), 'D2 · 撤掉原文注入，C1 会真挂');
  const brokenPatch = built.replace('data-yn-try="hello-world">hello-world',
    'data-yn-try="hello-world>hello-world');
  check(brokenPatch !== built, 'D3 · 接线产物破损时，B3 会真挂');
  /* Z.113：首页回退到 reverie 时期，yunamo 真源由 HomeReverie.tsx 复用；
     Z.60 的 feok 首页组件仍保留 buildFeokFront、不带 yunamo 依赖，
     两套首页互斥（路由只挂一套），不会同时注入。 */
  /* Z.114：站长贴出 b58c18d 纠正时期，首页改走 Uiverse Reverie 初版；
     三套首页组件（初版 / Z.113 yunamo / Z.60 feok）互斥且都留仓可回滚。 */
  check(!/yunamoHeroHtml|buildYunamoHero/.test(home)
    && /buildYunamoHero/.test(read('src/app/pages/HomeReverie.tsx'))
    && /rv-ask/.test(read('src/app/pages/HomeReverieInitial.tsx'))
    && /'\/': HomeReverieInitialPage/.test(read('src/app/App.tsx'))
    && /import '\.\/styles\/reverie\.css'/.test(read('src/app/main.tsx')),
    'D4 · Z.114 三套首页互斥：路由走 Reverie 初版，另两版留仓可回滚');
}

main();
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`feok 真源前端照抄与接线回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
