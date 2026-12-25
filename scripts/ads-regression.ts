/**
 * Z.104 · 广告推广位真跑回归（纯 JS MemDB，兼容 CI 的 Node 20）
 *
 * 站长需求：每月 500 能量 / 需上传 logo 与文案 / 到期弹无法关闭的续期弹窗 /
 * 点不续期就下架。这里真跑 Hono 路由 + 内存 D1，覆盖：
 *   A 静态契约（定价、闸门接线、不可关闭弹窗口径、路由与侧栏）
 *   B 创建（素材校验、余额不足不扣钱、成功扣 500 NL、账本）
 *   C 展示位（只列有效广告、到期自动停展）
 *   D 到期决策（闸门 blocked、续期扣费恢复、不续期下架、闸门解除）
 *   E 服务端硬闸门（hasPendingRenewal 缓存与失效）
 *   F 管理端（列表 / 改价 / 开关 / 强制下架 / 删除）
 *   G 反向对照（断言不是恒真）
 *
 * 运行：npx tsx scripts/ads-regression.ts
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import { adsRoutes, adsAdminRoutes } from '../src/routes/ads.js';
import {
  AD_PRICE_NL, AD_PERIOD_MS, AD_RENEWAL_CODE, AD_LIMITS,
  parseDraft, safeLink, safeLogo, hasPendingRenewal, clearAdRenewalCache,
  setAdRenewalGate, sweepExpiredAds,
} from '../src/lib/ads.js';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const okList: string[] = [];
const badList: string[] = [];
const check = (v: any, m: string) => (v ? okList.push(m) : badList.push(m));

/* ── A. 静态契约 ── */
const lib = read('src/lib/ads.ts');
const route = read('src/routes/ads.ts');
const idx = read('src/index.ts');
const mainTs = read('src/app/main.tsx');
const runtime = read('src/app/lib/runtime.ts');
const gate = read('src/app/lib/adRenewalGate.ts');
const appTsx = read('src/app/App.tsx');
const spa = read('src/lib/spaRoutes.ts');
const nav = read('src/html/feokFrontHtml.ts');
const adminPage = read('src/app/pages/Admin.tsx');
const adminLegacy = read('src/app/legacy/admin.ts');
const promo = read('src/app/lib/adPromo.ts');
const adsCss = read('src/html/adsCss.ts');

check(/export const AD_PRICE_NL = 500/.test(lib) && AD_PRICE_NL === 500,
  'A1 定价 500 能量（NL）/ 月');
check(/AD_PERIOD_MS = 30 \* 24 \* 60 \* 60 \* 1000/.test(lib) && AD_PERIOD_MS === 30 * 86400000,
  'A2 一期 30 天');
check(/expires_at > \?/.test(route) && /sweepExpiredAds/.test(route),
  'A3 展示接口自带 expires_at > now，cron 晚跑也不漏过期广告');
check(idx.includes("app.use('/api/*', async (c, next) => {") &&
  idx.includes('checkAdGate') &&
  read('src/middleware/gates.ts').includes('AD_RENEWAL_CODE') &&
  read('src/middleware/gates.ts').includes('hasPendingRenewal'),
  'A4 服务端硬闸门挂在 /api/*，绕过前端也返回 403 ADS_RENEWAL_REQUIRED');
check(runtime.includes("data.code === 'ADS_RENEWAL_REQUIRED'") && !runtime.includes('void mountAdRenewalGate(true)'),
  'A5 · Z.115 api.req 识别闸门码但不再重挂弹窗');
check(!mainTs.includes('void mountAdRenewalGate()') && /服务端闸门/.test(runtime),
  'A6 · Z.115 主入口不再挂续期弹窗，服务端硬闸门仍在');
check(/setAttribute\('role', 'dialog'\)/.test(gate) && /aria-modal/.test(gate) && /2147483647/.test(gate) &&
  /document\.body\.style\.overflow = 'hidden'/.test(gate) && /Escape/.test(gate),
  'A7 遮罩顶层 + body 锁滚动 + 吞 Esc');
const renderBody = gate.slice(gate.indexOf('function renderOverlay'), gate.indexOf('const setMsg'));
check(!/id="[^"]*close|data-close|&times;|aria-label="关闭/.test(renderBody) && !/setTimeout/.test(gate) &&
  !/el\.remove\(\)/.test(renderBody),
  'A8 弹窗无关闭按钮 / 无 X / 无定时消失');
check(/await gatePost/.test(gate) && /renewal-gate'\)/.test(gate) &&
  /if \(r\?\.success && r\.blocked\) renderOverlay\(r\);[\s\S]*?else removeOverlay/.test(gate),
  'A9 服务端确认后才重查，全部决策完才移除遮罩（唯二出口续期 / 不续期）');
check(appTsx.includes("'/ads': AdsPage") && spa.includes("'ads',") &&
  nav.includes("['/ads', '广告推广'"),
  'A10 /ads 页面、SPA 回落清单、侧栏入口三处齐');
check(adminPage.includes('data-tab="ads"') && adminLegacy.includes("ads: ['广告'"),
  'A11 后台「广告管理」tab 与表头齐');
check(runtime.includes('mountAdPromo()') && promo.includes("'.feok-stage #siteStats'") &&
  promo.includes('/api/ads/active') && adsCss.includes('#noxc-ad-slot'),
  'A13 首页「新广告推广位」卡由追加层注入，读真实 /api/ads/active');
check(route.includes('/logo') && route.includes('magicOk') && route.includes('LOGO_KEY_RE'),
  'A12 Logo 上传走 R2 + 魔数校验，读取限定本功能 key 前缀');

/* ── 内存 D1：只解释本功能实际发出的 SQL ── */
type Ad = Record<string, any>;
const ads: Ad[] = [];
const renewals: Ad[] = [];
const wallets = new Map<number, number>();
const ledger: Ad[] = [];
const settings = new Map<string, string>();
const auditLog: Ad[] = [];
let adId = 0;
const users: any[] = [
  { id: 1, email: 'admin@example.com', role: 'admin' },
  { id: 2, email: 'buyer@example.com', role: 'user' },
  { id: 3, email: 'other@example.com', role: 'user' },
];

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toUpperCase();
class MemDB {
  prepare(sql: string) {
    const s = norm(sql);
    const h = {
      bind: (...a: any[]) => ({
        first: async () => this.exec('first', s, a),
        all: async () => ({ results: this.exec('all', s, a) }),
        run: async () => this.exec('run', s, a),
      }),
      first: async () => this.exec('first', s, []),
      all: async () => ({ results: this.exec('all', s, []) }),
      run: async () => this.exec('run', s, []),
    };
    return h;
  }
  exec(mode: string, s: string, a: any[]): any {
    const done = (n = 1, last = 0) => ({ success: true, meta: { changes: n, last_row_id: last } });
    const one = (v: any) => mode === 'first' ? (v ?? null) : (Array.isArray(v) ? v : [v]);
    const rows = (v: any[]) => mode === 'first' ? (v[0] ?? null) : v;
    if (/^CREATE (TABLE|INDEX)|^PRAGMA/.test(s)) return done(0);
    if (/^SELECT KEY, VALUE FROM SETTINGS/.test(s)) {
      return rows([...settings].map(([key, value]) => ({ key, value })));
    }
    if (/^SELECT VALUE FROM SETTINGS WHERE KEY = \?/.test(s)) return one(
      settings.has(String(a[0])) ? { value: settings.get(String(a[0])) } : null);
    if (/^INSERT INTO SETTINGS/.test(s)) {
      /* marker 那条 value 是字面量 '1'，其余是 (?, ?) */
      const v = /VALUES \(\?, \?\)/.test(s) ? String(a[1]) : '1';
      settings.set(String(a[0]), v); return done();
    }
    if (/^INSERT INTO AUDIT_LOG/.test(s)) { auditLog.push({ action: a[1], detail: a[3] }); return done(); }
    if (/^UPDATE ADS SET STATUS = 'EXPIRED'/.test(s)) {
      const at = Number(a[1]);
      let n = 0;
      for (const x of ads) if (x.status === 'active' && Number(x.expires_at) <= at) {
        x.status = 'expired'; x.decision_pending = 1; x.updated_at = at; n++;
      }
      return done(n);
    }
    if (/^SELECT \* FROM ADS WHERE USER_ID = \? AND STATUS = 'EXPIRED'/.test(s)) {
      return rows(ads.filter((x) => x.user_id === Number(a[0]) && x.status === 'expired'
        && Number(x.decision_pending) === 1).sort((x, y) => x.expires_at - y.expires_at).slice(0, 50));
    }
    if (/^SELECT \* FROM ADS WHERE STATUS = 'ACTIVE' AND EXPIRES_AT > \?/.test(s)) {
      const at = Number(a[0]);
      return rows(ads.filter((x) => x.status === 'active' && Number(x.expires_at) > at
        && Number(x.decision_pending) === 0).sort((x, y) => y.created_at - x.created_at).slice(0, 100));
    }
    if (/^SELECT \* FROM ADS WHERE ID = \? AND USER_ID = \?/.test(s))
      return one(ads.find((x) => x.id === Number(a[0]) && x.user_id === Number(a[1])));
    if (/^SELECT COUNT\(\*\) AS N FROM ADS WHERE USER_ID = \?/.test(s))
      return one({ n: ads.filter((x) => x.user_id === Number(a[0]) && ['active', 'expired'].includes(x.status)).length });
    if (/^SELECT A\.\*, U\.EMAIL AS OWNER_EMAIL FROM ADS A/.test(s))
      return rows(ads.slice().sort((x, y) => y.created_at - x.created_at).slice(0, 5000)
        .map((x) => ({ ...x, owner_email: users.find((u) => u.id === x.user_id)?.email || '' })));
    if (/^SELECT \* FROM ADS WHERE USER_ID = \? ORDER BY CREATED_AT DESC/.test(s))
      return rows(ads.filter((x) => x.user_id === Number(a[0])).sort((x, y) => y.created_at - x.created_at).slice(0, 100));
    if (/^INSERT INTO ADS \(/.test(s)) {
      const id = ++adId;
      ads.push({
        id, user_id: Number(a[0]), logo_url: String(a[1]), title: String(a[2]),
        copy: String(a[3]), link: String(a[4]), status: 'active', decision_pending: 0,
        started_at: Number(a[5]), expires_at: Number(a[6]), renewed_at: null,
        created_at: Number(a[7]), updated_at: Number(a[8]),
      });
      return done(1, id);
    }
    if (/^UPDATE ADS SET STATUS = 'OFF'/.test(s)) {
      /* decline: [ts,id,uid,expires] 守卫 expired+pending+expires；
         off: [ts,id,uid,status,expires] 守卫 status+expires；admin/create-fail: [ts,id] */
      const x = ads.find((y) => y.id === Number(a[1]));
      if (!x) return done(0);
      if (s.includes("STATUS = 'EXPIRED'") &&
          !(x.status === 'expired' && Number(x.decision_pending) === 1 && Number(x.expires_at) === Number(a[3]))) return done(0);
      if (s.includes('STATUS = ?') &&
          !(x.status === String(a[3]) && Number(x.expires_at) === Number(a[4]))) return done(0);
      x.status = 'off'; x.decision_pending = 0; x.updated_at = Number(a[0]);
      return done(1);
    }
    if (/^UPDATE ADS SET STATUS = \?, DECISION_PENDING = \?/.test(s)) {
      /* 续期扣款失败 CAS 回滚: [status,decision,expires,renewed,ts,id,newExpires] */
      const x = ads.find((y) => y.id === Number(a[5]));
      if (!x || Number(x.expires_at) !== Number(a[6])) return done(0);
      x.status = String(a[0]); x.decision_pending = Number(a[1]);
      x.expires_at = Number(a[2]); x.renewed_at = a[3]; x.updated_at = Number(a[4]);
      return done(1);
    }
    if (/^UPDATE ADS SET LOGO_URL/.test(s)) {
      const x = ads.find((y) => y.id === Number(a[5]));
      if (x && x.status !== 'off') { x.logo_url = String(a[0]); x.title = String(a[1]); x.copy = String(a[2]); x.link = String(a[3]); }
      return done(x && x.status !== 'off' ? 1 : 0);
    }
    if (/^UPDATE ADS SET STATUS = 'ACTIVE', DECISION_PENDING = 0/.test(s)) {
      /* 续期 CAS: [expires,ts,ts,id,uid,oldExpires]，守卫 status<>'off' + expires=old */
      const x = ads.find((y) => y.id === Number(a[3]));
      if (!x || x.status === 'off' || Number(x.expires_at) !== Number(a[5])) return done(0);
      x.status = 'active'; x.decision_pending = 0; x.expires_at = Number(a[0]); x.renewed_at = Number(a[1]);
      return done(1);
    }
    if (/^DELETE FROM ADS WHERE ID = \?/.test(s)) {
      const i = ads.findIndex((x) => x.id === Number(a[0]));
      if (i < 0) return done(0); ads.splice(i, 1); return done(1);
    }
    if (/^SELECT BALANCE FROM NL_WALLET WHERE USER_ID = \?/.test(s))
      return one({ balance: wallets.get(Number(a[0])) ?? 0 });
    if (/^UPDATE NL_WALLET SET BALANCE = BALANCE \+ \?/.test(s)) {
      const u = Number(a[2]); const cur = wallets.get(u) ?? 0; const next = cur + Number(a[0]);
      if (next < 0) return done(0);
      wallets.set(u, next); return done(1);
    }
    if (/^INSERT INTO NL_WALLET_LEDGER/.test(s)) {
      ledger.push({ user_id: Number(a[0]), delta: Number(a[1]), balance_after: Number(a[2]), reason: String(a[3]) });
      return done();
    }
    if (/^INSERT INTO AD_RENEWALS/.test(s)) {
      renewals.push({ ad_id: Number(a[0]), user_id: Number(a[1]), kind: String(a[2]), amount: Number(a[3]), order_id: String(a[4]) });
      return done();
    }
    if (/^DELETE FROM AD_RENEWALS WHERE AD_ID = \?/.test(s)) return done();
    return done(0);
  }
}
const db = new MemDB();
const env: any = { DB: db, R2_PUBLIC_URL: '' };
wallets.set(2, 2000);   // 买家起手 2000 NL（够 4 期）

let currentUser: any = users[1];
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/ads', adsRoutes);
app.route('/api/admin/ads', adsAdminRoutes);
const req = (p: string, init?: RequestInit) => app.request(p, init, env);
const json = async (p: string, init?: RequestInit) => {
  const r = await req(p, init);
  const txt = await r.text();
  try { return JSON.parse(txt); } catch (e) {
    console.log('NON-JSON', p, r.status, JSON.stringify(txt.slice(0, 200)));
    throw e;
  }
};
const post = (p: string, body: any = {}) => json(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const DRAFT = { logoUrl: '/api/ads/logo/ad-2-abc-0123456789ab.png', title: '我的小站', copy: '免费二级域名', link: 'https://example.com' };

async function main() {
  /* ── B. 创建 ── */
  check((await json('/api/ads/active')).items.length === 0, 'B1 初始推广位为空');
  let r = await post('/api/ads', { ...DRAFT, logoUrl: '' });
  check(!r.success && /Logo/.test(r.message), 'B2 缺 Logo 被拒');
  r = await post('/api/ads', { ...DRAFT, title: '' });
  check(!r.success && /标题/.test(r.message), 'B3 缺标题被拒');
  r = await post('/api/ads', { ...DRAFT, copy: '' });
  check(!r.success && /文案/.test(r.message), 'B4 缺文案被拒');
  r = await post('/api/ads', { ...DRAFT, link: 'javascript:alert(1)' });
  check(!r.success, 'B5 javascript: 跳转被拒');
  check(wallets.get(2) === 2000 && ads.length === 0, 'B6 校验失败不扣钱、不落广告');

  wallets.set(2, 100);
  r = await post('/api/ads', DRAFT);
  check(!r.success && /余额不足/.test(r.message) && r.need === 500 && wallets.get(2) === 100,
    'B7 余额不足：明确提示 500 NL 且不扣钱');

  wallets.set(2, 2000);
  r = await post('/api/ads', DRAFT);
  check(r.success && r.id === 1 && r.priceNL === 500, `B8 开通成功，扣 500 NL，实测 ${JSON.stringify(r)}`);
  check(wallets.get(2) === 1500, `B9 钱包 2000 → 1500 NL，实测 ${wallets.get(2)}`);
  check(ledger.length === 1 && ledger[0].delta === -500 && ledger[0].balance_after === 1500,
    'B10 流水记 -500 且 balance_after 正确（不重复扣款）');
  check(renewals.length === 1 && renewals[0].kind === 'create' && renewals[0].amount === 500,
    'B11 广告账本记一笔 create 500');
  const created = ads[0];
  check(Number(created.expires_at) - Number(created.started_at) === AD_PERIOD_MS,
    'B12 有效期正好 30 天');

  /* ── C. 展示位 ── */
  r = await json('/api/ads/active');
  check(r.success && r.items.length === 1 && r.items[0].title === '我的小站' &&
    !('user_id' in r.items[0]) && !('decisionPending' in r.items[0]),
    'C1 公开展示位只回素材字段，不泄漏归属与决策标记');
  check(r.priceNL === 500 && r.periodDays === 30, 'C2 展示位同时下发价格与周期');

  /* ── D. 到期决策 ── */
  /* 直接把到期时间改到过去，再走 sweep（等价于 cron / 惰性判定） */
  created.expires_at = Date.now() - 1000;
  const swept = await sweepExpiredAds(env);
  check(swept === 1 && created.status === 'expired' && created.decision_pending === 1,
    'D1 sweep 把到期广告落为 expired + decision_pending=1');
  r = await json('/api/ads/active');
  check(r.items.length === 0, 'D2 到期后展示位立刻不再出现（展示已暂停）');
  r = await json('/api/ads/renewal-gate');
  check(r.success && r.blocked === true && r.ads.length === 1 && r.priceNL === 500,
    'D3 续期闸门 blocked，弹窗数据源返回这条待决策广告');

  /* 不续期 → 下架 */
  r = await post('/api/ads/1/decline');
  check(r.success && ads[0].status === 'off' && ads[0].decision_pending === 0 &&
    r.blocked === false, 'D4 「不续期」立即下架并解除闸门');
  r = await json('/api/ads/renewal-gate');
  check(r.blocked === false, 'D5 决策后闸门不再 blocked');
  r = await post('/api/ads/1/decline');
  check(!r.success, 'D6 重复决策被拒（防重放）');
  r = await post('/api/ads/1/off');
  check(r.success, 'D7 已下架广告重复操作幂等，不会报错');

  /* 续期路径：新建一条 → 到期 → 续费恢复 */
  r = await post('/api/ads', { ...DRAFT, title: '第二条' });
  const id2 = r.id;
  check(r.success && wallets.get(2) === 1000, `D8 第二条再扣 500 NL，实测余额 ${wallets.get(2)}`);
  ads.find((x) => x.id === id2)!.expires_at = Date.now() - 1000;
  await sweepExpiredAds(env);
  check((await json('/api/ads/renewal-gate')).blocked === true, 'D9 第二条到期再次触发闸门');
  r = await post(`/api/ads/${id2}/renew`);
  check(r.success && r.priceNL === 500 && wallets.get(2) === 500,
    `D10 续期扣 500 NL，实测余额 ${wallets.get(2)}`);
  const x2 = ads.find((x) => x.id === id2)!;
  check(x2.status === 'active' && x2.decision_pending === 0 && x2.expires_at > Date.now(),
    'D11 续期后恢复展示、清决策标记、到期日重新起算');
  check((await json('/api/ads/active')).items.length === 1, 'D12 续期后重新出现在展示位');
  check((await json('/api/ads/renewal-gate')).blocked === false, 'D13 续期后闸门解除');
  check(renewals.filter((x) => x.kind === 'renew').length === 1, 'D14 账本记一笔 renew');

  /* 余额不足时续期失败，广告仍停在待决策 */
  ads.find((x) => x.id === id2)!.expires_at = Date.now() - 1000;
  await sweepExpiredAds(env);
  wallets.set(2, 10);
  r = await post(`/api/ads/${id2}/renew`);
  check(!r.success && /余额不足/.test(r.message), 'D15 余额不足续期失败');
  check((await json('/api/ads/renewal-gate')).blocked === true,
    'D16 续期失败时弹窗不消失（仍须二选一）');
  wallets.set(2, 500);
  r = await post(`/api/ads/${id2}/renew`);
  check(r.success, 'D17 充值后再次续期成功');

  /* ── E. 服务端硬闸门（缓存与失效） ── */
  clearAdRenewalCache();
  check((await hasPendingRenewal(env, 2)) === false, 'E1 无待决策广告时不拦');
  ads.find((x) => x.id === id2)!.expires_at = Date.now() - 1000;
  await sweepExpiredAds(env);
  clearAdRenewalCache();
  check((await hasPendingRenewal(env, 2)) === true, 'E2 待决策广告命中硬闸门');
  setAdRenewalGate(env, 2, false);
  check((await hasPendingRenewal(env, 2)) === false, 'E3 决策后主动失效缓存，不卡 30 秒');
  check(AD_RENEWAL_CODE === 'ADS_RENEWAL_REQUIRED', 'E4 闸门码与前端 api.req 契约一致');

  /* ── F. 管理端 ── */
  currentUser = users[0];  // admin
  r = await json('/api/admin/ads');
  check(r.success && r.items.length === 2 && r.items.every((x: any) => 'ownerEmail' in x),
    'F1 后台列表带归属邮箱');
  r = await post('/api/admin/ads/settings', { priceNL: 800 });
  check(r.success && r.priceNL === 800 && settings.get('ads_monthly_nl') === '800',
    'F2 后台改价生效，/active 与弹窗都读同一份 settings');
  r = await json('/api/ads/active');
  check(r.priceNL === 800, 'F3 改价后公开展示位价格同步');
  r = await post('/api/admin/ads/settings', { priceNL: 0 });
  check(!r.success, 'F4 价格 0 被拒');
  r = await post('/api/admin/ads/settings', { enabled: false });
  check(r.success && r.enabled === false, 'F5 推广位开关可关');
  r = await json('/api/ads/active');
  check(r.items.length === 0 && r.enabled === false, 'F6 关闭后展示位清空');
  await post('/api/admin/ads/settings', { enabled: true, priceNL: 500 });
  r = await post(`/api/admin/ads/${id2}/off`);
  check(r.success && ads.find((x) => x.id === id2)!.status === 'off', 'F7 管理员可强制下架');
  r = await json(`/api/admin/ads/999/off`, { method: 'POST' });
  check(!r.success, 'F8 强制下架不存在的广告返回失败');
  const del = await req(`/api/admin/ads/${id2}`, { method: 'DELETE' });
  check((await del.json() as any).success && !ads.some((x) => x.id === id2), 'F9 删除广告');

  /* ── G. 素材安全 ── */
  check(safeLink('javascript:alert(1)') === '' && safeLink('/transfer') === '/transfer' &&
    safeLink('https://example.com/a?b=1') === 'https://example.com/a?b=1', 'G1 跳转链接白名单');
  check(safeLogo('/api/ads/logo/ad-2-x-0123456789ab.png').length > 0 &&
    safeLogo('https://x.com/a.svg') === '' && safeLogo('data:image/png;base64,xxx') === '',
    'G2 Logo 拒绝 SVG / data: 注入');
  const bad = parseDraft({ logoUrl: DRAFT.logoUrl, title: 'x', copy: 'y', link: 'javascript:x' });
  check(!bad.ok, 'G3 parseDraft 拒绝危险链接');
  check(AD_LIMITS.title === 60 && AD_LIMITS.copy === 160, 'G4 素材长度上限存在');
  check(!/import \{ api \} from '\.\/runtime'/.test(gate), 'G5 弹窗不反向依赖 runtime（无循环依赖）');

  /* ── H. 反向对照 ── */
  check(!/export const AD_PRICE_NL = 500/.test(lib.replace('export const AD_PRICE_NL = 500', 'export const AD_PRICE_NL = 100')),
    'H1 反向：改价会被 A1 抓到');
  check(!/data\.code === 'ADS_RENEWAL_REQUIRED'/.test(
    runtime.replace("data.code === 'ADS_RENEWAL_REQUIRED'", "data.code === 'X'")),
    'H2 反向：撤掉 403 复查会被 A5 抓到');
  clearAdRenewalCache();
  ads.find((x) => x.id === 1)!.expires_at = Date.now() + AD_PERIOD_MS;
  const sweepFuture = await sweepExpiredAds(env);
  check(sweepFuture === 0, 'H3 反向：未到期的广告绝不被 sweep（不会误弹窗）');

  for (const m of badList) console.log('  ✗ ' + m);
  console.log(`Z.104 广告推广位真跑回归：${okList.length} 通过，${badList.length} 失败`);
  if (badList.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
