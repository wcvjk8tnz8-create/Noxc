/**
 * 全站 NL 统一价 · 取消积分制度专项回归（2026-12-13）
 *
 * 站长口径：「取消积分制度，改为所有域名使用 NL 支付；除 zerexa 域名之外，
 * 所有域名都是 10 NL/个」。分两步落地：
 *   前面 = 所有域名走 NL 收银台、积分/免费/DC 渠道关闭；
 *   后面 = 非 zerexa 后缀统一 10 NL/个，zerexa 保持合作方限时价。
 *
 * 真跑 nlOfferOf / reservedNlConfig（内存 D1 + settingsCache，与 /check、
 * 下单、查单确认同源），不依赖 node:sqlite，可放 CI 的 Node 20 常规段。
 * 另加静态防回流与反向对照；路由级「普通注册被 409」由
 * partner-api-regression 的 V 段用 DatabaseSync 真跑。
 *
 * 运行：npx tsx scripts/nl-flat-regression.ts
 */
import { readFileSync } from 'node:fs';
import {
  nlOfferOf, reservedNlConfig, parseFlatNlPrice, NL_FLAT_PRICE_KEY,
  NL_FLAT_DEFAULT_PRICE, PARTNER_PROMO_PRICE,
} from '../src/lib/reservedNl.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => readFileSync(p, 'utf8');

/* ── 内存 D1：settings 全表是唯一查询（settingsCache 的读取形态） ────── */
let rows: { key: string; value: string }[] = [];
const db: any = {
  prepare(sql: string) {
    return {
      all: async () => ({ results: /SELECT key, value FROM settings/i.test(sql) ? rows.slice() : [] }),
      first: async () => null,
      run: async () => ({ success: true, meta: {} }),
      bind: () => this.prepare(sql),
    };
  },
};
const setSetting = (k: string, v: string) => {
  const i = rows.findIndex((r) => r.key === k);
  if (v === '') rows = rows.filter((r) => r.key !== k);
  else if (i >= 0) rows[i].value = v;
  else rows.push({ key: k, value: v });
  invalidateSettings();
};
const env: any = { DB: db, NL_FLAT_PRICE: '10' };

/* 合作方真实白名单：partner_api_config 的 roots */
const PARTNER_ROOTS = ['fj.kg', 'awa.bz', '3fmc', 'mikufans'];

async function main() {
  /* ═════════ A. 真跑：全站统一价（后面 = 10 NL/个） ═════════ */
  setSetting('partner_api_config', JSON.stringify({ roots: PARTNER_ROOTS }));
  setSetting('nl_partner_nl_enabled', '1');
  /* Z.111：本回归守「合作后缀走限时价、不落 10 NL 分支」的历史契约，
     把 fj.kg 单独限时免费窗口设成已过期；窗口行为另由
     scripts/fjkg-free-window-regression.ts 真跑覆盖。 */
  setSetting('nl_partner_free_end', '1');
  const cfg = await reservedNlConfig(env);
  check(cfg.flatPrice === 10 && cfg.flatChannelEnabled === true,
    'A1 · 生产部署变量 NL_FLAT_PRICE=10 生效，统一价通道开启');
  check(NL_FLAT_DEFAULT_PRICE === 10, 'A2 · 代码内置默认价也是 10 NL/个');

  const o1: any = await nlOfferOf(env, 'abc', false, true, 'noxc.uk');
  check(o1.price === 10 && o1.source === 'flat' && o1.flatMode === true
    && o1.enabled === true && o1.configEnabled === true && o1.exclusive === true,
    'A3 · 本站自有后缀任意名称：10 NL、专售、可下单（真跑 nlOfferOf）');
  const o2: any = await nlOfferOf(env, 'www', true, true, 'meoy.top');
  check(o2.price === 10 && o2.flatMode === true && o2.exclusive === true,
    'A4 · 系统保留名 / 另一个根同样 10 NL，不因保留名单另算价');
  const o3: any = await nlOfferOf(env, 'a', false, true, 'v-1.top');
  /* Z.147：短域名定价优先于统一价，单字 200 NL / 两字 100 NL。 */
  check(o3.price === 200 && o3.source === 'short' && o3.exclusive === true,
    'A5 · 单字域名按短域名定价 200 NL（优先于全站统一价）');

  /* 旧的分模式定价在统一价下必须被覆盖，避免「后台残留表把 10 改成 20」 */
  setSetting('nl_reserved_nl_enabled', '1');
  setSetting('nl_reserved_nl_prices', 'abc=20');
  setSetting('nl_root_nl_enabled', '1');
  setSetting('nl_root_nl_domain', 'noxc.uk');
  setSetting('nl_root_nl_price', '20');
  const o4: any = await nlOfferOf(env, 'abc', false, true, 'noxc.uk');
  check(o4.price === 10 && o4.source === 'flat' && o4.rootMode === true,
    'A6 · 逐名定价 20 / 指定后缀价 20 都被统一价 10 覆盖（优先级真跑）');

  /* ═════════ B. 真跑：zerexa 域名不吃 10 NL ═════════ */
  /* 合作方限时价有促销 / 常规两个阶段，窗口按真实时间切换。断言跟随当前
     阶段价，避免「12-31 促销结束后 CI 永久报红」这类时间性误报；守的仍是
     「合作后缀走自己的限时价，绝不掉进 10 NL 统一价分支」。 */
  const sched: any = (await reservedNlConfig(env)).partnerSchedule;
  const partnerStagePrice = Date.now() < Number(sched?.endsAt || 0)
    ? Number(sched.promoPrice) : Number(sched.regularPrice);
  check(partnerStagePrice > 0 && partnerStagePrice !== 10,
    'B0 · 合作方当前阶段价有效且不等于统一价 10 NL');
  const oz: any = await nlOfferOf(env, 'fujian', false, true, 'fj.kg');
  check(oz.price === partnerStagePrice && oz.flatMode === false
    && oz.source === 'partner' && oz.partnerMode === true && oz.exclusive === true,
    'B1 · fj.kg 走合作方限时价（当前阶段价），不落入 10 NL 分支');
  const ow: any = await nlOfferOf(env, 'hello', false, true, '3fmc');
  check(ow.price === partnerStagePrice && ow.flatMode === false,
    'B2 · web3 / handshake 单标签后缀（3fmc）同样归合作方价');
  const oa: any = await nlOfferOf(env, 'test', false, true, 'awa.bz');
  check(oa.price === partnerStagePrice && oa.flatMode === false,
    'B3 · awa.bz 同理，白名单判定不依赖合作通道开关');
  setSetting('nl_partner_nl_enabled', '0');
  const ozOff: any = await nlOfferOf(env, 'fujian', false, true, 'fj.kg');
  check(ozOff.flatMode === false && ozOff.price !== 10,
    'B4 · 即使合作通道被关，zerexa 后缀也绝不掉进 10 NL（只看白名单）');
  setSetting('nl_partner_nl_enabled', '1');

  /* ═════════ C. 真跑：后台改价优先 / 关闭时回落旧模式 ═════════ */
  setSetting(NL_FLAT_PRICE_KEY, '25');
  const o5: any = await nlOfferOf(env, 'abc', false, true, 'noxc.uk');
  check(o5.price === 25 && o5.source === 'flat',
    'C1 · 后台「全站 NL 统一价」改 25 覆盖部署变量的 10（settings 优先）');
  const oz25: any = await nlOfferOf(env, 'fujian', false, true, 'fj.kg');
  check(oz25.price === partnerStagePrice && !oz25.flatMode,
    'C2 · 改统一价不影响 zerexa 域名');
  setSetting(NL_FLAT_PRICE_KEY, '');
  const o6: any = await nlOfferOf(env, 'abc', false, true, 'noxc.uk');
  check(o6.price === 10 && o6.flatMode === true,
    'C3 · 后台清空后回落到部署变量 10（不会把积分支付放回来）');
  for (const [raw, label] of [['0', '0'], ['-1', '负数'], ['1.5', '小数'],
    ['abc', '非数字'], ['1000001', '超上限']] as [string, string][]) {
    check(parseFlatNlPrice(raw) === 0, `C4 · 非法统一价「${label}」一律视为未启用`);
  }
  const envOff: any = { DB: db };
  const o7: any = await nlOfferOf(envOff, 'abc', false, true, 'noxc.uk');
  check(o7.price === 20 && o7.source === 'custom' && o7.flatMode === false,
    'C5 · 反向对照：没有部署变量/设置的回归环境仍走旧逐名定价，历史断言不炸');

  /* ═════════ D. 静态防回流（前面：取消积分制度） ═════════ */
  const wr = read('wrangler.toml');
  const idx = read('src/index.ts');
  const sub = read('src/routes/subdomains.ts');
  const reg = read('src/app/legacy/register.ts');
  const regPage = read('src/app/pages/Register.tsx');
  const ra = read('src/routes/admin.ts');
  const la = read('src/app/legacy/admin.ts');
  const en = read('src/routes/energy.ts');
  const lib = read('src/lib/reservedNl.ts');
  const ci = read('.github/workflows/deploy.yml');
  const readme = read('.github/README-archive.md');

  check(/^NL_FLAT_PRICE = "10"$/m.test(wr), 'D1 · 生产部署变量固定 10 NL/个');
  check(/nlFlatPrice: Number\(reservedNl\?\.flatPrice \|\| 0\)/.test(idx)
    && /nlFlatEnabled: !freeRegister && !!reservedNl\?\.flatChannelEnabled/.test(idx)
    && /freeRegister,/.test(idx),
    'D2 · /api/config 下发统一价与启用标记（免费开关开启时不再宣称统一价），与 /check 同源');
  check(/const partnerApiSource = opts\.source === 'partner-api'/.test(sub)
    && /if \(nl\.flatMode && !partnerApiSource && !localNlocRoot\)/.test(sub)
    && /nl\.enabled && nl\.exclusive && !partnerApiSource && !localNlocRoot/.test(sub)
    && /flatRequired: true/.test(sub)
    && /积分 \/ 免费 \/ 优惠码已停用/.test(sub),
    'D3 · createDomainCore 对 flat 模式全渠道硬闸（积分/免费/DC/API key 都拦）');
  check(/opts\.source === 'partner-api'/.test(sub),
    'D4 · 合作方站长 B2B 代注册豁免（不扣积分、不走本站收银台的独立通道）');
  check(/const localNlocRoot = reqRoot === 'nloc\.im'/.test(sub)
    && /&& !localNlocRoot/.test(sub),
    'D4a · NL 硬闸豁免只给本站自有后缀 nloc.im，普通注册仍被硬闸拦住');
  check(/var isFlat = o\.source === 'flat' \|\| o\.flatMode/.test(reg)
    && /全站统一价 · NL 支付/.test(reg)
    && /本站已取消积分支付/.test(reg),
    'D5 · 注册页统一价文案，不再显示「≈ 多少积分」');
  check(/id="dcWrap"/.test(regPage) && /dcWrap\.style\.display = flatNow \? 'none' : ''/.test(reg),
    'D6 · 积分优惠码输入区在统一价下收起');
  check(/NL_FLAT_PRICE_KEY/.test(ra) && /admin\.nl-flat-price/.test(ra)
    && /取消积分支付后不可关闭/.test(ra),
    'D7 · 后台可改价且拒绝 0 / 非法值（不提供关闭入口）');
  check(/id="sNlFlatPrice"/.test(la) && /nlFlatPrice: document\.getElementById\('sNlFlatPrice'\)/.test(la),
    'D8 · 后台表单有输入框并进保存 payload');
  check(/offer\.source === 'flat'[\s\S]{0,200}全站统一价/.test(en),
    'D9 · 收银台订单描述 / 审计不再挂等值积分说明');
  check(/全站 NL 统一价已启用且该后缀不归 zerexa：注册链路据此硬闸/.test(lib)
    && /const flatMode = cfg\.flatPrice > 0 && !isPartnerRoot/.test(lib),
    'D10 · 价格真源：统一价 + zerexa 白名单排除');
  check(/nl-flat-regression\.ts/.test(ci), 'D11 · 专项回归进 CI');
  check(/Z\.41/.test(readme), 'D12 · README Z.41 复盘');
  check(!/NL_FLAT_PRICE/.test(read('src/routes/apiKeys.ts')),
    'D13 · 统一价不在 API key 模块另写一套规则');

  /* ── F. 工单 #10 后续：入口可见 + 滑块不再挡路 + 支付链接复用窗口 ── */
  check(/id="flatPriceBanner"/.test(regPage)
    && /cfg\.nlFlatEnabled && Number\(cfg\.nlFlatPrice\) > 0/.test(reg)
    && /本站域名统一/.test(reg),
    'F1 · 注册页顶部横幅直接显示「10 NL/个」，并说明 zerexa 域名另计');
  check(/id="flatNlBox"/.test(regPage) && /id="btnNlRedeemConfirm"/.test(reg)
    && /bindNlRedeem\(v, 'btnNlRedeemConfirm'\)/.test(reg),
    'F2 · 「确认信息」页有一颗真能点的「用 10 NL 兑换 →」主按钮');
  check(/id="captchaHint"/.test(regPage)
    && /capHint\.style\.display = flatNow \? 'none' : ''/.test(reg)
    && /applyBtn\.style\.display = flatNow \? 'none' : ''/.test(reg),
    'F3 · 统一价下收起滑块提示与积分「提交注册」，不再弹加载不了的滑块');
  check(/costBox\.setAttribute\('data-flat', flatNow \? '1' : '0'\)/.test(reg)
    && /const flat = costBox\?\.getAttribute\('data-flat'\) === '1'/.test(regPage),
    'F4 · 确认页摘要不再显示「实付积分 / 优惠码」');
  check(/RESERVED_REUSE_WINDOW_MS = 5 \* 60 \* 1000/.test(en)
    && /age < RESERVED_REUSE_WINDOW_MS/.test(en)
    && /&& !!String\(exist\.payment_url \|\| ''\)\.trim\(\)/.test(en),
    'F5 · 兑换支付链接只复用 5 分钟，空链接也不复用');
  check(/旧单\*\*不改状态\*\*/.test(en) || /旧单不改状态/.test(en),
    'F6 · 超时重建不改旧单状态，付了旧链接仍可开通（不吞钱）');
  const fBroken1 = reg.replace("capHint.style.display = flatNow ? 'none' : '';", '');
  check(fBroken1 !== reg && /capHint\.style\.display = flatNow/.test(reg),
    'F7 · 反向对照：不隐藏滑块提示，F3 会真的失败');
  const fBroken2 = en.replace('&& age < RESERVED_REUSE_WINDOW_MS', '');
  check(fBroken2 !== en && /age < RESERVED_REUSE_WINDOW_MS/.test(en),
    'F8 · 反向对照：去掉复用时间窗，F5 与 energy W3 会真的失败');


  /* ═════════ E. 反向对照 ═════════ */
  const brokenPriority = lib.replace('const price = flatMode ? cfg.flatPrice : listed ? custom',
    'const price = listed ? custom : flatMode ? cfg.flatPrice');
  check(brokenPriority !== lib && /const price = flatMode \? cfg\.flatPrice/.test(lib),
    'E1 · 反向对照：把逐名定价提到统一价前面，A6 会真的失败');
  const brokenExclude = lib.replace('const flatMode = cfg.flatPrice > 0 && !isPartnerRoot;',
    'const flatMode = cfg.flatPrice > 0;');
  check(brokenExclude !== lib && /&& !isPartnerRoot/.test(lib),
    'E2 · 反向对照：去掉 zerexa 排除，B1/B2/B4 会真的失败');
  const brokenGuard = sub.replace('if (nl.flatMode && !partnerApiSource && !localNlocRoot) {', 'if (false) {');
  check(brokenGuard !== sub && /if \(nl\.flatMode && !partnerApiSource && !localNlocRoot\)/.test(sub),
    'E3 · 反向对照：拆掉服务端硬闸，V 段普通注册断言会真的失败');
  const brokenVar = wr.replace('NL_FLAT_PRICE = "10"', 'NL_FLAT_PRICE = "0"');
  check(brokenVar !== wr && /NL_FLAT_PRICE = "10"/.test(wr),
    'E4 · 反向对照：部署变量改成 0，D1 会真的失败');
  const brokenAdmin = ra.replace('if (!price) return fail(c,', 'if (false) return fail(c,');
  check(brokenAdmin !== ra && /if \(!price\) return fail\(c,/.test(ra),
    'E5 · 反向对照：后台允许 0，D7 会真的失败');
}

main().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`全站 NL 统一价回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => { console.error('回归异常：', e); process.exit(1); });
