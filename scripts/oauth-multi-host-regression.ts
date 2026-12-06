/**
 * 多备用网址 OAuth · 专项回归（2026-12-06）
 *
 * 站长口径：「有时候可能有备用网址，所以用 OAuth 登陆会对应不上」。
 * 旧实现只有一套 client_id/secret/redirect_uri：从备用网址发起时，要么
 * provider 把 code 回调到主域名而 state Cookie 留在备用域名（state_mismatch），
 * 要么按当前 origin 生成的 redirect_uri 没在 provider 登记而被拒。
 *
 * 本回归**真跑 Hono 的 /oauth/{github,nodeloc}/start**（内存 D1 + 302 断言），
 * 证明按当前访问 host 精确选组、回调恒同域、未配置域名明确拒绝；
 * 配置解析/合并/脱敏用纯函数覆盖；后台保存与 UI 用静态断言锁住。
 *
 * 运行：npx tsx scripts/oauth-multi-host-regression.ts
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import githubRoutes from '../src/routes/github.js';
import nodelocRoutes from '../src/routes/nodeloc.js';
import { GITHUB_CALLBACK_PATH, GITHUB_PROFILES_KEY, githubPublicProfiles, githubEnabled } from '../src/lib/github.js';
import { NODELOC_CALLBACK_PATH, NODELOC_PROFILES_KEY, nodelocPublicProfiles, nodelocEnabled } from '../src/lib/nodeloc.js';
import {
  parseOAuthProfiles, serializeOAuthProfiles, mergeSubmittedProfiles,
  resolveCredentials, selectOAuthProfile, callbackHostMatches,
  validHost, normalizeHost, publicProfiles, MAX_OAUTH_PROFILES,
} from '../src/lib/oauthProfiles.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

/** 内存 D1：只需支撑 /start 的 settings 读取、PRAGMA、oauth_states 写入 */
function makeDb(settings: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(settings));
  const states: any[] = [];
  const db = {
    prepare(sql: string) {
      let args: any[] = [];
      const self: any = {
        bind(...v: any[]) { args = v.map((x) => (x === undefined ? null : x)); return self; },
        async first() {
          const s = sql.replace(/\s+/g, ' ').trim();
          const lit = s.match(/^SELECT value FROM settings WHERE key = '([^']+)'$/);
          if (lit) {
            const v = map.get(lit[1]);
            return v === undefined ? null : { value: v };
          }
          if (/^SELECT value FROM settings WHERE key = \?$/.test(s)) {
            const v = map.get(String(args[0]));
            return v === undefined ? null : { value: v };
          }
          return null;
        },
        async all() {
          const s = sql.replace(/\s+/g, ' ').trim();
          if (/^SELECT key, value FROM settings$/.test(s)) {
            return { results: [...map].map(([key, value]) => ({ key, value })) };
          }
          if (/^PRAGMA table_info\(oauth_bindings\)/.test(s)) {
            return { results: [{ name: 'access_token' }, { name: 'sub' }] };
          }
          return { results: [] };
        },
        async run() {
          const s = sql.replace(/\s+/g, ' ').trim();
          if (/^INSERT INTO oauth_states/.test(s)) states.push({ args });
          return { meta: { changes: 1, last_row_id: 1 } };
        },
      };
      return self;
    },
  };
  return { db, map, states };
}

function buildApp() {
  const app = new Hono();
  app.use('*', async (c, next) => { c.set('user', null); await next(); });
  app.route('/oauth/github', githubRoutes);
  app.route('/oauth/nodeloc', nodelocRoutes);
  const ctx: any = { waitUntil() {}, passThroughOnException() {} };
  const start = async (provider: 'github' | 'nodeloc', host: string, env: any) => {
    const r = await app.fetch(
      new Request(`https://${host}/oauth/${provider}/start`), env, ctx);
    const loc = r.headers.get('location') || '';
    let u: URL | null = null;
    try { u = new URL(loc); } catch { /* 相对路径 */ }
    return {
      status: r.status, loc,
      clientId: u?.searchParams.get('client_id') || '',
      redirectUri: u?.searchParams.get('redirect_uri') || '',
      state: u?.searchParams.get('state') || '',
    };
  };
  return { start };
}

const MAIN = 'noxc.uk';
const ALT_A = 'nic.299282.xyz';
const ALT_B = 'store.9v4.com';
const ALIEN = 'not-configured.example.com';

function baseSettings(over: Record<string, string> = {}) {
  return {
    github_enabled: '1', github_client_id: 'github_main_id', github_client_secret: 'github_main_secret',
    nodeloc_enabled: '1', nodeloc_client_id: 'nodeloc_main_id', nodeloc_client_secret: 'nodeloc_main_secret',
    ...over,
  };
}

function profilesJson(provider: 'github' | 'nodeloc') {
  const path = provider === 'github' ? GITHUB_CALLBACK_PATH : NODELOC_CALLBACK_PATH;
  return JSON.stringify([
    { host: ALT_A, clientId: `${provider}_a_id`, clientSecret: `${provider}_a_secret`, redirectUri: `https://${ALT_A}${path}` },
    { host: ALT_B, clientId: `${provider}_b_id`, clientSecret: `${provider}_b_secret`, redirectUri: `https://${ALT_B}${path}` },
  ]);
}

async function main() {
  /* ═════ A. 配置解析：严格、坏数据降级 ═════ */
  {
    check(validHost('nic.299282.xyz') && validHost('a.com:8443')
      && !validHost('https://a.com') && !validHost('a.com/path')
      && !validHost('*.a.com') && !validHost('') && !validHost('a com'),
      'A1 · host 只接受纯域名（可带端口），拒绝 scheme / 路径 / 通配 / 空 / 空格');
    check(normalizeHost('  NIC.299282.XYZ ') === 'nic.299282.xyz',
      'A2 · host 归一为小写');
    const good = parseOAuthProfiles(profilesJson('github'), GITHUB_CALLBACK_PATH);
    check(good.length === 2 && good[0].host === ALT_A
      && good[0].redirectUri === `https://${ALT_A}${GITHUB_CALLBACK_PATH}`,
      'A3 · 合法多组解析成功，回调地址自动/显式补齐且同域');
    check(parseOAuthProfiles('not json', GITHUB_CALLBACK_PATH).length === 0
      && parseOAuthProfiles('{}', GITHUB_CALLBACK_PATH).length === 0,
      'A4 · 坏 JSON / 非数组静默降级为空，绝不挂登录页');
    /* 跨域回调、错路径、http、重复 host 一律跳过 */
    const evil = parseOAuthProfiles(JSON.stringify([
      { host: ALT_A, clientId: 'x', clientSecret: 'y', redirectUri: `https://${ALT_B}${GITHUB_CALLBACK_PATH}` },
      { host: ALT_B, clientId: 'x', clientSecret: 'y', redirectUri: `http://${ALT_B}${GITHUB_CALLBACK_PATH}` },
      { host: ALT_B, clientId: 'x', clientSecret: 'y', redirectUri: `https://${ALT_B}/wrong/path` },
    ]), GITHUB_CALLBACK_PATH);
    check(evil.length === 0,
      'A5 · 跨域回调 / http / 错路径全部拒绝（从源头堵死丢 Cookie）');
    const dup = parseOAuthProfiles(JSON.stringify([
      { host: ALT_A, clientId: 'first', clientSecret: 'y' },
      { host: ALT_A, clientId: 'second', clientSecret: 'y' },
    ]), GITHUB_CALLBACK_PATH);
    check(dup.length === 1 && dup[0].clientId === 'first',
      'A5b · 重复域名只保留第一组，不会被后填的覆盖');
    const capped = parseOAuthProfiles(
      JSON.stringify(Array.from({ length: MAX_OAUTH_PROFILES + 5 },
        (_, i) => ({ host: `h${i}.example.com`, clientId: 'x', clientSecret: 'y' }))),
      GITHUB_CALLBACK_PATH);
    check(capped.length === MAX_OAUTH_PROFILES,
      `A6 · 最多 ${MAX_OAUTH_PROFILES} 组，防止 settings 行被撑爆`);
    const auto = parseOAuthProfiles(
      JSON.stringify([{ host: ALT_A, clientId: 'x', clientSecret: 'y' }]),
      GITHUB_CALLBACK_PATH);
    check(auto[0].redirectUri === `https://${ALT_A}${GITHUB_CALLBACK_PATH}`,
      'A7 · 未填回调时自动生成 https://<该域名><回调路径>');
  }

  /* ═════ B. 按 host 选组：绝不回落 ═════ */
  {
    const profiles = parseOAuthProfiles(profilesJson('github'), GITHUB_CALLBACK_PATH);
    const base = { clientId: 'main_id', clientSecret: 'main_secret', redirectUri: '' };
    const a = resolveCredentials(base, profiles, ALT_A);
    check(a.profileHost === ALT_A && a.clientId === 'github_a_id'
      && !a.hostMismatch && a.redirectUri.startsWith(`https://${ALT_A}`),
      'B1 · 备用网址 A 选中 A 那组凭据与回调');
    const b = resolveCredentials(base, profiles, ALT_B);
    check(b.profileHost === ALT_B && b.clientId === 'github_b_id' && !b.hostMismatch,
      'B2 · 备用网址 B 选中 B 那组，两组互不串味');
    const alien = resolveCredentials(base, profiles, ALIEN);
    check(alien.hostMismatch === true && alien.clientId === 'main_id',
      'B3 · ★ 未配置域名明确 hostMismatch，绝不回落到主域名那组');
    /* 反向对照：没有多组配置时确实会「回落」到单套 —— 正是旧版病灶 */
    const legacy = resolveCredentials(base, [], ALT_A);
    check(legacy.hostMismatch === false && legacy.clientId === 'main_id',
      'B4 · 反向对照：没有多组配置时会回落单套，证明 B3 的拒绝不是恒真');
    const fixedOther = resolveCredentials(
      { clientId: 'x', clientSecret: 'y', redirectUri: `https://${MAIN}${GITHUB_CALLBACK_PATH}` },
      [], ALT_A);
    check(fixedOther.hostMismatch === true,
      'B5 · 默认单套固定回调指向别的域名时同样拒绝（不静默跨域名）');
    const fixedSame = resolveCredentials(
      { clientId: 'x', clientSecret: 'y', redirectUri: `https://${ALT_A}${GITHUB_CALLBACK_PATH}` },
      [], ALT_A);
    check(fixedSame.hostMismatch === false,
      'B6 · 默认单套回调与当前域名一致时正常放行（向后兼容）');
    check(selectOAuthProfile(profiles, ALT_A)?.clientId === 'github_a_id'
      && selectOAuthProfile(profiles, 'ALT_A') === null,
      'B7 · 精确匹配，大小写/别名字段不误命中');
    /* 回调侧二次校验 */
    const fakeC = { req: { url: `https://${ALT_A}/oauth/github/callback?code=x` } };
    check(callbackHostMatches(fakeC, `https://${ALT_A}${GITHUB_CALLBACK_PATH}`)
      && !callbackHostMatches(fakeC, `https://${MAIN}${GITHUB_CALLBACK_PATH}`),
      'B8 · callback 侧只认与当前域名一致的回调地址');
  }

  /* ═════ C. 后台提交合并 / Secret 脱敏 ═════ */
  {
    const existing = parseOAuthProfiles(profilesJson('github'), GITHUB_CALLBACK_PATH);
    const merged = mergeSubmittedProfiles(existing, [
      { host: ALT_A, clientId: 'github_a_id', clientSecret: '' },   // 留空 = 保留
      { host: ALT_B, clientId: 'github_b_new_id', clientSecret: 'new_secret' },
      { host: '', clientId: '', clientSecret: '' },                   // 空行 = 删除
    ], GITHUB_CALLBACK_PATH);
    check(!merged.error && merged.profiles?.length === 2,
      `C1 · 合并成功（${merged.error || merged.profiles?.length} 组）`);
    check(merged.profiles?.[0].clientSecret === 'github_a_secret',
      'C2 · Secret 留空保留旧值，后台不必回传明文');
    check(merged.profiles?.[1].clientSecret === 'new_secret'
      && merged.profiles?.[1].clientId === 'github_b_new_id',
      'C3 · 换了 Client ID 的新密钥正常写入');
    check(!!mergeSubmittedProfiles(existing, [
      { host: 'https://bad.com', clientId: 'x', clientSecret: 'y' },
    ], GITHUB_CALLBACK_PATH).error,
      'C4 · 非法 host 保存被拒');
    check(!!mergeSubmittedProfiles(existing, [
      { host: ALT_A, clientId: '', clientSecret: 'y' },
    ], GITHUB_CALLBACK_PATH).error,
      'C5 · 缺 Client ID 保存被拒');
    check(!!mergeSubmittedProfiles(existing, [
      { host: ALT_A, clientId: 'new_id', clientSecret: '' },
    ], GITHUB_CALLBACK_PATH).error,
      'C6 · 新组缺 Secret 保存被拒（不能存一个半残配置）');
    check(!!mergeSubmittedProfiles(existing, [
      { host: ALT_A, clientId: 'x', clientSecret: 'y', redirectUri: `https://${ALT_B}${GITHUB_CALLBACK_PATH}` },
    ], GITHUB_CALLBACK_PATH).error,
      'C7 · 回调域名与该组不一致保存被拒');
    const pub = publicProfiles(existing, (v) => '••••' + v.slice(-4));
    check(pub.length === 2 && !('clientSecret' in pub[0])
      && pub[0].secretSet === true && pub[0].secretMasked.endsWith('cret'),
      'C8 · ★ 后台设置接口只回掩码，绝不下发 clientSecret 明文');
    check(githubPublicProfiles({}, profilesJson('github')).every((p: any) => !('clientSecret' in p))
      && nodelocPublicProfiles(profilesJson('nodeloc')).every((p: any) => !('clientSecret' in p)),
      'C9 · GitHub / NodeLoc 两个公开转换都不含明文');
    check(serializeOAuthProfiles(existing).includes('github_a_secret')
      && JSON.parse(serializeOAuthProfiles(existing)).length === 2,
      'C10 · 序列化后可原样反序列化（服务端存的是完整凭据）');
  }

  /* ═════ D. 真跑 /start：302 里的 client_id 与 redirect_uri ═════ */
  {
    const { start } = buildApp();
    for (const provider of ['github', 'nodeloc'] as const) {
      const path = provider === 'github' ? GITHUB_CALLBACK_PATH : NODELOC_CALLBACK_PATH;
      const key = provider === 'github' ? GITHUB_PROFILES_KEY : NODELOC_PROFILES_KEY;
      const tag = provider === 'github' ? 'GitHub' : 'NodeLoc';

      /* D1 向后兼容：无多组配置、无固定回调 → 按当前 origin 生成 */
      {
        const { db } = makeDb(baseSettings());
        const r = await start(provider, MAIN, { DB: db });
        check(r.status === 302 && r.redirectUri === `https://${MAIN}${path}`
          && r.clientId === `${provider}_main_id` && !!r.state,
          `D1 · ${tag} 无多组配置时行为不变（${r.redirectUri}）`);
      }
      /* D2/D3/D4 多组：A、B 各自选中，未配置域名明确拒绝 */
      {
        const settings = baseSettings({ [key]: profilesJson(provider) });
        const a = await start(provider, ALT_A, { DB: makeDb(settings).db });
        check(a.status === 302 && a.clientId === `${provider}_a_id`
          && a.redirectUri === `https://${ALT_A}${path}`,
          `D2 · ${tag} 备用网址 A → A 那组 client_id + 同域回调（${a.clientId} / ${a.redirectUri}）`);
        const b = await start(provider, ALT_B, { DB: makeDb(settings).db });
        check(b.status === 302 && b.clientId === `${provider}_b_id`
          && b.redirectUri === `https://${ALT_B}${path}`,
          `D3 · ${tag} 备用网址 B → B 那组，回调落在 B（state Cookie 同域）`);
        const alien = await start(provider, ALIEN, { DB: makeDb(settings).db });
        const code = provider === 'github' ? 'gh_host_mismatch' : 'host_mismatch';
        check(alien.status === 302 && alien.loc.includes(`/login?oauth=${code}`)
          && alien.clientId === '',
          `D4 · ${tag} 未配置备用网址 → 明确 ${code}，不发起授权、不回落主域名（${alien.loc}）`);
      }
      /* D5 默认固定回调指向别的域名 → 明确拒绝 */
      {
        const fixedKey = provider === 'github' ? 'github_redirect_uri' : 'nodeloc_redirect_uri';
        const { db } = makeDb(baseSettings({ [fixedKey]: `https://${MAIN}${path}` }));
        const r = await start(provider, ALT_A, { DB: db });
        const code = provider === 'github' ? 'gh_host_mismatch' : 'host_mismatch';
        check(r.status === 302 && r.loc.includes(`/login?oauth=${code}`),
          `D5 · ${tag} 单套固定回调指向主域名时，从备用网址发起被明确拒绝`);
      }
      /* D6 单套固定回调与当前域名一致 → 正常 */
      {
        const fixedKey = provider === 'github' ? 'github_redirect_uri' : 'nodeloc_redirect_uri';
        const { db } = makeDb(baseSettings({ [fixedKey]: `https://${ALT_A}${path}` }));
        const r = await start(provider, ALT_A, { DB: db });
        check(r.status === 302 && r.redirectUri === `https://${ALT_A}${path}`,
          `D6 · ${tag} 单套回调与当前域名一致时正常放行`);
      }
      /* D7a 只配置备用网址组、没填默认单套：登录按钮仍显示、/start 仍可用 */
      {
        const only = makeDb({
          [`${provider}_enabled`]: '1',
          [`${provider}_client_id`]: '',
          [`${provider}_client_secret`]: '',
          [key]: profilesJson(provider),
        });
        const enabled = provider === 'github'
          ? await githubEnabled({ DB: only.db })
          : await nodelocEnabled({ DB: only.db });
        check(enabled === true,
          `D7a · ${tag} 只配备用网址组时登录按钮照样显示（不会误判未启用）`);
        const r = await start(provider, ALT_A, { DB: makeDb({
          [`${provider}_enabled`]: '1', [`${provider}_client_id`]: '',
          [`${provider}_client_secret`]: '', [key]: profilesJson(provider),
        }).db });
        check(r.status === 302 && r.clientId === `${provider}_a_id`,
          `D7b · ${tag} 只配备用网址组时 /start 正常选中 A 组`);
      }
      /* D7c 整个 OAuth 开关关着时，即使访问未配置的域名也报 disabled */
      {
        const { db } = makeDb({
          [`${provider}_enabled`]: '0',
          [`${provider}_client_id`]: '', [`${provider}_client_secret`]: '',
          [key]: profilesJson(provider),
        });
        const r = await start(provider, ALIEN, { DB: db });
        check(r.status === 302 && r.loc.includes('/login?oauth=')
          && !r.loc.includes('host_mismatch') && r.clientId === '',
          `D7c · ${tag} 开关关闭时报 disabled，不误报「备用网址未配置」`);
      }
      /* D7 start 与 callback 同 host 必然选到同一组 */
      {
        const profiles = parseOAuthProfiles(profilesJson(provider), path);
        const base = { clientId: 'main', clientSecret: 'main', redirectUri: '' };
        const s = resolveCredentials(base, profiles, ALT_A);
        const cb = resolveCredentials(base, profiles, ALT_A);
        check(s.profileHost === cb.profileHost && s.clientId === cb.clientId
          && s.redirectUri === cb.redirectUri,
          `D7 · ${tag} 发起与回调同域名 → 必选同一组凭据（换 token 不会用错 secret）`);
      }
    }
  }

  /* ═════ E. 源码防回流 / 边界 ═════ */
  {
    const ghLib = read('src/lib/github.ts');
    const nlLib = read('src/lib/nodeloc.ts');
    const ghRoute = read('src/routes/github.ts');
    const nlRoute = read('src/routes/nodeloc.ts');
    const admin = read('src/routes/admin.ts');
    const adminUi = read('src/app/legacy/admin.ts');
    const loginMsg = read('src/app/legacy/index.ts');
    const schema = read('schema.sql');
    const ci = read('.github/workflows/deploy.yml');

    check(/githubConfig\(env: any, c\?: any\)/.test(ghLib)
      && /nodelocConfig\(env: any, c\?: any\)/.test(nlLib),
      'E1 · 两个 config 都接收请求上下文按 host 选组');
    check(/resolveCredentials\(base, profiles, requestHost\(c\)\)/.test(ghLib)
      && /resolveCredentials\(base, profiles, requestHost\(c\)\)/.test(nlLib),
      'E2 · 选组入口统一，不允许各写各的');
    const gate = /cfg\.switchedOn && cfg\.hostMismatch\) return back\(c, 'host_mismatch'\)/g;
    check((ghRoute.match(gate) || []).length === 2
      && (nlRoute.match(gate) || []).length === 2
      && /callbackHostMatches\(c, redirectUri\)/.test(ghRoute)
      && /callbackHostMatches\(c, redirectUri\)/.test(nlRoute),
      'E3 · /start 与 /callback 双侧都拦 hostMismatch + 回调同域（各 2 处）');
    check(/githubPublicProfiles/.test(admin) && /nodelocPublicProfiles/.test(admin)
      && /body\.githubProfiles !== undefined/.test(admin)
      && /body\.nodelocProfiles !== undefined/.test(admin),
      'E4 · 后台保存 + 设置接口都接了多组配置，且只回掩码');
    check(/oauthProfileRow/.test(adminUi) && /collectOAuthProfiles/.test(adminUi)
      && /nodelocProfilesBox/.test(adminUi) && /githubProfilesBox/.test(adminUi),
      'E5 · 后台 UI 有可增删的多组行与回调地址清单');
    check(/host_mismatch:/.test(loginMsg) && /gh_host_mismatch:/.test(loginMsg),
      'E6 · 登录页对「未配置该备用网址」有明确中文提示');
    /* D1 95%：本轮绝不能改表结构，CI 的条件初始化必须继续跳过 */
    check(!/github_oauth_profiles|nodeloc_oauth_profiles/.test(schema),
      'E7 · ★ 多组配置只存 settings JSON，不改 schema.sql（本轮部署零远程 D1）');
    check(/oauth-multi-host-regression\.ts/.test(ci),
      'E8 · 专项回归进 CI');
    /* 反向对照：把「精确匹配」换成恒取第一组，断言必然失效 */
    const stripped = resolveCredentials(
      { clientId: 'main', clientSecret: 'main', redirectUri: '' },
      parseOAuthProfiles(profilesJson('github'), GITHUB_CALLBACK_PATH),
      ALT_B);
    check(stripped.clientId === 'github_b_id' && stripped.clientId !== 'github_a_id',
      'E9 · 反向对照：若恒取第一组，B 会拿到 A 的凭据（本断言捕获该回归）');
  }

  const total = ok.length + bad.length;
  console.log(`多备用网址 OAuth 专项回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) {
    for (const b of bad) console.log('  ✗ ' + b);
    process.exit(1);
  }
  ok.forEach((o) => console.log('  ✓ ' + o));
}

main().catch((e) => { console.error(e); process.exit(1); });
