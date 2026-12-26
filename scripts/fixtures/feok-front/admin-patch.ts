/**
 * Z.68 · 后台门户业务接线（非视觉改写）
 *
 * 每条显式列出、可逐条核对；视觉类名与真源结构一律原样保留。
 * 镜像是 Mock API 渲染的演示数据，本站绝不照搬那些数字与死链：
 * 大数卡接 /api/admin/stats，状态卡接 /api/admin/subdomains，
 * 模块瓦片只指向本站真实存在的功能（tab / 路由），没有对应功能的两块直接移除。
 */

/** 模块瓦片 → 本站真实功能（tab 由 mountFeokAdminPortal 触发经典控制台对应 tab）。 */
export const ADMIN_MODULE_LINKS: Array<{ from: string; href: string; tab?: string; label?: string; desc?: string }> = [
  { from: 'admin-root-domains.html', href: '/admin?tab=settings', tab: 'settings', label: '根域名', desc: '管理生效后缀与名称服务器' },
  { from: 'admin-domains.html', href: '/admin?tab=subs', tab: 'subs', label: '域名', desc: '管理所有用户域名' },
  { from: 'admin-pending-domains.html', href: '/admin?tab=pending', tab: 'pending', label: '待激活域名', desc: '待审核申请' },
  { from: 'admin-users.html', href: '/admin?tab=users', tab: 'users', label: '用户', desc: '管理平台用户与配额' },
  { from: 'admin-orders.html', href: '/admin?tab=settings', tab: 'settings', label: '订单', desc: '最近 100 笔能量订单' },
  { from: 'admin-coupons.html', href: '/rewards', label: '兑换码', desc: '派发永久化 / 配额券' },
  { from: 'admin-announcements.html', href: '/announcements', label: '公告', desc: '查看站点公告' },
  { from: 'admin-pages.html', href: 'https://docs.noxc.uk', label: '文档', desc: '使用文档与 API 参考' },
  { from: 'admin-settings.html', href: '/admin?tab=settings', tab: 'settings', label: '系统设置', desc: '配置平台设置' },
];

/** 本站没有对应功能的镜像瓦片（不摆死链，也不编造演示页）。 */
export const ADMIN_MODULE_DROPS = [
  { from: 'admin-scan-status.html', why: '本站无 scanner / VirusTotal 模块，AI 审核状态在经典控制台 settings tab 内可见' },
  { from: 'admin-cyberpanel.html', why: '本站无 CyberPanel 托管面板，不摆无法打开的入口' },
];

export const FEOK_ADMIN_PATCH: Array<{ from: RegExp; to: string; why: string }> = [
  { from: /乐子Domain/g, to: 'Noxc', why: '品牌名本站化（其余文案照抄镜像）' },
  { from: /data-path="\/admin"/g, to: 'data-path="/admin"', why: '真源 portal 的 data-path 保留，供后台样式精确命中' },
  /* 三张大数卡：镜像里 1280 / 1520 / NL12800.00 都是 Mock 演示数据，
     本站改成占位 —，由 mountFeokAdminPortal 填 /api/admin/stats 的真实值。
     第三张「总收入」本站没有收入聚合口径，改成真实存在的「DNS 记录数」。 */
  { from: /<p class="font-mono text-3xl font-medium tracking-tight text-y-text">1280<\/p>/g,
    to: '<p class="font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-metric="users">—</p>',
    why: '总用户数改真实 /api/admin/stats.users' },
  { from: /<p class="font-mono text-3xl font-medium tracking-tight text-y-text">1520<\/p>/g,
    to: '<p class="font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-metric="domains">—</p>',
    why: '总域名数改真实 /api/admin/stats.subdomains' },
  { from: /<p class="y-label">总收入<\/p>/g, to: '<p class="y-label">DNS 记录数</p>',
    why: '本站无收入聚合口径，换成 stats.records，不编造 NL 金额' },
  { from: /<p class="font-mono text-3xl font-medium tracking-tight text-y-text">NL12800\.00<\/p>/g,
    to: '<p class="font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-metric="records">—</p>',
    why: 'DNS 记录数由 /api/admin/stats.records 填充' },
  { from: /<p class="text-xs text-y-faint">来自付费域名<\/p>/g,
    to: '<p class="text-xs text-y-faint">全站解析记录</p>', why: '副标题跟随真实口径' },
  /* 状态筛选五卡：形状照抄 admin-domains.html，口径换成本站 STATUS_MAP。 */
  { from: /<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-mint"><\/span> 正常<\/span>[\s\S]*?<\/button>/g,
    to: '<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-mint"></span> 已开通</span><span class="mt-2 block font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-status="approved">—</span></button>',
    why: '正常 → 本站 approved（已开通）' },
  { from: /<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-danger"><\/span> 已过期<\/span>[\s\S]*?<\/button>/g,
    to: '<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-warn"></span> 待审核</span><span class="mt-2 block font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-status="pending">—</span></button>',
    why: '本站无 expired 状态，换成 pending（待审核）' },
  { from: /<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-warn"><\/span> 已暂停<\/span>[\s\S]*?<\/button>/g,
    to: '<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-warn"></span> 已停用</span><span class="mt-2 block font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-status="suspended">—</span></button>',
    why: '已暂停 → 本站 suspended（已停用）' },
  { from: /<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-danger"><\/span> 滥用<\/span>[\s\S]*?<\/button>/g,
    to: '<span class="y-label flex items-center gap-2"><span aria-hidden="true" class="y-dot bg-y-danger"></span> 已驳回</span><span class="mt-2 block font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-status="rejected">—</span></button>',
    why: '本站无 abuse 状态，换成 rejected（已驳回）' },
  { from: /<span class="y-label flex items-center gap-2"> 全部域名<\/span>[\s\S]*?<\/button>/g,
    to: '<span class="y-label flex items-center gap-2"> 全部域名</span><span class="mt-2 block font-mono text-3xl font-medium tracking-tight text-y-text" data-admin-status="all">—</span></button>',
    why: '全部域名数由 /api/admin/subdomains 真实长度填充' },
];
