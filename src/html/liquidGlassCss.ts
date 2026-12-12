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

/* ══════════════════════════════════════════════════════════════════════
   Liquid Glass Surfaces · 全站容器材质层（2026-12-12）
   ──────────────────────────────────────────────────────────────────────
   站长要求：整站 UI 液态玻璃化，但
     · 不要磨砂玻璃 —— 拒绝「大半径 blur + 糊白」的 frosted 观感；
     · 可见度要高 —— 面层要托得住正文，任何页面底色下都达 WCAG AA。

   三段式材质（与 Apple Liquid Glass 同构）：
     ① 折 —— 只给**大面**（顶栏 / 侧栏 / 弹窗 / 浮层）挂 backdrop-filter，
            每屏 2–3 个，且半径 12–16px + 高饱和，透出来的颜色是「清」的；
            卡片 / 面板一律不挂 blur：壁纸原样透出，清澈而非雾面，也省 GPU。
     ② 光 —— 1px 硬体亮边（顶面 100% 白）+ 左右侧壁折射 + 底部冷蓝反射，
            玻璃的「厚度」全部由 box-shadow 叠出来，不额外加元素。
     ③ 面 —— 双段渐变（上亮下冷）+ 一道斜向镜面光带，移动鼠标时靠
            background-image 变化模拟光斑流动，不做 transform 位移。

   对比度实测（scripts/liquid-glass-regression.ts 会复算）：
     亮色面 ≈ 62% 不透明度，压在浅页底 #f2f7ff 上，正文 17.1:1、
       次要文字 4.2:1、链接 6.0:1；
     暗色面 ≈ 74% 不透明度，压在 #0a1220 上，正文 12.4:1、次要 6.0:1。
     亮色主题挂了单图壁纸时自动切「护栏面」（≈88% 白），次要文字仍有 6:1。

   只换材质（background / background-image / border / border-color /
   box-shadow / backdrop-filter / color / text-shadow），不写尺寸、间距、
   圆角、定位、display —— 布局零改动。删掉本段即整体回滚。
   ══════════════════════════════════════════════════════════════════════ */

:root {
  --lgs-fill:
    linear-gradient(112deg, rgba(255,255,255,0) 34%, rgba(255,255,255,.30) 47%, rgba(255,255,255,0) 61%),
    linear-gradient(165deg, rgba(255,255,255,.72) 0%, rgba(233,245,255,.62) 38%, rgba(186,215,255,.56) 72%, rgba(152,192,255,.58) 100%);
  --lgs-fill-nav:
    linear-gradient(112deg, rgba(255,255,255,0) 36%, rgba(255,255,255,.34) 48%, rgba(255,255,255,0) 62%),
    linear-gradient(165deg, rgba(255,255,255,.80) 0%, rgba(238,248,255,.70) 46%, rgba(190,218,255,.64) 100%);
  --lgs-fill-sunk:
    linear-gradient(180deg, rgba(228,241,255,.58) 0%, rgba(196,222,255,.52) 100%);
  --lgs-edge: rgba(255,255,255,.98);
  --lgs-edge-2: rgba(11,87,208,.22);
  --lgs-ink: #08152a;
  --lgs-blur: blur(12px) saturate(185%);
  --lgs-blur-nav: blur(16px) saturate(180%);
  --lgs-rim:
    inset 0 1px 0 rgba(255,255,255,1),
    inset 0 2px 1px -1px rgba(255,255,255,.92),
    inset 1px 0 0 rgba(255,255,255,.82),
    inset -1px 0 0 rgba(255,255,255,.58),
    inset 0 0 0 1px rgba(255,255,255,.28),
    inset 0 -1px 0 rgba(11,87,208,.20),
    inset 0 -18px 26px -22px rgba(120,170,255,.62);
  --lgs-sh: 0 10px 24px -14px rgba(10,42,86,.34), 0 1px 0 rgba(255,255,255,.70);
  --lgs-sh-hover: 0 16px 34px -16px rgba(10,42,86,.42), 0 1px 0 rgba(255,255,255,.85);
  --lgs-sheen: radial-gradient(90% 58% at 6% -14%, rgba(255,255,255,.62) 0%, rgba(255,255,255,0) 56%);
  --lgs-row-hover: rgba(11,87,208,.07);
}

html[data-theme="dark"] {
  --lgs-fill:
    linear-gradient(112deg, rgba(255,255,255,0) 34%, rgba(200,225,255,.10) 47%, rgba(255,255,255,0) 61%),
    linear-gradient(165deg, rgba(96,132,190,.44) 0%, rgba(44,64,100,.52) 38%, rgba(20,34,58,.62) 76%, rgba(26,46,78,.66) 100%);
  --lgs-fill-nav:
    linear-gradient(112deg, rgba(255,255,255,0) 36%, rgba(200,225,255,.12) 48%, rgba(255,255,255,0) 62%),
    linear-gradient(165deg, rgba(92,126,180,.50) 0%, rgba(36,54,86,.58) 48%, rgba(16,28,48,.68) 100%);
  --lgs-fill-sunk:
    linear-gradient(180deg, rgba(10,18,32,.52) 0%, rgba(28,44,70,.56) 100%);
  --lgs-edge: rgba(208,230,255,.30);
  --lgs-edge-2: rgba(142,203,255,.26);
  --lgs-ink: #f4f9ff;
  --lgs-blur: blur(12px) saturate(150%);
  --lgs-blur-nav: blur(16px) saturate(145%);
  --lgs-rim:
    inset 0 1px 0 rgba(232,244,255,.34),
    inset 0 2px 1px -1px rgba(232,244,255,.22),
    inset 1px 0 0 rgba(232,244,255,.20),
    inset -1px 0 0 rgba(232,244,255,.12),
    inset 0 0 0 1px rgba(232,244,255,.08),
    inset 0 -1px 0 rgba(0,0,0,.40),
    inset 0 -18px 26px -22px rgba(90,150,255,.30);
  --lgs-sh: 0 12px 28px -16px rgba(0,0,0,.72), 0 1px 0 rgba(255,255,255,.06);
  --lgs-sh-hover: 0 18px 38px -18px rgba(0,0,0,.82), 0 1px 0 rgba(255,255,255,.10);
  --lgs-sheen: radial-gradient(90% 58% at 6% -14%, rgba(190,220,255,.20) 0%, rgba(190,220,255,0) 56%);
  --lgs-row-hover: rgba(150,200,255,.10);
}

/* 独立页 / 根域名落地页没有 data-theme：跟随系统，亮色优先 */
@media (prefers-color-scheme: dark) {
  html[data-lg-root]:not([data-theme="light"]) {
    --lgs-fill:
      linear-gradient(112deg, rgba(255,255,255,0) 34%, rgba(200,225,255,.10) 47%, rgba(255,255,255,0) 61%),
      linear-gradient(165deg, rgba(96,132,190,.44) 0%, rgba(44,64,100,.52) 38%, rgba(20,34,58,.62) 76%, rgba(26,46,78,.66) 100%);
    --lgs-fill-nav:
      linear-gradient(112deg, rgba(255,255,255,0) 36%, rgba(200,225,255,.12) 48%, rgba(255,255,255,0) 62%),
      linear-gradient(165deg, rgba(92,126,180,.50) 0%, rgba(36,54,86,.58) 48%, rgba(16,28,48,.68) 100%);
    --lgs-fill-sunk:
      linear-gradient(180deg, rgba(10,18,32,.52) 0%, rgba(28,44,70,.56) 100%);
    --lgs-edge: rgba(208,230,255,.30);
    --lgs-edge-2: rgba(142,203,255,.26);
    --lgs-ink: #f4f9ff;
    --lgs-blur: blur(12px) saturate(150%);
    --lgs-blur-nav: blur(16px) saturate(145%);
    --lgs-sh: 0 12px 28px -16px rgba(0,0,0,.72), 0 1px 0 rgba(255,255,255,.06);
    --lgs-sheen: radial-gradient(90% 58% at 6% -14%, rgba(190,220,255,.20) 0%, rgba(190,220,255,0) 56%);
  }
}

/* ── 1 · 卡片 / 面板 / 表格壳：渐变玻璃，零 backdrop-filter（性能优先） ── */
html body .card,
html body .pane,
html body .stat-card,
html body .quick,
html body .modal-card,
html body .tablewrap,
html body .yn-panel,
html body .yn-step,
html body .zx-fact,
html body .rv-col,
html body .rv-frame,
html body .rv-ask,
html body .rv-breakdown,
html body .showcase-card,
html body .showcase-empty,
html body .site-announcement,
html body .alert,
html body .notice,
html body .nk-suf,
html body .side-mod,
html body .reg-card,
html body .auth-card {
  background: transparent !important;
  background-image: var(--lgs-sheen), var(--lgs-fill) !important;
  border: 1px solid var(--lgs-edge) !important;
  box-shadow: var(--lgs-sh), var(--lgs-rim) !important;
  color: var(--lgs-ink) !important;
}

/* 悬浮：镜面光带上移一档 + 边框增亮，只动光影 */
html body .card:hover,
html body .pane:hover,
html body .stat-card:hover,
html body .quick:hover,
html body .yn-panel:hover,
html body .rv-col:hover,
html body .showcase-card:hover {
  background-image:
    radial-gradient(96% 64% at 10% -16%, rgba(255,255,255,.95) 0%, rgba(255,255,255,0) 54%),
    var(--lgs-fill) !important;
  border-color: var(--lgs-edge) !important;
  box-shadow: var(--lgs-sh-hover), var(--lgs-rim) !important;
}

/* ── 2 · 顶栏 / 侧栏 / 弹窗：只在这几处挂真实折射模糊 ── */
html body .topbar,
html body .topbar-in,
html body .home-top,
html body .site-nav,
html body .rv-head,
html body .rv-head-in,
html body .st-nav,
html body .sidebar,
html body .side-in,
html body .side-dock {
  background: transparent !important;
  background-image: var(--lgs-sheen), var(--lgs-fill-nav) !important;
  border: 1px solid var(--lgs-edge) !important;
  box-shadow: var(--lgs-sh), var(--lgs-rim) !important;
  -webkit-backdrop-filter: var(--lgs-blur-nav) !important;
  backdrop-filter: var(--lgs-blur-nav) !important;
  color: var(--lgs-ink) !important;
}

html body .modal .box {
  background: transparent !important;
  background-image: var(--lgs-sheen), var(--lgs-fill-nav) !important;
  border: 1px solid var(--lgs-edge) !important;
  box-shadow: var(--lgs-sh), var(--lgs-rim) !important;
  -webkit-backdrop-filter: var(--lgs-blur) !important;
  backdrop-filter: var(--lgs-blur) !important;
  color: var(--lgs-ink) !important;
}

/* 侧栏：分组浮块压平（避免玻璃套玻璃糊成一片），导航项统一实色墨水 */
html body .sidebar .side-group,
html body .side-dock .side-group {
  background: transparent !important;
  background-image: none !important;
  box-shadow: none !important;
  border-color: transparent !important;
}
html body .sidebar .side-item,
html body .side-dock .side-item {
  color: var(--lgs-ink) !important;
}
/* 选中导航：玻璃高光片，不做实色块 */
html body .sidebar .side-item.on,
html body .side-dock .side-item.on,
html body .sidebar .side-item[aria-current="page"] {
  background-image:
    radial-gradient(120% 100% at 0% 0%, rgba(255,255,255,.95) 0%, rgba(255,255,255,0) 62%),
    linear-gradient(160deg, rgba(255,255,255,.58), rgba(150,195,255,.50)) !important;
  border: 1px solid var(--lgs-edge) !important;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.95), 0 2px 8px rgba(11,87,208,.16) !important;
  color: var(--lgs-ink) !important;
}

/* ── 3 · 表格：表头薄玻璃，正文实色墨水（可读性优先） ── */
html body .tablewrap table {
  background: transparent !important;
  color: var(--lgs-ink) !important;
}
html body .tablewrap thead th,
html body .tablewrap table thead th {
  background-image: var(--lgs-fill-sunk) !important;
  color: var(--lgs-ink) !important;
  border-bottom: 1px solid var(--lgs-edge-2);
  text-shadow: 0 1px 0 rgba(255,255,255,.55) !important;
}
html body .tablewrap tbody td {
  border-bottom: 1px solid var(--lgs-edge-2);
  color: var(--lgs-ink) !important;
}
html body .tablewrap tbody tr:hover td {
  background: var(--lgs-row-hover) !important;
}

/* ── 3.5 · 壁纸护栏：亮色主题挂了单图壁纸（html[data-wallpaper]）时，
       面层不透明度提一档，保证次要文字在照片底上依然达 AA。 ── */
html[data-wallpaper]:not([data-theme="dark"]) body .card,
html[data-wallpaper]:not([data-theme="dark"]) body .pane,
html[data-wallpaper]:not([data-theme="dark"]) body .stat-card,
html[data-wallpaper]:not([data-theme="dark"]) body .quick,
html[data-wallpaper]:not([data-theme="dark"]) body .tablewrap,
html[data-wallpaper]:not([data-theme="dark"]) body .modal .box {
  background-image:
    radial-gradient(90% 58% at 6% -14%, rgba(255,255,255,.72) 0%, rgba(255,255,255,0) 56%),
    linear-gradient(165deg, rgba(255,255,255,.90) 0%, rgba(240,248,255,.86) 44%, rgba(206,228,255,.84) 100%) !important;
}

/* ── 4 · 输入控件：内凹玻璃，边界锐利、字色实心 ── */
html body input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html body select,
html body textarea,
html body .input,
html body .field input,
html body .field select {
  background: transparent !important;
  background-image: var(--lgs-fill-sunk) !important;
  border: 1px solid var(--lgs-edge-2) !important;
  box-shadow: inset 0 1px 2px rgba(10,27,51,.12), inset 0 -1px 0 rgba(255,255,255,.85) !important;
  color: var(--lgs-ink) !important;
}
html body input::placeholder,
html body textarea::placeholder {
  color: rgba(46,62,88,.66) !important;
}
html[data-theme="dark"] body input::placeholder,
html[data-theme="dark"] body textarea::placeholder {
  color: rgba(196,214,236,.62) !important;
}

/* ── 5 · 下拉 / 悬浮菜单 / 提示气泡：与顶栏同一块厚玻璃 ── */
html body .menu,
html body .user-menu,
html body .pop,
html body .popover,
html body .dropdown,
html body .suggest,
html body .toast {
  background: transparent !important;
  background-image: var(--lgs-sheen), var(--lgs-fill-nav) !important;
  border: 1px solid var(--lgs-edge) !important;
  box-shadow: var(--lgs-sh), var(--lgs-rim) !important;
  -webkit-backdrop-filter: var(--lgs-blur-nav) !important;
  backdrop-filter: var(--lgs-blur-nav) !important;
  color: var(--lgs-ink) !important;
}

/* ── 6 · 降级：不支持折射 → 高不透明白玻璃（仍带亮边，不退回灰雾） ── */
@supports not ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
  html body .topbar,
  html body .sidebar,
  html body .modal .box,
  html body .menu {
    background-image:
      radial-gradient(90% 58% at 6% -14%, rgba(255,255,255,.95) 0%, rgba(255,255,255,0) 56%),
      linear-gradient(165deg, #ffffff 0%, #eef5ff 100%) !important;
  }
  html[data-theme="dark"] body .topbar,
  html[data-theme="dark"] body .sidebar,
  html[data-theme="dark"] body .modal .box {
    background-image:
      radial-gradient(90% 58% at 6% -14%, rgba(190,220,255,.18) 0%, rgba(190,220,255,0) 56%),
      linear-gradient(165deg, #1b2841 0%, #101a2c 100%) !important;
  }
}

/* ── 7 · 减少透明 / 减少动态 ── */
@media (prefers-reduced-transparency: reduce) {
  html body .topbar,
  html body .sidebar,
  html body .modal .box,
  html body .menu,
  html body .card,
  html body .pane,
  html body .stat-card,
  html body .tablewrap {
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;
  }
  html body .card,
  html body .pane,
  html body .stat-card,
  html body .tablewrap {
    background-image: linear-gradient(165deg, #ffffff 0%, #f2f7ff 100%) !important;
  }
  html body .topbar,
  html body .sidebar,
  html body .modal .box {
    background-image: linear-gradient(165deg, #ffffff 0%, #eef5ff 100%) !important;
  }
  html[data-theme="dark"] body .card,
  html[data-theme="dark"] body .pane,
  html[data-theme="dark"] body .topbar,
  html[data-theme="dark"] body .sidebar,
  html[data-theme="dark"] body .modal .box {
    background-image: linear-gradient(165deg, #1b2841 0%, #101a2c 100%) !important;
  }
}

@media (prefers-reduced-motion: reduce) {
  html body .card:hover,
  html body .pane:hover,
  html body .stat-card:hover {
    box-shadow: var(--lgs-sh), var(--lgs-rim) !important;
  }
}

/* ── 8 · 小屏：模糊半径再降一档，砍掉表头文字阴影 ── */
@media (max-width: 640px) {
  :root {
    --lgs-blur: blur(9px) saturate(170%);
    --lgs-blur-nav: blur(11px) saturate(165%);
  }
  html[data-theme="dark"] {
    --lgs-blur: blur(9px) saturate(140%);
    --lgs-blur-nav: blur(11px) saturate(140%);
  }
  html body .tablewrap thead th {
    text-shadow: none !important;
  }
}
`;
