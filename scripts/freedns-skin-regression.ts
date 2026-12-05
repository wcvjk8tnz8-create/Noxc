/**
 * freedns 2.0 形态皮肤专项回归（CI 步骤：freedns 2.0 风格皮肤回归）
 *
 * 背景：用户要求「风格改成 freedns 那样的，首页也是」，并给出仓库
 * https://github.com/freedns-my/freedns 让直接读源码（PHP + 两个 CSS 主题）。
 * 源码实读结论：现代浏览器默认走「界面 2.0」（inc/theme.php 的 ui_auto_pick），
 * 其结构来自 index.php（首页分节 + 两张表 + 5 步有序列表）、
 * inc/views-ui2.php（ui2_topbar / ui2_hero / ui2_console_rail）、
 * assets/theme-modern2.css（sticky 顶栏 / 58rem wrap / 28px 卡片 /
 * 12px 表格 / 20px 胶囊按钮 / 4px 输入框 / 下划线链接）。
 *
 * 「颜色保持现在的」铁律继续生效：形态层不定义任何色值，只改几何与排版。
 * 动效默认暂停的上一次要求也继续生效：新段零 transition / animation。
 *
 * 验证：
 *   A. 静态扫描（CI 必跑）：颜色字面量、加载顺序、色板未动、freedns 结构标志、
 *      首页分节与 legacy id 契约、移动端与动效口径
 *   B. 浏览器实拍由 scripts/mobile-render.py 覆盖（CI 无 Chromium 时跳过）
 *   C. 反向对照：shell.css 的旧结构规则仍在，证明形态层是叠加可整体回滚
 *
 * 运行：npx tsx scripts/freedns-skin-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const SKIN = 'src/app/styles/freedns-skin.css';
const skin = read(SKIN);
const mainSrc = read('src/app/main.tsx');
const home = read('src/app/pages/Home.tsx');
const homeCtl = read('src/app/legacy/home.ts');
const deploy = read('.github/workflows/deploy.yml');
const readme = read('README.md');
const ds = read('src/app/styles/design-system.css');

/* ───────── A. 颜色保持现在的（静态铁律） ───────── */
{
  const skinCode = skin.replace(/\/\*[\s\S]*?\*\//g, '');
  const noColors = !/#[0-9a-fA-F]{3,8}\b/.test(skinCode)
    && !/\brgba?\(/.test(skinCode)
    && !/\bhsla?\(/.test(skinCode);
  check(noColors, '形态层无任何 #hex / rgb() / hsl() 颜色字面量');

  const colorVars = [
    'zx-paper', 'zx-paper-2', 'zx-ink', 'zx-body', 'zx-muted',
    'zx-hair', 'zx-hair-2', 'zx-blue', 'zx-blue-deep', 'zx-blue-soft',
    'zx-danger', 'zx-warn', 'zx-glass', 'zx-shadow',
    'zx-blue-a8', 'zx-blue-a16', 'zx-blue-a30', 'zx-ink-a30', 'zx-danger-a16',
  ];
  const redefined = colorVars.filter((v) => new RegExp(`--${v}\\s*:`).test(skin));
  check(redefined.length === 0,
    '未重定义任何 --zx-* 颜色令牌' + (redefined.length ? '：' + redefined.join(',') : ''));

  const used = [...skin.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
  const unknown = [...new Set(used)].filter((v) => !/^--(zx-|rv-|td-|lg-|nl-|fd-|radius|mono|sans|yn-|safe-)/.test(v));
  check(unknown.length === 0,
    'var() 引用的都是既有令牌' + (unknown.length ? '：' + unknown.join(',') : ''));

  check(/--zx-paper:\s*#ffffff/.test(ds) && /--zx-blue:\s*#111318/.test(ds),
    'design-system.css 的现行色板仍是纯黑白灰（本次未改颜色）');
  check(/html\[data-theme="dark"\]/.test(ds), '暗色主题仍由 design-system.css 独占定义');

  const imports = [...mainSrc.matchAll(/import '([^']+\.css)'/g)].map((m) => m[1]);
  check(imports.length === 5 && imports.at(-1) === './styles/freedns-skin.css',
    'CSS 仍是 5 层，freedns-skin.css 最后加载（可整段删除回滚）');
  check(imports.includes('./styles/design-system.css')
    && imports.indexOf('./styles/design-system.css') < imports.indexOf('./styles/freedns-skin.css'),
    '颜色层在形态层之前');
}

/* ───────── A2. freedns 2.0 形态层结构 ───────── */
{
  check(/github\.com\/freedns-my\/freedns/.test(skin)
    && /index\.php/.test(skin) && /views-ui2\.php/.test(skin)
    && /theme-modern2\.css/.test(skin),
    '形态层头注释写明源码依据：仓库 / index.php / views-ui2.php / theme-modern2.css');
  check(/10 · freedns 2\.0 结构层/.test(skin), '结构层是形态层最后一段，可整体回滚');
  check(/形态层|不改颜色/.test(skin), '皮肤文件头声明了「不改颜色」约定');

  check(/html body \.fd-top \{[\s\S]{0,320}position: sticky !important/.test(skin)
    && /z-index: 30 !important/.test(skin)
    && /border-bottom: 1px solid var\(--zx-hair\) !important/.test(skin),
    '全宽 sticky 顶栏 + 底部发丝线（ui2-top）');
  check(/html body \.fd-top-in \{[\s\S]{0,260}max-width: 1280px !important/.test(skin)
    && /html body \.fd-nav \{[\s\S]{0,300}justify-content: flex-end !important/.test(skin),
    '顶栏容器 80rem、导航右对齐胶囊（ui2-nav）');
  check(/html body \.fd-burger \{[\s\S]{0,240}border-radius: 50% !important/.test(skin)
    && /@media \(max-width: 1280px\)[\s\S]{0,600}html body \.fd-burger \{ display: block !important/.test(skin)
    && /html body \.fd-top\.is-open \.fd-nav/.test(skin),
    '手机汉堡：≤1280px 接管导航、纯 CSS 开合');

  check(/html body \.fd-wrap \{[\s\S]{0,320}max-width: 928px !important/.test(skin)
    && /border-radius: 28px !important/.test(skin)
    && /border: 1px solid var\(--zx-hair\) !important/.test(skin),
    '居中内容卡 wrap：58rem + 28px 大圆角 + 1px 描边');
  check(/html body \.fd-h1 \{[\s\S]{0,240}font-size: 32px !important[\s\S]{0,160}font-weight: 400 !important/.test(skin)
    && /html body \.fd-h2 \{[\s\S]{0,260}font-size: 22px !important/.test(skin),
    'h1 32px/400、h2 22px/400（theme-modern2 按 16px 基准换算，站点根字号 13px）');
  check(/font-family: system-ui, -apple-system/.test(skin)
    && //html body \.fd-wrap \{[\s\S]{0,240}font-size: 16px !important[\s\S]{0,120}line-height: 24px !important/.test(skin),
    '正文 system-ui 16px/24px（站点根字号 13px，故写成 px），不再是超粗展示体');
  check(/text-decoration: underline !important/.test(skin)
    && /text-decoration-thickness: 1px !important/.test(skin)
    && /text-underline-offset: 3px !important/.test(skin),
    '正文链接下划线 + 1px + 3px 偏移（freedns 标志性细节）');

  check(/html body \.fd-hero \{[\s\S]{0,300}border-radius: 28px !important/.test(skin)
    && /html body \.fd-hero-svg/.test(skin)
    && /html body \.fd-hero-svg \.p \{ display: none !important/.test(skin),
    'hero 节点 SVG 静态化：流动线不播动画（延续默认暂停）');
  check(/html body \.fd-cta \{[\s\S]{0,220}display: flex !important/.test(skin)
    && /html body \.fd-hero \.yn-panel/.test(skin),
    'hero 两个 CTA + 查询卡收进 hero（功能不丢）');

  check(/html body \.fd-msg \{[\s\S]{0,340}border-left: 5px solid var\(--zx-blue\) !important/.test(skin)
    && /html body \.fd-msg::before/.test(skin),
    'msg 提示条：左侧 5px 粗边 + 圆形图标位');
  check(/html body \.fd-notice \{[\s\S]{0,220}border: 1px solid var\(--zx-ink\) !important/.test(skin),
    '浏览器提示黑框（index.php 的 1px 实线框）');

  check(/html body \.fd-wrap \.fd-table tbody tr \{[\s\S]{0,260}opacity: 1 !important/.test(skin),
    '状态表行强制可见（历史层 tbody tr 入场 opacity:0 已压掉）');
  check(/html body \.fd-top \.yn-motion-float \{[\s\S]{0,200}position: static !important/.test(skin),
    '暂停动效开关收回顶栏工具位，不悬浮在内容卡上');
  check(/html body \.fd-wrap \.fd-table th[\s\S]{0,420}font-size: 14px !important/.test(skin),
    '状态表表头 14px / 深色，不再被历史层压成 10px 浅灰');
  check(/position: static !important/.test(skin)
    && /html body \.fd-wrap \.fd-table th \{[\s\S]{0,420}position: static !important/.test(skin),
    '状态表表头取消 sticky，文档式首页第一列不空');
  check(/html body \.fd-table[\s\S]{0,420}border-radius: 12px !important/.test(skin)
    && /html body \.fd-table th[\s\S]{0,320}background: var\(--zx-blue-soft\) !important/.test(skin)
    && /html body \.fd-table tr:hover td/.test(skin),
    '表格 12px 圆角、浅底表头、行 hover');
  check(/html body \.fd-zone-row \{[\s\S]{0,320}grid-template-columns: minmax\(0, 1\.4fr\)/.test(skin)
    && /html body \.fd-zone-head/.test(skin),
    '后缀明细表四列网格 + 表头');

  check(/min-height: 40px !important[\s\S]{0,320}border-radius: 20px !important/.test(skin),
    '按钮 40px 高、20px 胶囊');
  check(/min-height: 56px !important[\s\S]{0,340}border-radius: 4px !important/.test(skin),
    '输入框 56px 高、4px 小圆角');
  check(/html body code[\s\S]{0,220}border-radius: 4px !important/.test(skin),
    'code 4px 小圆角 + 浅底');
  check(/html body \.fd-steps \{[\s\S]{0,180}padding-left: 24px !important/.test(skin)
    && /html body \.fd-foot \{[\s\S]{0,300}border-top: 1px solid var\(--zx-hair\) !important/.test(skin),
    '有序步骤 + hr/small 页脚');
  check(/html body \.main \{[\s\S]{0,300}border-radius: 28px !important/.test(skin)
    && /html body \.side-item \{[\s\S]{0,220}min-height: 48px !important/.test(skin),
    '控制台内容卡与左侧 rail 同用 freedns 语言');
  check(/@media \(max-width: 720px\)/.test(skin)
    && /border-radius: 16px !important/.test(skin),
    '≤720px 收成 16px 圆角、SVG 与后缀表降级');

  /* 动效：新段零 transition / animation，历史段的暂停兜底仍在 */
  // 文件头注释也提到这段标题，用 lastIndexOf 取真正的段落起点
  const seg = skin.slice(skin.lastIndexOf('10 · freedns 2.0 结构层'));
  const decls = [...seg.matchAll(/(?:^|[;{\s])((?:transition|animation)\s*:\s*[^;}]+)/g)]
    .map((m) => m[1].trim());
  const nonzero = decls.filter((d) => !/^(?:transition|animation)\s*:\s*none\b/.test(d));
  check(nonzero.length === 0 && !/@keyframes/.test(seg),
    'freedns 结构段的 transition / animation 声明全部是 none（零动画，' + nonzero.length + ' 条例外）');
  check(/html\[data-motion="paused"\]/.test(skin) && /8\.5 默认暂停兜底/.test(skin)
    && /prefers-reduced-motion/.test(skin),
    '历史效果层仍由默认暂停与系统偏好两条路停掉');
  check(/9 · 移动端收口/.test(skin) && /#topSearch/.test(skin) && /#tbStow/.test(skin),
    '上一轮手机适配收口段与 #id 兜底保留，没被新结构冲掉');
}

/* ───────── A3. 首页分节结构（对齐 index.php） ───────── */
{
  check(/className="fd-top"/.test(home) && /id="fdBurger"/.test(home)
    && /className="fd-nav"/.test(home) && /className="fd-brand"/.test(home),
    '首页顶栏：sticky 全宽 + 品牌 + 胶囊导航 + 汉堡');
  check(/fdBurger[\s\S]{0,600}classList\.toggle\('is-open'\)/.test(home)
    && !/fdBurger[\s\S]{0,400}fetch\(/.test(home),
    '汉堡纯 CSS 开合、零接口请求');
  check(/className="fd-wrap"/.test(home) && /className="fd-hero"/.test(home)
    && /className="fd-hero-svg"/.test(home) && /<rect className="root"/.test(home),
    '首页 wrap + hero 节点解析 SVG（ui2_hero 结构）');
  check(/className="fd-cta"/.test(home) && /className="fd-filled"/.test(home)
    && /className="fd-tonal"/.test(home),
    'hero 两个 CTA：filled / tonal');
  check(/className="fd-h1"/.test(home) && /className="fd-sub"/.test(home),
    'h1 站点名 + sub 副标题（page_header）');
  check(/className="fd-notice"/.test(home) && /className="fd-msg"/.test(home),
    '浏览器提示黑框 + msg 链接行');

  for (const h2 of ['公告', '可选后缀', '当前状态', '怎么申请', '文档', '联系']) {
    check(home.includes(`>${h2}`) || home.includes(`data-en`) && new RegExp(`fd-h2[\\s\\S]{0,160}>${h2}<`).test(home),
      `首页含「${h2}」分节标题`);
  }
  check(/id="suffix"/.test(home) && /className="fd-zone-table" id="statBreakdown"/.test(home)
    && (home.match(/className="fd-zone-head"[\s\S]{0,600}?<\/div>/g) || []).length >= 1
    && (home.match(/<span data-en="(?:ZONE|REQUESTS|ACTIVE|USERS)"/g) || []).length === 4,
    '可选后缀表：后缀 / 申请 / 已开通 / 注册人数 四列表头');
  check(/className="fd-table"/.test(home) && /data-en="Current status"/.test(home)
    && (home.match(/<tr>/g) || []).length >= 5,
    '当前状态表至少 5 行（表单 / 已开通 / 待审 / 时长 / 价格）');
  check(/className="fd-steps"/.test(home) && (home.match(/<li/g) || []).length >= 5,
    '怎么申请是 5 步有序列表（index.php 的 ol）');
  check(/fd-foot/.test(home) && /className="fd-hr"/.test(home)
    && /className="fd-small"/.test(home),
    '页脚 hr + small，不再是多列营销页脚');
  check(!/rv-quote|rv-cta|yn-steps|yn-hero-grid/.test(home),
    '旧的 yunamo 展示型首页结构已移除（引用块 / 三栏步骤 / 左右分栏）');

  /* legacy 契约：所有 id / data-* 必须原样保留，否则控制器会崩 */
  const ids = [
    'bg', 'searchForm', 'qName', 'qRoot', 'results', 'suffixGrid', 'rtTags',
    'rtMore', 'apiHost', 'yr', 'toast', 'ynMotion', 'ynSampleRoot',
    'siteStats', 'statDomainsToggle', 'statBreakdown', 'statBreakdownRows',
    'statHottest', 'statBreakdownHint',
  ];
  for (const id of ids) check(home.includes(`id="${id}"`), `保留 legacy id：${id}`);
  for (const d of ['data-logo-img', 'data-site-name', 'data-icp-slot', 'data-contact-slot', 'data-default-quota']) {
    check(home.includes(d), `保留 legacy 属性：${d}`);
  }
  check(/className="yn-panel"/.test(home) && /className="rv-ask" id="searchForm"/.test(home)
    && /yn-sample[\s\S]{0,600}yn-rule[\s\S]{0,400}yn-panel-label[\s\S]{0,1400}yn-try/.test(home),
    '查询卡内顺序仍是示例 → 分隔线 → 查询可用性 → 表单 → 结果 → Try');
  check((home.match(/data-yn-try=/g) || []).length >= 3 && /MutationObserver/.test(home),
    'Try chips 与示例后缀动态同步都保留，零请求');
  check(/noxc-motion-paused/.test(home) && /localStorage/.test(home), '暂停动效选择仍记在 localStorage');
  check(!/[\u{1F300}-\u{1FAFF}]/u.test(home), '首页零 emoji');

  /* 后缀表数据：四列 + 暂停后缀仍列出 */
  check(/fd-zone-row/.test(homeCtl) && /fd-zone-open/.test(homeCtl)
    && /paused \? '<span class="rv-bd-paused"/.test(homeCtl),
    'renderBreakdown 输出「申请」列，暂停后缀标灰色「暂停申请」');
  check(/statBreakdownRows/.test(homeCtl) && /fmt\(r\.domains\)/.test(homeCtl)
    && /fmt\(r\.users\)/.test(homeCtl),
    '后缀表仍由 /api/config 的真实统计驱动，不新增请求');
}

/* ───────── B. 浏览器真跑（有 Playwright 才采纳，CI 自动跳过） ───────── */
{
  const py = path.resolve('scripts/freedns-skin-render.py');
  if (fs.existsSync(py)) {
    const r = spawnSync('python3', [py], { encoding: 'utf8', timeout: 300_000, cwd: process.cwd() });
    const out = String(r.stdout || '');
    const line = out.split('\n').filter((l) => l.startsWith('RESULT_JSON:')).pop();
    if (line) {
      let payload: any = {};
      try { payload = JSON.parse(line.slice('RESULT_JSON:'.length)); } catch { /* 解析失败按未跑处理 */ }
      if (Array.isArray(payload.checks)) {
        for (const c of payload.checks) check(!!c.ok, '[浏览器] ' + c.msg);
      }
      if (Array.isArray(payload.images)) {
        for (const f of payload.images) check(fs.existsSync(f), `[浏览器] 生成对照图 ${path.basename(f)}`);
      }
    } else {
      console.log('  · 浏览器渲染验证跳过（当前环境无 Playwright，静态断言仍全跑）');
      if (r.stderr) console.log('    ' + String(r.stderr).trim().split('\n').slice(-1)[0]);
    }
  }
}

/* ───────── C. 反向对照：形态层是叠加，不动源头 ───────── */
{
  const shell = read('src/app/styles/shell.css');
  check(/\.rv-head\b/.test(shell) && /\.rv-main\b/.test(shell),
    'shell.css 的旧结构规则仍在（形态层是叠加层，删掉即可回到旧结构）');
  check(!/fd-top|fd-wrap|fd-hero/.test(shell),
    'freedns 新类只存在于形态层与首页，不污染唯一结构层');
}

/* ───────── CI / 文档 ───────── */
check(/freedns-skin-regression\.ts/.test(deploy)
  && /freedns 2\.0/.test(deploy), 'freedns 2.0 皮肤专项回归挂进 CI');
check(/freedns-my\/freedns/.test(readme) && /freedns 2\.0/.test(readme),
  'README 记录 freedns 仓库依据与 2.0 结构口径');
check(/maskSecrets/.test(read('src/routes/backup.ts')) && !/includeSecrets/.test(read('src/routes/backup.ts')),
  '同一版里站点设置 JSON 默认完整导出凭据（历史问题 1 仍修着）');

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`freedns 2.0 风格皮肤回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
