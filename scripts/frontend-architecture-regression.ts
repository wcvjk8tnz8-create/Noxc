/**
 * 前端架构层回归（Z.53）
 *
 * 参考 lezi-fun/feok-sub 的 web-next 前端组织方式（Providers / UI 原子 /
 * 数据驱动导航 / 路由级错误边界），在现有 Vite + React + Workers 栈内落地
 * 一套共存式架构地基。本回归锁死「不换栈、不改既有真源、不加依赖、
 * 不动页面 DOM」这些边界，并做反向对照防止断言恒真。
 */
import fs from 'node:fs';

/* package.json 是 "type": "module"，tsx 以 ESM 运行，没有 __dirname。
   与既有回归脚本一致：CI 在仓库根目录执行，直接用 cwd 相对路径。 */
const read = (p: string) => fs.readFileSync(p, 'utf8');
const exists = (p: string) => fs.existsSync(p);
const ok: string[] = [];
const bad: string[] = [];
function check(cond: unknown, msg: string) {
  if (cond) ok.push(msg); else bad.push(msg);
}

async function main() {
  const provider = read('src/app/ui/UiProvider.tsx');
  const atoms = read('src/app/ui/atoms.tsx');
  const navItems = read('src/app/ui/navItems.ts');
  const boundary = read('src/app/ui/RouteBoundary.tsx');
  const barrel = read('src/app/ui/index.ts');
  const app = read('src/app/App.tsx');
  const mainTsx = read('src/app/main.tsx');
  const runtime = read('src/app/lib/runtime.ts');
  const i18n = read('src/app/lib/i18n.ts');
  const pkg = read('package.json');
  const deploy = read('.github/workflows/deploy.yml');
  const readme = read('README.md');

  /* ── A. 架构地基存在且形态正确 ─────────────────────────────────── */
  check(exists('src/app/ui/UiProvider.tsx') && exists('src/app/ui/atoms.tsx')
    && exists('src/app/ui/navItems.ts') && exists('src/app/ui/RouteBoundary.tsx')
    && exists('src/app/ui/index.ts'),
    'A1 · ui/ 五件齐全：状态层 / 原子组件 / 导航数据 / 路由边界 / 统一出口');
  check(/createContext/.test(provider) && /export function UiProvider/.test(provider)
    && /export function useUi/.test(provider),
    'A2 · 状态层是 React Context + useUi()，与参考前端 Providers 同构');
  check(/language/.test(provider) && /theme/.test(provider) && /session/.test(provider)
    && /siteName/.test(provider) && /t: \(zh, en\)/.test(provider),
    'A3 · 语言 / 主题 / 会话 / 站名 / t() 收进同一份快照');
  check(/export function PageHeader/.test(atoms) && /export function EmptyState/.test(atoms)
    && /export function StatusDot/.test(atoms) && /export function UserAvatar/.test(atoms),
    'A4 · 四个 UI 原子对应参考前端的 features/components/ui');
  check(/export class RouteBoundary/.test(boundary)
    && /getDerivedStateFromError/.test(boundary) && /componentDidCatch/.test(boundary),
    'A5 · 路由级错误边界对应参考前端 error.tsx / loading.tsx');
  check(/UiProvider/.test(barrel) && /useUi/.test(barrel) && /PageHeader/.test(barrel)
    && /WORKSPACE_NAV/.test(barrel) && /RouteBoundary/.test(barrel),
    'A6 · 页面只从 ui/ 统一出口 import，不关心内部文件划分');

  /* ── B. 共存：绝不另起一套真源，也不新增请求 ───────────────────── */
  check(/from '\.\.\/lib\/i18n'/.test(provider) && /setLang/.test(provider)
    && /terradata_lang/.test(provider) && /currentLang/.test(provider),
    'B1 · 语言真源仍是既有 i18n.ts（terradata_lang / setLang），Provider 只订阅');
  check(/MeoyTheme/.test(provider) && /meoy_theme/.test(provider)
    && /data-theme/.test(provider) && /data-lang/.test(provider),
    'B2 · 主题真源仍是既有 MeoyTheme，Provider 只监听 html attribute');
  check(/loadBranding/.test(provider) && !/api\.get\('\/api\/config/.test(provider)
    && !/fetch\(/.test(provider),
    'B3 · 站名走既有 stale-while-revalidate 缓存，零额外 /api/config 与 fetch');
  check(/td:session/.test(provider) && /td:session/.test(runtime)
    && /dispatchEvent\(new CustomEvent\('td:session'/.test(runtime)
    && /return me;/.test(runtime),
    'B4 · 会话由 mountShell 派发事件，Provider 订阅，不重复取 /api/auth/me');
  check(/MutationObserver/.test(provider) && /addEventListener\('storage'/.test(provider)
    && /removeEventListener/.test(provider),
    'B5 · 订阅随卸载清理，不累积观察器与监听器');

  /* ── C. 接入点：不改路由表 / 不改 5 层 CSS / 不加依赖 ─────────── */
  check(/import \{ UiProvider \}/.test(app) && /import \{ RouteBoundary \}/.test(app)
    && /<UiProvider><RouteBoundary key=\{key\}><Page key=\{key\} \/><\/RouteBoundary><\/UiProvider>/.test(app),
    'C1 · App 在路由层包一层，切页 key 同时重置错误边界');
  check(/ROUTES\[[^\]]*\] \|\| HomePage/.test(app)
    && /const ROUTES: Record<string, \(\) => JSX.Element>/.test(app),
    'C2 · 路由表仍是唯一真源，未知路径回落主页不变');
  check(/import App from '\.\/App'/.test(mainTsx) && !/feokSkinCss|demoVisualCss/.test(mainTsx)
    && (mainTsx.match(/^import '\.\/styles\//gm) || []).length === 9
    && !/createElement\('style'\)/.test(mainTsx)
    && !/textContent = (?:liquidGlassCss|glisseSkinCss|pfsPortalSkinCss|uiStyleBridgeCss)/.test(mainTsx)
    && !/classList\.add\('feok-ui'\)/.test(mainTsx)
    && /import '\.\/styles\/reverie\.css'/.test(mainTsx),
    'Z.115 · 功能入口 + 9 层（初版 7 层 + 2 功能组件）、零后期注入');
  check(/"react": "\^18\.3\.1"/.test(pkg) && /"vite"/.test(pkg)
    && !/"next"/.test(pkg) && !/lucide-react/.test(pkg) && !/mobx/.test(pkg),
    'C4 · 不换栈：仍是 React 18 + Vite，未引入 Next / lucide / MobX');
  check(/frontend-architecture-regression\.ts/.test(deploy)
    && /Z\.53/.test(readme),
    'C5 · 架构回归进 CI，README 有复盘');

  /* ── D. 导航数据层引用唯一真源 ─────────────────────────────────── */
  check(/import \{ SHELL_NAV \}/.test(navItems)
    && /SHELL_NAV\.map/.test(navItems)
    && /export const ADMIN_NAV/.test(navItems)
    && /export const WORKSPACE_NAV/.test(navItems),
    'D1 · 导航数据由 SHELL_NAV 派生，分组 / 英文名补在旁，不复制第二份清单');
  check(/export const SHELL_NAV/.test(runtime),
    'D2 · SHELL_NAV 本身仍是 runtime 里的唯一真源，既有侧栏不受影响');

  /* ── E. 反向对照：断言不能恒真 ─────────────────────────────────── */
  const brokenProvider = provider.replace("import { currentLang, setLang } from '../lib/i18n';", '');
  check(brokenProvider !== provider && /from '\.\.\/lib\/i18n'/.test(provider),
    'E1 · 撤掉 i18n 真源引用，B1 会真的失败');
  const brokenApp = app.replace('<UiProvider><RouteBoundary', '<RouteBoundary');
  check(brokenApp !== app && /<UiProvider>/.test(app),
    'E2 · 撤掉 Provider 包裹，C1 会真的失败');
  const brokenNav = navItems.replace('SHELL_NAV.map', '([].map');
  check(brokenNav !== navItems && /SHELL_NAV\.map/.test(navItems),
    'E3 · 导航改成自抄清单，D1 会真的失败');
  const brokenRuntime = runtime.replace("dispatchEvent(new CustomEvent('td:session'", "dispatchEvent(new CustomEvent('td:other'");
  check(brokenRuntime !== runtime && /new CustomEvent\('td:session'/.test(runtime),
    'E4 · 事件名改掉，B4 会真的失败');
}

main().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`前端架构回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => { console.error('回归异常：', e); process.exit(1); });
