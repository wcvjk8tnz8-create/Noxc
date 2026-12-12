/**
 * 工单系统 · 收件箱式双栏布局（2026-12-12 重做）
 *
 * 站长要求「比较大的聊天和输入框」+ 支持发图。旧版是「小表格 + 小弹窗」，
 * 这里换成左列表 / 右大聊天窗：消息区独立滚动、底部常驻大输入框与图片托盘。
 *
 * 与 Energy / ApiConsole 同款：本文件是字符串常量，由页面用 style 标签注入，
 * 不动 main.tsx 既有的 5 层 CSS 与「形态层最后」契约；颜色只用 --zx-* 令牌
 * 与 .tk-* 私有变量，明暗两套在下方分别定义，形态层零颜色字面量。
 * 不写任何 animation / transition —— 全站动效默认暂停。
 */
export const ticketsCss = String.raw`/* Noxc · Support Tickets · 收件箱式工单 */

:root {
  --tk-panel: rgba(255, 255, 255, .84);
  --tk-panel-solid: #ffffff;
  --tk-bubble: rgba(11, 87, 208, .075);
  --tk-bubble-mine: rgba(11, 87, 208, .145);
  --tk-composer: rgba(247, 250, 255, .92);
  --tk-shadow: 0 18px 52px rgba(8, 24, 56, .14);
  --tk-zoom: rgba(4, 12, 28, .86);
}
html[data-theme="dark"] {
  --tk-panel: rgba(17, 24, 39, .86);
  --tk-panel-solid: #111827;
  --tk-bubble: rgba(168, 199, 250, .095);
  --tk-bubble-mine: rgba(168, 199, 250, .17);
  --tk-composer: rgba(11, 17, 28, .94);
  --tk-shadow: 0 18px 52px rgba(0, 0, 0, .48);
  --tk-zoom: rgba(2, 6, 16, .94);
}

.tk-shell {
  display: grid;
  grid-template-columns: minmax(280px, 330px) minmax(0, 1fr);
  gap: 14px;
  height: clamp(560px, calc(100vh - 150px), 920px);
  min-height: 0;
}
.tk-pane {
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--zx-hair);
  border-radius: 18px;
  background: var(--tk-panel);
  -webkit-backdrop-filter: blur(16px) saturate(160%);
  backdrop-filter: blur(16px) saturate(160%);
  box-shadow: var(--tk-shadow);
}
.tk-pane-head { padding: 15px 16px 12px; border-bottom: 1px solid var(--zx-hair); }
.tk-pane-head h1 { margin: 0 0 4px; font-size: 20px; font-weight: 800; letter-spacing: -.4px; }
.tk-pane-head .sub { margin: 0; font-size: 12px; color: var(--zx-muted); }
.tk-pane-head .tk-new-btn { margin-top: 12px; width: 100%; }

.tk-filters { display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 12px; border-bottom: 1px solid var(--zx-hair); }
.tk-list { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 10px 12px; }
.tk-item {
  display: block; width: 100%; text-align: left; box-sizing: border-box;
  margin: 0 0 7px; padding: 12px 13px; border-radius: 14px;
  border: 1px solid transparent; background: transparent;
  color: var(--zx-ink); cursor: pointer; font: inherit;
}
.tk-item:hover { background: var(--tk-bubble); }
.tk-item.active { background: var(--tk-bubble-mine); border-color: var(--zx-hair); }
.tk-item-t { font-size: 14px; font-weight: 700; line-height: 1.45; word-break: break-word; }
.tk-item-p {
  margin-top: 5px; font-size: 12px; color: var(--zx-muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tk-item-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 9px; font-size: 11px; color: var(--zx-muted); }
.tk-item-email { max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--zx-hair); font-size: 12px; color: var(--zx-muted); }

.tk-chat-pane { min-width: 0; }
.tk-chat-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 14px 18px; border-bottom: 1px solid var(--zx-hair); }
.tk-chat-title { font-size: 17px; font-weight: 800; line-height: 1.4; word-break: break-word; }
.tk-chat-meta { margin-top: 5px; font-size: 12px; color: var(--zx-muted); display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.tk-chat-actions { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; }
.tk-empty { margin: auto; padding: 48px 24px; text-align: center; color: var(--zx-muted); }
.tk-empty b { display: block; margin-bottom: 8px; font-size: 16px; color: var(--zx-ink); }
.tk-empty span { font-size: 13px; }

.tk-messages { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 22px; display: flex; flex-direction: column; gap: 14px; }
.tk-msg { align-self: flex-start; max-width: min(78%, 760px); padding: 12px 14px; border-radius: 16px; background: var(--tk-bubble); border: 1px solid var(--zx-hair); }
.tk-msg.mine { align-self: flex-end; background: var(--tk-bubble-mine); }
.tk-msg-head { display: flex; gap: 10px; align-items: center; margin-bottom: 7px; font-size: 11px; color: var(--zx-muted); }
.tk-msg-who { font-weight: 700; color: var(--zx-body); }
.tk-msg-body { font-size: 14px; line-height: 1.72; white-space: pre-wrap; word-break: break-word; color: var(--zx-ink); }
.tk-att { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin-top: 10px; }
.tk-att img { display: block; width: 100%; height: 118px; object-fit: cover; border-radius: 10px; border: 1px solid var(--zx-hair); background: var(--zx-paper-2); cursor: zoom-in; }
.tk-att-only { margin-top: 0; }

.tk-composer { flex-shrink: 0; padding: 12px 16px 14px; border-top: 1px solid var(--zx-hair); background: var(--tk-composer); }
.tk-input {
  display: block; width: 100%; box-sizing: border-box;
  min-height: 132px; max-height: 340px; resize: vertical;
  padding: 12px 14px; border-radius: 14px; border: 1px solid var(--zx-hair);
  background: var(--zx-paper); color: var(--zx-ink);
  font: inherit; font-size: 14px; line-height: 1.65;
}
.tk-input:focus { outline: 2px solid var(--zx-blue); outline-offset: 1px; }
.tk-input::placeholder { color: var(--zx-muted); }
.tk-bar { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin-top: 10px; }
.tk-file { display: none; }
.tk-upload { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; white-space: nowrap; }
.tk-hint { flex: 1; min-width: 170px; font-size: 11px; color: var(--zx-muted); }
.tk-previews { display: flex; gap: 9px; flex-wrap: wrap; margin-bottom: 10px; }
.tk-prev { position: relative; width: 78px; height: 78px; }
.tk-prev img { width: 100%; height: 100%; object-fit: cover; border-radius: 10px; border: 1px solid var(--zx-hair); }
.tk-prev-x {
  position: absolute; top: -7px; right: -7px; width: 23px; height: 23px;
  border-radius: 50%; border: 1px solid var(--zx-hair); background: var(--tk-panel-solid);
  color: var(--zx-ink); font-size: 14px; line-height: 1; cursor: pointer;
}
.tk-closed { flex-shrink: 0; padding: 15px 18px; border-top: 1px solid var(--zx-hair); font-size: 13px; color: var(--zx-muted); text-align: center; }
.tk-back { display: none; }

/* 新建工单：大覆盖层，输入框比聊天框更大 */
.tk-overlay { position: fixed; inset: 0; z-index: 80; display: none; align-items: center; justify-content: center; padding: 18px; background: var(--tk-zoom); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
.tk-overlay.show { display: flex; }
.tk-new { width: min(760px, 96vw); max-height: 90vh; overflow-y: auto; box-sizing: border-box; padding: 22px; border-radius: 20px; border: 1px solid var(--zx-hair); background: var(--tk-panel-solid); box-shadow: var(--tk-shadow); }
.tk-new h2 { margin: 0 0 5px; font-size: 20px; font-weight: 800; }
.tk-new .tk-sub { margin: 0 0 4px; font-size: 12px; color: var(--zx-muted); }
.tk-field { margin-top: 14px; }
.tk-field > label { display: block; margin-bottom: 6px; font-size: 12px; color: var(--zx-muted); }
.tk-field input { width: 100%; box-sizing: border-box; padding: 11px 13px; border-radius: 12px; border: 1px solid var(--zx-hair); background: var(--zx-paper); color: var(--zx-ink); font: inherit; font-size: 14px; }
.tk-field input:focus { outline: 2px solid var(--zx-blue); outline-offset: 1px; }
.tk-new .tk-input { min-height: 190px; }
.tk-new-foot { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
.tk-new-foot .tk-new-hint { flex: 1; min-width: 180px; align-self: center; font-size: 11px; color: var(--zx-muted); }

/* 图片放大 */
.tk-lightbox { position: fixed; inset: 0; z-index: 90; display: none; align-items: center; justify-content: center; padding: 24px; background: var(--tk-zoom); cursor: zoom-out; }
.tk-lightbox.show { display: flex; }
.tk-lightbox img { max-width: 96vw; max-height: 88vh; object-fit: contain; border-radius: 12px; border: 1px solid var(--zx-hair); }
.tk-lightbox-x { position: absolute; top: 18px; right: 20px; }

@media (max-width: 900px) {
  .tk-shell { grid-template-columns: 1fr; height: clamp(520px, calc(100vh - 138px), 900px); }
  .tk-shell[data-mobile="chat"] .tk-list-pane { display: none; }
  .tk-shell[data-mobile="list"] .tk-chat-pane { display: none; }
  .tk-back { display: inline-flex; }
}
@media (max-width: 640px) {
  .tk-shell { height: clamp(500px, calc(100vh - 128px), 900px); gap: 10px; }
  .tk-pane { border-radius: 14px; }
  .tk-messages { padding: 14px; }
  .tk-msg { max-width: 92%; }
  .tk-att img { height: 96px; }
  .tk-composer { padding: 10px 12px 12px; }
  .tk-input { min-height: 104px; }
  .tk-hint { display: none; }
  .tk-bar .tk-send { width: 100%; }
  .tk-new { padding: 16px; }
  .tk-new .tk-input { min-height: 150px; }
}
`;
