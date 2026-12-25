/**
 * Z.128 · 开放登录 · 形态层（参考 NodeLoc「开放登录」实拍的信息架构）
 *
   站长给了一张 NodeLoc 开放登录页截图，要「单独写一个类似这样的页面」：
   标题 + 双 tab（我的应用 / 我授权过的）+ 说明行右侧「申请接入」主按钮、
   应用卡片（名称、客户端编号、状态、授权人数、日期、详情/修改/删除）、
   底部「接口地址」面板。信息架构照这版，视觉仍走本站 Reverie 初版
   羊皮纸 / 蕨绿令牌（--rv-*），不引入第二套皮肤；深色主题由 reverie.css
   的令牌切换自动生效。零颜色字面量，不动 main.tsx 的样式契约。
 */
export const openLoginCss = String.raw`
html[data-page="open-login"] > body > .site-foot,
html[data-page="open-login"] .site-announcement,
html[data-page="open-login"] #nekoSprite,
html[data-page="open-login"] .neko-sprite,
html[data-page="open-login"] .spark { display: none !important; }
html[data-page="open-login"] body { background: var(--rv-paper) !important; }
html[data-page="open-login"] .page-root { min-height: 100vh; }

.ol-root { max-width: 1180px; margin: 0 auto; padding: 30px 24px 80px; color: var(--rv-ink); }
.ol-bar { display: flex; align-items: center; gap: 14px; margin-bottom: 26px; flex-wrap: wrap; }
.ol-crumb { display: flex; align-items: center; gap: 8px; font-family: var(--rv-mono); font-size: 12px; letter-spacing: .06em; }
.ol-crumb a { color: var(--rv-muted); text-decoration: none; }
.ol-crumb a:hover { color: var(--rv-fern); }
.ol-crumb b { color: var(--rv-fern); font-weight: 600; }
.ol-bar .ol-spacer { flex: 1; }
.ol-lang { font-family: var(--rv-mono); font-size: 11px; color: var(--rv-muted); }

.ol-head h1 { font-family: var(--rv-serif); font-size: clamp(28px, 4vw, 40px); line-height: 1.15; margin: 0 0 10px; letter-spacing: -.01em; }
.ol-head .ol-sub { color: var(--rv-muted); font-size: 14px; line-height: 1.7; margin: 0 0 22px; max-width: 720px; }
.ol-tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--rv-hair); margin-bottom: 0; }
.ol-tab { appearance: none; border: 0; border-bottom: 2px solid transparent; background: none;
  color: var(--rv-muted); font: 600 14px var(--rv-sans); padding: 12px 20px; cursor: pointer; }
.ol-tab.on { color: var(--rv-fern); border-bottom-color: var(--rv-fern); }
.ol-tab:disabled { opacity: .5; cursor: default; }

.ol-intro { display: flex; align-items: center; gap: 16px; padding: 20px 0 18px; flex-wrap: wrap; }
.ol-intro p { margin: 0; flex: 1 1 420px; font-size: 13.5px; color: var(--rv-muted); line-height: 1.7; }
.ol-btn { appearance: none; border: 1px solid var(--rv-hair); background: var(--rv-card); color: var(--rv-ink);
  border-radius: var(--rv-r); font: 600 13px var(--rv-sans); padding: 10px 16px; min-height: 44px; cursor: pointer; }
.ol-btn:hover { border-color: var(--rv-fern); }
.ol-btn.primary { background: var(--rv-fern); border-color: var(--rv-fern); color: var(--rv-paper); }
.ol-btn.primary:hover { background: var(--rv-fern-deep); }
.ol-btn.danger { color: #a33a32; border-color: rgba(163,58,50,.35); }
.ol-btn:disabled { opacity: .5; cursor: default; }
.ol-btn.sm { padding: 8px 12px; min-height: 44px; font-size: 12px; }

.ol-panel { background: var(--rv-card); border: 1px solid var(--rv-hair); border-radius: var(--rv-r);
  padding: 6px 20px; margin-top: 14px; }
.ol-empty { padding: 34px 6px; text-align: center; color: var(--rv-muted); font-size: 13px; line-height: 1.8; }
.ol-row { display: flex; align-items: center; gap: 16px; padding: 18px 4px; border-bottom: 1px solid var(--rv-hair-2); flex-wrap: wrap; }
.ol-row:last-child { border-bottom: 0; }
.ol-avatar { width: 42px; height: 42px; flex: 0 0 42px; border-radius: var(--rv-r); border: 1px solid var(--rv-hair);
  background: var(--rv-fern-soft); color: var(--rv-fern); display: grid; place-items: center; font: 700 18px var(--rv-serif); }
.ol-row-main { flex: 2 1 200px; min-width: 0; }
.ol-row-main b { display: block; font-size: 15px; font-weight: 600; }
.ol-row-main small { display: block; color: var(--rv-muted); font-size: 11.5px; margin-top: 3px; }
.ol-cell { flex: 1 1 130px; min-width: 0; }
.ol-cell .k { display: block; color: var(--rv-muted); font-size: 10.5px; letter-spacing: .05em; }
.ol-cell .v { display: block; font: 12px var(--rv-mono); margin-top: 4px; overflow-wrap: anywhere; }
.ol-row-ops { display: flex; gap: 6px; flex-wrap: wrap; }
.ol-badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 6px;
  background: var(--rv-fern-soft); color: var(--rv-fern-deep); border: 1px solid var(--rv-hair); }
.ol-badge.warn { background: rgba(190,140,40,.12); color: #9a6b1e; border-color: rgba(190,140,40,.3); }
.ol-badge.bad { background: rgba(163,58,50,.10); color: #a33a32; border-color: rgba(163,58,50,.28); }
.ol-badge.off { background: var(--rv-paper-2); color: var(--rv-muted); }

.ol-api { margin-top: 26px; }
.ol-api h2 { font: 600 16px var(--rv-sans); margin: 0 0 8px; }
.ol-api .ol-hint { color: var(--rv-muted); font-size: 12.5px; line-height: 1.75; margin: 0 0 12px; }
.ol-url { display: flex; align-items: center; gap: 10px; background: var(--rv-paper-2); border: 1px solid var(--rv-hair);
  border-radius: var(--rv-r); padding: 12px 14px; flex-wrap: wrap; }
.ol-url code { flex: 1 1 320px; font: 12.5px var(--rv-mono); overflow-wrap: anywhere; }
.ol-ep { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.ol-ep span { font: 11.5px var(--rv-mono); border: 1px solid var(--rv-hair); border-radius: 6px; padding: 5px 9px; }
.ol-doc { display: inline-block; margin-top: 14px; color: var(--rv-fern); font-size: 13px; font-weight: 600; }

/* 弹层：申请表单 / 详情 / 修改 / 一次性 secret */
.ol-mask { position: fixed; inset: 0; z-index: 9000; background: rgba(16,22,17,.48);
  display: grid; place-items: center; padding: 18px; }
.ol-modal { width: min(560px, 100%); max-height: min(86vh, 760px); overflow-y: auto;
  background: var(--rv-paper); border: 1px solid var(--rv-hair); border-radius: var(--rv-r);
  box-shadow: 0 18px 60px rgba(20,30,22,.22); padding: 24px; }
.ol-modal h3 { margin: 0 0 6px; font: 600 20px var(--rv-serif); }
.ol-modal .ol-mh { color: var(--rv-muted); font-size: 12.5px; line-height: 1.7; margin: 0 0 18px; }
.ol-field { margin-bottom: 14px; }
.ol-field label { display: block; font-size: 12.5px; font-weight: 600; margin-bottom: 6px; }
.ol-field .ol-tip { font-size: 11.5px; color: var(--rv-muted); margin-top: 5px; line-height: 1.6; }
.ol-input, .ol-textarea, .ol-select { width: 100%; box-sizing: border-box; background: var(--rv-card);
  border: 1px solid var(--rv-hair) !important; border-radius: var(--rv-r) !important;
  color: var(--rv-ink) !important; font: 13px var(--rv-sans); padding: 10px 12px; outline: none; }
.ol-textarea { min-height: 88px; resize: vertical; font-family: var(--rv-mono); font-size: 12px; }
.ol-checks { display: flex; gap: 10px; flex-wrap: wrap; }
.ol-checks label { display: flex; align-items: center; gap: 6px; font: 12px var(--rv-mono); font-weight: 400;
  border: 1px solid var(--rv-hair); border-radius: 6px; padding: 8px 10px; cursor: pointer; }
.ol-modal-ops { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; flex-wrap: wrap; }
.ol-kv { display: flex; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--rv-hair-2); font-size: 12.5px; }
.ol-kv b { flex: 0 0 100px; font-weight: 600; color: var(--rv-muted); }
.ol-kv span { flex: 1; overflow-wrap: anywhere; font-family: var(--rv-mono); font-size: 12px; }
.ol-secret { display: block; width: 100%; box-sizing: border-box; font: 12px var(--rv-mono);
  background: var(--rv-paper-2); border: 1px solid var(--rv-hair); border-radius: var(--rv-r);
  padding: 12px; overflow-wrap: anywhere; margin: 10px 0; }
.ol-alert { border: 1px solid rgba(190,140,40,.35); background: rgba(190,140,40,.10); color: #8a5f18;
  border-radius: var(--rv-r); padding: 11px 13px; font-size: 12.5px; line-height: 1.7; margin: 10px 0; }

@media (max-width: 720px) {
  .ol-root { padding: 20px 14px 60px; }
  .ol-panel { padding: 4px 12px; }
  .ol-row { gap: 10px; padding: 14px 2px; }
  .ol-cell { flex: 1 1 45%; }
  .ol-row-ops { flex: 1 1 100%; }
  .ol-btn.sm { min-height: 44px; }
  .ol-modal { padding: 18px; }
  .ol-kv b { flex: 0 0 84px; }
}
`;
