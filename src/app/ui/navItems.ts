import { SHELL_NAV } from '../lib/runtime';

/**
 * 导航数据层（Z.53，参考 feok-sub 的 components/navigation.tsx）
 *
 * 参考前端把「工作区 / 管理后台」写成两个数组，由 Navigation 按模式渲染，
 * 而不是每个页面各拼一段 HTML。本站 SHELL_NAV 本来就是数组真源，
 * 这里补上英文名与分组，给后续的组件化导航用；**不改 SHELL_NAV 本身**，
 * 既有侧栏仍按原逻辑渲染，避免一次改动影响全部页面。
 */
export interface NavItem {
  key: string;
  href: string;
  zh: string;
  en: string;
  group: string;
}

const EN_NAMES: Record<string, string> = {
  domains: 'Domains', register: 'Register Domain', whois: 'WHOIS Lookup',
  transfer: 'Transfer Domain',
  energy: 'NodeLoc Energy', rewards: 'Perpetual Domains', tickets: 'Support Tickets',
  chat: 'Community', profile: 'Profile', admin: 'Admin', sponsor: 'Sponsor',
};

export const WORKSPACE_NAV: NavItem[] = SHELL_NAV.map((n) => ({
  key: n.key,
  href: n.href,
  zh: n.name,
  en: EN_NAMES[n.key] || n.name,
  group: n.group || '控制台',
}));

export const ADMIN_NAV: NavItem[] = [
  { key: 'admin', href: '/admin', zh: '站点设置', en: 'Site Settings', group: '管理后台' },
  { key: 'partner', href: '/admin?tab=partner', zh: '合作方接入', en: 'Partner Access', group: '管理后台' },
  { key: 'api-console', href: '/api-console', zh: 'API 控制台', en: 'API Console', group: '管理后台' },
];

export const NAV_GROUPS = ['控制台', '资源管理', '用户中心', '系统', '其它'] as const;
