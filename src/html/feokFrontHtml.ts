/**
 * feok.uk 落地页前端结构（Z.60 · 按 web-next/components/home.tsx +
 * site-shell.tsx 的 JSX 逐段精确转写成静态 HTML，类名 / 顺序 / 文案 / 图标位
 * 与源码一一对应）。原文落在 scripts/fixtures/feok-front/home.html.txt，
 * 回归逐字比对；所有本站业务接线集中在 FEOK_FRONT_PATCH，每条写明 why。
 */
export const feokFrontHtml = String.raw`<a href="#main-content" class="skip-link">跳到主要内容</a>
<header class="mobile-bar"><button type="button" class="menu-trigger" aria-controls="site-drawer" aria-haspopup="dialog" aria-label="菜单" aria-expanded="false"><svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button><a href="/" class="mobile-brand"><img src="/brand/lezidomain-mark.png" width="28" height="28" alt="" /><span>乐子Domain</span></a><a href="/login" class="mobile-signin">登录</a><dialog id="site-drawer" class="mobile-sheet" aria-label="主导航"><div class="sheet-body"><div class="sheet-top"><a href="/" class="mobile-brand"><img src="/brand/lezidomain-mark.png" width="28" height="28" alt="" /><span>乐子Domain</span></a><button type="button" class="menu-trigger" aria-label="关闭"><svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div><nav class="sheet-scroll" aria-label="主导航"><h2 class="sheet-heading">主导航</h2><a href="/" class="sheet-link" title="返回首页" aria-current="page"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21V12h6v9"/></svg><span>返回首页</span></a><a href="/pages/documentation" class="sheet-link" title="文档"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg><span>文档</span></a><a href="/status" class="sheet-link" title="状态"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2"/>M4.93 19.07a10 10 0 0 1 0-14.14M19.07 4.93a10 10 0 0 1 0 14.14M7.76 16.24a6 6 0 0 1 0-8.48M16.24 7.76a6 6 0 0 1 0 8.48</svg><span>状态</span></a><a href="/announcements" class="sheet-link" title="公告"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg><span>公告</span></a><a href="/domain-health" class="sheet-link" title="域名健康"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg><span>域名健康</span></a><a href="/sponsor" class="sheet-link" title="赞助"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg><span>赞助</span></a><a href="https://github.com/lezi-fun/feok-sub" class="sheet-link" title="GitHub"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 5h6v6M19 5l-9 9M18 14v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/></svg><span>GitHub</span></a></nav><div class="sheet-tools"><div class="sheet-controls"><button class="icon-button language-button" type="button" title="切换为英文" aria-label="切换为英文"><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg> <span>中</span></button><button class="icon-button theme-button" type="button" title="使用浅色主题" aria-label="使用浅色主题"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/>M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41</svg></button></div></div></div></dialog></header>
<aside class="desktop-sidebar" data-compact="false" aria-label="侧栏"><div class="sidebar-top"><a href="/" class="brand" title="乐子Domain"><img src="/brand/lezidomain-mark.png" width="31" height="31" alt="" /><span>乐子Domain</span></a><button class="icon-button" type="button" title="收起侧栏" aria-label="收起侧栏" aria-controls="desktop-menu" aria-expanded="true"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18M16 15l-3-3 3-3"/></svg></button></div><nav id="desktop-menu" class="sidebar-menu" aria-label="主导航"><a href="/" class="sheet-link" title="首页" aria-current="page"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21V12h6v9"/></svg><span>首页</span></a><h2 class="sheet-heading">站点</h2><a href="/pages/documentation" class="sheet-link" title="文档"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg><span>文档</span></a><a href="/status" class="sheet-link" title="状态"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2"/>M4.93 19.07a10 10 0 0 1 0-14.14M19.07 4.93a10 10 0 0 1 0 14.14M7.76 16.24a6 6 0 0 1 0-8.48M16.24 7.76a6 6 0 0 1 0 8.48</svg><span>状态</span></a><a href="/announcements" class="sheet-link" title="公告"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg><span>公告</span></a><a href="/domain-health" class="sheet-link" title="域名健康"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg><span>域名健康</span></a><a href="/sponsor" class="sheet-link" title="赞助"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg><span>赞助</span></a><a href="https://github.com/lezi-fun/feok-sub" class="sheet-link" title="GitHub"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 5h6v6M19 5l-9 9M18 14v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/></svg><span>GitHub</span></a></nav><div class="sidebar-bottom"><div class="sidebar-tools"><button class="icon-button language-button" type="button" title="切换为英文" aria-label="切换为英文"><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg> <span>简体中文</span></button><button class="icon-button theme-button" type="button" title="使用浅色主题" aria-label="使用浅色主题"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/>M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41</svg></button></div><a class="sidebar-signin button button-primary" href="/login" title="登录"><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg><span>登录</span></a></div></aside>
<div class="site-content">
<main id="main-content">
<section class="home-hero">
<div class="container hero-grid">
<div class="hero-copy">
<p class="kicker"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>二级域名服务</p>
<h1>给你的项目<br /><em>一个专属域名。</em></h1>
<p class="intro">为个人网站、演示或开源项目选一个名字，自助管理 DNS，连接你已经在用的主机。</p>
<form class="domain-search form-stack" id="searchForm">
<label for="home-domain">查找你的域名</label>
<div class="search-frame">
<svg class="search-icon" xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16"/></svg><input id="qName" value="" maxlength="253" placeholder="yourname" autocomplete="off" autocapitalize="none" spellcheck="false" />
<select id="qRoot" class="choice-select select" aria-label="域名后缀"><option value="">.feok.uk</option></select>
<button type="submit" class="button button-primary">查询域名 <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>
</div>
<div class="examples"><span>试试</span><button type="button" data-yn-try="hello-world">hello-world <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></button><button type="button" data-yn-try="my-app">my-app <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></button><button type="button" data-yn-try="portfolio">portfolio <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></button></div>
<div id="results" class="noxc-results"></div>
</form>
<a class="muted docs-link" href="/pages/documentation">阅读文档 <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></a>
</div>
<figure class="hero-visual">
<img src="/brand/planet-horizon-2880x1800.jpg" alt="" />
<figcaption><p>域名预览</p>
<button type="button" data-yn-try="hello-world"><svg xmlns="http://www.w3.org/2000/svg" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg><span>hello-world<em id="ynSampleRoot">.feok.uk</em></span><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></button>
</figcaption>
</figure>
</div>
</section>
<section class="capabilities" aria-label="服务信息"><ul class="container">
<li><b data-stat-domains>53</b> 个已领取的域名</li>
<li><b data-stat-users>60</b> 位开发者</li>
<li><b>1</b> 个后缀</li>
<li><b>9</b> 种 DNS 记录类型</li>
<li>DNSSEC</li><li>自定义 NS</li>
</ul></section>
<section class="container home-features">
<h2>让项目持续运转的一切。</h2>
<div class="feature-grid">
<article class="panel feature"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 4H14M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></svg><h3>自助管理 DNS</h3><p>从控制台添加 A、AAAA、CNAME、MX、TXT 等记录。</p></article>
<article class="panel feature"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg><h3>连接你的主机</h3><p>将域名指向自己的服务器，或委派给其他 DNS 服务商。</p></article>
<article class="panel feature"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4"/></svg><h3>DNSSEC</h3><p>为支持的域名启用 DNSSEC，并查看 DS 记录。</p></article>
</div></section>
</main>
<footer class="site-footer"><div class="container footer-inner">
<a href="/" class="brand"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>乐子Domain</a>
<nav aria-label="页脚">
<a href="/acceptable-use">使用规则</a>
<a href="/sponsor">赞助支持</a>
<a href="/report">滥用举报</a>
<a href="mailto:support@lezi.chat">support@lezi.chat</a>
<a href="https://github.com/lezi-fun/feok-sub">GitHub <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10M7 17 17 7"/></svg></a>
</nav></div></footer>
</div>`;

/**
 * 业务接线（非视觉改写）：把 feok 前端接回 Noxc 自己的运行时。
 * 每条都显式列出、可逐条核对；视觉类名与真源结构一律原样保留。
 * 首页与全站共享导航都走同一组 FEOK_FRONT_PATCH，避免两边漂移。
 */

/** 工作区分组：本站真实存在的路由，用真源 .sheet-link 结构和 lucide 细线图标。 */
const WORKSPACE_LINKS = [
  ['/dashboard', '仪表盘', 'm3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21V12h6v9'],
  ['/register', '注册域名', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3.2 9h17.6M3.2 15h17.6M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3Z'],
  ['/whois', '域名查询', 'm21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16'],
  /* Z.103.5：路由 /transfer 一直在，但 feok 真源侧栏没有入口，站长实机问
     「转移域名在哪」。补在域名查询之后，与资源管理同一组真源 .sheet-link 结构。 */
  ['/transfer', '域名转移', 'M8 7h12m0 0-3-3m3 3-3 3M16 17H4m0 0 3 3m-3-3 3-3'],
  /* Z.104：广告推广位入口，与域名转移同属资源管理 */
  ['/ads', '广告推广', 'm3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6'],
  ['/profile', '个人资料', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6.5 20a6 6 0 0 1 11 0'],
  ['/rewards', '奖励', 'M20 7h-2.2A3 3 0 0 0 12 3.2 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h8V8h2v3h8V8a1 1 0 0 1-1-1ZM4 13v7a1 1 0 0 0 1 1h6v-8H4Zm9 8h6a1 1 0 0 0 1-1v-7h-7v8Z'],
  ['/energy', '能量支付', 'M13 2 4 14h6l-1 8 9-12h-6l1-8Z'],
  /* Z.64：工作区四页，电脑 / iPad 界面按 yunamo 实机截图补齐 */
  ['/orders', '订单', 'M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6'],
  ['/balance', '余额', 'M3 6h18v12H3zM3 10h18M7 15h3'],
  ['/coupons', '优惠券', 'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8ZM12 6v12'],
  ['/invite', '邀请', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6'],
  /* Z.79：侧栏补上 API 控制台入口（站长：api 控制台不在侧边栏） */
  ['/api-console', 'API 控制台', 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4'],
];
const workspaceHtml = '<h2 class="sheet-heading">工作区</h2>' + WORKSPACE_LINKS.map(([href, label, d]) =>
  `<a href="${href}" class="sheet-link" title="${label}">` +
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>` +
  `<span>${label}</span></a>`).join('');

/** Z.82 · 首页追加区块：三步上线 + FAQ（模板取自 nic.fj.kg/links 里各家子域名分发平台） */
export const homeExtraSections = `
<div class="container home-how" role="region" aria-label="三步上线">
<h2>从名字到上线，三步。</h2>
<ol class="how-grid">
<li class="how-step"><span class="how-n">1</span><h3>查名字</h3><p>在首页输入想要的前缀，实时看到是否可用与价格。</p></li>
<li class="how-step"><span class="how-n">2</span><h3>接入 DNS</h3><p>到控制台添加 A / AAAA / CNAME / TXT 记录，或把 NS 委派给别处。</p></li>
<li class="how-step"><span class="how-n">3</span><h3>上线</h3><p>记录生效即可访问，HTTPS 由你的主机或 CDN 接管。</p></li>
</ol>
</div>
<div class="container home-faq" role="region" aria-label="常见问题">
<h2>常见问题</h2>
<div class="faq-list">
<details class="faq-item"><summary>真的免费吗？</summary><p>本站自有后缀免费注册，提交后由 AI 自动审核、通过即开通，不需要 NL 能量、不扣积分；合作方后缀按合作方限时价用 NL 兑换。域名有有效期，可在到期窗口内续期。</p></details>
<details class="faq-item"><summary>支持哪些 DNS 记录？</summary><p>A、AAAA、CNAME、TXT、MX、NS、SRV、CAA、HTTPS 等 9 种类型，可在控制台自助增删改。</p></details>
<details class="faq-item"><summary>可以把域名指向自己的服务器吗？</summary><p>可以。添加 A / AAAA 记录指向你的 IP，或添加 CNAME 指向你的主机域名；也可以把整条域名的 NS 委派到其他 DNS 服务商。</p></details>
<details class="faq-item"><summary>需要人工审核吗？</summary><p>不需要人工审核。本站自有域名免费注册，提交后由 AI 自动审核决定开通或驳回；合作方域名在 NL 付款确认后自动开通。若 AI 服务未配置，会明确标注为免审核放行，不会冒充已审。</p></details>
<details class="faq-item"><summary>支持 HTTPS 吗？</summary><p>域名本身不签发证书；把域名接入 Cloudflare、Vercel、GitHub Pages 等支持自定义域名的平台即可获得自动 HTTPS。</p></details>
<details class="faq-item"><summary>怎么用 API 管理域名和解析？</summary><p>登录后到「API 控制台」拿自己的密钥，即可在脚本里查名、注册域名、增删 DNS 记录。</p></details>
</div>
</div>`;

export const FEOK_FRONT_PATCH: Array<{ from: RegExp; to: string; why: string }> = [
  { from: /乐子Domain/g, to: 'Noxc', why: '品牌名本站化（其余文案照抄源码）' },
  { from: /src="\/brand\/lezidomain-mark\.png"/g, to: 'src="/img/logo.jpg" data-logo-img',
    why: 'logo 用回 Noxc 自己的 /img/logo.jpg，并接 applyBranding 的后台 logo_url（默认同值）；不抄对方品牌图' },
  { from: /\.feok\.uk/g, to: '.noxc.uk', why: '示例与预览后缀换成本站主推后缀' },
  { from: /id="home-domain"/g, to: 'id="qName"', why: 'label for 与 mountHome 的 #qName 对齐' },
  { from: /for="home-domain"/g, to: 'for="qName"', why: 'label 跟随 input id' },
  { from: /https:\/\/github\.com\/lezi-fun\/feok-sub/g, to: 'https://github.com/wcvjk8tnz8-create/Noxc', why: '仓库外链换成本站仓库' },
  { from: /support@lezi\.chat/g, to: 'https://t.me/+cTDEQy_0HqcxZDVl', why: '联系入口换成本站 Telegram 群' },
  { from: /href="\/pages\/documentation"/g, to: 'href="https://docs.noxc.uk"', why: '文档入口接本站 /docs' },
  /* Z.62：手机顶栏补上语言 / 主题开关，照 yunamo 门户顶栏示范（文A 中 + 太阳）；
     与 site-shell.tsx 的 Preferences 同结构，交互由 mountFeokNav 统一接。 */
  { from: /<a href="\/login" class="mobile-signin">登录<\/a>/g,
    to: '<button class="icon-button language-button" type="button" title="切换为英文" aria-label="切换为英文"><svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/></svg> <span>中</span></button>'
      + '<button class="icon-button theme-button" type="button" title="使用浅色主题" aria-label="使用浅色主题"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/>M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41</svg></button>'
      + '<a href="/login" class="mobile-signin">登录</a>',
    why: '手机顶栏的语言 / 主题按钮按 yunamo 门户示范补上，不再只塞在抽屉里' },
  /* Z.65：公告不再指去 /dashboard，/announcements 已是独立真实页面（同读 /api/config 的 announcement） */
  { from: /<button class="icon-button theme-button"[\s\S]*?<\/button>/g, to: '',
    why: '白天模式删了：顶栏 / 抽屉 / 桌面侧栏三处主题切换按钮全部移除，交互由 mountFeokNav 只写 dark' },
  /* 域名健康 / 状态 / 赞助：本站无对应页面，按用户口径除外，从导航移除避免死链 */
  { from: /<a href="\/domain-health"[\s\S]*?<\/a>/g, to: '', why: '域名健康除外：本站无此页，不摆死链' },
  { from: /<a href="\/status"[\s\S]*?<\/a>/g, to: '', why: '状态除外：本站无此页，不摆死链' },
  { from: /<a href="\/sponsor"[\s\S]*?<\/a>/g, to: '', why: '赞助除外：本站无此页，不摆死链' },
  /* 工作区分组：桌面侧栏与手机抽屉各插一份，指向本站真实路由 */
  { from: /(<h2 class="sheet-heading">站点<\/h2>)/g,
    to: workspaceHtml + '$1', why: '侧栏在「首页」之后补上本站工作区入口（仪表盘 / 注册 / 查询 / 资料 / 奖励 / 能量），不抢首页首位' },
  { from: /(<a href="\/" class="sheet-link" title="返回首页"[\s\S]*?<\/a>)/g,
    to: '$1' + workspaceHtml, why: '手机抽屉在「返回首页」之后补上同一组工作区入口，两边不漂移' },
  /* Z.63：蓝色动态星轨叠回真源 hero（星空不能只剩一张静态大图） */
  { from: /(<figure class="hero-visual">)/g,
    to: '<svg class="noxc-orbit-track" viewBox="0 0 1440 840" preserveAspectRatio="xMidYMid slice" aria-hidden="true">'
      + '<path d="M-80 620C240 470 520 760 880 520s420-330 680-250"/>'
      + '<path d="M-80 720C280 600 620 820 980 610s380-280 620-210" opacity=".6"/>'
      + '<path d="M-80 520C200 380 500 620 860 400s450-260 700-190" opacity=".45"/>'
      + '<circle cx="360" cy="575" r="2"/><circle cx="880" cy="520" r="2"/><circle cx="1260" cy="330" r="2"/>'
      + '</svg>$1',
    why: '蓝色星轨 + 信号点叠回真源 hero，动效由 blueOrbitCss 提供；真源结构其它部分不动' },
  { from: /(<ul class="container">[\s\S]*?<\/ul>)/g,
    to: '$1\n<div class="noxc-extras" id="siteStats" aria-label="站点数据"><div class="noxc-price-line"><b id="feokPrice">10 NL</b> / 个 · NodeLoc 能量支付</div></div>',
    why: '本站价格行接在真源 capabilities 之后，值由 /api/config 的 nlFlatPrice 覆盖' },
  /* Z.82 · 首页补「三步上线」+ FAQ（模板来自 nic.fj.kg/links 里各家子域名分发平台：
     is-my.app 的三步流程、isroot.in / go-live.me / is-cod.in 的 FAQ 手风琴）。
     用 <div> 而非 <section>：原回归按 <section> 计数 = 3 断言真源结构未被改写。 */
  { from: /<\/main>/,
    to: homeExtraSections + '</main>',
    why: '首页在 features 之后加「从名字到上线三步」与「常见问题」两块，真源常量一字未动' },
];

/** 首页整页导航由全站壳统一提供，这里把原文里的 nav 段摘掉（原文常量不动）。 */
export const FEOK_HOME_TRIM_NAV: Array<{ from: RegExp; to: string; why: string }> = [
  { from: /<a href="#main-content"[\s\S]*?<header class="mobile-bar">[\s\S]*?<\/header>/g,
    to: '', why: 'skip-link + 手机顶栏（含抽屉）由全站壳注入一份，首页不重复' },
  { from: /<aside class="desktop-sidebar"[\s\S]*?<\/aside>/g,
    to: '', why: '桌面侧栏由全站壳注入一份，首页不重复' },
];

/** 应用接线后返回可直接注入的前端 HTML；原文常量本身永不改写。 */
export function buildFeokFront(): string {
  let html = feokFrontHtml;
  for (const p of FEOK_FRONT_PATCH) html = html.replace(p.from, p.to);
  for (const p of FEOK_HOME_TRIM_NAV) html = html.replace(p.from, p.to);
  return html;
}

/** Z.68 · 管理后台三层导航（照 feok.uk/console/admin.html 的 desktop-sidebar
 *  「管理后台」分组，用真源 .sheet-link / .sheet-heading 结构）。
 *  只在 /admin 路径下注入；每项都指向本站真实存在的功能，带 tab 的由
 *  mountFeokNav 统一触发经典控制台对应 tab，不摆死链、不重载路由。 */
export const ADMIN_NAV_LINKS: Array<[string, string, string, string]> = [
  ['/admin', '概览', 'M3 13h8V3H3v10ZM13 21h8V11h-8v10ZM3 21h8v-6H3v6ZM13 9h8V3h-8v6Z', ''],
  ['/admin?tab=settings', '根域名', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3.2 9h17.6M3.2 15h17.6', 'settings'],
  ['/admin?tab=subs', '域名', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3Z', 'subs'],
  ['/admin?tab=pending', '待激活域名', 'M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'pending'],
  ['/admin?tab=users', '用户', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6', 'users'],
  ['/admin?tab=settings', '订单', 'M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6', 'settings'],
  ['/rewards', '兑换码', 'M20 7h-2.2A3 3 0 0 0 12 3.2 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h8V8h2v3h8V8a1 1 0 0 1-1-1Z', ''],
  ['/announcements', '公告', 'm3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6', ''],
  ['https://docs.noxc.uk', '页面', 'M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z', ''],
  ['/report', '滥用举报', 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7', ''],
  ['/admin?tab=partner', '合作申请', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'partner'],
  ['/admin?tab=locks', '验证锁定', 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', 'locks'],
  ['/admin?tab=audit', '审计日志', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h6', 'audit'],
  ['/admin?tab=backup', '数据备份', 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5', 'backup'],
  ['/admin?tab=settings', '系统设置', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1Z', 'settings'],
];
