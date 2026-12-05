import { useEffect, useState } from 'react';
import {
  api, refreshRuntime, cleanupPage, mountShell, authProbe, readUserCache, toast,
} from '../lib/runtime';

/**
 * NodeLoc 能量兑换 · 网页独立页 /energy（和 /docs 一样可直接打开 / 刷新 / 外链）
 *
 * 方向一：NodeLoc 能量 → 本站积分（官方支付收银台）
 * 方向二：本站积分 → NodeLoc 能量（官方 transfer，需绑定 NodeLoc）
 *
 * 安全口径与后端一致：回调只验签、由服务端主动查单后幂等入账；
 * 页面上的「检查支付」是用户关掉浏览器后的兜底入口，不是到账依据。
 */

type Config = {
  enabled: boolean; outEnabled: boolean; packages: number[];
  protocol: string; signType: string; energyPerMoney: number;
  pointsPer100: number; outPointsPerEnergy: number; outMin: number; outMax: number;
  callbackUrl: string; appId: string; origin: string; loggedIn: boolean;
  balanceLabel: string; emergencyStop: boolean; outDailyCap: number;
  bound: { userId: string; username: string } | null;
};

type Order = {
  orderId: string; kind: string; amount: number; points: number; status: string;
  toUsername: string; fee: number | null; totalDeduction: number | null;
  detail: string; createdAt: number; paidAt: number | null; refundOf: string;
  targetFqdn: string;
};

const fmt = (t: number | null) => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—';
const statusLabel: Record<string, string> = {
  pending: '待支付 / 处理中', completed: '已完成', failed: '失败', refunded: '已退款',
  cancelled: '已撤销',
};

export function EnergyCard() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState(false);
  const [pkg, setPkg] = useState<number>(0);
  const [outAmount, setOutAmount] = useState<string>('');
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);

  const load = async () => {
    try {
      const c = await api.get('/api/energy/config');
      setCfg(c);
      setPkg((p) => (c.packages || []).includes(p) ? p : (c.packages?.[0] || 0));
    } catch (e: any) { setMsg({ text: e?.message || '配置载入失败', err: true }); }
    try {
      const d = await api.get('/api/energy/orders');
      setOrders(d.items || []);
    } catch { setOrders([]); }
  };

  useEffect(() => {
    void load();
    // 从 NodeLoc 收银台回来：URL 带 order= 就主动查一次单（服务端确认后才入账）
    const q = new URLSearchParams(location.search);
    const id = q.get('order');
    const state = q.get('state');
    if (id) {
      const hint = q.get('msg');
      setMsg({ text: hint || (state === 'ok' ? '支付已完成，正在核对订单…' : '正在核对订单状态…'), err: false });
      void check(id, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = async (id: string, silent = false) => {
    try {
      const d = await api.post(`/api/energy/orders/${encodeURIComponent(id)}/check`, {});
      setMsg({ text: d.message || (d.status === 'completed' ? '兑换成功，积分已入账' : '订单尚未完成'), err: false });
      if (!silent) toast(d.status === 'completed' ? '积分已入账' : d.message || '已检查');
    } catch (e: any) {
      setMsg({ text: e?.message || '检查失败', err: true });
    }
    await load();
  };

  const create = async () => {
    if (!cfg?.enabled || !pkg) return;
    setBusy(true); setMsg(null);
    try {
      const d = await api.post('/api/energy/orders', { amount: pkg });
      setMsg({ text: `订单 ${d.orderId} 已创建，正在前往 NodeLoc 收银台…`, err: false });
      window.location.href = d.paymentUrl;
      return;
    } catch (e: any) {
      setMsg({ text: e?.message || '下单失败', err: true });
    } finally { setBusy(false); }
  };

  const withdraw = async () => {
    const amount = Number(outAmount);
    if (!Number.isInteger(amount) || amount <= 0) { setMsg({ text: '请填写整数能量数量', err: true }); return; }
    setBusy(true); setMsg(null);
    try {
      const d = await api.post('/api/energy/withdraw', { amount });
      setMsg({ text: `已向 ${d.toUsername} 转出 ${d.amount} 能量，扣除 ${d.points} 积分；余额 ${d.balanceLabel || d.balance}`, err: false });
      setOutAmount('');
      await load();
    } catch (e: any) {
      setMsg({ text: e?.message || '兑换失败', err: true });
    } finally { setBusy(false); }
  };

  /** 已完成的「积分 → 能量」订单：用户自己发起退款 —— 在 NodeLoc 收银台把等量
   *  能量付回应用，服务端查单确认后才原额返还积分（官方没有反向扣能量接口）。 */
  const refundOut = async (id: string) => {
    setBusy(true); setMsg(null);
    try {
      const d = await api.post(`/api/energy/orders/${encodeURIComponent(id)}/refund`, {});
      setMsg({ text: `退款单 ${d.orderId} 已创建，请在 NodeLoc 收银台付回 ${d.amount} 能量；确认后返还 ${d.points} 积分…`, err: false });
      if (d.paymentUrl) { window.location.href = d.paymentUrl; return; }
    } catch (e: any) {
      setMsg({ text: e?.message || '退款申请失败', err: true });
    } finally { setBusy(false); }
  };

  /** 卡在 pending 的转出订单：撤销并安全退回积分（已回滚过的不会重复退）。 */
  const cancelOut = async (id: string) => {
    setBusy(true); setMsg(null);
    try {
      const d = await api.post(`/api/energy/orders/${encodeURIComponent(id)}/cancel`, {});
      setMsg({ text: `订单已撤销${d.restoredPoints ? `，已退回 ${d.restoredPoints} 积分` : '（积分此前已回滚）'}`, err: false });
      await load();
    } catch (e: any) {
      setMsg({ text: e?.message || '撤销失败', err: true });
    } finally { setBusy(false); }
  };

  const inPoints = (amount: number) => cfg ? Math.max(1, Math.floor(amount * cfg.pointsPer100 / 100)) : 0;
  const outPoints = (amount: number) => cfg ? amount * cfg.outPointsPerEnergy : 0;
  const moneyOf = (amount: number) => cfg?.protocol === 'epay'
    ? (amount / cfg.energyPerMoney).toFixed(2) : '';

  return (
    <div className="card" id="energyCard">
      <div className="head-row">
        <h3 data-en="NodeLoc energy exchange">NodeLoc 能量兑换</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className={cfg?.enabled ? 'badge ok' : 'badge'} data-en={cfg?.enabled ? 'Enabled' : 'Not enabled'}>
            {cfg?.enabled ? '能量收银台已启用' : '尚未启用'}
          </span>
          {cfg?.outEnabled && <span className="badge inf" data-en="Withdraw enabled">积分转能量已启用</span>}
          {cfg?.emergencyStop && <span className="badge warn" data-en="Withdraw paused">转出已紧急暂停</span>}
          {cfg?.protocol === 'epay' && <span className="badge inf">易支付 {cfg?.signType}</span>}
        </div>
      </div>

      {msg && <div className={msg.err ? 'alert a-warn' : 'alert a-info'} style={{ marginTop: 10 }}>{msg.text}</div>}

      {/* ① 能量 → 积分 */}
      <section style={{ marginTop: 14 }}>
        <b style={{ fontSize: 13 }} data-en="1 · Energy → Noxc points">① NodeLoc 能量 → 本站积分</b>
        <p className="hint" style={{ margin: '6px 0 10px' }}
          data-en="Pick a package, pay with NodeLoc energy at the official checkout. Points are credited only after the server verifies the order (signature + server-side status query), never from the browser redirect alone.">
          选套餐 → 在 NodeLoc 官方收银台用能量付款。<b>只有服务端验签并主动查单确认后</b>才入账，浏览器跳转本身不算到账。
          {cfg ? ` 当前比例：100 能量 = ${cfg.pointsPer100} 积分。` : ''}
          {cfg?.protocol === 'epay' && ` 易支付兼容模式下 money 是应用所设币种的金额，按应用汇率折算：1 个币种单位 = ${cfg.energyPerMoney} 能量。`}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {(cfg?.packages || []).map((a) => (
            <button key={a} className={pkg === a ? 'btn primary sm' : 'btn sm ghost'} disabled={busy || !cfg?.enabled}
              onClick={() => setPkg(a)}>
              {a} 能量 <span className="dim">→ {inPoints(a)} 积分{moneyOf(a) ? ` · 应付 ${moneyOf(a)}（应用币种）` : ''}</span>
            </button>
          ))}
          <button className="btn primary" disabled={busy || !cfg?.enabled || !pkg} onClick={() => void create()}
            data-en="Go to NodeLoc checkout">前往 NodeLoc 支付 →</button>
        </div>
        <div className="hint" style={{ marginTop: 8 }}
          data-en="Orders expire after 30 minutes. If you close the checkout page, come back and tap Recheck on your order.">
          订单 30 分钟未支付自动过期；中途关掉收银台也没关系，回来在下方订单里点「检查支付」即可。
        </div>
      </section>

      {/* ② 积分 → 能量 */}
      <section style={{ marginTop: 18, borderTop: '1px solid var(--zx-hair, #e6e6e6)', paddingTop: 14 }}>
        <b style={{ fontSize: 13 }} data-en="2 · Noxc points → NodeLoc energy">② 本站积分 → NodeLoc 能量</b>
        <p className="hint" style={{ margin: '6px 0 10px' }}
          data-en="Requires a bound NodeLoc account (user ID and username must both match). Points are deducted first; if the official transfer API fails, they are rolled back automatically. The transfer fee is paid by the payment app owner, not from your points.">
          需要已绑定 NodeLoc 账号（用户 ID 与用户名须同时匹配）。先扣积分，官方转账接口失败自动原额回滚；转账手续费由支付应用申请人承担，不从你的积分里扣。
          {cfg?.emergencyStop && <b> 转出已紧急暂停，请联系站长。</b>}
          {!!cfg?.outDailyCap && <span className="dim"> 全站每日上限 {cfg.outDailyCap} 能量。</span>}
        </p>
        {cfg?.loggedIn && <div className="hint" style={{ marginBottom: 8 }}
          data-en="Current points balance">当前积分：<b className="mono">{cfg.balanceLabel || '—'}</b>
          {cfg.balanceLabel === '♾️' && <span className="dim"> · 管理员积分可用于兑换能量，始终显示为 ♾️</span>}
        </div>}
        {cfg?.bound ? (
          <div className="hint" style={{ marginBottom: 8 }}>
            <span className="badge ok" data-en="NodeLoc bound">已绑定</span>{' '}
            <span className="mono">{cfg.bound.username}</span> <span className="dim">#{cfg.bound.userId}</span>
          </div>
        ) : (
          <div className="alert a-warn" style={{ marginBottom: 8 }}
            data-en="Bind your NodeLoc account in Profile first, otherwise a transfer cannot identify the recipient.">
            还没绑定 NodeLoc 账号。请先到「个人资料」绑定，否则转能量无法确认收款人。
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <label data-en="Energy amount">能量数量</label>
            <input className="input" type="number" min={cfg?.outMin || 1} max={cfg?.outMax || 100000}
              value={outAmount} onChange={(e) => setOutAmount(e.target.value)}
              placeholder={`${cfg?.outMin || 10} – ${cfg?.outMax || 2000}`} />
          </div>
          <span className="hint" style={{ paddingBottom: 10 }}>
            {outAmount && Number(outAmount) > 0 ? `消耗 ${outPoints(Number(outAmount))} 积分` : `每 1 能量消耗 ${cfg?.outPointsPerEnergy || 3} 积分`}
          </span>
          <button className="btn" disabled={busy || !cfg?.outEnabled || !cfg?.bound} onClick={() => void withdraw()}
            data-en="Exchange">兑换</button>
        </div>
      </section>

      {/* 订单 */}
      <section style={{ marginTop: 18, borderTop: '1px solid var(--zx-hair, #e6e6e6)', paddingTop: 14 }}>
        <div className="hint" style={{ marginTop: 6 }}
          data-en="Completed points → energy orders can be refunded: pay the same energy back at the NodeLoc checkout, and points are returned only after the server verifies the order.">
          已完成的「积分 → 能量」订单可点「申请退款」：在 NodeLoc 收银台把等量能量付回，<b>服务端查单确认后</b>积分才原额返还；卡在待处理的订单可点「撤销」。
        </div>
        <div className="head-row">
          <b style={{ fontSize: 13 }} data-en="My orders">我的兑换订单</b>
          <button className="btn sm ghost" onClick={() => void load()} data-en="Refresh">刷新</button>
        </div>
        {orders.length === 0
          ? <div className="empty" style={{ padding: 18 }} data-en="No orders yet">还没有兑换订单</div>
          : <div className="tablewrap" style={{ marginTop: 8 }}><table>
              <thead><tr>
                <th data-en="Order">订单</th><th data-en="Direction">方向</th>
                <th data-en="Amount">能量 / 积分</th><th data-en="Status">状态</th>
                <th data-en="Time">时间</th><th></th>
              </tr></thead>
              <tbody>{orders.map((o) => <tr key={o.orderId}>
                <td className="mono" style={{ fontSize: 11 }}>{o.orderId}</td>
                <td>{o.kind === 'in' ? '能量 → 积分' : o.kind === 'refund' ? '退回能量（退款）'
                  : o.kind === 'reserved' ? '保留域名兑换' : '积分 → 能量'}</td>
                <td>{o.amount} / {o.points}</td>
                <td><span className={o.status === 'completed' ? 'badge ok' : (o.status === 'failed' ? 'badge warn' : 'badge')}>
                  {statusLabel[o.status] || o.status}</span></td>
                <td className="nowrap dim" style={{ fontSize: 11 }}>{fmt(o.createdAt)}</td>
                <td>
                  {(o.kind === 'in' || o.kind === 'refund') && o.status === 'pending' &&
                    <button className="btn sm ghost" onClick={() => void check(o.orderId)} data-en="Recheck">检查支付</button>}
                  {o.kind === 'out' && o.status === 'completed' &&
                    <button className="btn sm ghost" disabled={busy} onClick={() => void refundOut(o.orderId)}
                      data-en="Refund">申请退款</button>}
                  {o.kind === 'out' && o.status === 'pending' &&
                    <button className="btn sm ghost" disabled={busy} onClick={() => void cancelOut(o.orderId)}
                      data-en="Cancel">撤销</button>}
                  {o.refundOf && <div className="dim" style={{ fontSize: 11 }} data-en="Refund for">对应原单 {o.refundOf}</div>}
                  {o.targetFqdn && <div className="mono dim" style={{ fontSize: 11 }}>{o.targetFqdn}</div>}
                </td>
              </tr>)}</tbody>
            </table></div>}
      </section>
    </div>
  );
}

/** 独立页：文档式章节 + 本页目录，未登录也能读说明 */
export default function EnergyPage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));

  useEffect(() => {
    document.body.className = '';
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = true;
    let alive = true;
    (async () => {
      try { await mountShell('energy', { optional: true }); } catch { /* 公开页容错 */ }
      authProbe().then((u) => { if (alive) setAuthed(!!(u && u.id)); });
      if (alive) refreshRuntime();
    })();
    return () => { alive = false; cleanupPage(); };
  }, []);

  return (
    <div className="page-root" data-ready="0">
      <style>{`
        .ne-layout { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 18px; align-items: start; }
        .ne-toc { position: sticky; top: 74px; padding: 14px; }
        .ne-toc a { display: block; padding: 6px 8px; border-radius: 10px; font-size: 12.5px; color: var(--zx-ink, #1b1b1b); text-decoration: none; }
        .ne-toc a:hover { background: var(--zx-soft, #f3f3f3); }
        .ne-sec { scroll-margin-top: 84px; margin-bottom: 16px; padding: 18px 20px; }
        .ne-sec h2 { font-size: 17px; margin: 0 0 10px; }
        .ne-sec p, .ne-sec li { font-size: 13px; line-height: 1.9; }
        @media (max-width: 860px) { .ne-layout { grid-template-columns: minmax(0, 1fr); } .ne-toc { position: static; } }
      `}</style>
      <div id="bg"></div>
      <header className="topbar" id="topbar"></header>
      <aside className="sidebar" id="sidebar"></aside>
      <main className="main"><div className="main-in"><div className="wrap" style={{ maxWidth: 1000 }}>
        <div className="page-head">
          <h1 className="page-title" data-en="NodeLoc energy exchange">NodeLoc 能量兑换</h1>
          <p className="page-sub" data-en="Exchange NodeLoc community energy for site points, or spend points to receive energy">
            用 NodeLoc 社区能量兑换本站积分，或用积分换回能量
          </p>
        </div>

        <div className="ne-layout">
          <nav className="card ne-toc" aria-label="本页目录">
            <b style={{ fontSize: 12.5 }} data-en="On this page">本页目录</b>
            <div style={{ marginTop: 8 }}>
              <a href="#ne-overview" data-en="Overview">概览</a>
              <a href="#ne-flow" data-en="How it works">兑换流程</a>
              <a href="#ne-exchange" data-en="Exchange">开始兑换</a>
              <a href="#ne-orders" data-en="Orders">订单与状态</a>
              <a href="#ne-faq" data-en="FAQ">常见问题</a>
            </div>
            <div className="hint" style={{ marginTop: 12, fontSize: 11.5, lineHeight: 1.7 }}>
              <a href="/docs/energy.html" data-en="Full documentation">完整服务文档 →</a>
            </div>
          </nav>

          <div style={{ minWidth: 0 }}>
            <section className="card ne-sec" id="ne-overview">
              <h2 data-en="Overview">概览</h2>
              <p data-en="Energy is NodeLoc's community currency. This page connects the site's points system to NodeLoc's official Energy Planet payment API. Two directions can be enabled independently by the site owner.">
                「能量」是 NodeLoc 的社区积分。本页把站点积分体系接到 NodeLoc 官方「能量星球支付」接口，两个方向由站长分别开关：
              </p>
              <ul style={{ paddingLeft: 18, margin: 0 }}>
                <li data-en="Energy → points: create an order, pay at the official NodeLoc checkout, and the site credits points after server-side verification."><b>能量 → 积分</b>：本站下单，你在 NodeLoc 收银台付能量，服务端查单确认后入账积分。</li>
                <li data-en="Points → energy: spend site points and the site's payment app transfers energy to your bound NodeLoc account."><b>积分 → 能量</b>：消耗本站积分，由站点的支付应用向你绑定的 NodeLoc 账号转能量。</li>
              </ul>
              <p className="hint" style={{ marginTop: 10 }}
                data-en="The site never sees your NodeLoc password and never asks for your personal token. The payment app credentials live only in Site Settings on the server.">
                本站<b>不会索要你的 NodeLoc 密码或个人令牌</b>；支付应用凭证只保存在服务端「站点设置」里，后台只显示掩码。
              </p>
              <p className="hint" style={{ marginTop: 8 }}
                data-en="If the Energy Planet page says 'No payment apps yet', the site owner must click New App first. NodeLoc offers two protocols: the native API (pay_ / tk_ credentials, HMAC-SHA256) and the EPay-compatible API (pid + key, MD5 or RSA, async notify returning success). The owner picks one in Site Settings; both credit points only after a server-side status query.">
                站长那边如果能量星球首页显示<b>「还没有收款应用」</b>，要先点右上角<b>「新建应用」</b>，
                提交后<b>等管理员审核</b>。获批后打开「详情」，
                <b>两套凭据是同时给出的</b>（商户号 + 密钥 + 易支付地址 + 汇率，
                以及 <span className="mono">pay_</span> 编号 + 原生令牌），按后台所选协议取用一组即可：
                <b>选原生时商户号和密钥完全不读，留空无妨</b>；密钥在详情里是掩码，
                只有切到易支付才需要点「显示」复制明文填进后台。
                官方表单只填<b>一个回调地址</b>：原生填 <span className="mono">/api/energy/callback</span>，
                易支付建议 <span className="mono">/api/energy/notify</span>；
                已登记成 <span className="mono">/api/energy/callback</span> 也不用改，两个端点都兼容。
                NodeLoc 有<b>两套协议</b>：原生拿 <span className="mono">pay_</span> /
                <span className="mono">tk_</span>（HMAC-SHA256）；易支付拿商户号 pid + 密钥
                （MD5 旧版 / RSA V2，<span className="mono">/pay/create</span> 成功
                <span className="mono">code:0</span>、地址在 <span className="mono">pay_info</span>，
                查单状态 <span className="mono">1 已付 / 2 已退款 / 0 其他</span>）。
                后台选其一即可，两套都坚持「服务端主动查单后才入账」。
              </p>
            </section>

            <section className="card ne-sec" id="ne-flow">
              <h2 data-en="How it works">兑换流程与安全口径</h2>
              <ol style={{ paddingLeft: 18, margin: 0 }}>
                <li data-en="Choose a package. The site creates a unique order number and calls the official /payment/pay/{id}/process API with an HMAC-SHA256 signature.">选套餐，站点生成唯一订单号，用 HMAC-SHA256 签名调用官方下单接口。</li>
                <li data-en="You land on www.nodeloc.com's official checkout and pay with energy; the order expires after 30 minutes.">你跳到 <span className="mono">www.nodeloc.com</span> 官方收银台用能量付款，订单 30 分钟未付自动过期。</li>
                <li data-en="Native: the browser returns to /api/energy/callback; EPay: NodeLoc sends a signed async GET to /api/energy/notify. Both are verified, but NEITHER credits points directly: the server queries the order status, matches order id and amount, then credits exactly once. The notify endpoint answers with plain text success so NodeLoc stops retrying.">原生模式浏览器回到 <span className="mono">/api/energy/callback</span>；易支付模式由 NodeLoc 向 <span className="mono">/api/energy/notify</span> 发<b>带签名的服务端异步 GET</b>（核对签名、商户号、<span className="mono">out_trade_no</span>、<span className="mono">trade_no</span>、<span className="mono">money</span>、<span className="mono">trade_status=TRADE_SUCCESS</span>）。两者都先验签，但<b>绝不凭通知直接入账</b>——服务端再主动查单（易支付状态 <span className="mono">1</span> 已付），确认订单号与金额一致才幂等加分一次；异步通知回纯文本 <span className="mono">success</span> + HTTP 2xx，避免平台重试 5 次。</li>
                <li data-en="For points → energy, points are deducted first; if the official transfer fails (bad user ID/username, insufficient app balance, rate limit), points are rolled back automatically.">积分转能量：先扣积分，官方转账失败（用户 ID / 用户名不匹配、应用余额不足、限流等）自动原额回滚。</li>
              </ol>
              <p className="hint" style={{ marginTop: 10 }}
                data-en="Closing the checkout page is safe: come back and tap Recheck on the pending order; the server-side query decides the result.">
                中途关掉收银台也不会丢单：回来在订单上点「检查支付」即可，结果以服务端查单为准。
              </p>
            </section>

            <section id="ne-exchange" style={{ scrollMarginTop: 84 }}>
              {authed
                ? <EnergyCard />
                : <div className="card ne-sec">
                    <h2 data-en="Start exchanging">开始兑换</h2>
                    <p data-en="Sign in to create orders, view your balance and exchange in either direction. This guide is public.">
                      登录后可以下单、查看订单并在两个方向兑换；本页说明公开可读。
                    </p>
                    <a className="btn primary sm" href="/login" data-en="Sign in to exchange">登录后兑换 →</a>
                  </div>}
            </section>

            <section className="card ne-sec" id="ne-orders">
              <h2 data-en="Orders & status">订单与状态</h2>
              <p data-en="Each order has a unique number, energy amount, point amount and status: pending, completed, failed or refunded. Only the server-side query can move an order from pending to completed.">
                每笔订单都有唯一订单号、能量数、积分数与状态（待支付 / 已完成 / 失败 / 已退款）。只有服务端查单能把订单从待支付推进到已完成。
              </p>
              <p data-en="Reserved names (www, mail, admin …) can be bought with NodeLoc energy at a price set by the site owner in Site Settings. After the official checkout confirms payment, the server activates the domain automatically — no points spent, no manual review.">
                系统保留域名（www / mail / admin …）也可用 <b>NodeLoc 能量（NL）</b>兑换，价格由站长在「站点设置 → 保留域名」自定义（默认价 + 逐名定价）。官方收银台确认到账后由服务端自动开通，不扣本站积分、不走人工审核。入口在注册页输入保留名称时显示。
              </p>
              <p data-en="Energy → points orders can be fully refunded by the site owner (energy returns to the payer, credited points are rolled back). Points → energy orders are refunded by the user: pay the same energy back at the NodeLoc checkout, and points return only after the server verifies the order. Admin points always display as ♾️ but have a real balance usable for energy exchange.">
                能量 → 积分订单由站长全额退款（能量原路退回、回滚积分）。<b>积分 → 能量订单由用户自己申请退款</b>：在 NodeLoc 收银台把等量能量付回，服务端查单确认后积分原额返还；官方没有从用户账户反向扣能量的接口，所以这一步必须由用户本人完成。管理员积分对外恒显示 ♾️，内部有真实余额，可正常兑换成能量。
              </p>
            </section>

            <section className="card ne-sec" id="ne-faq">
              <h2 data-en="FAQ">常见问题</h2>
              <p data-en="Why isn't my order credited after payment? The browser redirect is not proof. Use Recheck on the order; the server queries NodeLoc and credits only after status completed with a matching amount."><b>付了钱为什么没到账？</b> 浏览器跳转不是到账凭证。点订单里的「检查支付」，服务端会主动查单，只有状态 completed 且金额一致才入账。</p>
              <p data-en="Do I need a NodeLoc account? Yes. To pay with energy you sign in at NodeLoc's official checkout; to receive energy you must bind your NodeLoc account in Profile (user ID and username must both match)."><b>需要 NodeLoc 账号吗？</b> 需要。付能量时在 NodeLoc 官方收银台登录；收能量则要先在「个人资料」绑定 NodeLoc 账号，用户 ID 与用户名必须同时正确。</p>
              <p data-en="Is there a fee? NodeLoc charges the payment app owner a platform fee on incoming payments, and a transfer fee (by trust level) on outgoing transfers. Neither is deducted from your site points."><b>有手续费吗？</b> 收款的平台手续费与转出的转账手续费都由支付应用申请人（站长）承担，<b>不从你的本站积分里扣</b>。</p>
              <p style={{ marginBottom: 0 }}><a href="/docs/energy.html" data-en="Read the full guide">阅读完整服务文档 →</a></p>
            </section>
          </div>
        </div>
      </div></div></main>
      <div id="toast"></div>
    </div>
  );
}
