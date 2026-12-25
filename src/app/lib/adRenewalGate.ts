/**
 * Z.104 · 广告到期强制续期弹窗（一定且无法关闭）
 *
 * 与欠能量闸门同款：挂在 React 之外，任何页面都生效；服务端另有硬闸门
 * （403 ADS_RENEWAL_REQUIRED），绕过前端也绕不过决策。
 *
 * 「无法关闭」的具体口径：
 *   · 无关闭按钮、无 X、无 ESC、无点击遮罩关闭、无定时消失；
 *   · body overflow hidden + 顶层 z-index，背景完全不可交互；
 *   · capture 阶段吞掉 Esc / 退格 / F5 之外的导航键与右键菜单；
 *   · 唯一出口是「续期（扣 500 NL）」或「不续期并下架」，且必须由服务端
 *     确认成功后才重查，全部到期广告决策完遮罩才移除。
 */
/* 刻意不 import runtime 的 api：那会形成 runtime ↔ gate 的循环依赖。
   这里用原生 fetch 保证每次都是真查（不走 sharedGet 缓存），决策后立刻见效。
   焦点陷阱走独立的 modalTrap 模块，同样避开循环依赖。 */
import { trapModal } from './modalTrap';

const gateGet = async (p: string): Promise<any> => {
  const r = await fetch(p, { credentials: 'same-origin', headers: { 'X-Lang': 'zh' } });
  return r.json().catch(() => null);
};
const gatePost = async (p: string): Promise<any> => {
  const r = await fetch(p, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Lang': 'zh' }, body: '{}',
  });
  const d: any = await r.json().catch(() => ({}));
  if (!d.success) throw new Error(d.message || '操作失败，请稍后重试');
  return d;
};

const OVERLAY_ID = 'noxc-ad-renewal-overlay';
const esc = (v: any): string => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
} as Record<string, string>)[ch]);

type GateAd = {
  id: number; logoUrl: string; title: string; copy: string;
  status: string; decisionPending: boolean; expiresAt: number;
};
type GateView = { blocked: boolean; ads: GateAd[]; priceNL: number; periodDays: number; balance: number };

let bound = false;

let gateTrapRelease: ((opts?: { restoreFocus?: boolean }) => void) | null = null;
let gateTrigger: HTMLElement | null = null;
function removeOverlay(): void {
  const el = document.getElementById(OVERLAY_ID);
  if (el) el.remove();
  document.body.style.overflow = '';
  if (gateTrapRelease) gateTrapRelease();
  gateTrapRelease = null;
  gateTrigger = null;
}

/** 吞掉一切试图关掉弹窗的键盘/鼠标路径（只留刷新 F5 / Cmd+R 之类给浏览器）。 */
function bindKeys(): void {
  if (bound) return;
  bound = true;
  const swallow = (e: Event) => {
    if (!document.getElementById(OVERLAY_ID)) return;
    const k = e as KeyboardEvent;
    /* Escape / 返回 / 空格滚动等：一律挡在遮罩内 */
    if (['Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(k.key)) {
      e.preventDefault(); e.stopPropagation();
    }
  };
  window.addEventListener('keydown', swallow, true);
  window.addEventListener('keyup', swallow, true);
  window.addEventListener('contextmenu', (e) => {
    if (document.getElementById(OVERLAY_ID)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}

function renderOverlay(d: GateView): void {
  bindKeys();
  let el = document.getElementById(OVERLAY_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = OVERLAY_ID;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '广告到期续期');
    el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;' +
      'align-items:center;justify-content:center;padding:16px;overflow:auto;' +
      'background:rgba(6,9,16,.97);backdrop-filter:blur(8px);';
    document.body.appendChild(el);
  }
  document.body.style.overflow = 'hidden';
  const price = Number(d.priceNL || 500);
  const rows = (d.ads || []).map((a) =>
    '<div style="display:flex;gap:12px;align-items:flex-start;padding:12px;border:1px solid #2b3550;' +
    'border-radius:10px;margin-top:10px;background:#101725">' +
    (a.logoUrl ? '<img src="' + esc(a.logoUrl) + '" alt="" style="width:38px;height:38px;border-radius:9px;' +
      'object-fit:cover;flex:none;background:#1b2438">' : '') +
    '<div style="min-width:0;flex:1"><div style="font-size:13px;font-weight:700;color:#eef3ff">' +
    esc(a.title) + ' <span style="font-size:10px;color:#f2c14e;border:1px solid #6b5a2a;' +
    'border-radius:8px;padding:1px 6px;margin-left:4px">广告推广</span></div>' +
    '<div style="font-size:11.5px;color:#9aa8c2;margin-top:4px;line-height:1.6">' + esc(a.copy) + '</div>' +
    '<div style="font-size:11px;color:#7f8da8;margin-top:4px">已于 ' +
    esc(new Date(Number(a.expiresAt)).toLocaleString('zh-CN')) + ' 到期，展示已暂停</div></div></div>').join('');

  el.innerHTML = '<div style="width:min(560px,100%);background:#141b2b;color:#eef3ff;' +
    'border:1px solid #2b3550;border-radius:10px;padding:22px;' +
    'box-shadow:0 24px 80px rgba(0,0,0,.6)">' +
    '<div style="font-size:11px;letter-spacing:.12em;color:#8b9ab8">NOXC · 广告推广位</div>' +
    '<h2 style="margin:8px 0 6px;font-size:21px;color:#eef3ff">广告已到期，请选择续期</h2>' +
    '<p style="margin:0 0 12px;font-size:13px;line-height:1.75;color:#c3cee3">' +
    '你的 <b>' + (d.ads || []).length + ' 条广告</b> 已到期，展示已自动暂停。' +
    '续期 <b>' + price + ' 能量（NL）/ ' + Number(d.periodDays || 30) + ' 天</b> 立即恢复展示；' +
    '选择不续期则立即下架。此弹窗无法关闭，必须二选一。' +
    '</p>' +
    '<div style="font-size:12px;color:#9aa8c2">当前余额：<b style="color:#eef3ff">' +
    Number(d.balance || 0) + ' NL</b></div>' +
    '<div id="adGateMsg" style="font-size:12.5px;color:#f0b4b4;min-height:18px;margin-top:8px"></div>' +
    '<div style="margin-top:6px;max-height:40vh;overflow:auto">' + rows + '</div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">' +
    '<button class="btn primary" id="adGateRenewAll" style="border-radius:8px">续期（' + price + ' NL）→</button>' +
    '<button class="btn ghost" id="adGateDeclineAll" style="border-radius:8px">不续期，下架广告</button>' +
    '</div>' +
    '<p style="margin:14px 0 0;font-size:12px;line-height:1.7;color:#8b9ab8">' +
    '余额不足？<a href="/balance" target="_blank" rel="noopener" style="color:#8bb6ff">在新标签打开「余额」页充值</a>，' +
    '充完回到这里点续期即可；弹窗会一直等你决策，不会自动消失。' +
    '</p></div>';

  const setMsg = (s: string) => {
    const m = document.getElementById('adGateMsg');
    if (m) m.textContent = s;
  };
  const act = async (kind: 'renew' | 'decline', one?: number) => {
    const list = one ? (d.ads || []).filter((a) => a.id === one) : (d.ads || []);
    if (!list.length) return;
    setMsg(kind === 'renew' ? '正在扣费续期…' : '正在下架…');
    for (const a of list) {
      try {
        await gatePost(`/api/ads/${a.id}/${kind === 'renew' ? 'renew' : 'decline'}`);
      } catch (e: any) {
        setMsg(e?.message || '操作失败，请稍后重试');
        return;
      }
    }
    /* 服务端确认后才重查：还有未决策广告就重绘，绝不提前放行 */
    const r = await gateGet('/api/ads/renewal-gate');
    if (r?.success && r.blocked) renderOverlay(r);
    else removeOverlay();
  };
  /* 强制闸门：只加焦点陷阱，不给 Esc 关闭（故意不可关闭，勿改） */
  if (gateTrapRelease) gateTrapRelease({ restoreFocus: false });
  gateTrapRelease = trapModal(el, {
    trigger: gateTrigger || undefined,
    onTrigger: (t) => { gateTrigger = t; },
  });
  (el.querySelector('#adGateRenewAll') as HTMLElement | null)!.onclick = () => void act('renew');
  (el.querySelector('#adGateDeclineAll') as HTMLElement | null)!.onclick = () => void act('decline');
}

/** 页面加载时检查；force=true 用于服务端已返回 ADS_RENEWAL_REQUIRED 时强制复查。 */
export async function mountAdRenewalGate(force = false): Promise<void> {
  if (!force && document.getElementById(OVERLAY_ID)) return;
  const r = await gateGet('/api/ads/renewal-gate');
  if (r?.success && r.blocked) renderOverlay(r);
  else removeOverlay();
}
