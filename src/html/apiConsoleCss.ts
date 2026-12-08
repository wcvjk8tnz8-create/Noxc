/**
 * API 控制台 · 形态层（单栏居中，与 /energy 支付页同一套设计语言）
 *
 * 站长口径：「给某些使用者一些 api 控制台…」—— 只有被管理员授权的用户
 * 才看得到创建 key 的界面，其余人看到的是一句「尚未开通」。
 *
 * 色值全部走 design-system.css 的 --zx-* / --md-* 令牌（亮：蓝+浅蓝；
 * 暗：蓝+黑），本文件零颜色字面量，不动 main.tsx 的 5 层样式契约。
 * data-page="api-console" 只在本页挂载期间压掉全局页脚 / 公告 / 网格背板。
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

.ak-bar {
  position: sticky; top: 0; z-index: 60;
  background: var(--zx-paper); border-bottom: 1px solid var(--zx-hair);
}
.ak-bar-in {
  max-width: 960px; margin: 0 auto; padding: 10px 20px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0;
}
.ak-brand {
  display: inline-flex; align-items: center; gap: 9px; white-space: nowrap;
  color: var(--zx-ink); text-decoration: none; font-weight: 800; font-size: 15px;
}
.ak-mark {
  width: 30px; height: 30px; border-radius: 10px; display: inline-flex;
  align-items: center; justify-content: center;
  background: var(--zx-blue); color: var(--md-on-primary); font-weight: 900;
}
.ak-sub { color: var(--zx-muted); font-weight: 600; font-size: 12.5px; }
.ak-sep { color: var(--zx-hair); font-weight: 400; }
.ak-actions { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ak-link { color: var(--zx-muted); font-size: 12.5px; text-decoration: none; padding: 6px 8px; border-radius: 99px; white-space: nowrap; }
.ak-link:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.ak-bar .lang-switch {
  display: inline-flex; align-items: center; gap: 2px; padding: 3px 5px;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair); border-radius: 99px;
}
.ak-bar .lang-switch i { color: var(--zx-muted); font-style: normal; font-size: 11px; }
.ak-bar .lang-switch button {
  min-width: 30px; height: 30px; padding: 0 6px; border: 0; cursor: pointer;
  background: transparent; color: var(--zx-muted); font-size: 12px; font-weight: 800; border-radius: 99px;
}
.ak-bar .lang-switch button.on { background: var(--zx-blue); color: var(--md-on-primary); }
.ak-theme {
  width: 40px; height: 40px; flex: 0 0 40px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--zx-paper-2); color: var(--zx-body);
  border: 1px solid var(--zx-hair); border-radius: 99px;
}
.ak-theme:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.ak-theme svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; }

.ak-main { max-width: 760px; margin: 0 auto; padding: 32px 20px 64px; min-width: 0; }
.ak-head { text-align: center; margin-bottom: 20px; }
.ak-kicker {
  display: inline-block; font-size: 10.5px; letter-spacing: 1.6px; font-weight: 800;
  color: var(--zx-blue-deep); background: var(--zx-blue-soft); border-radius: 99px; padding: 4px 12px;
}
.ak-head h1 { font-size: 27px; line-height: 1.25; margin: 12px 0 7px; color: var(--zx-ink); font-weight: 850; letter-spacing: -.4px; }
.ak-head p { margin: 0; font-size: 13px; line-height: 1.8; color: var(--zx-muted); }

.ak-card {
  background: var(--zx-paper); color: var(--zx-ink);
  border: 1px solid var(--zx-hair); border-radius: 22px;
  padding: 22px 24px; margin-bottom: 14px;
  box-shadow: 0 14px 44px var(--zx-blue-a8);
}
.ak-card h2 { font-size: 18px; font-weight: 850; margin: 0 0 6px; letter-spacing: -.2px; }
.ak-card h3 { font-size: 14px; font-weight: 800; margin: 18px 0 8px; }
.ak-card p { font-size: 13px; line-height: 1.85; color: var(--zx-body); margin: 0 0 10px; }
.ak-card p:last-child { margin-bottom: 0; }
.ak-hint { font-size: 12px; line-height: 1.8; color: var(--zx-muted); }
.ak-badge {
  display: inline-block; font-size: 11px; font-weight: 800; padding: 2px 9px; border-radius: 99px;
  background: var(--zx-blue-soft); color: var(--zx-blue-deep);
}
.ak-badge.ok { background: var(--md-primary-container); color: var(--md-on-primary-container); }
.ak-badge.off { background: var(--zx-paper-2); color: var(--zx-muted); }

.ak-alert {
  border-radius: 13px; padding: 11px 14px; font-size: 12.5px; line-height: 1.75;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair);
  color: var(--zx-body); margin: 10px 0;
}
.ak-alert.warn { border-color: var(--zx-warn); color: var(--zx-warn); }
.ak-alert.err { border-color: var(--zx-danger); color: var(--zx-danger); }
.ak-alert.ok { border-color: var(--zx-blue); color: var(--zx-blue-deep); }

.ak-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-end; margin: 12px 0 4px; }
.ak-field { flex: 1 1 190px; min-width: 0; }
.ak-field label { display: block; font-size: 11.5px; color: var(--zx-muted); margin-bottom: 5px; }
.ak-input {
  width: 100%; box-sizing: border-box; padding: 10px 12px; font-size: 13.5px;
  border: 1px solid var(--zx-hair); border-radius: 12px;
  background: var(--zx-paper); color: var(--zx-ink);
}
.ak-input:focus { outline: 2px solid var(--zx-blue); outline-offset: 1px; }
.ak-btn {
  min-height: 42px; padding: 10px 16px; cursor: pointer; font-size: 13px; font-weight: 750;
  border: 1px solid var(--zx-hair); border-radius: 12px;
  background: var(--zx-paper-2); color: var(--zx-ink);
}
.ak-btn:hover { background: var(--md-state-hover); }
.ak-btn.primary { background: var(--zx-blue); color: var(--md-on-primary); border-color: transparent; }
.ak-btn:disabled { opacity: .55; cursor: not-allowed; }
.ak-btn.sm { min-height: 34px; padding: 6px 11px; font-size: 11.5px; border-radius: 10px; }
.ak-btn.danger { color: var(--zx-danger); }

/* 一次性明文 */
.ak-once {
  background: var(--zx-blue-soft); border: 1px dashed var(--zx-blue);
  border-radius: 15px; padding: 14px 16px; margin: 14px 0;
}
.ak-once b { display: block; font-size: 12px; color: var(--zx-blue-deep); margin-bottom: 8px; }
.ak-key {
  display: block; width: 100%; box-sizing: border-box; word-break: break-all;
  font-family: var(--mono, monospace); font-size: 12.5px; line-height: 1.7;
  background: var(--zx-paper); color: var(--zx-ink);
  border: 1px solid var(--zx-hair); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px;
  user-select: all;
}

/* key 列表 */
.ak-keys { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.ak-keyrow {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  border: 1px solid var(--zx-hair); border-radius: 14px; padding: 11px 13px;
  background: var(--zx-paper);
}
.ak-keymeta { min-width: 0; }
.ak-keymeta b { font-size: 13px; font-weight: 800; }
.ak-keymeta .ak-mono { font-family: var(--mono, monospace); font-size: 11.5px; color: var(--zx-muted); }
.ak-keymeta .ak-line { font-size: 11.5px; color: var(--zx-muted); line-height: 1.7; }
.ak-keyacts { display: flex; gap: 6px; flex-wrap: wrap; }
.ak-empty { text-align: center; padding: 22px 10px; color: var(--zx-muted); font-size: 12.5px; }

/* 接入示例 */
.ak-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0 0; }
.ak-tab {
  min-height: 34px; padding: 6px 13px; cursor: pointer; font-size: 12px; font-weight: 750;
  border: 1px solid var(--zx-hair); border-radius: 99px;
  background: var(--zx-paper-2); color: var(--zx-body);
}
.ak-tab.on { background: var(--zx-blue); color: var(--md-on-primary); border-color: transparent; }
.ak-code {
  margin: 10px 0 0; padding: 14px 16px; border-radius: 14px; overflow-x: auto;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair);
  font-family: var(--mono, monospace); font-size: 11.8px; line-height: 1.75;
  color: var(--zx-ink); white-space: pre; tab-size: 2;
}
.ak-tablewrap { overflow-x: auto; margin-top: 8px; }
.ak-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.ak-table th, .ak-table td { text-align: left; padding: 8px 8px; border-bottom: 1px solid var(--zx-hair-2); white-space: nowrap; }
.ak-table th { color: var(--zx-muted); font-weight: 700; }
.ak-table td { color: var(--zx-body); }
.ak-mono { font-family: var(--mono, monospace); }
.ak-foot { text-align: center; font-size: 11.5px; color: var(--zx-muted); line-height: 1.9; padding: 6px 10px 0; }
.ak-foot a { color: var(--zx-muted); }
.ak-sec { border-top: 1px solid var(--zx-hair); margin-top: 16px; padding-top: 14px; }
.ak-sec:first-of-type { border-top: 0; margin-top: 0; padding-top: 0; }

@media (max-width: 620px) {
  .ak-main { padding: 24px 14px 48px; }
  .ak-card { padding: 18px 16px; border-radius: 20px; }
  .ak-head h1 { font-size: 23px; }
  .ak-sub, .ak-sep, .ak-link { display: none; }
  .ak-field { flex-basis: 100%; }
  .ak-code { font-size: 11px; }
}
`;
