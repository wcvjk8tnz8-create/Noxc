/**
 * NodeLoc 能量兑换 · 网页端
 *
 * 两个方向（后台可分别开关，默认都关闭，需先在「站点设置 → NodeLoc 能量兑换」
 * 填好支付应用编号与令牌）：
 *
 *   ① 能量 → 积分：下单 /payment/pay/{id}/process → 跳 NodeLoc 收银台 →
 *      浏览器回调 /api/energy/callback（验签）→ 服务端主动 query 确认
 *      completed + 比对订单号与金额 → 幂等 addPoints 入账
 *   ② 积分 → 能量：绑定 NodeLoc 后，用 /payment/transfer/{id} 从应用主余额
 *      向用户转能量；先扣积分，接口失败立即回滚
 *
 * 回调绝不当作到账凭证（官方文档明确：用户可能关闭页面，必须服务端查单）。
 * 令牌只存在于 settings 表与本次请求内存，不下发浏览器。
 */
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import {
  addPoints, getPoints, ensurePoints, UNLIMITED_POINTS,
  applyPointsDelta, getAdminPoints, ADMIN_POINTS_LABEL,
} from '../lib/points.js';
import { reservedLabelsOf } from '../lib/reserved.js';
import { nlOfferOf, reservedNlConfig } from '../lib/reservedNl.js';
import { validateLabel } from '../lib/records.js';
import { defaultRoot, isAllowedRoot } from '../lib/roots.js';
import { partnerVisibleRoots } from '../lib/partnerApi.js';
import { createDomainCore } from './subdomains.js';
import { expiryRules, computeExpiry } from '../lib/expiry.js';
import { applyGate, isRootApplyPaused, rootApplyMessage } from '../lib/applyGate.js';
import { rootRegLimitOf, userRootRegCount, bumpRootRegCount } from '../lib/rootLimits.js';
/** 与 subdomains.ts 同口径：被驳回不占配额。刻意内联，避免 energy → subdomains 的模块环。 */
const QUOTA_STATUSES = "('pending','approved','suspended')";
import { pointRules } from './points.js';
import { invalidateSettings, readSetting } from '../lib/settingsCache.js';
import {
  getEnergyDebt, invalidateEnergyDebt, clearEnergyDebtCache,
  energyDebtGateEnabled, ENERGY_DEBT_GATE_KEY,
} from '../lib/energyDebt.js';
import {
  nlPayConfig, payReady, outReady, maskToken, verifyCallback, verifyEpay,
  createOrder, queryOrder, refundOrder, transferEnergy, paidMatches,
  createEpayOrder, queryEpayOrder, refundEpayOrder, epayPaidMatches,
  closeEpayOrder, queryMerchantInfo,
  NL_PAY_DEFAULTS, NL_PAY_NOTIFY_PATH,
} from '../lib/nodelocPay.js';

const app = new Hono();
const admin = new Hono();

/** 能量订单表结构 marker：跨 isolate 幂等，正常库每个 isolate 只跑 0 次 DDL。
 *  旧版 ensureTable 没有任何守卫，而 /api/energy/debt 是**每次整页加载**都打
 *  的接口（前端全屏遮挡层），于是每个请求固定 3 条 CREATE + 1 条 PRAGMA +
 *  最多 6 条 ALTER —— 是昨晚 D1 读取被打满最隐蔽的一处放大器。 */
const ENERGY_SCHEMA_MARKER = 'nodeloc_energy_schema_v2';
const energyTableReady = new WeakSet<object>();

/** 幂等建表：与 abuse / appAuth 同口径，不依赖部署脚本先跑 migration。 */
async function ensureTable(env: any) {
  const db = env?.DB;
  if (db && typeof db === 'object' && energyTableReady.has(db as object)) return;
  /* marker 走 settingsCache：命中缓存 0 次 D1，冷启动也只共用那 1 次全表读 */
  try {
    const hit = await readSetting(env, ENERGY_SCHEMA_MARKER);
    if (String(hit || '').trim() === '1') {
      if (db && typeof db === 'object') energyTableReady.add(db as object);
      return;
    }
  } catch { /* setting 表未建：继续走 DDL 兜底 */ }

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS nodeloc_energy_orders (
       order_id TEXT PRIMARY KEY,
       user_id INTEGER NOT NULL,
       kind TEXT NOT NULL,
       amount INTEGER NOT NULL,
       points INTEGER NOT NULL,
       transaction_id TEXT,
       payment_url TEXT,
       status TEXT NOT NULL,
       to_user_id TEXT,
       to_username TEXT,
       fee INTEGER,
       total_deduction INTEGER,
       detail TEXT,
       protocol TEXT,
       money TEXT,
       refund_of TEXT,
       target_fqdn TEXT,
       target_label TEXT,
       target_root TEXT,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL,
       paid_at INTEGER
     )`
  ).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_nle_user ON nodeloc_energy_orders(user_id, created_at)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_nle_status ON nodeloc_energy_orders(status)').run();
  /* 老库没有 money / protocol 两列时补上：不依赖部署脚本先跑 migration。 */
  const cols: any = await env.DB.prepare('PRAGMA table_info(nodeloc_energy_orders)').all().catch(() => ({ results: [] }));
  const names = new Set((cols.results || []).map((r: any) => String(r.name)));
  if (!names.has('money')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN money TEXT').run().catch(() => {});
  if (!names.has('protocol')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN protocol TEXT').run().catch(() => {});
  if (!names.has('refund_of')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN refund_of TEXT').run().catch(() => {});
  if (!names.has('target_fqdn')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN target_fqdn TEXT').run().catch(() => {});
  if (!names.has('target_label')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN target_label TEXT').run().catch(() => {});
  if (!names.has('target_root')) await env.DB.prepare('ALTER TABLE nodeloc_energy_orders ADD COLUMN target_root TEXT').run().catch(() => {});

  /* 写 marker：其它 isolate 冷启动读 settingsCache 就能整段跳过这些 DDL。
     写失败也只影响下次冷启动重试，不影响本次业务。 */
  try {
    await env.DB.prepare(
      "INSERT INTO settings(key, value) VALUES (?, '1') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(ENERGY_SCHEMA_MARKER).run();
    invalidateSettings();   // 本 isolate 的 Map 里还没有这行
  } catch { /* settings 表未建：下个 isolate 重试 */ }
  if (db && typeof db === 'object') energyTableReady.add(db as object);
}

/* 紧急熔断标记由 schema.sql 的 INSERT OR IGNORE 在部署时幂等种入：
   老库升级后「积分 → 能量」立刻停，但 nl_pay_out_enabled 原值不删；
   站长在后台重新勾「启用转出」会把它写成 0，之后部署也不会再覆盖。
   这里不每请求写 D1，省读取/写入额度。 */

function randHex(n: number): string {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function orderId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randHex(5).toUpperCase()}`;
}

const userOf = (c: any): any => c.get('user') || null;
const loginFirst = (c: any) => fail(c, '请先登录后再使用能量兑换', 401);
const notReady = (c: any) => fail(c, 'NodeLoc 能量兑换尚未启用，请等待站长在站点设置里配置支付应用', 400);

function publicShape(order: any) {
  return {
    orderId: order.order_id,
    userId: Number(order.user_id),
    kind: order.kind,
    amount: Number(order.amount),
    points: Number(order.points),
    status: order.status,
    transactionId: order.transaction_id || '',
    toUsername: order.to_username || '',
    fee: order.fee ?? null,
    totalDeduction: order.total_deduction ?? null,
    money: order.money || '',
    protocol: order.protocol || 'native',
    refundOf: order.refund_of || '',
    targetFqdn: order.target_fqdn || '',
    targetLabel: order.target_label || '',
    targetRoot: order.target_root || '',
    detail: order.detail || '',
    createdAt: Number(order.created_at),
    paidAt: order.paid_at ? Number(order.paid_at) : null,
  };
}

/* ── 「已退回 NL」幂等护栏 ────────────────────────────────────────────
   站长 2026-12-12：「退回nl就不退回了」。历史上站长已在 NodeLoc 线下把
   能量退给用户的卡单，绝不能再触发一次自动/手动退款，也不能再补发域名
   （否则等于白送）。detail 里写机器可读标记，状态 refunded 也算退过。
   零新增表、零 DDL：只复用已有的 detail / status 两列。 */
const REFUND_GUARD_RE = /refund:(manual|done)/;
function hasRefundGuard(o: any): boolean {
  return String(o?.status || '') === 'refunded'
    || REFUND_GUARD_RE.test(String(o?.detail || ''));
}
/** 给域名兑换单标记「已退款」，供后续所有退款/补发路径拦截。 */
async function markRefundDone(env: any, id: string, text: string) {
  await env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET detail = ?, updated_at = ? WHERE order_id = ?"
  ).bind(`${text} [refund:done]`, now(), id).run();
}

/** 把域名兑换单从「发货中」收尾。失败绝不留在 completed，避免用户再点
    「检查支付」被回一句「已完成」而永久卡死。 */
async function finishReserved(env: any, id: string, okFlag: boolean, text: string) {
  await env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET status = ?, detail = ?, updated_at = ? " +
    "WHERE order_id = ? AND status = 'redeeming'"
  ).bind(okFlag ? 'completed' : 'failed', text, now(), id).run();
}

/** 查单确认后幂等入账：重复回调 / 重复点「检查支付」只加一次积分。 */
async function settle(c: any, id: string): Promise<{ ok: boolean; duplicate?: boolean; message: string; order?: any }> {
  const env = c.env;
  await ensureTable(env);
  const o: any = await env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return { ok: false, message: '订单不存在' };
  // kind='in' 是能量→积分；kind='refund' 是用户把能量付回应用以撤销一笔转出，
  // 两者都必须由服务端主动查单确认后才动积分。
  const kind = String(o.kind);
  if (kind !== 'in' && kind !== 'refund' && kind !== 'reserved') {
    return { ok: false, message: '该订单不是入账订单' };
  }
  if (o.status === 'completed') return { ok: true, duplicate: true, message: '订单已入账', order: o };
  if (o.status !== 'pending') return { ok: false, message: '订单不是待支付状态' };

  const cfg = await nlPayConfig(env, c.req.url);
  // 订单创建时就锁定协议：之后站长切协议也不会让旧订单查错接口
  const epay = (o.protocol || cfg.protocol) === 'epay';
  // 官方 /pay/create 成功只保证 code:0 + pay_info，不保证返回 trade_no；
  // 易支付查单用 out_trade_no 即可，原生必须靠 transaction_id。
  if (!epay && !o.transaction_id) return { ok: false, message: '订单缺少平台交易号' };
  const q = epay
    ? await queryEpayOrder(cfg, o.order_id, String(o.transaction_id || ''))
    : await queryOrder(cfg, String(o.transaction_id));
  if (!q.ok) return { ok: false, message: q.message };
  const qd = q.data?.transaction || q.data?.data || q.data || {};
  // 原生 /payment/query/{id} 会返回 expired；已过期订单别无限挂在 pending
  if (!epay && (qd.expired === true || qd.expired === 1 || String(qd.expired) === 'true')) {
    await env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'expired', detail = ?, updated_at = ? WHERE order_id = ? AND status = 'pending'"
    ).bind('NodeLoc 订单已过期（通常创建后 30 分钟）', now(), id).run();
    return { ok: false, message: '订单已过期，请重新下单' };
  }
  // 金额用下单时锁定的 money，绝不按当前汇率重算：站长改汇率不影响历史订单
  const lockedMoney = Number(o.money || (Number(o.amount) / cfg.energyPerMoney).toFixed(2));
  const matched = epay
    ? epayPaidMatches(q.data, o.order_id, lockedMoney)
    : paidMatches(q.data, o.order_id, Number(o.amount));
  if (!matched) {
    return { ok: false, message: 'NodeLoc 订单未完成，或订单号 / 金额与本站不一致，暂不入账' };
  }
  const d = q.data?.transaction || q.data?.data || q.data || {};
  /* ★ 域名兑换单（kind=reserved）：付款确认只把状态推到 redeeming 作原子
     占位锁，**发货成功后才 completed**。旧实现先置 completed 再发货，
     对方注册失败时只写一句「请联系站长退款」就返回，用户再点检查支付
     会被 completed 短路 → 钱扣了、域名没有、单子永久卡死（12/12 工单）。
     in / refund 两种保持原语义（靠 pending→completed 的 CAS 防重复加分）。 */
  const isReserved = kind === 'reserved';
  const upd = await env.DB.prepare(
    `UPDATE nodeloc_energy_orders
     SET status = ?, paid_at = ?, updated_at = ?,
         fee = ?, total_deduction = ?
     WHERE order_id = ? AND status = 'pending'`
  ).bind(
    isReserved ? 'redeeming' : 'completed',
    now(), now(),
    Number(d.platform_fee ?? d.fee ?? 0) || 0,
    Number(d.merchant_points ?? d.points ?? 0) || 0,
    id,
  ).run();
  // D1 的 meta.changes 为 0 表示并发下已被另一请求先入账，绝不重复加分
  if (Number(upd.meta?.changes ?? 1) === 0) {
    return { ok: true, duplicate: true, message: '订单已入账', order: o };
  }
  if (kind === 'refund') {
    // 退款单确认：把原「积分 → 能量」订单标记为已退款，并原额返还当初扣的积分。
    const srcId = String(o.refund_of || '');
    const src: any = srcId
      ? await env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(srcId).first()
      : null;
    if (!src) return { ok: false, message: '退款单找不到对应的原订单' };
    const srcUpd = await env.DB.prepare(
      `UPDATE nodeloc_energy_orders
       SET status = 'refunded', detail = ?, updated_at = ?
       WHERE order_id = ? AND status IN ('completed','disputed')`
    ).bind(`${Number(o.amount)} 能量已退回，${Number(o.points)} 积分已原额返还`, now(), srcId).run();
    if (Number(srcUpd.meta?.changes ?? 1) > 0) {
      invalidateEnergyDebt(Number(o.user_id));
      const g = await applyPointsDelta(env.DB, Number(o.user_id), Number(o.points),
        'nodeloc_energy_out_refund',
        `兑换退款 ${Number(o.amount)} 能量已退回 → +${Number(o.points)} 积分（原单 ${srcId}，退款单 ${id}）`);
      await audit(c, Number(o.user_id), 'energy.refund.completed', id,
        `原单 ${srcId} 已退款，返还 ${Number(o.points)} 积分（余额 ${g.display}）`);
    }
    invalidateEnergyDebt(Number(o.user_id));
    return { ok: true, message: `退款完成：${Number(o.amount)} 能量已退回，${Number(o.points)} 积分已返还`, order: o };
  }
  if (kind === 'reserved') {
    // 指定域名 NL 兑换：能量已确认到账，现在才真正开通域名。
    // 下单与确认之间可能被人抢注 / 管理员自建 / 配额用满，所以再校验一次；
    // 冲突时绝不白吞能量 —— 走官方全额退款把能量原路退回付款人。
    const fqdn = String(o.target_fqdn || '');
    const label = String(o.target_label || '');
    const root = String(o.target_root || '');
    const uid = Number(o.user_id);
    let conflict = '';
    if (!fqdn || !label || !root) conflict = '订单缺少目标保留域名';
    if (!conflict) {
      const taken: any = await env.DB.prepare(
        "SELECT id, status FROM subdomains WHERE fqdn = ? AND status <> 'rejected'"
      ).bind(fqdn).first().catch(() => null);
      if (taken) conflict = `${fqdn} 已被占用`;
    }
    if (!conflict) {
      const user: any = await env.DB.prepare('SELECT quota FROM users WHERE id = ?').bind(uid).first().catch(() => null);
      const used: any = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status IN ${QUOTA_STATUSES}`
      ).bind(uid).first().catch(() => ({ n: 0 }));
      if (user && Number(user.quota) >= 0 && Number(used?.n || 0) >= Number(user.quota)) {
        conflict = '账号域名配额已满';
      }
    }
    if (conflict) {
      /* 已经（人工）退回 NL 的单不再退第二次：这是「退回nl就不退回了」
         的硬护栏。未退过的冲突单仍按原有链路全额原路退款。 */
      let rf: any = { ok: false, message: '该订单此前已退回 NL，不重复退款' };
      const alreadyRefunded = hasRefundGuard(o);
      if (!alreadyRefunded) {
        const cfg2 = await nlPayConfig(env, c.req.url);
        const epay2 = (o.protocol || cfg2.protocol) === 'epay';
        rf = epay2
          ? await refundEpayOrder(cfg2, String(o.transaction_id || o.order_id),
              String(o.money || (Number(o.amount) / cfg2.energyPerMoney).toFixed(2)), !!o.transaction_id)
          : await refundOrder(cfg2, String(o.transaction_id || ''), Number(o.amount));
        if (rf.ok) await markRefundDone(env, id, `冲突全额退款成功 ${Number(o.amount)} NL`);
      }
      const detailText = alreadyRefunded
        ? `${conflict}；该订单已退回 NL，不重复退款 [refund:manual]`
        : `${conflict}；已发起全额退款${rf.ok ? '' : '（退款接口失败，需站长人工处理）'}：${String(rf.message || '').slice(0, 160)}`;
      await finishReserved(env, id, false, detailText);
      await audit(c, uid, 'energy.reserved.conflict', id,
        `${fqdn}：${conflict}；${alreadyRefunded ? '已退过，跳过重复退款' : `退款 ${rf.ok ? '成功' : '失败'} ${Number(o.amount)} 能量`}`);
      return { ok: false, message: alreadyRefunded
        ? `${fqdn} 已无法开通（${conflict}），该订单此前已退回 NL，不重复退款`
        : `${fqdn} 已无法开通（${conflict}），${rf.ok ? '能量已全额原路退回' : '退款失败，请联系站长处理'}`, order: o };
    }

    /* ★ 合作方后缀（fj.kg / awa.bz / 3fmc / mikufans …）必须真正调
       /api/noxc/register 在 Zerexa 侧注册，不能只在本地插一条空记录。
       走 createDomainCore 的 paidNl 旁路：跳过积分与滑块，但保留配额、
       占用复核、partnerCreate、partner_domains 镜像标记与审计。 */
    if ((await partnerVisibleRoots(env)).includes(root)) {
      const user: any = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(uid).first();
      if (!user) {
        await finishReserved(env, id, false, `${fqdn} 用户不存在，需站长补发或人工处理退款`);
        await audit(c, uid, 'energy.reserved.partner_no_user', id, `${fqdn} 用户不存在，需人工处理`);
        return { ok: false, message: '域名开通失败，订单已标记待补发，请联系站长处理', order: o };
      }
      try {
        const resp = await createDomainCore(c, user,
          { label, root, note: `NodeLoc 能量兑换（${id}，${Number(o.amount)} NL）` },
          { skipCaptcha: true, paidNl: true, paidNlAmount: Number(o.amount), source: 'nl-redeem' });
        if (!resp || resp.status >= 400) {
          const body: any = await resp.json().catch(() => ({}));
          const why = String(body?.message || body?.error || `HTTP ${resp?.status}`);
          await finishReserved(env, id, false, `合作方注册未完成：${why}；订单待补发，未自动退款`);
          await audit(c, uid, 'energy.reserved.partner_failed', id, `${fqdn}：${why}`);
          return { ok: false, message: `合作方注册未完成：${why}（订单已标记待补发，请联系站长）`, order: o };
        }
      } catch (e: any) {
        await finishReserved(env, id, false,
          `合作方注册异常：${String(e?.message || e).slice(0, 180)}；订单待补发，未自动退款`);
        await audit(c, uid, 'energy.reserved.partner_failed', id,
          `${fqdn}：${String(e?.message || e).slice(0, 200)}`);
        return { ok: false, message: '合作方注册异常，订单已标记待补发，请联系站长处理', order: o };
      }
      await finishReserved(env, id, true, `${Number(o.amount)} NL 兑换合作域名 ${fqdn} 已开通`);
      await audit(c, uid, 'energy.reserved.redeem', id,
        `${Number(o.amount)} NL 兑换合作域名 ${fqdn} 已开通（Zerexa 侧同步注册）`);
      return { ok: true, message: `兑换成功，域名 ${fqdn} 已开通`, order: o };
    }

    const exp = await expiryRules(env);
    const expiresAt = computeExpiry({ validDays: exp.validDays });
    const ts = now();
    /* fqdn 有 UNIQUE 约束：并发 / 历史 rejected 记录撞车时 INSERT 会抛，
       旧版会把整次 settle 抛成 500，单子永远停在 redeeming。这里统一转成
       failed + 待补发，后台一键重放即可，绝不吞掉已确认的付款。 */
    let ins: any;
    try {
      ins = await env.DB.prepare(
        `INSERT INTO subdomains
         (label, root_domain, fqdn, user_id, status, note, reason, expires_at, perpetual, created_at, updated_at, reviewed_at)
         VALUES (?,?,?,?,'approved',?,'',?,0,?,?,NULL)`
      ).bind(label, root, fqdn, uid,
        `NodeLoc 能量兑换域名（${id}，${Number(o.amount)} NL）`,
        expiresAt, ts, ts).run();
    } catch (e: any) {
      await finishReserved(env, id, false,
        `${fqdn} 写入冲突：${String(e?.message || e).slice(0, 160)}；订单待补发，未自动退款`);
      await audit(c, uid, 'energy.reserved.insert_failed', id, `${fqdn} 写入异常，需人工处理`);
      return { ok: false, message: '域名开通失败，订单已标记待补发，请联系站长处理', order: o };
    }
    if (Number(ins.meta?.changes ?? 1) === 0) {
      await finishReserved(env, id, false, `${fqdn} 写入失败，订单待补发，未自动退款`);
      await audit(c, uid, 'energy.reserved.insert_failed', id, `${fqdn} 写入失败，需人工处理`);
      return { ok: false, message: '域名开通失败，订单已标记待补发，请联系站长处理', order: o };
    }
    await bumpRootRegCount(env.DB, uid, root, ts).catch(() => {});
    await finishReserved(env, id, true, `${Number(o.amount)} NL 兑换域名 ${fqdn} 已开通`);
    await audit(c, uid, 'energy.reserved.redeem', id,
      `${Number(o.amount)} NL 兑换域名 ${fqdn} 已开通`);
    return { ok: true, message: `兑换成功，域名 ${fqdn} 已开通`, order: o };
  }
  const g = await applyPointsDelta(env.DB, Number(o.user_id), Number(o.points),
    'nodeloc_energy', `NodeLoc 能量兑换 ${Number(o.amount)} 能量 → +${Number(o.points)} 积分（${id}）`);
  await audit(c, Number(o.user_id), 'energy.recharge', id,
    `${Number(o.amount)} 能量 → +${Number(o.points)} 积分（余额 ${g.display}）`);
  return { ok: true, message: '兑换成功，积分已入账', order: o };
}

/* ---------------- 公开：配置 / 回调 ---------------- */

app.get('/config', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  const u = userOf(c);
  let bound: any = null;
  if (u) {
    const b: any = await c.env.DB.prepare(
      'SELECT sub, username FROM oauth_bindings WHERE provider = ? AND user_id = ?'
    ).bind('nodeloc', u.id).first().catch(() => null);
    if (b) bound = { userId: String(b.sub || ''), username: String(b.username || '') };
  }
  return ok(c, {
    enabled: payReady(cfg),
    outEnabled: outReady(cfg),
    emergencyStop: cfg.emergencyStop,
    outDailyCap: cfg.outDailyCap,
    protocol: cfg.protocol,
    signType: cfg.signType,
    epayEndpoint: cfg.epayEndpoint,
    energyPerMoney: cfg.energyPerMoney,
    notifyUrl: cfg.notifyUrl,
    packages: cfg.packages,
    pointsPer100: cfg.pointsPer100,
    outPointsPerEnergy: cfg.outPointsPerEnergy,
    outMin: cfg.outMin,
    outMax: cfg.outMax,
    callbackUrl: cfg.callbackUrl,
    appId: cfg.appId || '',
    bound,
    loggedIn: !!u,
    // 管理员对外只给 ♾️；普通用户给真实数字。任何接口都不输出 10^23 裸数。
    balanceLabel: u
      ? (u.role === 'admin'
          ? (await getAdminPoints(c.env.DB, u.id), ADMIN_POINTS_LABEL)
          : String(await ensurePoints(c.env.DB, u.id, await pointRules(c.env))))
      : '',
    origin: 'https://www.nodeloc.com',
  });
});

/** 浏览器 GET 回调：只验签 + 触发查单，成功与否一律 302 回独立页，不暴露 500。 */
app.get('/callback', async (c) => {
  const q = c.req.query();
  // 应用详情里「回调地址」是**创建应用时登记的那一个**（表单写「付款成功之后通知你的网站」）。
  // 原生模式它是浏览器回跳；易支付模式下平台也可能把异步 GET 通知发到这里，
  // 而不是下单时传的 notify_url。所以同一个端点两种都要接：
  // 带 trade_status 的一律按异步通知处理并回纯文本 success，否则才 302 回页面。
  if ((q.sign || q.sign_type) && q.trade_status) {
    return handleNotify(c);
  }
  let state = 'failed';
  let msg = '';
  try {
    const cfg = await nlPayConfig(c.env, c.req.url);
    // 同步 return_url 只做展示，不是到账凭证；仍验签并顺手触发服务端查单兜底
    const epayStyle = !!(q.sign || q.sign_type || q.out_trade_no);
    const signed = epayStyle
      ? await verifyEpay(q as Record<string, string>, cfg)
      : (!!cfg.token && await verifyCallback(q as Record<string, string>, cfg.token));
    if (!signed) {
      msg = epayStyle ? '同步返回签名校验失败' : '站点尚未配置支付令牌或回调签名校验失败';
    } else {
      const id = String(q.external_reference || q.out_trade_no || '');
      const r = await settle(c, id);
      state = r.ok ? 'ok' : 'pending';
      msg = r.message;
    }
  } catch (e) {
    msg = `回调处理异常：${String(e).slice(0, 120)}`;
  }
  /* ★ 付款回跳目标按订单类型分流（2026-12-11 实测反馈）：
     · kind='reserved' 是「用 NL 兑换域名」——包含合作后缀 fj.kg / awa.bz /
       web3 单标签，用户付完钱要看的是**自己的域名**，回 /dashboard；
     · 其余（能量→积分充值、欠能量付回）沿用 /energy?order= 的旧契约。
     按订单 kind 而不是按 root 判定，所以合作后缀、普通保留名、逐名指定
     三种兑换单都走同一条路，不需要为每个后缀各写一次。
     同步 return_url 只用于展示：发货仍完全由 settle 的服务端查单决定，
     这里多读一次订单只拿 kind / fqdn，不参与任何入账判定。 */
  const id = String(q.external_reference || q.out_trade_no || '');
  let returnPath = '/energy';
  let returnFqdn = '';
  if (id) {
    const o: any = await c.env.DB.prepare(
      'SELECT kind, target_fqdn FROM nodeloc_energy_orders WHERE order_id = ?'
    ).bind(id).first().catch(() => null);
    if (o && String(o.kind) === 'reserved') {
      returnPath = '/dashboard';
      returnFqdn = String(o.target_fqdn || '');
    }
  }
  const url = new URL(returnPath, c.req.url);
  url.searchParams.set('order', id);
  url.searchParams.set('state', state);
  if (returnFqdn) url.searchParams.set('fqdn', returnFqdn);
  if (msg) url.searchParams.set('msg', msg.slice(0, 160));
  return c.redirect(url.toString(), 302);
});

/* ---------------- 服务端异步通知 notify_url（易支付兼容） ----------------
   NodeLoc 付款成功后向这里发**带签名的 GET/POST**。验签 + 核对
   pid / out_trade_no / money / trade_status，再走 settle 主动查单入账。
   只要验签通过且订单存在就回纯文本 success —— 不回会被重试 5 次；
   验签失败必须拒绝，不能回成功应答。                                */
async function handleNotify(c: any) {
  const raw = c.req.method === 'GET'
    ? (c.req.query() as Record<string, string>)
    : await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
  const f: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) f[k] = String(v ?? '');
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!(await verifyEpay(f, cfg))) return c.text('fail', 403);
  if (String(f.pid || '') !== cfg.epayPid) return c.text('fail', 403);
  const id = String(f.out_trade_no || '');
  if (!id) return c.text('fail', 400);
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return c.text('success');   // 不是本站订单也别让平台反复重试
  // 下单时 param=orderId，通知里应原样返回；不一致说明串单或被篡改，绝不入账
  if (f.param && f.param !== id) {
    await audit(c, null, 'energy.notify.param_mismatch', id,
      `透传参数 ${f.param} ≠ 订单号 ${id}`);
    return c.text('success');
  }
  // 金额预检：money 必须等于下单时算出的金额；最终仍以服务端查单为准
  const expected = String(o.money || (Number(o.amount) / cfg.energyPerMoney).toFixed(2));
  if (f.money && Math.abs(Number(f.money) - Number(expected)) >= 0.005) {
    await audit(c, null, 'energy.notify.amount_mismatch', id,
      `通知金额 ${f.money} ≠ 订单金额 ${expected}`);
    return c.text('success');        // 金额不符绝不入账，但不必重试
  }
  if (String(f.trade_status || '').toUpperCase() !== 'TRADE_SUCCESS' && f.trade_status) {
    return c.text('success');        // 非成功状态不入账
  }
  if (o.status === 'pending') {
    const r = await settle(c, id);
    await audit(c, null, 'energy.notify', id, `${r.message}（trade_no=${f.trade_no || ''}）`);
  }
  return c.text('success');
}
app.get('/notify', handleNotify);
app.post('/notify', handleNotify);

/* ---------------- 用户：下单 / 查单 / 转出 ---------------- */

app.post('/orders', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return notReady(c);
  const body = await c.req.json().catch(() => ({}));
  const amount = Number(body?.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) return fail(c, '能量数量必须是 1–100000 的整数');
  if (cfg.packages.length && !cfg.packages.includes(amount)) {
    return fail(c, `请选择站长设定的套餐：${cfg.packages.join(' / ')} 能量`);
  }
  const points = Math.max(1, Math.floor(amount * cfg.pointsPer100 / 100));
  await ensureTable(c.env);
  const pending: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM nodeloc_energy_orders WHERE user_id = ? AND kind = 'in' AND status = 'pending'"
  ).bind(u.id).first();
  if (Number(pending?.n || 0) >= 5) return fail(c, '待支付订单过多，请先完成或等待 30 分钟自动过期');

  const id = orderId('NLE');
  const t = now();
  const money = cfg.protocol === 'epay'
    ? (amount / cfg.energyPerMoney).toFixed(2) : '';
  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, protocol, money, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?,?,?)`
  ).bind(id, u.id, 'in', amount, points, cfg.protocol, money, t, t).run();

  const r = cfg.protocol === 'epay'
    ? await createEpayOrder(cfg, amount, id, `Noxc 积分兑换 · ${amount} 能量`)
    : await createOrder(cfg, amount, id, `Noxc 积分兑换 · ${amount} 能量`);
  // 官方 /pay/create 不保证返回 trade_no，易支付只要有收银页地址即可建单
  const hasUrl = !!r.data?.payment_url;
  const hasTxn = cfg.protocol === 'epay' || !!r.data?.transaction_id;
  if (!r.ok || !hasUrl || !hasTxn) {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind((r.message || '下单失败').slice(0, 300), now(), id).run();
    return fail(c, r.message || 'NodeLoc 下单失败，请稍后重试', 502);
  }
  await c.env.DB.prepare(
    'UPDATE nodeloc_energy_orders SET transaction_id = ?, payment_url = ?, updated_at = ? WHERE order_id = ?'
  ).bind(String(r.data.transaction_id), String(r.data.payment_url), now(), id).run();
  await audit(c, u.id, 'energy.order.create', id,
    `${amount} 能量 → ${points} 积分（待支付，协议=${cfg.protocol}${money ? '，money=' + money : ''}` +
    `${cfg.protocol === 'epay' ? '，端点=' + cfg.epayEndpoint : ''}）`);
  return ok(c, {
    orderId: id,
    paymentUrl: String(r.data.payment_url),
    amount, points, money,
    expiresIn: 1800,
  });
});

app.post('/orders/:id/check', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (Number(o.user_id) !== Number(u.id) && u.role !== 'admin') return fail(c, '无权操作该订单', 403);
  if (o.status === 'completed') return ok(c, { status: 'completed', order: publicShape(o) });
  /* 发货失败的单不再伪装成「已完成」：给用户明确文案，后台可一键补发。 */
  if (o.status === 'failed') return ok(c, {
    status: 'failed', checked: false,
    message: '付款已确认，但域名尚未开通；订单已标记待补发，请联系站长处理',
    order: publicShape(o),
  });
  if (o.status === 'redeeming') return ok(c, {
    status: 'redeeming', checked: false,
    message: '付款已确认，正在开通域名，请稍后刷新',
    order: publicShape(o),
  });
  if (o.status === 'refunded') return ok(c, {
    status: 'refunded', checked: false,
    message: '该订单已退回 NL，不再补发域名或重复退款',
    order: publicShape(o),
  });
  const r = await settle(c, id);
  const fresh: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  return ok(c, { status: fresh?.status || o.status, checked: r.ok, message: r.message, order: publicShape(fresh || o) });
});

/**
 * 用户自助退款：对已完成的「积分 → 能量」订单，创建一笔「把能量付回应用」的
 * 收银台订单。官方没有「从用户账户收回能量」的接口，所以退款必须由用户本人
 * 在 NodeLoc 收银台把等量能量付回来；服务端查单确认后才原额返还积分。
 * 浏览器跳转/回调都不发货，依旧只认服务端主动查单。
 */
/**
 * 为一笔已完成的「积分 → 能量」订单生成「付回能量」退款单。
 * 用户自助 / 管理员代发 / 管理员批量「全部退回」共用这一条实现，绝不各写一套。
 * 积分返还永远发生在 settle() 查单确认之后，这里只建单、不动积分。
 */
async function createPaybackOrder(c: any, o: any, cfg: any, actorId: number, via: string) {
  await ensureTable(c.env);
  const exist: any = await c.env.DB.prepare(
    `SELECT * FROM nodeloc_energy_orders
     WHERE refund_of = ? AND kind = 'refund' AND status IN ('pending','completed')
     ORDER BY created_at DESC LIMIT 1`
  ).bind(o.order_id).first();
  if (exist) {
    return { created: false, reason: 'exists', orderId: String(exist.order_id),
      status: String(exist.status), paymentUrl: String(exist.payment_url || '') };
  }
  const amount = Number(o.amount);
  const points = Number(o.points);
  const rid = orderId('NLR');
  const ts = now();
  const money = cfg.protocol === 'epay' ? (amount / cfg.energyPerMoney).toFixed(2) : '';
  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, protocol, money, refund_of, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?,?,?,?)`
  ).bind(rid, Number(o.user_id), 'refund', amount, points, cfg.protocol, money, o.order_id, ts, ts).run();

  const desc = `Noxc 兑换退款 · 退回 ${amount} 能量`;
  const r = cfg.protocol === 'epay'
    ? await createEpayOrder(cfg, amount, rid, desc)
    : await createOrder(cfg, amount, rid, desc);
  const hasUrl = !!r.data?.payment_url;
  const hasTxn = cfg.protocol === 'epay' || !!r.data?.transaction_id;
  if (!r.ok || !hasUrl || !hasTxn) {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind((r.message || '创建退款单失败').slice(0, 300), now(), rid).run();
    return { created: false, reason: String(r.message || '创建退款单失败'), orderId: rid };
  }
  await c.env.DB.prepare(
    'UPDATE nodeloc_energy_orders SET transaction_id = ?, payment_url = ?, updated_at = ? WHERE order_id = ?'
  ).bind(String(r.data.transaction_id), String(r.data.payment_url), now(), rid).run();
  await audit(c, actorId, 'energy.refund.request', rid,
    `原单 ${o.order_id} 申请退款（${via}）：需付回 ${amount} 能量，确认后返还 ${points} 积分`);
  invalidateEnergyDebt(Number(o.user_id));
  return { created: true, reason: '', orderId: rid,
    paymentUrl: String(r.data.payment_url), amount, points, money, status: 'pending' };
}

app.post('/orders/:id/refund', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (Number(o.user_id) !== Number(u.id)) return fail(c, '无权操作该订单', 403);
  if (o.kind !== 'out' || o.status !== 'completed') {
    return fail(c, '只有已完成的「积分 → 能量」订单可以申请退款');
  }
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return fail(c, '能量收银台尚未启用，暂时无法退款', 400);

  const r = await createPaybackOrder(c, o, cfg, u.id, '用户自助');
  if (!r.created && r.reason === 'exists') {
    if (r.status === 'completed') return fail(c, '该订单已完成退款');
    return ok(c, { orderId: r.orderId, paymentUrl: r.paymentUrl,
      amount: Number(o.amount), points: Number(o.points), resume: true });
  }
  if (!r.created) return fail(c, r.reason || '创建退款单失败', 502);
  return ok(c, {
    orderId: r.orderId, paymentUrl: r.paymentUrl,
    amount: r.amount, points: r.points, money: r.money, expiresIn: 1800, resume: false,
  });
});

/** 撤销仍卡在 pending 的转出订单：只在「扣过且没回滚过」时补退积分，绝不双退。 */
app.post('/orders/:id/cancel', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (Number(o.user_id) !== Number(u.id)) return fail(c, '无权操作该订单', 403);
  if (o.kind !== 'out' || o.status !== 'pending') return fail(c, '该订单无法撤销');
  const like = `%${id}%`;
  const debited: any = await c.env.DB.prepare(
    "SELECT 1 FROM point_logs WHERE user_id = ? AND reason = 'nodeloc_energy_out' AND detail LIKE ? LIMIT 1"
  ).bind(u.id, like).first().catch(() => null);
  const rolled: any = await c.env.DB.prepare(
    "SELECT 1 FROM point_logs WHERE user_id = ? AND reason = 'nodeloc_energy_rollback' AND detail LIKE ? LIMIT 1"
  ).bind(u.id, like).first().catch(() => null);
  let restored = 0;
  if (debited && !rolled) {
    const g = await applyPointsDelta(c.env.DB, u.id, Number(o.points),
      'nodeloc_energy_out_cancel', `撤销未完成的能量兑换（${id}），补退积分`);
    restored = Number(o.points);
    await audit(c, u.id, 'energy.withdraw.cancel.refund', id,
      `补退 ${restored} 积分（余额 ${g.display}）`);
  }
  await c.env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET status = 'cancelled', detail = ?, updated_at = ? WHERE order_id = ? AND status = 'pending'"
  ).bind(restored ? `已撤销并退回 ${restored} 积分` : '已撤销（积分此前已回滚）', now(), id).run();
  await audit(c, u.id, 'energy.withdraw.cancel', id, '用户撤销待处理的转出订单');
  invalidateEnergyDebt(u.id);
  return ok(c, { orderId: id, restoredPoints: restored, status: 'cancelled' });
});

/* ---------------- 保留域名 · NL（NodeLoc 能量）兑换 ----------------
   系统保留名称原本普通用户不能申请。开启后可在注册页用站长自定义数量的
   NodeLoc 能量「买」下：下单 → 官方收银台付 NL → 服务端验签并主动查单 →
   settle() 里 kind='reserved' 自动开通域名。不扣本站积分、不走人工审核。
   价格判定与 /check 共用 reservedNlPriceOf，页面显示多少就扣多少。   */

/** 公开：当前保留域名 NL 兑换配置（价格表，不含任何凭据）。 */
app.get('/reserved/config', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  const rsv = await reservedNlConfig(c.env);
  return ok(c, {
    /* 合作后缀是独立通道：即使「指定域名 / 指定根域名」都关着，
       只要有开放的合作后缀，NL 收银台也必须可用。 */
    enabled: rsv.anyChannelEnabled && payReady(cfg),
    configEnabled: rsv.anyChannelEnabled,
    partnerChannelEnabled: rsv.partnerChannelEnabled,
    payReady: payReady(cfg),
    defaultPrice: rsv.defaultPrice,
    /** 1 NL 折多少积分（与能量充值同真源，默认 3）；20 NL ≈ 60 积分 */
    pointsPerEnergy: rsv.pointsPerEnergy,
    pointsEquivalentSample: Math.floor(rsv.defaultPrice * rsv.pointsPerEnergy),
    allNames: rsv.allNames,
    exclusive: rsv.exclusive,
    /** ★ 指定根域名：该后缀下所有可用名称按 rootPrice（默认 20 NL）走收银台 */
    rootEnabled: rsv.rootEnabled,
    rootDomain: rsv.rootDomain,
    rootPrice: rsv.rootPrice,
    rootPointsEquivalent: Math.floor(rsv.rootPrice * rsv.pointsPerEnergy),
  });
});

/** 下单：用 NL 兑换一个保留域名。 */
app.post('/reserved/redeem', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const b: any = await c.req.json().catch(() => ({}));
  const v = validateLabel(b.label);
  if (!v.ok) return fail(c, v.error || '子域名名称不合法');
  const label = String(v.label || '').toLowerCase();

  const root = String(b.root || '').trim().toLowerCase().replace(/\.+$/, '') || defaultRoot(c.env);
  /* 合作后缀不在本站 isAllowedRoot 清单里，但必须由 NL 收银台结算 */
  const partnerOk = (await partnerVisibleRoots(c.env)).includes(root);
  if (!isAllowedRoot(c.env, root) && !partnerOk) return fail(c, '该根域名不在可申请列表中');
  const fqdn = `${label}.${root}`;

  /* ★ 不再要求「必须是保留名」：后台价格表写 `abc=20` 就能用 20 NL
     买 abc（≈60 积分，按 1:3）。保留名仍按默认价走，两者共用 nlOfferOf，
     与注册页 /check、普通申请拦截、查单确认完全一致。 */
  const isReservedLabel = (await reservedLabelsOf(c.env)).has(label);
  const taken0: any = await c.env.DB.prepare(
    "SELECT id FROM subdomains WHERE fqdn = ? AND status <> 'rejected'"
  ).bind(fqdn).first().catch(() => null);
  /* 传 root：指定后缀模式下按该后缀的统一价（默认 20 NL ≈ 60 积分）下单，
     与注册页 /check 显示的价格逐字一致，不允许「页面 20、下单 100」。 */
  const offer = await nlOfferOf(c.env, label, isReservedLabel, !taken0, root);
  if (!offer.configEnabled || !offer.enabled || offer.price <= 0) {
    return fail(c, offer.configEnabled
      ? '该域名未开放 NL 兑换（可在后台「指定域名 NL 定价」里添加）'
      : '站点尚未启用 NL 兑换域名');
  }
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return fail(c, 'NodeLoc 能量收银台尚未启用，请等待站长配置支付应用', 400);

  const gate = await applyGate(c.env);
  if (isRootApplyPaused(gate, root) && u.role !== 'admin') {
    return fail(c, rootApplyMessage(root, gate.message), 403);
  }

  await ensureTable(c.env);
  const taken: any = await c.env.DB.prepare(
    "SELECT id, status FROM subdomains WHERE fqdn = ? AND status <> 'rejected'"
  ).bind(fqdn).first();
  if (taken) return fail(c, `${fqdn} 已被占用`, 409);

  const userRow: any = await c.env.DB.prepare('SELECT quota FROM users WHERE id = ?').bind(u.id).first();
  const quota = Number(userRow?.quota ?? 0);
  const used: any = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM subdomains WHERE user_id = ? AND status IN ${QUOTA_STATUSES}`
  ).bind(u.id).first();
  if (quota >= 0 && Number(used?.n || 0) >= quota) {
    return fail(c, `已达上限，每个账号最多持有 ${quota} 个子域名`);
  }
  const rootLimit = await rootRegLimitOf(c.env, root);
  if (u.role !== 'admin' && rootLimit !== null && rootLimit >= 0) {
    const regCount = await userRootRegCount(c.env.DB, u.id, root);
    if (regCount >= rootLimit) {
      return fail(c, `该后缀每人最多注册 ${rootLimit} 次，你已注册 ${regCount} 次`, 403);
    }
  }

  // 幂等：同一用户对同一 fqdn 已有待支付兑换单，直接返回原收银页
  const exist: any = await c.env.DB.prepare(
    `SELECT * FROM nodeloc_energy_orders
     WHERE user_id = ? AND kind = 'reserved' AND target_fqdn = ? AND status = 'pending'
     ORDER BY created_at DESC LIMIT 1`
  ).bind(u.id, fqdn).first();
  if (exist) {
    return ok(c, {
      orderId: String(exist.order_id), paymentUrl: String(exist.payment_url || ''),
      amount: Number(exist.amount), fqdn, resume: true,
    });
  }

  const amount = offer.price;
  const id = orderId('NLRV');
  const ts = now();
  const money = cfg.protocol === 'epay' ? (amount / cfg.energyPerMoney).toFixed(2) : '';
  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, protocol, money,
      target_fqdn, target_label, target_root, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?,?,?,?,?,?)`
  ).bind(id, u.id, 'reserved', amount, 0, cfg.protocol, money,
    fqdn, label, root, ts, ts).run();

  const desc = `Noxc 域名兑换 · ${fqdn} · ${amount} NL（≈${offer.pointsEquivalent} 积分）`;
  const r = cfg.protocol === 'epay'
    ? await createEpayOrder(cfg, amount, id, desc)
    : await createOrder(cfg, amount, id, desc);
  const hasUrl = !!r.data?.payment_url;
  const hasTxn = cfg.protocol === 'epay' || !!r.data?.transaction_id;
  if (!r.ok || !hasUrl || !hasTxn) {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind((r.message || '下单失败').slice(0, 300), now(), id).run();
    return fail(c, r.message || 'NodeLoc 下单失败，请稍后重试', 502);
  }
  await c.env.DB.prepare(
    'UPDATE nodeloc_energy_orders SET transaction_id = ?, payment_url = ?, updated_at = ? WHERE order_id = ?'
  ).bind(String(r.data.transaction_id || ''), String(r.data.payment_url), now(), id).run();
  await audit(c, u.id, 'energy.reserved.order', id,
    `${fqdn} 兑换单：${amount} NL ≈ ${offer.pointsEquivalent} 积分（${offer.source === 'custom' ? '逐名指定' : '默认价'}），待付款`);
  return ok(c, {
    orderId: id, paymentUrl: String(r.data.payment_url),
    amount, fqdn, pointsEquivalent: offer.pointsEquivalent,
    pointsPerEnergy: offer.pointsPerEnergy, priceSource: offer.source,
    expiresIn: 1800, resume: false,
  });
});

/* ---------------- 欠能量闸门：用户唯一的「恢复使用」通道 ----------------
   闸门开启且该账号还有未结清的转出订单时，除 /api/energy/* 外所有功能
   API 都被 middleware/energyDebt.ts 挡成 403。这里三个接口是白名单，必须
   保持可用，否则用户看不到欠款也付不回去。                              */

/** 当前账号的欠款状态（前端全屏遮挡层每次进入页面都读它）。 */
/** 无欠款凭证：服务端确认没欠单时种 5 分钟，前端整页加载就不再打这个接口；
 *  有欠单 / 管理员 / 闸门关闭时立刻清除，保证遮挡层与硬闸门不受 Cookie 影响。
 *  这只是请求节流，真正的权限判定仍在 energyDebtGuard，伪造 Cookie 没用。 */
function setNoDebtCookie(c: any, clear: boolean): void {
  try {
    const secure = new URL(c.req.url).protocol === 'https:' ? 'Secure; ' : '';
    const maxAge = clear ? 0 : 300;
    c.header('Set-Cookie',
      `noxc_nodebt=${clear ? '' : '1'}; Path=/; ${secure}SameSite=Lax; Max-Age=${maxAge}`,
      { append: true });
  } catch { /* 响应头不可写时忽略，不影响债务判定 */ }
}

app.get('/debt', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  await ensureTable(c.env);
  const debt = await getEnergyDebt(c.env, Number(u.id), String(u.role || ''));
  setNoDebtCookie(c, !!debt.blocked);
  return ok(c, debt);
});

/** 为所有欠单生成 / 复用「付回能量」收银台订单，逐单返回可点的链接。 */
app.post('/debt/payback', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  await ensureTable(c.env);
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return fail(c, '能量收银台尚未启用，暂时无法付回，请联系站长', 400);
  const debt = await getEnergyDebt(c.env, Number(u.id), String(u.role || ''));
  const items: any[] = [];
  for (const d of debt.orders) {
    if (d.paybackUrl) {
      items.push({ orderId: d.orderId, amount: d.amount, points: d.points,
        paymentUrl: d.paybackUrl, paybackOrderId: d.paybackOrderId, resume: true });
      continue;
    }
    const o: any = await c.env.DB.prepare(
      'SELECT * FROM nodeloc_energy_orders WHERE order_id = ?'
    ).bind(d.orderId).first();
    if (!o) continue;
    const r = await createPaybackOrder(c, o, cfg, Number(u.id), '欠能量闸门 · 自助付回');
    items.push({
      orderId: d.orderId, amount: d.amount, points: d.points,
      paymentUrl: r.paymentUrl || '', paybackOrderId: r.orderId,
      resume: !r.created && r.reason === 'exists',
      error: r.created || r.reason === 'exists' ? '' : r.reason,
    });
  }
  await audit(c, Number(u.id), 'energy.debt.payback', 'all',
    `欠能量闸门：${debt.totalEnergy} 能量 / ${items.length} 笔，生成付回单 ${items.filter((i) => i.paymentUrl).length} 张`);
  return ok(c, { items, totalEnergy: debt.totalEnergy, totalPoints: debt.totalPoints });
});

/** 用户付回后点「我已付回」：对所有挂着的付回单做服务端查单，返回最新闸门状态。 */
app.post('/debt/check', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  await ensureTable(c.env);
  invalidateEnergyDebt(Number(u.id));
  const { results } = await c.env.DB.prepare(
    `SELECT order_id FROM nodeloc_energy_orders
     WHERE user_id = ? AND kind = 'refund' AND status = 'pending'
     ORDER BY created_at DESC LIMIT 50`
  ).bind(Number(u.id)).all();
  const checked: any[] = [];
  for (const r of (results || [])) {
    const id = String((r as any).order_id);
    const s = await settle(c, id);
    checked.push({ orderId: id, ok: s.ok, message: s.message });
  }
  invalidateEnergyDebt(Number(u.id));
  const debt = await getEnergyDebt(c.env, Number(u.id), String(u.role || ''));
  return ok(c, { checked, debt, unlocked: !debt.blocked });
});

app.get('/orders', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  await ensureTable(c.env);
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM nodeloc_energy_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
  ).bind(u.id).all();
  return ok(c, { items: (results || []).map(publicShape) });
});

/** 积分 → 能量：先扣积分，官方 transfer 失败立即原额回滚。 */
app.post('/withdraw', async (c) => {
  const u = userOf(c);
  if (!u) return loginFirst(c);
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!outReady(cfg)) return fail(c, '积分兑换能量尚未启用，请等待站长配置支付应用', 400);
  // 管理员积分对外是 ♾️，内部是 admin_points 里的 10^23 真实数额：
  // 允许照常兑换成 NodeLoc 能量，扣减与回滚都走 BigInt，接口只回 ♾️。
  const isAdmin = u.role === 'admin';
  const amount = Number((await c.req.json().catch(() => ({})))?.amount);
  if (!Number.isInteger(amount) || amount < cfg.outMin || amount > cfg.outMax) {
    return fail(c, `能量数量必须是 ${cfg.outMin}–${cfg.outMax} 的整数`);
  }
  const b: any = await c.env.DB.prepare(
    'SELECT sub, username FROM oauth_bindings WHERE provider = ? AND user_id = ?'
  ).bind('nodeloc', u.id).first();
  const toId = String(b?.sub || '').trim();
  const toName = String(b?.username || '').trim();
  if (!toId || !toName) return fail(c, '请先在「个人资料」绑定 NodeLoc 账号，转能量需要用户 ID 与用户名同时匹配');

  const points = amount * cfg.outPointsPerEnergy;
  if (isAdmin) {
    const bal = await getAdminPoints(c.env.DB, u.id);
    if (bal < BigInt(points)) return fail(c, '积分不足，无法兑换');
  } else {
    const rules = await pointRules(c.env);
    const before = await ensurePoints(c.env.DB, u.id, rules);
    if (before === UNLIMITED_POINTS) return fail(c, '无限积分账号不参与兑换');
    if (before < points) return fail(c, `积分不足：需要 ${points}，当前 ${before}`);
  }

  await ensureTable(c.env);
  const t = now();
  const id = orderId('NLW');
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const cnt: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM nodeloc_energy_orders WHERE user_id = ? AND kind = 'out' AND created_at >= ?"
  ).bind(u.id, todayStart.getTime()).first();
  if (Number(cnt?.n || 0) >= 5) return fail(c, '今天兑换次数已达上限（5 次），明天再来');
  // 全站每日能量上限：多账号轮着刷也能被一次拦住（0 = 不限）
  if (cfg.outDailyCap > 0) {
    const used: any = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS n FROM nodeloc_energy_orders
       WHERE kind = 'out' AND status IN ('pending','completed','disputed') AND created_at >= ?`
    ).bind(todayStart.getTime()).first();
    const usedN = Number(used?.n || 0);
    if (usedN + amount > cfg.outDailyCap) {
      return fail(c, `全站今日能量兑换额度已用满（${usedN}/${cfg.outDailyCap}），请明天再来或联系站长`);
    }
  }

  await c.env.DB.prepare(
    `INSERT INTO nodeloc_energy_orders
     (order_id, user_id, kind, amount, points, status, to_user_id, to_username, created_at, updated_at)
     VALUES (?,?,?,?,?,'pending',?,?,?,?)`
  ).bind(id, u.id, 'out', amount, points, toId, toName, t, t).run();
  invalidateEnergyDebt(u.id);
  const debit = await applyPointsDelta(c.env.DB, u.id, -points, 'nodeloc_energy_out',
    `积分兑换 ${amount} 能量（${id}，待 NodeLoc 确认）`);

  const r = await transferEnergy(cfg, toId, toName, amount, id);
  if (!r.ok) {
    invalidateEnergyDebt(u.id);
    const back = await applyPointsDelta(c.env.DB, u.id, points, 'nodeloc_energy_rollback',
      `NodeLoc 转账失败回滚（${id}）：${r.message.slice(0, 160)}`);
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind(r.message.slice(0, 300), now(), id).run();
    await audit(c, u.id, 'energy.withdraw.failed', id, `${r.message.slice(0, 200)}；积分已回滚（${back.display}）`);
    return fail(c, `${r.message}（积分已原额退回）`, 502);
  }
  const d = r.data || {};
  await c.env.DB.prepare(
    `UPDATE nodeloc_energy_orders
     SET status = 'completed', transaction_id = ?, fee = ?, total_deduction = ?, paid_at = ?, updated_at = ?
     WHERE order_id = ?`
  ).bind(
    String(d.transaction_id || ''), Number(d.fee ?? 0) || 0,
    Number(d.total_deduction ?? 0) || 0, now(), now(), id,
  ).run();
  await audit(c, u.id, 'energy.withdraw', id,
    `-${points} 积分 → ${amount} 能量给 ${toName}(${toId})（余额 ${debit.display}）`);
  return ok(c, {
    orderId: id, amount, points,
    // 管理员永不回传 10^23 裸数，只给 ♾️；普通用户仍是数字
    balance: debit.unlimited ? ADMIN_POINTS_LABEL : Number(debit.display),
    balanceLabel: debit.display,
    fee: Number(d.fee ?? 0) || 0,
    totalDeduction: Number(d.total_deduction ?? 0) || 0,
    toUsername: toName,
  });
});

/* ---------------- 管理端：配置 / 订单 / 补单 / 退款 ---------------- */

admin.get('/config', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  await ensureTable(c.env);
  const s: any = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN kind = 'in' AND status = 'completed' THEN amount ELSE 0 END) AS energyIn,
            SUM(CASE WHEN kind = 'in' AND status = 'completed' THEN points ELSE 0 END) AS pointsIn,
            SUM(CASE WHEN kind = 'out' AND status = 'completed' THEN amount ELSE 0 END) AS energyOut
     FROM nodeloc_energy_orders`
  ).first().catch(() => ({}));
  const nativeReadyHint = (c: any) => !!c.appId && !!c.token;
  const epayPidHint = (c: any) => !!c.epayPid && !!c.epayKey;
  // 应用详情里两套凭据同时给出，用户最容易困惑「商户号和密钥到底要不要填」。
  // 这里直接按当前协议算出：哪些会读、哪些被忽略、还缺哪几项。
  const missingCredentials: string[] = [];
  if (cfg.protocol === 'epay') {
    if (!cfg.epayPid) missingCredentials.push('epayPid');
    if (!cfg.epayKey) missingCredentials.push('epayKey');
  } else {
    if (!cfg.appId) missingCredentials.push('appId');
    if (!cfg.token) missingCredentials.push('token');
  }
  const credentialHint = cfg.protocol === 'epay'
    ? (missingCredentials.length
        ? `易支付还缺：${missingCredentials.map((k) => k === 'epayPid' ? '商户号' : '密钥（应用详情点「显示」或「复制」拿明文）').join('、')}`
        : '商户号 + 密钥已齐，勾「启用收银台」即可')
    : (missingCredentials.length
        ? `原生还缺：${missingCredentials.map((k) => k === 'appId' ? '应用编号 pay_' : '令牌 tk_').join('、')}`
        : '应用编号 + 令牌已齐，勾「启用收银台」即可');

  return ok(c, {
    protocol: cfg.protocol,
    protocolMode: cfg.protocolMode,
    effectiveProtocol: cfg.protocol,
    signType: cfg.signType,
    epayEndpoint: cfg.epayEndpoint,
    enabled: cfg.enabled,
    emergencyStop: cfg.emergencyStop,
    outDailyCap: cfg.outDailyCap,
    debtGate: await energyDebtGateEnabled(c.env),
    activeCredentials: cfg.protocol === 'epay' ? ['epayPid', 'epayKey'] : ['appId', 'token'],
    ignoredCredentials: cfg.protocol === 'epay'
      ? ['appId', 'token（仅「积分→能量」转出使用）', 'epayEndpoint（转出不用）']
      : ['epayPid', 'epayKey', 'platformPublicKey', 'epayEndpoint', 'signType'],
    missingCredentials,
    credentialHint,
    emergencyStop: cfg.emergencyStop,
    outDailyCap: cfg.outDailyCap,
    // 四个凭据的「填了/没填」状态，前端主区四个框直接用
    fourCredentials: {
      epayPid: !!cfg.epayPid,
      epayKey: !!cfg.epayKey,
      appId: !!cfg.appId,
      token: !!cfg.token,
    },
    fourCredentialsHint: cfg.protocolMode === 'auto'
      ? (nativeReadyHint(cfg)
          ? '已填 pay_ 编号 + tk_ 令牌 → 自动使用原生接口（另一组填了也不用管）'
          : (epayPidHint(cfg)
              ? '已填商户号 + 密钥 → 自动使用易支付兼容'
              : '四个框至少填齐一组凭据，其余参数已配好默认值'))
      : `已手动固定为${cfg.protocol === 'epay' ? '易支付兼容' : '原生接口'}`,
    advancedDefaults: {
      epayEndpoint: cfg.epayEndpoint,
      signType: cfg.signType,
      energyPerMoney: cfg.energyPerMoney,
      pointsPer100: cfg.pointsPer100,
    },
    outEnabled: cfg.outEnabled,
    appId: cfg.appId,
    epayPid: cfg.epayPid,
    epayKeySet: !!cfg.epayKey,
    epayKeyMasked: maskToken(cfg.epayKey),
    platformPublicKeySet: !!cfg.platformPublicKey,
    platformPublicKey: cfg.platformPublicKey,
    energyPerMoney: cfg.energyPerMoney,
    tokenSet: !!cfg.token,
    tokenMasked: maskToken(cfg.token),
    pointsPer100: cfg.pointsPer100,
    outPointsPerEnergy: cfg.outPointsPerEnergy,
    outMin: cfg.outMin,
    outMax: cfg.outMax,
    packages: cfg.packages.join(','),
    callbackUrl: cfg.callbackUrl,
    notifyUrl: cfg.notifyUrl,
    notifyUrlExplicit: !cfg.notifyAuto,
    callbackUrlExplicit: !cfg.callbackAuto,
    callbackPath: '/api/energy/callback',
    notifyPath: NL_PAY_NOTIFY_PATH,
    // 官方「新建收款应用」表单只有一个「回调地址」输入框。
    // 建议按协议填，但 /callback 与 /notify 两端现在都兼容易支付通知，
    // 已经登记成 /callback 的应用不用回去改也能正常收款。
    setupCallbackUrl: cfg.protocol === 'epay' ? cfg.notifyUrl : cfg.callbackUrl,
    callbackCompatible: true,
    ready: payReady(cfg),
    outReady: outReady(cfg),
    stats: {
      total: Number(s?.total || 0),
      energyIn: Number(s?.energyIn || 0),
      pointsIn: Number(s?.pointsIn || 0),
      energyOut: Number(s?.energyOut || 0),
    },
  });
});

/* 按官方文档 /pay/close：用订单号关闭待付款订单，避免 pending 越积越多。 */
admin.post('/orders/:id/close', async (c) => {
  const b: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?')
    .bind(c.req.param('id')).first().catch(() => null);
  if (!b) return fail(c, '订单不存在', 404);
  if (b.status !== 'pending') return fail(c, '只有待付款订单可以关闭');
  const cfg = await nlPayConfig(c.env, c.req.url);
  if ((b.protocol || cfg.protocol) !== 'epay') return fail(c, '原生接口订单会自动过期，无需手动关闭');
  const r = await closeEpayOrder(cfg, String(b.order_id), String(b.transaction_id || ''));
  if (!r.ok) return fail(c, r.message, 502);
  await c.env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET status = 'expired', detail = ?, updated_at = ? WHERE order_id = ? AND status = 'pending'"
  ).bind('管理员通过 /pay/close 关闭', now(), b.order_id).run();
  await audit(c, userOf(c)?.id ?? null, 'energy.order.close', b.order_id, '关闭待付款订单');
  return ok(c, { status: 'expired' });
});

/* 按官方文档 /merchant/info：查询商户信息，用于核对应用币种与汇率配置。 */
admin.get('/merchant-info', async (c) => {
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (cfg.protocol !== 'epay' || !cfg.epayPid || !cfg.epayKey) {
    return fail(c, '请先切换到易支付兼容协议并填好商户号与密钥');
  }
  const r = await queryMerchantInfo(cfg);
  if (!r.ok) return fail(c, r.message, 502);
  return ok(c, { info: r.data });
});

admin.post('/config', async (c) => {
  const u = userOf(c);
  const b = await c.req.json().catch(() => ({}));
  const set = async (k: string, v: unknown) => {
    await c.env.DB.prepare(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(k, String(v ?? '')).run();
  };
  if (b.enabled !== undefined) await set('nl_pay_enabled', b.enabled ? '1' : '0');
  if (b.outEnabled !== undefined) await set('nl_pay_out_enabled', b.outEnabled ? '1' : '0');
  // 站长明确重新启用转出 = 解除紧急熔断（一次点击即可恢复，不用碰数据库）
  if (b.outEnabled === true) await set('nl_pay_emergency_stop', '0');
  if (b.emergencyStop !== undefined) await set('nl_pay_emergency_stop', b.emergencyStop ? '1' : '0');
  if (b.outDailyCap !== undefined) await set('nl_pay_out_daily_cap', String(
    Math.max(0, Math.min(10000000, Math.floor(Number(b.outDailyCap) || 0)))));
  if (b.debtGate !== undefined) await set(ENERGY_DEBT_GATE_KEY, b.debtGate ? '1' : '0');
  if (b.protocol !== undefined) await set('nl_pay_protocol',
    b.protocol === 'epay' ? 'epay' : b.protocol === 'native' ? 'native' : 'auto');
  if (b.signType !== undefined) await set('nl_pay_sign_type', b.signType === 'RSA' ? 'RSA' : 'MD5');
  if (b.epayEndpoint !== undefined) await set('nl_pay_epay_endpoint',
    ['create', 'submit', 'mapi'].includes(String(b.epayEndpoint)) ? String(b.epayEndpoint) : 'create');
  if (b.appId !== undefined) await set('nl_pay_app_id', String(b.appId).trim().slice(0, 120));
  if (b.token !== undefined && String(b.token).trim()) await set('nl_pay_token', String(b.token).trim().slice(0, 300));
  if (b.clearToken) await set('nl_pay_token', '');
  if (b.epayPid !== undefined) await set('nl_pay_epay_pid', String(b.epayPid).trim().slice(0, 120));
  if (b.epayKey !== undefined && String(b.epayKey).trim()) await set('nl_pay_epay_key', String(b.epayKey).trim().slice(0, 4000));
  if (b.clearEpayKey) await set('nl_pay_epay_key', '');
  if (b.platformPublicKey !== undefined) await set('nl_pay_platform_public_key', String(b.platformPublicKey).trim().slice(0, 4000));
  if (b.energyPerMoney !== undefined) {
    const n = Number(b.energyPerMoney);
    if (Number.isFinite(n)) await set('nl_pay_energy_per_money', Math.min(1000000, Math.max(1, Math.floor(n))));
  }
  if (b.notifyUrl !== undefined) {
    const v = String(b.notifyUrl).trim();
    if (v && !/^https:\/\//i.test(v)) return fail(c, '异步通知地址必须是 https:// 开头');
    await set('nl_pay_notify_url', v.slice(0, 300));
  }
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : d;
  };
  if (b.pointsPer100 !== undefined) await set('nl_pay_points_per_100', num(b.pointsPer100, NL_PAY_DEFAULTS.pointsPer100, 1, 100000));
  if (b.outPointsPerEnergy !== undefined) await set('nl_pay_out_points_per_energy', num(b.outPointsPerEnergy, NL_PAY_DEFAULTS.outPointsPerEnergy, 1, 100000));
  if (b.outMin !== undefined) await set('nl_pay_out_min_energy', num(b.outMin, NL_PAY_DEFAULTS.outMin, 1, 100000));
  if (b.outMax !== undefined) await set('nl_pay_out_max_energy', num(b.outMax, NL_PAY_DEFAULTS.outMax, 1, 100000));
  if (b.packages !== undefined) {
    const list = String(b.packages).split(',').map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 100000);
    await set('nl_pay_packages', Array.from(new Set(list)).slice(0, 12).join(','));
  }
  if (b.callbackUrl !== undefined) {
    const v = String(b.callbackUrl).trim();
    if (v && !/^https:\/\//i.test(v)) return fail(c, '回调地址必须是 https:// 开头');
    await set('nl_pay_callback_url', v.slice(0, 300));
  }
  // 写操作立刻失效配置缓存：保存即生效，不用等 30 秒、不用重新部署
  invalidateSettings();
  clearEnergyDebtCache();
  const cfg = await nlPayConfig(c.env, c.req.url);
  await audit(c, u?.id, 'admin.energy.config', 'site',
    `protocol=${cfg.protocolMode}→${cfg.protocol}/${cfg.signType} enabled=${cfg.enabled ? 1 : 0} out=${cfg.outEnabled ? 1 : 0} ` +
    `app=${cfg.appId || '(空)'} token=${cfg.token ? '已配置' : '未配置'} ` +
    `pid=${cfg.epayPid || '(空)'} key=${cfg.epayKey ? '已配置' : '未配置'}`);
  const stillMissing = cfg.protocol === 'epay'
    ? [!cfg.epayPid && 'epayPid', !cfg.epayKey && 'epayKey'].filter(Boolean)
    : [!cfg.appId && 'appId', !cfg.token && 'token'].filter(Boolean);
  return ok(c, {
    ready: payReady(cfg), outReady: outReady(cfg), tokenMasked: maskToken(cfg.token),
    missingCredentials: stillMissing, credentialReady: stillMissing.length === 0,
  });
});

/** 该域名兑换单的目标 fqdn 是否已经真的开通（approved/pending 都算）。 */
async function reservedDelivered(env: any, o: any): Promise<boolean> {
  const fqdn = String(o?.target_fqdn || '').trim().toLowerCase();
  if (!fqdn) return false;
  const row: any = await env.DB.prepare(
    "SELECT id FROM subdomains WHERE fqdn = ? AND status <> 'rejected' LIMIT 1"
  ).bind(fqdn).first().catch(() => null);
  return !!row;
}

admin.get('/orders', async (c) => {
  await ensureTable(c.env);
  const status = String(c.req.query('status') || '').trim();
  const userId = Number(c.req.query('userId') || 0);
  let sql = 'SELECT * FROM nodeloc_energy_orders';
  const where: string[] = [];
  const args: any[] = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (userId) { where.push('user_id = ?'); args.push(userId); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY created_at DESC LIMIT 100';
  const { results } = await c.env.DB.prepare(sql).bind(...args).all();
  const rows: any[] = results || [];
  /* 后台一眼看出「钱扣了但域名没开」：批量查一次 subdomains，不逐单打 D1。 */
  const fqdns = rows.filter((o) => o.kind === 'reserved' && o.target_fqdn)
    .map((o) => String(o.target_fqdn).toLowerCase());
  const delivered = new Set<string>();
  if (fqdns.length) {
    const marks = fqdns.map(() => '?').join(',');
    const got: any = await c.env.DB.prepare(
      `SELECT fqdn FROM subdomains WHERE status <> 'rejected' AND fqdn IN (${marks})`
    ).bind(...fqdns).all().catch(() => ({ results: [] }));
    for (const x of got.results || []) delivered.add(String((x as any).fqdn).toLowerCase());
  }
  return ok(c, {
    items: rows.map((o) => ({ ...publicShape(o),
      delivered: o.kind === 'reserved' && !!o.target_fqdn
        ? delivered.has(String(o.target_fqdn).toLowerCase()) : false })),
  });
});

/** 卡单诊断：付款已确认、域名没开、且还没退回 NL 的域名兑换单。
 *  工单里「被吞了 50 能量」「支付完成域名没注册成功」就是这一批。
 *  已退回 NL 的按站长口径直接排除，不再补发、不再退款。 */
admin.get('/orders/stuck', async (c) => {
  await ensureTable(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM nodeloc_energy_orders
     WHERE kind = 'reserved' AND status IN ('completed','failed','redeeming')
     ORDER BY created_at DESC LIMIT 200`
  ).all();
  const items: any[] = [];
  for (const o of results || []) {
    if (hasRefundGuard(o)) continue;
    if (await reservedDelivered(c.env, o)) continue;
    const u: any = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?')
      .bind(Number((o as any).user_id)).first().catch(() => null);
    items.push({ ...publicShape(o), delivered: false,
      email: String(u?.email || ''), refundGuard: false });
  }
  return ok(c, { items, count: items.length,
    note: '已排除「此前已退回 NL」与「域名已开通」的订单；这批可直接补发域名' });
});

admin.post('/orders/:id/check', async (c) => {
  const r = await settle(c, c.req.param('id'));
  await audit(c, userOf(c)?.id, 'admin.energy.check', c.req.param('id'), r.message);
  return ok(c, { ok: r.ok, duplicate: !!r.duplicate, message: r.message });
});

/** 全额退款：官方只支持全额；已入账积分做负向调整（余额不足时归零）。 */
/** 一键止血：把紧急熔断写回 1，转出立刻关闭，且不删原有开关值。 */
async function emergencyStopOut(env: any) {
  await env.DB.prepare(
    "INSERT INTO settings(key, value) VALUES ('nl_pay_emergency_stop', '1') " +
    "ON CONFLICT(key) DO UPDATE SET value = '1'"
  ).run();
  invalidateSettings();
}

/**
 * 「我要全部退回」：管理员批量处理已把能量转出去的订单。
 *
 * 硬限制（必须在返回里说清）：NodeLoc 原生接口只有「应用主余额 → 用户」的
 * transfer 和「收款订单全额退款」，**没有从用户账户反向扣回能量的接口**。
 * 已经转入对方账户的能量，本站无法单方面收回；只能
 *   · payback：给每笔生成「付回等量能量」的收银台订单，对方付回后
 *     服务端查单确认 → 能量回应用余额 + 积分原额返还用户；
 *   · dispute：标记争议冻结积分，导出清单让站长去 NodeLoc 交涉追回。
 *
 * 两种模式都先止血（关闭转出），避免边退边被继续拿走。
 */
admin.post('/orders/batch-refund', async (c) => {
  const b: any = await c.req.json().catch(() => ({}));
  const mode = ['pause', 'payback', 'dispute'].includes(String(b.mode)) ? String(b.mode) : 'pause';
  const reason = String(b.reason || '').trim().slice(0, 200) || '管理员一键全部退回';
  const limit = Math.max(1, Math.min(200, Math.floor(Number(b.limit) || 200)));
  await ensureTable(c.env);
  await emergencyStopOut(c.env);

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM nodeloc_energy_orders
     WHERE kind = 'out' AND status IN ('completed','disputed')
     ORDER BY created_at DESC LIMIT ?`
  ).bind(limit).all();
  const rows: any[] = results || [];
  const out = {
    mode, closedOut: true, scanned: rows.length,
    paybackCreated: 0, paybackExisting: 0, paybackFailed: 0,
    disputed: 0, totalEnergy: 0, totalPoints: 0,
    items: [] as any[],
    note: '',
  };
  for (const o of rows) {
    out.totalEnergy += Number(o.amount);
    out.totalPoints += Number(o.points);
    invalidateEnergyDebt(Number(o.user_id));
  }

  if (mode === 'dispute') {
    for (const o of rows) {
      if (o.status === 'disputed') continue;
      const upd = await c.env.DB.prepare(
        `UPDATE nodeloc_energy_orders SET status = 'disputed', detail = ?, updated_at = ?
         WHERE order_id = ? AND status = 'completed'`
      ).bind(`争议冻结（${reason}）：积分暂不返还，能量待站长向 NodeLoc 追回`, now(), o.order_id).run();
      if (Number(upd.meta?.changes ?? 1) > 0) out.disputed++;
      out.items.push({
        orderId: String(o.order_id), userId: Number(o.user_id),
        amount: Number(o.amount), points: Number(o.points),
        transactionId: String(o.transaction_id || ''), toUsername: String(o.to_username || ''),
        createdAt: Number(o.created_at),
      });
    }
    out.note = '已标记争议并冻结积分（不返还）。能量已转入对方 NodeLoc 账户，本站无法单方面扣回，请拿此清单向 NodeLoc 交涉；追回后在订单行点「确认已追回」即可返还积分。';
  } else if (mode === 'payback') {
    const cfg = await nlPayConfig(c.env, c.req.url);
    if (!payReady(cfg)) {
      return fail(c, '能量收银台未配置好，无法生成付回订单；已先关闭转出止血', 400);
    }
    // 顺序调用（官方 60 次/分限流），单笔失败不中断其余订单
    for (const o of rows) {
      const r = await createPaybackOrder(c, o, cfg, Number(userOf(c)?.id || 0), `管理员批量退回 · ${reason}`);
      if (r.created) out.paybackCreated++;
      else if (r.reason === 'exists') out.paybackExisting++;
      else out.paybackFailed++;
      out.items.push({ orderId: String(o.order_id), userId: Number(o.user_id),
        amount: Number(o.amount), points: Number(o.points),
        paybackOrderId: r.orderId, paybackStatus: r.created ? 'pending' : r.reason });
    }
    out.note = `已生成 ${out.paybackCreated} 张「付回能量」收银台订单（${out.paybackExisting} 张已存在、${out.paybackFailed} 张失败可重试）。积分只在对方付回能量、服务端查单确认后才原额返还；对方不付回则积分不会退，能量也不会凭空变回来。`;
  } else {
    out.note = '已紧急关闭「积分 → 能量」转出，订单未改动。要恢复：在上方重新勾「启用积分 → NodeLoc 能量转出」并保存即可。';
  }

  await audit(c, Number(userOf(c)?.id || 0), `energy.batch.${mode}`, 'all',
    `${reason}：扫描 ${out.scanned} 单 / ${out.totalEnergy} 能量，` +
    `付回单 +${out.paybackCreated}、争议 ${out.disputed}、失败 ${out.paybackFailed}；转出已熔断`);
  return ok(c, out);
});

/** 站长通过 NodeLoc 线下追回能量后，确认一笔争议单：返还积分、标记已退款。 */
/** 一键补发域名：把付款已确认但发货失败/旧版卡死的单重放一次发货链路。
 *  刻意复用 settle()（钱已由服务端查单确认，重放不会再扣款），
 *  不重新实现一遍注册逻辑，避免两套发货口径漂移。
 *  「已退回 NL」的单按站长要求直接拒绝：不补发、不退款。 */
admin.post('/orders/:id/replay', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (String(o.kind) !== 'reserved') return fail(c, '只有域名兑换订单可以补发域名');
  if (hasRefundGuard(o)) return fail(c, '该订单此前已退回 NL，按站长要求不再补发、不再退款');
  if (!['failed', 'completed', 'redeeming'].includes(String(o.status))) {
    return fail(c, '仅「已付款但域名未开通」的订单可以补发');
  }
  if (await reservedDelivered(c.env, o)) return fail(c, '域名已开通，无需补发');
  const upd = await c.env.DB.prepare(
    `UPDATE nodeloc_energy_orders SET status = 'pending', detail = ?, updated_at = ?
     WHERE order_id = ? AND status IN ('failed','completed','redeeming')`
  ).bind(`站长发起补发（原状态 ${o.status}，金额 ${Number(o.amount)} NL 未变）`, now(), id).run();
  if (Number(upd.meta?.changes ?? 1) === 0) return fail(c, '订单状态已变化，请刷新后再试', 409);
  let r: any;
  try { r = await settle(c, id); }
  catch (e: any) {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind(`补发异常：${String(e?.message || e).slice(0, 180)}`, now(), id).run();
    return fail(c, '补发失败，订单已恢复为待补发状态', 502);
  }
  const fresh: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (String(fresh?.status) === 'pending') {
    await c.env.DB.prepare(
      "UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ? WHERE order_id = ?"
    ).bind('补发时查单未完成，订单恢复为待补发状态', now(), id).run();
  }
  await audit(c, Number(userOf(c)?.id || 0), 'energy.reserved.replay', id,
    `${String(o.target_fqdn)} 补发：${r.ok ? '成功' : '未成功'} ${String(r.message || '').slice(0, 160)}`);
  return ok(c, { ok: !!r.ok, message: r.message,
    status: (await c.env.DB.prepare('SELECT status FROM nodeloc_energy_orders WHERE order_id = ?')
      .bind(id).first() as any)?.status || 'failed',
    orderId: id, fqdn: String(o.target_fqdn || '') });
});

/** 站长已在 NodeLoc 线下把 NL 退回用户：打上幂等标记，之后任何路径
 *  （自动退款 / 手动退款 / 补发域名）都不再动这笔单。 */
admin.post('/orders/:id/mark-refunded', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (hasRefundGuard(o)) return fail(c, '该订单已标记过「已退回 NL」，不重复标记');
  if (String(o.kind) !== 'reserved') return fail(c, '只有域名兑换订单需要标记人工退回');
  await c.env.DB.prepare(
    'UPDATE nodeloc_energy_orders SET status = ?, detail = ?, updated_at = ? WHERE order_id = ?'
  ).bind('refunded',
    `站长已人工退回 ${Number(o.amount)} NL，不再补发、不再退款 [refund:manual]`,
    now(), id).run();
  await audit(c, Number(userOf(c)?.id || 0), 'energy.reserved.manual_refund', id,
    `标记人工退回 ${Number(o.amount)} NL：${String(o.target_fqdn || '')}`);
  return ok(c, { orderId: id, amount: Number(o.amount),
    message: '已标记「已退回 NL」，该单后续不会补发域名或重复退款' });
});

admin.post('/orders/:id/payback', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (o.kind !== 'out' || !['completed', 'disputed'].includes(String(o.status))) {
    return fail(c, '只有已完成或争议中的转出订单可以代发退回');
  }
  const cfg = await nlPayConfig(c.env, c.req.url);
  if (!payReady(cfg)) return fail(c, '能量收银台未配置好，无法生成付回订单', 400);
  const r = await createPaybackOrder(c, o, cfg, Number(userOf(c)?.id || 0), '管理员代发');
  if (!r.created && r.reason === 'exists') {
    return ok(c, { orderId: r.orderId, paymentUrl: r.paymentUrl,
      amount: Number(o.amount), points: Number(o.points), resume: true });
  }
  if (!r.created) return fail(c, r.reason || '创建退款单失败', 502);
  return ok(c, { orderId: r.orderId, paymentUrl: r.paymentUrl,
    amount: r.amount, points: r.points, resume: false });
});

admin.post('/orders/:id/force', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  if (o.kind !== 'out' || !['completed', 'disputed'].includes(String(o.status))) {
    return fail(c, '只有已完成或争议中的转出订单可以确认追回');
  }
  // 若还挂着未完成的付回单，先关掉，避免之后查单又重复返还积分
  await c.env.DB.prepare(
    `UPDATE nodeloc_energy_orders SET status = 'failed', detail = ?, updated_at = ?
     WHERE refund_of = ? AND kind = 'refund' AND status = 'pending'`
  ).bind('站长已线下追回能量，付回单关闭', now(), id).run();
  const upd = await c.env.DB.prepare(
    `UPDATE nodeloc_energy_orders SET status = 'refunded', detail = ?, updated_at = ?
     WHERE order_id = ? AND status IN ('completed','disputed')`
  ).bind('站长确认能量已追回，积分原额返还', now(), id).run();
  if (Number(upd.meta?.changes ?? 1) === 0) return fail(c, '订单状态已变化，请刷新后再试', 409);
  const g = await applyPointsDelta(c.env.DB, Number(o.user_id), Number(o.points),
    'nodeloc_energy_out_refund', `站长确认追回 ${Number(o.amount)} 能量 → +${Number(o.points)} 积分（${id}）`);
  invalidateEnergyDebt(Number(o.user_id));
  await audit(c, Number(userOf(c)?.id || 0), 'energy.force.refund', id,
    `确认线下追回 ${Number(o.amount)} 能量，返还 ${Number(o.points)} 积分（余额 ${g.display}）`);
  return ok(c, { orderId: id, restoredPoints: Number(o.points), balanceLabel: g.display });
});

admin.post('/orders/:id/refund', async (c) => {
  const id = c.req.param('id');
  await ensureTable(c.env);
  const o: any = await c.env.DB.prepare('SELECT * FROM nodeloc_energy_orders WHERE order_id = ?').bind(id).first();
  if (!o) return fail(c, '订单不存在', 404);
  // 官方 /pay/create 不保证返回 trade_no；易支付订单靠 out_trade_no 退款
  const epayOrder = (o.protocol || 'native') === 'epay';
  /* ★ 域名兑换单也允许退款（旧版只放行 kind='in'，卡单根本退不了，
     站长只能去 NodeLoc 手工退）。但四道护栏一条都不能少： */
  if (o.kind !== 'in' && o.kind !== 'reserved') {
    return fail(c, '只有能量充值单与域名兑换单可以退款');
  }
  if (hasRefundGuard(o)) {
    return fail(c, '该订单此前已退回 NL（含人工退回），按站长要求不重复退款');
  }
  if (!['completed', 'failed'].includes(String(o.status)) || (!epayOrder && !o.transaction_id)) {
    return fail(c, '只有付款已确认且尚未退款的订单可以退款');
  }
  /* 域名已经开通就不该既拿域名又拿回钱：先处理域名，再谈退款。 */
  if (o.kind === 'reserved' && await reservedDelivered(c.env, o)) {
    return fail(c, '域名已开通，不能重复退款；如确需退款请先处理域名');
  }
  const cfg = await nlPayConfig(c.env, c.req.url);
  const r = (o.protocol || cfg.protocol) === 'epay'
    ? await refundEpayOrder(cfg, String(o.transaction_id || o.order_id),
        String(o.money || (Number(o.amount) / cfg.energyPerMoney).toFixed(2)),
        !!o.transaction_id)
    : await refundOrder(cfg, String(o.transaction_id), Number(o.amount));
  if (!r.ok) return fail(c, r.message, 502);
  /* reserved 单 points=0，别写一条 0 积分流水污染账本。 */
  let after: any = null;
  if (Number(o.points) > 0) {
    after = await addPoints(c.env.DB, Number(o.user_id), -Number(o.points),
      'nodeloc_energy_refund', `NodeLoc 订单退款回滚 -${Number(o.points)} 积分（${id}）`);
  }
  await c.env.DB.prepare(
    "UPDATE nodeloc_energy_orders SET status = 'refunded', detail = ?, updated_at = ? WHERE order_id = ?"
  ).bind(`已全额退款 ${Number(o.amount)} NL，能量原路退回付款人 [refund:done]`, now(), id).run();
  await audit(c, userOf(c)?.id, 'admin.energy.refund', id,
    `退款 ${Number(o.amount)} 能量（kind=${o.kind}），回滚 ${Number(o.points)} 积分`);
  return ok(c, { orderId: id, refundedEnergy: Number(o.amount),
    rolledBackPoints: Number(o.points), balance: after });
});

export const energyRoutes = app;
export const energyAdminRoutes = admin;
export default app;
