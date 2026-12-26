/**
 * Checkout · 「完成注册」结算页（Z.137 · 修好「接口不存在 / 创建不了订单」）
 *
 * 版式仍取 feok.uk DomainCheckout（真源类名清单：y-panel / y-panel-header /
 *   y-h3 / y-field / y-inset / y-divider / btn btn-primary / input input-bordered /
 *   alert 等，材质由视觉层提供，本文件只补网格与间距，不定义色值）。
 *   DC 优惠码属于已取消的积分体系：不摆输入框、不应用折扣、不做假折扣。
 *
 * ★ 本页曾调一个服务端根本没挂的 POST /api/check，落到 /api/* 兜底回 404
 *   「接口不存在」→ 报价为空、按钮灰掉、永远创建不了订单。真实查名接口是
 *   GET /api/subdomains/check（与注册页、开放 API 同一份 checkLabelFor）。
 *
 * ★ 两条真实通道，按服务端报价判定，不再一律走 NL 收银台：
 *   · freeMode / nlReserve.partnerFreeMode（本站免费注册、合作后缀限时免费）
 *     → 按钮「免费注册 →」回注册页提交，走免费 + AI 自动审核；
 *   · 其余（合作后缀限时统一价等）→ 调 /api/energy/reserved/redeem 建订单，
 *     拿 paymentUrl 跳 NodeLoc 收银台，或 useBalance 场景直接 provisioned。
 */
import { useEffect, useMemo, useState } from 'react';
import { api, refreshRuntime } from '../lib/runtime';
import { currentLang } from '../lib/i18n';

const zh = currentLang() === 'zh';
const T = (a: string, b: string) => (zh ? a : b);

type Quote = {
  fqdn?: string; available?: boolean; freeMode?: boolean;
  nlOnly?: boolean; applyPaused?: boolean; singleCharBlocked?: boolean;
  message?: string; applyPausedMessage?: string;
  nlReserve?: { price?: number; enabled?: boolean; freeMode?: boolean; partnerFreeMode?: boolean };
};

export default function CheckoutPage() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const label = (params.get('label') || '').trim().toLowerCase();
  const root = (params.get('root') || '').trim().toLowerCase();
  const [price, setPrice] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');

  const quote = async () => {
    if (!label) { setError(T('缺少域名信息，请返回搜索', 'Missing domain info')); return; }
    setBusy(true); setError('');
    try {
      /* Z.137：真实接口。旧 POST /api/check 从未挂载，只会 404「接口不存在」。 */
      const q = new URLSearchParams({ label });
      if (root) q.set('root', root);
      const r: any = await api.get('/api/subdomains/check?' + q.toString());
      setPrice(r);
      /* 查名不可用时不假装能买：把服务端的原因直接摆在按钮上方 */
      if (r && (r.applyPaused || r.singleCharBlocked || r.available === false)) {
        setError(String(r.applyPausedMessage || r.message || T('该域名当前不可注册', 'This name cannot be registered now')));
      }
    } catch (e: any) {
      setError(String(e?.message || T('价格查询失败', 'Price lookup failed')));
    } finally { setBusy(false); }
  };

  useEffect(() => {
    void quote();
    refreshRuntime();
    /* eslint-disable-line react-hooks/exhaustive-deps */
  }, [label, root]);

  const offer = price?.nlReserve;
  const free = !!(price?.freeMode || offer?.freeMode || offer?.partnerFreeMode);
  /* nlReserve.price 与 /api/energy/reserved/redeem 里的 nlOfferOf 同源，
     不用已取消的积分 cost 字段，也不再自己拼 0.00 当报价。 */
  const amount = Number(offer?.price ?? 0);
  const fqdn = price?.fqdn || (label && root ? label + '.' + root : label || '—');
  const blocked = !price || busy || price.applyPaused || price.singleCharBlocked
    || price.available === false || (!free && !(offer?.enabled && amount > 0));

  const goFree = () => {
    const q = new URLSearchParams({ label });
    if (root) q.set('root', root);
    location.href = '/register?' + q.toString();
  };

  const pay = async () => {
    if (free) { goFree(); return; }
    setPaying(true); setError('');
    try {
      const d: any = await api.post('/api/energy/reserved/redeem', { label, root });
      if (d?.paymentUrl) { location.href = d.paymentUrl; return; }
      if (d?.provisioned) { location.href = '/dashboard'; return; }
      setError(T('未拿到收银台地址，请联系站长', 'No checkout URL returned'));
    } catch (e: any) {
      setError(String(e?.message || T('创建订单失败', 'Order creation failed')));
    } finally { setPaying(false); }
  };

  return (
    <div className="checkout-page">
      <style>{`
        .checkout-page{max-width:1180px;margin:0 auto;padding:28px 24px 80px}
        .checkout-head{margin:0 0 22px}
        .checkout-back{display:inline-flex;align-items:center;gap:8px;color:rgb(var(--y-muted));font-size:13px;margin-bottom:18px}
        .checkout-back:hover{color:rgb(var(--y-mint-text))}
        .checkout-kicker{font-family:"Geist Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.12em;
          text-transform:uppercase;color:rgb(var(--y-mint-text));margin:0 0 8px}
        .checkout-title{font-size:clamp(28px,3.6vw,40px);font-weight:800;letter-spacing:-.03em;
          line-height:1.15;margin:0 0 8px;color:rgb(var(--y-text))}
        .checkout-sub{color:rgb(var(--y-muted));font-size:14px;margin:0}
        .checkout-grid{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(300px,1fr);gap:18px;align-items:start}
        .checkout-col{display:flex;flex-direction:column;gap:18px}
        .checkout-body{padding:20px}
        .checkout-domain{display:flex;align-items:center;gap:14px}
        .checkout-globe{width:46px;height:46px;flex:0 0 46px;display:grid;place-items:center;
          border-radius:10px;background:rgba(var(--y-mint),.12);border:1px solid rgb(var(--y-line));
          color:rgb(var(--y-mint-text));font-size:20px}
        .checkout-domain b{display:block;font-family:"Geist Mono",ui-monospace,monospace;
          font-size:20px;letter-spacing:-.02em;color:rgb(var(--y-text))}
        .checkout-domain small{color:rgb(var(--y-muted));font-size:12.5px}
        .checkout-term{display:flex;align-items:center;justify-content:space-between;gap:12px;
          padding:14px 16px;border:1px solid rgb(var(--y-line));border-radius:10px;
          background:rgb(var(--y-bg))}
        .checkout-term b{font-size:15px;color:rgb(var(--y-text))}
        .checkout-term span{font-family:"Geist Mono",ui-monospace,monospace;font-size:13px;color:rgb(var(--y-muted))}
        .checkout-hint{color:rgb(var(--y-faint));font-size:12px;margin:10px 0 0;line-height:1.7}
        .checkout-coupon{display:flex;gap:8px}
        .checkout-coupon .input{flex:1;min-width:0}
        .checkout-rows{display:flex;flex-direction:column;gap:12px;padding:20px;font-size:14px}
        .checkout-row{display:flex;justify-content:space-between;gap:14px}
        .checkout-row>span:first-child{color:rgb(var(--y-muted))}
        .checkout-row>span:last-child{font-family:"Geist Mono",ui-monospace,monospace;
          color:rgb(var(--y-text));text-align:right;overflow-wrap:anywhere}
        .checkout-total{display:flex;align-items:baseline;justify-content:space-between;gap:14px;
          padding-top:14px;margin-top:2px;border-top:1px solid rgb(var(--y-line))}
        .checkout-total b{font-size:30px;font-family:"Geist Mono",ui-monospace,monospace;
          font-weight:600;letter-spacing:-.03em;color:rgb(var(--y-text))}
        .checkout-per{color:rgb(var(--y-faint));font-size:12px;text-align:right;margin:-4px 0 0}
        .checkout-actions{display:flex;flex-direction:column;gap:8px;padding:18px 20px;
          border-top:1px solid rgb(var(--y-line))}
        .checkout-err{color:rgb(var(--y-danger-text));font-size:13px;margin:0 0 4px}
        .checkout-note{color:rgb(var(--y-muted));font-size:12.5px;margin:10px 0 0}
        @media(max-width:900px){.checkout-grid{grid-template-columns:1fr}}
        @media(max-width:720px){.checkout-page{padding:20px 14px 60px}
          .checkout-body,.checkout-rows,.checkout-actions{padding:16px}}
      `}</style>

      <div className="checkout-head">
        <a className="checkout-back" href="/register">← {T('返回搜索', 'Back to search')}</a>
        <p className="checkout-kicker">CHECKOUT</p>
        <h1 className="checkout-title">{T('完成注册', 'Complete registration')}</h1>
        <p className="checkout-sub">{T('核对域名与价格，然后支付。支付完成后域名即归你所有。', 'Review your domain and price, then pay.')}</p>
      </div>

      <div className="checkout-grid">
        <div className="checkout-col">
          {/* 卡 1：域名 —— 真源 y-panel / y-panel-header / y-h3 */}
          <section className="y-panel">
            <div className="y-panel-header"><h2 className="y-h3">{T('域名', 'Domain')}</h2></div>
            <div className="checkout-body">
              <div className="checkout-domain">
                <span className="checkout-globe" aria-hidden="true">◎</span>
                <div><b>{fqdn}</b><small>{T('本站后缀 · NodeLoc 能量支付 · 自助管理 DNS', 'Noxc suffix · NodeLoc energy payment · self-service DNS')}</small></div>
              </div>
            </div>
          </section>

          {/* 卡 2：期限 —— 本站无购买年限，如实展示真实有效期口径 */}
          <section className="y-panel">
            <div className="y-panel-header">
              <h2 className="y-h3">{T('期限', 'Term')}</h2>
              <span className="font-mono text-sm text-y-muted">{T('1 年', '1 year')}</span>
            </div>
            <div className="checkout-body">
              <div className="checkout-term">
                <b>{T('有效期 1 年', 'Valid for 1 year')}</b>
                <span>1 {T('年', 'year')}</span>
              </div>
              <p className="checkout-hint">
                {T('本站为全站统一价，不按年数选购；有效期过半即可在「我的域名」续期，管理员持有的域名永久有效。',
                   'One flat price for all domains. Renew from My Domains once half the term has passed; admin-owned domains never expire.')}
              </p>
            </div>
          </section>

        </div>

        {/* 右侧：订单摘要 —— 真源 y-divider / btn btn-primary w-full / btn btn-ghost w-full */}
        <aside className="y-panel" style={{position: 'sticky', top: 20}}>
          <div className="y-panel-header"><h2 className="y-h3">{T('订单摘要', 'Order summary')}</h2></div>
          <div className="checkout-rows">
            <div className="checkout-row"><span>{T('域名', 'Domain')}</span><span>{fqdn}</span></div>
            <div className="checkout-row"><span>{T('期限', 'Term')}</span><span>1 {T('年', 'year')}</span></div>
            <div className="checkout-row"><span>{T('原价', 'Base price')}</span><span>
              {free ? T('免费 · AI 自动审核即时开通', 'Free · instant AI review') : `NL ${amount.toFixed(2)}`}
            </span></div>
            <div className="checkout-total"><span>{T('合计', 'Total')}</span><b>
              {free ? T('免费', 'FREE') : `NL ${amount.toFixed(2)}`}
            </b></div>
            {!free && <p className="checkout-per">{T('每年 NL', 'NL')} {amount.toFixed(2)} / {T('年', 'year')}</p>}
          </div>
          <div className="checkout-actions">
            {error && <p className="checkout-err">{error}</p>}
            <button type="button" className="btn btn-primary w-full" disabled={paying || busy || blocked || !label}
              onClick={pay}>{paying ? T('创建订单…', 'Creating order…')
                : free ? T('免费注册 →', 'Register for free →')
                  : T('创建订单并支付', 'Create order and pay')}</button>
            <a className="btn btn-ghost w-full" href="/">{T('取消', 'Cancel')}</a>
          </div>
        </aside>
      </div>
    </div>
  );
}
