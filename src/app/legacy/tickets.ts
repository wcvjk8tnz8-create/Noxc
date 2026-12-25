/**
 * Tickets 页面控制器 · 收件箱式工单（2026-12-12 重做）
 *
 * 左列表 / 右大聊天窗，底部常驻大输入框。图片支持：
 *   · 点按钮选图、Ctrl+V 粘贴截图、拖放图片
 *   · 上传 → 拿到 key → 本地 blob 预览 → 发送时只提交 key 数组
 *   · 已发图片走 /api/tickets/image/<key> 鉴权读取，点缩略图放大
 *
 * 与后端约定：数据库只存 key，不存 URL；前端永远不把外链字符串交给服务端，
 * 服务端也只接受 tk-<uid>-... 格式的 key。R2 未绑定时上传接口回 501，
 * 这里 toast 明确提示，纯文字工单照常可提交。
 */
import {
  api, esc, fmtTime, toast, loadBranding, applyBranding, mountShell, onCleanup, pageInterval,
  trapModal,
} from '../lib/runtime';
import { currentLang } from '../lib/i18n';

import type { LegacyCtx } from '../lib/types';

type Pending = { key: string; blob: string; name: string };

const MAX_IMAGES = 4;
const MAX_BYTES = 5 * 1024 * 1024;
const OK_TYPES = /^image\/(png|jpeg|gif|webp)$/;

export async function mountTickets(_root: HTMLElement | null): Promise<void> {
  const $ = (id: string): any => document.getElementById(id);
  let curStatus = '', curPage = 1, curPages = 1, isAdmin = false;
  let activeId = 0, activeTicket: any = null;
  let composerImgs: Pending[] = [], newImgs: Pending[] = [];
  let sending = false, uploading = false;

  /* 切页重新挂载时，清掉上一份轮询，避免两个定时器同时刷同一张单 */
  const w: any = window as any;
  if (w.__tkPoll) { clearInterval(w.__tkPoll); w.__tkPoll = null; }

  mountShell('tickets').then(async () => {
    applyBranding(await loadBranding());
    load();
  }).catch((e) => console.error('初始化失败', e));

  function statusBadge(s: string) {
    const map: Record<string, string> = { open: 'warn', pending: 'inf', answered: 'ok', closed: '' };
    const cn: Record<string, string> = { open: '待处理', pending: '处理中', answered: '有回复', closed: '已关闭' };
    return `<span class="badge ${map[s] || ''}" data-en="${s === 'open' ? 'Open' : s === 'pending' ? 'In progress' : s === 'answered' ? 'Answered' : 'Closed'}">${cn[s] || esc(s)}</span>`;
  }

  /* ── 列表 ─────────────────────────────────────────────────────────── */
  async function load() {
    try {
      const d: any = await api.get(`/api/tickets?status=${encodeURIComponent(curStatus)}&page=${curPage}`);
      isAdmin = !!d.isAdmin;
      curPages = d.pages || 1;
      renderList(d.items || []);
      $('tkPageInfo').textContent = `共 ${d.total ?? 0} 条 · 第 ${d.page ?? 1}/${d.pages ?? 1} 页`;
      $('tkPageInfo').setAttribute('data-en', `${d.total} total · Page ${d.page}/${d.pages}`);
      ($('tkPrev') as HTMLButtonElement).disabled = d.page <= 1;
      ($('tkNext') as HTMLButtonElement).disabled = d.page >= d.pages;
    } catch (e: any) { toast(e.message, 'err'); }
  }

  function renderList(items: any[]) {
    const box = $('tkList');
    if (!items.length) {
      box.innerHTML = `<div class="tk-empty"><b data-en="No tickets">暂无工单</b><span data-en="Click + New ticket to start a conversation.">点上方「＋ 提交工单」开始对话</span></div>`;
      return;
    }
    box.innerHTML = items.map((t: any) => `
      <button class="tk-item${Number(t.id) === activeId ? ' active' : ''}" data-view="${Number(t.id)}" data-no-glass type="button">
        <div class="tk-item-t">${esc(t.subject)}</div>
        <div class="tk-item-p">${esc(String(t.last_content || (t.lastImages ? '[图片]' : '（无文字内容）')).replace(/\s+/g, ' ').slice(0, 90))}</div>
        <div class="tk-item-meta">
          <span>${statusBadge(t.status)}${t.lastImages ? ' 📎' : ''} · ${Number(t.reply_count)} ${'条回复'}</span>
          <span>${esc(fmtTime(t.updated_at))}</span>
          ${isAdmin ? `<span class="tk-item-email">${esc(t.userEmail || '')}</span>` : ''}
        </div>
      </button>`).join('');
    box.querySelectorAll('[data-view]').forEach((b: any) => {
      b.onclick = () => openTicket(Number(b.dataset.view));
    });
  }

  /* ── 聊天窗 ───────────────────────────────────────────────────────── */
  function renderMessages(replies: any[]) {
    const box = $('tkMessages');
    if (!replies.length) {
      box.innerHTML = `<div class="tk-empty"><b data-en="No messages">暂无消息</b></div>`;
      return;
    }
    box.innerHTML = replies.map((r: any) => {
      const mine = isAdmin ? !!r.is_admin : !r.is_admin;
      const who = r.is_admin
        ? (isAdmin ? '管理员（我）' : '管理员')
        : (isAdmin ? (r.email || '用户') : '我');
      const imgs: string[] = Array.isArray(r.images) ? r.images : [];
      return `<div class="tk-msg${mine ? ' mine' : ''}">
        <div class="tk-msg-head"><span class="tk-msg-who">${esc(who)}</span><span>${esc(fmtTime(r.created_at))}</span></div>
        ${r.content ? `<div class="tk-msg-body">${esc(String(r.content)).replace(/\n/g, '<br>')}</div>` : ''}
        ${imgs.length ? `<div class="tk-att${r.content ? '' : ' tk-att-only'}">${imgs.map((u) =>
          `<img src="${esc(u)}" data-full="${esc(u)}" alt="附件图片" loading="lazy">`).join('')}</div>` : ''}
      </div>`;
    }).join('');
    box.querySelectorAll('[data-full]').forEach((img: any) => {
      img.onclick = () => openLightbox(img.dataset.full);
    });
  }

  async function openTicket(id: number, quiet = false) {
    const box = $('tkMessages');
    const nearBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    let d: any;
    try { d = await api.get('/api/tickets/' + id); }
    catch (e: any) { if (!quiet) toast(e.message, 'err'); return; }

    activeId = id; activeTicket = d.ticket; isAdmin = !!d.isAdmin;
    $('tkChatEmpty').style.display = 'none';
    const chat = $('tkChat');
    chat.style.display = 'flex';
    $('tkShell').dataset.mobile = 'chat';

    $('tkChatSubject').textContent = `#${id} · ${d.ticket.subject}`;
    $('tkChatMeta').innerHTML = `${statusBadge(d.ticket.status)}
      <span>${esc(fmtTime(d.ticket.created_at))}</span>
      ${isAdmin && d.ticket.userEmail ? `<span>${esc(d.ticket.userEmail)}</span>` : ''}
      <span>${(d.replies || []).length} 条消息</span>`;
    renderMessages(d.replies || []);

    const closed = d.ticket.status === 'closed';
    $('tkComposer').style.display = closed ? 'none' : '';
    $('tkClosed').hidden = !closed;
    $('tkBtnClose').style.display = closed ? 'none' : '';
    $('tkBtnClose').onclick = closeActive;
    $('tkRefresh').onclick = () => openTicket(activeId);
    $('tkSend').onclick = sendReply;

    if (!quiet || nearBottom) box.scrollTop = box.scrollHeight;
    /* 仅主动打开 / 发送后刷新列表选中态；20 秒轮询（quiet）不重复拉列表，
       拉失败也保留已有 DOM，不清成「暂无工单」。 */
    if (!quiet) {
      try { renderList(await currentList()); } catch { /* 保留已有列表 */ }
    }
  }

  /** 重新拉当前页列表，只为刷新选中态 / 回复数，不重置聊天区 */
  async function currentList(): Promise<any[]> {
    const d: any = await api.get(`/api/tickets?status=${encodeURIComponent(curStatus)}&page=${curPage}`);
    curPages = d.pages || 1;
    return d.items || [];
  }

  async function sendReply() {
    if (sending || uploading || !activeId) return;
    const input = $('tkInput') as HTMLTextAreaElement;
    const content = String(input.value || '').trim();
    const keys = composerImgs.map((p) => p.key);
    if (!content && !keys.length) { toast('请输入内容或添加图片', 'err'); return; }
    sending = true;
    const btn = $('tkSend') as HTMLButtonElement;
    btn.disabled = true;
    try {
      const r: any = await api.post(`/api/tickets/${activeId}/reply`, { content, images: keys });
      if (r.imagesDropped) toast('图片未保存（存储暂不可用），文字已发送', 'err');
      input.value = '';
      clearPending('composer');
      await openTicket(activeId);
      toast('已发送');
      load();
    } catch (e: any) { toast(e.message, 'err'); }
    finally { sending = false; btn.disabled = false; }
  }

  async function closeActive() {
    if (!activeId) return;
    if (!window.confirm('确定关闭这个工单吗？关闭后无法继续回复。')) return;
    try {
      await api.post(`/api/tickets/${activeId}/close`, {});
      toast('工单已关闭');
      await openTicket(activeId);
      load();
    } catch (e: any) { toast(e.message, 'err'); }
  }

  /* ── 图片：上传 / 预览 / 粘贴 / 拖放 / 放大 ─────────────────────────── */
  function pendingOf(target: 'composer' | 'new') { return target === 'new' ? newImgs : composerImgs; }

  function renderPreviews(target: 'composer' | 'new') {
    const list = pendingOf(target);
    const box = $(target === 'new' ? 'tkNewPreviews' : 'tkPreviews');
    if (!box) return;
    box.innerHTML = list.map((p, i) => `<div class="tk-prev">
      <img src="${esc(p.blob)}" alt="${esc(p.name)}">
      <button type="button" class="tk-prev-x" data-rm="${i}" data-no-glass aria-label="移除">×</button>
    </div>`).join('');
    box.querySelectorAll('[data-rm]').forEach((b: any) => {
      b.onclick = () => {
        const i = Number(b.dataset.rm);
        if (list[i]) { try { URL.revokeObjectURL(list[i].blob); } catch { /* 忽略 */ } list.splice(i, 1); }
        renderPreviews(target);
      };
    });
  }

  function clearPending(target: 'composer' | 'new') {
    const list = pendingOf(target);
    for (const p of list) { try { URL.revokeObjectURL(p.blob); } catch { /* 忽略 */ } }
    if (target === 'new') newImgs = []; else composerImgs = [];
    renderPreviews(target);
    const file = $(target === 'new' ? 'tkNewFile' : 'tkFile');
    if (file) file.value = '';
  }

  async function uploadFiles(files: File[], target: 'composer' | 'new') {
    const list = pendingOf(target);
    if (!files.length) return;
    uploading = true;
    const sendBtn = $('tkSend') as HTMLButtonElement | null;
    if (sendBtn) sendBtn.disabled = true;
    try {
      for (const f of files) {
        if (list.length >= MAX_IMAGES) { toast(`最多 ${MAX_IMAGES} 张图片`, 'err'); break; }
        if (!OK_TYPES.test(String(f.type || ''))) { toast('仅支持 PNG / JPG / GIF / WebP 图片', 'err'); continue; }
        if (f.size > MAX_BYTES) { toast('单张图片不能超过 5MB', 'err'); continue; }
        const form = new FormData();
        form.append('file', f);
        try {
          const res = await fetch('/api/tickets/upload', {
            method: 'POST', body: form, credentials: 'same-origin',
            headers: { 'X-Lang': currentLang() },
          });
          const d: any = await res.json().catch(() => ({}));
          if (!d.success || !d.key) { toast(d.message || '图片上传失败', 'err'); continue; }
          list.push({ key: String(d.key), blob: URL.createObjectURL(f), name: f.name || 'image' });
          renderPreviews(target);
        } catch { toast('图片上传失败，请重试', 'err'); }
      }
    } finally {
      uploading = false;
      if (sendBtn) sendBtn.disabled = false;
      const file = $(target === 'new' ? 'tkNewFile' : 'tkFile');
      if (file) file.value = '';
    }
  }

  function bindImageInputs(fileId: string, textId: string, target: 'composer' | 'new') {
    const file = $(fileId) as HTMLInputElement | null;
    const text = $(textId) as HTMLTextAreaElement | null;
    if (file) file.onchange = () => { void uploadFiles(Array.from(file.files || []), target); };
    if (text) {
      text.addEventListener('paste', (ev: any) => {
        const imgs: File[] = [];
        for (const it of Array.from(ev.clipboardData?.items || []) as any[]) {
          if (String(it.type || '').startsWith('image/')) {
            const f = it.getAsFile?.(); if (f) imgs.push(f);
          }
        }
        if (imgs.length) { ev.preventDefault(); void uploadFiles(imgs, target); }
      });
      text.addEventListener('dragover', (ev: any) => ev.preventDefault());
      text.addEventListener('drop', (ev: any) => {
        const imgs = Array.from(ev.dataTransfer?.files || []).filter((f: any) => OK_TYPES.test(String(f.type || '')));
        if (imgs.length) { ev.preventDefault(); void uploadFiles(imgs, target); }
      });
    }
  }
  bindImageInputs('tkFile', 'tkInput', 'composer');
  bindImageInputs('tkNewFile', 'tkNewBody', 'new');

  /* Enter 发送 / Shift+Enter 换行（手机软键盘不强制发送） */
  const composerInput = $('tkInput') as HTMLTextAreaElement | null;
  if (composerInput) composerInput.onkeydown = (ev: KeyboardEvent) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault(); void sendReply();
    }
  };

  let lightboxRelease: ((opts?: { restoreFocus?: boolean }) => void) | null = null;
  function openLightbox(url: string) {
    $('tkLightboxImg').src = url;
    $('tkLightbox').classList.add('show');
    if (lightboxRelease) lightboxRelease({ restoreFocus: false });
    lightboxRelease = trapModal($('tkLightbox'), {
      onEscape: () => closeLightbox(),
      initialFocus: '#tkLightboxClose',
    });
  }
  function closeLightbox() {
    if (!$('tkLightbox')?.classList.contains('show')) return;
    $('tkLightbox').classList.remove('show');
    $('tkLightboxImg').removeAttribute('src');
    if (lightboxRelease) lightboxRelease();
    lightboxRelease = null;
  }
  $('tkLightbox').onclick = (ev: any) => { if (ev.target !== $('tkLightboxImg')) closeLightbox(); };
  $('tkLightboxClose').onclick = closeLightbox;

  /* ── 新建工单覆盖层 ─────────────────────────────────────────────────
     Esc 只在弹窗打开时由焦点陷阱处理：弹窗未开时按 Esc 绝不清草稿；
     Esc / 点遮罩关闭保留草稿（重开继续写），取消 / 提交成功才清空。 */
  let newRelease: ((opts?: { restoreFocus?: boolean }) => void) | null = null;
  function openNew() {
    $('tkNew').classList.add('show');
    if (newRelease) newRelease({ restoreFocus: false });
    newRelease = trapModal($('tkNew').querySelector('.tk-new') || $('tkNew'), {
      onEscape: () => closeNew(false),
      initialFocus: '#tkNewSubject',
    });
  }
  function closeNew(clear = true) {
    if (!$('tkNew')?.classList.contains('show')) return;
    $('tkNew').classList.remove('show');
    if (newRelease) newRelease();
    newRelease = null;
    if (clear) {
      $('tkNewSubject').value = '';
      $('tkNewBody').value = '';
      clearPending('new');
    }
  }
  $('btnNew').onclick = openNew;
  $('tkNewCancel').onclick = () => closeNew(true);
  $('tkNew').onclick = (ev: any) => { if (ev.target === $('tkNew')) closeNew(false); };
  onCleanup(() => {
    if (newRelease) newRelease({ restoreFocus: false });
    if (lightboxRelease) lightboxRelease({ restoreFocus: false });
    newRelease = null; lightboxRelease = null;
  });
  $('tkNewSubmit').onclick = async () => {
    if (sending || uploading) return;
    const subject = String($('tkNewSubject').value || '').trim();
    const content = String($('tkNewBody').value || '').trim();
    const keys = newImgs.map((p) => p.key);
    if (!subject) { toast('请填写工单标题', 'err'); return; }
    if (!content && !keys.length) { toast('请填写内容或附上图片', 'err'); return; }
    sending = true;
    $('tkNewSubmit').disabled = true;
    try {
      const r: any = await api.post('/api/tickets', { subject, content, images: keys });
      if (r.imagesDropped) toast('图片未保存（存储暂不可用），文字工单已提交', 'err');
      closeNew();
      toast('工单已提交');
      curPage = 1;
      await load();
      if (r.id) await openTicket(Number(r.id));
    } catch (e: any) { toast(e.message, 'err'); }
    finally { sending = false; $('tkNewSubmit').disabled = false; }
  };

  /* ── 筛选 / 分页 / 手机返回 ───────────────────────────────────────── */
  document.querySelectorAll('#tkFilters [data-st]').forEach((b: any) => {
    b.onclick = () => {
      curStatus = String(b.dataset.st || '');
      curPage = 1;
      document.querySelectorAll('#tkFilters [data-st]').forEach((x: any) => x.classList.toggle('primary', x === b));
      load();
    };
  });
  $('tkPrev').onclick = () => { if (curPage > 1) { curPage--; load(); } };
  $('tkNext').onclick = () => { if (curPage < curPages) { curPage++; load(); } };
  $('tkBack').onclick = () => { $('tkShell').dataset.mobile = 'list'; };

  /* 轻量轮询：只在「没在打字 / 没传图 / 页面可见」时刷新，绝不打断输入。
     用户没在输入框里写字才拉，对方回复 20 秒内会出现。 */
  pageInterval(() => {
    if (!activeId || document.hidden || sending || uploading) return;
    const input = $('tkInput') as HTMLTextAreaElement | null;
    if (input && (String(input.value || '').trim() || composerImgs.length)) return;
    void openTicket(activeId, true);
  }, 20_000);
}
