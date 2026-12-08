/**
 * 能量支付页 · 专项回归
 *
 * 背景：站长 2026-12-08 给两张真机图 —— 图 1 是带左侧栏 / 左目录的后台式
 * 能量页，图 2 是 NodeLoc 官方居中「确认支付」卡。要求「专门做一个能量支付
 * 界面，类似文档那样，不要左边的布局，要类似右边的但是有几个套餐在」。
 *
 * 这版把 /energy 重做成单栏居中支付卡：不挂控制台骨架、删掉左目录、
 * 套餐来自 /api/energy/config、次要功能收进 <details>。本脚本锁住：
 *   A. 单栏：没有侧栏 / 左目录 / 两栏 grid / 控制台骨架调用
 *   B. 图 2 的信息层级与「几个套餐」都在
 *   C. 形态层用 M3 令牌、零颜色字面量、响应式、data-page 清理可撤销
 *   D. 旧功能一个没丢：♾️ / 申请退款 / 撤销 / 回调查单 / 下单跳官方收银台
 *   E. 不破坏 5 层样式、SPA 路由、CI 与实拍脚本
 *   F. 反向对照：断言不是恒真
 *
 * 运行：npx tsx scripts/energy-pay-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const page = read('src/app/pages/Energy.tsx');
const css = fs.existsSync('src/html/energyPayCss.ts') ? read('src/html/energyPayCss.ts') : '';
const cssBody = (css.match(/String\.raw`([\s\S]*?)`;/) || ['', ''])[1];
const main = read('src/app/main.tsx');
const app = read('src/app/App.tsx');
const spa = read('src/lib/spaRoutes.ts');
const deploy = read('.github/workflows/deploy.yml');
const skin = read('src/app/styles/nodeloc-skin.css');
const readme = read('README.md');

/* ── A. 单栏：左边那一整条真的没了 ─────────────────────────────── */
check(!/ne-layout|ne-toc/.test(page), 'A1 · 旧两栏 grid 与左侧目录 class 全部删除');
check(!/mountShell\s*\(/.test(page), 'A2 · 不再挂载控制台骨架（不注入侧栏）');
check(!/<aside|id="sidebar"|id="topbar"|className="topbar"/.test(page),
  'A3 · 页面里没有侧栏 / 控制台顶栏挂载点');
check(/<main className="np-main">/.test(page) && /max-width: 680px/.test(cssBody),
  'A4 · 单栏主列居中 680px，类似文档页');
check(/className="np-bar"/.test(page) && !/className="topbar"/.test(page),
  'A5 · 顶部是极简品牌条，不是控制台顶栏');
check(!/grid-template-columns:\s*\d+px\s+minmax/.test(cssBody),
  'A6 · 形态层没有「固定左列 + 主列」的两栏定义');

/* ── B. 图 2 的卡 + 几个套餐 ─────────────────────────────────────── */
check(/id="energyCard"/.test(page) && /className="np-card"/.test(page),
  'B1 · 仍是那张居中「确认支付」卡（保留 energyCard 契约）');
for (const s of ['确认支付', '收款应用', '商品', '金额', '到帐积分', '你的余额']) {
  check(page.includes(s), `B2 · 图 2 摘要字段「${s}」在卡里`);
}
check(/className="np-plans"/.test(page) && /plans\.map\(/.test(page)
  && /cfg\?\.packages/.test(page),
  'B3 · 套餐是几个、由 /api/energy/config 动态渲染，不是写死一个金额');
check(/inPoints\(a\)/.test(page) && /pointsPer100/.test(page),
  'B4 · 每个套餐显示到帐积分，与能量充值同一份 1:3 比例真源');
check(/className="np-summary"/.test(page) && /className="np-pay"/.test(page)
  && /className="np-note"/.test(page),
  'B5 · 浅色摘要块 → 大主按钮 → 底部小字，层级对齐图 2');
check(/确认支付 \$\{pkg \|\| 0\} 能量/.test(page),
  'B6 · 选中的套餐会同步改写主按钮金额，页面显示多少就付多少');
check(/np-sec/.test(page) && (page.match(/<details/g) || []).length >= 3,
  'B7 · 次要功能收进折叠，首屏只有一张支付卡');
check(/data-en=/.test(page) && /setI18nLang/.test(page) && /MeoyTheme/.test(page),
  'B8 · 双语与明暗切换仍在，不依赖控制台骨架');

/* ── C. 形态层：M3 令牌 / 零色值 / 响应式 / 可撤销 ────────────────── */
check(/export const energyPayCss = String\.raw`/.test(css),
  'C1 · 形态层用 String.raw 常量，不改 main.tsx 的 5 层加载顺序');
const stripped = cssBody.replace(/\/\*[\s\S]*?\*\//g, '');
check(!/#[0-9a-fA-F]{3,8}\b/.test(stripped)
  && !/\brgba?\(/.test(stripped) && !/\bhsla?\(/.test(stripped),
  'C2 · 形态层零颜色字面量，色值只在 design-system.css');
check(/var\(--zx-/.test(stripped) && /var\(--md-on-primary\)/.test(stripped),
  'C3 · 亮色蓝+浅蓝 / 暗色蓝+黑全走 M3 令牌，不抄图 2 的绿色');
check(/html\[data-page="energy"\]/.test(stripped)
  && /setAttribute\('data-page', 'energy'\)/.test(page)
  && /removeAttribute\('data-page'\)/.test(page),
  'C4 · 全局页脚 / 公告 / 网格背板只在本页压掉，切走即恢复');
check(/repeat\(auto-fit, minmax\(/.test(stripped)
  && /@media \(max-width: 620px\)/.test(stripped),
  'C5 · 套餐自适应列 + 手机断点，iPad / iPhone 都不挤');
check(/min-height: 78px/.test(stripped) && /border-radius: 999px/.test(stripped),
  'C6 · 套餐触控面积与大圆角主按钮');

/* ── D. 旧功能一个没丢 ───────────────────────────────────────────── */
check(/♾️/.test(page), 'D1 · 管理员余额对外恒显示 ♾️，不吐 10^23 裸数');
check(/申请退款/.test(page) && /撤销/.test(page)
  && /orders\/\$\{encodeURIComponent\(id\)\}\/refund/.test(page)
  && /orders\/\$\{encodeURIComponent\(id\)\}\/cancel/.test(page),
  'D2 · 订单「申请退款」「撤销」用户自己就能操作');
check(/URLSearchParams\(location\.search\)/.test(page) && /q\.get\('order'\)/.test(page)
  && /\/api\/energy\/orders\/\$\{encodeURIComponent\(id\)\}\/check/.test(page),
  'D3 · 从官方收银台回来 ?order= 自动查单，服务端确认才入账');
check(/api\.post\('\/api\/energy\/orders', \{ amount: pkg \}\)/.test(page)
  && /window\.location\.href = d\.paymentUrl/.test(page),
  'D4 · 下单金额锁定套餐整数，跳 NodeLoc 官方收银台');
check(/服务端验签 \+ 主动查单确认后/.test(page) && /30 分钟后过期/.test(page),
  'D5 · 底部小字照实写安全口径，不冒充「跳转即到账」');
check(/api\.post\('\/api\/energy\/withdraw'/.test(page)
  && /\/api\/energy\/orders/.test(page),
  'D6 · 积分→能量、订单列表都还在，只是收进折叠');

/* ── E. 不破坏既有架构 ───────────────────────────────────────────── */
check((main.match(/^import '\.\/styles\//gm) || []).length === 5
  && main.indexOf("import './styles/nodeloc-skin.css'") > main.indexOf("import './styles/design-system.css'"),
  'E1 · main.tsx 仍是 5 层样式，最后加载 nodeloc-skin.css');
check(!/--tech-[\w-]+\s*:/.test(skin.replace(/\/\*[\s\S]*?\*\//g, '')),
  'E2 · 科技感形态层仍不定义色值');
check(app.includes("'/energy': EnergyPage") && /'energy'/.test(spa),
  'E3 · /energy 与 /energy.html 路由、SPA 回落都没变');
check(/energy-pay-regression\.ts/.test(deploy) && /energy-pay-render\.py/.test(deploy),
  'E4 · CI 包含本回归与浏览器实拍两步');
check(fs.existsSync('scripts/energy-pay-render.py')
  && fs.existsSync('src/html/energyPayCss.ts'),
  'E5 · 实拍脚本与形态层文件都在仓库里');
check(/Z\.28/.test(readme), 'E6 · README 文末 Z.28 记录这次重做与边界');

/* ── F. 反向对照：断言不是恒真 ───────────────────────────────────── */
const broken = page.replace(/className="np-main"/g, 'className="gone"');
check(!/className="np-main"/.test(broken) && /className="np-main"/.test(page),
  'F1 · 反向对照：删掉单栏主列后 A4 会真的失败');
const broken2 = cssBody.replace(/repeat\(auto-fit, minmax\(/g, 'grid-template-columns: 190px minmax(');
check(/grid-template-columns: 190px minmax\(/.test(broken2)
  && !/grid-template-columns:\s*\d+px\s+minmax/.test(cssBody),
  'F2 · 反向对照：重新引入左列时 A6 会真的失败');

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.log('  ✗ ' + m);
console.log(`能量支付页回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
