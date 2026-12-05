import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { mountHome } from '../legacy/home';
import { refreshRuntime, cleanupPage, readUserCache, authProbe } from '../lib/runtime';
import { ICON_PATHS, type IconName } from '../lib/icons';
import { currentLang } from '../lib/i18n';

/**
 * Home · freedns 2.0 结构（参照 github.com/freedns-my/freedns 源码）
 *
 *  · 全宽 sticky 顶栏 + 居中 58rem 内容卡（28px 圆角 + 1px 描边）
 *  · 首页是文档式分节：hero 节点 SVG → h1 → 提示框 → 公告 / 后缀表 /
 *    状态表 / 有序步骤 / 文档 / 联系 → hr + small 页脚
 *  · 查询卡收进 hero，所有 legacy id / class 契约原样保留
 *  · 颜色仍由 design-system.css 独占，形态层不改任何色值
 *
 * 注意：所有 id / data-* 都是 legacy 控制器与品牌注入的契约，不能改：
 *   searchForm qName qRoot results suffixGrid rtTags rtMore apiHost yr toast
 *   data-logo-img data-site-name data-icp-slot
 */
function Ico({ name, size = 18, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`td-ico ${className}`} viewBox="0 0 24 24" width={size} height={size}
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

export default function HomePage() {
  const ref = useRef<HTMLDivElement>(null);
  /* 顶栏入口按登录态切换：命中缓存时首帧就是「去往控制台」，
     再用共享探测校正一次，避免会话已过期却误显示。 */
  const [authed, setAuthed] = useState(() => {
    const u = readUserCache();
    return !!(u && u.id);
  });
  useEffect(() => {
    document.body.className = 'page-home page-reverie has-cloud';
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = true;
    let alive = true;

    /* Yunamo 式可访问性：「暂停动效」开关，选择记在 localStorage，零接口请求。
       系统设置了 prefers-reduced-motion 时由 CSS 自动降级，这里只管手动开关。 */
    const MOTION_KEY = 'noxc-motion-paused';
    const syncMotion = () => {
      const paused = document.documentElement.dataset.motion === 'paused';
      const btn = document.getElementById('ynMotion');
      if (btn) {
        const zh = paused ? '恢复动效' : '暂停动效';
        const en = paused ? 'Resume motion' : 'Pause motion';
        btn.textContent = currentLang() === 'en' ? en : zh;
        btn.setAttribute('data-en', en);
        btn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      }
    };
    /* 默认暂停由入口 main.tsx 统一设置；这里只同步按钮文案，不反向覆盖，
       否则用户在首页点「恢复动效」后切页回来又会被改回去。 */
    syncMotion();
    const onMotion = () => {
      const paused = document.documentElement.dataset.motion === 'paused';
      if (paused) delete document.documentElement.dataset.motion;
      else document.documentElement.dataset.motion = 'paused';
      try { localStorage.setItem(MOTION_KEY, paused ? '0' : '1'); } catch { /* 忽略 */ }
      syncMotion();
    };
    const motionBtn = document.getElementById('ynMotion');
    motionBtn?.addEventListener('click', onMotion);

    /* freedns 顶栏汉堡：纯 CSS 开合，零接口请求；点导航链接后自动收起 */
    const fdTop = document.getElementById('fdTop');
    const fdBurger = document.getElementById('fdBurger');
    const onBurger = () => {
      const open = !!fdTop?.classList.toggle('is-open');
      fdBurger?.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    const onNavClick = () => {
      fdTop?.classList.remove('is-open');
      fdBurger?.setAttribute('aria-expanded', 'false');
    };
    fdBurger?.addEventListener('click', onBurger);
    const fdNavLinks = Array.from(ref.current?.querySelectorAll('.fd-nav a') || []);
    fdNavLinks.forEach((a) => a.addEventListener('click', onNavClick));

    /* Try 示例：只把前缀填进输入框并聚焦，不发任何查询请求（省 D1 读取） */
    const onTry = (e: Event) => {
      const v = (e.currentTarget as HTMLElement)?.getAttribute('data-yn-try') || '';
      const q = document.getElementById('qName') as HTMLInputElement | null;
      if (q) { q.value = v; q.focus(); }
    };
    const tryBtns = Array.from(ref.current?.querySelectorAll('[data-yn-try]') || []);
    tryBtns.forEach((b) => b.addEventListener('click', onTry));

    authProbe().then((u) => { if (alive) setAuthed(!!(u && u.id)); });
    /* 卡片里的示例域名跟着当前后缀走：mountHome 会异步填充 qRoot，
       用 MutationObserver 等它落地，用户切换后缀时也同步，不发任何请求。 */
    const syncSample = () => {
      const sel = document.getElementById('qRoot') as HTMLSelectElement | null;
      const el = document.getElementById('ynSampleRoot');
      if (!sel || !el) return;
      const opt = sel.selectedOptions?.[0];
      const root = String(opt?.textContent || sel.value || '').trim().replace(/^\./, '');
      if (root) el.textContent = '.' + root;
    };
    const rootObserver = new MutationObserver(syncSample);
    const qRootEl = document.getElementById('qRoot');
    if (qRootEl) rootObserver.observe(qRootEl, { childList: true, subtree: true, characterData: true });
    qRootEl?.addEventListener('change', syncSample);

    (async () => {
      try { await mountHome(ref.current); } catch (e) { console.error('[home] 页面初始化失败', e); }
      syncSample();
      if (alive) refreshRuntime();
    })();
    return () => {
      alive = false; cleanupPage();
      motionBtn?.removeEventListener('click', onMotion);
      fdBurger?.removeEventListener('click', onBurger);
      fdNavLinks.forEach((a) => a.removeEventListener('click', onNavClick));
      tryBtns.forEach((b) => b.removeEventListener('click', onTry));
      rootObserver.disconnect();
      qRootEl?.removeEventListener('change', syncSample);
    };
  }, []);

  return (
    <div className="page-root rv-page fd-home" ref={ref}>
      <div id="bg" aria-hidden="true"></div>

      {/* ══ freedns 2.0 顶栏：全宽 sticky、品牌左、胶囊导航右、手机汉堡 ══
          对应 inc/views-ui2.php 的 ui2_topbar()。暂停动效按钮留在顶栏工具位。 */}
      <header className="fd-top" id="fdTop">
        <div className="fd-top-in">
          <a className="fd-brand" href="/">
            <img data-logo-img src="/img/logo.jpg" alt="" />
            <span><b data-site-name>Noxc</b><i>Free subdomains</i></span>
          </a>
          <button type="button" className="fd-burger" id="fdBurger" aria-label="菜单" aria-expanded="false">☰</button>
          <nav className="fd-nav" aria-label="主导航">
            <a href="/">首页</a>
            <a href="/docs" data-en="Docs">文档</a>
            <a href="/whois" data-en="WHOIS">WHOIS</a>
            <a href="/report" data-en="Report abuse">举报</a>
            {authed
              ? <a href="/dashboard" data-en="Console">控制台</a>
              : <a href="/login" data-en="Sign in">登录</a>}
            <a className="fd-filled" href="/register" data-en="Request a name">申请域名</a>
          </nav>
          <button type="button" className="yn-motion yn-motion-float" id="ynMotion" aria-pressed="false" data-en="Pause motion">暂停动效</button>
        </div>
      </header>

      {/* ══ 居中的内容卡片 wrap：freedns 的 .wrap（max-width 58rem / 28px 圆角） ══ */}
      <main className="fd-wrap">

        {/* hero：节点解析图 + 两个 CTA + 查询卡（查询功能全部保留在 yn-panel 里） */}
        <section className="fd-hero" aria-label="域名查询">
          <svg className="fd-hero-svg" viewBox="0 0 800 180" role="presentation" aria-hidden="true" focusable="false">
            <path className="w" d="M208 90H300V26H420" /><path className="w" d="M540 26H640" />
            <path className="p" d="M208 90H300V26H420" />
            <rect className="n" x="420" y="11" width="120" height="30" rx="8" />
            <text x="480" y="31" textAnchor="middle">A</text>
            <rect className="e" x="640" y="20" width="12" height="12" rx="3" />
            <text x="664" y="31">192.0.2.1</text>
            <path className="w" d="M208 90H300V68H420" /><path className="w" d="M540 68H640" />
            <rect className="n" x="420" y="53" width="120" height="30" rx="8" />
            <text x="480" y="73" textAnchor="middle">AAAA</text>
            <rect className="e" x="640" y="62" width="12" height="12" rx="3" />
            <text x="664" y="73">2001:db8::1</text>
            <path className="w" d="M208 90H300V110H420" /><path className="w" d="M540 110H640" />
            <rect className="n" x="420" y="95" width="120" height="30" rx="8" />
            <text x="480" y="115" textAnchor="middle">CNAME</text>
            <rect className="e" x="640" y="104" width="12" height="12" rx="3" />
            <text x="664" y="115">target.example</text>
            <path className="w" d="M208 90H300V152H420" /><path className="w" d="M540 152H640" />
            <rect className="n" x="420" y="137" width="120" height="30" rx="8" />
            <text x="480" y="157" textAnchor="middle">TXT</text>
            <rect className="e" x="640" y="146" width="12" height="12" rx="3" />
            <text x="664" y="157">v=spf1 -all</text>
            <rect className="root" x="24" y="64" width="184" height="52" rx="12" />
            <text className="rt" x="116" y="95" textAnchor="middle">yourname.noxc.uk</text>
          </svg>
          <div className="fd-cta">
            <a className="fd-filled" href="/register" data-en="Request a name">申请域名 <Ico name="arrow" size={16} /></a>
            <a className="fd-tonal" href="/dashboard" data-en="Console">管理控制台 <Ico name="arrowUp" size={15} /></a>
          </div>

          {/* 查询卡：id / class 契约全部保留（mountHome 与形态层都依赖） */}
          <div className="yn-panel">
            <p className="yn-panel-cap" data-en="Make room for your next idea">给下一个灵感 · 留一个位置</p>
            <button type="button" className="yn-sample" data-yn-try="hello-world" aria-label="Fill in example name hello-world">
              <span className="yn-sample-name">hello-world<span id="ynSampleRoot">.noxc.uk</span></span>
              <span className="yn-sample-arrow" aria-hidden="true">↗</span>
            </button>
            <p className="yn-sample-hint" data-en="Example name · click to try">示例域名 · 点击试试</p>
            <div className="yn-rule" aria-hidden="true"></div>
            <p className="yn-panel-label" data-en="Check availability">查询可用性</p>
            <form className="rv-ask" id="searchForm">
              <span className="rv-ask-ico" aria-hidden="true"></span>
              <input id="qName" placeholder="输入你想要的前缀" autoComplete="off" spellCheck={false} aria-label="域名前缀" />
              <div className="rv-root-wrap" data-no-i18n>
                <select id="qRoot" aria-label="选择根域名"></select>
                <Ico name="chevron" size={16} />
              </div>
              <button type="submit" className="rv-pill ink rv-ask-btn" data-en="Check availability →">查询可用性 →</button>
            </form>
            <div className="zx-results rv-results" id="results"></div>
            <div className="yn-try" aria-label="Example prefixes">
              <span data-en="TRY:">试试：</span>
              <button type="button" data-yn-try="hello-world">hello-world ↗</button>
              <button type="button" data-yn-try="my-app">my-app ↗</button>
              <button type="button" data-yn-try="portfolio">portfolio ↗</button>
            </div>
          </div>
          <p className="rv-hint yn-panel-foot" data-en="Enter a prefix to check availability across every suffix.">输入前缀，查询它在各个后缀下是否可用</p>
        </section>

        {/* h1 站点名 + 副标题（freedns index.php 的 page_header） */}
        <h1 className="fd-h1"><a href="/" data-site-name>Noxc</a></h1>
        <p className="fd-sub" data-en="Free subdomains and authoritative DNS, ready as soon as you register.">免费二级域名注册与权威 DNS 解析，注册即可使用。</p>

        {/* 浏览器提示黑框 + 一行 msg 链接（对齐 index.php 的两条提示） */}
        <div className="fd-notice" data-en="This site works best in a current browser. Very old browsers get a plain-text fallback.">建议使用较新的浏览器访问；旧版浏览器会自动落到纯文本界面。</div>
        <div className="fd-msg">
          <a href="/docs" data-en="Service documentation">服务文档</a>
          {' · '}<a href="/showcase" data-en="Public showcase">用户案例</a>
          {' · '}<a href="/energy" data-en="NodeLoc energy exchange">NodeLoc 能量兑换</a>
          {' · '}<a href="/external-domains" data-en="Bring your own domain">第三方域名接入</a>
        </div>

        <p data-en="Noxc is a free second-level domain registry. Pick a prefix, choose one of the suffixes below, and the name is yours to manage.">Noxc 是免费的二级域名注册局：挑一个前缀、选一个后缀，域名就归你管理。</p>
        <p>
          注册后可以在 <a href="/dashboard">控制台</a> 添加 A / AAAA / CNAME / MX / TXT 等记录，
          也可以用 NS 委托把解析交给自己的服务商；<a href="/docs">接入文档</a>里有完整说明。
        </p>

        {/* 公告 */}
        <h2 className="fd-h2" data-en="Announcement">公告</h2>
        <div className="fd-msg" data-en="Registrations are open. Every email starts with a free quota; approval follows the site settings.">当前开放注册。每个邮箱都有免费额度，审核方式由站点设置决定；具体规则请查看服务文档。</div>

        {/* 可选后缀表：表头 4 列（后缀 / 申请 / 已开通 / 注册人数），数据来自 /api/config 统计 */}
        <h2 className="fd-h2" id="suffix" data-en="Available suffixes">可选后缀</h2>
        <div className="fd-zone-table" id="statBreakdown">
          <div className="fd-zone-head">
            <span data-en="ZONE">后缀</span>
            <span data-en="REQUESTS">申请</span>
            <span data-en="ACTIVE">已开通</span>
            <span data-en="USERS">注册人数</span>
          </div>
          <div id="statBreakdownRows"></div>
        </div>
        <div className="nk-suffix rv-suffix fd-suffix-chips" id="suffixGrid"><div className="nk-sk">加载中…</div></div>

        {/* 当前状态表：对应 index.php 的 index.status_h */}
        <h2 className="fd-h2" data-en="Current status">当前状态</h2>
        <table className="fd-table">
          <tbody>
            <tr><th data-en="Form">申请表单</th><td data-en="Open (subject to site settings)">开放（以后台设置为准）</td></tr>
            <tr><th data-en="Active names">已开通域名</th>
              <td>
                <span id="siteStats"><b data-stat-domains>—</b> · <b data-stat-users>—</b> 位注册用户</span>
                {' '}
                <button type="button" className="rv-stat-toggle" id="statDomainsToggle" aria-expanded="true" aria-controls="statBreakdown" data-en="Toggle suffix detail">展开 / 收起后缀明细</button>
              </td>
            </tr>
            <tr><th data-en="Awaiting review">待审核</th><td data-en="Shown in the console">以控制台显示为准</td></tr>
            <tr><th data-en="Review time">审核时长</th><td data-en="Instant or manual, depending on settings">即时开通或人工审核，取决于站点设置</td></tr>
            <tr><th data-en="Price">价格</th><td><span data-default-quota data-no-i18n>5</span> 个免费额度 / 邮箱（<span data-en="Free within quota">额度内免费</span>）</td></tr>
          </tbody>
        </table>
        <div className="rv-hottest" id="statHottest" hidden></div>
        <div className="rv-breakdown" id="statBreakdownHint" hidden>
          <div className="rv-bd-head"><span>后缀</span><span>域名数</span><span>注册人数</span></div>
        </div>

        {/* 怎么申请：freedns index.php 的 5 步有序列表 */}
        <h2 className="fd-h2" id="how" data-en="How to request a name">怎么申请</h2>
        <ol className="fd-steps">
          <li data-en="Check the prefix above and pick a suffix that is open for requests.">在上面的查询框确认前缀可用，并选择一个开放申请的后缀。</li>
          <li><a href="/register">登录并提交申请</a>，按要求填写用途说明。</li>
          <li data-en="Approval is instant or manual, depending on the site settings.">按站点设置即时开通，或等待管理员审核。</li>
          <li data-en="Add DNS records on the domain page, or delegate the zone with NS records.">在域名详情页添加解析记录，或用 NS 委托交给自己的 DNS 服务商。</li>
          <li><a href="/dashboard">在控制台</a>查看有效期、续期与记录；<a href="/status">服务状态</a>可随时查阅。</li>
        </ol>

        {/* 文档 / API */}
        <h2 className="fd-h2" id="faq" data-en="Documents">文档</h2>
        <p>
          公开 WHOIS 接口无需登录：<code><span id="apiHost">https://meoy.top</span>/api/whois?name=mail</code>。
          完整接入说明见 <a href="/docs">服务文档</a>。
        </p>
        <div className="nk-tags rv-tags" id="rtTags"></div>
        <div className="nk-more rv-more"><button className="rv-pill line sm" id="rtMore">更多… <Ico name="chevron" size={14} /></button></div>

        {/* 联系 */}
        <h2 className="fd-h2" data-en="Contact">联系</h2>
        <p>
          问题与滥用举报请走 <a href="/report">举报页</a> 或 <a href="/tickets">工单系统</a>；
          社区反馈也会在控制台公告里同步。
        </p>
        <p className="fd-small" data-en="Free service, no warranty. Read the terms before requesting a name.">本服务免费提供，不附带任何担保；申请前请阅读服务条款。</p>
      </main>

      {/* 页脚：hr + small（freedns page_footer），备案与联系插槽保留 */}
      <footer className="nk-foot rv-foot fd-foot">
        <hr className="fd-hr" />
        <p className="fd-small">
          © <span id="yr">2026</span> <b>Noxc</b> · 二级域名分发 · <a href="/terms">服务条款</a>
        </p>
        <p className="fd-small">
          <span className="nk-ficp" data-icp-slot></span>
          <span className="nk-fcontact" data-contact-slot></span>
        </p>
      </footer>

      <div id="toast"></div>
    </div>
  );
}
