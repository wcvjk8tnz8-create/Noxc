/**
 * D1 读取 · 第三轮优化专项回归（CI 步骤：D1 读取第三轮回归）
 *
 * 背景：2026-12-05 晚 D1 每日读取额度再次被打满。前两轮压住了统计快照、
 * /api/config 整响应缓存、静态资源零 D1、settings 统一缓存，但漏了六处
 * 「每请求固定成本」：
 *
 *   1. loadUser 对每个带 Cookie 的 /api/* 都跑一次 sessions JOIN
 *      —— 一个页面首屏 5~8 个接口就是 5~8 次
 *   2. buildConfigData 每次重建都调 nodelocEnabled / githubEnabled，
 *      两者为「改密钥即时生效」各跑 6 / 7 次 readSettingFresh
 *   3. pointRules 在查价 / 查余额 / WHOIS / 兑换预览都直查一次 settings IN
 *   4. whois holderMode 每次公开查询直查一次 settings
 *   5. energy.ts ensureTable 没有任何守卫，而 /api/energy/debt 是每次整页加载
 *      都打的接口 → 每请求 3 条 CREATE + 1 条 PRAGMA + 最多 6 条 ALTER
 *   6. energyDebtGuard 对每个登录用户每条 API 都跑一次带子查询的欠单查询
 *
 * 本回归真跑 bootstrap + energyDebtGuard + energyRoutes + 计数型内存 D1，
 * 量化「优化后每个 isolate 首屏只花几次 D1」，并用反向对照证明断言不是恒真。
 *
 * 运行：npx tsx scripts/d1-read-phase3-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { bootstrap } from '../src/middleware/bootstrap.js';
import { energyDebtGuard } from '../src/middleware/energyDebt.js';
import { clearSessionCache, SESSION_CACHE_TTL } from '../src/middleware/auth.js';
import { allSettings, invalidateSettings, pickSettings } from '../src/lib/settingsCache.js';
import { ensureMigrations, __resetMigrationsForTest } from '../src/lib/runtimeMigrations.js';
import { clearEnergyDebtCache, ENERGY_DEBT_GATE_KEY } from '../src/lib/energyDebt.js';
import { pointRules } from '../src/routes/points.js';
import { nodelocEnabled } from '../src/lib/nodeloc.js';
import { githubEnabled } from '../src/lib/github.js';
import { energyRoutes } from '../src/routes/energy.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

type Env = { DB: any; ROOT_DOMAIN: string; ROOT_DOMAINS: string; CF_ZONE_IDS: string; ASSETS: any };

function makeEnv() {
  const calls: string[] = [];
  const settings = new Map<string, string>([
    ['root_domains_extra', ''], ['cf_zone_ids_extra', ''],
    ['root_domains_disabled', ''], ['root_dns_backends', ''],
    ['runtime_migrations_v3', '1'],
    /* Z.134：OAuth 补索引上线后首个请求即完成，生产稳态 marker 已落库。
       本回归测的是稳态成本；首次升级的 3 条 DDL 真跑覆盖在
       z134-oauth-index-regression.ts 的 C 段。 */
    ['oauth_indexes_v1', '1'],
    /* Z.105：一次性配额空投上线后首个请求即完成发放，生产稳态 marker 已落库。
       本回归测的是「每个 isolate 首屏只花几次 D1」的稳态成本；首次发放的
       真跑覆盖在 quota-gift-regression.ts 的 G 段。 */
    ['quota_gift_v1_plus50', '1'],
    ['nodeloc_energy_schema_v2', '1'],
    [ENERGY_DEBT_GATE_KEY, '1'], ['rejected_sweep_v1', '1'],
    ['domain_cost', '60'], ['short_domain_cost', '300'],
    ['short_domain_len', '3'], ['initial_points', '100'],
    ['checkin_points', '30'], ['root_point_costs', ''],
    ['whois_holder', 'masked'],
    ['nodeloc_enabled', '0'], ['github_enabled', '0'],
  ]);
  const sessions: any[] = [{
    token: 'tok-1', user_id: 7, expires_at: Date.now() + 1e9,
    email: 'u@x.com', role: 'user', status: 'active',
    quota: 5, ban_reason: '', created_at: 1700000000000,
  }];
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

  const exec = (sql: string, args: any[]) => {
    const s = norm(sql);
    calls.push(s);
    const rows: any[] = [];
    let changes = 0;
    if (/^SELECT key, value FROM settings$/.test(s)) {
      for (const [key, value] of settings) rows.push({ key, value });
    } else if (/^SELECT key, value FROM settings WHERE key IN/.test(s)) {
      const keys = (s.match(/IN \((.*?)\)/)?.[1] || '').split(',')
        .map((x) => x.trim().replace(/^'|'$/g, ''));
      for (const [key, value] of settings) if (keys.includes(key)) rows.push({ key, value });
    } else if (/^SELECT value FROM settings WHERE key = \?$/.test(s)) {
      const v = settings.get(String(args[0]));
      if (v !== undefined) rows.push({ value: v });
    } else if (/^SELECT value FROM settings WHERE key = '/.test(s)) {
      const k = s.match(/key = '([^']+)'/)?.[1] || '';
      const v = settings.get(k);
      if (v !== undefined) rows.push({ value: v });
    } else if (/^SELECT s\.user_id, s\.expires_at, u\.\* FROM sessions s JOIN users u/.test(s)) {
      const r = sessions.find((x) => x.token === String(args[0]));
      if (r) rows.push(r);
    } else if (/^SELECT \* FROM users WHERE id = \?/.test(s)) {
      rows.push({ id: 7, email: 'u@x.com', role: 'user', status: 'active',
        quota: 5, created_at: 1700000000000 });
    } else if (/^SELECT DISTINCT user_id FROM nodeloc_energy_orders/.test(s)) {
      /* 本回归默认全站无欠单 */
    } else if (/^SELECT .* FROM nodeloc_energy_orders/.test(s)) {
      /* 欠款明细：默认无，返回空 */
    } else if (/^PRAGMA table_info\(/.test(s)) {
      for (const name of ['order_id', 'user_id', 'kind', 'money', 'protocol',
        'refund_of', 'target_fqdn', 'target_label', 'target_root', 'status']) {
        rows.push({ name });
      }
    } else if (/^INSERT INTO settings\(key, value\) VALUES \(\?, '1'\) ON CONFLICT\(key\) DO NOTHING/.test(s)) {
      /* Z.105 抢锁语义：已存在就不写、changes=0，不重复发放 */
      const k = String(args[0]);
      if (!settings.has(k)) { settings.set(k, '1'); changes = 1; }
    } else if (/^INSERT INTO settings\(key, value\) VALUES \(\?, '1'\)/.test(s)) {
      settings.set(String(args[0]), '1'); changes = 1;
    } else if (/^INSERT INTO settings\(key,value\) VALUES \(\?,\?\)/.test(s)) {
      settings.set(String(args[0]), String(args[1])); changes = 1;
    } else if (/^DELETE FROM settings WHERE key =/.test(s)) {
      changes = 1;
    }
    return { rows, changes };
  };

  const wrap = (sql: string, args: any[]) => ({
    first: async () => exec(sql, args).rows[0] ?? null,
    all: async () => ({ results: exec(sql, args).rows }),
    run: async () => ({ meta: { changes: exec(sql, args).changes, last_row_id: 0 } }),
  });
  const DB = {
    prepare(sql: string) {
      const base = wrap(sql, []);
      return { bind: (...a: any[]) => wrap(sql, a), ...base };
    },
  };
  const env: Env = {
    DB, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk,meoy.top', CF_ZONE_IDS: '',
    ASSETS: { fetch: async () => new Response('ASSET', { status: 200 }) },
  };
  return { env, calls, settings };
}

const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const PATHS = ['/api/subdomains', '/api/points/me', '/api/auth/me',
  '/api/profile', '/api/notifications', '/api/tickets'];

function harness(env: Env) {
  const app = new Hono();
  app.use('*', bootstrap);
  app.use('*', energyDebtGuard);
  for (const p of PATHS) app.get(p, (c) => c.json({ success: true, reached: true }));
  return (p: string) => app.fetch(
    new Request('https://nic.test' + p, { headers: { cookie: 'sh_session=tok-1' } }),
    env, CTX,
  );
}

async function main() {
  /* ── A. 登录态缓存：12 个首屏接口只 1 次 JOIN ───────────────────────── */
  {
    invalidateSettings(); clearSessionCache(); clearEnergyDebtCache();
    __resetMigrationsForTest();
    const { env, calls } = makeEnv();
    const req = harness(env);
    for (const p of [...PATHS, ...PATHS]) await req(p);   // 模拟两轮切页 = 12 请求

    const joins = calls.filter((q) => /FROM sessions s JOIN users u/.test(q)).length;
    const debtorQ = calls.filter((q) => /^SELECT DISTINCT user_id FROM nodeloc_energy_orders/.test(q)).length;
    const freshKey = calls.filter((q) => /^SELECT value FROM settings WHERE key = \?$/.test(q)).length;
    const pointIn = calls.filter((q) => /^SELECT key, value FROM settings WHERE key IN/.test(q)).length;
    check(joins === 1, `12 个带 Cookie 接口只 1 次 sessions JOIN（实测 ${joins}）`);
    check(debtorQ === 1, `欠能量闸门全站集合只查 1 次（实测 ${debtorQ}）`);
    check(freshKey === 0, `迁移 marker 不再 fresh 直查（实测 ${freshKey}）`);
    check(pointIn === 0, `积分规则不再单独 SELECT ... IN（实测 ${pointIn}）`);
    check(calls.length <= 5, `12 请求总 D1 调用 ≤5 次（实测 ${calls.length}）`);
    check(calls.filter((q) => /ON CONFLICT\(key\) DO NOTHING/i.test(q)).length === 0,
      '配额空投 marker 命中后稳态零额外 D1（readSetting 走同一份 settingsCache）');
    check(calls.filter((q) => /^CREATE INDEX IF NOT EXISTS idx_oauth_/.test(q)).length === 0,
      'Z.134 补索引 marker 命中后稳态零额外 DDL（与配额空投同一份 settingsCache）');

    /* 反向对照：每请求清掉会话缓存，立刻回到 6 次 JOIN */
    calls.length = 0;
    for (const p of PATHS) { clearSessionCache(); await req(p); }
    const legacyJoins = calls.filter((q) => /FROM sessions s JOIN users u/.test(q)).length;
    check(legacyJoins === PATHS.length,
      `反向对照：禁用会话缓存后 ${PATHS.length} 请求回到 ${legacyJoins} 次 JOIN`);
  }

  /* ── B. 配置类 helper 缓存命中 0 次 D1 ─────────────────────────────── */
  {
    invalidateSettings();
    const { env, calls, settings } = makeEnv();
    await allSettings(env);                 // 预热：1 次全表
    calls.length = 0;
    const rules = await pointRules(env);
    const nl = await nodelocEnabled(env);
    const gh = await githubEnabled(env);
    await pickSettings(env, ['announcement', 'domain_cost']);
    check(calls.length === 0, `积分规则 + 两个 OAuth 布尔 + 批量读取，缓存命中 0 次 D1（实测 ${calls.length}）`);
    check(rules.domainCost === 60 && rules.shortCost === 300 && rules.shortLen === 3,
      'pointRules 改走 pickSettings 后取值完全不变');
    check(nl === false && gh === false, '默认开关关闭时布尔为 false');

    /* 反向对照：开关齐备时布尔仍为 true，不是靠恒 false 省查询 */
    settings.set('nodeloc_enabled', '1');
    settings.set('nodeloc_client_id', 'cid');
    settings.set('nodeloc_client_secret', 'sec');
    settings.set('github_enabled', '1');
    settings.set('github_client_id', 'gid');
    settings.set('github_client_secret', 'gsec');
    invalidateSettings();
    check((await nodelocEnabled(env)) === true && (await githubEnabled(env)) === true,
      'OAuth 凭据齐备时公开布尔仍正确为 true（不是靠恒 false 省查询）');
    const nodelocSrc = read('src/lib/nodeloc.ts');
    const githubSrc = read('src/lib/github.ts');
    check(/readSettingFresh/.test(nodelocSrc) && /readSettingFresh/.test(githubSrc),
      '真正的 OAuth 流程仍走 readSettingFresh，改密钥即时生效');
  }

  /* ── C. energy.ts ensureTable：第二次 0 条 DDL ─────────────────────── */
  {
    invalidateSettings(); clearEnergyDebtCache();
    const { env: e, calls: c, settings: s } = makeEnv();
    s.delete('nodeloc_energy_schema_v2');       // 模拟老库首次升级
    const app = new Hono();
    app.use('*', async (ctx, next) => { ctx.set('user', { id: 7, role: 'user' }); await next(); });
    app.route('/api/energy', energyRoutes);
    const hit = () => app.request('/api/energy/debt', {}, e);
    await hit();
    const ddl1 = c.filter((q) => /^(CREATE|ALTER|PRAGMA) /.test(q)).length;
    c.length = 0;
    await hit();
    const ddl2 = c.filter((q) => /^(CREATE|ALTER|PRAGMA) /.test(q)).length;
    check(ddl1 >= 4, `首次升级确实跑了建表兜底（${ddl1} 条 DDL，反向对照用）`);
    check(ddl2 === 0, `同一 isolate 第二次 /debt 零 DDL（实测 ${ddl2}）`);
    /* Z.76：marker 升到 v3（新增 NL 钱包两张表） */
    check(s.get('nodeloc_energy_schema_v3') === '1', 'schema marker 已写入 settings，跨 isolate 共享');
  }

  /* ── D. 迁移 marker 冷启动：1 次全表，零 PRAGMA ─────────────────────── */
  {
    invalidateSettings(); __resetMigrationsForTest();
    const { env, calls } = makeEnv();
    await ensureMigrations(env);
    check(calls.length === 1 && /^SELECT key, value FROM settings$/.test(calls[0]),
      `新 isolate 冷启动只读 1 次全表（实测 ${calls.length}：${calls[0] || ''}）`);
    check(!calls.some((q) => /^PRAGMA|^ALTER|^UPDATE subdomains SET root_domain/.test(q)),
      'marker 命中时不跑补列 / 全表回填');
  }

  /* ── E. 静态防回流 ─────────────────────────────────────────────────── */
  {
    const idx = read('src/index.ts');
    const boot = read('src/middleware/bootstrap.ts');
    const auth = read('src/middleware/auth.ts');
    const authRoute = read('src/routes/auth.ts');
    const points = read('src/routes/points.ts');
    const whois = read('src/routes/whois.ts');
    const mig = read('src/lib/runtimeMigrations.ts');
    const energyLib = read('src/lib/energyDebt.ts');
    const energyRoute = read('src/routes/energy.ts');
    const appAuth = read('src/routes/appAuth.ts');
    const ui = read('src/app/lib/runtime.ts');

    check(/clearSessionCache\(\)/.test(idx) && /clearSessionCache\(\)/.test(boot),
      '写操作与 ?_= 强制刷新都会清登录态缓存');
    check(/SESSION_CACHE_TTL/.test(auth) && /new WeakMap<object, Map<string, SessionHit>>/.test(auth),
      '会话缓存按 D1 binding 隔离，5 分钟上限');
    /* 紧急省流：15s → 5min。写操作 clearSessionCache / 登出 / ?_= 强刷仍即时失效 */
    check(SESSION_CACHE_TTL === 300_000, '会话缓存 TTL 5 分钟，封禁/改角色跨 isolate 最多滞后 5 分钟');
    check(/u\.raw \|\| await c\.env\.DB\.prepare/.test(authRoute),
      '/api/auth/me 复用 loadUser 的整行，不再单独 SELECT * FROM users');
    check(/pickSettings/.test(points) && !/SELECT key, value FROM settings WHERE key IN/.test(points),
      'pointRules 收敛到统一配置层');
    check(/readSetting\(env, 'whois_holder'\)/.test(whois)
      && !/SELECT value FROM settings WHERE key = 'whois_holder'/.test(whois),
      'WHOIS 持有人模式不再每次直查 settings');
    /* 注释里会保留 readSettingFresh 作为历史复盘字样，断言只看真实调用 */
    check(!/readSettingFresh\(env/.test(mig)
      && /import \{ readSetting, invalidateSettings \}/.test(mig)
      && /readSetting\(env, MARKER_KEY\)/.test(mig),
      '迁移 marker 与配置共用 settingsCache 那一次全表读取');
    check(/loadDebtorSet/.test(energyLib) && /SELECT DISTINCT user_id FROM nodeloc_energy_orders/.test(energyLib),
      '欠能量闸门改用全站集合缓存，非欠款用户零 per-user 查询');
    check(/ENERGY_SCHEMA_MARKER/.test(energyRoute) && /new WeakSet/.test(energyRoute)
      && /energyTableReady\.has/.test(energyRoute),
      '能量订单建表有 WeakSet + settings marker 双重守卫');
    check(/new WeakSet/.test(appAuth), 'App 授权码建表同样加守卫');
    check(/NO_DEBT_COOKIE/.test(ui) && !/mountEnergyDebtGate\(true\)/.test(ui)
      && /setNoDebtCookie/.test(energyRoute),
      'Z.115 5 分钟凭证与服务端硬闸门不变；403 不再动态重挂后期遮挡层');
    check(!/SELECT DISTINCT user_id FROM nodeloc_energy_orders/.test(read('src/middleware/energyDebt.ts')),
      '闸门本身不重复查集合，统一走 energyDebt.ts 的快路径');
  }

  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`D1 读取第三轮回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}

main().catch((e) => { console.error('回归异常:', e); process.exit(1); });
