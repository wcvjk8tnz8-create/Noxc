/**
 * Z.107 · 全站进站广告浮层（多条轮流，10 秒一个）
 *
 * 站长口径：「广告可以在每个地方 或者改成进入站点 显示一会广告这样
 *   只要有人投广告 有多个广告以上 轮流 就是10秒一个一个」。
 *
 * 做法（两个诉求一起覆盖，不叠第二套皮肤）：
 *   · 挂在 React 之外的 document.body 上 → SPA 切页不卸载，**每个页面都在**；
 *   · 进入站点时自动展开「一会」：每条 10 秒轮流，轮完一轮（最多 60 秒）
 *     自动收起成角标，角标常驻，点开继续轮播；
 *   · 只有 /api/ads/active 有活跃投放才挂 DOM，没广告时零节点零请求污染；
 *   · sessionStorage 保证一次进站只自动弹一次，刷新 / 切页不会反复打扰。
 *
 * 与 Z.104 的「到期续期弹窗（广告主专用、不可关闭）」严格分层：
 * 那个弹窗出现时本浮层让位隐藏，消失后恢复，绝不挡二选一。
 *
 * 零外链、零依赖、样式自包含；所有文案 / 地址都过 esc 与安全 URL 判定。
 */
const esc = (v: any): string => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
} as Record<string, string>)[ch]);

/** 每条广告停留 10 秒 */
export const AD_SPOT_INTERVAL_MS = 10 * 1000;
/** 自动展开最多 60 秒（轮完一轮或到上限即收起；角标仍常驻） */
export const AD_SPOT_AUTO_SHOW_MS = 60 * 1000;
const SESSION_KEY = 'noxc_ad_spot_auto_v1';
const ROOT_ID = 'noxc-ad-spot';
const MINI_ID = 'noxc-ad-spot-mini';
const STYLE_ID = 'noxc-ad-spot-css';
const GATE_ID = 'noxc-ad-renewal-overlay';

/** 服务端 safeLink / safeLogo 已挡过一轮，前端再防一次脏数据 / 旧缓存。 */
function safeHref(v: any): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/^\/(?!\/)[^\s"'<>]*$/.test(s)) return s;
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
}
function safeImg(v: any): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/\.svg(\?|$)/i.test(s)) return '';
  if (/^\/(?!\/)[^\s"'<>]*$/.test(s)) return s;
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
}

const CSS = `
#${ROOT_ID},#${MINI_ID}{box-sizing:border-box;font-family:inherit}
#${ROOT_ID}{position:fixed;right:18px;bottom:18px;z-index:2147483000;width:min(340px,calc(100vw - 24px));
  background:#141a28;border:1px solid #2b3852;border-radius:10px;padding:12px;
  box-shadow:0 12px 40px rgba(0,0,0,.45);color:#e8eefb}
#${ROOT_ID}[data-min="1"]{display:none}
#${ROOT_ID} .nas-head{display:flex;align-items:center;justify-content:space-between;gap:8px;
  font-size:10.5px;color:#8a9ab8;margin-bottom:9px}
#${ROOT_ID} .nas-tag{color:#f2c14e;border:1px solid rgba(242,193,78,.45);border-radius:8px;padding:2px 7px}
#${ROOT_ID} .nas-close{border:0;background:transparent;color:#8a9ab8;font-size:15px;line-height:1;
  cursor:pointer;padding:2px 6px;border-radius:6px;min-width:28px;min-height:28px}
#${ROOT_ID} .nas-close:hover{color:#e8eefb;background:rgba(255,255,255,.06)}
#${ROOT_ID} .nas-body{display:flex;gap:11px;align-items:center;min-width:0}
#${ROOT_ID} .nas-logo{width:46px;height:46px;flex:none;border-radius:10px;background:#22304a;
  background-size:cover;background-position:center;object-fit:cover;border:1px solid #2b3852}
#${ROOT_ID} .nas-main{min-width:0;flex:1}
#${ROOT_ID} .nas-title{display:block;font-size:13.5px;font-weight:600;color:#e8eefb;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#${ROOT_ID} .nas-copy{display:block;font-size:11.5px;color:#a5b2c9;margin-top:4px;line-height:1.5;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#${ROOT_ID} .nas-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px}
#${ROOT_ID} .nas-count{font-size:10.5px;color:#8a9ab8}
#${ROOT_ID} .nas-go{font-size:11.5px;color:#a9cbff;border:1px solid rgba(131,181,255,.4);
  border-radius:8px;padding:5px 10px;text-decoration:none;white-space:nowrap}
#${ROOT_ID} .nas-go[aria-disabled="true"]{opacity:.45;pointer-events:none}
#${ROOT_ID} .nas-bar{height:2px;background:#2b3852;border-radius:2px;margin-top:10px;overflow:hidden}
#${ROOT_ID} .nas-bar i{display:block;height:100%;width:0;background:#a9cbff;
  animation:nas-fill ${AD_SPOT_INTERVAL_MS}ms linear forwards}
@keyframes nas-fill{from{width:0}to{width:100%}}
#${MINI_ID}{position:fixed;right:18px;bottom:18px;z-index:2147483000;font-size:11px;min-height:28px;
  color:#f2c14e;background:#141a28;border:1px solid rgba(242,193,78,.45);border-radius:8px;
  padding:6px 12px;cursor:pointer}
#${MINI_ID}[data-hidden="1"]{display:none}
@media (prefers-reduced-motion: reduce){#${ROOT_ID} .nas-bar i{animation:none;width:100%}}
@media (max-width:600px){#${ROOT_ID},#${MINI_ID}{right:12px;bottom:12px}
  #${ROOT_ID}{width:calc(100vw - 24px);padding:11px}}
`;

type Spot = { logoUrl: string; title: string; copy: string; link: string };
type State = {
  items: Spot[]; idx: number; expanded: boolean;
  timer: any; autoHide: any; root: HTMLElement | null; mini: HTMLElement | null;
};
const state: State = { items: [], idx: 0, expanded: false, timer: null, autoHide: null, root: null, mini: null };
let mounted = false;

function cardHtml(a: Spot, i: number, n: number): string {
  const href = safeHref(a.link);
  const logo = safeImg(a.logoUrl);
  const img = logo
    ? `<img class="nas-logo" src="${esc(logo)}" alt="" loading="lazy">`
    : '<span class="nas-logo"></span>';
  return `<div class="nas-head"><span class="nas-tag">广告推广</span>
      <button class="nas-close" type="button" aria-label="收起广告">×</button></div>
    <div class="nas-body">${img}<span class="nas-main">
      <span class="nas-title">${esc(a.title)}</span>
      <span class="nas-copy">${esc(a.copy)}</span></span></div>
    <div class="nas-foot"><span class="nas-count">${i + 1} / ${n} · 每 10 秒轮换</span>
      ${href ? `<a class="nas-go" href="${esc(href)}" target="_blank" rel="noopener noreferrer">访问 →</a>`
            : '<span class="nas-go" aria-disabled="true">访问 →</span>'}</div>
    <div class="nas-bar"><i></i></div>`;
}

function render(): void {
  if (!state.root || !state.items.length) return;
  const n = state.items.length;
  state.idx = ((state.idx % n) + n) % n;
  state.root.innerHTML = cardHtml(state.items[state.idx], state.idx, n);
  const close = state.root.querySelector('.nas-close');
  if (close) close.addEventListener('click', () => collapse(true));
}

function startRotation(): void {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => {
    /* 续期弹窗在场时暂停轮换，不抢它的注意力 */
    if (document.getElementById(GATE_ID)) return;
    state.idx += 1;
    render();
  }, AD_SPOT_INTERVAL_MS);
}

function expand(auto: boolean): void {
  if (!state.root || !state.items.length) return;
  state.expanded = true;
  state.root.dataset.min = '0';
  if (state.mini) state.mini.dataset.hidden = '1';
  render();
  startRotation();
  if (state.autoHide) clearTimeout(state.autoHide);
  if (auto) {
    /* 进站显示「一会」：轮完一轮即收起，广告很多时最多 60 秒 */
    const duration = Math.min(state.items.length * AD_SPOT_INTERVAL_MS, AD_SPOT_AUTO_SHOW_MS);
    state.autoHide = setTimeout(() => collapse(false), duration);
  }
}

function collapse(remember: boolean): void {
  state.expanded = false;
  if (state.root) state.root.dataset.min = '1';
  if (state.mini) state.mini.dataset.hidden = '0';
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
  if (state.autoHide) { clearTimeout(state.autoHide); state.autoHide = null; }
  if (remember) {
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* 隐私模式忽略 */ }
  }
}

function inject(): void {
  if (!document.getElementById(STYLE_ID)) {
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  if (!state.root) {
    const el = document.createElement('aside');
    el.id = ROOT_ID;
    el.dataset.min = '1';
    el.setAttribute('role', 'complementary');
    el.setAttribute('aria-label', '广告推广');
    document.body.appendChild(el);
    state.root = el;
  }
  if (!state.mini) {
    const m = document.createElement('button');
    m.id = MINI_ID;
    m.type = 'button';
    m.dataset.hidden = '1';
    m.textContent = '广告推广';
    m.setAttribute('aria-label', '展开广告推广');
    m.addEventListener('click', () => expand(false));
    document.body.appendChild(m);
    state.mini = m;
  }
  /* 广告主到期续期弹窗（不可关闭）出现时让位，消失后恢复 */
  try {
    const obs = new MutationObserver(() => {
      const blocked = !!document.getElementById(GATE_ID);
      if (!state.root) return;
      state.root.style.visibility = blocked ? 'hidden' : '';
      if (state.mini) state.mini.style.visibility = blocked ? 'hidden' : '';
    });
    obs.observe(document.body, { childList: true });
  } catch { /* 老浏览器无 MutationObserver：不影响主流程 */ }
}

/** 挂在 React 之外，main.tsx 启动即调用；全站任意页面、任意 SPA 切页都在。 */
export function mountAdSpotlight(): void {
  if (mounted) return;
  mounted = true;
  void fetch('/api/ads/active', { credentials: 'same-origin' })
    .then((r) => r.json())
    .then((d: any) => {
      const list = Array.isArray(d?.items) ? d.items : [];
      state.items = list.filter((a: any) => a && (a.title || a.copy)).map((a: any) => ({
        logoUrl: String(a.logoUrl || ''), title: String(a.title || ''),
        copy: String(a.copy || ''), link: String(a.link || ''),
      }));
      /* 「只要有人投广告」：0 条就完全不挂 DOM */
      if (!state.items.length || d?.enabled === false) return;
      inject();
      let auto = true;
      try { auto = sessionStorage.getItem(SESSION_KEY) !== '1'; } catch { /* 忽略 */ }
      if (auto) expand(true);
      else {
        if (state.mini) state.mini.dataset.hidden = '0';
      }
    })
    .catch(() => { /* 接口挂了不破坏任何页面 */ });
}

/** 仅供回归：重置模块级单例，模拟新一次进站。 */
export function resetAdSpotlightForTest(): void {
  mounted = false;
  state.items = []; state.idx = 0; state.expanded = false;
  if (state.timer) clearInterval(state.timer);
  if (state.autoHide) clearTimeout(state.autoHide);
  state.timer = null; state.autoHide = null;
  state.root?.remove(); state.mini?.remove();
  state.root = null; state.mini = null;
  document.getElementById(STYLE_ID)?.remove();
}
