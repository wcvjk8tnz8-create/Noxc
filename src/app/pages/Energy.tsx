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
 * 但是有几个套餐在」。单栏居中 680px、主卡、几个套餐、次要功能收进折叠，
 * 这些形态都保留。
 *
 * 2026-12-14 / Z.48：积分制度下线后，本页原来的「能量 → 余额 / 余额 → 能量」
 * 套餐已经没有承接（域名注册改为 NL 支付）。所以套餐整体换成**后缀支付档位**：
 * 从 /api/config 的 rootNlPrices 读每个根域名真实 NL 价（本站自有后缀统一
 * 10 NL/个、zerexa 合作后缀按合作方限时价），与注册页 /check、下单、查单
 * 同源。选中档位后主按钮跳 /register?root=... 由注册页下单，本页不再自己
 * 创建任何兑换单，也不再展示任何余额字样。
 *
 * 安全口径不变：支付仍在 NodeLoc 官方收银台完成，服务端验签并主动查单确认
 * 后才开通域名；「检查支付」是关掉浏览器后的兜底入口，不是到账依据。
 * 历史订单的「申请退款 / 撤销」保留，用于追溯旧单，不产生新兑换。
 */

type Config = {
  enabled: boolean; loggedIn: boolean; protocol: string; energyPerMoney: number;
  callbackUrl: string; appId: string; origin: string;
  bound: { userId: string; username: string } | null;
};

type SiteConfig = {
  nlFlatPrice: number; nlFlatEnabled: boolean;
  rootNlPrices: Record<string, number>; roots: string[];
};

type Order = {
  orderId: string; kind: string; amount: number; points: number; status: string;
  toUsername: string; fee: number | null; totalDeduction: number | null;
  detail: string; createdAt: number; paidAt: number | null; refundOf: string;
  targetFqdn: string;
};

type Plan = { root: string; price: number };

const fmt = (t: number | null) => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—';
const statusLabel: Record<string, string> = {
  pending: '待支付 / 处理中', completed: '已完成', failed: '失败', refunded: '已退款',
  cancelled: '已撤销', redeeming: '付款已确认 · 开通中',
  processing: '转账处理中', settling: '入账处理中', refunding: '退款处理中',
};

const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m11.32 0 1.41 1.41M4.93 4.93l1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';

/** 独立页：单栏居中支付卡 + 文档式折叠说明，未登录也能读 */
export default function EnergyPage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));
  const [cfg, setCfg] = useState<Config | null>(null);
  const [site, setSite] = useState<SiteConfig | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState(false);
  const [root, setRoot] = useState<string>('');
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [lang, setLangState] = useState<Lang>(() => currentLang());
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try { return (window as any).MeoyTheme?.get?.() === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });

  const plans: Plan[] = (() => {
    const m = site?.rootNlPrices || {};
    return Object.keys(m)
      .filter((d) => Number(m[d]) > 0)
      .slice(0, 6)
      .map((d) => ({ root: d, price: Number(m[d]) }));
  })();
  const current = plans.find((p) => p.root === root) || plans[0] || null;

  const load = async () => {
    try {
      const c = await api.get('/api/energy/config');
      setCfg(c);
    } catch (e: any) { setMsg({ text: e?.message || '支付配置载入失败', err: true }); }
    try {
      const s = await api.get('/api/config');
      setSite(s);
      const m = s.rootNlPrices || {};
      const list = Object.keys(m).filter((d) => Number(m[d]) > 0).slice(0, 6);
      setRoot((r) => list.includes(r) ? r : (list[0] || ''));
    } catch (e: any) { setMsg({ text: e?.message || '域名价格载入失败', err: true }); }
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
      setMsg({ text: d.message || (d.status === 'completed' ? '订单已完成' : '订单尚未完成'), err: false });
      if (!silent) toast(d.status === 'completed' ? '订单已完成' : d.message || '已检查');
    } catch (e: any) {
      setMsg({ text: e?.message || '检查失败', err: true });
    }
    await load();
  };

  /** 下单仍由注册页负责：本页只把选中的后缀档位带过去，不自己建兑换单 */
  const goRegister = () => {
    if (!authed) { location.href = '/login'; return; }
    if (!current) return;
    location.href = '/register?root=' + encodeURIComponent(current.root);
  };

  /** 历史转出单：用户自己发起退款，在 NodeLoc 收银台把等量能量付回应用。 */
  const refundOut = async (id: string) => {
    setBusy(true); setMsg(null);
    try {
      const d = await api.post(`/api/energy/orders/${encodeURIComponent(id)}/refund`, {});
      setMsg({ text: `退款单 ${d.orderId} 已创建，请在 NodeLoc 收银台付回 ${d.amount} 能量…`, err: false });
      if (d.paymentUrl) { window.location.href = d.paymentUrl; return; }
    } catch (e: any) {
      setMsg({ text: e?.message || '退款申请失败', err: true });
    } finally { setBusy(false); }
  };

  /** 卡在 pending 的历史转出订单：撤销，已回滚过的不会重复退。 */
  const cancelOut = async (id: string) => {
    setBusy(true); setMsg(null);
    try {
      const d = await api.post(`/api/energy/orders/${encodeURIComponent(id)}/cancel`, {});
      setMsg({ text: `订单已撤销${d.restoredPoints ? '，已原额返还' : '（此前已回滚）'}`, err: false });
      await load();
    } catch (e: any) {
      setMsg({ text: e?.message || '撤销失败', err: true });
    } finally { setBusy(false); }
  };

  /* 动态文案（含金额）不交给 i18n 词典，避免它把「去注册 10 NL 域名」
     覆写成静态英文；静态文案仍走 data-en 由 startI18n 处理。 */
  const t = (zh: string, en: string) => lang === 'en' ? en : zh;

  const switchLang = (next: Lang) => { setI18nLang(next); setLangState(next); };
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try { (window as any).MeoyTheme?.set?.(next); } catch { /* 主题运行时未就绪时忽略 */ }
    setThemeState(next);
  };

  const payLabel = !authed ? t('登录后注册 →', 'Sign in to continue →')
    : !cfg?.enabled ? t('收银台尚未启用', 'Checkout not enabled')
    : `去注册 ${current?.price || 0} NL 域名 →`;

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
            <a className="np-link" href="https://docs.noxc.uk" data-en="Service docs">服务文档 ↗</a>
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
          <h1 data-en="Register a domain with NodeLoc energy">用 NL 能量注册域名</h1>
          <p data-en="Pick a suffix, then confirm the payment at the official NodeLoc checkout. The domain opens only after server-side verification.">
            选一个后缀档位，在 NodeLoc 官方收银台确认支付。服务端验签并主动查单后才会开通域名。
          </p>
        </div>

        {/* 图 2 那张卡：品牌行 → 确认支付 → 档位 → 摘要 → 主按钮 → 小字 */}
        <section className="np-card" id="energyCard">
          <div className="np-card-top">
            <span className="np-node">node<em>loc</em> <span className="np-sub">· 官方收银台</span></span>
            <span className="np-pill" data-en="OFFICIAL PAYMENT">官方支付</span>
          </div>
          <h2 data-en="Confirm payment">确认支付</h2>
          <p className="np-sub" data-en="Choose a suffix below, then continue to register and pay with energy on nodeloc.com.">
            选择下方后缀档位，然后前往注册页下单，在 nodeloc.com 用能量付款。
          </p>

          <div className="np-plans" role="group" aria-label="域名后缀档位">
            {plans.length === 0 && <div className="np-plan on"><b>—</b><span className="np-eq">载入档位中…</span></div>}
            {plans.map((p) => (
              <button key={p.root} type="button" data-root={p.root} data-amount={p.price}
                className={current?.root === p.root ? 'np-plan on' : 'np-plan'}
                disabled={busy || !cfg?.enabled} onClick={() => setRoot(p.root)}>
                <b>.{p.root}</b>
                <span className="np-eq">{p.price} NL / 个</span>
              </button>
            ))}
          </div>

          <div className="np-summary">
            <div className="np-row"><span data-en="Payment app">收款应用</span><b>Noxc 域名注册</b></div>
            <div className="np-row"><span data-en="Item">商品</span><b id="npItem">{current ? `.${current.root} 域名注册` : '—'}</b></div>
            <div className="np-row"><span data-en="Amount">金额</span><b className="np-amt" id="npAmount">{current?.price || 0} NL</b></div>
            <div className="np-row"><span data-en="Payment method">支付方式</span><b className="np-inf">NodeLoc 能量（NL）</b></div>
            <div className="np-row"><span data-en="Delivery">域名交付</span><b>付款确认后自动开通</b></div>
          </div>

          {msg && <div className={msg.err ? 'np-alert err' : 'np-alert'}>{msg.text}</div>}

          <button className="np-pay" id="npPay" disabled={busy || !cfg?.enabled || !current} onClick={goRegister}>
            {payLabel}
          </button>
          <p className="np-note">
            本站自有域名<b>免费注册 · AI 自动审核</b>（Z.106，通过即开通）；zerexa 合作域名按合作方限时价另计，仍需 NL 兑换。<br />
            确认后跳转 <b>nodeloc.com</b> 官方收银台，能量立即扣除；<b>订单将在 30 分钟后过期</b>。<br />
            浏览器回跳不算到账，<b>服务端验签 + 主动查单确认后</b>才开通域名；中途关掉页面可回来点「检查支付」。
          </p>
        </section>

        {/* 域名价格与配额：次要信息收进折叠，首屏保持干净 */}
        <details className="np-card np-sec">
          <summary data-en="Prices & quota">域名价格与配额</summary>
          <div className="np-sec-body">
            <p data-en="The site owner sets a flat NL price for all self-hosted suffixes; Zerexa partner suffixes use their own scheduled price.">
              本站自有后缀由站长在「站点设置 → 域名价格（NL / 个）」设统一价；zerexa 合作后缀按合作方限时价另计，页面显示与下单、查单同源。
            </p>
            <p>注册数量受账号配额限制。<a href="/api-console">申请无限配额</a>由后台审核；<a href="/rewards">域名永久化与配额兑换码</a>也在站内自助完成。</p>
          </div>
        </details>

        {/* 订单：检查支付 / 申请退款 / 撤销 全部保留，自己就能操作 */}
        <details className="np-card np-sec">
          <summary data-en="My orders">我的 NL 支付订单 <span className="np-badge">{orders.length}</span></summary>
          <div className="np-sec-body">
            <p className="hint">
              域名单可点「检查支付」由服务端主动查单；付款成功但域名未开通可联系站长补发。历史转出单可点「申请退款」，在 NodeLoc 收银台付回等量能量，<b>服务端查单确认后</b>才原额返还；卡在待处理的订单可点「撤销」。
            </p>
            <button className="btn-sm" onClick={() => void load()} data-en="Refresh">刷新</button>
            {orders.length === 0
              ? <div className="np-alert" data-en="No orders yet">还没有支付订单</div>
              : <div className="np-tablewrap"><table>
                  <thead><tr>
                    <th data-en="Order">订单</th><th data-en="Direction">方向</th>
                    <th data-en="Amount">金额 (NL)</th><th data-en="Status">状态</th>
                    <th data-en="Time">时间</th><th></th>
                  </tr></thead>
                  <tbody>{orders.map((o) => <tr key={o.orderId}>
                    <td>{o.orderId}</td>
                    <td>{o.kind === 'reserved' ? '域名 NL 兑换'
                      : o.kind === 'refund' ? '退回能量（退款）'
                      : o.kind === 'in' ? '历史充值单' : '历史转出单'}</td>
                    <td>{o.amount} NL</td>
                    <td><span className={o.status === 'completed' ? 'np-badge ok' : (o.status === 'failed' ? 'np-badge warn' : 'np-badge')}>
                      {statusLabel[o.status] || o.status}</span></td>
                    <td>{fmt(o.createdAt)}</td>
                    <td>
                      {(o.kind === 'in' || o.kind === 'refund' || o.kind === 'reserved') && o.status === 'pending' &&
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
          <summary data-en="How it works & FAQ">支付流程与常见问题</summary>
          <div className="np-sec-body">
            <p><b>NL 能量是什么？</b>NL 是 NodeLoc 的能量单位。本站把域名注册接到 NodeLoc 官方「能量星球支付」接口，注册页下单、收银台付款、服务端确认后自动开通。</p>
            <ol>
              <li>在本页选后缀档位，进注册页填名称；站点生成唯一订单号，用 HMAC-SHA256 签名调用官方下单接口。</li>
              <li>你跳到 <b>www.nodeloc.com</b> 官方收银台用能量付款，订单 30 分钟未付自动过期。</li>
              <li>原生模式浏览器回到 <b>/api/energy/callback</b>；易支付模式由 NodeLoc 向 <b>/api/energy/notify</b> 发带签名的服务端异步通知。两者都先验签，但<b>绝不凭通知直接开通</b>——服务端再主动查单，确认订单号与金额一致才发货一次。</li>
              <li>发货成功才把订单置为已完成；若名称被抢注或配额已满，走官方全额原路退款。</li>
            </ol>
            <p><b>付了钱为什么没开通？</b> 浏览器跳转不是到账凭证。点订单里的「检查支付」，服务端会主动查单；仍卡住可提交工单，站长可在后台一键补发域名。</p>
            <p><b>需要 NodeLoc 账号吗？</b> 付能量时在官方收银台登录即可，本站不会索要你的密码或个人令牌。</p>
            <p><b>价格在哪里改？</b> 站点设置 →「域名价格（NL / 个）」，只收正整数；本页档位与注册页、下单、查单共用同一份判定。</p>
            <p style={{ marginBottom: 0 }}><a href="https://docs.noxc.uk" data-en="Read the full guide">阅读完整服务文档 →</a></p>
          </div>
        </details>

        <div className="np-foot">
          Noxc · <span data-en="Free subdomains & DNS">二级域名分发与 DNS 管理</span> · <a href="https://docs.noxc.uk">Docs</a>
          <br /><span data-en="Never share your NodeLoc token with this site">本站不会索要你的 NodeLoc 密码或个人令牌</span>
        </div>
      </main>
      <div id="toast"></div>
    </div>
  );
}
