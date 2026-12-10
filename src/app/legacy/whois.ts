/**
 * Whois 页面控制器（由 whois.html 内联脚本平移）
 * 外部符号由 runtime 提供；DOM 查询作用于当前挂载的页面。
 */
import { api, esc, fmtTime, toast, loadBranding, applyBranding, mountShell } from '../lib/runtime';
import { configureApplyPause, isApplyPausedFor, applyPausedMessageFor, sortPreferred } from '../lib/applyPause';

import type { LegacyCtx } from '../lib/types';

export async function mountWhois(_root: HTMLElement | null): Promise<void> {
  
  let rootDomain = '';
  
  async function doQuery() {
    const raw = document.getElementById('q').value.trim();
    const box = document.getElementById('result');
    if (!raw) { box.style.display = 'none'; return toast('请输入要查询的域名', 'err'); }
    /* 只写前缀时按页面选中的根域名拼成完整 FQDN；
       输入含点号的完整域名则原样查询（可查任意外部域名 / 其它根域名）。 */
    const sel = document.getElementById('whoisRootSel') as HTMLSelectElement | null;
    const picked = sel && sel.value ? sel.value : '';
    const name = raw.includes('.') || !picked ? raw : `${raw}.${picked}`;
    try {
      const r = await api.get('/api/whois?name=' + encodeURIComponent(name));
      // 外部域名（可查任意域名，含 DNSHE / .com 等）
      if (r.external) return renderExternal(r, box);
      const cls = r.available ? 'ok' : r.status === 'pending' ? 'warn' : 'danger';
      const badge = r.available
        ? '<span class="badge ok">可注册</span>'
        : `<span class="badge ${r.status === 'pending' ? 'warn' : 'danger'}">${esc(r.statusText)}</span>`;
      box.style.display = '';
      box.innerHTML = `
        <div class="row between" style="margin-bottom:12px">
          <span class="fqdn">${esc(r.fqdn)}</span>
          ${badge}
        </div>
        <div class="kv">
          <div class="k">查询名称</div><div class="mono">${esc(r.query)}</div>
          <div class="k">状态</div><div>${esc(r.statusText)}</div>
          ${r.exists ? `<div class="k">${r.registeredAt ? '申请时间' : ''}</div><div>${r.registeredAt ? fmtTime(r.registeredAt) : ''}</div>` : ''}
          ${r.exists ? `<div class="k">DNS 记录</div><div>${r.recordCount} 条</div>` : ''}
          ${r.holder ? `<div class="k">持有人</div><div class="mono">${esc(r.holder)}${r.mine ? ' <span class="badge ok">本人</span>' : ''}</div>` : ''}
          ${r.reason ? `<div class="k">原因</div><div>${esc(r.reason)}</div>` : ''}
        </div>
        <div class="alert ${cls}" style="margin:14px 0 0">${esc(r.message)}</div>
        ${r.available ? `
          <div class="hint" style="margin-top:8px;font-family:var(--mono)">
            ${r.unlimited ? '管理员不限积分'
              : `${r.short ? '<b style="color:var(--warn)">单字域名</b> ' : ''}需要 ${r.cost} 分` +
                (r.points === null ? '（登录后可见余额）' : ` · 你的余额 ${r.points} 分${r.enough ? '' : '（不足）'}`)}
          </div>
          <div class="row end" style="margin-top:14px">
            ${(() => {
              const rk = String(r.rootDomain || picked || rootDomain || '');
              if (isApplyPausedFor(rk)) {
                return `<span class="dim" data-en="Applications paused for this suffix">该后缀已暂停新申请：${esc(applyPausedMessageFor(rk))}</span>`;
              }
              return isLoggedIn
                ? `<button class="btn primary" id="goApply"${r.enough || r.unlimited ? '' : ' disabled'}>${r.enough || r.unlimited ? '申请这个域名' : '积分不足'}</button>`
                : `<a class="btn primary" href="/login?q=${encodeURIComponent(r.label)}">登录后申请</a>`;
            })()}
          </div>` : ''}
        ${r.reclaimable ? '<div class="hint" style="margin-top:8px">这是你此前被驳回的申请，可直接重新提交。</div>' : ''}
      `;
      const btn = document.getElementById('goApply');
      if (btn) btn.onclick = () => {
        const rk = String(r.rootDomain || picked || rootDomain || '');
        if (isApplyPausedFor(rk)) return toast(applyPausedMessageFor(rk), 'err');
        const rt = encodeURIComponent(rk);
        location.href = '/register?label=' + encodeURIComponent(r.label) + (rt ? '&root=' + rt : '');
      };
    } catch (e) {
      box.style.display = '';
      box.innerHTML = `<div class="alert danger" style="margin:0">${esc(e.message)}</div>`;
    }
  }
  
  /* ---------------- 外部域名结果 ---------------- */
  const SRC_NAME = {
    dnshe: 'DNSHE 公开 WHOIS',
    rdap: 'RDAP（注册局）',
    'zerexa-noxc': 'Zerexa NOXC 接口',
    'zerexa-openapi-whois': 'Zerexa 公开 WHOIS（OpenAPI）',
  };
  
  function renderExternal(r, box) {
    box.style.display = '';
    const d = r.domain || r.query;
    const srcName = SRC_NAME[r.source] || r.source || '外部查询';
  
    // 查询出错
    if (r.registered === null && r.error) {
      const tip = r.partnerManaged
        ? (r.partnerHidden
            ? '该后缀由合作方管理，站长尚未开放查询；开放后即可在此查看 Zerexa 侧注册详情。'
            : '本站只能代查「通过本站注册」的合作域名；其它域名请到 Zerexa 控制台查询。')
        : (r.source === 'dnshe' ? 'DNSHE 公开接口限制 2 次/分钟/IP' : '部分注册局对 RDAP 有频率限制') + '，稍后再试即可。';
      box.innerHTML = `
        <div class="row between" style="margin-bottom:10px">
          <span class="fqdn">${esc(d)}</span>
          <div><span class="badge inf">${esc(r.externalLabel || '（外部域名）')}</span> <span class="badge warn">${r.partnerHidden ? '尚未开放' : '查询失败'}</span></div>
        </div>
        <div class="alert ${r.partnerHidden ? 'warn' : 'danger'}" style="margin:0">${esc(r.error)}</div>
        ${r.partnerName ? `<div class="hint" style="margin-top:8px">管理方：${esc(r.partnerName)} · 后缀 <span class="mono">${esc(r.partnerRoot || '')}</span></div>` : ''}
        ${r.stale ? `<div class="hint" style="margin-top:10px">以下是 ${fmtTime(r.stale.cachedAt)} 的缓存结果：</div>${extBody(r.stale, d, srcName)}` : ''}
        ${linkRow(r)}
        <div class="hint" style="margin-top:10px">提示：${esc(tip)}</div>`;
      return;
    }
  
    box.innerHTML = extBody(r, d, srcName) + partnerCard(r) + hostingCard(r) + linkRow(r);
  }
  
  /* ---------------- 合作方域名信息卡 ---------------- */
  function partnerCard(r) {
    if (!r.partnerManaged) return '';
    const rows = [];
    if (r.partnerName) rows.push(`<div class="k">管理方</div><div>${esc(r.partnerName)}</div>`);
    if (r.partnerRoot) rows.push(`<div class="k">合作后缀</div><div class="mono">${esc(r.partnerRoot)}</div>`);
    if (r.managedBy) rows.push(`<div class="k">注册来源</div><div class="mono">${esc(r.managedBy)}</div>`);
    if (r.registry) rows.push(`<div class="k">注册局</div><div>${esc(r.registry)}</div>`);
    if (typeof r.whoisPrivacy === 'boolean') {
      rows.push(`<div class="k">WHOIS 隐私</div><div>${r.whoisPrivacy
        ? '<span class="badge ok">已开启</span>' : '<span class="badge warn">已关闭</span>'}</div>`);
    }
    if (r.consoleUrl) {
      rows.push(`<div class="k">管理控制台</div><div><a href="${esc(r.consoleUrl)}" target="_blank" rel="noopener" class="mono">${esc(r.consoleUrl)}</a> <span class="dim">（DNS / NS 在此管理）</span></div>`);
    }
    const notice = r.partnerUnavailable
      ? `<div class="alert warn" style="margin:12px 0 0"><b>非权威结果</b><br>${esc(r.error || '')}</div>`
      : `<div class="hint" style="margin-top:10px">注册详情来自 ${esc(r.partnerName || '合作方')} 的 OpenAPI 公开 WHOIS 端点；DNS 记录可在本站「DNS 记录」页经 API 直连 Zerexa 增删改，NS 由对方托管。</div>`;
    return `
      <div class="card flat" style="margin-top:13px">
        <div class="row between" style="align-items:flex-start;margin-bottom:10px">
          <h3 style="margin:0">合作方域名</h3>
          <span class="badge inf">${r.authoritative ? 'Zerexa 权威数据' : '本站镜像'}</span>
        </div>
        <div class="kv">${rows.join('')}</div>
        ${notice}
      </div>`;
  }

  /* ---------------- 托管服务说明卡（仿 DNSHE 公共域名说明页） ---------------- */
  function hostingCard(r) {
    const host = r.hosting;
    const cname = r.cname;
    const ab = r.abuse || {};
    // 只有识别出托管平台，或有 CNAME 指向时才展示
    if (!host && !cname) return '';
  
    const who = host || '第三方服务';
    const report = [];
    const dname = String(r.domain || r.query || '').trim();
    report.push(`<a href="/report?domain=${encodeURIComponent(dname)}">在本站提交举报</a>`);
    if (ab.email) report.push(`投诉邮箱：<a href="mailto:${esc(ab.email)}" class="mono">${esc(ab.email)}</a>`);
    if (ab.url) report.push(`<a href="${esc(ab.url)}" target="_blank" rel="noopener">在线举报入口</a>`);
  
    return `
    <div class="card flat" style="margin-top:13px;border-color:rgba(242,84,91,.35)">
      <div class="row between" style="align-items:flex-start;margin-bottom:10px">
        <div>
          <h3 style="margin:0 0 3px">托管服务说明</h3>
          <div class="hint" style="margin:0">当前域名 <span class="mono">${esc(r.domain || r.query)}</span>
            由 <b style="color:var(--ink)">${esc(who)}</b> 托管</div>
        </div>
        ${host ? '<span class="badge inf">已识别</span>' : '<span class="badge warn">未识别平台</span>'}
      </div>
  
      <div style="color:var(--text-2);font-size:12.5px;line-height:1.85">
        该域名由 <b>${esc(who)}</b> 提供托管，本站仅提供二级域名分发与 DNS 解析服务，
        不参与、亦不对该域名所承载的内容与服务承担任何责任。
      </div>
  
      ${cname ? `<div class="kv" style="margin-top:10px">
        <div class="k">CNAME 指向</div><div class="mono" style="font-size:11.5px">${esc(cname)}</div>
      </div>` : ''}
  
      <div class="alert danger" style="margin:12px 0 0">
        <b>滥用与违规举报通道</b><br>
        ${report.length ? report.join(' · ') : '如发现该域名存在钓鱼、恶意程序、垃圾邮件等滥用行为，请联系站点管理员。'}
      </div>
  
      <div class="row" style="margin-top:12px;gap:7px;flex-wrap:wrap">
        <a class="btn sm ok" href="/terms" target="_blank">服务条款 (TOS)</a>
        <a class="btn sm ghost" href="/report?domain=${encodeURIComponent(dname)}">举报滥用</a>
        ${ab.url ? `<a class="btn sm ghost" href="${esc(ab.url)}" target="_blank" rel="noopener">在线举报</a>` : ''}
      </div>
    </div>`;
  }
  
  function extBody(r, d, srcName) {
    const reg = r.registered;
    const badge = reg === null
      ? '<span class="badge warn">未知</span>'
      : reg
        ? '<span class="badge ok">已注册</span>'
        : '<span class="badge inf">未注册</span>';
  
    const statusHtml = (r.status && r.status.length)
      ? `<div class="k">域名状态</div><div class="mono" style="font-size:11.5px">${r.status.map((s) => esc(s)).join('<br>')}</div>`
      : '';
    const nsHtml = (r.nameservers && r.nameservers.length)
      ? `<div class="k">NS 服务器</div><div class="mono" style="font-size:11.5px">${r.nameservers.map((n) => esc(n)).join('<br>')}</div>`
      : '';
    const regHtml = r.registrar
      ? `<div class="k">注册商</div><div>${esc(r.registrar)}${r.registrarIanaId ? ` <span class="dim">(IANA ${esc(r.registrarIanaId)})</span>` : ''}</div>`
      : '';
    const mailHtml = (r.registrant && r.registrant.email)
      ? `<div class="k">注册人邮箱</div><div class="mono">${esc(r.registrant.email)}</div>`
      : '';
    const holderHtml = r.holder
      ? `<div class="k">持有人</div><div class="mono">${esc(r.holder)}</div>`
      : '';
    // 托管服务商（CNAME 探测）
    const hostHtml = r.hosting
      ? `<div class="k">托管服务商</div><div><span class="badge inf">${esc(r.hosting)}</span></div>`
      : '';
    const cnameHtml = r.cname
      ? `<div class="k">CNAME 指向</div><div class="mono" style="font-size:11.5px">${esc(r.cname)}</div>`
      : '';
  
    const rawHtml = r.rawWhois
      ? `<pre class="mono" style="margin:12px 0 0;padding:12px;background:var(--surface-2,rgba(127,127,127,.08));border-radius:8px;white-space:pre-wrap;word-break:break-all;font-size:11.5px;max-height:340px;overflow:auto">${esc(r.rawWhois)}</pre>`
      : '';
    return `
      <div class="row between" style="margin-bottom:12px">
        <span class="fqdn">${esc(d)}</span>
        <div><span class="badge inf">${esc(r.externalLabel || '（外部域名）')}</span> ${badge} <span class="badge inf">${esc(srcName)}</span></div>
      </div>
      ${rawHtml ? '<div class="hint" style="margin-top:8px">对方返回的是原始 WHOIS 文本（未做状态判定）：</div>' + rawHtml : ''}
      <div class="kv">
        <div class="k">查询名称</div><div class="mono">${esc(r.query || d)}</div>
        <div class="k">注册状态</div><div>${reg === null ? '未知' : reg ? '已注册' : '未注册（可能可注册）'}</div>
        ${regHtml}
        ${r.createdAt ? `<div class="k">注册时间</div><div>${esc(r.createdAt)}</div>` : ''}
        ${r.expiresAt ? `<div class="k">到期时间</div><div>${esc(r.expiresAt)}</div>` : ''}
        ${r.updatedAt ? `<div class="k">更新时间</div><div>${esc(r.updatedAt)}</div>` : ''}
        ${hostHtml}
        ${cnameHtml}
        ${statusHtml}
        ${nsHtml}
        ${mailHtml}
        ${holderHtml}
      </div>
      ${reg === false ? '<div class="alert ok" style="margin:14px 0 0">注册局没有该域名的记录，通常意味着尚未被注册。</div>' : ''}
      ${r.cached ? `<div class="hint" style="margin-top:8px">缓存结果（${fmtTime(r.cachedAt)}），6 小时内复用。</div>` : ''}
      ${r.privacy && reg ? '<div class="hint" style="margin-top:6px">注册人信息已被注册商/隐私服务隐藏（GDPR）。</div>' : ''}`;
  }
  
  function linkRow(r) {
    const links = r.externalLinks || [];
    if (!links.length) return '';
    return `
      <div class="row" style="margin-top:14px;gap:6px;flex-wrap:wrap">
        <span class="dim" style="font-size:12px">在其它站点查询：</span>
        ${links.map((l) => `<a class="btn sm ghost" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)}</a>`).join('')}
      </div>`;
  }
  
  let isLoggedIn = false;
  
  document.getElementById('btnQuery').onclick = doQuery;
  document.getElementById('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') doQuery(); });
  
  (async () => {
    try {
      const cfg = await api.get('/api/config');
      configureApplyPause({
        applyPaused: !!cfg.applyPaused,
        applyPausedMessage: cfg.applyPausedMessage,
        pausedRoots: cfg.pausedRoots,
      });
      rootDomain = cfg.rootDomain || '';
      /* 与首页 / 注册页同一份口径：暂停后缀不出现在可选列表，主推域名排第一 */
      const list = sortPreferred(Array.isArray(cfg.rootDomains) && cfg.rootDomains.length
        ? cfg.rootDomains : (rootDomain ? [rootDomain] : []));
      if (list.length) rootDomain = list[0];
      const sel = document.getElementById('whoisRootSel') as HTMLSelectElement | null;
      if (sel) {
        sel.innerHTML = list.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')
          || '<option value="">—</option>';
        const want = new URLSearchParams(location.search).get('root');
        const w = String(want || '').trim().toLowerCase();
        if (w && list.indexOf(w) >= 0) sel.value = w;
        else if (w && list.length) {
          // 带暂停后缀进 WHOIS：自动落到主推域名
          try {
            const u = new URL(location.href);
            u.searchParams.set('root', list[0]);
            history.replaceState({}, '', u.toString());
          } catch {}
        }
        sel.onchange = () => { if (document.getElementById('q').value.trim()) doQuery(); };
      }
      const suffix = document.getElementById('rootSuffix');
      if (suffix) suffix.textContent = '.' + rootDomain;
      const tip = document.getElementById('rootTip');
      if (tip) tip.textContent = list.length > 1
        ? `查询 ${list.join(' / ')} 下二级子域名的注册状态（可在下方切换根域名）`
        : `查询 ${rootDomain} 下二级子域名的注册状态`;
    } catch {}
    try { await api.get('/api/auth/me'); isLoggedIn = true; } catch { isLoggedIn = false; }
  
    // 支持 /whois.html?name=xxx 或 /whois.html/xxx 直接查询
    let pre = new URLSearchParams(location.search).get('name');
    if (!pre) {
      const seg = location.pathname.split('/').filter(Boolean);
      const last = seg[seg.length - 1] || '';
      // 排除页面自身路径（whois / whois.html），否则访问 /whois 会把 "whois" 当成查询目标
      if (last && !/^whois(\.html)?$/i.test(last)) pre = decodeURIComponent(last);
    }
    if (pre) { document.getElementById('q').value = pre; doQuery(); }
  
    // 当前处于 whois.<根域名> 时给出提示
    const hp = location.hostname.toLowerCase().split('.');
    if (hp.length >= 3 && hp[0] === 'whois') {
      document.getElementById('hostTip').innerHTML =
        `<span class="badge inf">whois 子域</span> <span style="margin-left:6px">直接访问 ${esc(location.hostname)} 即进入本页；${esc(location.hostname)}/<b>名称</b> 可直接查询。</span>`;
    }
  })();
  
  // 免登录页面：未登录也正常渲染（若这里要求登录，会与 whois 子域的自动跳转形成死循环）
  mountShell('whois', { optional: true }).then(async (u) => {
    applyBranding(await loadBranding());
    isLoggedIn = !!u;
    // 登录态变化后再刷一次结果，让「申请」按钮状态正确
    const pre = document.getElementById('q').value.trim();
    if (pre) doQuery();
  }).catch((e) => console.error("初始化失败", e));
  
}
