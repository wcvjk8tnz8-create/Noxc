import { useEffect, useRef } from 'react';
import { mountShell, refreshRuntime, cleanupPage } from '../lib/runtime';

/**
 * Z.155 · 赞助页（公开）
 *
 * 站长口径：「这两个是赞助渠道，开一个赞助页，就说会用于续费域名」。
 * 两个渠道就是站长给的两张收款码（AlipayHK / 支付宝），文案只说一件事：
 * 赞助款会用于续费域名。页面不做登录门槛、不接后台配置、不收任何表单，
 * 避免把「赞助」做成第三种支付流程。
 *
 * 二维码从站长原图裁出安静区后原样保留（public/img/sponsor/*.png），
 * 由 z155-sponsor-regression.ts 真解码校验，确保裁剪没把码扫坏。
 */
const CHANNELS = [
  {
    key: 'alipayhk',
    name: 'AlipayHK · 港币',
    hint: '开启 AlipayHK App，扫描二维码付款',
    img: '/img/sponsor/alipayhk.png',
    alt: 'AlipayHK 港币收款二维码',
  },
  {
    key: 'alipay',
    name: '支付宝 · 内地',
    hint: '打开支付宝「扫一扫」，扫描二维码付款',
    img: '/img/sponsor/alipay.png',
    alt: '支付宝收款二维码',
  },
];

export default function SponsorPage() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.body.className = '';
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = false;
    /* 公开页：optional 让未登录访客也能看到赞助渠道，不跳 /login */
    let alive = true;
    (async () => {
      try { await mountShell('sponsor', { title: '赞助支持', optional: true }); }
      catch (e) { console.error('[sponsor] 外壳初始化失败', e); }
      if (alive) refreshRuntime();
    })();
    return () => { alive = false; cleanupPage(); };
  }, []);
  return (
    <div className="page-root" ref={ref}>
      <div id="bg"></div>
      <header className="topbar" id="topbar"></header>
      <aside className="sidebar" id="sidebar"></aside>
      <main className="main"><div className="main-in">
        <div className="page-head">
          <h1 className="page-title">赞助支持</h1>
          <p className="page-sub">赞助款会用于续费域名</p>
        </div>
        <div className="card" style={{ padding: '24px' }}>
          <h2 style={{ marginTop: 0 }}>会用于续费域名</h2>
          <div className="hint" style={{ marginTop: 10, lineHeight: 1.9 }}>
            本站免费提供域名与 DNS 服务。收到的赞助款会用于续费域名，让服务继续在线。感谢每一份支持。
          </div>
        </div>
        <div className="row" style={{ gap: 16, alignItems: 'stretch', flexWrap: 'wrap', marginTop: 16 }}>
          {CHANNELS.map((c) => (
            <div className="card" key={c.key} data-sponsor={c.key}
              style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 0, padding: '20px', textAlign: 'center' }}>
              <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>{c.name}</h2>
              <div className="hint" style={{ margin: '6px 0 14px', lineHeight: 1.7 }}>{c.hint}</div>
              <img src={c.img} alt={c.alt} data-sponsor-qr={c.key}
                style={{ display: 'block', width: 'min(100%, 260px)', height: 'auto', margin: '0 auto',
                  background: '#fff', borderRadius: 12, padding: 8 }} />
            </div>
          ))}
        </div>
        <div className="hint" style={{ marginTop: 16, lineHeight: 1.9 }}>
          赞助完全自愿，不影响任何服务权益。
        </div>
      </div></main>
      <div id="toast"></div>
    </div>
  );
}
