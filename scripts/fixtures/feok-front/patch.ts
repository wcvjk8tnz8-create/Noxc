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
  ['/profile', '个人资料', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6.5 20a6 6 0 0 1 11 0'],
  ['/rewards', '奖励', 'M20 7h-2.2A3 3 0 0 0 12 3.2 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h8V8h2v3h8V8a1 1 0 0 1-1-1ZM4 13v7a1 1 0 0 0 1 1h6v-8H4Zm9 8h6a1 1 0 0 0 1-1v-7h-7v8Z'],
  ['/energy', '能量支付', 'M13 2 4 14h6l-1 8 9-12h-6l1-8Z'],
  /* Z.64：工作区四页，电脑 / iPad 界面按 yunamo 实机截图补齐 */
  ['/orders', '订单', 'M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6'],
  ['/balance', '余额', 'M3 6h18v12H3zM3 10h18M7 15h3'],
  ['/coupons', '优惠券', 'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8ZM12 6v12'],
  ['/invite', '邀请', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6'],
];
const workspaceHtml = '<h2 class="sheet-heading">工作区</h2>' + WORKSPACE_LINKS.map(([href, label, d]) =>
  `<a href="${href}" class="sheet-link" title="${label}">` +
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>` +
  `<span>${label}</span></a>`).join('');

export const FEOK_FRONT_PATCH: Array<{ from: RegExp; to: string; why: string }> = [
  { from: /乐子Domain/g, to: 'Noxc', why: '品牌名本站化（其余文案照抄源码）' },
  { from: /src="\/brand\/lezidomain-mark\.png"/g, to: 'src="/img/logo.jpg" data-logo-img',
    why: 'logo 用回 Noxc 自己的 /img/logo.jpg，并接 applyBranding 的后台 logo_url（默认同值）；不抄对方品牌图' },
  { from: /\.feok\.uk/g, to: '.noxc.uk', why: '示例与预览后缀换成本站主推后缀' },
  { from: /id="home-domain"/g, to: 'id="qName"', why: 'label for 与 mountHome 的 #qName 对齐' },
  { from: /for="home-domain"/g, to: 'for="qName"', why: 'label 跟随 input id' },
  { from: /https:\/\/github\.com\/lezi-fun\/feok-sub/g, to: 'https://github.com/wcvjk8tnz8-create/Noxc', why: '仓库外链换成本站仓库' },
  { from: /support@lezi\.chat/g, to: 'https://t.me/+cTDEQy_0HqcxZDVl', why: '联系入口换成本站 Telegram 群' },
  { from: /href="\/pages\/documentation"/g, to: 'href="https://docs.noxc.uk"', why: '文档入口外跳 docs.noxc.uk' },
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
