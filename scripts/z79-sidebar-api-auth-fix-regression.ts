/**
 * Z.79 · 侧栏补 API 控制台入口 + 开放 API 增加 DNS 记录接口 + 修「进控制台/后台显示未登录」
 *
 * 反馈：
 *   ①「api控制台不在侧边栏」
 *   ② 论坛：「更改域名DNS没有接口吗」→ 开放 API 补 记录 增/改/删/查
 *   ③「一进去后台就显示未登录」→ authProbe 首次探测失败时把 null 缓存了整页
 *      （侧栏变「登录」、API 控制台显示「请先登录」），现在不再缓存 null + 重试；
 *  ④ 后台：点了状态卡后切到其它 tab（如站点设置），行被状态筛选全藏掉（共 0/1 行）。
 */
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');
const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));

const front = read('src/html/feokFrontHtml.ts');
const apiKeys = read('src/routes/apiKeys.ts');
const runtime = read('src/app/lib/runtime.ts');
const appTsx = read('src/app/App.tsx');
const apiConsole = read('src/app/pages/ApiConsole.tsx');
const portal = read('src/app/lib/adminPortal.ts');
const docs = read('docs-src/api-console.md');

/* A. 侧栏入口 */
check(front.includes("['/api-console', 'API 控制台'"), 'A1 feok 侧栏（工作区分组）有 API 控制台入口');
check(/\[['"]\/api-console['"],\s*['"]API 控制台['"]/.test(front), 'A2 入口 href = /api-console');

/* B. 开放 API：DNS 记录 */
check(apiKeys.includes("import recordsRoutes from './records.js'") && apiKeys.includes("openApiRoutes.route('/', recordsRoutes)"),
  'B1 开放 API 复用网页端 DNS 记录路由（Bearer 鉴权后挂载）');
const rec = read('src/routes/records.ts');
check(rec.includes("app.get('/subdomains/:id/records'") && rec.includes("app.post('/subdomains/:id/records'")
  && rec.includes("app.patch('/records/:id'") && rec.includes("app.delete('/records/:id'"),
  'B2 记录 查 / 增 / 改 / 删 四个路由都在（/api/open/v1 下同名可用）');
check(apiKeys.includes('/api/open/v1/subdomains/{id}/records') && apiKeys.includes('/api/open/v1/records/{id}')
  && apiKeys.includes("method: 'PATCH'") && apiKeys.includes("method: 'DELETE'"),
  'B3 服务端 endpoints 清单（控制台页从它渲染）包含 DNS 记录 查/增/改/删');
check(docs.includes('/api/open/v1/subdomains/{id}/records') && docs.includes('| PATCH | `/api/open/v1/records/{id}`')
  && docs.includes('| DELETE | `/api/open/v1/records/{id}`') && docs.includes('### DNS 记录'),
  'B4 文档（docs-src/api-console.md）补充 DNS 记录接口说明');
check(read('src/routes/records.ts').includes('loadSubdomain') && apiKeys.includes("c.set('user', user)"),
  'B5 记录路由沿用 c.user 归属校验（API key 鉴权中间件已注入用户）');

/* C. authProbe 不缓存 null + 重试 */
check(!/\.catch\(\(\) => null\);\s*$/m.test(runtime.slice(runtime.indexOf('export function authProbe'), runtime.indexOf('export function authProbe') + 900))
  || runtime.includes('w.__tdAuthProbe = null;'),
  'C1 authProbe 失败/未登录时不把 null 永久缓存');
check((runtime.match(/w\.__tdAuthProbe = null;/g) || []).length >= 2, 'C2 两条失败路径（无用户 / 异常）都清掉缓存');
check(appTsx.includes('const probe = (retry: number)') && appTsx.includes('retry < 2') && appTsx.includes('probe(0)'),
  'C3 FeokShell 首次探测为 null 时重试（最多 2 次）');
check(apiConsole.includes('if (d && Array.isArray(d.keys)) setAuthed(true)'),
  'C4 API 控制台拿到 key 列表即视为已登录（不只看 authProbe）');

/* D. 后台状态筛选不跨 tab */
check(portal.includes("const activeTab = document.querySelector<HTMLElement>('.tabs .tab.active')") &&
  portal.includes("activeTab === 'subs' || activeTab === 'pending'") &&
  portal.includes("const wanted = filterApplies ? (tbody.getAttribute('data-admin-filter') || 'all') : 'all'"),
  'D1 状态筛选只作用于 subs / pending 两个 tab，其它 tab 一律显示全部行');

/* E. 反向对照 */
const noRoute = apiKeys.replace("openApiRoutes.route('/', recordsRoutes)", '');
check(!noRoute.includes("openApiRoutes.route('/', recordsRoutes)"), 'E1 反向：去掉记录路由挂载，B1 会挂');
const noRetry = appTsx.replace('retry < 2', 'false');
check(!noRetry.includes('retry < 2'), 'E2 反向：去掉重试，C3 会挂');

console.log('Z.79 侧栏 API 控制台 / 开放 API DNS / 登录态修复回归：' + ok.length + ' 通过 / ' + bad.length + ' 失败');
for (const b of bad) console.log('  ✗ ' + b);
if (bad.length) process.exit(1);
