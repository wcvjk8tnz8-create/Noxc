/**
 * API 控制台 · 形态层（宽幅开发者工作台）
 *
 * 站长要求：「控制台界面做的不同点，不要和支付界面相近」。
 * /energy 支付页是「单栏 680px 居中 / 大圆角卡 / 居中 kicker / 大胶囊按钮 /
 * 柔和阴影」，这一版刻意走相反的形状语言：
 *   · 宽幅 1180px 工作台，左对齐标题 + 右侧方角数据块，没有居中标题与 kicker
 *   · 方角 4~6px、1px 细线、虚线行分隔、零大阴影、零 999px 胶囊按钮
 *   · 等宽字体承载 key / 数字 / 代码；紧凑表格而不是一张张卡片
 *   · 反色「终端」面板（background: var(--zx-ink)）放接入示例
 *   · 顶部是面包屑工具条，不是居中品牌卡
 * 色值全部走 design-system.css 的 --zx-* / --md-* 令牌（亮：蓝+浅蓝；
 * 暗：蓝+黑），本文件零颜色字面量，不动 main.tsx 的 5 层样式契约。
 */
export const apiConsoleCss = String.raw`
html[data-page="api-console"] #bg,
html[data-page="api-console"] > body > .site-foot,
html[data-page="api-console"] .site-announcement,
html[data-page="api-console"] #nekoSprite,
html[data-page="api-console"] .neko-sprite,
html[data-page="api-console"] .spark { display: none !important; }
html[data-page="api-console"] body { background: var(--zx-paper-2) !important; }
html[data-page="api-console"] .page-root { min-height: 100vh; }

/* 全局皮肤对 button 有「超大胶囊圆角 + !important」的兜底规则，
   会把整个工作台的按钮又拉回胶囊形。这里用更高特异性 + !important 把
   本页所有 ak-* 按钮锁成方角，保证与支付页的大胶囊按钮一眼可分。 */
html[data-page="api-console"] body button.ak-btn,
html[data-page="api-console"] body button.ak-tab,
html[data-page="api-console"] body button.ak-theme,
html[data-page="api-console"] body .ak-bar .lang-switch button {
  border-radius: 4px !important;
}

/* 全局皮肤另有两条会盖住工作台：
   ① 全局 pre 代码块底色 / 大圆角（会把反色终端洗成浅蓝卡片）
   ② 全局表格行的 stagger 入场动画（首屏 0.28s 内整行近乎透明）
   用本页限定 + 更高特异性锁死，让密钥表打开即刻可读、终端保持反色。 */
html[data-page="api-console"] body pre.ak-term {
  background: var(--zx-ink) !important;
  color: var(--zx-paper) !important;
  border-radius: 4px !important;
  padding: 12px 14px 14px !important;
  white-space: pre !important;
}
html[data-page="api-console"] body .ak-table tbody tr {
  animation: none !important; opacity: 1 !important;
}

/* ── 顶部工具条：方角、左对齐面包屑 ─────────────────────────────── */
.ak-bar {
  position: sticky; top: 0; z-index: 60;
  background: var(--zx-paper);
  border-bottom: 2px solid var(--zx-ink);
}
.ak-bar-in {
  max-width: 1180px; margin: 0 auto; padding: 11px 24px;
  display: flex; align-items: center; justify-content: space-between; gap: 14px; min-width: 0;
}
.ak-crumb {
  display: inline-flex; align-items: center; gap: 9px; min-width: 0;
  font-family: var(--mono, monospace); font-size: 12px; color: var(--zx-muted);
  white-space: nowrap;
}
.ak-crumb a { color: var(--zx-muted); text-decoration: none; }
.ak-crumb a:hover { color: var(--zx-blue-deep); }
.ak-crumb b { color: var(--zx-ink); font-weight: 800; }
.ak-crumb i { font-style: normal; color: var(--zx-hair); }
.ak-actions { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ak-link {
  font-family: var(--mono, monospace); font-size: 11.5px; color: var(--zx-body);
  text-decoration: none; padding: 7px 10px; border: 1px solid var(--zx-hair); border-radius: 4px;
}
.ak-link:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.ak-bar .lang-switch {
  display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair); border-radius: 4px;
}
.ak-bar .lang-switch i { color: var(--zx-muted); font-style: normal; font-size: 11px; }
.ak-bar .lang-switch button {
  min-width: 28px; height: 28px; padding: 0 6px; border: 0; cursor: pointer;
  background: transparent; color: var(--zx-muted); font-size: 11.5px; font-weight: 800;
  border-radius: 3px; font-family: var(--mono, monospace);
}
.ak-bar .lang-switch button.on { background: var(--zx-blue); color: var(--md-on-primary); }
.ak-theme {
  width: 34px; height: 34px; flex: 0 0 34px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--zx-paper-2); color: var(--zx-body);
  border: 1px solid var(--zx-hair); border-radius: 4px;
}
.ak-theme:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.ak-theme svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; }

/* ── 宽幅主区 ──────────────────────────────────────────────────── */
.ak-wrap { max-width: 1180px; margin: 0 auto; padding: 28px 24px 70px; min-width: 0; }
.ak-head {
  display: flex; align-items: flex-end; justify-content: space-between;
  gap: 18px; flex-wrap: wrap; padding-bottom: 14px;
  border-bottom: 1px solid var(--zx-ink);
}
.ak-head-l { min-width: 0; }
.ak-tag {
  font-family: var(--mono, monospace); font-size: 10.5px; letter-spacing: 1.4px;
  font-weight: 800; color: var(--zx-blue-deep); text-transform: uppercase;
}
.ak-head h1 {
  font-size: 30px; line-height: 1.15; margin: 7px 0 6px; color: var(--zx-ink);
  font-weight: 850; letter-spacing: -1px; text-align: left;
}
.ak-head p { margin: 0; font-size: 12.5px; line-height: 1.75; color: var(--zx-muted); text-align: left; }
.ak-stats { display: flex; gap: 0; flex-wrap: wrap; }
.ak-stat {
  min-width: 92px; padding: 9px 14px; border-left: 1px solid var(--zx-hair);
  font-family: var(--mono, monospace);
}
.ak-stat:first-child { border-left: 0; }
.ak-stat b { display: block; font-size: 21px; font-weight: 850; color: var(--zx-ink); line-height: 1.2; }
.ak-stat span { display: block; font-size: 10px; letter-spacing: .6px; color: var(--zx-muted); margin-top: 2px; }

/* ── 配额横条：左信息 / 右操作，方角细线，不是支付页的居中卡片 ──── */
.ak-quota {
  display: flex; align-items: flex-start; justify-content: space-between;
  gap: 20px; flex-wrap: wrap;
  margin-top: 16px; padding: 13px 15px;
  border: 1px solid var(--zx-hair); border-left: 3px solid var(--zx-blue);
  border-radius: 4px; background: var(--zx-paper);
}
.ak-quota-l { min-width: 220px; flex: 1 1 320px; }
.ak-quota-r { min-width: 220px; flex: 1 1 320px; display: flex; flex-direction: column; gap: 7px; align-items: flex-start; }
.ak-quota-k {
  font-family: var(--mono, monospace); font-size: 10.5px; letter-spacing: .6px;
  text-transform: uppercase; color: var(--zx-muted);
}
.ak-quota-v {
  font-family: var(--mono, monospace); line-height: 1.3; margin: 3px 0 5px;
}
.ak-quota-v b { font-size: 20px; font-weight: 850; color: var(--zx-ink); }
.ak-quota-v span { font-size: 12px; color: var(--zx-muted); }
.ak-quota-f { display: flex; gap: 8px; flex-wrap: wrap; width: 100%; }
.ak-quota-f .ak-input { flex: 1 1 190px; min-width: 0; }
.ak-quota-f .ak-btn { flex: 0 0 auto; }

/* ── 行内新建条（不是卡片里的表单） ──────────────────────────────── */
.ak-new {
  display: grid; grid-template-columns: 1fr 1fr auto; gap: 10px; align-items: end;
  padding: 16px 0; border-bottom: 1px dashed var(--zx-hair-2);
}
.ak-field { min-width: 0; }
.ak-field label {
  display: block; font-family: var(--mono, monospace); font-size: 10.5px;
  letter-spacing: .5px; color: var(--zx-muted); margin-bottom: 5px; text-transform: uppercase;
}
.ak-input {
  width: 100%; box-sizing: border-box; padding: 9px 11px; font-size: 13px;
  border: 1px solid var(--zx-hair); border-radius: 4px;
  background: var(--zx-paper); color: var(--zx-ink);
  font-family: var(--mono, monospace);
}
.ak-input:focus { outline: 2px solid var(--zx-blue); outline-offset: 0; }
.ak-btn {
  min-height: 38px; padding: 8px 15px; cursor: pointer;
  font-family: var(--mono, monospace); font-size: 12px; font-weight: 800;
  border: 1px solid var(--zx-hair); border-radius: 4px;
  background: var(--zx-paper-2); color: var(--zx-ink); white-space: nowrap;
}
.ak-btn:hover { background: var(--md-state-hover); }
.ak-btn.primary { background: var(--zx-blue); color: var(--md-on-primary); border-color: var(--zx-blue); }
.ak-btn:disabled { opacity: .5; cursor: not-allowed; }
.ak-btn.sm { min-height: 30px; padding: 5px 9px; font-size: 11px; }
.ak-btn.danger { color: var(--zx-danger); }
.ak-hint { font-size: 11.5px; line-height: 1.75; color: var(--zx-muted); }
.ak-hint code, .ak-mono { font-family: var(--mono, monospace); }

.ak-alert {
  border: 1px solid var(--zx-hair); border-left: 3px solid var(--zx-blue);
  border-radius: 3px; padding: 10px 13px; font-size: 12px; line-height: 1.75;
  background: var(--zx-paper); color: var(--zx-body); margin: 14px 0 0;
}
.ak-alert.err { border-left-color: var(--zx-danger); color: var(--zx-danger); }

/* ── 紧凑密钥表 ─────────────────────────────────────────────────── */
.ak-sec-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin: 26px 0 0; padding: 0 0 8px; border-bottom: 1px solid var(--zx-hair-2);
}
.ak-sec-head h2 {
  margin: 0; font-size: 13px; font-weight: 850; color: var(--zx-ink);
  font-family: var(--mono, monospace); letter-spacing: .4px; text-transform: uppercase;
}
.ak-sec-head .ak-hint { font-size: 11px; }
.ak-tablewrap { overflow-x: auto; }
.ak-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.ak-table th {
  text-align: left; padding: 9px 10px; color: var(--zx-muted); font-weight: 700;
  font-family: var(--mono, monospace); font-size: 10.5px; letter-spacing: .5px;
  text-transform: uppercase; border-bottom: 1px solid var(--zx-hair);
  white-space: nowrap;
}
.ak-table td {
  padding: 11px 10px; border-bottom: 1px dashed var(--zx-hair-2);
  color: var(--zx-body); vertical-align: middle;
}
.ak-table tr:hover td { background: var(--md-state-hover); }
.ak-table .ak-name { color: var(--zx-ink); font-weight: 750; white-space: nowrap; }
.ak-keycell { display: flex; align-items: center; gap: 8px; min-width: 280px; }
.ak-keyval {
  font-family: var(--mono, monospace); font-size: 11.5px; color: var(--zx-ink);
  word-break: break-all; user-select: all; line-height: 1.5;
}
.ak-keyval.off { color: var(--zx-muted); text-decoration: line-through; }
.ak-badge {
  display: inline-block; font-family: var(--mono, monospace); font-size: 10px; font-weight: 800;
  padding: 2px 7px; border: 1px solid var(--zx-hair); border-radius: 3px;
  color: var(--zx-muted); background: var(--zx-paper-2); white-space: nowrap;
}
.ak-badge.ok { border-color: var(--zx-blue); color: var(--zx-blue-deep); background: var(--zx-blue-soft); }
.ak-badge.off { color: var(--zx-muted); }
.ak-rowacts { display: flex; gap: 5px; flex-wrap: wrap; justify-content: flex-end; }
.ak-empty {
  padding: 26px 10px; text-align: center; color: var(--zx-muted); font-size: 12px;
  font-family: var(--mono, monospace);
}
.ak-num { font-family: var(--mono, monospace); color: var(--zx-ink); }

/* ── 下方两个内容面板：端点清单 + 反色终端 ───────────────────────── */
.ak-panels {
  display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 30px;
  align-items: start;
}
.ak-panel { min-width: 0; border: 1px solid var(--zx-hair); border-radius: 5px; background: var(--zx-paper); }
.ak-panel-h {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 14px; border-bottom: 1px solid var(--zx-hair);
  font-family: var(--mono, monospace); font-size: 11px; font-weight: 800;
  color: var(--zx-ink); letter-spacing: .4px; text-transform: uppercase;
}
.ak-panel-b { padding: 12px 14px 16px; }
.ak-ep {
  display: flex; align-items: baseline; gap: 9px; padding: 7px 0;
  border-bottom: 1px dashed var(--zx-hair-2); font-size: 11.5px;
}
.ak-ep:last-child { border-bottom: 0; }
.ak-ep .ak-method {
  font-family: var(--mono, monospace); font-size: 10px; font-weight: 800;
  min-width: 38px; color: var(--zx-blue-deep);
}
.ak-ep code { font-family: var(--mono, monospace); color: var(--zx-ink); word-break: break-all; }
.ak-ep span { color: var(--zx-muted); white-space: nowrap; margin-left: auto; padding-left: 8px; }

/* 反色终端：与支付页的浅色摘要块完全相反 */
.ak-term {
  background: var(--zx-ink); color: var(--zx-paper);
  border-radius: 4px; padding: 12px 14px 14px;
  font-family: var(--mono, monospace); font-size: 11.5px; line-height: 1.75;
  overflow-x: auto; white-space: pre; tab-size: 2;
}
.ak-term .ak-prompt { color: var(--zx-blue-soft); }
.ak-tabs { display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 10px; }
.ak-tab {
  min-height: 28px; padding: 4px 10px; cursor: pointer;
  font-family: var(--mono, monospace); font-size: 10.5px; font-weight: 800;
  border: 1px solid var(--zx-hair); border-radius: 3px;
  background: var(--zx-paper-2); color: var(--zx-body);
}
.ak-tab.on { background: var(--zx-blue); color: var(--md-on-primary); border-color: var(--zx-blue); }
.ak-copy { margin-left: auto; }

.ak-note {
  margin-top: 14px; padding: 11px 13px; border: 1px dashed var(--zx-hair);
  border-radius: 4px; font-size: 11.5px; line-height: 1.8; color: var(--zx-muted);
}
.ak-note b { color: var(--zx-ink); }
.ak-foot {
  margin-top: 28px; padding-top: 12px; border-top: 1px solid var(--zx-hair-2);
  display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  font-family: var(--mono, monospace); font-size: 10.5px; color: var(--zx-muted);
}
.ak-foot a { color: var(--zx-muted); }

@media (max-width: 900px) {
  .ak-panels { grid-template-columns: 1fr; }
  .ak-new { grid-template-columns: 1fr 1fr; }
  .ak-new .ak-btn { grid-column: 1 / -1; }
}
@media (max-width: 620px) {
  .ak-wrap { padding: 20px 14px 50px; }
  .ak-bar-in { padding: 10px 14px; }
  .ak-crumb span, .ak-link { display: none; }
  .ak-head h1 { font-size: 24px; }
  .ak-stats { width: 100%; }
  .ak-stat { flex: 1 1 33%; min-width: 0; padding: 8px 10px; }
  .ak-new { grid-template-columns: 1fr; }
  .ak-quota { flex-direction: column; gap: 12px; }
  .ak-quota-f { flex-direction: column; }
  .ak-quota-f .ak-btn { width: 100%; }
  .ak-new .ak-btn { grid-column: auto; }
  .ak-keycell { min-width: 210px; }
}
`;
