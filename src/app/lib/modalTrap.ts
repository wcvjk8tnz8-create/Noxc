/**
 * 共用模态焦点陷阱：记录触发元素、打开时移焦、Tab / Shift+Tab 循环、
 * Esc 交给调用方关闭、release 时回焦。
 *
 * 独立成模块而不是塞进 runtime：adRenewalGate 刻意不 import runtime
 * （runtime 反过来 import 它，会成环），SliderCaptcha 也不该为一个陷阱
 * 把整个 runtime 的副作用拉进来。runtime 再 re-export 本函数，
 * legacy 控制器仍从 runtime 拿。
 *
 * 多个陷阱可叠加（闸门盖在普通弹窗上等）：只有栈顶处理按键。
 * onEscape 缺省 = 不可关闭（强制闸门）：Esc 被吞掉，绝不放行到下层。
 */

export type TrapOptions = {
  /** Esc 时调用（关闭弹窗）；不给 = 强制闸门，Esc 只吞不关 */
  onEscape?: () => void;
  /** 初始焦点：元素或容器内选择器；缺省 [autofocus] → 首个可聚焦 → 容器本身 */
  initialFocus?: HTMLElement | string;
  /** 覆盖触发元素：同一弹窗被新内容覆盖时保留最初的触发元素，不叠加回焦链 */
  trigger?: HTMLElement | null;
  /** 回报实际记录的触发元素，供覆盖时沿用 */
  onTrigger?: (el: HTMLElement | null) => void;
};

export type TrapRelease = (opts?: { restoreFocus?: boolean }) => void;

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]',
].join(',');

type TrapEntry = { container: HTMLElement; onKey: (e: KeyboardEvent) => void };
const stack: TrapEntry[] = [];

/* 最近聚焦元素：动作按钮被 busy 禁用时会丢焦到 body，随后弹出的反馈
   弹窗仍要能回焦到它，故 trap 时 activeElement 为 body 就用它兜底。 */
let lastFocused: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t !== document.body) lastFocused = t;
  }, true);
}

function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    /* offsetParent 对 fixed 元素为 null，用 clientRects 判可见 */
    return el.getClientRects().length > 0;
  });
}

export function trapModal(container: HTMLElement, opts: TrapOptions = {}): TrapRelease {
  const active = document.activeElement as HTMLElement | null;
  const fallback = lastFocused && lastFocused.isConnected && !container.contains(lastFocused)
    ? lastFocused : null;
  const trigger = opts.trigger !== undefined
    ? opts.trigger
    : (active && active !== document.body && !container.contains(active) ? active : fallback);
  opts.onTrigger?.(trigger);

  const entry: TrapEntry = {
    container,
    onKey: (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== entry) return;   // 只栈顶处理
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        opts.onEscape?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables(container);
      if (!list.length) { e.preventDefault(); return; }
      const cur = document.activeElement as HTMLElement | null;
      const idx = cur ? list.indexOf(cur) : -1;
      if (e.shiftKey) {
        if (idx <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      } else if (idx === -1 || idx === list.length - 1) {
        e.preventDefault(); list[0].focus();
      }
    },
  };
  stack.push(entry);
  document.addEventListener('keydown', entry.onKey, true);

  /* 移焦：调用方须先让容器可见（加 .show / appendChild）再 trap */
  let target: HTMLElement | null = null;
  if (opts.initialFocus instanceof HTMLElement) target = opts.initialFocus;
  else if (typeof opts.initialFocus === 'string') {
    target = container.querySelector<HTMLElement>(opts.initialFocus);
  }
  if (!target || (target as HTMLButtonElement).disabled) {
    target = container.querySelector<HTMLElement>('[autofocus]:not([disabled])')
      || focusables(container)[0] || null;
  }
  if (target) target.focus();
  else {
    if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
    container.focus();
  }

  let released = false;
  return (relOpts?: { restoreFocus?: boolean }) => {
    if (released) return;
    released = true;
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    document.removeEventListener('keydown', entry.onKey, true);
    if (relOpts?.restoreFocus === false) return;
    if (trigger && trigger.isConnected && !container.contains(trigger)) trigger.focus();
  };
}
