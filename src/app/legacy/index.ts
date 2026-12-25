/**
 * Login 页面控制器（由 index.html 内联脚本平移）
 * 外部符号由 runtime 提供；DOM 查询作用于当前挂载的页面。
 */
import { api, toast, loadBranding, applyBranding, authProbe, trapModal, onCleanup } from '../lib/runtime';

import type { LegacyCtx } from '../lib/types';

/** Z.102 · /login?next= 站内回跳（Noxc OAuth 授权中途登录用）。
    只认以单个 / 开头、不含反斜杠的相对路径，杜绝开放重定向。 */
function nextAfterLogin(): string {
  try {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?!\/)/.test(n) && !n.includes('\\') ? n : '/dashboard';
  } catch { return '/dashboard'; }
}

export async function mountLogin(_root: HTMLElement | null): Promise<void> {

  /* 已登录不再停在登录页：整页直达 /login 由 head 脚本抢先 replace，
     这里是 SPA 切页（不会重跑 head）的兜底，复用同一个探测 Promise。
     刻意不 await：接口慢也不拖慢登录表单的事件绑定。 */
  /* ★ URL 上带 oauth= 错误码时绝不跳走：旧版无条件 replace('/dashboard')
     会把第三方绑定失败的真实原因整条吞掉，用户只看到「回调 /dashboard」，
     重试多少次都一样（工单 #5）。留在本页由下方 toast 显示原因。 */
  const oauthErr = new URLSearchParams(location.search).get('oauth');
  authProbe().then((me) => {
    if (me && me.id && !oauthErr) location.replace(nextAfterLogin());
  }).catch(() => {});

  // 登录页顶栏不再放壁纸切换器（新版式留白优先）。
  // 兼容旧结构：若页面里仍有 #bgsw，保持为空即可，不再注入任何按钮。
  const bgsw = document.getElementById('bgsw');
  if (bgsw) bgsw.innerHTML = '';
  loadBranding().then((b) => {
    applyBranding(b);
    const navLogo = document.getElementById('navLogo') as HTMLImageElement | null;
    if (navLogo) navLogo.src = b.logoUrl;
  });
  
  const tabLogin = document.getElementById('tabLogin'), tabReg = document.getElementById('tabReg');
  const paneLogin = document.getElementById('paneLogin'), paneReg = document.getElementById('paneReg');
  const paneReset = document.getElementById('paneReset');
  /* 三个面板：login / reg / reset（忘记密码）。
     重置面板没有顶部 tab，显示时两个 tab 都取消高亮。 */
  const paneCode = document.getElementById('paneCode');
  function switchTo(which) {
    const login = which === 'login', reg = which === 'reg', reset = which === 'reset', code = which === 'code';
    tabLogin.classList.toggle('active', login);
    tabReg.classList.toggle('active', reg);
    paneLogin.classList.toggle('hidden', !login);
    paneReg.classList.toggle('hidden', !reg);
    if (paneReset) paneReset.classList.toggle('hidden', !reset);
    if (paneCode) paneCode.classList.toggle('hidden', !code);
  }
  tabLogin.onclick = () => switchTo('login');
  tabReg.onclick = () => switchTo('reg');
  /* Z.78 · 验证码登录面板切换 + 提交 */
  const toCode = document.getElementById('toCodeLogin');
  if (toCode) toCode.onclick = (e) => { e.preventDefault(); switchTo('code'); };
  const toPass = document.getElementById('toPassLogin');
  if (toPass) toPass.onclick = (e) => { e.preventDefault(); switchTo('login'); };
  const btnSendLogin = document.getElementById('btnSendLogin');
  if (btnSendLogin) btnSendLogin.onclick = () =>
    sendCode('login', 'cEmail', btnSendLogin as HTMLButtonElement, document.getElementById('cCodeHint'));
  const btnCodeLogin = document.getElementById('btnCodeLogin') as HTMLButtonElement | null;
  if (btnCodeLogin) btnCodeLogin.onclick = async () => {
    if (btnCodeLogin.disabled) return;
    const email = (document.getElementById('cEmail') as HTMLInputElement).value.trim();
    const code = (document.getElementById('cCode') as HTMLInputElement).value.trim();
    if (!email || !code) return toast('请填写邮箱和验证码', 'err');
    btnCodeLogin.disabled = true;            // 忙态防连点（Enter 连按也只发一次）
    try {
      const d = await api.post('/api/auth/login/code', { email, code, remember: true });
      toast('登录成功' + (d?.user?.role === 'admin' ? '，管理员（不限配额）' : ''));
      setTimeout(() => location.href = nextAfterLogin(), 400);
    } catch (e: any) { toast(e.message || '验证码登录失败', 'err'); btnCodeLogin.disabled = false; }
  };
  document.getElementById('navReg').onclick = (e) => { e.preventDefault(); switchTo('reg'); };
  
  const btnLoginEl = document.getElementById('btnLogin') as HTMLButtonElement | null;
  if (btnLoginEl) btnLoginEl.onclick = async () => {
    if (btnLoginEl.disabled) return;
    const email = document.getElementById('lEmail').value.trim();
    const password = document.getElementById('lPass').value;
    const remember = document.getElementById('lRemember').checked;
    if (!email || !password) return toast('请输入邮箱和密码', 'err');
    btnLoginEl.disabled = true;              // 忙态防连点
    try {
      const d = await api.post('/api/auth/login', { email, password, remember });
      toast('登录成功' + (d.user.role === 'admin' ? '，管理员（不限配额）' : ''));
      setTimeout(() => location.href = nextAfterLogin(), 400);
    } catch (e: any) { toast(e.message, 'err'); btnLoginEl.disabled = false; }
  };
  
  document.getElementById('btnReg').onclick = async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    if (btn.disabled) return;
    const email = document.getElementById('rEmail').value.trim();
    const password = document.getElementById('rPass').value;
    if (!email || !password) return toast('请输入邮箱和密码', 'err');
    if (password.length < 8) return toast('密码至少 8 位', 'err');
    if (!document.getElementById('rAgree').checked) return toast('请先勾选同意《服务条款与免责声明》', 'err');
    try {
      const body: Record<string, any> = { email, password, agreeTerms: true };
      const codeEl = document.getElementById('rCode');
      if (codeEl && codeEl.offsetParent !== null) {
        if (!codeEl.value.trim()) return toast('请填写邮箱验证码', 'err');
        body.code = codeEl.value.trim();
      }
      btn.disabled = true;
      const d = await api.post('/api/auth/register', body);
      toast(d.isFirstAdmin ? '注册成功，已设为管理员（不限配额）' : '注册成功');
      setTimeout(() => location.href = nextAfterLogin(), 400);
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; }
  };
  
  /* ---------- 忘记密码 ---------- */
  
  document.getElementById('forgotLink').onclick = (e) => { e.preventDefault(); switchTo('reset'); };
  document.getElementById('backLogin').onclick = (e) => { e.preventDefault(); switchTo('login'); };
  
  /* 发送验证码（register / reset） */
  async function sendCode(scene, emailInput, btn, hint) {
    const email = document.getElementById(emailInput).value.trim();
    if (!email) return toast('请先填写邮箱', 'err');
    const old = btn.textContent;
    btn.disabled = true;
    let left = 60;
    btn.textContent = left + 's';
    const t = setInterval(() => {
      left--;
      if (left <= 0) { clearInterval(t); btn.disabled = false; btn.textContent = old; }
      else btn.textContent = left + 's';
    }, 1000);
    try {
      await api.post('/api/auth/verify/send', { email, scene });
      toast('验证码已发送，请查收邮件');
      if (hint) hint.textContent = '验证码已发送，10 分钟内有效';
    } catch (e) {
      clearInterval(t);
      btn.disabled = false;
      btn.textContent = old;
      toast(e.message, 'err');
      if (hint) hint.textContent = e.message;
    }
  }
  document.getElementById('btnSendReset').onclick = () =>
    sendCode('reset', 'fEmail', document.getElementById('btnSendReset'), document.getElementById('fCodeHint'));
  document.getElementById('btnSendReg').onclick = () =>
    sendCode('register', 'rEmail', document.getElementById('btnSendReg'), document.getElementById('rCodeHint'));
  
  document.getElementById('btnReset').onclick = async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    if (btn.disabled) return;
    const email = document.getElementById('fEmail').value.trim();
    const code = document.getElementById('fCode').value.trim();
    const password = document.getElementById('fPass').value;
    if (!email || !code) return toast('请填写邮箱与验证码', 'err');
    if (!password || password.length < 8) return toast('新密码至少 8 位', 'err');
    btn.disabled = true;
    try {
      await api.post('/api/auth/reset', { email, code, password });
      toast('密码已重置，请使用新密码登录');
      document.getElementById('lEmail').value = email;
      switchTo('login');
    } catch (e) { toast(e.message, 'err'); }
    finally { btn.disabled = false; }
  };
  
  /* Z.80 · 回车键提交（站长：「有些键的逻辑有问题 例如登录」）。
     旧版登录 / 验证码登录 / 注册 / 重置密码 的输入框按 Enter 毫无反应：
     这些控件不在 <form> 里，按钮又是普通 button，浏览器不会自动提交。
     现在每个面板的输入框按 Enter = 点它自己的主按钮（IME 组字中不触发）。 */
  function bindEnter(ids: string[], btnId: string): void {
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (!el || (el as HTMLElement).dataset.enterBound) return;
      (el as HTMLElement).dataset.enterBound = '1';
      el.addEventListener('keydown', (e: any) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        const btn = document.getElementById(btnId) as HTMLButtonElement | null;
        if (!btn || btn.disabled) return;
        e.preventDefault();
        btn.click();
      });
    });
  }
  bindEnter(['lEmail', 'lPass'], 'btnLogin');
  bindEnter(['cEmail', 'cCode'], 'btnCodeLogin');
  bindEnter(['rEmail', 'rPass', 'rCode'], 'btnReg');
  bindEnter(['fEmail', 'fCode', 'fPass'], 'btnReset');

  api.get('/api/rules').then((r) => {
    // 文案由后端按当前规则下发（默认：白名单 ∪ 任意含 "edu" 的邮箱），
    // 不在前端拼域名列表，避免英文模式下出现动态中文或中英夹生。
    document.getElementById('mailHint').textContent =
      r.emailRuleHint || '支持白名单邮箱，以及任何包含 "edu" 的邮箱注册';
    document.getElementById('ipRule').textContent =
      `同一网络最多注册 ${r.maxAccountsPerIp} 个账号，超限账号一经发现将被全部封禁。`;
    document.getElementById('agreeLabel').innerHTML =
      `我已阅读并同意<a href="/terms" target="_blank">《服务条款与免责声明》</a>，了解并接受禁止滥用与免责条款`;
  }).catch((e) => console.error("初始化失败", e));
  
  // 后台开启「注册需要验证码」时才显示验证码输入框；
  // NodeLoc 第三方登录同样只在开关 + 凭据齐备时显示，避免点了 404。
  api.get('/api/config').then((cfg) => {
    if (cfg && (cfg.mailVerifyRequired || cfg.verifyRequired)) {
      const f = document.getElementById('rCodeField');
      if (f) f.style.display = '';
    }
    if (cfg && cfg.nodelocEnabled) {
      const w = document.getElementById('nodelocWrap');
      if (w) w.hidden = false;
    }
    if (cfg && cfg.githubEnabled) {
      const w = document.getElementById('githubWrap');
      if (w) w.hidden = false;
    }
  }).catch((e) => console.error("初始化失败", e));

  /* NodeLoc 授权回跳的错误码：只带状态、不带任何用户资料或令牌。
     文案走前端词典，英文模式不会中英夹生。 */
  const OAUTH_MSG: Record<string, string> = {
    disabled: '站点尚未启用 NodeLoc 登录',
    denied: '你已取消 NodeLoc 授权',
    provider_error: 'NodeLoc 返回了错误，请稍后重试',
    bad_request: '授权参数不完整，请重新发起',
    state_failed: '无法发起授权，请稍后重试',
    state_mismatch: '授权校验失败，请重新发起',
    host_mismatch: '当前备用网址尚未配置对应的 OAuth 应用，请联系站长在后台「站点设置 → 备用网址 · 多套应用」添加该域名的一组凭据与回调地址',
    state_expired: '授权已过期，请重新发起',
    token_failed: 'NodeLoc 令牌换取失败，请稍后重试',
    userinfo_failed: '无法读取 NodeLoc 用户资料',
    email_required: '未能读取 NodeLoc 邮箱，请联系管理员在 NodeLoc 应用管理页为应用勾选 email 权限',
    email_taken: '该邮箱已在本站注册，请先登录后到「个人资料 → 第三方账号」绑定 NodeLoc',
    email_blocked: 'NodeLoc 返回的邮箱域名不可用于本站账号',
    signin_failed: '登录失败，请稍后重试',
    register_failed: '创建账号失败，请稍后重试',
    already_bound: '该 NodeLoc 账号已绑定其它账号',
    bind_login: '请先登录，再到个人资料绑定 NodeLoc',
    bind_required: '请先用邮箱注册并登录，再到个人资料绑定 NodeLoc',
    banned: '该账号已被封禁',
    ip_banned: '该网络环境已被封禁',
    ip_limit: '同一网络注册账号数已达上限',
    gh_disabled: '站点尚未启用 GitHub 登录',
    gh_denied: '你已取消 GitHub 授权',
    gh_provider_error: 'GitHub 返回了错误，请稍后重试',
    gh_bad_request: '授权参数不完整，请重新发起',
    gh_state_failed: '无法发起授权，请稍后重试',
    gh_state_mismatch: '授权校验失败，请重新发起',
    gh_host_mismatch: '当前备用网址尚未配置对应的 GitHub OAuth App，请联系站长在后台「站点设置 → 备用网址 · 多套 GitHub OAuth App」添加该域名的一组凭据与回调 URL',
    gh_state_expired: '授权已过期，请重新发起',
    gh_token_failed: 'GitHub 令牌换取失败，请稍后重试',
    gh_userinfo_failed: '无法读取 GitHub 用户资料',
    gh_email_required: '未能读取 GitHub 已验证邮箱，请在 GitHub 账号里确认邮箱已验证',
    gh_email_taken: '该邮箱已在本站注册，请先登录后到「个人资料 → GitHub 账号」绑定',
    gh_email_blocked: 'GitHub 返回的邮箱域名不可用于本站账号',
    gh_signin_failed: '登录失败，请稍后重试',
    gh_register_failed: '创建账号失败，请稍后重试',
    gh_already_bound: '该 GitHub 账号已绑定其它账号',
    gh_bind_login: '请先登录，再到个人资料绑定 GitHub',
    gh_bind_failed: 'GitHub 绑定信息写入失败，请稍后重试；若一直失败请联系站长检查数据库',
    gh_bind_required: '请先用邮箱注册并登录，再到个人资料绑定 GitHub',
    gh_banned: '该账号已被封禁',
    gh_ip_banned: '该网络环境已被封禁',
    gh_ip_limit: '同一网络注册账号数已达上限',
  };
  const oauthCode = new URLSearchParams(location.search).get('oauth');
  if (oauthCode) {
    const msg = OAUTH_MSG[oauthCode] || '第三方登录未完成，请重试';
    toast(msg, 'err');
    // 清掉地址栏里的错误码，刷新页面不会反复弹同一条
    try {
      const u = new URL(location.href);
      u.searchParams.delete('oauth');
      history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    } catch { /* 忽略 */ }
  }
  
  // 登录态探测已由 head 脚本完成（命中则直接跳控制台），这里不再重复请求
  
  // 从 WHOIS 页带名称过来：/?q=xxx
  const preQ = new URLSearchParams(location.search).get('q');
  if (preQ) { switchTo('reg'); document.getElementById('rEmail').focus(); }

  /* ---------- 第三方邮箱注册申请 ----------
     邮箱不符合当前规则时，访客可提交申请；管理员在后台通过后写入
     email_allowlist，该地址即在任何规则模式下都能注册。 */
  const REQ_STATUS_TEXT: Record<string, string> = {
    none: '',
    pending: '申请已提交，请等待管理员审核',
    approved: '申请已通过，请直接用该邮箱注册',
    rejected: '申请被驳回，24 小时后可重新提交',
    unnecessary: '该邮箱已符合注册规则，直接注册即可',
    registered: '该邮箱已注册，请直接登录',
    cooldown: '24 小时内已提交过，请稍后再试',
    expired: '可以重新提交申请',
    unknown: '申请服务暂不可用，请稍后再试',
  };

  let erRelease: ((opts?: { restoreFocus?: boolean }) => void) | null = null;
  function openEmailRequest() {
    const old = document.getElementById('erMask');
    if (old) { if (erRelease) erRelease({ restoreFocus: false }); erRelease = null; old.remove(); }
    const mask = document.createElement('div');
    mask.id = 'erMask';
    mask.style.cssText = 'position:fixed;inset:0;z-index:200;background:rgba(17,19,24,.42);backdrop-filter:blur(6px);display:grid;place-items:center;padding:16px';
    mask.innerHTML = `
      <div class="card" role="dialog" aria-modal="true" aria-label="申请使用第三方邮箱注册"
           style="width:min(460px,94vw);max-height:88vh;overflow:auto;padding:20px">
        <h2 class="auth-title" style="font-size:19px;margin:0 0 6px">申请使用第三方邮箱注册</h2>
        <p class="auth-sub" style="margin:0 0 6px">当前规则放行的邮箱可直接注册。</p>
        <p class="auth-sub" style="margin:0 0 16px">其它邮箱请提交申请，管理员通过后即可使用，不会向你发送邮件。</p>
        <div class="field"><label>邮箱</label><input id="erEmail" type="email" placeholder="name@example.com" autocomplete="username"></div>
        <div class="field"><label>申请理由（选填）</label><textarea id="erReason" rows="3" maxlength="300" style="width:100%;resize:vertical" placeholder="简单说明用途，方便管理员审核"></textarea></div>
        <div class="field"><label>联系方式（选填）</label><input id="erContact" type="text" maxlength="120" placeholder="Telegram / 其它联系方式"></div>
        <input id="erWebsite" type="text" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
        <div class="hint" id="erStatus" style="min-height:18px;margin:2px 0 12px"></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
          <button class="btn sm" id="erCheck" type="button">查询状态</button>
          <button class="btn" id="erCancel" type="button">取消</button>
          <button class="btn primary" id="erSubmit" type="button">提交申请</button>
        </div>
      </div>`;
    document.body.appendChild(mask);

    const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
    const statusEl = document.getElementById('erStatus');
    /* 统一关闭：任何路径（取消 / 遮罩 / Esc / 切页）都 release 陷阱并移除监听，
       不再只在 Esc 分支摘监听、其它路径泄漏。 */
    const close = () => {
      if (erRelease) erRelease();
      erRelease = null;
      mask.remove();
    };
    const showStatus = (s: string) => { if (statusEl) statusEl.textContent = REQ_STATUS_TEXT[s] || s; };
    const mailValue = () => (el('erEmail')?.value || '').trim().toLowerCase();

    (el('erEmail') as HTMLInputElement).value = (document.getElementById('rEmail') as HTMLInputElement)?.value || '';
    mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
    document.getElementById('erCancel')!.onclick = close;
    erRelease = trapModal(mask.querySelector('.card') as HTMLElement, {
      onEscape: close,
      initialFocus: '#erEmail',
    });
    onCleanup(() => { if (document.getElementById('erMask') === mask) close(); });

    document.getElementById('erCheck')!.onclick = async () => {
      const mail = mailValue();
      if (!mail) return toast('请先填写邮箱', 'err');
      try {
        const r = await api.get('/api/email-request/status?email=' + encodeURIComponent(mail));
        const s = String(r.status || 'none');
        showStatus(s === 'none' ? '暂无申请记录，可以提交申请' : s);
      } catch (e) { toast(e.message, 'err'); }
    };

    document.getElementById('erSubmit')!.onclick = async () => {
      const mail = mailValue();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) return toast('请填写有效的邮箱地址', 'err');
      const btn = document.getElementById('erSubmit') as HTMLButtonElement;
      btn.disabled = true;
      const original = btn.textContent;
      btn.textContent = '提交中…';
      try {
        const r = await api.post('/api/email-request', {
          email: mail,
          reason: el('erReason')?.value || '',
          contact: el('erContact')?.value || '',
          website: el('erWebsite')?.value || '',
        });
        showStatus(String(r.status || 'pending'));
        if (r.status === 'pending') toast('申请已提交，请等待管理员审核');
      } catch (e) {
        showStatus('提交失败，请稍后再试');
        toast(e.message, 'err');
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    };
  }

  const reqLink = document.getElementById('emailReqLink');
  if (reqLink) reqLink.onclick = (e) => { e.preventDefault(); openEmailRequest(); };
}
