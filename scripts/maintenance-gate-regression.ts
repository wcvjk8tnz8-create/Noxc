/**
 * 临时暂停访问闸门专项回归（CI 步骤：临时暂停访问闸门回归）
 *
 * 背景：2026-12-05 晚 D1 每日读取额度耗尽，用户要求写「Noxc 暂停访问至 08:00」，
 * 且**必须真的到 08:00 自动解除**，不能遗留成永久停站。
 *
 * 真跑 Hono，验证四件会真出事的点：
 *   A. 暂停期所有页面 / 接口在第一个 middleware 就短路，零 D1（下游一次没进）
 *   B. 静态资源放行（ASSETS 直出，本来也不打 D1），API 一律拦
 *   C. 到截止时间（含恰好等于）自动放行 —— 用注入时钟真跑，不是纸面承诺
 *   D. 维护页完全自包含，不加载 SPA / 不 fetch / 不引外部资源
 *
 * 运行：npx tsx scripts/maintenance-gate-regression.ts
 *
 * ── 早上铲除清单（2026-12-06 第一次对话第一件事）────────────────────
 *   1. src/index.ts 删 import、删 app.use('*', maintenanceGate)、删 scheduled 判断
 *   2. 删 src/middleware/maintenance.ts
 *   3. .github/workflows/deploy.yml 删本步骤（步骤带文件存在判断，漏删也不会挂）
 *   4. 删本脚本、README 文末 Z.20
 *   即使全忘，08:00 之后闸门也只会直接 next()，不会拦任何人。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  MAINTENANCE_UNTIL_MS,
  MAINTENANCE_UNTIL_LABEL,
  MAINTENANCE_ENABLED,
  maintenanceActive,
  createMaintenanceGate,
} from '../src/middleware/maintenance.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* ─── A. 截止时间：UTC 00:00 = 北京时间 08:00（D1 额度重置点） ─── */
{
  const d = new Date(MAINTENANCE_UNTIL_MS);
  check(d.toISOString() === '2026-12-06T00:00:00.000Z',
    '截止时间硬编码为 2026-12-06T00:00:00Z（实际 ' + d.toISOString() + '）');
  const cst = new Date(MAINTENANCE_UNTIL_MS + 8 * 3600_000);
  check(cst.getUTCHours() === 8 && cst.getUTCMinutes() === 0,
    '换算到北京时间是 08:00（D1 免费额度 UTC 日重置点）');
  check(MAINTENANCE_UNTIL_LABEL === '2026-12-06 08:00', '页面文案标注 2026-12-06 08:00');
  check(MAINTENANCE_ENABLED === true, '一次性开关当前为启用（早上改成 false 或整段删除即可铲除）');

  /* 纯时间判定：真跑边界 */
  const before = MAINTENANCE_UNTIL_MS - 1;
  const after = MAINTENANCE_UNTIL_MS + 1;
  check(maintenanceActive(before) === true, '截止前 1ms 仍在暂停');
  check(maintenanceActive(MAINTENANCE_UNTIL_MS) === false, '恰好 08:00 立即解除（不是 08:01）');
  check(maintenanceActive(after) === false, '08:00 之后一律放行');
  check(maintenanceActive(MAINTENANCE_UNTIL_MS + 86400_000) === false, '次日仍放行，不会自己重新开启');
  check(maintenanceActive(MAINTENANCE_UNTIL_MS - 86400_000) === true, '前一天仍在暂停窗口内');
}

/* ─── B/C. 真跑 Hono：暂停期零 D1、到点自动放行 ─── */
function makeApp(gate: ReturnType<typeof createMaintenanceGate> | null, reached: string[]) {
  const app = new Hono();
  if (gate) app.use('*', gate as any);
  /* 模拟「下游任何东西」：一旦进到这里，真实站点就会走 bootstrap → D1 */
  app.use('*', async (c, next) => {
    reached.push(new URL(c.req.url).pathname);
    await next();
  });
  app.get('*', (c) => c.text('DOWNSTREAM'));
  app.all('/api/*', (c) => c.text('DOWNSTREAM'));
  return app;
}

async function main() {
  const BEFORE = MAINTENANCE_UNTIL_MS - 3600_000; // 07:00 CST
  const gate = createMaintenanceGate(() => BEFORE);

  {
    const reached: string[] = [];
    const app = makeApp(gate, reached);
    const paths = ['/', '/dashboard', '/energy', '/docs', '/docs/', '/whois.html',
      '/api/config', '/api/stats', '/api/admin/settings', '/api/app/v1/bootstrap'];
    for (const p of paths) {
      const r = await app.request(p);
      check(r.status === 503, `暂停期拦住 ${p}（503）`);
      check(r.headers.get('cache-control')?.includes('no-store') === true,
        `${p} 不缓存，避免 08:00 后还拿到旧维护页`);
      const retry = Number(r.headers.get('retry-after') || 0);
      check(retry === 3600, `${p} Retry-After = 剩余秒数（3600）`);
      check(r.headers.get('x-noxc-maintenance')?.includes('2026-12-06T00:00:00Z') === true,
        `${p} 带可排查的截止标记`);
    }
    check(reached.length === 0,
      '所有页面 / 接口都在第一个 middleware 短路，下游一次都没进 = 暂停期零 D1');
  }

  {
    const r = await makeApp(gate, []).request('/');
    const html = await r.text();
    check(html.includes('Noxc 暂停访问') && html.includes('至 2026-12-06 08:00 自动恢复'),
      '维护页写明「暂停访问至 08:00」');
    check(html.includes('D1 读取额度已用尽') && html.includes('到点自动恢复'),
      '说明原因是 D1 额度耗尽，并明确到点自动恢复、无需操作');
    check(html.includes('每日额度于 UTC 00:00') && html.includes('北京时间 08:00'),
      '解释 08:00 是 Cloudflare 每日额度重置点');
    /* 自包含：不加载 SPA、不 fetch、不引外部资源 */
    check(!/<script[^>]+src=/i.test(html), '维护页不引外部脚本（不加载 SPA）');
    check(!/<link\b/i.test(html), '维护页不引外部样式 / 字体');
    check(!/\bfetch\s*\(/.test(html), '维护页不 fetch 任何接口');
    check(!/\/api\//.test(html), '维护页 HTML 里没有任何 /api/ 引用');
    check(!/@import|url\(\s*https?:/i.test(html), '维护页无远程 CSS / 图片');
    check(html.includes('Date.now()') && html.includes('location.reload()')
      && html.includes('setTimeout'), '倒计时纯内联 JS，到 0 自动刷新（此时服务端已放行）');
    check(html.includes('prefers-color-scheme:dark') && html.includes('--primary:#0b57d0'),
      '维护页沿用 Material 3 蓝 + 浅蓝 / 蓝 + 黑双主题');
  }

  {
    const reached: string[] = [];
    const app = makeApp(gate, reached);
    for (const p of ['/assets/app.css', '/img/logo.jpg', '/favicon.ico', '/site.webmanifest']) {
      const r = await app.request(p);
      check(r.status === 200, `静态资源放行 ${p}（ASSETS 直出，本来零 D1）`);
    }
    check(reached.length === 4, '放行的只有静态资源，且都确实到了下游');
    /* /api 下即使长得像静态文件也不放行 */
    const r = await app.request('/api/config.json');
    check(r.status === 503, '/api/ 下一律拦，不被 .json 静态后缀绕过');
  }

  /* ─── B2. 内部回归旁路：只放 .test，生产域名一个都不放 ─── */
  {
    const reached: string[] = [];
    const app = makeApp(gate, reached);
    for (const host of ['nic.test', 'a.test', 'x.test', 'fixed.test']) {
      const r = await app.request(`https://${host}/`);
      check(r.status === 200, `RFC 2606 回归保留域 ${host} 放行（否则 CI 20+ 套真跑回归全 503）`);
    }
    for (const url of [
      'https://nic.299282.xyz/',
      'https://noxc.uk/api/config',
      'https://meoy.top/',
      'https://whois.meoy.top/google',
    ]) {
      const r = await app.request(url);
      check(r.status === 503, `生产域名 ${new URL(url).hostname} 仍被拦，旁路不泄漏到线上`);
    }
    check(reached.length === 4, '只有 4 个 .test 请求到达下游');
  }

  /* ─── C. 真的到 08:00 自动解除（注入时钟真跑） ─── */
  for (const [label, now] of [
    ['恰好 08:00', MAINTENANCE_UNTIL_MS],
    ['08:00 后 1ms', MAINTENANCE_UNTIL_MS + 1],
    ['次日早上', MAINTENANCE_UNTIL_MS + 86400_000],
  ] as const) {
    const reached: string[] = [];
    const app = makeApp(createMaintenanceGate(() => now), reached);
    const r = await app.request('/');
    check(r.status === 200 && (await r.text()) === 'DOWNSTREAM',
      `${label}：站点自动恢复（200），无需改代码 / 清缓存 / 跑定时任务`);
    const api = await app.request('/api/config');
    check(api.status === 200, `${label}：接口也自动恢复`);
    check(reached.length === 2, `${label}：请求正常走到下游`);
  }

  /* ─── D. 反向对照：不挂闸门（= 早上铲除后）全部正常 ─── */
  {
    const reached: string[] = [];
    const app = makeApp(null, reached);
    const r = await app.request('/');
    check(r.status === 200 && reached.length === 1,
      '反向对照：删掉挂载行后请求直达下游，铲除不会留下任何副作用');
  }

  /* ─── E. 静态结构 / CI / 文档 ─── */
  {
    const idx = read('src/index.ts');
    const uses = [...idx.matchAll(/app\.use\(/g)].map((m) => m.index!);
    const gateAt = idx.indexOf("app.use('*', maintenanceGate)");
    const bootAt = idx.indexOf("app.use('*', bootstrap)");
    check(gateAt > 0 && gateAt === Math.min(...uses),
      'maintenanceGate 是 index.ts 的第一个 app.use（在任何 bootstrap 之前）');
    check(gateAt < bootAt, '闸门在 bootstrap 之前，暂停期不会触发配置读取 / D1');
    check(/import \{ maintenanceGate, maintenanceActive \} from '\.\/middleware\/maintenance\.js'/.test(idx),
      'index.ts 正确导入闸门');
    const sched = idx.slice(idx.indexOf('async scheduled'));
    check(/if \(maintenanceActive\(\)\) return;/.test(sched)
      && sched.indexOf('if (maintenanceActive()) return;') < sched.indexOf('runAiReviewBatch'),
      '暂停期整点 cron 也跳过（AI 批处理会查待审域名 = 打 D1）');

    const mod = read('src/middleware/maintenance.ts');
    const imports = [...mod.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    check(imports.every((i) => i === 'hono'),
      '闸门模块只依赖 hono 类型，不 import 任何 db / settings / config 模块');
    check(!/env\.DB|\.prepare\(|allSettings|getConfigCache|bootstrap/.test(mod.replace(/\/\*[\s\S]*?\*\//g, '')),
      '闸门代码里零 D1 / 零配置查询');
    check(/Date\.now\(\)/.test(mod), '判定只用 Date.now()，不写库 / 不写 KV / 不依赖缓存失效');
    check(/RFC 2606/.test(mod) && /isTestHost/.test(mod) && mod.includes('test$/i'),
      '.test 旁路有 RFC 2606 说明，且生产域名不受影响');

    const yml = read('.github/workflows/deploy.yml');
    check(/maintenance-gate-regression\.ts/.test(yml), '专项回归挂进 CI');
    check(yml.includes('if [ -f scripts/maintenance-gate-regression.ts ]'),
      'CI 步骤带文件存在判断：早上删脚本漏删步骤也不会挂');
    const readme = read('README.md');
    check(/### Z\.20/.test(readme) && /铲除清单/.test(readme) && /08:00/.test(readme),
      'README 文末 Z.20 写明自动解除与完整铲除清单');
  }

  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`临时暂停访问闸门回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
