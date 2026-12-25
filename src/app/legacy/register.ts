/**
 * Register 页面控制器（由 register.html 内联脚本平移）
 * 外部符号由 runtime 提供；DOM 查询作用于当前挂载的页面。
 */
import { api, toast, mountShell, onDoc } from '../lib/runtime';
import { expiryTipText } from '../../lib/expiry';

import type { LegacyCtx } from '../lib/types';
import { currentLang, startI18n } from '../lib/i18n';
import {
  configureApplyPause, applyPauseLock, isApplyPausedFor,
  lockApplyButton, unlockApplyButton, preferredRoot, rootsForPicker,
} from '../lib/applyPause';

export async function mountRegister(_root: HTMLElement | null): Promise<void> {
  
  var ROOTS = [];
  var PARTNER_ROOTS = [];
  var PARTNER_FREE_ROOTS = [];
  var PARTNER_ROOT_KINDS: any = {};
  var PARTNER_NL_PRICES: any = {};
  var PARTNER_NL_DEFAULT_PRICE_FALLBACK = 50;
  /* 服务端算好的限时统一价元信息：用于「限时」提示，前端不自己判日期 */
  var PARTNER_NL_PHASE = '';
  var PARTNER_NL_NEXT_PRICE = 0;
  var PARTNER_NL_PROMO_END_AT = 0;
  var AI_ROOTS = [];
  var DNS_UNLIMITED = [];
  /* 每个根域名的 NL 价格：自有后缀 = 全站统一价，合作后缀 = 合作方限时价 */
  var ROOT_NL_PRICES = {};
  var checkTimer = 0;
  /* D1 读取节流：注册页每敲一个字都会查一次可用性，旧版 350ms debounce
     仍会在连续输入时打出十几个 /api/subdomains/check（每次内部多点查库）。
     现在：600ms 防抖 + 同值 15 秒结果缓存 + 过期响应序号丢弃。 */
  var checkSeq = 0;
  var checkCache = Object.create(null);
  /* Z.76 · 余额（nl_wallet）缓存：够付时在 NL 卡片里多给一颗「用余额支付」 */
  var WALLET_BALANCE = -1;
  /* Z.106：本站自有后缀免费 + 自动审核，后缀提示据此切换 */
  var FREE_REGISTER = false;

  /* 当前后缀的规则提示：AI 自动审核 / DNS 记录不限 */
  function updateRootTip(d){
    var el = document.getElementById('aiRootTip');
    if (!el) return;
    var bits = [];
    var inAi = AI_ROOTS.indexOf('*') >= 0 || AI_ROOTS.indexOf(d) >= 0;
    var isPartner = PARTNER_ROOTS.indexOf(d) >= 0;
    if (FREE_REGISTER && !isPartner) bits.push('本站域名免费注册 · AI 自动审核通过后立即开通');
    else if (inAi) bits.push('该后缀由 AI 自动审核，通过后立即开通（无需人工同意）');
    else if (d && !isPartner) bits.push('该后缀不在 AI 自动审核名单内，申请会进入人工审核');
    if (DNS_UNLIMITED.indexOf(d) >= 0) bits.push('DNS 记录数不限');
    el.textContent = bits.length ? (inAi ? '' : '') + bits.join(' · ') : '';
    el.style.display = bits.length ? '' : 'none';
  }
  var APPLY_PAUSED = false;       // 缓存给旧逻辑读，真正判定一律走 applyLockNow()
  var GLOBAL_PAUSED = false;
  var PAUSED_ROOTS = [];
  var APPLY_MSG = '';
  var IS_ADMIN = false;
  /* 当前查询到的名称是「NL 专售」：普通提交按钮必须锁住，
     否则用户能用积分/免费渠道绕过站长定的 NL 价格（后端也会拦，
     这里只是不让按钮可点）。loadPending / clearApplyPaused 解锁前都问它。 */
  var nlOnlyNow = false;

  function nlCardHtml(r: any, compact: boolean): string {
    var o = r.nlReserve || {};
    var p = Number(o.price || 0);
    var eq = Number(o.pointsEquivalent || 0);
    var ratio = Number(o.pointsPerEnergy || 3);
    /* ★ 取消积分制度（2026-12-13）：全站统一价模式下不再显示「≈ 多少积分」
       这类等值换算，也不再提「不扣本站积分」—— 积分根本不是支付手段了。 */
    var isFlat = o.source === 'flat' || o.flatMode;
    var kind = isFlat ? '全站统一价 · NL 支付' : o.rootMode ? '指定后缀 · NL 注册'
      : (o.isReserved ? '系统保留域名' : '指定域名');
    var eqText = (!isFlat && eq > 0)
      ? ' <span class="dim">≈ ' + eq + ' 积分（1 NL = ' + ratio + ' 积分）</span>' : '';
    var head = compact
      ? '<div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)"><b>' + kind + '</b> · 也可用 <b>' + p + ' NL</b> 兑换' + eqText + '</div>'
      : '<b>' + kind + '</b> · 可用 <b>' + p + ' NL</b>（NodeLoc 能量）兑换 <span class="mono">' + esc(r.fqdn) + '</span>' + eqText
        + '<span class="dim"> · ' + (isFlat ? '全部非合作方域名统一价' : (o.source === 'custom' ? '单独定价' : (o.source === 'root' ? '按后缀统一价' : '默认价'))) + '</span>'
        + '<br><span class="hint">' + (isFlat
          ? '本站已取消积分支付：所有域名统一用 NL 付款，走 NodeLoc 官方收银台，服务端确认到账后自动开通，不需人工审核。'
          : '付款走 NodeLoc 官方收银台，服务端确认到账后自动开通，不扣本站积分、不需人工审核。') + '</span>';
    return (compact ? '' : '<div class="alert a-info" style="margin-top:14px">')
      + head
      + '<div style="margin-top:10px"><button type="button" class="btn primary" id="btnNlReserveRedeem">'
      + '用 ' + p + ' NL 兑换 →</button>'
      + (WALLET_BALANCE >= p
        ? ' <button type="button" class="btn" id="btnNlBalancePay" style="margin-left:8px">'
          + '用余额 ' + p + ' NL 立即开通（余额 ' + WALLET_BALANCE + ' NL）</button>'
        : '')
      + '</div>'
      + (compact ? '' : '</div>');
  }

  function bindNlRedeem(v: string, btnId: string = 'btnNlReserveRedeem'): void {
    var nlBtn = document.getElementById(btnId);
    if (!nlBtn) return;
    nlBtn.onclick = function(){
      /* Z.100 · 付款界面改成 feok.uk「完成注册」结算页：先核对域名 / 期限 /
         优惠码 / 订单摘要，再由结算页调同一个 /api/energy/reserved/redeem。 */
      location.href = '/checkout?label=' + encodeURIComponent(v)
        + '&root=' + encodeURIComponent(currentRoot() || '');
    };
    /* Z.76 · 用余额直接付：后端扣余额后立刻开通；开通失败则我的域名里出现「开通中」 */
    var balBtn = document.getElementById('btnNlBalancePay');
    if (balBtn) {
      balBtn.onclick = async function(){
        balBtn.setAttribute('disabled', '');
        try {
          var d2: any = await api.post('/api/energy/reserved/redeem', {
            label: v, root: currentRoot() || '', useBalance: true,
          });
          if (d2 && d2.provisioned) {
            toast((d2.message || '已用余额支付，域名已开通') + ' · 正在前往「我的域名」');
            location.href = '/dashboard';
            return;
          }
          /* 已扣余额但没开通：订单进「开通中」，可在我的域名里自助补发/自动退款 */
          toast(d2 && d2.message ? String(d2.message) : '已扣余额，但域名未开通，正在前往「我的域名」处理');
          location.href = '/dashboard';
        } catch (e: any) {
          toast(e?.message || '余额支付失败', 'err');
        } finally { balBtn.removeAttribute('disabled'); }
      };
    }
  }

  /* 「提交注册」硬锁的唯一判定：全局暂停 ∪ 当前后缀单独暂停。
     React 的滑块验证回调、loadPending、切后缀、onclick、doSubmit 全部问它，
     不再依赖某个会被异步回调冲掉的缓存变量。 */
  function applyLockNow(){
    var lk = applyPauseLock(currentRoot(), currentLang() === 'en' ? 'en' : 'zh');
    APPLY_PAUSED = lk.paused;
    APPLY_MSG = lk.message || APPLY_MSG;
    return lk;
  }
  // 供 React 注册页（滑块弹窗回调）复用同一份判定
  (window as any).__TD_APPLY_LOCKED__ = function(){ return applyLockNow(); };

  /* 主推域名 = 第一个「未暂停」后缀（noxc.uk 优先）。
     暂停项仍会灰显在选择器里，但绝不能被当成默认值或自动切换的目标。 */
  function primaryRoot(){ return preferredRoot(ROOTS); }
  function syncUrlRoot(d){
    try {
      var u = new URL(location.href);
      u.searchParams.set('root', d);
      history.replaceState({}, '', u.toString());
    } catch {}
  }
  /* 当前选中后缀被暂停（URL 带进来 / 后台中途改设置）→ 自动切到主推域名，
     而不是把后缀选择器也锁死。全部后缀都暂停时没有可切目标，返回 false 保持硬锁。 */
  function autoSwitchToPrimary(){
    var p = primaryRoot();
    if (!p) return false;
    syncUrlRoot(p);
    selectRoot(p);
    return true;
  }
  // 与 /api/config、后端注册接口同一份判定；config 未回来前按「需要验证」处理
  var CAPTCHA_ENABLED = true;
  
  function esc(s){ return String(s ?? '').replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
  function currentRoot(){
    var btn = document.getElementById('rootPickerBtn');
    if (btn && btn.getAttribute('data-root')) return btn.getAttribute('data-root');
    return primaryRoot();
  }
  function rootQuery(){ var r = currentRoot(); return r ? '&root=' + encodeURIComponent(r) : ''; }
  /* 最近一次查价对应的积分池：提交时据此决定是否带 DC 码 */
  var lastPool = '';
  function dcValue(){ return ((document.getElementById('discountCode') as HTMLInputElement)?.value || '').trim(); }
  function dcQuery(){ var d = dcValue(); return d ? '&discountCode=' + encodeURIComponent(d) : ''; }
  
  /* 后台暂停新申请：普通用户锁定整个表单，管理员仍可自建 */
  function setApplyPaused(msg){
    APPLY_MSG = msg || '站点已暂停新域名申请，请稍后再试。';
    var tip = document.getElementById('applyTip');
    if (tip) {
      tip.className = 'alert a-warn';
      tip.style.display = '';
      tip.innerHTML = '<b>新域名申请已暂停</b><br>' + esc(APPLY_MSG)
        + '<br><span style="opacity:.8;font-size:12px">已注册的域名、DNS 记录与续期不受影响。</span>';
    }
    /* 按用户要求：暂停后「一定无法点击提交注册」，前端不区分管理员。
       管理员自建仍由后端豁免，只是这里不给任何人留可点的提交入口。 */
    APPLY_PAUSED = true;
    /* 后缀选择器永远可点：以前连它一起 disabled，用户切到暂停后缀后就再切不回来。
       暂停项照常渲染，只是灰显 + disabled + pointer-events:none。 */
    ['label','note','agreeUse'].forEach(function(id){
      var el = document.getElementById(id);
      if (el) (el as HTMLButtonElement).disabled = true;
    });
    var btn = document.getElementById('btnApply');
    lockApplyButton(btn);
    if (btn) btn.textContent = '申请已暂停';
    closeRootMenu();
    // 弹窗已经打开时（例如管理员在验证过程中暂停），立刻关掉，别让回调提交
    try { (window as any).__TD_CAPTCHA_CLOSE__?.(); } catch {}
  }

  /* 切到未暂停的后缀（或后台恢复开放）时解除锁定。
     站点级 GLOBAL_PAUSED 优先，绝不因为换后缀被解锁；管理员始终不锁。
     解除后重新同步「待审核」状态，避免把 pending 锁误清掉。 */
  function clearApplyPaused(){
    var lk = applyLockNow();
    if (lk.paused) { setApplyPaused(lk.message); return; }   // 兜底：绝不在暂停态解锁
    var tip = document.getElementById('applyTip');
    if (tip) { tip.style.display = 'none'; tip.innerHTML = ''; }
    ['label','note','agreeUse'].forEach(function(id){
      var el = document.getElementById(id);
      if (el) (el as HTMLButtonElement).disabled = false;
    });
    unlockApplyButton(document.getElementById('btnApply'), !nlOnlyNow);
    var ab = document.getElementById('btnApply');
    if (ab && (ab.textContent === '申请已暂停' || ab.textContent === '待审核中')) ab.textContent = '提交注册';
    try { loadPending(); } catch (e) {}
  }

  /* 全局暂停 ∪ 当前后缀暂停。切换后缀、配置回来、检查接口回来都走这里。 */
  function syncApplyPause(){
    var lk = applyLockNow();
    if (lk.paused && !GLOBAL_PAUSED) {
      var cur = String(currentRoot() || '').toLowerCase().replace(/\.+$/, '');
      // 当前选中后缀被单独暂停 → 自动切到主推域名，绝不留一个锁死的选择器
      if (cur && isApplyPausedFor(cur) && autoSwitchToPrimary()) return;
    }
    if (lk.paused) { setApplyPaused(lk.message); return; }
    clearApplyPaused();
  }

  /* ───── 根域名选择器（参考 DnsNeko） ─────
     原来是塞在窄胶囊里的原生 <select>：弹层由浏览器绘制、样式不可控、
     小屏还会被裁。改为自定义按钮 + 浮层列表，每项右侧标 Free。 */
  function closeRootMenu(){
    var menu = document.getElementById('rootPickerMenu');
    var btn = document.getElementById('rootPickerBtn');
    if (menu) { menu.classList.remove('show'); menu.setAttribute('aria-hidden', 'true'); }
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function toggleRootMenu(){
    var menu = document.getElementById('rootPickerMenu');
    var btn = document.getElementById('rootPickerBtn') as HTMLButtonElement;
    if (!menu || !btn || btn.disabled) return;
    var on = !menu.classList.contains('show');
    menu.classList.toggle('show', on);
    menu.setAttribute('aria-hidden', on ? 'false' : 'true');
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function selectRoot(d){
    if (!d) return;
    d = String(d).toLowerCase().replace(/\.+$/, '');
    /* 被暂停的根域名不能被点击：即使旧缓存的菜单还残留这一项，
       点它也只会跳到主推域名，不会把页面锁死。 */
    if (isApplyPausedFor(d)) {
      var p = primaryRoot();
      if (!p || p === d) return;
      d = p;
      syncUrlRoot(d);
    }
    var btn = document.getElementById('rootPickerBtn');
    var span = document.getElementById('rootDomain');
    if (span) span.textContent = d;
    if (btn) btn.setAttribute('data-root', d);
    document.querySelectorAll('#rootPickerMenu .root-opt').forEach(function(el){
      var on = el.getAttribute('data-root') === d;
      el.classList.toggle('on', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    closeRootMenu();
    updateRootTip(d);
    syncUrlRoot(d);
    syncApplyPause();
    try { window.dispatchEvent(new CustomEvent('terradata:root', { detail: d })); } catch {}
    var v = (document.getElementById('label') as HTMLInputElement)?.value.trim();
    if (v) runCheck(v);   // 换后缀立即重新查可用性
  }

  async function setupRoots(){
    try {
      var cfg = await api.get('/api/config');
      api.get('/api/energy/wallet').then(function(w: any){
        WALLET_BALANCE = Number(w && w.balance || 0);
      }).catch(function(){ WALLET_BALANCE = 0; });
      if (typeof cfg.captchaEnabled === 'boolean') CAPTCHA_ENABLED = cfg.captchaEnabled;
      FREE_REGISTER = !!cfg.freeRegister;
      /* 全站 NL 统一价：把「10 NL/个」直接摆在注册页顶部，
         并说明 zerexa 合作域名按合作方价另计，避免用户以为没生效。 */
      var banner = document.getElementById('flatPriceBanner');
      if (banner) {
        if (cfg.freeRegister) {
          banner.style.display = '';
          banner.innerHTML = '<b>!</b> 本站域名<b>免费注册 · AI 自动审核</b>：输入前缀后点「提交注册」，通过后立即开通，'
            + '不需要 10 NL、不扣积分；合作方域名（fj.kg / awa.bz / 3fmc …）按合作方限时价另计。';
          banner.setAttribute('data-en', 'Local domains are free with AI auto-review on submit: no NL payment, no points. Partner domains use the partner price instead.');
        } else if (cfg.nlFlatEnabled && Number(cfg.nlFlatPrice) > 0) {
          banner.style.display = '';
          banner.innerHTML = '<b>!</b> 本站域名统一 <b>' + Number(cfg.nlFlatPrice)
            + ' NL / 个</b>（NodeLoc 能量支付，积分制度已取消）：输入前缀后点「用 '
            + Number(cfg.nlFlatPrice) + ' NL 兑换 →」即可；zerexa 合作域名（fj.kg / awa.bz / 3fmc …）按合作方限时价另计。';
          banner.setAttribute('data-en', 'All local domains are a flat '
            + Number(cfg.nlFlatPrice) + ' NL each (NodeLoc energy payment; points are retired). Zerexa partner domains (fj.kg / awa.bz / 3fmc …) use the partner price instead.');
        } else {
          banner.style.display = 'none';
        }
      }
      GLOBAL_PAUSED = !!cfg.applyPaused;
      APPLY_MSG = String(cfg.applyPausedMessage || '').trim() || APPLY_MSG;
      PAUSED_ROOTS = Array.isArray(cfg.pausedRoots)
        ? cfg.pausedRoots.map(function(d){ return String(d).trim().toLowerCase(); }) : [];
      configureApplyPause({
        applyPaused: !!cfg.applyPaused,
        applyPausedMessage: cfg.applyPausedMessage,
        pausedRoots: cfg.pausedRoots,
      });
      if (cfg.applyPaused) setApplyPaused(cfg.applyPausedMessage);
      var list = Array.isArray(cfg.rootDomains) && cfg.rootDomains.length
        ? cfg.rootDomains
        : (cfg.rootDomain ? [cfg.rootDomain] : []);
      /* 选择器里保留全部生效后缀（含暂停项，灰显不可点），只做归一化/去重/
         主推排序。默认选中与自动切换都取 primaryRoot() = 开放后缀。 */
      list = rootsForPicker(list);
      ROOTS = list;
      AI_ROOTS = Array.isArray(cfg.aiReviewRoots) ? cfg.aiReviewRoots : [];
      PARTNER_ROOTS = Array.isArray(cfg.partnerRoots) ? cfg.partnerRoots : [];
      /* Z.111：服务端按 UTC 当前时刻下发的单独限时免费后缀，前端不自己判时 */
      PARTNER_FREE_ROOTS = Array.isArray(cfg.partnerFreeRoots) ? cfg.partnerFreeRoots : [];
      PARTNER_ROOT_KINDS = (cfg.partnerRootKinds && typeof cfg.partnerRootKinds === 'object') ? cfg.partnerRootKinds : {};
      PARTNER_NL_PRICES = (cfg.partnerNlPrices && typeof cfg.partnerNlPrices === 'object') ? cfg.partnerNlPrices : {};
      /* 服务端已按当前时刻算好统一价，前端直接显示，不自己判 12/31 */
      PARTNER_NL_DEFAULT_PRICE_FALLBACK = Number(cfg.partnerNlPrice) > 0
        ? Number(cfg.partnerNlPrice)
        : (Number(cfg.partnerNlDefaultPrice) > 0 ? Number(cfg.partnerNlDefaultPrice) : 50);
      PARTNER_NL_PHASE = String(cfg.partnerNlPhase || '');
      PARTNER_NL_NEXT_PRICE = Number(cfg.partnerNlNextPrice) || 0;
      PARTNER_NL_PROMO_END_AT = Number(cfg.partnerNlPromoEndAt) || 0;
      DNS_UNLIMITED = Array.isArray(cfg.dnsUnlimitedRoots) ? cfg.dnsUnlimitedRoots : [];
      ROOT_NL_PRICES = (cfg.rootNlPrices && typeof cfg.rootNlPrices === 'object') ? cfg.rootNlPrices : {};
      /* 注册须知的价格行随后台改价实时更新，杜绝「页面写 10 NL、下单收别的价」 */
      var faq = document.getElementById('faqPointRules');
      if (faq) {
        var flatP = Number(cfg.nlFlatPrice) || 0;
        faq.textContent = cfg.freeRegister
          ? '当前价格：本站域名免费注册，提交后由 AI 自动审核、通过即开通'
            + (PARTNER_FREE_ROOTS.length ? ' · ' + PARTNER_FREE_ROOTS.join(' / ') + ' 限时免费至 12/25 23:59 UTC'
              : ' · 合作域名按合作方限时价另计')
          : (flatP > 0
            ? '当前价格：本站域名统一 ' + flatP + ' NL / 个（NodeLoc 能量支付）'
              + ' · zerexa 合作域名按合作方限时价另计'
            : '当前价格：请见注册页后缀菜单');
      }
      /* 有效期与续期窗口同样随站点设置变，不再写死 365 / 180 */
      var expiryFaq = document.getElementById('faqExpiry');
      if (expiryFaq && cfg.expiry) expiryFaq.textContent = expiryTipText(cfg.expiry);
      var first = primaryRoot() || list[0] || '';
      updateRootTip(first);

      /* ★ 积分制度已取消：每个后缀在菜单里直接标 NL 价格（本站 10 NL/个，
         合作后缀按合作方限时价）。价格由 /api/config 的 rootNlPrices 下发，
         与 /check、下单、查单共用同一份判定，后台改价即时生效。 */
      function costLabel(d){
        var isPartner = PARTNER_ROOTS.indexOf(d) >= 0;
        var has = Object.prototype.hasOwnProperty.call(ROOT_NL_PRICES, d);
        var n = has ? Number(ROOT_NL_PRICES[d]) : (Number(cfg.nlFlatPrice) || 0);
        if (PARTNER_FREE_ROOTS.indexOf(d) >= 0) return '限时免费';
        if (cfg.freeRegister && !isPartner) return '免费';
        if (!Number.isFinite(n) || n <= 0) return '';
        return n + ' NL';
      }

      /* AI 状态可视化：说明「为什么这次没走 AI」——
         常见原因是后台还没填 Key、开关被关、或当前账号是管理员（免审核）。 */
      var aiTip = document.getElementById('aiStatusTip');
      if (aiTip) {
        var st = cfg.aiStatus || {};
        var isWorkers = st.provider === 'workers-ai';
        var msg = '';
        if (!st.ready) msg = isWorkers
          ? 'Workers AI 未绑定（需在 wrangler.toml 配置 [ai] binding）：申请会回落人工审核。'
          : 'AI 自动审核未配置 API Key：申请会回落人工审核。';
        else if (!st.enabled) msg = 'AI 自动审核开关已关闭：申请会回落人工审核。';
        else if (!st.modelSelected) msg = isWorkers
          ? 'Workers AI 自动审核已就绪（将使用 Cloudflare 内置模型）；管理员账号免审核，不会触发 AI。'
          : 'AI 自动审核已就绪（未指定模型，将使用 agnes-2.5-flash）；管理员账号免审核，不会触发 AI。';
        else msg = 'AI 自动审核已就绪，审核模型 ' + esc(st.model) + '；管理员账号免审核，不会触发 AI。';
        aiTip.textContent = msg;
        aiTip.style.display = '';
      }

      var btn = document.getElementById('rootPickerBtn') as HTMLButtonElement;
      var span = document.getElementById('rootDomain');
      var menu = document.getElementById('rootPickerMenu');
      // 兼容仍使用旧 #rootWrap / #rootDomainSel 结构的页面
      if (!btn || !span || !menu) {
        var wrap = document.getElementById('rootWrap');
        if (wrap && list.length > 1) {
          wrap.innerHTML = '<span style="opacity:.5">.</span><select id="rootDomainSel">'
            + list.map(function(d){ return '<option value="' + esc(d) + '">' + esc(d) + '</option>'; }).join('')
            + '</select>';
        } else if (span) span.textContent = first;
        return;
      }

      span.textContent = first;
      btn.setAttribute('data-root', first);

      if (list.length <= 1) {
        btn.classList.add('single');
        menu.innerHTML = '';
        syncApplyPause();
        return;   // 只有一个后缀：整块就是静态文字，不展开
      }

      /* 展开后按来源分组，每组每行 5 个域名：
         合作方后缀（从 Zerexa 加载并勾选开放的）一组，
         本站自有后缀单独一行「其他域名」。窄屏自动降为 3 / 2 列。 */
      var partnerSet: { [k: string]: boolean } = {};
      PARTNER_ROOTS.forEach(function(d){ partnerSet[String(d).toLowerCase()] = true; });
      var partnerList = list.filter(function(d){ return !!partnerSet[d]; });
      var otherList = list.filter(function(d){ return !partnerSet[d]; });
      function optHtml(d: string){
        var paused = isApplyPausedFor(d);
        return '<button type="button" class="root-opt' + (d === first ? ' on' : '') + '" role="option"'
          + ' data-root="' + esc(d) + '" data-paused="' + (paused ? '1' : '0') + '"'
          + (paused ? ' disabled aria-disabled="true" title="该后缀已暂停新申请"' : '')
          + ' aria-selected="' + (d === first ? 'true' : 'false') + '">'
          + '<span class="root-opt-name">.' + esc(d.toUpperCase())
          + (partnerSet[d] ? '<span class="badge inf" style="margin-left:4px;font-size:9px">Z</span>' : '')
          + (partnerSet[d] && PARTNER_ROOT_KINDS[d] && PARTNER_ROOT_KINDS[d] !== 'dns'
              ? '<span class="badge inf root-kind-badge" style="margin-left:3px;font-size:8.5px">'
                + esc(String(PARTNER_ROOT_KINDS[d]).toUpperCase()) + '</span>' : '')
          + '</span>'
          + (partnerSet[d]
              /* Z.125 · 注册页后缀下拉清单 bug：限时免费后缀的服务端价格是 0，
                 旧代码直接拼 '0 NL' 还挂「12/31 后 150 NL」的促销 title，
                 与 /check、下单、注册须知的「限时免费」完全不一致。
                 现在优先判 PARTNER_FREE_ROOTS（服务端只在窗口内下发），
                 窗口一过菜单自动回到 NL 价，不需要前端自己算时。 */
              ? (PARTNER_FREE_ROOTS.indexOf(d) >= 0
                  ? '<span class="root-opt-free" title="限时免费">限时免费</span>'
                  : '<span class="root-opt-free root-nl-price"' + (PARTNER_NL_PHASE === 'promo'
                      ? ' title="限时 ' + PARTNER_NL_DEFAULT_PRICE_FALLBACK + ' NL，12/31 后 ' + PARTNER_NL_NEXT_PRICE + ' NL / 个"'
                      : '') + '>' + esc(String(PARTNER_NL_PRICES[d] ?? PARTNER_NL_DEFAULT_PRICE_FALLBACK)) + ' NL'
                    + (PARTNER_NL_PHASE === 'promo' ? '<span class="dim" style="font-size:9px;margin-left:3px">限时</span>' : '')
                    + '</span>')
              : (paused
                  ? '<span class="root-opt-free" data-en="PAUSED" style="opacity:.75">暂停</span>'
                  : '<span class="root-opt-free">' + esc(costLabel(d)) + '</span>'))
          + '</button>';
      }
      var menuHtml = '';
      if (partnerList.length) {
        menuHtml += '<div class="root-group-label">合作方域名 · Zerexa</div>'
          + '<div class="root-opt-grid">' + partnerList.map(optHtml).join('') + '</div>';
      }
      if (otherList.length) {
        menuHtml += '<div class="root-group-label">其他域名</div>'
          + '<div class="root-opt-grid">' + otherList.map(optHtml).join('') + '</div>';
      }
      menu.innerHTML = menuHtml;
      menu.querySelectorAll('.root-opt').forEach(function(el){
        (el as HTMLButtonElement).onclick = function(){ selectRoot(el.getAttribute('data-root')); };
      });
      try { startI18n(); } catch {}
      btn.onclick = function(e){ e.stopPropagation(); toggleRootMenu(); };
      // /register?label=foo&root=v-1.top：从 WHOIS / 落地页带后缀跳进来时保持选中
      try {
        var want = new URLSearchParams(location.search).get('root');
        if (want) {
          var w = String(want).toLowerCase().replace(/\.+$/, '');
          if (!isApplyPausedFor(w) && list.indexOf(w) >= 0) selectRoot(w);
          else if (first) syncUrlRoot(first);   // 暂停 / 不存在的后缀：自动改为主推域名
        }
      } catch {}
      syncApplyPause();
      try { window.dispatchEvent(new CustomEvent('terradata:root', { detail: first })); } catch {}
      // 点外部 / Esc 关闭；监听随切页自动注销
      onDoc('click', function(e){
        if (!(e.target as HTMLElement)?.closest?.('#rootPicker')) closeRootMenu();
      });
      onDoc('keydown', function(e){
        if (e.key !== 'Escape') return;
        var wasOpen = document.getElementById('rootPickerMenu')?.classList.contains('show');
        closeRootMenu();
        // Esc 关闭后焦点回到触发按钮，键盘用户不会丢位置
        if (wasOpen) document.getElementById('rootPickerBtn')?.focus();
      });
    } catch (e) {}
  }
  
  async function runCheck(v, force){
    var tip = document.getElementById('checkTip');
    var costBox = document.getElementById('costBox');
    if (!v) { tip.innerHTML = '输入前缀后自动检查是否可用，仅支持字母、数字与连字符。'; costBox.style.display = 'none'; return; }
    var seq = ++checkSeq;
    var key = String(currentRoot() || '') + '|' + v + '|' + dcValue();
    var hit = checkCache[key];
    var r;
    if (!force && hit && Date.now() - hit.at < 15_000) r = hit.data;   // 命中缓存：一个请求都不发
    else {
      try {
        r = await api.get('/api/subdomains/check?label=' + encodeURIComponent(v) + rootQuery() + dcQuery());
        checkCache[key] = { at: Date.now(), data: r };
      } catch (e) {
        if (seq !== checkSeq) return;
        tip.innerHTML = '检查失败，请稍后重试'; costBox.style.display = 'none'; return;
      }
    }
    if (seq !== checkSeq) return;   // 输入已变化：旧响应不许覆盖新结果
      if (r.applyPaused) setApplyPaused(r.applyPausedMessage);   // 页面打开后才暂停也能即时提示
      else syncApplyPause();                                    // 任何检查结果都再核一次当前后缀
      var link =' <a href="/whois?name=' + encodeURIComponent(v) + '" target="_blank" style="font-size:11.5px">whois 详情</a>';
      /* Z.120：合作方预检暂时拿不到结果时给软提示，不再一律显示「域名不可用」 */
      var pNote = r.partnerNote ? ' <span class="hint">' + esc(r.partnerNote) + '</span>' : '';
      tip.innerHTML = (r.available
        ? '<span style="color:var(--ok)">' + esc(r.fqdn) + ' 可以注册</span>'
        : '<span style="color:var(--danger)">' + esc(r.message) + '</span>') + pNote + link;
  
      /* DC 码预览：把「原价 / 抵扣 / 实付」一次性写清，并缓存实付值供确认页显示。
         券不可用时只显示原因，不把「域名可注册」判成失败。 */
      var pay = Number(r.pay ?? r.cost ?? 0);
      costBox.setAttribute('data-pay', String(pay));
      costBox.setAttribute('data-pool', String(r.pool || 'normal'));
      /* ★ 积分池隔离：单字域名走「单字积分」，正常域名走「普通积分」。
         两套余额、流水、退款互不相通，DC 码只属于普通池。 */
      var isShortPool = r.pool === 'short';
      lastPool = r.pool || '';
      var poolName = isShortPool ? '单字积分' : '普通积分';
      var dcTip = document.getElementById('discountTip');
      var dcLine = '';
      if (isShortPool && dcValue()) {
        dcLine = '<br><span style="color:var(--warn)">积分优惠码只适用于普通积分，单字域名请使用单字积分</span>';
      } else if (dcValue()) {
        dcLine = Number(r.discount || 0) > 0
          ? '<br><span data-en="Discount applied">已用优惠码抵扣</span> <b>' + r.discount + '</b> 分 · '
            + '<span data-en="Points to pay">本次实付</span> <b>' + pay + '</b> 分'
          : '<br><span style="color:var(--warn)">' + esc(r.discountReason || '该优惠码本次未生效') + '</span>';
      }
      if (dcTip) dcTip.textContent = isShortPool
        ? '单字域名使用独立的单字积分，积分优惠码（DC）不适用'
        : (dcValue() ? (r.discountValid ? '优惠码可用：本次最多抵扣 ' + (r.discount || 0) + ' 分' : (r.discountReason || '优惠码不可用')) : '');
      /* ★ NL 专售（后台指定的名称 / 全开模式）：只给 NL 兑换卡，
         锁住普通「提交注册」，避免用积分或免费渠道绕过 NL 定价。 */
      nlOnlyNow = !!(r.nlOnly && r.nlReserve && r.nlReserve.enabled);
      /* 统一只收 NL：积分优惠码输入框整个收起，避免用户以为券还能抵 */
      var flatNow = !!(r.nlReserve && (r.nlReserve.source === 'flat' || r.nlReserve.flatMode));
      var dcWrap = document.getElementById('dcWrap');
      if (dcWrap) dcWrap.style.display = flatNow ? 'none' : '';
      var dcTipFlat = document.getElementById('discountTip');
      if (dcTipFlat && flatNow) dcTipFlat.textContent = '';
      /* ★ 工单 #10 / 站长反馈「没看到用 10 NL 注册的东西」：
         「确认信息」页直接给一颗真正可点的 NL 兑换主按钮，并把已经
         用不上的滑块提示、积分「提交注册」按钮一起收起来。 */
      costBox.setAttribute('data-flat', flatNow ? '1' : '0');
      var confirmBox = document.getElementById('flatNlBox');
      var capHint = document.getElementById('captchaHint');
      if (capHint) capHint.style.display = flatNow ? 'none' : '';
      var applyBtn = document.getElementById('btnApply');
      if (applyBtn) applyBtn.style.display = flatNow ? 'none' : '';
      if (confirmBox) {
        confirmBox.style.display = flatNow ? '' : 'none';
        if (flatNow) {
          var p = Number(r.nlReserve?.price || 0);
          confirmBox.innerHTML = '<div class="alert a-info">'
            + '<b>全站统一价 · NL 支付</b> · <b>' + p + ' NL</b> 兑换 <span class="mono">' + esc(r.fqdn) + '</span>'
            + '<br><span class="hint">本站已取消积分支付，付款走 NodeLoc 官方收银台；服务端确认到账后自动开通，不需人工审核、不需滑块验证。</span>'
            + '<div style="margin-top:10px"><button type="button" class="btn primary" id="btnNlRedeemConfirm">用 ' + p + ' NL 兑换 →</button></div>'
            + '</div>';
          bindNlRedeem(v, 'btnNlRedeemConfirm');
        } else {
          confirmBox.innerHTML = '';
        }
      }
      if (nlOnlyNow) lockApplyButton(applyBtn);
      else if (!applyLockNow().paused) unlockApplyButton(applyBtn, true);

      if (nlOnlyNow) {
        costBox.style.display = '';
        costBox.innerHTML = nlCardHtml(r, false);
        bindNlRedeem(v);
      } else if (r.available && r.cost > 0) {
        costBox.style.display = '';
        costBox.innerHTML = '<div class="alert ' + (r.enough ? 'a-info' : 'a-red') + '" style="margin-top:14px">'
          + (isShortPool ? '<b>单字域名 · 单字积分池</b> · ' : (r.short && !r.rootOverride ? '<b>单字域名</b> · ' : ''))
          + '本次消耗 <b>' + r.cost + '</b> ' + poolName + ' · 当前' + poolName + '余额 <b>' + (r.points ?? 0) + '</b>'
          + dcLine
          + (r.enough ? '' : (isShortPool
              ? '<br>单字积分不足：单字积分与普通积分完全隔离，签到 / 奖励 / 兑换码不会增加单字积分，请联系站长发放'
              : '<br>积分不足，可前往签到地每日领取'))
          + (r.nlReserve && r.nlReserve.enabled ? nlCardHtml(r, true) : '')
          + '</div>';
        if (r.nlReserve && r.nlReserve.enabled) bindNlRedeem(v);
      } else if (r.available) {
        costBox.style.display = '';
        costBox.innerHTML = '<div class="alert a-info" style="margin-top:14px">'
          + (r.freeMode ? (r.partnerFreeMode
              ? '该后缀限时免费（至 12/25 23:59 UTC）· 提交后 AI 自动审核，通过即开通'
              : '本站域名免费注册 · 提交后 AI 自动审核，通过即开通')
            : (r.isAdmin ? '管理员申请不消耗积分' : (r.rootOverride ? '该后缀已设为 0 分，本次免费' : '本次不消耗积分')))
          + dcLine
          + (r.nlReserve && r.nlReserve.enabled ? nlCardHtml(r, true) : '')
          + '</div>';
        if (r.nlReserve && r.nlReserve.enabled) bindNlRedeem(v);
      } else if (r.nlReserve && r.nlReserve.enabled) {
        /* 系统保留名（available=false）：原本直接拒绝，开启 NL 兑换后
           给出站长自定义的价与入口。价格由 /check 与下单共用同一份判定。 */
        costBox.style.display = '';
        costBox.innerHTML = nlCardHtml(r, false);
        bindNlRedeem(v);
      } else {
        costBox.style.display = 'none';
      }
  }
  
  /* 待审核申请：同一时间只能有一个 */
  async function loadPending(){
    var box = document.getElementById('pendingBox');
    var btn = document.getElementById('btnApply');
    var labelEl = document.getElementById('label');
    try {
      var d = await api.get('/api/subdomains');
      var pending = (d.items || []).filter(function(s){ return s.status === 'pending'; });
      if (!pending.length) {
        box.innerHTML = '';
        // 暂停态优先：任何异步回调都不得把「提交注册」重新启用
        if (applyLockNow().paused) { setApplyPaused(APPLY_MSG); return; }
        labelEl.disabled = false;
        /* NL 专售名称绝不能被「无待审核申请」的异步回调重新解锁 */
        if (nlOnlyNow) { lockApplyButton(btn); return; }
        unlockApplyButton(btn, true);
        return;
      }
      var f = pending[0].fqdn || pending[0].label;
      box.innerHTML = '<div class="alert a-warn" style="margin-top:16px">你已有一个待审核的申请：<b>' + esc(f)
        + '</b><br>同一时间只能申请一个域名，请等待审核结果（或被驳回）后再提交。</div>';
      btn.disabled = true;
      labelEl.disabled = true;
      btn.textContent = '待审核中';
    } catch (e) {}
  }
  
  /* 本机已同意过免责则自动勾选 */
  try {
    if (localStorage.getItem('meoy_agree_use') === '1') {
      var ag = document.getElementById('agreeUse');
      if (ag) ag.checked = true;
    }
  } catch (e) {}
  
  document.getElementById('label').addEventListener('input', function(e){
    var v = e.target.value.trim();
    checkSeq++;   // 输入已变：在飞的旧检查响应一律作废，不许绑定旧名称
    clearTimeout(checkTimer);
    if (!v) {
      document.getElementById('checkTip').innerHTML = '输入前缀后自动检查是否可用，仅支持字母、数字与连字符。';
      document.getElementById('costBox').style.display = 'none';
      return;
    }
    checkTimer = setTimeout(function(){ runCheck(v); }, 600);
  });

  /* 改优惠码也要重新查一次价：实付金额必须跟着变，且 checkCache 的
     key 里加上码，避免「换了码却还显示上一张券的抵扣」。 */
  var dcEl = document.getElementById('discountCode');
  if (dcEl) dcEl.addEventListener('input', function(){
    var v = (document.getElementById('label') as HTMLInputElement).value.trim();
    checkSeq++;
    clearTimeout(checkTimer);
    if (!v) return;
    checkTimer = setTimeout(function(){ runCheck(v, true); }, 450);
  });
  
  /* 真正的注册提交：弹窗验证通过后由回调调用，票据从持久对象读取 */
  var submitting = false;
  async function doSubmit(){
    if (submitting) return;   // 双击 / 连按 Enter 不许并发注册
    /* 弹窗已打开时管理员中途暂停 / 用户切到暂停后缀，这里再拦一次：
       验证通过回调也绝不能把请求发出去。 */
    var lk = applyLockNow();
    if (lk.paused) { toast(lk.message, 'err'); return; }
    submitting = true;
    var applyBtn = document.getElementById('btnApply') as HTMLButtonElement | null;
    if (applyBtn) applyBtn.disabled = true;
    var label = document.getElementById('label').value.trim();
    var note = document.getElementById('note').value.trim();
    var cap = window.__TD_CAPTCHA_TICKET__ || window.__TD_CAPTCHA__;
    try {
      localStorage.setItem('meoy_agree_use', '1');
      var r = await api.post('/api/subdomains', {
        label: label, note: note, root: currentRoot(),
        // 单字域名走单字积分池：DC 码属于普通池，带上会被服务端明确拒绝
        discountCode: lastPool === 'short' ? '' : dcValue(),
        captchaToken: cap ? cap.get() : ''
      });
      // 票据一次性：提交回来就领新图，避免「再注册一个」复用已消费的票据
      if (cap && typeof cap.reset === 'function') cap.reset();
      const rejected = r.status === 'rejected';
      // 有新申请时后端会立即排队审核「所有」待审域名；同步判定失败的这一条
      // 很可能在后台几秒内被重新判定，别再写成「等待管理员审核」。
      var pendingMsg = r.aiQueued
        ? '已提交，AI 正在后台自动审核所有待审域名，稍后会自动开通或驳回'
        : r.aiSkipText
          ? '已提交，等待管理员审核（AI 未自动审核：' + r.aiSkipText + '）'
          : '已提交，等待管理员审核';
      // 别把「免审核直接开通」说成「审核通过」：AI 可能压根没调用。
      // 真跑模型会有一次网关往返 + 推理（约 1–5 秒），耗时字段可验证。
      var approvedMsg = r.aiReviewed
        ? 'AI 审核通过（' + (r.aiModel || '自动探测') + '，'
          + (Number(r.aiElapsedMs || 0) / 1000).toFixed(1) + 's），已自动开通'
        : r.approvalSource === 'admin'
          ? '管理员自建，免审核，已直接开通（AI 未调用）'
          : r.approvalSource === 'free-ai-unavailable'
            ? '免费注册已开通（AI 自动审核未生效，本次为免审核放行：'
              + (r.aiSkipText || '审核模块异常') + '）'
            : r.approvalSource === 'no-approval-required'
              ? '免审核模式，已直接开通（AI 未参与'
                + (r.aiSkipText ? '：' + r.aiSkipText : '') + '）'
              : '申请成功，已开通';
      toast(rejected
        ? 'AI 审核未通过：' + (r.aiReason || '请修改用途说明后再试')
        : r.status === 'approved'
          ? approvedMsg
          : pendingMsg, rejected ? 'err' : 'ok');
      if (rejected) {
        // 驳回时保留输入，方便用户改写用途说明重新提交；不跳转
        document.getElementById('checkTip').innerHTML = '<span style="color:var(--danger)">'
          + esc(r.aiReason || '用途说明未通过自动审核') + '</span>';
        document.getElementById('costBox').style.display = 'none';
        submitting = false;
        if (applyBtn && !applyLockNow().paused) applyBtn.disabled = false;
        return;
      }
      document.getElementById('label').value = '';
      document.getElementById('note').value = '';
      /* 券是消耗品：成功后立刻清空输入框，避免「再注册一个」误带同一张码 */
      if (dcEl) (dcEl as HTMLInputElement).value = '';
      var dcTipDone = document.getElementById('discountTip');
      if (dcTipDone) dcTipDone.textContent = '';
      document.getElementById('checkTip').innerHTML = (r.status === 'pending' && r.aiQueued)
        ? '<span style="color:var(--ok)">已加入 AI 自动审核队列，后台会处理全部待审域名；稍后刷新「我的域名」查看结果。</span>'
        : (r.status === 'pending' && r.aiSkipText)
          ? '<span style="color:var(--warn)">AI 未自动审核：' + esc(r.aiSkipText)
            + (r.aiAttempts && r.aiAttempts.length
              ? '<br><span class="mono" style="font-size:12px">' + esc(r.aiAttempts.join(' | ').slice(0, 300)) + '</span>' : '')
            + '</span>'
          : '';
      document.getElementById('costBox').style.display = 'none';
      submitting = false;   // 按钮解锁交给 loadPending（待审核时保持锁定）
      loadPending();
      // 新版四步向导存在时停在第四步展示结果；没有时才沿用旧的自动跳转
      if (typeof (window as any).__TD_WIZARD_DONE === 'function') {
        (window as any).__TD_WIZARD_DONE(r);
      } else {
        setTimeout(function(){ location.href = '/dashboard'; }, 900);
      }
    } catch (e: any) {
      var cap = window.__TD_CAPTCHA_TICKET__ || window.__TD_CAPTCHA__;
      if (e && e.data && e.data.captchaRequired && cap && typeof cap.reset === 'function') cap.reset();
      submitting = false;
      if (applyBtn && !applyLockNow().paused) applyBtn.disabled = false;
      toast(e.message, 'err');
    }
  };

  /* Z.80 · 输入前缀后按 Enter = 点「提交注册」（走它完整的校验 / 滑块 / 锁定流程） */
  (function () {
    var el = document.getElementById('label');
    if (!el) return;
    el.addEventListener('keydown', function (e: any) {
      if (e.key !== 'Enter' || e.isComposing) return;
      var btn = document.getElementById('btnApply') as HTMLButtonElement | null;
      if (!btn || btn.disabled) return;     // 被锁 / 未通过校验时交给自动检查，不硬提交
      e.preventDefault();
      btn.click();
    });
  })();

  /* 点击「提交注册」：表单校验 → 需要验证就弹窗 → 验证通过回调才真正提交。
     刷新 / 直接进页面 / 只是走到第三步，都不会挂载验证，也不会弹窗。 */
  document.getElementById('btnApply').onclick = async function(){
    /* 硬锁第一道：连弹窗都不打开。CSS 还有 pointer-events:none 兜底。 */
    var lk = applyLockNow();
    if (lk.paused) { toast(lk.message, 'err'); setApplyPaused(lk.message); return; }
    var label = document.getElementById('label').value.trim();
    if (!label) return toast('请输入子域名', 'err');
    if (!document.getElementById('note').value.trim()) return toast('请填写用途说明', 'err');
    var agree = document.getElementById('agreeUse');
    if (agree && !agree.checked) return toast('请先勾选免责与使用承诺', 'err');
    var cap = window.__TD_CAPTCHA_TICKET__ || window.__TD_CAPTCHA__;
    if (!IS_ADMIN && CAPTCHA_ENABLED && !(cap && typeof cap.get === 'function' && cap.get())) {
      var open = (window as any).__TD_CAPTCHA_OPEN__;
      if (open) { open(function(){ doSubmit(); }); return; }
    }
    return doSubmit();
  };
  
  (async function init(){
    await mountShell('register');
    try {
      var me = await api.get('/api/auth/me');
      IS_ADMIN = !!(me && (me.role === 'admin' || (me.user && me.user.role === 'admin')));
    } catch (e) {}
    await setupRoots();
    syncApplyPause();          // /api/auth/me 回来后再核一次，消除管理员异步竞态
    await loadPending();
    var q = new URLSearchParams(location.search).get('label');
    if (q) {
      var el = document.getElementById('label');
      if (el) { el.value = q; runCheck(q); }
    }
  })();
  
}
