/**
 * Z.137 · 「创建不了订单也不能支付」根因与修复回归
 *
 * 根因：Checkout.tsx 调 POST /api/check，但服务端从未挂载该路径，
 * 落到 app.all('/api/*') 兜底回 404「接口不存在」→ 报价为空、按钮灰。
 *
 * 覆盖：
 *   A. 反向对照：只有兜底时确实是「接口不存在」（证明根因不是猜的）
 *   B. 真跑主 app：POST /api/check 与 GET /api/subdomains/check 同源、
 *      未登录 401、未知 /api 仍 404、报价字段与 nlOfferOf 一致
 *   C. 免费窗口内 / 已过期两态：查名与下单口径一致
 *   D. 前端契约：真实查名接口、免费分支、支付分支、失败可重试
 *   E. CI / README 挂载
 */
import fs from 'node:fs';
import app from '../src/index.js';
import { Hono } from 'hono';
import { fail } from '../src/lib/util.js';
import { checkLabelFor } from '../src/routes/subdomains.js';
import { nlOfferOf } from '../src/lib/reservedNl.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { clearSessionCache } from '../src/middleware/auth.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

const USER = { id: 7, email: 'u@x.com', role: 'user', status: 'active', quota: 55 };
const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();
let freeEnd = FUTURE;

/* 内存 D1：settings 全表读返回可控配置；sessions JOIN users 返回登录态 */
function makeEnv() {
  const settings: Record<string, string> = {
    partner_api_config: JSON.stringify({
      roots: ['fj.kg', 'awa.bz'], enabled: true, displayRoots: true,
      lastTestOk: true, baseUrl: 'https://nic.fj.kg', token: 'tok',
      nameservers: ['a.ns.test', 'b.ns.test'],
    }),
    nl_partner_nl_enabled: '1',
    free_register_enabled: '1',
    nl_partner_free_end: freeEnd,
  };
  const exec = (sql: string, args: any[] = []): any[] => {
    const s = sql.replace(/\s+/g, ' ').trim().toUpperCase();
    if (s.startsWith('SELECT KEY, VALUE FROM SETTINGS'))
      return Object.entries(settings).map(([key, value]) => ({ key, value }));
    if (s.includes('FROM SESSIONS S JOIN USERS U'))
      return [{ user_id: USER.id, expires_at: Date.now() + 3_600_000,
        id: USER.id, email: USER.email, role: USER.role, status: USER.status,
        quota: USER.quota, ban_reason: '', created_at: 1700000000000 }];
    if (s.startsWith('SELECT VALUE FROM SETTINGS')) {
      const v = settings[String(args[0])];
      return v === undefined ? [] : [{ value: v }];
    }
    return [];
  };
  const wrap = (sql: string, args: any[]) => ({
    first: async () => exec(sql, args)[0] ?? null,
    all: async () => ({ results: exec(sql, args) }),
    run: async () => ({ success: true, meta: { changes: 0, last_row_id: 0 } }),
  });
  return {
    DB: { prepare(sql: string) { const w = wrap(sql, []); return { ...w, bind(...a: any[]) { return wrap(sql, a); } }; } },
    ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk,meoy.top',
    ALLOW_SIGNUP: '1', CF_MOCK: '1',
    ASSETS: { async fetch() { return new Response('', { status: 404 }); } },
  } as any;
}
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const COOKIE = 'sh_session=regression-token';

async function hit(method: string, path: string, body?: any, withCookie = true) {
  invalidateSettings(); clearSessionCache();
  const res = await app.fetch(new Request('https://noxc.local' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(withCookie ? { Cookie: COOKIE } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), makeEnv(), CTX);
  return { status: res.status, j: await res.json().catch(() => ({})) as any };
}

async function main() {
  /* ── A. 反向对照：只有兜底时确实是「接口不存在」 ── */
  {
    const stub = new Hono();
    stub.all('/api/*', (c) => fail(c, '接口不存在', 404));
    const r = await stub.request('https://x/api/check', { method: 'POST' });
    check(r.status === 404 && (await r.json() as any).message === '接口不存在',
      'A1 反向对照：没挂 /api/check 时正是截图里的「接口不存在」');
    const src = read('src/app/pages/Checkout.tsx');
    check(!src.includes("api.post('/api/check'"), 'A2 新版前端不再调不存在的 POST /api/check');
  }

  /* ── B. 真跑主 app ── */
  {
    const post = await hit('POST', '/api/check', { label: 'ifjf', root: 'fj.kg' });
    check(post.status === 200 && post.j.success === true, 'B1 POST /api/check 真跑 200（不再是 404）');
    check(post.j.fqdn === 'ifjf.fj.kg' && post.j.root === 'fj.kg', 'B2 别名返回真实 fqdn / root');
    check(typeof post.j.freeMode === 'boolean' && post.j.nlReserve, 'B3 与 checkLabelFor 同形状（freeMode / nlReserve）');
    const get = await hit('GET', '/api/subdomains/check?label=ifjf&root=fj.kg');
    check(get.status === 200 && get.j.fqdn === post.j.fqdn
      && JSON.stringify(get.j.nlReserve) === JSON.stringify(post.j.nlReserve),
      'B4 POST 别名与 GET 真实查名接口同源同价');
    const anon = await hit('POST', '/api/check', { label: 'ifjf', root: 'fj.kg' }, false);
    check(anon.status === 401, 'B5 未登录仍要求登录（没把鉴权放宽）');
    const unknown = await hit('GET', '/api/definitely-not-a-route');
    check(unknown.status === 404 && unknown.j.message === '接口不存在', 'B6 未知 /api 仍 404（兜底没被改成通配）');
    const realFetch = globalThis.fetch;
    (globalThis as any).fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    try {
      const offer = await nlOfferOf(makeEnv(), 'ifjf', false, true, 'fj.kg');
      check(offer.freeMode === !!post.j.nlReserve?.freeMode && offer.price === (post.j.nlReserve?.price ?? 0),
        'B7 查名报价与下单 nlOfferOf 逐字一致');
    } finally { (globalThis as any).fetch = realFetch; }
  }

  /* ── C. 免费窗口内 / 已过期两态 ── */
  {
    freeEnd = FUTURE;
    const inWin = await hit('POST', '/api/check', { label: 'ifjf', root: 'fj.kg' });
    check(inWin.j.freeMode === true && inWin.j.nlReserve?.partnerFreeMode === true
      && Number(inWin.j.nlReserve?.price) === 0,
      'C1 窗口内：fj.kg 免费，不产生 NL 报价');
    freeEnd = PAST;
    const expired = await hit('POST', '/api/check', { label: 'ifjf', root: 'fj.kg' });
    check(expired.j.freeMode === false && expired.j.nlReserve?.enabled === true
      && Number(expired.j.nlReserve?.price) > 0,
      'C2 窗口过期：自动恢复 NL 收银台报价（与截图时间一致）');
    const local = await hit('POST', '/api/check', { label: 'mine', root: 'noxc.uk' });
    check(local.j.freeMode === true, 'C3 本站自有后缀仍免费（Z.106 没被改坏）');
    freeEnd = FUTURE;
  }

  /* ── D. 前端契约 ── */
  {
    const src = read('src/app/pages/Checkout.tsx');
    check(src.includes("'/api/subdomains/check?'"), 'D1 报价改调真实 GET /api/subdomains/check');
    check(src.includes("offer?.price") && !/price\?\.price/.test(src), 'D2 价格取 nlReserve.price（与下单同源）');
    check(src.includes("freeMode") && src.includes("'/register?'"), 'D3 免费分支跳注册页提交，不创建 NL 订单');
    check(src.includes("'/api/energy/reserved/redeem'") && src.includes('paymentUrl'),
      'D4 非免费仍真调兑换单并跳收银台');
    check(!/blocked = .*!!error/.test(src), 'D5 支付失败展示错误后按钮仍可点（能重试）');
    check(/available === false|applyPaused|singleCharBlocked/.test(src), 'D6 不可注册状态按钮禁用并给原因');
    const idx = read('src/index.ts');
    check(/app\.post\('\/api\/check', requireAuth/.test(idx)
      && idx.indexOf("app.post('/api/check'") < idx.indexOf("app.all('/api/*'"),
      'D7 服务端兼容别名挂在 API 兜底之前且要登录');
    check(idx.includes('checkLabelFor'), 'D8 别名复用 checkLabelFor，不另写一套报价逻辑');
    check(read('scripts/feok-ui-regression.ts').includes("'/api/check'"),
      'D9 旧静态守门仍在（历史版式断言保留）');
  }

  /* ── E. 挂载 ── */
  {
    check(/z137-checkout-regression\.ts/.test(read('.github/workflows/deploy.yml')), 'E1 CI 挂载本回归');
    check(/z137-checkout-audit\.py/.test(read('.github/workflows/deploy.yml')), 'E1b CI 挂载浏览器真点验收');
    check(/Z\.137/.test(read('README.md')), 'E2 README 有本轮说明');
  }
}

main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.137 结算页修复回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
