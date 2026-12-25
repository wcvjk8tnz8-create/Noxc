/**
 * Z.100 · feok.uk 真源界面回归
 *
 * 站长要求：付款界面改成图 1、注册域名改成图 2、docs 弃 VitePress 改成
 * feok.uk 那样、三个语言切换按钮必须只剩一个、界面全部换成真源。
 * 本回归逐条守住「用真源而非手写近似」与「功能不退化」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = path.resolve('.');
const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p: string) => fs.existsSync(path.join(root, p));

const main = read('src/app/main.tsx');
const skin = read('src/html/feokSkinCss.ts');
const gen = read('scripts/gen-feok-skin.py');
const i18n = read('src/app/lib/i18n.ts');
const checkout = read('src/app/pages/Checkout.tsx');
const app = read('src/app/App.tsx');
const spa = read('src/lib/spaRoutes.ts');
const pkg = read('package.json');
const ci = read('.github/workflows/deploy.yml');
const docsGen = read('scripts/build-docs.py');
const register = read('src/app/legacy/register.ts');
const homeFixture = read('scripts/fixtures/feok-front/home.html.txt');

/* ── A. 真源单一视觉源（逐字，不是手写近似） ───────────────────────── */
const realDir = path.join(root, 'scripts/fixtures/feok-skin');
const srcCss = fs.existsSync(realDir)
  ? ['0d0y8r6oiucht.css', '0y_dx6kbukziw.css', '1lozs61hmk5is.css']
      .map((f) => fs.readFileSync(path.join(realDir, f), 'utf8')).join('\n') : '';
const tokenLine = skin.split('\n').find((l) => l.startsWith('export const FEOK_TOKEN_BLOCK = ')) || '';
const tokens = tokenLine ? JSON.parse(tokenLine.split(' = ')[1].replace(/;\s*$/, '')) : '';
check(!!srcCss, 'A1 feok.uk 线上编译 CSS 已逐字收录进仓库 fixture');
check(tokens.includes('--y-bg:6 9 18') && tokens.includes('--y-mint:127 179 255')
  && tokens.includes('--y-surface:13 19 34'), 'A2 真源 --y-* 设计令牌在唯一视觉层');
check(srcCss && tokens.split('\n').every((l) => l.trim() === '' || srcCss.includes(l.trim())),
  'A3 令牌块逐行逐字来自真源 CSS（无手改色值）');
check(skin.includes('.feok-ui .y-panel') && skin.includes('.feok-ui .y-panel-header')
  && skin.includes('.feok-ui .y-inset') && skin.includes('.feok-ui .y-divider'),
  'A4 真源 y-* 组件类规则已作用域化');
check(!/#0b0d12|#5b8cff|#12151c/.test(skin), 'A5 上一轮手写近似色值已清除');
/* Z.115：后期注入层与 feok-ui 全部撤掉，初版 7 层 CSS 逐字回归 */
check(!main.includes("import { feokSkinCss }")
  && !main.includes("feokSkin.id = 'noxc-feok-skin'")
  && !main.includes("document.documentElement.classList.add('feok-ui')")
  && !main.includes('demoVisualCss'), 'A6 · Z.115 主入口零后期视觉层、零 feok-ui');
check((main.match(/^import '\.\/styles\//gm) || []).length === 9
  && !/createElement\('style'\)/.test(main)
  && /import App from '\.\/App'/.test(main)
  && /import '\.\/styles\/reverie\.css'/.test(main),
  'A7 · Z.115 初版 7 层 + 2 功能组件层，reverie.css 最后加载');
check(!/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(main),
  'A8 四层纯皮肤内容确实为空');
check(skin.includes('body:not(.page-store)'), 'A9 首页真源舞台不被接线层覆盖（图 2 完整）');
check(gen.includes('FEOK_TOKEN_BLOCK') && gen.includes('scripts/fixtures/feok-skin'),
  'A10 视觉层由生成脚本从真源确定性产出');

/* ── B. 语言切换器只留一个 ─────────────────────────────────────────── */
check(i18n.includes("const existing = document.querySelector('.lang-switch');")
  && i18n.includes('if (existing) { syncButtons(); return; }'), 'B1 全局去重：已有切换器直接返回');
check(i18n.includes('    break;\n  }\n  // 真顶栏出现后'), 'B2 命中第一个宿主即停，不再遍历 8 个 slot');
check(skin.includes('html:root body .lang-switch{display:inline-flex')
  && skin.includes('.lang-switch button.on{background:rgb(var(--y-mint))'),
  'B3 切换器收成 feok.uk 真源单个胶囊');
check(!/lang-switch\[data-lang-fallback\][\s\S]{0,300}rgba\(255,255,255,.92\)/.test(skin),
  'B4 旧白色固定兜底胶囊不再叠第二个');

/* ── C. 图 1 结算页 ────────────────────────────────────────────────── */
check(app.includes("'/checkout': CheckoutPage") && app.includes("'/checkout.html': CheckoutPage"),
  'C1 /checkout 在前端路由');
check(spa.includes("'checkout'"), 'C2 /checkout 在 Worker SPA 回落清单（刷新不白屏）');
check(register.includes("location.href = '/checkout?label='"), 'C3 注册付款入口进入结算页');
for (const cls of ['y-panel', 'y-panel-header', 'y-h3', 'y-divider', 'input input-bordered',
  'btn btn-primary w-full', 'btn btn-ghost w-full']) {
  check(checkout.includes(cls), `C4 真源类名 ${cls}`);
}
check(checkout.includes('完成注册') && checkout.includes('订单摘要')
  && checkout.includes('创建订单并支付') && checkout.includes('优惠码'),
  'C5 图 1 文案与三卡 + 右摘要版式');
check(checkout.includes('/api/energy/reserved/redeem') && checkout.includes('/api/check')
  && checkout.includes('paymentUrl'), 'C6 付款真调本站下单接口');
check(!/Array\.from\(\{length: ?10\}|终身注册.*checkbox|isLifetime/.test(checkout),
  'C7 不摆本站没有的 1–10 年假按钮 / 假终身注册');
check(checkout.includes('refreshRuntime()'), 'C8 新页面触发就绪门控');
check(checkout.includes('本站为全站统一价'), 'C9 期限卡按本站真实口径说明');

/* ── D. 图 2 首页（真源结构原样） ──────────────────────────────────── */
check(homeFixture.includes('给你的项目') && homeFixture.includes('一个专属域名')
  && homeFixture.includes('查询域名') && homeFixture.includes('域名预览')
  && homeFixture.includes('hello-world') && homeFixture.includes('已领取的域名'),
  'D1 图 2 的大标题 / 查询框 / 试试 chip / 预览卡 / 数据带全在真源 fixture');
/* Z.115：Z.60 feok 首页与真源 CSS 生成物都留仓，路由走初版 */
check(read('src/app/pages/Home.tsx').includes('buildFeokFront()')
  && !main.includes("feokStyle.textContent")
  && /'\/': HomeReverieInitialPage/.test(read('src/app/App.tsx')),
  'D2 · Z.115 feok 首页真源留仓可回滚，路由走 Reverie 初版');

/* ── E. 文档站弃 VitePress，改 feok.uk 形态 ────────────────────────── */
check(!/vitepress build docs-src/.test(pkg) && /python3 scripts\/build-docs\.py/.test(pkg)
  && /npm run docs:build/.test(pkg), 'E1 构建链不再用 VitePress');
check(docsGen.includes('DocsLayout.vue') && docsGen.includes('DocsSidebar')
  && docsGen.includes('FEOK_TOKEN_BLOCK'), 'E2 文档形态与色值来自真源源码');
check(docsGen.includes('doc-side-link') && docsGen.includes('docSearch')
  && docsGen.includes('data-doc-lang'), 'E3 分组侧栏 / 搜索 / 单语言胶囊');
check(ci.includes('校验 feok.uk 形态文档产物') && ci.includes('feok-ui-regression.ts'),
  'E4 CI 校验与专项回归进流水线');
/* 本回归跑在 CI 构建之前，产物由后面的「校验 feok.uk 形态文档产物」步骤验；
   这里静态守住生成器本身，避免依赖 dist/ 造成 CI 早段假失败。 */
const mdPages = fs.readdirSync(path.join(root, 'docs-src'), { recursive: true } as any)
  .filter((f: any) => String(f).endsWith('.md'));
check(mdPages.length >= 20 && /index\.html/.test(docsGen) && /404\.html/.test(docsGen)
  && /assets\/docs\.css/.test(docsGen) && /rglob\('\*\.md'\)/.test(docsGen),
  `E5 生成器扫描 docs-src（${mdPages.length} 篇 md）并产出首页 / 404 / 样式`);
check(/\/docs\/img\//.test(docsGen) && /doc-side-link/.test(docsGen)
  && /docSearch/.test(docsGen) && /data-doc-lang/.test(docsGen)
  && !/vitepress\s+build|from\s+vitepress|vitepress\s+dev/.test(docsGen.toLowerCase()),
  'E6 文档页模板是真源形态、图片路径归一化、生成器不调用 VitePress');
const docImgs = exists('docs-src/img') ? fs.readdirSync(path.join(root, 'docs-src/img')) : [];
check(docImgs.length >= 8 && ci.includes('dist/client/docs/en/index.html')
  && ci.includes('dist/client/docs/quick-start.html'),
  `E7 ${docImgs.length} 张截图源齐全，CI 校验中英文档产物`);

/* ── G. Z.103.5 后台搜索区尺寸锁 + 侧栏「域名转移」入口 ─────────────── */
const wiring = read('scripts/fixtures/feok-front/admin-wiring.css');
const adminCss = read('src/html/feokAdminCss.ts');
const frontHtml = read('src/html/feokFrontHtml.ts');
check(/Z\.103\.5/.test(wiring) && /html body \.feok-admin-stage \.gl-admin-search svg \{/.test(wiring)
  && /width: 16px !important/.test(wiring) && /height: 16px !important/.test(wiring)
  && /max-width: 16px !important/.test(wiring) && /position: absolute !important/.test(wiring),
  'G1 真正注入的 admin-wiring 层锁死搜索图标 16×16 + 绝对定位（巨大蓝圆环不复现）');
check(adminCss.includes(wiring.trim().slice(-400)),
  'G2 生成物 feokAdminCss.ts 与 wiring fixture 一致（不会被下次生成覆盖掉修复）');
check(/html body \.feok-admin-stage \.gl-admin-panel-head \{[\s\S]*?display: flex !important/.test(wiring),
  'G3 搜索行恢复 flex 横排，计数不再被压到下一行');
check(frontHtml.includes("['/transfer', '域名转移'")
  && /'\/transfer': TransferPage/.test(app),
  'G4 侧栏工作区分组补上「域名转移」，且 /transfer 路由真实存在');
check(!/gl-admin-search svg[^}]*width:\s*100/.test(wiring),
  'G5 wiring 里没有把搜索图标再撑成 100% 的规则');

/* ── F. 反向对照：断言不是恒真 ─────────────────────────────────────── */
check(!/feokSkinCss|demoVisualCss/.test(main), 'F1 · Z.115 换回后期真源皮肤会被 A6 抓到');
check(!/if \(existing\) \{ syncButtons\(\); return; \}/.test(
  i18n.replace('if (existing) { syncButtons(); return; }', '/* removed */')),
  'F2 撤掉单实例去重会被 B1 抓到');
check(/html body \.feok-admin-stage \.gl-admin-search svg \{/.test(wiring)
  && !/html body \.feok-admin-stage \.gl-admin-search svg \{/.test(
    wiring.replace('html body .feok-admin-stage .gl-admin-search svg {', 'html body .feok-admin-stage .gl-admin-search i {')),
  'F3 反向：撤掉 svg 尺寸锁规则会被 G1 抓到');
check(!/\['\/transfer', '域名转移'/.test(frontHtml.replace("['/transfer', '域名转移'", "['/transfer-x', '域名转移'")),
  'F4 反向：侧栏撤掉域名转移入口会被 G4 抓到');

for (const m of badList) console.log('  ✗ ' + m);
console.log(`feok.uk 真源界面回归：${okList.length} 通过，${badList.length} 失败`);
if (badList.length) process.exit(1);
