import { useEffect, useState } from 'react';
import {
  api, refreshRuntime, cleanupPage, authProbe, readUserCache, toast,
} from '../lib/runtime';
import { setLang as setI18nLang, currentLang, type Lang } from '../lib/i18n';
import { energyPayCss } from '../../html/energyPayCss';
import { liquidGlassCss } from '../../html/liquidGlassCss';

/**
 * NodeLoc 能量支付 · 独立页 /energy（和 /docs 一样可直接打开 / 刷新 / 外链）
 *
 * 2026-12-08 重做：站长给两张真机图 —— 图 1 是带左侧栏 / 左目录的后台式
 * 布局，图 2 是 NodeLoc 官方「确认支付」居中卡。要求「把现在的能量界面重做，
 * 专门做一个能量支付界面，类似文档那样，不要左边的布局，要类似右边的
 * 但是有几个套餐在」。
 *
 * 所以这一版：
 *   · 单栏居中 680px，不挂载控制台骨架（页面里也没有顶栏 / 侧栏挂载点），
 *     旧的两栏布局 + 左侧目录整体删除；顶部只有极简品牌条。
 *   · 主卡复刻图 2 的信息层级：品牌行 → 确认支付 → 套餐 → 浅色摘要块 →
 *     一颗大主按钮 → 底部小字，但把「一个金额」换成「几个套餐」。
 *   · 套餐来自 /api/energy/config 的 packages（默认 100 / 500 / 1000 能量），
 *     按同一份 pointsPer100 显示到帐积分；选哪颗，摘要与按钮跟着变。
 *   · 次要功能（积分→能量、订单、说明）收进 <details>，首屏只有支付卡。
 *
 * 安全口径一点没松：回调只验签，由服务端主动查单后幂等入账；页面上的
 * 「检查支付」是用户关掉浏览器后的兜底入口，不是到账依据。下单仍走
 * /api/energy/orders，金额按 /check 与下单共用的套餐整数锁定。
 *
 * 保留的旧契约：♾️ 管理员余额只显示符号、订单「申请退款 / 撤销」、
 * /energy?order= 回来自动查单、data-en 双语、动效默认暂停、无新增 API/D1。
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

const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m11.32 0 1.41 1.41M4.93 4.93l1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';

/** 独立页：单栏居中支付卡 + 文档式折叠说明，未登录也能读 */
export default function EnergyPage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));
  const [cfg, setCfg] = useState<Config | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState(false);
  const [pkg, setPkg] = useState<number>(0);
  const [outAmount, setOutAmount] = useState<string>('');
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [lang, setLangState] = useState<Lang>(() => currentLang());
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try { return (window as any).MeoyTheme?.get?.() === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });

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
    /* 不挂载控制台骨架：页面里没有顶栏 / 侧栏挂载点，绝不注入左侧栏。
       data-page 只在本页挂载期间存在，用来压掉全局页脚 / 公告 / 网格背板。 */
    document.body.className = '';
    document.documentElement.setAttribute('data-skin', 'doc');
    document.documentElement.setAttribute('data-page', 'energy');
    (window as any).MEOY_PUBLIC_PAGE = true;
    let alive = true;
    (async () => {
      void load();
      authProbe().then((u) => { if (alive) setAuthed(!!(u && u.id)); });
      if (alive) refreshRuntime();
    })();
    // 从 NodeLoc 收银台回来：URL 带 order= 就主动查一次单（服务端确认后才入账）
    const q = new URLSearchParams(location.search);
    const id = q.get('order');
    const state = q.get('state');
    if (id) {
      const hint = q.get('msg');
      setMsg({ text: hint || (state === 'ok' ? '支付已完成，正在核对订单…' : '正在核对订单状态…'), err: false });
      void check(id, true);
    }
    return () => {
      alive = false;
      document.documentElement.removeAttribute('data-page');
      cleanupPage();
    };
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
    if (!authed) { location.href = '/login'; return; }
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
  /* 动态文案（含金额）不交给 i18n 词典，避免它把「确认支付 100 能量」
     覆写成静态英文；静态文案仍走 data-en 由 startI18n 处理。 */
  const t = (zh: string, en: string) => lang === 'en' ? en : zh;

  const switchLang = (next: Lang) => { setI18nLang(next); setLangState(next); };
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try { (window as any).MeoyTheme?.set?.(next); } catch { /* 主题运行时未就绪时忽略 */ }
    setThemeState(next);
  };

  const plans = cfg?.packages || [];
  const payLabel = !authed ? t('登录后兑换 →', 'Sign in to continue →')
    : !cfg?.enabled ? t('收银台尚未启用', 'Checkout not enabled')
    : `确认支付 ${pkg || 0} 能量 →`;

  return (
    <div className="page-root np-root" data-ready="1">
      <style>{energyPayCss + liquidGlassCss}</style>
      <div id="bg"></div>

      {/* 极简顶栏：不是 .topbar，不触发控制台骨架，也没有左侧栏 */}
      <div className="np-bar">
        <div className="np-bar-in">
          <a className="np-brand" href="/">
            <span className="np-mark">N</span>
            Noxc <span className="np-sep">/</span> <span className="np-sub" data-en="Energy checkout">能量支付</span>
          </a>
          <div className="np-actions">
            <a className="np-link" href="/docs/energy.html" data-en="Service docs">服务文档 ↗</a>
            <span className="lang-switch" data-no-i18n role="group" aria-label="Language">
              <button type="button" data-lang-set="zh" className={lang === 'zh' ? 'on' : ''}
                onClick={() => switchLang('zh')}>中</button>
              <i>/</i>
              <button type="button" data-lang-set="en" className={lang === 'en' ? 'on' : ''}
                onClick={() => switchLang('en')}>EN</button>
            </span>
            <button type="button" className="np-theme" onClick={toggleTheme}
              aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
              dangerouslySetInnerHTML={{ __html: theme === 'dark' ? SUN : MOON }} />
          </div>
        </div>
      </div>

      <main className="np-main">
        <div className="np-head">
          <span className="np-kicker" data-en="NOXC · ENERGY CHECKOUT">NOXC · ENERGY CHECKOUT</span>
          <h1 data-en="Pay with NodeLoc energy">用能量兑换积分</h1>
          <p data-en="Pick a package, confirm at the official NodeLoc checkout. Points are credited only after server-side verification.">
            选一个套餐，在 NodeLoc 官方收银台确认支付。服务端验签并主动查单后才会入账。
          </p>
        </div>

        {/* 图 2 那张卡：品牌行 → 确认支付 → 套餐 → 摘要 → 主按钮 → 小字 */}
        <section className="np-card" id="energyCard">
          <div className="np-card-top">
            <span className="np-node">node<em>loc</em> <span className="np-sub">· 官方收银台</span></span>
            <span className="np-pill" data-en="OFFICIAL PAYMENT">官方支付</span>
          </div>
          <h2 data-en="Confirm payment">确认支付</h2>
          <p className="np-sub" data-en="Choose a package below, then continue to nodeloc.com to pay with energy.">
            选择下方套餐，然后跳转到 nodeloc.com 用能量付款。
          </p>

          <div className="np-plans" role="group" aria-label="能量套餐">
            {plans.length === 0 && <div className="np-plan on"><b>—</b><span className="np-eq">载入套餐中…</span></div>}
            {plans.map((a) => (
              <button key={a} type="button" className={pkg === a ? 'np-plan on' : 'np-plan'}
                disabled={busy || !cfg?.enabled} onClick={() => setPkg(a)}>
                <b>{a} 能量</b>
                <span className="np-eq">→ {inPoints(a)} 积分{moneyOf(a) ? ` · 应付 ${moneyOf(a)}` : ''}</span>
              </button>
            ))}
          </div>

          <div className="np-summary">
            <div className="np-row"><span data-en="Payment app">收款应用</span><b>Noxc 能量兑换</b></div>
            <div className="np-row"><span data-en="Item">商品</span><b>Noxc 积分兑换 · {pkg || 0} 能量</b></div>
            <div className="np-row"><span data-en="Amount">金额</span><b className="np-amt">{pkg || 0} 能量</b></div>
            <div className="np-row"><span data-en="Points credited">到帐积分</span><b className="np-inf">+ {inPoints(pkg || 0)} 积分</b></div>
            {!!moneyOf(pkg || 0) && <div className="np-row"><span>应付（应用币种）</span><b>{moneyOf(pkg || 0)}</b></div>}
            <div className="np-row"><span data-en="Your balance">你的余额</span>
              <b>{authed ? (cfg?.balanceLabel || '—') : '—'}
                {cfg?.balanceLabel === '♾️' && <span className="np-eq"> · 管理员显示为 ♾️</span>}
              </b>
            </div>
          </div>

          {msg && <div className={msg.err ? 'np-alert err' : 'np-alert'}>{msg.text}</div>}

          <button className="np-pay" disabled={busy || !cfg?.enabled || !pkg} onClick={() => void create()}>
            {payLabel}
          </button>
          <p className="np-note">
            确认后跳转 <b>nodeloc.com</b> 官方收银台，能量立即扣除；<b>订单将在 30 分钟后过期</b>。<br />
            浏览器回跳不算到账，<b>服务端验签 + 主动查单确认后</b>才入账；中途关掉页面可回来点「检查支付」。
            {cfg ? ` 当前比例：100 能量 = ${cfg.pointsPer100} 积分。` : ''}
            {cfg?.protocol === 'epay' && ` 易支付模式下 1 个应用币种单位 = ${cfg.energyPerMoney} 能量。`}
          </p>
        </section>

        {/* ② 积分 → 能量：收进折叠，首屏保持干净 */}
        <details className="np-card np-sec">
          <summary data-en="Points → NodeLoc energy">本站积分 → NodeLoc 能量</summary>
          <div className="np-sec-body">
            <p data-en="Requires a bound NodeLoc account (user ID and username must both match). Points are deducted first; if the official transfer fails, they are rolled back automatically.">
              需要已绑定 NodeLoc 账号（用户 ID 与用户名须同时匹配）。先扣积分，官方转账失败自动原额回滚；手续费由支付应用申请人承担，不从你的积分里扣。
              {cfg?.emergencyStop && <b> 转出已紧急暂停，请联系站长。</b>}
              {!!cfg?.outDailyCap && <span> 全站每日上限 {cfg.outDailyCap} 能量。</span>}
            </p>
            {cfg?.loggedIn && <p className="hint">当前积分：<b>{cfg.balanceLabel || '—'}</b>
              {cfg.balanceLabel === '♾️' && ' · 管理员积分可用于兑换能量，始终显示为 ♾️'}</p>}
            {cfg?.bound ? (
              <p className="hint"><span className="np-badge ok">已绑定</span> {cfg.bound.username} #{cfg.bound.userId}</p>
            ) : (
              <div className="np-alert warn">还没绑定 NodeLoc 账号。请先到「个人资料」绑定，否则转能量无法确认收款人。</div>
            )}
            <div className="np-inline">
              <div className="field">
                <label data-en="Energy amount">能量数量</label>
                <input className="input" type="number" min={cfg?.outMin || 1} max={cfg?.outMax || 100000}
                  value={outAmount} onChange={(e) => setOutAmount(e.target.value)}
                  placeholder={`${cfg?.outMin || 10} – ${cfg?.outMax || 2000}`} />
              </div>
              <span className="hint" style={{ paddingBottom: 12 }}>
                {outAmount && Number(outAmount) > 0 ? `消耗 ${outPoints(Number(outAmount))} 积分` : `每 1 能量消耗 ${cfg?.outPointsPerEnergy || 3} 积分`}
              </span>
              <button className="np-btn" disabled={busy || !cfg?.outEnabled || !cfg?.bound || !authed}
                onClick={() => void withdraw()} data-en="Exchange">兑换</button>
            </div>
          </div>
        </details>

        {/* 订单：检查支付 / 申请退款 / 撤销 全部保留，自己就能操作 */}
        <details className="np-card np-sec">
          <summary data-en="My orders">我的兑换订单 <span className="np-badge">{orders.length}</span></summary>
          <div className="np-sec-body">
            <p className="hint">
              已完成的「积分 → 能量」订单可点「申请退款」：在 NodeLoc 收银台把等量能量付回，<b>服务端查单确认后</b>积分才原额返还；卡在待处理的订单可点「撤销」。
            </p>
            <button className="btn-sm" onClick={() => void load()} data-en="Refresh">刷新</button>
            {orders.length === 0
              ? <div className="np-alert" data-en="No orders yet">还没有兑换订单</div>
              : <div className="np-tablewrap"><table>
                  <thead><tr>
                    <th data-en="Order">订单</th><th data-en="Direction">方向</th>
                    <th data-en="Amount">能量 / 积分</th><th data-en="Status">状态</th>
                    <th data-en="Time">时间</th><th></th>
                  </tr></thead>
                  <tbody>{orders.map((o) => <tr key={o.orderId}>
                    <td>{o.orderId}</td>
                    <td>{o.kind === 'in' ? '能量 → 积分' : o.kind === 'refund' ? '退回能量（退款）'
                      : o.kind === 'reserved' ? '域名 NL 兑换' : '积分 → 能量'}</td>
                    <td>{o.amount} / {o.points}</td>
                    <td><span className={o.status === 'completed' ? 'np-badge ok' : (o.status === 'failed' ? 'np-badge warn' : 'np-badge')}>
                      {statusLabel[o.status] || o.status}</span></td>
                    <td>{fmt(o.createdAt)}</td>
                    <td>
                      {(o.kind === 'in' || o.kind === 'refund') && o.status === 'pending' &&
                        <button className="btn-sm" onClick={() => void check(o.orderId)} data-en="Recheck">检查支付</button>}
                      {o.kind === 'out' && o.status === 'completed' &&
                        <button className="btn-sm" disabled={busy} onClick={() => void refundOut(o.orderId)}
                          data-en="Refund">申请退款</button>}
                      {o.kind === 'out' && o.status === 'pending' &&
                        <button className="btn-sm" disabled={busy} onClick={() => void cancelOut(o.orderId)}
                          data-en="Cancel">撤销</button>}
                      {o.refundOf && <div className="hint">对应原单 {o.refundOf}</div>}
                      {o.targetFqdn && <div className="hint">{o.targetFqdn}</div>}
                    </td>
                  </tr>)}</tbody>
                </table></div>}
          </div>
        </details>

        {/* 文档式单栏说明：没有左侧目录，用折叠分节 */}
        <details className="np-card np-sec">
          <summary data-en="How it works & FAQ">兑换流程与常见问题</summary>
          <div className="np-sec-body">
            <p><b>能量是什么？</b>「能量」是 NodeLoc 的社区积分。本页把站点积分体系接到 NodeLoc 官方「能量星球支付」接口，两个方向由站长分别开关。</p>
            <ol>
              <li>选套餐，站点生成唯一订单号，用 HMAC-SHA256 签名调用官方下单接口。</li>
              <li>你跳到 <b>www.nodeloc.com</b> 官方收银台用能量付款，订单 30 分钟未付自动过期。</li>
              <li>原生模式浏览器回到 <b>/api/energy/callback</b>；易支付模式由 NodeLoc 向 <b>/api/energy/notify</b> 发带签名的服务端异步通知。两者都先验签，但<b>绝不凭通知直接入账</b>——服务端再主动查单，确认订单号与金额一致才幂等加分一次。</li>
              <li>积分转能量：先扣积分，官方转账失败自动原额回滚。</li>
            </ol>
            <p><b>付了钱为什么没到账？</b> 浏览器跳转不是到账凭证。点订单里的「检查支付」，服务端会主动查单，只有状态已完成且金额一致才入账。</p>
            <p><b>需要 NodeLoc 账号吗？</b> 需要。付能量时在官方收银台登录；收能量则要先在「个人资料」绑定 NodeLoc 账号，用户 ID 与用户名必须同时正确。</p>
            <p><b>有手续费吗？</b> 收款的平台手续费与转出的转账手续费都由支付应用申请人承担，<b>不从你的本站积分里扣</b>。</p>
            <p><b>套餐在哪里改？</b> 站点设置 → NodeLoc 能量兑换 →「能量兑换套餐」，逗号分隔整数；本页套餐与到帐积分都从同一份配置实时读取。</p>
            <p style={{ marginBottom: 0 }}><a href="/docs/energy.html" data-en="Read the full guide">阅读完整服务文档 →</a></p>
          </div>
        </details>

        <div className="np-foot">
          Noxc · <span data-en="Free subdomains & DNS">二级域名分发与 DNS 管理</span> · <a href="/docs/energy.html">Docs</a>
          <br /><span data-en="Never share your NodeLoc token with this site">本站不会索要你的 NodeLoc 密码或个人令牌</span>
        </div>
      </main>
      <div id="toast"></div>
    </div>
  );
}
