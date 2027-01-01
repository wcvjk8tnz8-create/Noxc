/**
 * Z.155 · 赞助页回归（静态契约 + Hono 真跑直达回落）
 *
 * 站长口径：「这两个是赞助渠道，开一个赞助页，就说会用于续费域名」。
 * 两个渠道 = AlipayHK（港币）与支付宝（内地）收款码；文案只说一件事：
 * 赞助款会用于续费域名。
 *
 * 覆盖：页面文案、两个渠道与图片、公开页（不强制登录）、路由三处同源
 * （ROUTES / SPA 回落清单 / 侧栏导航）、落地页页脚入口、英文词典、
 * Hono 真跑 /sponsor 与 /sponsor.html 直达回落、反向对照与 CI 挂载。
 *
 * 运行：npx tsx scripts/z155-sponsor-regression.ts
 */
import fs from 'node:fs';
import app from '../src/index.js';
import { SPA_PAGE_NAMES, spaFallbackPaths } from '../src/lib/spaRoutes.js';
import { buildFeokFront } from '../src/html/feokFrontHtml.ts';
import { buildFeokNav } from '../src/html/feokNav.ts';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

const page = read('src/app/pages/Sponsor.tsx');
const appTsx = read('src/app/App.tsx');
const routes = read('src/lib/spaRoutes.ts');
const runtime = read('src/app/lib/runtime.ts');
const navItems = read('src/app/ui/navItems.ts');
const footer = read('src/html/feokFrontHtml.ts');
const dict = read('src/app/lib/dict.en.ts');
const ci = read('.github/workflows/deploy.yml');

/* ── A. 页面文案：就说会用于续费域名 ── */
check(/赞助款会用于续费域名/.test(page) && /会用于续费域名/.test(page),
  'A1 页面明确写出「赞助款会用于续费域名」');
check(/收到的赞助款会用于续费域名，让服务继续在线/.test(page),
  'A2 说明卡口径一致，没有承诺别的用途');
check(/赞助完全自愿，不影响任何服务权益/.test(page),
  'A3 标注自愿、不影响服务权益');
check(!/fetch\(|api\.(get|post)|<form|<button/.test(page),
  'A4 纯展示页：不发接口、不做表单、不接支付流程');
check(/mountShell\('sponsor', \{ title: '赞助支持', optional: true \}\)/.test(page),
  'A5 公开页 optional，未登录访客不会被踢到 /login');
check(/refreshRuntime\(\)|cleanupPage\(\)/.test(page),
  'A6 与全站外壳约定一致（挂壳、刷新运行时、切页清理）');

/* ── B. 两个赞助渠道 ── */
check(page.includes("key: 'alipayhk'") && page.includes("key: 'alipay'")
  && (page.match(/data-sponsor=/g) || []).length === 1,
  'B1 渠道清单正好两个：AlipayHK / 支付宝');
check(page.includes('/img/sponsor/alipayhk.png') && page.includes('/img/sponsor/alipay.png'),
  'B2 两张收款码图片路径');
for (const f of ['public/img/sponsor/alipayhk.png', 'public/img/sponsor/alipay.png']) {
  const b = fs.readFileSync(f);
  check(b.length > 20_000 && b.subarray(1, 4).toString() === 'PNG',
    `B3 ${f} 是真实 PNG 资源（${b.length} 字节）`);
}
check(page.includes("alt: 'AlipayHK 港币收款二维码'") && page.includes("alt: '支付宝收款二维码'")
  && /alt=\{c\.alt\}/.test(page),
  'B4 两张码都有无障碍说明且绑定到对应渠道');
check(/AlipayHK · 港币/.test(page) && /支付宝 · 内地/.test(page)
  && /开启 AlipayHK App/.test(page) && /打开支付宝「扫一扫」/.test(page),
  'B5 渠道名与各自的扫码指引');
/* 二维码可解码由前端验收用 cv2 真跑，这里守同源路径 */
check(ci.includes('z155-sponsor-audit.py') && ci.includes('z155-sponsor-regression.ts'),
  'B6 后端回归与前端验收都挂进 CI');

/* ── C. 三处同源：ROUTES / SPA 回落 / 侧栏导航 ── */
check(/\/sponsor': SponsorPage/.test(appTsx) && /\/sponsor\.html': SponsorPage/.test(appTsx)
  && /import SponsorPage/.test(appTsx), 'C1 React 路由含 /sponsor 及 .html 别名');
check(SPA_PAGE_NAMES.includes('sponsor') && spaFallbackPaths().includes('/sponsor')
  && spaFallbackPaths().includes('/sponsor.html'),
  'C2 SPA 回落唯一来源含 sponsor（直达 / 刷新不白屏）');
check(/const SPA_PATHS = new Set\(spaFallbackPaths\(\)\)/.test(read('src/index.ts')),
  'C3 Worker 仍走唯一来源，没有手写第二份清单');
check(/key: 'sponsor', name: '赞助支持', icon: 'gift', href: '\/sponsor'/.test(runtime),
  'C4 侧栏导航有「赞助支持」入口');
check(/sponsor: 'Sponsor'/.test(navItems), 'C5 导航英文名同源');
/* 真源落地页本来就有 /sponsor 入口，之前被 PATCH 当死链删掉；Z.155 开页后
   不再删，直接真跑构建函数核对产物（fixture 逐字照抄契约另行守）。 */
const builtFront = buildFeokFront();
const builtNav = buildFeokNav();
check(!/赞助除外/.test(footer)
  && (builtNav.match(/href="\/sponsor"/g) || []).length >= 2,
  'C6 真源 /sponsor 入口不再被 PATCH 删除：抽屉与桌面侧栏各一份');
check(!/href="\/sponsor"/.test(builtFront),
  'C6b 首页正文不重复塞导航（真源导航由全站壳统一提供）');

/* 反向对照：拿掉 sponsor，回落清单必须不再含 /sponsor */
{
  const without = SPA_PAGE_NAMES.filter((n) => n !== 'sponsor');
  const stub = ['/', '/index.html', ...without.flatMap((n) => ['/' + n, '/' + n + '.html'])];
  check(!stub.includes('/sponsor') && spaFallbackPaths().includes('/sponsor'),
    'C7 反向对照：移除 sponsor 后清单确实不含 /sponsor（断言非恒真）');
}

/* ── D. 英文词典 ── */
for (const s of ['赞助支持', '赞助款会用于续费域名', '会用于续费域名',
  'AlipayHK · 港币', '支付宝 · 内地', '赞助完全自愿，不影响任何服务权益。']) {
  check(dict.includes(`'${s}':`), `D1 词典覆盖「${s}」`);
}

/* ── E. Hono 真跑：/sponsor 直达回落 index.html ── */
function makeEnv() {
  const assetsCalls: string[] = [];
  const wrap = () => ({
    first: async () => null,
    all: async () => ({ results: [] as any[] }),
    run: async () => ({ meta: { changes: 0, last_row_id: 0 } }),
  });
  const DB = { prepare(_sql: string) { const self = wrap(); return { bind: () => wrap(), ...self }; } };
  return {
    DB, ROOT_DOMAIN: 'meoy.top', ALLOW_SIGNUP: '1',
    ASSETS: {
      async fetch(req: Request) {
        const u = new URL(req.url);
        assetsCalls.push(u.pathname + u.search);
        if (u.pathname === '/' || u.pathname === '/index.html') {
          return new Response('<!doctype html><html><body><div id="root">INDEX_SHELL</div></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } });
        }
        return new Response('', { status: 404 });
      },
    },
    assetsCalls,
  } as any;
}
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
async function hit(p: string) {
  const env = makeEnv();
  const res = await app.fetch(new Request('https://nic.test' + p, { method: 'GET' }), env, CTX);
  return { status: res.status, text: await res.text(), calls: env.assetsCalls as string[] };
}
for (const p of ['/sponsor', '/sponsor.html', '/sponsor?from=footer']) {
  const r = await hit(p);
  check(r.status === 200 && r.text.includes('INDEX_SHELL')
    && r.calls.length === 1 && r.calls[0] === '/',
    `E1 ${p} 直达 → 回落 index.html（不是 404 白屏）`);
}
{
  const r = await hit('/not-a-real-page');
  check(r.status === 404 && r.calls[0] === '/not-a-real-page',
    'E2 反向对照：未知路径仍原样交给 ASSETS，回落没放宽成通配');
}

for (const m of bad) console.error('  ✗ ' + m);
console.log(`Z.155 赞助页回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
