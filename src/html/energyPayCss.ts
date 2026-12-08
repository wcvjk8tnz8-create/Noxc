/**
 * NodeLoc 能量支付页 · 形态层（单栏居中）
 *
 * 背景：站长 2026-12-08 两张真机图 —— 图 1 是带左侧栏 / 左目录的后台式
 * 布局，图 2 是 NodeLoc 官方「确认支付」居中卡。要求「重做能量界面，
 * 专门做一个能量支付界面，类似文档那样，不要左边的布局，要类似右边的
 * 但是有几个套餐在」。
 *
 * 于是这一层只做三件事：
 *   1) 单栏居中：整页一条 640px 主列，无 sidebar、无 ne-toc、无两栏 grid；
 *   2) 复刻图 2 的信息层级（品牌行 → 确认支付 → 套餐 → 浅色摘要块 →
 *      一颗大主按钮 → 底部小字），但把「一个金额」换成「几个套餐」；
 *   3) 沿用全站 M3 蓝 + 浅蓝 / 蓝 + 黑令牌，不引入图 2 的绿色，也不写死
 *      任何色值（色值只在 design-system.css，形态层零颜色字面量）。
 *
 * 放在 src/html/ 而不是新增一份 CSS import，是为了不动 main.tsx 的
 * 「5 层样式、最后加载 nodeloc-skin.css」契约；页面用 <style> 注入，
 * 实拍脚本用同样的 String.raw 抽取方式拼出与线上一致的 CSS。
 *
 * data-page="energy" 只在 /energy 挂载期间存在，用来压掉全局注入的
 * 站点页脚 / 公告条 / 网格背板，让这页像图 2 一样干净；切走即移除。
 */
export const energyPayCss = String.raw`
/* ── 只在 /energy 生效的全局清理 ───────────────────────────────── */
html[data-page="energy"] #bg,
html[data-page="energy"] > body > .site-foot,
html[data-page="energy"] .site-announcement,
html[data-page="energy"] #nekoSprite,
html[data-page="energy"] .neko-sprite,
html[data-page="energy"] .spark { display: none !important; }
html[data-page="energy"] body { background: var(--zx-paper-2) !important; }
html[data-page="energy"] .page-root { min-height: 100vh; }

/* ── 顶部极简条（不是 .topbar，不触发任何侧栏 / 控制台样式） ────── */
.np-bar {
  position: sticky; top: 0; z-index: 60;
  background: var(--zx-paper);
  border-bottom: 1px solid var(--zx-hair);
}
.np-bar-in {
  max-width: 960px; margin: 0 auto; padding: 10px 20px;
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; min-width: 0;
}
.np-brand {
  display: inline-flex; align-items: center; gap: 9px;
  color: var(--zx-ink); text-decoration: none; font-weight: 800; font-size: 15px;
  white-space: nowrap;
}
.np-brand .np-mark {
  width: 30px; height: 30px; border-radius: 10px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--zx-blue); color: var(--md-on-primary);
  font-size: 15px; font-weight: 900; letter-spacing: -.5px;
}
.np-brand .np-sep { color: var(--zx-hair); font-weight: 400; }
.np-brand .np-sub { color: var(--zx-muted); font-weight: 600; font-size: 12.5px; }
.np-actions { display: flex; align-items: center; gap: 8px; min-width: 0; }
.np-link {
  color: var(--zx-muted); font-size: 12.5px; text-decoration: none;
  padding: 6px 8px; border-radius: 99px; white-space: nowrap;
}
.np-link:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.np-bar .lang-switch {
  display: inline-flex; align-items: center; gap: 2px;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair);
  border-radius: 99px; padding: 3px 5px;
}
.np-bar .lang-switch i { color: var(--zx-muted); font-style: normal; font-size: 11px; }
.np-bar .lang-switch button {
  min-width: 30px; height: 30px; padding: 0 6px; border: 0; cursor: pointer;
  background: transparent; color: var(--zx-muted); font-size: 12px; font-weight: 800;
  border-radius: 99px;
}
.np-bar .lang-switch button.on {
  background: var(--zx-blue); color: var(--md-on-primary);
}
.np-theme {
  width: 40px; height: 40px; flex: 0 0 40px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--zx-paper-2); color: var(--zx-body);
  border: 1px solid var(--zx-hair); border-radius: 99px;
}
.np-theme:hover { background: var(--md-state-hover); color: var(--zx-blue-deep); }
.np-theme svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; }

/* ── 单栏主列：文档式，只读一列，没有左侧目录 ───────────────────── */
.np-main { max-width: 680px; margin: 0 auto; padding: 34px 20px 64px; min-width: 0; }
.np-head { text-align: center; margin-bottom: 22px; }
.np-kicker {
  display: inline-block; font-size: 10.5px; letter-spacing: 1.6px; font-weight: 800;
  color: var(--zx-blue-deep); background: var(--zx-blue-soft);
  border-radius: 99px; padding: 4px 12px;
}
.np-head h1 { font-size: 27px; line-height: 1.25; margin: 12px 0 7px; color: var(--zx-ink); font-weight: 850; letter-spacing: -.4px; }
.np-head p { margin: 0; font-size: 13px; line-height: 1.8; color: var(--zx-muted); }

/* ── 图 2 那张「确认支付」卡 ───────────────────────────────────── */
.np-card {
  background: var(--zx-paper); color: var(--zx-ink);
  border: 1px solid var(--zx-hair); border-radius: 26px;
  padding: 26px 26px 22px;
  box-shadow: 0 22px 64px var(--zx-blue-a8), 0 2px 10px var(--zx-hair);
  margin-bottom: 16px;
}
.np-card-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.np-node {
  font-size: 17px; font-weight: 850; letter-spacing: -.5px; color: var(--zx-ink);
}
.np-node em { font-style: normal; color: var(--zx-blue); }
.np-pill {
  font-size: 10.5px; font-weight: 800; letter-spacing: .4px;
  color: var(--zx-blue-deep); background: var(--zx-blue-soft);
  border-radius: 99px; padding: 4px 10px; white-space: nowrap;
}
.np-card h2 { font-size: 23px; font-weight: 850; margin: 20px 0 5px; letter-spacing: -.3px; }
.np-sub { margin: 0; font-size: 12.5px; color: var(--zx-muted); line-height: 1.7; }

/* 几个套餐：自适应列，iPad 三列 / 手机两列 */
.np-plans {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px; margin: 18px 0 16px;
}
.np-plan {
  min-height: 78px; padding: 12px 9px; cursor: pointer; text-align: center;
  background: var(--zx-paper); color: var(--zx-ink);
  border: 1.5px solid var(--zx-hair); border-radius: 17px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
}
.np-plan:hover { border-color: var(--zx-blue-a30); background: var(--md-state-hover); }
.np-plan.on {
  border-color: var(--zx-blue); background: var(--zx-blue-soft);
  box-shadow: inset 0 0 0 1px var(--zx-blue);
}
.np-plan b { font-size: 19px; font-weight: 850; letter-spacing: -.3px; }
.np-plan .np-eq { font-size: 11.5px; color: var(--zx-muted); line-height: 1.5; }
.np-plan.on .np-eq { color: var(--zx-blue-deep); font-weight: 700; }
.np-plan:disabled { opacity: .55; cursor: not-allowed; }

.np-summary {
  background: var(--zx-paper-2); border-radius: 17px;
  padding: 12px 18px; margin-top: 2px;
}
.np-row {
  display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
  padding: 8px 0; font-size: 13px; border-bottom: 1px dashed var(--zx-hair-2);
}
.np-row:last-child { border-bottom: 0; }
.np-row > span:first-child { color: var(--zx-muted); white-space: nowrap; }
.np-row b { color: var(--zx-ink); font-weight: 750; text-align: right; }
.np-row .np-amt { font-size: 17px; font-weight: 850; color: var(--zx-blue-deep); }
.np-row .np-inf { color: var(--zx-blue-deep); }

.np-pay {
  width: 100%; margin-top: 16px; padding: 15px 20px; cursor: pointer;
  border: 0; border-radius: 999px; font-size: 15px; font-weight: 850;
  background: var(--zx-blue); color: var(--md-on-primary);
  box-shadow: 0 14px 34px var(--zx-blue-a16);
}
.np-pay:hover:not(:disabled) { filter: brightness(1.06); }
.np-pay:disabled { opacity: .55; cursor: not-allowed; box-shadow: none; }
.np-note {
  margin: 12px 0 0; text-align: center;
  font-size: 11.5px; line-height: 1.8; color: var(--zx-muted);
}
.np-note b { color: var(--zx-body); }

/* ── 次要区块：折叠，保持首屏只有一张支付卡 ─────────────────────── */
.np-sec { border-radius: 20px; padding: 0; overflow: hidden; }
.np-sec > summary {
  list-style: none; cursor: pointer; padding: 16px 22px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  font-size: 14px; font-weight: 800; color: var(--zx-ink);
}
.np-sec > summary::-webkit-details-marker { display: none; }
.np-sec > summary::after {
  content: '＋'; color: var(--zx-blue-deep); font-size: 16px; font-weight: 700;
}
.np-sec[open] > summary::after { content: '－'; }
.np-sec > summary:hover { background: var(--md-state-hover); }
.np-sec-body {
  border-top: 1px solid var(--zx-hair); padding: 16px 22px 20px;
  font-size: 13px; line-height: 1.85; color: var(--zx-body);
}
.np-sec-body p { margin: 0 0 9px; }
.np-sec-body p:last-child { margin-bottom: 0; }
.np-sec-body a { color: var(--zx-blue-deep); }
.np-sec-body .hint { font-size: 12px; color: var(--zx-muted); }
.np-sec-body ul, .np-sec-body ol { padding-left: 18px; margin: 0 0 10px; }
.np-sec-body li { margin-bottom: 5px; }
.np-inline { display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-end; }
.np-inline .field { flex: 1 1 170px; min-width: 0; }
.np-inline .field label { display: block; font-size: 11.5px; color: var(--zx-muted); margin-bottom: 5px; }
.np-inline .input {
  width: 100%; box-sizing: border-box; padding: 10px 12px; font-size: 14px;
  border: 1px solid var(--zx-hair); border-radius: 12px;
  background: var(--zx-paper); color: var(--zx-ink);
}
.np-btn {
  min-height: 42px; padding: 10px 16px; cursor: pointer; font-size: 13px; font-weight: 750;
  border: 1px solid var(--zx-hair); border-radius: 12px;
  background: var(--zx-paper-2); color: var(--zx-ink);
}
.np-btn:hover { background: var(--md-state-hover); }
.np-btn.primary { background: var(--zx-blue); color: var(--md-on-primary); border-color: transparent; }
.np-btn:disabled { opacity: .55; cursor: not-allowed; }
.np-alert {
  border-radius: 13px; padding: 10px 13px; font-size: 12.5px; line-height: 1.7;
  background: var(--zx-paper-2); border: 1px solid var(--zx-hair);
  color: var(--zx-body); margin: 10px 0;
}
.np-alert.warn { border-color: var(--zx-warn); color: var(--zx-warn); }
.np-alert.err { border-color: var(--zx-danger); color: var(--zx-danger); }
.np-badge {
  display: inline-block; font-size: 11px; font-weight: 800; padding: 2px 9px;
  border-radius: 99px; background: var(--zx-blue-soft); color: var(--zx-blue-deep);
}
.np-badge.ok { background: var(--md-primary-container); color: var(--md-on-primary-container); }
.np-badge.warn { background: var(--zx-paper-2); color: var(--zx-warn); }
.np-tablewrap { overflow-x: auto; margin-top: 10px; }
.np-sec-body table { width: 100%; border-collapse: collapse; font-size: 12px; }
.np-sec-body th, .np-sec-body td {
  text-align: left; padding: 9px 8px; border-bottom: 1px solid var(--zx-hair-2);
  white-space: nowrap;
}
.np-sec-body th { color: var(--zx-muted); font-weight: 700; }
.np-sec-body td { color: var(--zx-body); }
.np-sec-body .btn-sm {
  min-height: 34px; padding: 6px 11px; font-size: 11.5px; cursor: pointer;
  border: 1px solid var(--zx-hair); border-radius: 10px;
  background: var(--zx-paper-2); color: var(--zx-ink);
}
.np-foot { text-align: center; font-size: 11.5px; color: var(--zx-muted); line-height: 1.9; padding: 6px 10px 0; }
.np-foot a { color: var(--zx-muted); }

@media (max-width: 620px) {
  .np-main { padding: 26px 14px 48px; }
  .np-card { padding: 20px 18px 18px; border-radius: 22px; }
  .np-head h1 { font-size: 23px; }
  .np-brand .np-sub, .np-brand .np-sep, .np-link { display: none; }
  .np-summary { padding: 10px 14px; }
  .np-row { font-size: 12.5px; }
  .np-plans { grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); }
}
`;
