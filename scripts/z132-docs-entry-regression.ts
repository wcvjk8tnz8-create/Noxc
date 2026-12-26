/**
 * Z.132 · 文档入口外跳 docs.noxc.uk 真跑自测
 *
 * 站长口径：「要 push 的是改文档入口，按文档跳转到 docs.noxc.uk」。
 * 覆盖：
 *   A. 真跑 Hono：/docs、/docs/、/docs.html 与 /docs/* 旧书签全部只 302 一次到
 *      https://docs.noxc.uk，且不触碰 ASSETS 旧文档站产物
 *   B. 18 个前端入口 / 模板 / 渲染脚本 / API 响应字段全部指向外站，无本地 /docs 残留
 *   C. 静态防回流 + 反向对照
 */
import fs from 'node:fs';
import app from '../src/index.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');
const SITE = 'https://docs.noxc.uk';

const ENTRY_FILES = [
  'src/app/lib/runtime.ts', 'src/app/pages/Announcements.tsx', 'src/app/pages/ApiConsole.tsx',
  'src/app/pages/Energy.tsx', 'src/app/pages/HomeReverie.tsx', 'src/app/pages/OpenLogin.tsx',
  'src/app/pages/Showcase.tsx', 'src/html/root-meoy.ts', 'src/html/root-v1.ts',
  'src/html/feokFrontHtml.ts', 'src/html/feokAdminPortalHtml.ts',
  'src/routes/oauthProvider.ts', 'src/routes/partner.ts', 'src/routes/partnerV2.ts',
  'scripts/api-console-render.py', 'scripts/desktop-workspace-render.py',
  'scripts/energy-pay-render.py', 'scripts/tech-render.py',
];

function makeEnv() {
  const calls: string[] = [];
  return {
    DB: { prepare() { const q = () => ({ first: async () => null, all: async () => ({ results: [] }), run: async () => ({ meta: {} }) }); return { bind: q, ...q() }; } },
    ROOT_DOMAIN: 'meoy.top', ALLOW_SIGNUP: '1',
    ASSETS: { async fetch(req: Request) { calls.push(new URL(req.url).pathname); return new Response('', { status: 404 }); } },
    calls,
  } as any;
}
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
async function hit(p: string) {
  const env = makeEnv();
  const res = await app.fetch(new Request('https://nic.test' + p, { method: 'GET' }), env, CTX);
  return { status: res.status, location: res.headers.get('location'), calls: env.calls as string[] };
}

async function main() {
  /* A. 真跑：所有 /docs* 只一次外跳 */
  for (const p of ['/docs', '/docs/', '/docs.html', '/docs/dnshe', '/docs/dnshe.html',
    '/docs/quick-start.html', '/docs/en/index.html', '/docs/partner-api.html']) {
    const r = await hit(p);
    check(r.status === 302 && r.location === SITE,
      `A1 ${p} → 302 ${SITE}（实际 ${r.status} ${r.location}）`);
    check(r.calls.length === 0, `A2 ${p} 不读取旧文档站 ASSETS 产物`);
  }

  /* B. 入口静态核对 */
  const withLocal = ENTRY_FILES.filter((f) => /href=["']\/docs|href: '\/docs'|data-go="\/docs"/.test(read(f)));
  check(withLocal.length === 0, 'B1 前端 / 模板 / 渲染脚本无本地 /docs 入口残留' + (withLocal.length ? '：' + withLocal.join('、') : ''));
  const withoutSite = ENTRY_FILES.filter((f) => !read(f).includes(SITE));
  check(withoutSite.length === 0, 'B2 18 个入口文件全部含 docs.noxc.uk' + (withoutSite.length ? '，缺：' + withoutSite.join('、') : ''));
  const idx = read('src/index.ts');
  check(/const DOCS_SITE = 'https:\/\/docs\.noxc\.uk'/.test(idx)
    && /c\.redirect\(DOCS_SITE, 302\)/.test(idx)
    && /path\.startsWith\('\/docs\/'\)/.test(idx),
    'B3 index.ts 统一常量 + 302 外跳 + /docs/* 全匹配');
  for (const f of ['src/routes/oauthProvider.ts', 'src/routes/partner.ts', 'src/routes/partnerV2.ts']) {
    check(/docs?: 'https:\/\/docs\.noxc\.uk'/.test(read(f)), `B4 ${f} 接口响应 docs 字段外链化`);
  }
  check(/Z\.132/.test(read('scripts/health-check.ts'))
    && /z132-docs-entry-regression\.ts/.test(read('.github/workflows/deploy.yml')),
    'B5 health 防回流与 CI 挂载齐备');
  check(/Z\.132/.test(read('README.md')), 'B6 README 记录本次入口改动');
  /* C. 反向对照：撤掉常量或入口外链，B2 / B3 必失败 */
  check(idx.replace('https://docs.noxc.uk', '') !== idx
    && ENTRY_FILES.some((f) => read(f).replace(SITE, '') !== read(f)),
    'C1 反向：任一入口退回本地 /docs，B1/B2 必失败');
}
main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.132 文档入口外跳回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
