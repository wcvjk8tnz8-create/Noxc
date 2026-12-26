/**
 * Z.65 · 公告页落地 + 强制黑夜模式 · 专项回归
 *
 * 站长实机反馈：「你的公告页面在哪？然后强制黑夜模式 白天模式删了」。
 * 之前导航「公告」被接到 /dashboard，点击根本不是公告页；浅色主题又把
 * 工作区打成白底蓝点阵 + 灰卡 + 看不清的浅字（见实拍截图）。这轮：
 *   · /announcements 做成独立真页，只读 /api/config 的 announcement，
 *     与全站公告横幅同源；ROUTES / SPA 回落 / prefetch / 导航四处对齐
 *   · 主题按钮从导航 DOM 移除，mountFeokNav 只写 data-theme="dark"，
 *     forceDarkCss 最后注入把两套真源令牌无条件锁回 dark
 */
import fs from 'node:fs';
import { buildFeokNav, mountFeokNav } from '../src/html/feokNav.ts';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const ok: string[] = [];
const bad: string[] = [];
const check = (cond: unknown, msg: string) => (cond ? ok.push(msg) : bad.push(msg));

const navTs = read('src/html/feokNav.ts');
const patch = read('scripts/fixtures/feok-front/patch.ts');
const ann = read('src/app/pages/Announcements.tsx');
const app = read('src/app/App.tsx');
const spa = read('src/lib/spaRoutes.ts');
const prefetch = read('src/app/lib/prefetch.ts');
const main = read('src/app/main.tsx');
const force = read('src/html/forceDarkCss.ts');
const gen = read('scripts/gen-feok-front.py');
const frontRender = read('scripts/feok-front-render.py');
const mobileRender = read('scripts/mobile-workspace-render.py');
const desktopRender = read('scripts/desktop-workspace-render.py');
const navReg = read('scripts/feok-nav-regression.ts');
const deploy = read('.github/workflows/deploy.yml');
const readme = read('README.md');

function run() {
  const nav = buildFeokNav();

  /* ── A. 公告页是真页 ─────────────────────────────────────────────── */
  check(ann.includes("api.get('/api/config')") && ann.includes('d?.announcement')
    && ann.includes('data-no-i18n'),
    'A1 · 公告页读 /api/config 的 announcement，与全站横幅同源，纯文本转义');
  check(!ann.includes('dangerouslySetInnerHTML') && !ann.includes('innerHTML=') && !ann.includes('2026-') && !ann.includes('发布于')
    && ann.includes('暂无公告'),
    'A2 · 本站没有公告表，不编造列表 / 日期 / 作者，无公告就老实说没有');
  check(ann.includes("<Frame crumb=\"公告\"") && ann.includes('当前公告')
    && ann.includes('公告会显示在哪'),
    'A3 · 复用工作区 Frame 与桌面 / 手机皮肤，不另造第二套版式');
  check(app.includes("'/announcements': AnnouncementsPage")
    && app.includes("'/announcements.html': AnnouncementsPage"),
    'A4 · ROUTES 有 /announcements 与 .html 变体');
  check(spa.includes("'announcements'"), 'A5 · SPA 回落清单含 announcements，直接打开 / 刷新不白屏');
  check(prefetch.includes("'/announcements': () => ['/api/config']"),
    'A6 · 站内点击预取 /api/config，与页面首屏 GET 复用在飞请求');
  check(nav.includes('href="/announcements"') && !/href="\/announcements"[^>]*>\s*<span>仪表盘/.test(nav),
    'A7 · 导航「公告」指向独立真页，不再落到 /dashboard');
  check(!patch.includes("to: 'href=\"/dashboard\"'")
    && patch.includes('公告不再指去 /dashboard'),
    'A8 · 把公告改指控制台的旧接线已删除且写明原因');
  check(navReg.includes("'C5 · 文档外跳 docs.noxc.uk")
    && !navReg.includes("'/announcements', '/pages/documentation'"),
    'A9 · Z.61 导航回归的死链清单同步到新口径，不再把公告当死链');

  /* ── B. 白天模式删了 ─────────────────────────────────────────────── */
  check((nav.match(/theme-button/g) || []).length === 0,
    'B1 · buildFeokNav() 产物里主题切换按钮 0 个（顶栏 / 抽屉 / 侧栏全删）');
  check(patch.includes('<button class="icon-button theme-button"')
    && patch.includes('白天模式删了'),
    'B2 · 删除是 FEOK_FRONT_PATCH 里显式可查的一条，fixture 原文不动');
  // 断言读源码文件而非 toString()：CI 用 tsx（esbuild）转换后字符串引号可能
  // 被改写，node --experimental-strip-types 与 tsx 两种跑法结论必须一致。
  check(!navTs.includes('const onTheme') && !navTs.includes("'light'")
    && navTs.includes("setAttribute('data-theme', 'dark')")
    && typeof mountFeokNav === 'function',
    'B3 · mountFeokNav 不再切 light，每次挂载把舞台锁成 dark');
  check(!gen.includes('const onTheme = () =>'), 'B4 · 生成脚本模板里的主题切换逻辑已移除');

  /* ── C. 强制黑夜层 ───────────────────────────────────────────────── */
  check(force.includes('export const forceDarkCss = String.raw`')
    && force.includes('display: none !important')
    && force.includes('color-scheme: dark !important'),
    'C1 · 独立层隐藏主题按钮并锁 color-scheme: dark');
  for (const tok of ['--bg: #080b14', '--ink: #e8eefb', '--accent: #83b5ff',
    '--y-bg: 6 9 18', '--y-text: 232 238 250']) {
    check(force.includes(tok), 'C2 · 令牌锁回 dark：' + tok);
  }
  check(force.includes('.feok-nav-layer[data-theme="light"]')
    && force.includes('.feok-stage[data-theme="light"]')
    && force.includes('.feok-nav-stage { background: #080b14 !important; }'),
    'C3 · 即使被写成 light 也按黑夜算，:has(light) 翻白底被压掉');
  check(/import App from '\.\/App'/.test(main) && !/feokSkinCss|demoVisualCss/.test(main)
    && (main.match(/^import '\.\/styles\//gm) || []).length === 9
    && !/createElement\('style'\)/.test(main)
    && !/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(main)
    && !/classList\.add\('feok-ui'\)/.test(main)
    && /import '\.\/styles\/reverie\.css'/.test(main),
    'Z.115 · 功能入口 + 9 层（初版 7 层 + 2 功能组件）、零后期注入');
  check(frontRender.includes("('src/html/forceDarkCss.ts', 'forceDarkCss')")
    && mobileRender.includes("('src/html/forceDarkCss.ts', 'forceDarkCss')")
    && desktopRender.includes("('src/html/forceDarkCss.ts', 'forceDarkCss')"),
    'C5 · 四组实拍按生产注入顺序拼上强制黑夜层');
  check(frontRender.includes('强制黑夜：主题按钮 0 个')
    && mobileRender.includes('白天模式按钮已删')
    && desktopRender.includes("workspace_announcements.png"),
    'C6 · 实拍用 computed style 验证按钮数 / color-scheme / 底色，不是静态字符串假绿');
  check(desktopRender.includes('announcements_fixture.html')
    && desktopRender.includes('公告全文来自 /api/config 同款文本，未编造'),
    'C7 · 公告页单独实拍，验证独立页在强制黑夜下的呈现');

  /* ── D. CI 与复盘 ───────────────────────────────────────────────── */
  check(deploy.includes('z65-dark-announcements-regression.ts'), 'D1 · 专项回归进 CI');
  check(readme.includes('Z.65'), 'D2 · README 有 Z.65 复盘');
}

run();
for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`Z.65 公告页与强制黑夜回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
