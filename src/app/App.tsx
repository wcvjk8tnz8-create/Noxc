import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { navigate, bumpPageGeneration, readUserCache, authProbe } from './lib/runtime';
import { buildFeokNav, mountFeokNav } from '../html/feokNav';
import { startI18n } from './lib/i18n';
import { prefetchRoute } from './lib/prefetch';
import { UiProvider } from './ui/UiProvider';
import { RouteBoundary } from './ui/RouteBoundary';
import LoginPage from './pages/Login';
import HomePage from './pages/Home';
import HomeReveriePage from './pages/HomeReverie';
import HomeReverieInitialPage from './pages/HomeReverieInitial';
import CheckoutPage from './pages/Checkout';
import DashboardPage from './pages/Dashboard';
import DomainPage from './pages/Domain';
import RegisterPage from './pages/Register';
import WhoisPage from './pages/Whois';
import AdminPage from './pages/Admin';
import ChatPage from './pages/Chat';
import TicketsPage from './pages/Tickets';
import TransferPage from './pages/Transfer';
import ProfilePage from './pages/Profile';
import TermsPage from './pages/Terms';
import ReportPage from './pages/Report';
import ShowcasePage from './pages/Showcase';
import EnergyPage from './pages/Energy';
import ApiConsolePage from './pages/ApiConsole';
import RewardsPage from './pages/Rewards';
import { OrdersPage, BalancePage, CouponsPage, InvitePage } from './pages/WorkspacePages';
import AnnouncementsPage from './pages/Announcements';
import AdsPage from './pages/Ads';
import OpenLoginPage from './pages/OpenLogin';

/* 保留旧 URL，书签 / 站内链接 / Worker 重定向全部继续可用 */
const ROUTES: Record<string, () => JSX.Element> = {
  /* 官网根路径 = 主页（Zerexa 落地页）；登录独立成 /login，
     未登录跳登录、退出登录都走它，不会再让访问域名时撞见登录表单。 */
  /* Z.114 · 站长贴出 b58c18d 纠正：「这个才是 reverie 时期的初版 我要整个站」。
     首页换成 Uiverse Reverie 初版（羊皮纸 / 蕨绿 / 画意卡）；Z.113 的
     yunamo hero 版与 Z.60 的 feok 版都留在仓库，改路由即一键回滚。
     全站视觉由 main.tsx 的 noxc-reverie-design 收口，后端 / API 未动。 */
  '/': HomeReverieInitialPage,
  '/index.html': HomeReverieInitialPage,
  '/login': LoginPage,
  '/login.html': LoginPage,
  '/home': HomeReverieInitialPage,
  '/home.html': HomeReverieInitialPage,
  '/dashboard': DashboardPage,
  '/dashboard.html': DashboardPage,
  '/domain': DomainPage,
  '/domain.html': DomainPage,
  '/register': RegisterPage,
  '/checkout': CheckoutPage,
  '/checkout.html': CheckoutPage,
  '/register.html': RegisterPage,
  '/whois': WhoisPage,
  '/whois.html': WhoisPage,
  '/admin': AdminPage,
  '/admin.html': AdminPage,
  '/chat': ChatPage,
  '/chat.html': ChatPage,
  '/tickets': TicketsPage,
  '/tickets.html': TicketsPage,
  '/transfer': TransferPage,
  '/transfer.html': TransferPage,
  '/rewards': RewardsPage,
  '/rewards.html': RewardsPage,
  '/profile': ProfilePage,
  '/profile.html': ProfilePage,
  '/terms': TermsPage,
  '/terms.html': TermsPage,
  '/report': ReportPage,
  '/report.html': ReportPage,
  '/abuse': ReportPage,
  '/abuse.html': ReportPage,
  '/showcase': ShowcasePage,
  '/showcase.html': ShowcasePage,
  /* NodeLoc 能量兑换：独立直达页，和 /docs 一样可直接打开 / 刷新 */
  '/energy': EnergyPage,
  '/energy.html': EnergyPage,
  /* API 控制台：管理员逐用户授权，独立直达页（和 /docs 一样可刷新 / 外链） */
  '/api-console': ApiConsolePage,
  '/api-console.html': ApiConsolePage,
  /* Z.64：电脑 / iPad 工作区四页（订单 / 余额 / 优惠券 / 邀请） */
  '/orders': OrdersPage,
  '/orders.html': OrdersPage,
  '/balance': BalancePage,
  '/balance.html': BalancePage,
  '/coupons': CouponsPage,
  '/coupons.html': CouponsPage,
  '/invite': InvitePage,
  '/invite.html': InvitePage,
  /* Z.65：独立公告页，与全站公告横幅同读 /api/config 的 announcement */
  '/ads': AdsPage,
  '/ads.html': AdsPage,
  '/announcements': AnnouncementsPage,
  /* Z.128 · 开放登录：所有人可申请接入 Noxc OAuth，AI 自动审核 */
  '/open-login': OpenLoginPage,
  '/open-login.html': OpenLoginPage,
  '/announcements.html': AnnouncementsPage,
};

function keyOf(pathname: string): string {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (ROUTES[p]) return p;
  // Cloudflare Assets 会把 /xxx.html 规范化成 /xxx，两种都认
  if (ROUTES[p + '.html']) return p + '.html';
  return '/';
}

/** 站内链接走 SPA，不刷新整页（外链 / 新窗口 / 锚点保持原行为） */
function isInternal(href: string): boolean {
  if (!href) return false;
  if (/^(https?:|mailto:|tel:|#|javascript:|data:)/i.test(href)) return false;
  if (/\.(css|js|png|jpe?g|ico|svg|webp|json|txt|woff2?|zip|pdf)(\?|$)/i.test(href)) return false;
  const path = href.split(/[?#]/)[0];
  return !!ROUTES[path] || !!ROUTES[path + '.html'];
}

/**
 * 2026-12-06 科技感改版：首页 Hero 重新挂上 WebGL 云层背景板，
 * 由 Home.tsx 在自己的 useEffect 里挂载、切页时停止。
 * 这里保持 App 只管路由，不在全局重复挂载，避免两个 rAF 抢同一块 canvas。
 * 云层纯前端、零 fetch / 零 D1；暂停动效时只画一帧静态云。
 */
/**
 * Z.61 · 全站共享 feok.uk 源码导航（mobile-bar + 抽屉 + desktop-sidebar）。
 * 首页与 dashboard 等所有内页都走这一份，不再首页一套 / 控制台一套。
 * 导航交互与登录态入口由 mountFeokNav 统一接线；内容区保留本站真实功能，
 * 内页自带的旧 topbar / sidebar 由 wiring-nav.css 收掉。
 */
function FeokShell({ children, workspace }: { children: ReactNode; workspace: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [user, setUser] = useState<any>(() => readUserCache());
  useEffect(() => {
    let alive = true;
    const timer: any = { id: 0 };
    const probe = (retry: number) => {
      authProbe().then((u) => {
        if (!alive) return;
        if (u) { setUser(u); return; }
        /* Z.79 · 首次探测失败（网络抖动）时重试一次，避免侧栏整页停在「登录」 */
        if (retry < 2) timer.id = window.setTimeout(() => probe(retry + 1), 900);
      });
    };
    probe(0);
    return () => { alive = false; if (timer.id) window.clearTimeout(timer.id); };
  }, []);
  /* Z.114 · 整个站回到 Uiverse Reverie 初版（b58c18d 时期）：那时没有
     Z.61 的全站 feok 导航（mobile-bar / 抽屉 / desktop-sidebar），所有页面
     用各自的顶栏 / 侧栏，由 reverie.css 最后一层统一收口视觉与手机适配。
     buildFeokNav / mountFeokNav 与 feok 真源码留在仓库（Z.113 及更早回归
     仍逐字校验），不再挂到任何页面；改回本段即恢复全站 feok 壳。 */
  useEffect(() => { if (!workspace) return; return mountFeokNav(ref.current, user); }, [user, workspace]);
  return <div className="reverie-shell">{children}</div>;
}

export default function App() {
  const [key, setKey] = useState(() => keyOf(window.location.pathname) + window.location.search);

  useEffect(() => {
    const onPop = () => setKey(keyOf(window.location.pathname) + window.location.search);
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const a = t?.closest?.('a') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!isInternal(href) || a.target === '_blank' || a.hasAttribute('download')) return;
      // 只允许左键、无修饰键；hash 变化仍交给浏览器
      // 点击这一瞬间并行发起目标页首屏 GET，然后**立即**换页。
      // 不再播过渡、不再把导航延后 200~1400ms：响应慢的主要来源就是那层等待。
      // 目标页 api.get 会直接复用这条在飞的预取，零重复请求。
      e.preventDefault();
      void prefetchRoute(href);
      navigate(href);
    };
    /* Z.83 · 悬停 / 按下即预取目标页首屏数据（不是等点击那一刻才发）：
       指针进入站内链接或手指按下时 prefetchRoute，点击时数据往往已经在手，
       配合就绪门控收紧到 320ms，切页基本瞬时。prefetch 自带 6s TTL 与去重。 */
    const onWarm = (e: Event) => {
      const t = e.target as HTMLElement | null;
      const a = t?.closest?.('a') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (isInternal(href) && a.target !== '_blank' && !a.hasAttribute('download')) void prefetchRoute(href);
    };
    window.addEventListener('popstate', onPop);
    document.addEventListener('click', onClick);
    document.addEventListener('pointerover', onWarm, { passive: true });
    document.addEventListener('pointerdown', onWarm, { passive: true });
    document.addEventListener('touchstart', onWarm, { passive: true });
    return () => {
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerover', onWarm);
      document.removeEventListener('pointerdown', onWarm);
      document.removeEventListener('touchstart', onWarm);
    };
  }, []);

  useLayoutEffect(() => {
    // 每次路由挂载递增世代：上一页还没结算完的就绪回调随即作废，
    // 不会把这一页的骨架提前放出来
    bumpPageGeneration();
    // 首屏数据没到齐前整页先藏着：否则骨架里的占位「0 / 欢迎回来 /
    // 默认头像」会先露一帧，之后数据分几波补上，就是「一阶段二阶段三阶段」。
    // refreshRuntime() 在全部首屏 GET 结算后统一把 data-ready 置 1，整屏同帧出现。
    document.querySelectorAll('.page-root').forEach((el) => {
      (el as HTMLElement).dataset.ready = '0';
    });
    // 控制器异常时的兜底：1.2 秒后强制放出，绝不把整屏藏太久。
    // 过渡层移除后不再需要「等动画 + 等数据」双重门控，慢接口也先让用户看到页面。
    const failsafe = window.setTimeout(() => {
      document.querySelectorAll('.page-root[data-ready="0"]').forEach((el) => {
        (el as HTMLElement).dataset.ready = '1';
      });
    }, 520);

    // 语言切换器与翻译在每次切页后补挂（内部幂等）。
    // 用 layout effect 而非 effect：绘制前就完成首次翻译，英文模式不会先闪一帧中文。
    try { startI18n(); } catch { /* 不影响页面功能 */ }
    return () => window.clearTimeout(failsafe);
  }, [key]);

  const Page = ROUTES[keyOf(window.location.pathname)] || HomePage;
  // Z.53：统一 UI 状态层 + 路由级错误边界。两者都不接管 i18n / 主题 / 会话的
  // 既有真源，也不改页面 DOM；key 变化会卸载旧页面（cleanupPage 清事件与定时器），
  // 同时重置错误边界，不会把上一页的异常带到下一页。
  return <FeokShell workspace={keyOf(window.location.pathname) !== '/'}><UiProvider><RouteBoundary key={key}><Page key={key} /></RouteBoundary></UiProvider></FeokShell>;
}
