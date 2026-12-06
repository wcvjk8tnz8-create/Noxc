/**
 * D1 省流层 · 专项回归（2026-12-06 额度 95% 紧急）
 *
 * 真跑 Hono + 计数版 mock D1，证明：
 *   A. 白名单紧：只含纯公开 GET，绝无用户态路径
 *   B. 跨 isolate 命中：同一 /api/config 第二次请求 **0 rows read**
 *      （不是「少读几行」，是 Worker 业务逻辑整个不跑）
 *   C. 带 Cookie / ?_= 强制刷新 / 非 GET / 非 200 / 带 Set-Cookie 都不入库
 *   D. SPA 空壳页面整段跳过 D1（bootstrap 零读取）
 *   E. TTL 收紧到 5 分钟、公开接口响应头 public
 *   F. CI 仅 schema.sql 变更才跑 D1 初始化（本轮部署零远程 D1）
 *   G. 反向对照：关掉 Cache API 后第二次确实会再读 D1
 *
 * 运行：npx tsx scripts/d1-saver-regression.ts
 */
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { Hono } from 'hono';
import { d1Saver, isCacheablePublicGet, publicCacheWhitelist, SAVER_TTL_SECONDS } from '../src/middleware/d1Saver.js';
import { isSpaShell, isStaticAsset } from '../src/middleware/bootstrap.js';
import { spaFallbackPaths } from '../src/lib/spaRoutes.js';
import { SESSION_CACHE_TTL } from '../src/middleware/auth.js';
import { SETTINGS_TTL } from '../src/lib/settingsCache.js';
import { CONFIG_TTL, CONFIG_CACHE_CONTROL } from '../src/lib/configCache.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

/** 计数版 D1：所有读取都计 1 次，用来证明「零 D1」 */
function countingDb() {
  let reads = 0;
  const db = {
    prepare(_sql: string) {
      const self: any = {
        bind() { return self; },
        async first() { reads++; return { value: 'x' }; },
        async all() { reads++; return { results: [] }; },
        async run() { return { meta: { changes: 1, last_row_id: 1 } }; },
      };
      return self;
    },
  };
  return { db, reads: () => reads, reset: () => { reads = 0; } };
}

/** 内存版 Cache API，模拟 Cloudflare 边缘缓存跨 isolate 共享 */
function memoryCache() {
  const store = new Map<string, { body: string; status: number; headers: Headers }>();
  return {
    async match(key: Request) {
      const hit = store.get(key.url);
      if (!hit) return undefined;
      return new Response(hit.body, { status: hit.status, headers: hit.headers });
    },
    async put(key: Request, res: Response) {
      const body = await res.clone().text();
      store.set(key.url, { body, status: res.status, headers: new Headers(res.headers) });
    },
    size: () => store.size,
  };
}

function buildApp(counter: ReturnType<typeof countingDb>, withCache: boolean) {
  const cache = memoryCache();
  if (withCache) (globalThis as any).caches = { default: cache };
  else delete (globalThis as any).caches;
  const app = new Hono();
  app.use('*', d1Saver);
  app.get('/api/config', async (c) => {
    // 模拟 buildConfigData：一次 settings 全表读
    await counter.db.prepare('SELECT key, value FROM settings').all();
    return c.json({ ok: true, siteName: 'Noxc' });
  });
  app.get('/api/stats', async (c) => {
    await counter.db.prepare('SELECT ...').first();
    return c.json({ ok: true, domains: 1 });
  });
  app.get('/api/points/me', async (c) => {
    await counter.db.prepare('SELECT ... sessions JOIN ...').first();
    return c.json({ ok: true, points: 100 });
  });
  app.get('/api/err', () => new Response('bad', { status: 500 }));
  app.post('/api/config', async (c) => c.json({ ok: true }));
  const env = { DB: counter.db, ROOT_DOMAIN: 'noxc.uk' };
  const pending: Promise<any>[] = [];
  const ctx = {
    waitUntil: (x: any) => { pending.push(Promise.resolve(x)); },
    passThroughOnException() {},
  } as any;
  const req = async (p: string, init?: RequestInit) => {
    const r = await app.fetch(new Request('https://nic.test' + p, init), env, ctx);
    // 等所有 Cache API 写入落地，断言才可靠
    await Promise.all(pending.splice(0));
    return r;
  };
  return { req, cache };
}

async function main() {
  /* ═════ A. 白名单边界 ═════ */
  {
    const list = publicCacheWhitelist();
    check(list.includes('/api/config') && list.includes('/api/stats')
      && list.includes('/api/health') && list.includes('/api/rules')
      && list.includes('/api/terms') && list.includes('/api/showcase'),
      'A1 · 白名单含公开配置 / 统计 / 条款 / 规则 / 展示');
    const forbidden = ['/api/points/me', '/api/subdomains', '/api/admin/users',
      '/api/notifications/unread', '/api/energy/orders', '/api/profile'];
    check(forbidden.every((p) => !list.includes(p)),
      'A2 · 白名单绝不含任何用户态 / 后台 / 能量订单路径');
    check(isCacheablePublicGet('/api/config', 'GET', false, false)
      && !isCacheablePublicGet('/api/config', 'GET', true, false)
      && !isCacheablePublicGet('/api/config', 'GET', false, true)
      && !isCacheablePublicGet('/api/config', 'POST', false, false)
      && !isCacheablePublicGet('/api/points/me', 'GET', false, false),
      'A3 · 带 Cookie / ?_= 强刷 / 非 GET / 非白名单一律不缓存');
    check(SAVER_TTL_SECONDS === 60,
      'A4 · 边缘副本 60 秒 TTL，公开数据不会长期滞后');
  }

  /* ═════ B. 跨 isolate 命中 → 0 rows read ═════ */
  {
    const counter = countingDb();
    const { req, cache } = buildApp(counter, true);
    const r1 = await req('/api/config');
    const after1 = counter.reads();
    check(r1.status === 200 && after1 === 1,
      `B1 · 首次 MISS 正常跑 1 次 D1（实测 ${after1}）`);
    check(cache.size() === 1, 'B2 · 首次响应已写入边缘缓存');
    check(r1.headers.get('cache-control') === 'public, max-age=60',
      'B3 · 响应头 public，Cache API 才会存');

    counter.reset();
    const r2 = await req('/api/config');
    const j2: any = await r2.json();
    check(r2.status === 200 && j2.siteName === 'Noxc'
      && r2.headers.get('X-Noxc-D1-Saver') === 'HIT',
      'B4 · 第二次返回 HIT 且数据完全一致');
    check(counter.reads() === 0,
      `B5 · ★ 跨 isolate 命中零 D1（实测 ${counter.reads()} rows read）`);

    // 统计接口同理
    const s1 = await req('/api/stats');
    check(s1.status === 200, 'B6 · /api/stats 首次正常');
    counter.reset();
    const s2 = await req('/api/stats');
    check(s2.headers.get('X-Noxc-D1-Saver') === 'HIT' && counter.reads() === 0,
      'B7 · /api/stats 命中同样零 D1');
  }

  /* ═════ C. 不该缓存的场景 ═════ */
  {
    const counter = countingDb();
    const { req, cache } = buildApp(counter, true);
    // 带 Cookie：不读也不写缓存
    await req('/api/config', { headers: { cookie: 'sh_session=abc' } });
    check(cache.size() === 0, 'C1 · 带 Cookie 的 /api/config 不入库');
    // ?_= 强刷：绕过
    await req('/api/config?_=1700000000');
    check(cache.size() === 0, 'C2 · 后台保存后的 ?_= 强制刷新绕过缓存');
    // 用户态接口
    await req('/api/points/me');
    check(cache.size() === 0, 'C3 · 用户态接口不入库');
    // POST
    await req('/api/config', { method: 'POST' });
    check(cache.size() === 0, 'C4 · 写操作不入库');
    // 非 200
    await req('/api/err');
    check(cache.size() === 0, 'C5 · 非 200 不入库');
    // 强刷必须真的拿到最新数据（再请求一次 MISS 会读 D1）
    counter.reset();
    await req('/api/config?_=999');
    check(counter.reads() === 1, 'C6 · ?_= 强刷确实回源，保证保存即生效');
  }

  /* ═════ D. SPA 空壳零 D1 ═════ */
  {
    const shells = spaFallbackPaths();
    check(shells.every((p) => isSpaShell(p)),
      `D1 · ${shells.length} 个 SPA 直达路径全部识别为空壳`);
    check(isSpaShell('/') && isSpaShell('/dashboard') && isSpaShell('/energy'),
      'D2 · /、/dashboard、/energy 都跳过 D1');
    /* 服务端回调绝不能被误判成空壳 —— 它们必须查库 */
    check(!isSpaShell('/energy/callback') && !isSpaShell('/energy/notify')
      && !isSpaShell('/api/config') && !isSpaShell('/oauth/nodeloc/callback'),
      'D3 · 能量回调 / 通知 / API / OAuth 回调不被误判为空壳');
    check(isStaticAsset('/assets/main.js') && isStaticAsset('/store.html')
      && isStaticAsset('/docs/points.html'),
      'D4 · 静态资源与静态页仍整段跳过');
    const boot = read('src/middleware/bootstrap.ts');
    check(/isStaticAsset\(path\) \|\| isSpaShell\(path\)\) return next\(\)/.test(boot),
      'D5 · bootstrap 真的把 SPA 空壳放进零 D1 分支（不是只加了个函数）');
    const idx = read('src/index.ts');
    check(idx.indexOf("app.use('*', d1Saver)") < idx.indexOf("app.use('*', bootstrap)"),
      'D6 · d1Saver 挂在 bootstrap 之前，命中后业务逻辑整个不跑');
  }

  /* ═════ E. TTL 与响应头 ═════ */
  {
    check(SESSION_CACHE_TTL === 300_000, 'E1 · session 缓存 15s → 5min');
    check(SETTINGS_TTL === 300_000, 'E2 · settings 全表缓存 30s → 5min');
    check(CONFIG_TTL === 300_000, 'E3 · config 整响应缓存 30s → 5min');
    check(CONFIG_CACHE_CONTROL === 'public, max-age=60',
      'E4 · /api/config 响应头改 public，边缘缓存可存');
    const stats = read('src/lib/publicStats.ts');
    check(/PUBLIC_STATS_TTL \|\| 1800/.test(stats) && /MEM_TTL = 300_000/.test(stats),
      'E5 · 公开统计快照 10min → 30min（GROUP BY 全表扫频率再降一档）');
    const terms = read('src/routes/terms.ts');
    check(/readSetting\(c\.env, 'max_accounts_per_ip'\)/.test(terms)
      && !/SELECT value FROM settings WHERE key = 'max_accounts_per_ip'/.test(terms),
      'E6 · /api/rules 不再直查 settings，走统一缓存层');
  }

  /* ═════ F. CI 本轮零远程 D1 ═════ */
  {
    const ci = read('.github/workflows/deploy.yml');
    check(/fetch-depth: 2/.test(ci), 'F1 · checkout 拉到 HEAD^，才能判断 schema 变更');
    check(/id: schema_change/.test(ci)
      && /git diff --name-only HEAD\^ HEAD \| grep -qx 'schema\.sql'/.test(ci),
      'F2 · 只在 schema.sql 真的变化时初始化 D1');
    check(/if: steps\.schema_change\.outputs\.changed == 'true'/.test(ci),
      'F3 · 初始化步骤带条件，代码改动部署零远程 D1 操作');
    const d1Steps = (ci.match(/wrangler d1 execute/g) || []).length;
    check(d1Steps === 1, `F4 · 全流程只有 1 处远程 D1 执行（实测 ${d1Steps}）`);
    /* 本轮没有改 schema.sql（上一提交 d34cdae 已跑过完整初始化），
       CI 的 schema_change 会判定 changed=false → 本轮部署零远程 D1。 */
    const dirty = execSync("git -c safe.directory='*' status --porcelain -- schema.sql",
      { encoding: 'utf8' }).trim();
    check(dirty === '', `F5 · 本轮未改 schema.sql，CI 会跳过初始化（git: ${dirty || 'clean'}）`);
  }

  /* ═════ G. 反向对照：没有 Cache API 时确实会重复读 D1 ═════ */
  {
    const counter = countingDb();
    const { req } = buildApp(counter, false);
    await req('/api/config');
    counter.reset();
    await req('/api/config');
    check(counter.reads() === 1,
      `G1 · 关掉 Cache API 后第二次确实再读 1 次 D1（实测 ${counter.reads()}），证明 B5 的 0 不是断言写松`);
    delete (globalThis as any).caches;
  }

  const total = ok.length + bad.length;
  console.log(`D1 省流专项回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) {
    for (const b of bad) console.log('  ✗ ' + b);
    process.exit(1);
  }
  ok.forEach((o) => console.log('  ✓ ' + o));
}

main().catch((e) => { console.error(e); process.exit(1); });
