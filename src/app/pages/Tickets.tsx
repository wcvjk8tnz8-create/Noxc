import { useEffect, useRef } from 'react';
import { mountTickets } from '../legacy/tickets';
import { refreshRuntime, cleanupPage } from '../lib/runtime';
import { ticketsCss } from '../../html/ticketsCss';
import { liquidGlassCss } from '../../html/liquidGlassCss';

/**
 * Tickets —— 2026-12-12 重做：收件箱式双栏（左列表 / 右大聊天窗）。
 *
 * 站长要求「工单支持输入图片」+「比较大的聊天和输入框」。旧版是 6 列表格
 * 加一个小 modal，聊天气泡挤在 480px 弹窗里；现在聊天区独占右栏、独立滚动，
 * 底部常驻 132px 大输入框 + 图片托盘，新建工单是 760px 覆盖层（190px 输入框）。
 *
 * 与 Energy / ApiConsole 同款：CSS 由页面注入字符串，不动 main.tsx 的
 * 5 层加载顺序。mountShell('tickets') 仍由 legacy 控制器调用，侧栏 / 顶栏、
 * i18n（data-en）、liquid glass 按钮材质、动效默认暂停全部保持。
 */
export default function TicketsPage() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.body.className = "";
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = false;
    let alive = true;
    (async () => {
      try { await mountTickets(ref.current); } catch (e) { console.error('[tickets] 页面初始化失败', e); }
      if (alive) refreshRuntime();
    })();
    return () => { alive = false; cleanupPage(); };
  }, []);
  return (
    <div className="page-root" ref={ref}>
      <div id="bg"></div>
      <header className="topbar" id="topbar"></header>
      <aside className="sidebar" id="sidebar"></aside>

      <main className="main"><div className="main-in"><div className="wrap">
        <div className="tk-shell" id="tkShell" data-mobile="list">

          {/* 左：工单列表 */}
          <section className="tk-pane tk-list-pane">
            <div className="tk-pane-head">
              <h1 data-en="Support Tickets">工单系统</h1>
              <p className="sub" data-en="Describe the problem, attach screenshots, and the admin will reply here.">遇到问题？提交工单，附上截图，管理员会在这里回复</p>
              <button className="btn primary tk-new-btn" id="btnNew" data-en="New ticket">＋ 提交工单</button>
            </div>
            <div className="tk-filters" id="tkFilters">
              <button className="btn sm primary" data-st="" data-en="All">全部</button>
              <button className="btn sm" data-st="open" data-en="Open">待处理</button>
              <button className="btn sm" data-st="pending" data-en="In progress">处理中</button>
              <button className="btn sm" data-st="answered" data-en="Answered">有回复</button>
              <button className="btn sm" data-st="closed" data-en="Closed">已关闭</button>
            </div>
            <div className="tk-list" id="tkList">
              <div className="tk-empty"><b data-en="Loading…">加载中…</b></div>
            </div>
            <div className="tk-pager">
              <span id="tkPageInfo" data-en="Loading…">加载中…</span>
              <span className="row" style={{ gap: "6px" }}>
                <button className="btn sm" id="tkPrev" data-en="Previous">上一页</button>
                <button className="btn sm" id="tkNext" data-en="Next">下一页</button>
              </span>
            </div>
          </section>

          {/* 右：大聊天窗 */}
          <section className="tk-pane tk-chat-pane">
            <div className="tk-empty" id="tkChatEmpty">
              <b data-en="Select a ticket">选择一条工单</b>
              <span data-en="The full conversation and the reply box will appear here.">完整的对话与回复框会显示在这里</span>
            </div>

            <div id="tkChat" style={{ display: "none", flexDirection: "column", minHeight: 0, flex: 1 }}>
              <div className="tk-chat-head">
                <div style={{ minWidth: 0 }}>
                  <button className="btn sm tk-back" id="tkBack" data-en="Back">← 返回</button>
                  <div className="tk-chat-title" id="tkChatSubject">—</div>
                  <div className="tk-chat-meta" id="tkChatMeta"></div>
                </div>
                <div className="tk-chat-actions">
                  <button className="btn sm" id="tkRefresh" data-en="Refresh">刷新</button>
                  <button className="btn sm" id="tkBtnClose" data-en="Close ticket">关闭工单</button>
                </div>
              </div>

              <div className="tk-messages" id="tkMessages"></div>

              <div className="tk-composer" id="tkComposer">
                <div className="tk-previews" id="tkPreviews"></div>
                <textarea
                  id="tkInput" className="tk-input" maxLength={4000}
                  placeholder="输入消息… 可粘贴截图（Ctrl+V），或点下方按钮添加图片。Enter 发送，Shift+Enter 换行"
                  data-en="Type a message… Paste a screenshot (Ctrl+V) or use the button below. Enter to send, Shift+Enter for a new line"
                ></textarea>
                <div className="tk-bar">
                  <label className="btn sm tk-upload" htmlFor="tkFile" data-en="Add images">＋ 图片
                    <input className="tk-file" id="tkFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple />
                  </label>
                  <span className="tk-hint" data-en="Up to 4 images, 5 MB each. Screenshots are private to this ticket.">最多 4 张 · 单张 ≤ 5MB · 图片仅本工单参与者可见</span>
                  <button className="btn primary tk-send" id="tkSend" data-en="Send reply">发送回复 ↗</button>
                </div>
              </div>
              <div className="tk-closed" id="tkClosed" hidden data-en="This ticket is closed and cannot be replied to.">工单已关闭，无法追加回复。</div>
            </div>
          </section>
        </div>
      </div></div></main>

      {/* 新建工单：大覆盖层 */}
      <div className="tk-overlay" id="tkNew">
        <div className="tk-new" role="dialog" aria-modal="true">
          <h2 data-en="New support ticket">提交工单</h2>
          <p className="tk-sub" data-en="One line for the title, details and screenshots below.">一句话标题，下面写详情、贴截图</p>
          <div className="tk-field">
            <label htmlFor="tkNewSubject" data-en="Subject">标题</label>
            <input id="tkNewSubject" maxLength={120} placeholder="例如：NL 支付完成但域名没开通" data-en="e.g. Paid with NL but the domain was not created" />
          </div>
          <div className="tk-field">
            <label htmlFor="tkNewBody" data-en="Details">内容</label>
            <textarea id="tkNewBody" className="tk-input" maxLength={4000} placeholder="详细说明：域名、订单号、报错信息、发生时间…" data-en="Details: domain, order id, error message, when it happened…"></textarea>
          </div>
          <div className="tk-field">
            <label data-en="Screenshots (optional)">截图（可选）</label>
            <div className="tk-previews" id="tkNewPreviews"></div>
            <label className="btn sm tk-upload" htmlFor="tkNewFile" data-en="Add images">＋ 添加图片
              <input className="tk-file" id="tkNewFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple />
            </label>
          </div>
          <div className="tk-new-foot">
            <span className="tk-new-hint" data-en="Images are stored on our server and visible only to you and the admin.">图片仅你与管理员可见</span>
            <button className="btn" id="tkNewCancel" data-en="Cancel">取消</button>
            <button className="btn primary" id="tkNewSubmit" data-en="Submit ticket">提交工单</button>
          </div>
        </div>
      </div>

      {/* 图片放大 */}
      <div className="tk-lightbox" id="tkLightbox" role="dialog" aria-modal="true" aria-label="图片预览">
        <button className="btn sm tk-lightbox-x" id="tkLightboxClose" data-en="Close">关闭 ✕</button>
        <img id="tkLightboxImg" alt="" />
      </div>

      <div className="modal" id="modal"><div className="modal-card" id="modalCard"></div></div>
      <div id="toast"></div>
      <style>{ticketsCss + liquidGlassCss}</style>
    </div>
  );
}
