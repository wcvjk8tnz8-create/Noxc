/**
 * Liquid Glass 按钮材质层 · 与 src/app/styles/liquid-glass.css 逐字同源。
 * SPA 全局由 main.tsx 最后 import；Energy / ApiConsole 用 <style> 注入，
 * 根域名单屏页由 emit-static-pages 写进 head。回归会比对两份内容一致。
 * 不引入任何依赖、不跑 WebGL、不改尺寸与布局。
 */
export const liquidGlassCss = String.raw`/* Noxc · Liquid Glass Buttons · 全站按钮材质层
   参考 liquidglass.onemorethink.dev 的 GlassButton：半透明玻璃 + 背景折射模糊 +
   顶部高光内阴影 + 细亮边 + 悬浮时轻微光变。只换「材质」，不碰尺寸 / 间距 /
   圆角 / 字重 / 布局，也不改各皮肤原有形状与选中态。
   本层最后加载，用 html body 前缀 + !important 压过 design-system / nodeloc-skin
   的实色填充；所有色值集中定义在下方令牌，明暗两套自动跟随。 */

:root {
  --lgb-glass: linear-gradient(152deg, rgba(255,255,255,.76) 0%, rgba(255,255,255,.48) 56%, rgba(226,238,255,.40) 100%);
  --lgb-tint: linear-gradient(152deg, rgba(37,99,235,.88) 0%, rgba(59,130,246,.70) 58%, rgba(96,165,250,.60) 100%);
  --lgb-stroke: rgba(255,255,255,.90);
  --lgb-ink: #142033;
  --lgb-ink-strong: #0b1626;
  --lgb-blur: blur(18px) saturate(180%);
  --lgb-sh: 0 10px 26px rgba(10,27,51,.12), 0 2px 8px rgba(10,27,51,.06),
            inset 0 1px 0 rgba(255,255,255,.95), inset 0 -1px 0 rgba(10,27,51,.06);
  --lgb-sh-hover: 0 14px 32px rgba(10,27,51,.18), 0 3px 10px rgba(10,27,51,.08),
                  inset 0 1px 0 rgba(255,255,255,1), inset 0 -1px 0 rgba(10,27,51,.05);
  --lgb-sh-tint: 0 12px 30px rgba(37,99,235,.28), 0 2px 8px rgba(37,99,235,.14),
                 inset 0 1px 0 rgba(255,255,255,.55), inset 0 -1px 0 rgba(10,27,51,.12);
  --lgb-danger: #b42338;
  --lgb-ok: #1268c3;
}

html[data-theme="dark"] {
  --lgb-glass: linear-gradient(152deg, rgba(38,54,82,.74) 0%, rgba(24,36,58,.58) 56%, rgba(30,48,76,.50) 100%);
  --lgb-tint: linear-gradient(152deg, rgba(59,130,246,.78) 0%, rgba(37,99,235,.62) 58%, rgba(96,165,250,.48) 100%);
  --lgb-stroke: rgba(214,231,255,.22);
  --lgb-ink: #f2f7ff;
  --lgb-ink-strong: #ffffff;
  --lgb-sh: 0 10px 26px rgba(0,0,0,.42), 0 2px 8px rgba(0,0,0,.28),
            inset 0 1px 0 rgba(255,255,255,.20), inset 0 -1px 0 rgba(0,0,0,.20);
  --lgb-sh-hover: 0 14px 32px rgba(0,0,0,.52), 0 3px 10px rgba(0,0,0,.34),
                  inset 0 1px 0 rgba(255,255,255,.30), inset 0 -1px 0 rgba(0,0,0,.18);
  --lgb-sh-tint: 0 12px 30px rgba(0,0,0,.40), 0 2px 8px rgba(37,99,235,.22),
                 inset 0 1px 0 rgba(255,255,255,.34), inset 0 -1px 0 rgba(0,0,0,.20);
  --lgb-danger: #ff8fa3;
  --lgb-ok: #8ecbff;
}

/* 独立页与根域名单屏页没有 data-theme，跟随系统深浅 */
@media (prefers-color-scheme: dark) {
  html[data-lg-root]:not([data-theme="light"]) {
    --lgb-glass: linear-gradient(152deg, rgba(38,54,82,.74) 0%, rgba(24,36,58,.58) 56%, rgba(30,48,76,.50) 100%);
    --lgb-tint: linear-gradient(152deg, rgba(59,130,246,.78) 0%, rgba(37,99,235,.62) 58%, rgba(96,165,250,.48) 100%);
    --lgb-stroke: rgba(214,231,255,.22);
    --lgb-ink: #f2f7ff;
    --lgb-ink-strong: #ffffff;
    --lgb-sh: 0 10px 26px rgba(0,0,0,.42), 0 2px 8px rgba(0,0,0,.28),
              inset 0 1px 0 rgba(255,255,255,.20), inset 0 -1px 0 rgba(0,0,0,.20);
    --lgb-sh-hover: 0 14px 32px rgba(0,0,0,.52), 0 3px 10px rgba(0,0,0,.34),
                    inset 0 1px 0 rgba(255,255,255,.30), inset 0 -1px 0 rgba(0,0,0,.18);
    --lgb-sh-tint: 0 12px 30px rgba(0,0,0,.40), 0 2px 8px rgba(37,99,235,.22),
                   inset 0 1px 0 rgba(255,255,255,.34), inset 0 -1px 0 rgba(0,0,0,.20);
    --lgb-danger: #ff8fa3;
    --lgb-ok: #8ecbff;
  }
}

/* ── 1 · 所有按钮：玻璃材质 ──────────────────────────────────────────────
   A 组是全站按钮类；B 组是裸 button 兜底（排除需要保留选中态 /
   状态的选项卡、预设卡、套餐卡与第三方滑块 / OAuth 组件）。 */
html body :is(
  .btn, a.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .np-pay,
  .rv-pill, .rv-ask-btn, .zx-nav-cta, .zx-nav-btn, .zx-search-btn,
  .root-picker-btn, .ak-copy, .st-submit, .pc-av-btn,
  input[type="submit"], input[type="button"]
),
html body button:not(:is(
  .np-plan, .root-opt, .tab, .ak-tab, .preset, .seg button,
  [class*="tdcap"], [class*="td-oauth"],
  .primary, .danger, .ok, .ink, [data-no-glass]
)) {
  background: var(--lgb-glass) !important;
  background-image: var(--lgb-glass) !important;
  border: 1px solid var(--lgb-stroke) !important;
  color: var(--lgb-ink) !important;
  box-shadow: var(--lgb-sh) !important;
  backdrop-filter: var(--lgb-blur) !important;
  -webkit-backdrop-filter: var(--lgb-blur) !important;
  text-shadow: none !important;
  filter: none !important;
}

/* ── 2 · 主按钮：tinted 玻璃（对应 GlassButton material="tinted"） ─────── */
html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .np-pay, .rv-pill, .rv-ask-btn, .zx-nav-cta, .zx-nav-btn, .zx-search-btn, .st-submit, input[type="submit"]):is(.primary, .ink),
html body button:is(.primary, .ink) {
  background: var(--lgb-tint) !important;
  background-image: var(--lgb-tint) !important;
  border-color: rgba(255,255,255,.48) !important;
  color: #fff !important;
  box-shadow: var(--lgb-sh-tint) !important;
}
html[data-theme="dark"] body :is(.btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn):is(.primary, .ink) {
  border-color: rgba(214,231,255,.28) !important;
}
@media (prefers-color-scheme: dark) {
  html[data-lg-root]:not([data-theme="light"]) body :is(.btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn):is(.primary, .ink) {
    border-color: rgba(214,231,255,.28) !important;
  }
}

/* ── 3 · 语义色：玻璃底 + 语义文字，不变成实色 ──────────────────────── */
html body :is(.btn, .btn-sm, .np-btn, .ak-btn, .op-btn):is(.danger, .ok),
html body button:is(.danger, .ok) {
  background: var(--lgb-glass) !important;
  background-image: var(--lgb-glass) !important;
  color: var(--lgb-ink) !important;
  backdrop-filter: var(--lgb-blur) !important;
  -webkit-backdrop-filter: var(--lgb-blur) !important;
}
html body :is(.btn, .btn-sm, .np-btn, .ak-btn, .op-btn).danger,
html body button.danger { color: var(--lgb-danger) !important; }
html body :is(.btn, .btn-sm, .np-btn, .ak-btn, .op-btn).ok,
html body button.ok { color: var(--lgb-ok) !important; }

/* ── 4 · 悬浮 / 按下：光变而非位移；动效关闭时完全静止 ────────────────── */
html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .np-pay, .rv-pill, .rv-ask-btn, .zx-nav-cta, .zx-nav-btn, .zx-search-btn, .root-picker-btn, input[type="submit"]):hover,
html body button:not(:is(.np-plan, .root-opt, .tab, .ak-tab, .preset, [class*="tdcap"], [class*="td-oauth"], [data-no-glass])):hover {
  background-image: var(--lgb-glass) !important;
  box-shadow: var(--lgb-sh-hover) !important;
  filter: brightness(1.04) !important;
  transform: translateY(-1px);
}
html body :is(.btn, .btn-sm, .np-btn, .ak-btn, .np-pay, .rv-pill, .rv-ask-btn):is(.primary, .ink):hover,
html body button:is(.primary, .ink):hover {
  background-image: var(--lgb-tint) !important;
  box-shadow: var(--lgb-sh-tint) !important;
}
html[data-motion="paused"] body :is(.btn, .np-btn, .ak-btn, button):hover,
html[data-motion="paused"] body :is(.btn, .np-btn, .ak-btn, button) {
  transform: none !important;
  transition: none !important;
}
@media (prefers-reduced-motion: reduce) {
  html body :is(.btn, .np-btn, .ak-btn, button) {
    transition: none !important;
    transform: none !important;
  }
}

/* ── 5 · 禁用 / 暂停申请：玻璃退场，保持可读 ──────────────────────────── */
html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn):disabled,
html body button:disabled,
html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn).is-apply-paused,
html body [data-apply-paused="1"].btn {
  opacity: .48 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  transform: none !important;
  cursor: not-allowed !important;
}

/* ── 6 · 焦点可见：保留键盘可达性 ────────────────────────────────────── */
html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn):focus-visible,
html body button:not(:is([class*="tdcap"], [class*="td-oauth"])):focus-visible {
  outline: 2px solid var(--lgb-ok) !important;
  outline-offset: 2px !important;
}

/* ── 7 · 降级：不支持背景模糊 / 用户要求减少透明 / 小屏省电 ──────────── */
@supports not ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
  html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn),
  html body button:not(:is(.np-plan, .root-opt, .tab, .ak-tab, .preset, [class*="tdcap"], [class*="td-oauth"], [data-no-glass])) {
    background: rgba(255,255,255,.94) !important;
    background-image: none !important;
    box-shadow: var(--lgb-sh) !important;
  }
  html[data-theme="dark"] body :is(.btn, .np-btn, .ak-btn),
  html[data-theme="dark"] body button:not(:is(.np-plan, .root-opt, .tab, .ak-tab, .preset, [class*="tdcap"], [class*="td-oauth"], [data-no-glass])) {
    background: rgba(24,34,52,.96) !important;
  }
}
@media (prefers-reduced-transparency: reduce) {
  html body :is(.btn, .btn-sm, .op-btn, .np-btn, .ak-btn, .rv-pill, .rv-ask-btn),
  html body button:not(:is(.np-plan, .root-opt, .tab, .ak-tab, .preset, [class*="tdcap"], [class*="td-oauth"], [data-no-glass])) {
    background: rgba(255,255,255,.94) !important;
    background-image: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
}
@media (max-width: 640px) {
  :root { --lgb-blur: blur(10px) saturate(150%); }
}
`;
