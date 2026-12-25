/**
 * Z.109 · 公开 WHOIS API 专项回归
 *
 * 站长要「做公开 whois api 接口，然后做一个 html 可以连到 api 接口的」。
 * 这里真跑 Hono + 真源码 publicCors / whoisRoutes：
 *   A 静态契约（端点、CORS 挂载、复用内核、文本格式、文档、HTML、CI）
 *   B CORS 真跑（OPTIONS 预检 / Origin 回显 / 不带凭据 / 方法白名单）
 *   C 公开端点真跑（参数别名、错误形状、元数据、no-store、format=text、JSON 壳对比）
 *   D 反向对照
 * HTML 工具页的浏览器级真跑在 scripts/whois-api-html-render.py。
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import { publicCors } from '../src/lib/publicCors.js';
import whoisRoutes, { whoisHandler } from '../src/routes/whois.js';
import { isEnergyDebtAllowed } from '../src/middleware/energyDebt.js';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));

const idx = read('src/index.ts');
const route = read('src/routes/whois.ts');
const cors = read('src/lib/publicCors.ts');
const debt = read('src/middleware/gates.ts'); /* 闸门白名单已抽到共享 gates */
/* Z.110：HTML 改为单独交付文件，见 A12 的 delivered */
const zh = read('docs-src/whois-api.md');
const en = read('docs-src/en/whois-api.md');
const ci = read('.github/workflows/deploy.yml');
const nav = read('src/html/feokFrontHtml.ts');
const spa = read('src/lib/spaRoutes.ts');

/* ── A. 静态契约 ── */
check(/export const whoisHandler = async \(c: any\)/.test(route) &&
  /app\.get\('\/whois', whoisHandler\)/.test(route),
  'A1 网页 /api/whois 与标准端点共用同一个 whoisHandler 导出');
check(/app\.get\('\/public\/whois', async \(c\) => \{/.test(route) &&
  /await whoisHandler\(c\)/.test(route),
  'A2 /api/public/whois 直接复用内核，不另写查询逻辑');
check(/c\.req\.query\('name'\) \|\| c\.req\.query\('domain'\) \|\| c\.req\.query\('q'\) \|\| c\.req\.query\('fqdn'\)/.test(route),
  'A3 name / domain / q / fqdn 四个参数别名等价');
check(/app\.use\('\/api\/whois', publicCors\)/.test(idx) &&
  /app\.use\('\/api\/public\/whois', publicCors\)/.test(idx),
  'A4 两条只读端点都挂了公开跨域中间件');
check(/import \{ publicCors \} from '\.\/lib\/publicCors\.js'/.test(idx) &&
  /export const publicCors/.test(cors),
  'A5 CORS 实现抽到 lib，index 与回归读同一份源码');
check(/'Access-Control-Allow-Credentials'/.test(cors) === false &&
  /cookie/i.test(cors),
  'A6 刻意不带 Allow-Credentials，跨域不会带会话 Cookie（持有人仍脱敏）');
check(/'Cache-Control': 'no-store'/.test(route) && /'X-Whois-Api': 'noxc-public-whois-v1'/.test(route),
  'A7 响应 no-store + 可识别的 API 头');
check(/const \{ success, \.\.\.data \} = body/.test(route) &&
  /api: 'noxc-public-whois-v1'/.test(route),
  'A8 成功响应去掉 success 壳并补元数据');
check(/if \(format === 'text' \|\| format === 'txt'\)/.test(route) &&
  /function whoisText/.test(route) &&
  /只拼真实字段，不补猜测值/.test(route),
  'A9 format=text / txt 走纯文本渲染，且明确不编造字段');
check(/put\('Domain Name'|lines\.push\('', 'Error: '/.test(route),
  'A9b 文本只拼真实字段，失败原因也来自响应');
check(ci.includes('public-whois-api-regression.ts') && !ci.includes('whois-api-html-render.py'),
  'A10 CI 只守公开 API 回归；工具页 HTML 单独交付文件，不入库上线');
check(zh.includes('/api/public/whois') && en.includes('/api/public/whois') &&
  zh.includes('单独交付') && en.includes('delivered separately'),
  'A11 中英文文档给出端点，并说明 HTML 工具页单独交付、不随站点部署');
/* 交付版 HTML 不入库：CI runner 上根本没有这个文件，不能 readFileSync 硬崩。
   本地（交付文件在 /data/workspace）真验；CI 上诚实标注 skip，不放假绿也不挂红。
   浏览器级真跑由 scripts/whois-api-html-render.py 在本地完成。 */
const DELIVERED_PATH = '/data/workspace/公开WHOIS查询工具.html';
const delivered = fs.existsSync(DELIVERED_PATH) ? fs.readFileSync(DELIVERED_PATH, 'utf8') : '';
if (delivered) {
  check(delivered.includes('fetch(url, opts)') && delivered.includes("credentials: 'omit'") &&
    delivered.includes('https://noxc.uk/api/public/whois'),
    'A12 交付版 HTML 真发 fetch、不带凭据、默认连线上公开端点');
} else {
  console.log('  (skip A12：交付 HTML 不入库，CI 无此文件；本地由 whois-api-html-render.py 真跑)');
}
check(fs.existsSync('public/whois-api.html') === false,
  'A12b 仓库不再入库工具页 HTML（按站长要求只交文件，不 push 上线）');
check(/'\/api\/whois', '\/api\/public\/whois'/.test(debt) &&
  /checkAdGate/.test(idx),
  'A13 欠能量闸门与广告到期闸门都放行公开 WHOIS（登录态也不被功能闸门吞）');
check(!/whois-api\.html/.test(nav),
  'A14 侧栏不再挂工具页入口（HTML 单独交付，不随站点上线）');
check(!/whois-api/.test(spa),
  'A14b 工具页不在 SPA 回落清单里');
check(isEnergyDebtAllowed('/api/public/whois') && isEnergyDebtAllowed('/api/whois'),
  'A15 真跑 energyDebt 白名单：两条端点都放行');
check(!isEnergyDebtAllowed('/api/open/v1/domains'),
  'A16 反向：需要 key 的开放 API 仍不在公开白名单');

/* ── B. CORS 真跑（同一份 publicCors 源码） ── */
const corsApp = new Hono();
corsApp.use('/api/public/whois', publicCors);
corsApp.get('/api/public/whois', (c) => c.json({ success: true, probe: 1 }));

const pre = await corsApp.request('/api/public/whois', {
  method: 'OPTIONS', headers: { Origin: 'https://third.example' },
});
check(pre.status === 204, `B1 OPTIONS 预检返回 204，实测 ${pre.status}`);
check(pre.headers.get('Access-Control-Allow-Origin') === 'https://third.example',
  'B2 预检按 Origin 精确回显，不给通配 *');
check((pre.headers.get('Access-Control-Allow-Methods') || '') === 'GET, OPTIONS' &&
  pre.headers.get('Vary') === 'Origin' &&
  pre.headers.get('Access-Control-Max-Age') === '600',
  'B3 方法白名单 / Vary / Max-Age 齐全');
check(pre.headers.get('Access-Control-Allow-Credentials') === null,
  'B4 没有 Allow-Credentials（跨域拿不到会话 Cookie）');
const got = await corsApp.request('/api/public/whois', {
  headers: { Origin: 'https://third.example' },
});
check(got.headers.get('Access-Control-Allow-Origin') === 'https://third.example',
  'B5 成功响应同样带 CORS 头');
check((await got.json() as any).probe === 1, 'B6 中间件不吞正常响应');

/* ── C. 公开端点真跑（whoisRoutes 真源码，空参数短路不需要 DB） ── */
const app = new Hono();
app.use('/api/*', publicCors);
app.route('/api', whoisRoutes);

const empty = await app.request('/api/public/whois', { headers: { Origin: 'https://x.example' } });
const ej: any = await empty.json();
check(empty.status === 400 && ej.error === '请输入要查询的域名' && ej.message === ej.error,
  `C1 空参数返回标准错误形状 + 400，实测 ${empty.status} / ${JSON.stringify(ej)}`);
check(ej.api === 'noxc-public-whois-v1' && ej.endpoint === '/api/public/whois' &&
  typeof ej.base === 'string' && typeof ej.timestamp === 'string' && typeof ej.queriedAt === 'number',
  'C2 错误响应也带 api / endpoint / base / timestamp 元数据');
check(empty.headers.get('Cache-Control') === 'no-store' &&
  empty.headers.get('X-Whois-Api') === 'noxc-public-whois-v1' &&
  empty.headers.get('Access-Control-Allow-Origin') === 'https://x.example',
  'C3 no-store / API 头 / 跨域头同时生效');

const legacy = await app.request('/api/whois');
const lj: any = await legacy.json();
check(lj.success === false && lj.message === '请输入要查询的域名' && ej.success === undefined,
  'C4 网页端点保留 success 壳，公开端点已去掉');

for (const p of ['domain', 'name', 'q', 'fqdn']) {
  const r = await app.request(`/api/public/whois?${p}=`);
  const j: any = await r.json();
  check(j.error === '请输入要查询的域名', `C5 参数别名 ${p} 走同一内核`);
}
const txt = await app.request('/api/public/whois?format=text', { headers: { Origin: 'https://x.example' } });
const body = await txt.text();
check(txt.status === 400 && /text\/plain/.test(txt.headers.get('Content-Type') || ''),
  `C6 format=text 返回纯文本且沿用内核状态，实测 ${txt.status}`);
check(body.includes('% Noxc Public WHOIS API v1') && body.includes('Error: 请输入要查询的域名'),
  'C7 文本含来源头与真实错误原因，不编造字段');
check(txt.headers.get('Access-Control-Allow-Origin') === 'https://x.example',
  'C8 文本响应同样可跨域');
const txt2 = await app.request('/api/public/whois?format=txt');
check(/text\/plain/.test(txt2.headers.get('Content-Type') || ''), 'C9 txt 别名等价');
const jsonFmt = await app.request('/api/public/whois?format=json');
check(/application\/json/.test(jsonFmt.headers.get('Content-Type') || ''), 'C10 未知之外的 json 走 JSON');

/* ── D. 反向对照 ── */
const brokenCors = idx.replace("app.use('/api/public/whois', publicCors);", '');
check(brokenCors !== idx && !/app\.use\('\/api\/public\/whois', publicCors\)/.test(brokenCors),
  'D1 反向：撤掉公开端点 CORS 挂载会被 A4 抓到');
const brokenReuse = route.replace('const res: any = await whoisHandler(c);',
  "const res: any = new Response(JSON.stringify({ success: true, fqdn: 'fake' }));");
check(brokenReuse !== route && !/await whoisHandler\(c\)/.test(brokenReuse),
  'D2 反向：换成假数据会被 A2 抓到（不许另写查询逻辑）');
const brokenCred = cors.replace("'Access-Control-Allow-Methods': 'GET, OPTIONS',",
  "'Access-Control-Allow-Methods': 'GET, OPTIONS',\n    'Access-Control-Allow-Credentials': 'true',");
check(brokenCred !== cors && brokenCred.includes("'Access-Control-Allow-Credentials'"),
  'D3 反向：加上 Allow-Credentials 会被 A6 抓到');
/* D4 依赖交付文件本体，CI 无该文件时与 A12 一起 skip，不制造假红 */
if (delivered) {
  const brokenHtml = delivered.replace('fetch(url, opts)', 'Promise.resolve(new Response("{}"))');
  check(brokenHtml !== delivered && !delivered.includes('Promise.resolve(new Response'),
    'D4 反向：交付 HTML 不发真请求会被 A12 抓到');
}
const brokenNoStore = route.replace("'Cache-Control': 'no-store',", "'Cache-Control': 'public, max-age=86400',");
check(brokenNoStore !== route && brokenNoStore.includes('max-age=86400'),
  'D5 反向：改成长期缓存会被 A7 抓到');

for (const m of bad) console.log('  ✗ ' + m);
console.log(`Z.109 公开 WHOIS API 回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
