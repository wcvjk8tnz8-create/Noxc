import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { mountHome } from '../legacy/home';
import { mountCloudShader } from '../lib/cloudShader';
import { refreshRuntime, cleanupPage, readUserCache, authProbe } from '../lib/runtime';
import { ICON_PATHS, type IconName } from '../lib/icons';
import { currentLang } from '../lib/i18n';

/**
 * Home · Noxc 落地页 —— 排版对齐 store.9v4.com
 *
 *  顶栏（品牌 + Home / Domains / Products / Health / News / Help + 右侧 CTA）
 *  → 双栏 Hero：左大标题 / 站点数据，右「Find your domain」查询卡
 *  → 四张特性条
 *  → Everything after the dot：3×2 产品卡
 *  → How it works / Tools（收进同一分区，细线克制）
 *  → Ready to explore? CTA
 *  → 四栏 footer（品牌 + Product / Support / Legal）
 *
 * 只借排版关系，不抄对方的产品文案；Free VPS / Virtual hosting / Wallet
 * 呢啲本站冇嘅服务一律唔写，六张卡全部係 Noxc 真实能力。
 *
 * ⚠️ 所有旧 id / data-* / class 都係 legacy 控制器同回归嘅契约，一個唔改：
 *   rv-head / rv-hero / rv-ask / rv-sec / rv-quote / rv-cta / rv-foot
 *   yn-hero-grid / yn-hero-copy / yn-hero-panel / yn-panel / yn-sample /
 *   yn-rule / yn-panel-label / yn-try / yn-motion-float / yn-steps / yn-step×3
 *   searchForm qName qRoot results suffixGrid rtTags rtMore apiHost yr toast
 *   siteStats statDomainsToggle statBreakdown statBreakdownRows statHottest
 *   factValidDays zx-facts（4 张 zx-fact） id="how" 04 TOOLS
 *   data-logo-img data-site-name data-icp-slot data-contact-slot zx-nav-cta
 *   data-yn-try×4 ynSampleRoot + MutationObserver
 *
 * 视觉由 nodeloc-skin.css 末尾 `body.page-store` 皮肤层承担：唔定義色值，
 * 全部沿用 --zx-* 令牌（M3 蓝 + 浅蓝 / 蓝 + 黑），五层样式加载顺序不变。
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
    /* 旧 class 全部保留（历史样式层 / 回归契约），只加 page-store 作为新皮肤开关。
       根元素也标一份：点阵壁纸是挂在 <html> 的 background-image 上，
       只改 body / .st-page 收不掉（暗色实拍整片点阵仍在）。 */
    document.body.className = 'page-home page-reverie has-cloud page-store';
    document.documentElement.classList.add('page-store');
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = true;
    let alive = true;

    /* 可访问性：「暂停动效」开关，选择记在 localStorage，零接口请求。 */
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

    /* Try 示例：只把前缀填进输入框并聚焦，不发任何查询请求（省 D1 读取） */
    const onTry = (e: Event) => {
      const v = (e.currentTarget as HTMLElement)?.getAttribute('data-yn-try') || '';
      const q = document.getElementById('qName') as HTMLInputElement | null;
      if (q) { q.value = v; q.focus(); }
    };
    const tryBtns = Array.from(ref.current?.querySelectorAll('[data-yn-try]') || []);
    tryBtns.forEach((b) => b.addEventListener('click', onTry));

    /* 首页 Hero 的云层背景板：纯前端 WebGL，零 fetch / 零 D1。
       切页时 stop() 取消 rAF、ResizeObserver 与延迟 boot，不留后台循环。 */
    const stopCloud = mountCloudShader();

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
      stopCloud();
      document.documentElement.classList.remove('page-store');
      motionBtn?.removeEventListener('click', onMotion);
      tryBtns.forEach((b) => b.removeEventListener('click', onTry));
      rootObserver.disconnect();
      qRootEl?.removeEventListener('change', syncSample);
    };
  }, []);

  return (
    <div className="page-root rv-page st-page" ref={ref}>
      {/* 全屏 Cloud Shader 背板：position:fixed / inset:0 / z-index:-1，
          一个 canvas 铺满整个视口、贯穿所有 section（不再是 Hero 局部一块）。
          speed / count 从这里下发给 mountCloudShader()。 */}
      <div id="bg" data-cloud-speed="0.85" data-cloud-count="6" aria-hidden="true"></div>

      {/* ══ 顶栏：品牌 + 六项导航 + CTA（store 骨架） ══ */}
      <header className="rv-head st-nav">
        <div className="rv-head-in st-nav-in">
          <a className="rv-brand st-brand" href="/">
            <img data-logo-img src="/img/logo.jpg" alt="" />
            <span><b data-site-name>Noxc</b><i>Free subdomains</i></span>
          </a>
          <nav className="rv-nav st-nav-links" aria-label="主导航">
            <a href="/">Home</a>
            <a href="/register">Domains</a>
            <a href="#products">Products</a>
            <a href="#how">How it works</a>
            <a href="/whois.html">Health</a>
            <a href="/docs/">Help</a>
          </nav>
          {/* 动作组独立成一块：iPad / 窄屏时导航整行下沉，右侧按钮仍留在第一行，
              不会被 6 个链接挤出视口（旧版全部塞进 <nav> 导致 EN/ZH 被裁）。 */}
          <div className="st-head-actions">
            {authed
              ? <a className="rv-pill line sm rv-login st-login" href="/dashboard">→ 去往控制台</a>
              : <a className="rv-pill line sm rv-login st-login" href="/login">登录</a>}
            <a className="rv-pill ink sm zx-nav-cta" href="/register">立即注册 <Ico name="arrowUp" size={14} /></a>
            {authed
              ? <a className="rv-pill ink sm rv-mobile-cta zx-nav-cta" href="/dashboard">→ 控制台</a>
              : <a className="rv-pill ink sm rv-mobile-cta zx-nav-cta" href="/register">注册 <Ico name="arrowUp" size={14} /></a>}
            <button type="button" className="yn-motion yn-motion-float" id="ynMotion" aria-pressed="false" data-en="Pause motion">暂停动效</button>
            {/* 顶栏内的语言切换：替代 runtime 注入的浮动 .lang-switch（store 顶栏不挂浮岛） */}
            <button type="button" className="st-lang" id="stLang" aria-label="Switch language" onClick={() => {
              try {
                const cur = localStorage.getItem('terradata_lang') === 'en' ? 'en' : 'zh';
                localStorage.setItem('terradata_lang', cur === 'en' ? 'zh' : 'en');
                location.reload();
              } catch { /* 忽略 */ }
            }}>EN / ZH</button>
          </div>
        </div>
      </header>

      <main className="rv-main st-main">
        {/* ══ Hero：左文案 / 右 Find your domain ══ */}
        {/* cloud-bg / tech-cloud 只作为语义标记：真正的全屏云画在 #bg 上，
            这里保持透明，避免自己的天空渐变把整屏云挡住。 */}
        <section
          className="rv-hero rv-reveal yn-hero st-hero cloud-bg tech-cloud"
          style={{ '--i': 0 } as CSSProperties}
        >
          <div className="yn-hero-grid st-hero-grid">

            <div className="yn-hero-copy st-hero-copy">
              <span className="st-badge"><i className="st-badge-dot" aria-hidden="true"></i>Free domain first</span>
              <p className="rv-eyebrow yn-eyebrow st-eyebrow">OPEN REGISTRATION <span>·</span> <span data-default-quota data-no-i18n>5</span> FREE DOMAINS PER EMAIL</p>
              <h1 className="rv-title yn-title st-title">
                <span className="yn-line" data-en="Your own subdomain.">属于你的</span>
                <span className="yn-line" data-en="Starts with a name."><em>专属子域名</em><span className="rv-fullstop">.</span></span>
              </h1>
              <p className="st-tagline">Launch your project in minutes.</p>
              <p className="rv-lede st-lede">免费注册子域名，通过 NS 委托掌控解析。每个邮箱都有免费额度，超出后可随时在控制台购买额外配额。</p>
              <div className="rv-actions st-actions">
                <a className="rv-pill ink lg st-btn-primary" href="/register">开始注册 <Ico name="arrow" size={17} /></a>
                <a className="rv-pill line lg st-btn-ghost" href="/dashboard">管理控制台 <Ico name="arrowUp" size={15} /></a>
              </div>
              {/* 站点公开数据：随 /api/config 一次返回，首屏同一帧填好。 */}
              <div className="rv-stats st-stats" id="siteStats" aria-label="站点数据">
                <div className="rv-stat"><b data-stat-users>—</b><span>注册人数</span></div>
                <i className="rv-stat-rule" aria-hidden="true"></i>
                <button
                  type="button"
                  className="rv-stat rv-stat-toggle"
                  id="statDomainsToggle"
                  aria-expanded="false"
                  aria-controls="statBreakdown"
                >
                  <b data-stat-domains>—</b>
                  <span>已开通域名<i className="rv-stat-caret" aria-hidden="true"></i></span>
                </button>
              </div>
              <div className="rv-hottest" id="statHottest" hidden></div>
              <div className="rv-breakdown" id="statBreakdown" hidden>
                <div className="rv-bd-head">
                  <span data-en="SUFFIX">后缀</span>
                  <span data-en="DOMAINS">域名数</span>
                  <span data-en="USERS">注册人数</span>
                </div>
                <div id="statBreakdownRows"></div>
              </div>
            </div>

            <div className="yn-hero-panel st-finder-wrap">
              <div className="yn-panel">
                <h2 className="st-finder-title">Find your domain</h2>
                <p className="st-finder-sub" data-en="Type your domain name, choose a root domain, then check availability.">输入域名前缀，选一个后缀，再查询是否可用。</p>

                <button type="button" className="yn-sample" data-yn-try="hello-world" aria-label="Fill in example name hello-world">
                  <span className="yn-sample-name">hello-world<span id="ynSampleRoot">.noxc.uk</span></span>
                  <span className="yn-sample-arrow" aria-hidden="true">↗</span>
                </button>
                <p className="yn-sample-hint" data-en="Example name · click to try">示例域名 · 点击试试</p>

                <div className="yn-rule" aria-hidden="true"></div>

                <p className="yn-panel-label" data-en="Check availability">查询可用性</p>

                <form className="rv-ask st-form" id="searchForm">
                  <span className="rv-ask-ico" aria-hidden="true"></span>
                  <input id="qName" placeholder="输入你想要的前缀" autoComplete="off" spellCheck={false} aria-label="域名前缀" />
                  <div className="rv-root-wrap st-root-wrap" data-no-i18n>
                    <select id="qRoot" aria-label="选择根域名"></select>
                    <Ico name="chevron" size={16} />
                  </div>
                  <button type="submit" className="rv-pill ink rv-ask-btn st-submit" data-en="Check availability →">查询可用性 →</button>
                </form>

                <div className="zx-results rv-results" id="results"></div>

                <div className="yn-try st-try" aria-label="Example prefixes">
                  <span data-en="TRY:">试试：</span>
                  <button type="button" data-yn-try="hello-world">hello-world ↗</button>
                  <button type="button" data-yn-try="my-app">my-app ↗</button>
                  <button type="button" data-yn-try="portfolio">portfolio ↗</button>
                </div>
              </div>
              <p className="rv-hint yn-panel-foot" data-en="Enter a prefix to check availability across every suffix.">输入前缀，查询它在各个后缀下是否可用</p>
            </div>

          </div>
        </section>

        {/* ══ 四张特性条（store 的 stats strip 位置） ══ */}
        <section className="zx-facts rv-reveal st-facts" style={{ '--i': 1 } as CSSProperties} aria-label="服务概览">
          <div className="zx-fact"><span className="zx-fact-k">免费额度</span><span className="zx-fact-v"><span data-default-quota data-no-i18n>5</span> 个 / 邮箱</span></div>
          <div className="zx-fact"><span className="zx-fact-k">开通时效</span><span className="zx-fact-v">30 秒</span></div>
          <div className="zx-fact"><span className="zx-fact-k">解析方式</span><span className="zx-fact-v">NS 委托</span></div>
          <div className="zx-fact"><span className="zx-fact-k">有效期</span><span className="zx-fact-v" id="factValidDays">—</span></div>
        </section>

        {/* ══ Everything after the dot：3×2 产品卡 ══ */}
        <section className="rv-sec rv-reveal st-section" style={{ '--i': 2 } as CSSProperties} id="products">
          <div className="st-section-head">
            <p className="rv-sec-no st-sec-no">01 <span>/</span> PRODUCTS</p>
            <h2 className="rv-h2 st-h2">Everything after the dot</h2>
            <p className="rv-sec-lede st-sec-lede" data-en="Start with a free subdomain, then grow with the services around it.">从一个免费子域名开始，周边的服务慢慢加，全部在同一个控制台。</p>
          </div>

          <div className="st-grid">
            <article className="card st-card">
              <span className="st-ico"><Ico name="globe" size={21} /></span>
              <h3 data-en="Free subdomains">免费子域名</h3>
              <p data-en="Register a free subdomain and keep full control of it. Free renewals, no card needed.">注册即拥有完整管理权，免费续期，无需任何费用与信用卡。</p>
              <a className="st-more" href="/register">立即注册 →</a>
            </article>

            <article className="card st-card">
              <span className="st-ico"><Ico name="layers" size={21} /></span>
              <h3 data-en="DNS records">完善的 DNS 管理</h3>
              <p data-en="A, AAAA, CNAME, MX and TXT records with custom TTL, proxy and root verification.">12 种记录类型、自定义 TTL、Cloudflare 代理、根域名验证一应俱全。</p>
              <div className="nk-tags rv-tags st-tags" id="rtTags"></div>
              <div className="nk-more rv-more st-more-row"><button className="rv-pill line sm" id="rtMore">更多… <Ico name="chevron" size={14} /></button></div>
            </article>

            <article className="card st-card">
              <span className="st-ico"><Ico name="chat" size={21} /></span>
              <h3 data-en="Developer API">开发者 API</h3>
              <p data-en="Public WHOIS and DNS endpoints you can call from any script, no login required.">公开查询接口，无需登录即可调用</p>
              <code className="st-code">GET /api/whois?name=mail</code>
              <div className="rv-term st-term">
                <div className="rv-term-bar"><i></i><i></i><i></i><span>bash</span></div>
                <pre className="rv-term-body"><code><span className="c-dim" data-en="# Check subdomain status (public API)"># 查询子域名状态（公开接口）</span>
<span className="c-cmd">curl</span> <span className="c-str">"<span id="apiHost">https://meoy.top</span>/api/whois?name=mail"</span>

<span className="c-dim" data-en="# Example response"># 返回示例</span>
<span className="c-punc">{'{'}</span>
  <span className="c-key">"success"</span>: <span className="c-num">true</span>,
  <span className="c-key">"state"</span>: <span className="c-str">"registered"</span>,
  <span className="c-key">"fqdn"</span>: <span className="c-str">"mail.meoy.top"</span>,
  <span className="c-key">"recordCount"</span>: <span className="c-num">4</span>
<span className="c-punc">{'}'}</span></code></pre>
              </div>
            </article>

            <article className="card st-card">
              <span className="st-ico"><Ico name="leaf" size={21} /></span>
              <h3 data-en="Available suffixes">可选后缀</h3>
              <p data-en="Start with noxc.uk — pick a prefix you like, then pick an ending.">首推 <b>noxc.uk</b>，挑一个顺口的前缀，再挑一个喜欢的结尾。</p>
              <div className="nk-suffix rv-suffix st-suffix" id="suffixGrid">
                <div className="nk-sk">加载中…</div>
              </div>
            </article>

            <article className="card st-card">
              <span className="st-ico"><Ico name="shield" size={21} /></span>
              <h3 data-en="NS delegation">NS 委派</h3>
              <p data-en="Delegate the whole zone to your own DNS provider, or keep it on the platform.">免费 DNS · 专业级权威解析 · 根域名验证 · 域名托管委派 · DNSSEC 就绪</p>
              <a className="st-more" href="/external-domains">第三方域名接入 →</a>
            </article>

            <article className="card st-card">
              <span className="st-ico"><Ico name="spark" size={21} /></span>
              <h3 data-en="Free technical support">免费技术支持</h3>
              <p data-en="Built-in tickets and community chat; ask any time and we will help.">内置工单系统与讨论区，遇到问题可随时提交，社区与管理员共同协助。</p>
              <a className="st-more" href="/docs">服务文档 →</a>
            </article>
          </div>

          {/* ══ How it works：收进同一分区的细线三步 ══ */}
          <div className="st-sub" id="how">
            <p className="rv-sec-no st-sec-no">03 <span>/</span> HOW IT WORKS</p>
            <h2 className="rv-h2 st-sub-h2" data-en="Three steps to your domain">三步拥有你的域名</h2>
            <p className="rv-sec-lede st-sec-lede" data-en="From picking a name to live DNS, all in your browser. No credit card needed.">从挑名字到解析生效，全程在浏览器里完成，不需要信用卡。</p>
            <div className="yn-steps st-steps">
              <article className="yn-step">
                <span className="yn-no">01 / FIND A NAME</span>
                <h3 data-en="Find a name that is still free">查一个还没被占用的名字</h3>
                <p data-en="Enter a prefix above, pick a suffix, then hit Check availability. 3 to 63 characters: letters, digits and hyphens.">在上面的输入框填前缀，选一个喜欢的后缀，点「查询」看是否可用。3 到 63 个字符，字母、数字与连字符都行。</p>
              </article>
              <article className="yn-step">
                <span className="yn-no">02 / CLAIM IT</span>
                <h3 data-en="Register and claim it">注册并领取</h3>
                <p data-en="Sign in and submit the name on the registration page. Approval follows the site settings. Every email has a free quota you can check in the console.">登录后在注册页提交，按后台配置走审核或直接开通。每个邮箱都有免费额度，可在控制台查看。</p>
              </article>
              <article className="yn-step">
                <span className="yn-no">03 / POINT ANYWHERE</span>
                <h3 data-en="Point the name at your host">把域名指向你的主机</h3>
                <p data-en="Add A, AAAA, CNAME, MX or TXT records on the domain page, or delegate the zone to your own DNS provider with NS records.">在域名详情页添加 A / AAAA / CNAME / MX / TXT 等记录，或用 NS 委托交给自己的 DNS 服务商。</p>
              </article>
            </div>
          </div>

          {/* ══ Tools：终端之外的工具清单 ══ */}
          <div className="st-sub" id="faq">
            <p className="rv-sec-no st-sec-no">04 <span>/</span> TOOLS</p>
            <h2 className="rv-h2 st-sub-h2">Whois 查询 &amp; <em>DNS 工具</em></h2>
            <p className="rv-sec-lede st-sec-lede">公开查询接口，无需登录即可调用</p>
            <div className="rv-tools st-tools">
              <div className="card rv-col st-tool-card"><h3>Web 查询页</h3><p>访问 <a href="/whois">WHOIS 查询</a>，支持查询本站子域名，以及 DNSHE / 任意外部域名。</p></div>
              <div className="card rv-col st-tool-card"><h3>Whois LookUP</h3><p>自动识别输入归属：本站走 D1 实时状态，外部域名走 DNSHE 公开 WHOIS 或 RDAP。</p></div>
              <div className="card rv-col st-tool-card"><h3>DNS 工具</h3><p>在域名详情页自助添加 A / AAAA / CNAME / MX / TXT 等记录，并支持平台验证一键写入。</p></div>
            </div>
            <blockquote className="rv-quote rv-reveal st-quote" style={{ '--i': 5 } as CSSProperties}>
              <p>「感觉不像在操作一套软件，更像把一件小事托付出去，然后它就安静地办好了。」</p>
              <cite>— Noxc, on keeping things quiet</cite>
            </blockquote>
          </div>
        </section>

        {/* ══ CTA ══ */}
        <section className="rv-cta rv-reveal st-cta" style={{ '--i': 7 } as CSSProperties}>
          <div>
            <h2>Ready to explore?</h2>
            <p data-en="Browse all products, or start with a free domain first.">浏览全部服务，或者先注册一个免费域名。</p>
          </div>
          <a className="rv-pill ink lg st-btn-primary" href="#products">浏览全部服务 <Ico name="arrow" size={17} /></a>
        </section>
      </main>

      {/* ══ 四栏 footer ══ */}
      <footer className="nk-foot rv-foot st-foot">
        <div className="rv-wrap st-foot-wrap">
          <div className="rv-foot-in st-foot-grid">
            <div className="rv-fcol st-foot-brand">
              <div className="rv-fbrand st-fbrand"><img data-logo-img src="/img/logo.jpg" alt="" /><span data-site-name>Noxc</span></div>
              <p className="rv-fdesc st-fdesc">免费、开源的二级域名分发与 DNS 管理系统。<br />基于 Cloudflare Workers + D1。</p>
              <p className="st-fslogan">Free domain first. Everything else follows.</p>
            </div>
            <div className="rv-fcol st-foot-col"><h4 data-en="Product">产品</h4><a href="/register">免费子域名</a><a href="/whois">WHOIS 查询</a><a href="/dashboard">域名管理</a><a href="/energy">能量兑换</a><a href="/showcase">用户案例</a></div>
            <div className="rv-fcol st-foot-col"><h4 data-en="Support">支援</h4><a href="/docs">服务文档</a><a href="/terms">服务条款</a><a href="/report">举报滥用</a><a href="/dashboard">申请纪录</a></div>
            <div className="rv-fcol st-foot-col"><h4 data-en="Legal">条款</h4><a href="https://github.com/wcvjk8tnz8-create/MeoyDomain" target="_blank" rel="noopener noreferrer">GitHub <Ico name="external" size={13} /></a><a href="https://github.com/wcvjk8tnz8-create/MeoyDomain/issues" target="_blank" rel="noopener noreferrer">问题反馈 <Ico name="external" size={13} /></a><span className="rv-fdim">MIT License</span></div>
          </div>
          <div className="rv-fbottom st-foot-bottom">
            <span>© <span id="yr">2026</span> <b>Noxc</b> · 二级域名分发</span>
            <a href="https://github.com/wcvjk8tnz8-create/MeoyDomain" target="_blank" rel="noopener noreferrer">GitHub</a>
            <span className="nk-ficp" data-icp-slot></span>
            <span className="nk-fcontact" data-contact-slot></span>
          </div>
        </div>
      </footer>

      <div id="toast"></div>
    </div>
  );
}
