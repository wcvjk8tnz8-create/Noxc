/**
 * Admin 页面控制器（由 admin.html 内联脚本平移）
 * 外部符号由 runtime 提供；DOM 查询作用于当前挂载的页面。
 */
import { api, esc, fmtTime, openModal, closeModal, loadBranding, resetBranding, applyBranding, statusBadge, mountShell, showDialog, trapModal, onCleanup } from '../lib/runtime';

import type { LegacyCtx } from '../lib/types';

/* 0 是合法值（免费），不能用 `||` 兜底 —— 否则管理员设 0 后重开页面
   会看到默认值，一点保存就把 0 覆盖掉。只把 undefined / 空串交给默认。 */
function pick(v, d) { return (v === undefined || v === null || v === '') ? d : v; }

/** 站点设置页的操作反馈：统一用弹窗，不再弹底部黑色药丸。 */
function settingsFeedback(msg: string, type: 'ok' | 'err' = 'ok') {
  showDialog({ message: msg, tone: type === 'err' ? 'err' : 'ok' });
}

/**
 * 防重复提交：入口同步 disabled + aria-busy，已禁用直接返回（双击 / 连按
 * Enter 只发一次请求）；finally 只恢复仍在文档中的按钮——动作成功后整表
 * load() 重建或弹窗被反馈覆盖时旧按钮已卸载，不去碰它。
 * also：同组一起禁用的按钮（如弹窗的取消键）。
 */
async function busy(btn: any, fn: () => Promise<any> | any, also: any[] = []): Promise<any> {
  if (!btn || btn.disabled || btn.getAttribute?.('aria-busy') === 'true') return;
  const btns = [btn, ...also].filter((b, i, a) => b && a.indexOf(b) === i);
  const prev = btns.map((b) => [b, !!b.disabled] as const);
  btns.forEach((b) => { b.disabled = true; b.setAttribute?.('aria-busy', 'true'); });
  try { return await fn(); }
  finally {
    prev.forEach(([b, was]) => {
      if (b.isConnected) { b.disabled = was; b.removeAttribute?.('aria-busy'); }
    });
  }
}

/** 弹窗内联错误：提交失败不走 showDialog 覆盖表单（备注等已填内容保留）。 */
function modalError(msg: string) {
  const box = document.querySelector('#modal .modal-card, #modal .box');
  if (!box) { settingsFeedback(msg, 'err'); return; }
  let el = box.querySelector('[data-modal-error]') as HTMLElement | null;
  if (!el) {
    el = document.createElement('div');
    el.className = 'alert danger';
    el.setAttribute('data-modal-error', '1');
    el.setAttribute('role', 'alert');
    el.style.marginBottom = '12px';
    const foot = box.querySelector('.row.end');
    if (foot) box.insertBefore(el, foot); else box.appendChild(el);
  }
  el.textContent = msg;
}

/** 弹窗确认按钮的 busy：连同弹窗内其它按钮（取消等）一起禁用。 */
function modalBusy(btn: any, fn: () => Promise<any> | any): Promise<any> {
  const box = btn?.closest?.('.modal-card, .box');
  const others = box ? Array.from(box.querySelectorAll('button')).filter((b: any) => b !== btn) : [];
  return busy(btn, fn, others);
}

/* ── 合作方深度接入（nic.fj.kg / zerexa）· 独立卡片，不塞进大设置 payload ──
   两道闸：本站配置齐 + **联调测试真的通过** → 才能显示可注册；
   联调通过的前提是对方已在 Zerexa Worker 配好 NOXC_API_TOKEN。
   站长 2026-12-10 确认「zerexa 配置了」，故恢复这道硬闸门。
   契约真源改为对方站点的 openapi.json 规范：后台「同步 OpenAPI」由 Worker 拉取并
   自动提取公开只读 WHOIS 端点（不需要 email / EMAIL_MISMATCH）。 */
/** 合作方深度接入 · 独立页 HTML（原先塞在「站点设置」里，现移到隔壁单独一页）。
    用 JSON 字符串而非模板字面量：内容里任何 ${} / 反引号都不会被 Vite 误解析。 */
const PARTNER_CARD_HTML: string = "            <div class=\"field\" id=\"partnerCard\">\n              <label>合作方深度接入 · nic.fj.kg / zerexa（fj.kg · awa.bz）</label>\n              <div class=\"hint\" style=\"margin-bottom:10px\">\n                接口规范来自对方 <span class=\"mono\">/openapi.json</span>：点「同步 OpenAPI」读取规范并识别公开只读 WHOIS 端点（可查任意 fj.kg / awa.bz 域名，无需所有者邮箱）。\n                注册链路使用 <span class=\"mono\">Bearer &lt;NOXC_API_TOKEN&gt;</span> 调用 <span class=\"mono\">/api/noxc/*</span>，令牌仅存服务端，只返回掩码。\n                <br>接入顺序：① 填令牌 → ② 点「联调测试」（只读额度预检，不建号不注册）→ ③ 点「显示可注册」。未填凭据或联调未通过时，<span class=\"mono\">fj.kg</span> / <span class=\"mono\">awa.bz</span> 不出现在注册页、首页、/check 与开放 API /roots。\n                <br>联调需对方已在其 Worker 配置 <span class=\"mono\">NOXC_API_TOKEN</span>；未配置时返回 <span class=\"mono\">503 NOXC_NOT_CONFIGURED</span> 并自动收回显示开关。修改地址、令牌、端点或 NS 会清空联调结论并自动收回显示。\n                            </div>\n              <div class=\"grid2\" style=\"margin-bottom:8px\">\n                <div><span class=\"dim\">① 对方接口 Base URL</span><input id=\"pBase\" type=\"text\" autocomplete=\"off\" placeholder=\"https://nic.fj.kg\"></div>\n                <div><span class=\"dim\">② NOXC_API_TOKEN（Bearer，只存服务端）</span><input id=\"pToken\" type=\"password\" autocomplete=\"new-password\" placeholder=\"留空 = 不修改已保存的令牌\"><div class=\"hint\" id=\"pTokenHint\"></div></div>\n                <div><span class=\"dim\">③ 合作根域名（逗号分隔）</span><input id=\"pRoots\" type=\"text\" autocomplete=\"off\" placeholder=\"fj.kg, awa.bz\"></div>\n                <div><span class=\"dim\">④ 协议预设</span><select id=\"pProtocol\"><option value=\"zerexa-noxc-v1\">Zerexa /api/noxc/*（文档契约，推荐）</option><option value=\"generic\">通用 JSON 接口</option></select></div>\n                <div><span class=\"dim\">合作方名称</span><input id=\"pName\" type=\"text\" autocomplete=\"off\" placeholder=\"zerexa / nic.fj.kg\"></div>\n                <div><span class=\"dim\">对方控制台地址（DNS 管理外链）</span><input id=\"pConsole\" type=\"text\" autocomplete=\"off\" placeholder=\"https://nic.fj.kg\"></div>\n              </div>\n              <div class=\"field\" style=\"margin:10px 0;padding:10px;border:1px dashed var(--zx-hair);border-radius:8px\"><label>从 Zerexa 选择开放哪些后缀</label><div class=\"hint\" style=\"margin-bottom:8px\">点「从 Zerexa 加载后缀」拉取对方 <span class=\"mono\">/api/domains</span> 的实际可注册清单（<b>web3 / handshake 单标签后缀如 3fmc、mikufans 会标注类型</b>），勾选后点「应用所选后缀」。<b>对方若把本站自有后缀单方面上架，会标「本站自有 · 不可上架」并禁选，绝不会被写进合作配置</b>。<b>合作域名一律走 NodeLoc 能量收银台，必须 NL 支付</b>：<b>限时统一 <span class=\"mono\">50 NL / 个</span></b>（含 <span class=\"mono\">fj.kg</span> 与全部 web3 / handshake 单标签后缀），到 <b>12/31（北京时间）</b> 为止；<b>2027-01-01 00:00 起自动变 <span class=\"mono\">150 NL / 个</span></b>，服务端按时间切换，无需手动改价。价格框现在只有填 <span class=\"mono\">0</span> 会关闭该后缀，其它数值都会被统一价覆盖；积分 / 免费 / 优惠码都不可绕过。<b>未勾选的后缀不会出现在注册页</b>。</div><div class=\"row\" style=\"gap:8px;flex-wrap:wrap;margin-bottom:8px\"><button class=\"btn sm\" id=\"pRootsFetch\" type=\"button\">从 Zerexa 加载后缀</button><button class=\"btn sm primary\" id=\"pRootsApply\" type=\"button\">应用所选后缀</button></div><div id=\"pRootsList\" class=\"hint\">尚未加载。拉取后可逐个勾选。</div><input type=\"hidden\" id=\"pRootPrices\" value=\"\"></div><div class=\"hint\" style=\"margin:8px 0 4px\"><b>端点路径（高级，一般不用改）</b> · 其余 10 个管理端点按文档内置，可通过后台管理代理调用</div>\n              <div class=\"grid2\" style=\"margin-bottom:8px\">\n                <div><span class=\"dim\">额度预检（只读）</span><input id=\"pEpQuota\" type=\"text\" autocomplete=\"off\" placeholder=\"/api/noxc/quota\"></div>\n                <div><span class=\"dim\">注册域名</span><input id=\"pEpRegister\" type=\"text\" autocomplete=\"off\" placeholder=\"/api/noxc/register\"></div>\n                <div><span class=\"dim\">删除域名</span><input id=\"pEpDelete\" type=\"text\" autocomplete=\"off\" placeholder=\"/api/noxc/delete\"></div>\n              </div>\n              <div class=\"hint\" style=\"margin:8px 0 4px\"><b>公开 WHOIS 端点</b> · 由「同步 OpenAPI」自动填入，也可手填；留空则回退代查</div>\n              <div class=\"grid2\" style=\"margin-bottom:8px\">\n                <div><span class=\"dim\">端点路径（支持 {domain} 占位）</span><input id=\"pWhoisLookup\" type=\"text\" autocomplete=\"off\" placeholder=\"/api/whois\"></div>\n                <div><span class=\"dim\">查询参数名</span><input id=\"pWhoisParam\" type=\"text\" autocomplete=\"off\" placeholder=\"domain\"></div>\n              </div>\n              <div class=\"hint\" id=\"pWhoisApiHint\" style=\"margin:0 0 8px\"></div>\n              <div class=\"grid2\" style=\"margin-bottom:8px\">\n                <div><span class=\"dim\">NS 主机名（2–10 台，逗号分隔）</span><input id=\"pNs\" type=\"text\" autocomplete=\"off\" placeholder=\"ns1.dns.zerexa.net, ns2.dns.zerexa.net\"></div>\n                <div><label style=\"display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-top:20px\"><input id=\"pWhois\" type=\"checkbox\" checked> 开启 WHOIS 隐私</label></div>\n              </div>\n              <div class=\"hint\" style=\"margin:0 0 8px\">\n                注册请求按文档带 <span class=\"mono\">email / subdomain / domain / nameservers / whoisPrivacy</span>。\n                <b>邮箱没在对方注册过会自动建「待激活影子账号」</b>，消耗对方账号额度\n                （普通免费 5 个、新账号 PSL 额度 0、Web3 上限 10）；额度错误会原样透传给用户，\n                不包装成「注册失败」。填 Zerexa 两台 NS 即由对方托管 DNS；用户在 Noxc「DNS 记录」页增删改时，本站 Worker 会带 Bearer 直接调对方 <span class=\"mono\">/api/noxc/dns/records</span>，不再跳对方控制台。\n              </div>\n              <label style=\"display:inline-flex;align-items:center;gap:6px;font-size:12.5px\"><input id=\"pEnabled\" type=\"checkbox\"> 启用合作方接入</label>\n              <label style=\"display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:14px\"><input id=\"pDisplay\" type=\"checkbox\"> 显示可注册（需先联调通过）</label>\n              <div class=\"hint\" id=\"pPriceHint\" style=\"margin:0 0 8px\"><b>合作后缀限时统一 50 NL / 个</b> · 12/31（北京时间）后自动 150 NL / 个，服务端按时间切换，无需手动改价</div><div class=\"hint\" id=\"pStatus\" style=\"margin:8px 0\">读取中…</div>\n              <div class=\"row\" style=\"gap:8px;flex-wrap:wrap;margin-bottom:10px\">\n                <button class=\"btn sm primary\" id=\"pSave\" type=\"button\">保存接口配置</button>\n                <button class=\"btn sm\" id=\"pOpenapi\" type=\"button\">同步 OpenAPI</button>\n                <button class=\"btn sm\" id=\"pTest\" type=\"button\">联调测试</button>\n                <button class=\"btn sm\" id=\"pVisible\" type=\"button\">应用显示开关</button>\n                <button class=\"btn sm\" id=\"pSvc\" type=\"button\">创建 / 查看专用服务账号</button>\n              </div>\n              <div id=\"pSvcBox\" class=\"hint\" style=\"padding:8px 10px;border:1px dashed var(--zx-hair);border-radius:8px\"></div>\n              <div class=\"hint\" style=\"margin-top:8px\">\n                注册成功后本站只留一条<b>镜像域名</b>挂到下单账号名下（配额 / 积分 / 审计与网页一致），\n                DNS 记录由对方托管，但<b>增删改都经本站 API 代理写入 /api/noxc/dns/records</b>；<b>域名托管 / NS 委派改走 /api/noxc/update</b>（不再往本站 Cloudflare Zone 写 NS 记录）。打开记录页会拉一次对方权威列表同步镜像，对方故障时保留本地镜像。\n                「单独开接口」是给对方服务器用的 <span class=\"mono\">/api/partner/v1/*</span>，\n                需专用服务账号的 Bearer key，普通用户 key 一律 403。\n              </div>\n            </div>";

/* ── Z.102 · Noxc OAuth 应用（站点设置里的登记卡） ──────────────────
   本站作为授权服务器，让第三方站点「用 Noxc 账号登录」；与 NodeLoc /
   GitHub 那套「本站作为客户端」完全分开。client_secret 只在创建 / 轮换
   这一刻回显一次，列表接口永远不给明文。 */

/* ── Z.147 · 站点策略：一张卡集中所有可调规则 ───────────────────────
   系统开源、授权部署者自行调整；默认值即主站口径，不需要改代码 / 环境变量。 */
const POLICY_CARD_HTML: string = [
  '<tr><td colspan="2" style="padding:0"><div class="field" id="policyCard">',
  '  <label>站点策略 · 注册 / 签到 / 短域名 / 外观</label>',
  '  <div class="hint" style="margin-bottom:10px">所有规则集中在这里，改完点一次保存即可生效；留空项按当前值处理。</div>',
  '  <div class="hint" style="margin-bottom:10px">合作方服务账号、已批准的邮箱申请与上线前的存量账号不追溯、不误伤；新规则只作用于此后新建的普通账号。nodeloc.com 为受保护域名，始终允许且不要求更换邮箱。</div>',
  '  <div class="grid2" style="margin-bottom:10px">',
  '    <div class="field" style="margin:0"><label>邮箱注册</label><select id="polSignup"><option value="0">关闭（仍可邮箱登录）</option><option value="1">开放</option></select></div>',
  '    <div class="field" style="margin:0"><label>允许的第三方登录邮箱域名</label><input id="polDomains" placeholder="gmail.com,qq.com,hotmail.com,outlook.com,foxmail.com"></div>',
  '    <div class="field" style="margin:0"><label>其它邮箱更改宽限期（天）</label><input id="polDays" type="number" min="0" max="365" placeholder="14"></div>',
  '    <div class="field" style="margin:0"><label>同 IP 段每周第三方注册次数</label><input id="polIpWeek" type="number" min="0" max="100" placeholder="1"></div>',
  '    <div class="field" style="margin:0"><label>浏览器指纹检测</label><select id="polFpEnabled"><option value="1">开启</option><option value="0">关闭</option></select></div>',
  '    <div class="field" style="margin:0"><label>同指纹每周第三方注册次数</label><input id="polFpWeek" type="number" min="0" max="100" placeholder="1"></div>',
  '    <div class="field" style="margin:0"><label>合作域名所需累计签到</label><input id="polPartner" type="number" min="0" placeholder="10"></div>',
  '    <div class="field" style="margin:0"><label>fj.kg 当月签到天数</label><input id="polFjkg" type="number" min="0" max="31" placeholder="30"></div>',
  '    <div class="field" style="margin:0"><label>每月 31 号不开放签到</label><select id="polLastDay"><option value="1">是</option><option value="0">否</option></select></div>',
  '    <div class="field" style="margin:0"><label>两字符域名价格（NL）</label><input id="polShort" type="number" min="0" placeholder="100"></div>',
  '    <div class="field" style="margin:0"><label>单字符域名价格（NL）</label><input id="polSingle" type="number" min="0" placeholder="200"></div>',
  '    <div class="field" style="margin:0"><label>统一圆角外观</label><select id="polRound"><option value="1">开启</option><option value="0">关闭</option></select></div>',
  '    <div class="field" style="margin:0"><label>转移码有效期（小时）</label><input id="polTransferTtl" type="number" min="1" max="720" placeholder="72"></div>',
  '  </div>',
  '  <div class="row"><button class="btn primary" id="polSave" type="button">保存站点策略</button>',
  '    <button class="btn" id="polReload" type="button">重新读取</button>',
  '    <span class="hint" id="polStatus"></span></div>',
  '</div></td></tr>',
].join('\n');

async function mountPolicyCard(): Promise<void> {
  const $ = (id: string): any => document.getElementById(id);
  const paint = (items: any) => {
    $('polSignup').value = String(items.email_signup_enabled ?? '0');
    $('polDomains').value = String(items.oauth_email_domains ?? '');
    $('polDays').value = String(items.oauth_email_change_days ?? '14');
    $('polIpWeek').value = String(items.oauth_ip_weekly_limit ?? '1');
    $('polFpEnabled').value = String(items.fingerprint_enabled ?? '1');
    $('polFpWeek').value = String(items.oauth_fp_weekly_limit ?? '1');
    $('polPartner').value = String(items.checkin_partner_required ?? '10');
    $('polFjkg').value = String(items.checkin_fjkg_days ?? '30');
    $('polLastDay').value = String(items.checkin_last_day_off ?? '1');
    $('polShort').value = String(items.short_label_price ?? '100');
    $('polSingle').value = String(items.single_label_price ?? '200');
    $('polRound').value = String(items.round_corners ?? '1');
    $('polTransferTtl').value = String(items.transfer_code_ttl_hours ?? '72');
    $('polStatus').textContent = '';
  };
  const load = async () => {
    try { const d = await api.get('/api/admin/settings'); paint(d.items || d.settings || d); }
    catch (e: any) { $('polStatus').textContent = '读取失败：' + (e?.message || e); }
  };
  const save = $('polSave');
  if (save) save.onclick = () => busy(save, async () => {
    const body = { sitePolicy: {
      emailSignupEnabled: $('polSignup').value === '1',
      oauthEmailDomains: $('polDomains').value.trim(),
      oauthEmailChangeDays: $('polDays').value,
      oauthIpWeeklyLimit: $('polIpWeek').value,
      fingerprintEnabled: $('polFpEnabled').value === '1',
      oauthFpWeeklyLimit: $('polFpWeek').value,
      checkinPartnerRequired: $('polPartner').value,
      checkinFjkgDays: $('polFjkg').value,
      checkinLastDayOff: $('polLastDay').value === '1',
      shortLabelPrice: $('polShort').value,
      singleLabelPrice: $('polSingle').value,
      roundCorners: $('polRound').value === '1',
      transferCodeTtlHours: $('polTransferTtl').value,
    } };
    try {
      await api.post('/api/admin/settings', body);
      $('polStatus').textContent = '已保存';
      await load();
      settingsFeedback('站点策略已保存');
    } catch (e: any) { settingsFeedback(e?.message || '保存失败', 'err'); }
  });
  const reload = $('polReload');
  if (reload) reload.onclick = () => void load();
  await load();
}

const OAUTH_CARD_HTML: string = [
  '<tr><td colspan="2" style="padding:0"><div class="field" id="oauthCard">',
  '  <label>Noxc OAuth 应用 · 第三方站点用 Noxc 账号登录</label>',
  '  <div class="hint" style="margin-bottom:10px">登记应用后，对方用授权码 + PKCE(S256) 调 /oauth/authorize → /oauth/token → /oauth/userinfo。这里是 Noxc 自己的 OAuth，不是 NodeLoc / GitHub 登录。</div>',
  '  <div class="grid2" style="margin-bottom:10px">',
  '    <div class="field" style="margin:0"><label>应用名称</label><input id="oxName" placeholder="My Site" maxlength="80"></div>',
  '    <div class="field" style="margin:0"><label>主页（选填）</label><input id="oxHome" placeholder="https://site.example"></div>',
  '  </div>',
  '  <div class="field" style="margin-bottom:10px"><label>回调地址（https，逗号或换行分隔，最多 10 个）</label>',
  '    <textarea id="oxRedirects" rows="2" style="width:100%;resize:vertical" placeholder="https://site.example/oauth/callback"></textarea>',
  '    <div class="hint">本地联调可用 http://localhost；回调地址必须逐字匹配，前缀匹配一律拒绝。</div></div>',
  '  <div class="field" style="margin-bottom:10px"><label>允许的资料范围（只读）</label>',
  '    <label class="check" style="margin:0 14px 0 0"><input type="checkbox" id="oxScopeUser" checked> user:read · 账号标识/邮箱/角色</label>',
  '    <label class="check" style="margin:0"><input type="checkbox" id="oxScopeDomains"> domains:read · 名下域名列表</label></div>',
  '  <div class="row"><button class="btn primary" id="oxCreate" type="button">登记应用</button>',
  '    <span class="hint" id="oxCount"></span></div>',
  '  <div class="alert info" id="oxSecret" hidden style="margin-top:10px"></div>',
  '  <div id="oxList" style="margin-top:12px"></div>',
  '  <div class="hint" style="margin-top:10px" id="oxEndpoints"></div>',
  '</div></td></tr>',
].join('\n');

async function mountOAuthCard(): Promise<void> {
  const box = document.getElementById('oauthCard');
  if (!box) return;
  const $ = (id: string): any => document.getElementById(id);
  const secretBox: any = $('oxSecret');
  const listBox: any = $('oxList');
  const showSecret = (label: string, clientId: string, secret: string) => {
    secretBox.hidden = false;
    secretBox.innerHTML = '<b>' + esc(label) + '</b> · client_id：<code class="mono">' + esc(clientId)
      + '</code><br>client_secret：<code class="mono" style="word-break:break-all;user-select:all">' + esc(secret)
      + '</code> <button class="btn sm" id="oxCopySecret" type="button">复制</button>'
      + '<div class="hint">只显示这一次，请现在复制给对方；之后只能「轮换」生成新的。</div>';
    const cp = $('oxCopySecret');
    if (cp) cp.onclick = async () => {
      try { await navigator.clipboard.writeText(secret); settingsFeedback('已复制 client_secret'); }
      catch { settingsFeedback('复制失败，请手动选中', 'err'); }
    };
  };
  const paint = (d: any) => {
    const apps: any[] = d.apps || [];
    if ($('oxCount')) $('oxCount').textContent = '已登记 ' + apps.length + ' 个应用';
    const eps: any = d.endpoints || {};
    if ($('oxEndpoints')) $('oxEndpoints').innerHTML = '端点：<span class="mono">GET ' + esc(eps.authorize || '/oauth/authorize')
      + '</span> · <span class="mono">POST ' + esc(eps.token || '/oauth/token') + '</span> · <span class="mono">GET '
      + esc(eps.userinfo || '/oauth/userinfo') + '</span> · <span class="mono">POST ' + esc(eps.revoke || '/oauth/revoke')
      + '</span> · 自动发现 <span class="mono">' + esc(eps.discovery || '/.well-known/oauth-authorization-server')
      + '</span> · ' + esc(d.pkce || 'PKCE S256 强制');
    if (!apps.length) { listBox.innerHTML = '<div class="hint">还没有应用，填好上面几项点「登记应用」。</div>'; return; }
    listBox.innerHTML = '<table class="table"><thead><tr><th>应用</th><th>client_id</th><th>回调</th><th>scope</th><th>状态</th><th></th></tr></thead><tbody>'
      + apps.map((a: any) => '<tr><td>' + esc(a.name) + (a.homepage ? '<div class="hint">' + esc(a.homepage) + '</div>' : '')
        + '</td><td><code class="mono">' + esc(a.clientId) + '</code></td>'
        + '<td class="hint">' + (a.redirectUris || []).map((r: string) => esc(r)).join('<br>') + '</td>'
        + '<td class="hint">' + (a.scopes || []).map((s: string) => esc(s)).join('<br>') + '</td>'
        + '<td>' + (a.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge off">停用</span>') + '</td>'
        + '<td><div class="row"><button class="btn sm" data-ox-rotate="' + esc(String(a.id)) + '" type="button">轮换 secret</button>'
        + '<button class="btn sm" data-ox-toggle="' + esc(String(a.id)) + '" data-ox-enabled="' + (a.enabled ? '1' : '0')
        + '" type="button">' + (a.enabled ? '停用' : '启用') + '</button></div></td></tr>').join('')
      + '</tbody></table>';
    Array.from(listBox.querySelectorAll('[data-ox-rotate]')).forEach((b: any) => {
      b.onclick = () => busy(b, async () => {
        try {
          const r: any = await api.post('/api/admin/oauth/apps/' + b.getAttribute('data-ox-rotate') + '/rotate', {});
          const a: any = apps.find((x: any) => String(x.id) === b.getAttribute('data-ox-rotate'));
          showSecret('已轮换（旧 secret 与已发 token 立即失效）', a?.clientId || '', r.clientSecret || '');
        } catch (e: any) { settingsFeedback(e?.message || '轮换失败', 'err'); }
      });
    });
    Array.from(listBox.querySelectorAll('[data-ox-toggle]')).forEach((b: any) => {
      b.onclick = () => busy(b, async () => {
        try {
          const id = b.getAttribute('data-ox-toggle');
          await api.post('/api/admin/oauth/apps/' + id + '/toggle', { enabled: b.getAttribute('data-ox-enabled') !== '1' });
          settingsFeedback('应用状态已更新');
          await load();
        } catch (e: any) { settingsFeedback(e?.message || '操作失败', 'err'); }
      });
    });
  };
  let oauthSeq = 0;
  const load = async () => {
    const seq = ++oauthSeq;
    try {
      const d = await api.get('/api/admin/oauth/apps');
      if (seq === oauthSeq) paint(d);
    } catch (e: any) { if (seq === oauthSeq && $('oxEndpoints')) $('oxEndpoints').textContent = '读取失败：' + (e?.message || e); }
  };
  const btn = $('oxCreate');
  if (btn) btn.onclick = () => busy(btn, async () => {
    const scopes: string[] = [];
    if ($('oxScopeUser')?.checked) scopes.push('user:read');
    if ($('oxScopeDomains')?.checked) scopes.push('domains:read');
    try {
      const r: any = await api.post('/api/admin/oauth/apps', {
        name: $('oxName')?.value || '', homepage: $('oxHome')?.value || '',
        redirectUris: $('oxRedirects')?.value || '', scopes,
      });
      $('oxName').value = ''; $('oxHome').value = ''; $('oxRedirects').value = '';
      showSecret('应用已登记', r.app?.clientId || '', r.clientSecret || '');
      settingsFeedback('已登记，请把 client_id / client_secret 交给对方站点');
      await load();
    } catch (e: any) { settingsFeedback(e?.message || '登记失败', 'err'); }
  });
  await load();
}

async function mountPartnerCard(): Promise<void> {
  const box = document.getElementById('partnerCard');
  if (!box) return;
  const hint = document.getElementById('pStatus') as HTMLElement | null;
  const setHint = (text: string, bad = false) => {
    if (!hint) return;
    hint.textContent = text;
    hint.style.color = bad ? 'var(--danger, #c62828)' : 'var(--muted)';
  };
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '';
  const chk = (id: string) => !!(document.getElementById(id) as HTMLInputElement | null)?.checked;

  /* 未保存编辑保护：paint 默认只更新状态区与未编辑字段，已编辑（dirty）
     字段不回填——联调测试 / 同步等动作后的 refresh 不冲掉草稿（含 pToken）。
     只有首次进入与保存成功才整表回填并清 dirty。 */
  const dirty = new Set<string>();
  let partnerFilled = false;
  const markDirty = (e: Event) => {
    const id = (e.target as HTMLElement)?.id;
    if (id) dirty.add(id);
  };
  box.addEventListener('input', markDirty);
  box.addEventListener('change', markDirty);

  const paint = (d: any, opts?: { fillForm?: boolean }) => {
    const c = d.config || {};
    const st = c.status || {};
    const fill = opts?.fillForm ?? !partnerFilled;
    /* 保存成功后的整表回填才清 dirty；首次异步载入期间已敲入的编辑同样保留 */
    if (opts?.fillForm && partnerFilled) dirty.clear();
    const setVal = (id: string, v: string) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el && !dirty.has(id)) el.value = v;
    };
    const setChk = (id: string, v: boolean) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el && !dirty.has(id)) el.checked = v;
    };
    setVal('pBase', c.baseUrl || '');
    setVal('pToken', '');
    setVal('pRoots', (c.roots || []).join(', '));
    setVal('pProtocol', c.protocol || 'zerexa-noxc-v1');
    setVal('pName', c.partnerName || '');
    setVal('pConsole', c.consoleUrl || '');
    setVal('pEpQuota', c.endpoints?.quota || '');
    setVal('pEpRegister', c.endpoints?.register || '');
    setVal('pEpDelete', c.endpoints?.deleteDomain || '');
    setVal('pWhoisLookup', c.whoisLookup || '');
    setVal('pWhoisParam', c.whoisParam || 'domain');
    const wh = document.getElementById('pWhoisApiHint');
    if (wh) wh.textContent = c.openapiSyncedAt
      ? `已同步 OpenAPI（${new Date(c.openapiSyncedAt).toLocaleString()}）· ${c.openapiPathCount || 0} 个端点 · WHOIS：${c.whoisLookup || '未识别'}`
      : '尚未同步 OpenAPI：公开 WHOIS 端点为空时，查询会回退到 /api/noxc/domain 代查（仅限本站注册过的域名）';
    setVal('pNs', (c.nameservers || []).join(', '));
    setChk('pWhois', c.whoisPrivacy !== false);
    setChk('pEnabled', !!c.enabled);
    setChk('pDisplay', !!c.displayRoots);
    if (fill) partnerFilled = true;
    const tokenHint = document.getElementById('pTokenHint');
    if (tokenHint) tokenHint.textContent = c.tokenMasked
      ? '已保存：' + c.tokenMasked + '（留空 = 不修改）' : '尚未填写（留空 = 不修改）';
    const missing = (st.missing || []).join('、');
    setHint(st.visible
      ? '已显示可注册：' + (c.roots || []).join('、') + ' 出现在注册页与开放 API /roots'
      : st.ready ? '接口已就绪，但尚未显示可注册（勾「显示可注册」后保存）'
        : '尚未显示可注册 · 待完成：' + (missing || '联调测试'), !st.visible);
    const svc = document.getElementById('pSvcBox') as HTMLElement | null;
    if (svc && !(d.serviceAccount == null && svc.innerHTML.trim())) {
      const a = d.serviceAccount;
      svc.innerHTML = a
        ? '<div class="hint">服务账号 <span class="mono">#' + esc(String(a.userId)) + ' ' + esc(a.email)
          + '</span> · 配额不限量</div><div class="hint" style="margin-top:4px">专用 API key：'
          + '<code class="mono" style="word-break:break-all;user-select:all">' + esc(a.apiKey || '（点下方按钮重建）') + '</code>'
          + ' <button class="btn sm" id="pCopyKey" type="button">复制</button></div>'
          + '<div class="hint" style="margin-top:4px">对方调用：' + (d.inboundEndpoints || []).map((x: string) => '<span class="mono">' + esc(x) + '</span>').join('<br>') + '</div>'
        : '<div class="hint">尚未创建专用服务账号。点下方按钮一键生成无限配额账号 + 可复制 key。</div>';
      /* Z.101 · 多合作方专属账号：每个合作方一个独立 key，明文只在管理员后台可复制。
         懒开号由 GET /api/admin/partner 完成，站长打开这一页账号就备齐。 */
      const extra = (d.accounts || []).filter((x: any) => x.partnerId !== 'zerexa');
      if (svc && extra.length) {
        svc.innerHTML += '<div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)">'
          + '<div class="hint">合作方专属账号（key 互不通用，普通 open key 调合作接口会回 partnerKeyMismatch）</div>'
          + extra.map((x: any) => '<div class="hint" style="margin-top:6px"><b>' + esc(x.displayName || x.partnerId)
            + '</b> <span class="mono">#' + esc(String(x.userId)) + '</span> · 配额不限量 · 积分预充'
            + (x.points?.unlimited ? '（无限）' : '') + ' · nlOnly 豁免 · NS 委派放行'
            + '<br><code class="mono" style="word-break:break-all;user-select:all">' + esc(x.apiKey || '')
            + '</code> <button class="btn sm" type="button" data-copy-partner="' + esc(x.partnerId) + '">复制</button></div>').join('')
          + '<div class="hint" style="margin-top:6px"><button class="btn sm" id="pSvcLezi" type="button">重建乐子Domain 专属账号 / key</button></div>'
          + '</div>';
        Array.from(svc.querySelectorAll<HTMLElement>('[data-copy-partner]')).forEach((btn) => {
          btn.onclick = async () => {
            const x = extra.find((y: any) => y.partnerId === btn.getAttribute('data-copy-partner'));
            try { await navigator.clipboard.writeText(x?.apiKey || ''); settingsFeedback('已复制 ' + (x?.partnerId || '') + ' 专属 API key'); }
            catch { settingsFeedback('复制失败，请手动选中', 'err'); }
          };
        });
        const lezi = document.getElementById('pSvcLezi');
        if (lezi) (lezi as HTMLElement).onclick = () => busy(lezi, async () => {
          try {
            await api.post('/api/admin/partner/service-account', { partnerId: 'lezidomains' });
            settingsFeedback('乐子Domain 专属账号已就绪，key 已可复制');
          } catch (e: any) { settingsFeedback(e?.message || '创建失败', 'err'); }
          await refresh();
        });
      }
      const cp = document.getElementById('pCopyKey');
      if (cp) cp.onclick = async () => {
        try { await navigator.clipboard.writeText(a.apiKey); settingsFeedback('已复制专用 API key'); }
        catch { settingsFeedback('复制失败，请手动选中', 'err'); }
      };
    }
  };

  let partnerSeq = 0;
  const refresh = async () => {
    const seq = ++partnerSeq;
    try {
      const d = await api.get('/api/admin/partner');
      if (seq === partnerSeq) paint(d);
    } catch (e: any) { if (seq === partnerSeq) setHint('读取配置失败：' + (e?.message || e), true); }
  };

  const saveBtn = document.getElementById('pSave');
  if (saveBtn) saveBtn.onclick = () => busy(saveBtn, async () => {
    try {
      const r = await api.post('/api/admin/partner/config', {
        enabled: chk('pEnabled'),
        baseUrl: val('pBase'),
        token: val('pToken'),
        protocol: val('pProtocol'),
        roots: val('pRoots'),
        nameservers: val('pNs'),
        whoisPrivacy: chk('pWhois'),
        partnerName: val('pName'),
        consoleUrl: val('pConsole'),
        endpoints: {
          quota: val('pEpQuota'), register: val('pEpRegister'), deleteDomain: val('pEpDelete'),
        },
        whoisLookup: val('pWhoisLookup'), whoisParam: val('pWhoisParam'),
        partnerNlPrices: val('pRootPrices'),
        rootKinds: (window as any).__partnerRootKinds || {},
        displayRoots: chk('pDisplay'),
      });
      settingsFeedback('已保存。接口字段变更会清空联调结论，请重新点「联调测试」。');
      paint({ config: r.config, serviceAccount: null }, { fillForm: true });
      await refresh();
    } catch (e: any) { settingsFeedback(e?.message || '保存失败', 'err'); }
  });

  const openapiBtn = document.getElementById('pOpenapi');
  if (openapiBtn) openapiBtn.onclick = () => busy(openapiBtn, async () => {
    setHint('正在从对方 /openapi.json 同步规范…（Worker 直接读取，不需要我这边能访问）');
    try {
      const r = await api.post('/api/admin/partner/openapi', {});
      settingsFeedback(r.message || 'OpenAPI 同步完成');
      paint({ config: r.config, serviceAccount: null });
    } catch (e: any) { settingsFeedback(e?.message || '同步失败', 'err'); }
    await refresh();
  });

  const testBtn = document.getElementById('pTest');
  if (testBtn) testBtn.onclick = () => busy(testBtn, async () => {
    setHint('联调测试中…（只查后缀与可用性，不真注册）');
    try {
      const r = await api.post('/api/admin/partner/test', {});
      settingsFeedback(r.message || '联调通过');
    } catch (e: any) { settingsFeedback(e?.message || '联调失败', 'err'); }
    await refresh();
  });

  const visBtn = document.getElementById('pVisible');
  if (visBtn) visBtn.onclick = () => busy(visBtn, async () => {
    const want = chk('pDisplay');
    try {
      await api.post('/api/admin/partner/visibility', { visible: want });
      settingsFeedback(want ? '已显示：fj.kg / awa.bz 现在可注册' : '已隐藏：两个合作后缀立即从注册页消失');
    } catch (e: any) { settingsFeedback(e?.message || '操作失败', 'err'); }
    /* 显示开关以服务端结果为准（失败时勾选态回退），其余草稿保留 */
    dirty.delete('pDisplay');
    await refresh();
  });

  const svcBtn = document.getElementById('pSvc');
  if (svcBtn) svcBtn.onclick = () => busy(svcBtn, async () => {
    try {
      await api.post('/api/admin/partner/service-account', {});
      settingsFeedback('专用服务账号已就绪，key 已可复制');
    } catch (e: any) { settingsFeedback(e?.message || '创建失败', 'err'); }
    await refresh();
  });

  /* ── 从 Zerexa 加载可注册后缀 → 勾选 → 写回 roots 并保存 ──
     GET /api/domains 是对方公开端点，不需要 token；只拉取不自动开放，
     是否让用户注册完全由站长勾选决定。 */
  let loadedRoots: any[] = [];
  let partnerNlPrice = 50; /* 服务端下发的合作后缀当前统一价 */
  const KIND_LABEL: Record<string, string> = {
    web3: 'Web3', handshake: 'Handshake', psl: 'PSL',
    third: '第三方', dns: 'DNS',
  };
  const rootsList = document.getElementById('pRootsList') as HTMLElement | null;
  const rootsFetchBtn = document.getElementById('pRootsFetch');
  if (rootsFetchBtn) rootsFetchBtn.onclick = () => busy(rootsFetchBtn, async () => {
    setHint('正在从 Zerexa 拉取可注册后缀清单…');
    try {
      const r: any = await api.post('/api/admin/partner/roots', {});
      loadedRoots = Array.isArray(r.roots) ? r.roots : [];
      const configured: string[] = (Array.isArray(r.configured) ? r.configured : []).map(String);
      const prices: Record<string, number> = r.prices && typeof r.prices === 'object' ? r.prices : {};
      const defPrice = Number(r.defaultPrice) || 50;
      partnerNlPrice = Number(r.scheduled?.price) || defPrice;
      const sch = r.scheduled || {};
      const priceHint = document.getElementById('pPriceHint');
      if (priceHint) {
        const endTxt = sch.endsAtIso ? new Date(sch.endsAtIso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '12/31';
        priceHint.innerHTML = sch.phase === 'promo'
          ? '<b>限时统一 ' + esc(String(sch.price)) + ' NL / 个</b> · ' + esc(endTxt)
            + '（北京时间）起恢复 <b>' + esc(String(sch.regularPrice)) + ' NL / 个</b>，到点自动切换'
          : '<b>当前统一 ' + esc(String(sch.price)) + ' NL / 个</b>（限时活动已结束；促销价为 '
            + esc(String(sch.promoPrice)) + ' NL / 个）';
      }
      (window as any).__partnerRootKinds = r.kinds && typeof r.kinds === 'object' ? r.kinds : {};
      if (rootsList) {
        rootsList.innerHTML = loadedRoots.length
          ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px;margin-top:4px">'
            + loadedRoots.map((x: any) => {
              const d = String(x.domain || '');
              const on = configured.indexOf(d) >= 0;
              const kind = String(x.kind || 'dns');
              /* ★ 对方把本站自有后缀单方面上架到 /api/domains：明确标出并禁选 */
              const ownRoot = !!x.ownRoot;
              const badge = ownRoot
                ? '<span class="badge danger" style="font-size:9px;margin-left:4px">本站自有 · 不可上架</span>'
                : (kind !== 'dns'
                  ? '<span class="badge inf" style="font-size:9px;margin-left:4px">' + esc(KIND_LABEL[kind] || kind) + '</span>' : '');
              const price = Object.prototype.hasOwnProperty.call(prices, d) ? Number(prices[d]) : defPrice;
              return '<div style="padding:7px 8px;border:1px solid var(--line);border-radius:8px;font-size:12px">'
                + '<label style="display:flex;align-items:center;gap:6px;cursor:' + (ownRoot ? 'not-allowed' : 'pointer') + '">'
                + '<input type="checkbox" class="p-root-pick" value="' + esc(d) + '"' + (ownRoot ? ' disabled' : (on ? ' checked' : '')) + '>'
                + '<span class="mono">' + esc(d) + '</span>' + badge + '</label>'
                + '<div style="display:flex;align-items:center;gap:5px;margin-top:6px">'
                + '<span class="dim" style="font-size:10.5px">NL / 个</span>'
                + '<input type="number" min="0" max="1000000" class="p-root-price" data-root="' + esc(d) + '"'
                + (ownRoot ? ' disabled' : '')
                + ' value="' + esc(String(price)) + '" style="flex:1;min-width:60px;padding:3px 6px;font-size:11px">'
                + '</div></div>';
            }).join('') + '</div>'
          : '<div class="dim">对方没有返回可注册后缀。</div>';
      }
      const ownN = Array.isArray(r.ownRoots) ? r.ownRoots.length : 0;
      setHint((r.message || '后缀清单已加载')
        + (ownN ? `；⚠ 对方单方面上架了 ${ownN} 个本站自有后缀，已禁用勾选` : ''), !!ownN);
    } catch (e: any) { setHint(e?.message || '加载后缀失败', true); }
  });

  const rootsApplyBtn = document.getElementById('pRootsApply');
  if (rootsApplyBtn) rootsApplyBtn.onclick = () => {
    const checked = Array.from(document.querySelectorAll('#pRootsList .p-root-pick'))
      .filter((x: any) => x.checked && !x.disabled) as HTMLInputElement[];
    if (!checked.length) return settingsFeedback('至少勾选一个合作后缀', 'err');
    const picked = checked.map((x) => String(x.value));
    const priceInputs = Array.from(document.querySelectorAll('#pRootsList .p-root-price')) as HTMLInputElement[];
    const priceMap: Record<string, number> = {};
    priceInputs.forEach((el) => {
      const n = Number(el.value);
      if (Number.isInteger(n) && n >= 0) priceMap[String(el.dataset.root || '')] = n;
    });
    /* 只提交勾选了的后缀价格；未勾选的不写进定价表，避免残留白名单 */
    const priceStr = picked.map((d) => d + '=' + (priceMap[d] ?? partnerNlPrice)).join(',');
    const hidden = document.getElementById('pRootPrices') as HTMLInputElement | null;
    if (hidden) hidden.value = priceStr;
    const input = document.getElementById('pRoots') as HTMLInputElement | null;
    if (input) { input.value = picked.join(', '); dirty.add('pRoots'); }
    if (saveBtn) (saveBtn as HTMLElement).click();
  };

  await refresh();
}

export async function mountAdmin(_root: HTMLElement | null): Promise<void> {
  
  let tab = 'pending';
  
  /* ── 多备用网址 OAuth：每个域名一套 Client ID / Secret / 回调地址 ──
     模板里渲染已有组（Secret 只显示掩码），保存时把整张表回传服务端，
     留空的 Secret 由服务端按 host+clientId 找回旧值，绝不下发明文。 */
  function oauthProfileRow(p: any, path: string): string {
    const host = esc(p?.host || '');
    const cid = esc(p?.clientId || '');
    const cb = 'https://' + (p?.host || '<域名>') + path;
    const secHint = p?.secretSet
      ? '已配置 ' + esc(p.secretMasked || '') + '（留空不修改）'
      : 'Client Secret';
    return '<div data-oauth-row style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;padding:8px;border:1px solid var(--line);border-radius:10px">'
      + '<input class="oauth-host" type="text" autocomplete="off" placeholder="备用网址域名，如 nic.299282.xyz" style="flex:2;min-width:180px" value="' + host + '">'
      + '<input class="oauth-cid" type="text" autocomplete="off" placeholder="Client ID" style="flex:2;min-width:150px" value="' + cid + '">'
      + '<input class="oauth-sec" type="password" autocomplete="new-password" placeholder="' + secHint + '" style="flex:1;min-width:130px">'
      + '<div class="dim mono oauth-cb" style="font-size:11px;flex-basis:100%;word-break:break-all">回调 ' + esc(cb) + '</div>'
      + '<button type="button" class="btn sm danger oauth-del" style="margin-left:auto">删除</button>'
      + '</div>';
  }

  function bindOAuthProfileBox(boxId: string, path: string): void {
    const box = document.getElementById(boxId);
    if (!box) return;
    const sync = () => {
      box.querySelectorAll('[data-oauth-row]').forEach((row: any) => {
        const h = String(row.querySelector('.oauth-host')?.value || '').trim().toLowerCase();
        const cb = row.querySelector('.oauth-cb');
        if (cb) cb.textContent = '回调 https://' + (h || '<域名>') + path;
      });
    };
    box.addEventListener('input', (e: any) => {
      if (e.target?.classList?.contains('oauth-host')) sync();
    });
    box.addEventListener('click', (e: any) => {
      const del = e.target?.closest?.('.oauth-del');
      if (del) { del.closest('[data-oauth-row]')?.remove(); sync(); }
    });
    const add = document.getElementById(boxId.replace('Box', 'Add'));
    if (add) (add as HTMLElement).onclick = () => {
      box.insertAdjacentHTML('beforeend', oauthProfileRow({}, path));
      sync();
    };
    sync();
  }

  function collectOAuthProfiles(boxId: string): any[] {
    const box = document.getElementById(boxId);
    if (!box) return [];
    return Array.from(box.querySelectorAll('[data-oauth-row]')).map((row: any) => ({
      host: String(row.querySelector('.oauth-host')?.value || '').trim(),
      clientId: String(row.querySelector('.oauth-cid')?.value || '').trim(),
      clientSecret: String(row.querySelector('.oauth-sec')?.value || '').trim(),
      redirectUri: '',
    }));
  }

  const HEADS = {
    pending: ['域名', '申请人', '用途', '时间', '操作'],
    subs: ['域名', '申请人', '状态', '记录', '时间', '操作'],
    users: ['邮箱', '角色', '状态', '配额', '域名数', '操作'],
    locks: ['记录名', '类型', '发起人', '锁定时间', '操作'],
    settings: ['站点品牌', '值'],
    partner: ['合作方接入 · Zerexa', '配置'],
    backup: ['数据备份', '导出 / 重新汇入'],
    datastore: ['数据存储', 'D1 / Supabase · CSV 汇出汇入'],
    combined: ['行类型', '域名 / 邮箱', '状态', '角色', '配额', '所属邮箱', '时间'],
    ips: ['IP', '账号数', '邮箱', '最近注册', '状态', '操作'],
    emailreq: ['邮箱', '理由 / 联系方式', '状态', '时间', '操作'],
    quotareq: ['申请人', '当前配额', '已用域名', '申请理由', '状态', '时间', '操作'],
    ads: ['广告', '投放者', '状态', '到期', '操作'],
    audit: ['时间', '用户', '动作', '对象', '详情'],
  };
  
  
  /* 根域名选择器（Spaceship / AnyNS）共用焦点陷阱 release */
  let pickerRelease: ((opts?: { restoreFocus?: boolean }) => void) | null = null;
  const pickerClose = (mask: HTMLElement) => () => {
    if (pickerRelease) pickerRelease();
    pickerRelease = null;
    mask.remove();
  };
  const pickerError = (mask: HTMLElement, msg: string) => {
    let el = mask.querySelector('[data-picker-error]') as HTMLElement | null;
    if (!el) {
      el = document.createElement('div');
      el.className = 'alert danger';
      el.setAttribute('data-picker-error', '1');
      el.setAttribute('role', 'alert');
      el.style.margin = '0 20px 12px';
      mask.firstElementChild?.appendChild(el);
    }
    el.textContent = msg;
  };

  /* ---------- Spaceship 域名选择弹窗 ----------
     拉取后不直接添加，先把账号下所有域名列出来让管理员勾选，
     并可顺手填 Cloudflare Zone ID（做 DNS 解析时需要）。 */
  function openSpaceshipPicker(items, showRoots) {
    let mask = document.getElementById('spMask');
    if (mask) { if (pickerRelease) pickerRelease({ restoreFocus: false }); pickerRelease = null; mask.remove(); }
    mask = document.createElement('div');
    mask.id = 'spMask';
    mask.style.cssText = 'position:fixed;inset:0;z-index:200;background:rgba(20,28,50,.45);display:grid;place-items:center;padding:16px';
    const rows = items.map((it, i) => `
      <label class="sp-row" style="display:flex;align-items:center;gap:10px;padding:10px 4px;border-bottom:1px solid var(--line);cursor:${it.alreadyAdded ? 'default' : 'pointer'}">
        <input type="checkbox" class="sp-chk" data-i="${i}" ${it.alreadyAdded ? 'disabled' : ''} style="width:16px;height:16px;flex-shrink:0">
        <span style="flex:1;min-width:0">
          <b class="mono">${esc(it.domain)}</b>
          ${it.alreadyAdded ? '<span class="badge ok" style="margin-left:8px">已添加</span>' : ''}
          <div class="hint" style="margin-top:2px">${it.expirationDate ? '到期 ' + esc(String(it.expirationDate).slice(0, 10)) : 'Spaceship 账号域名'}${it.hasZone ? ' · 已配 Zone' : ''}</div>
        </span>
        ${it.alreadyAdded ? '' : `<input class="input sp-zone" data-i="${i}" placeholder="CF Zone ID（可选）" style="width:170px;padding:6px 9px;font-size:12px">`}
      </label>`).join('');
    mask.innerHTML = `
      <div role="dialog" aria-modal="true" aria-label="从 Spaceship 添加根域名" style="background:#fff;border-radius:10px;width:min(640px,96vw);max-height:86vh;display:flex;flex-direction:column;box-shadow:0 18px 50px rgba(20,28,50,.25);overflow:hidden">
        <div style="padding:16px 20px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px">
          <b style="font-size:16px">从 Spaceship 添加根域名</b>
          <span class="dim" style="margin-left:auto;font-size:12px">共 ${items.length} 个</span>
        </div>
        <div style="padding:6px 20px;overflow-y:auto;flex:1">
          ${items.length ? rows : '<div class="empty" style="padding:40px 0">账号下没有域名</div>'}
          <div class="hint" style="padding:12px 4px">勾选后即为本站可用根域名。若要用 Cloudflare 做 DNS 解析，请把该域名 NS 指向 Cloudflare 并填入对应 Zone ID（也可稍后在环境变量配置）。</div>
        </div>
        <div style="padding:14px 20px;border-top:1px solid var(--line);display:flex;justify-content:flex-end;gap:10px">
          <button class="btn" id="spCancel">取消</button>
          <button class="btn primary" id="spAdd">添加选中</button>
        </div>
      </div>`;
    document.body.appendChild(mask);

    const close = pickerClose(mask);
    pickerRelease = trapModal(mask.firstElementChild as HTMLElement, { onEscape: close });
    onCleanup(() => { if (document.getElementById('spMask') === mask) close(); });
    mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
    document.getElementById('spCancel').onclick = close;
    document.getElementById('spAdd').onclick = () => busy(document.getElementById('spAdd'), async () => {
      const picked = [];
      mask.querySelectorAll('.sp-chk:checked').forEach((cb) => {
        const i = Number(cb.dataset.i);
        const z = mask.querySelector('.sp-zone[data-i="' + i + '"]');
        picked.push({ domain: items[i].domain, zoneId: z ? z.value.trim() : '' });
      });
      if (!picked.length) return pickerError(mask, '请先勾选要添加的域名');
      const btn = document.getElementById('spAdd');
      btn.textContent = '添加中…';
      try {
        const r = await api.post('/api/admin/spaceship/add', { domains: picked });
        if (showRoots) showRoots(r.rootDomains);
        close();
        settingsFeedback('已添加：' + r.added.join('、') + (r.skipped.length ? '（跳过已存在 ' + r.skipped.length + ' 个）' : ''));
      } catch (e) {
        btn.textContent = '添加选中';
        pickerError(mask, e.message);
      }
    }, [document.getElementById('spCancel')]);
  }
  
  /* ---------- AnyNS 解析区域选择弹窗 ----------
     拉取回来的是「解析区域」而不是注册商域名，自带数字 Zone ID。
     已存在的根域名照样可勾选：勾选后会把它的 DNS 后端切换成 AnyNS
     （截图里 meoy.top 显示 CLOUDFLARE DNS 的场景就是这么切过来的）。 */
  function openAnynsPicker(items, showRoots, renderRoots) {
    let mask = document.getElementById('anMask');
    if (mask) { if (pickerRelease) pickerRelease({ restoreFocus: false }); pickerRelease = null; mask.remove(); }
    mask = document.createElement('div');
    mask.id = 'anMask';
    mask.style.cssText = 'position:fixed;inset:0;z-index:200;background:rgba(20,28,50,.45);display:grid;place-items:center;padding:16px';
    const rows = items.map((it, i) => `
      <label class="an-row" style="display:flex;align-items:center;gap:10px;padding:10px 4px;border-bottom:1px solid var(--line);cursor:pointer">
        <input type="checkbox" class="an-chk" data-i="${i}" style="width:16px;height:16px;flex-shrink:0">
        <span style="flex:1;min-width:0">
          <b class="mono">${esc(it.domain)}</b>
          <span class="badge" style="margin-left:8px">Zone #${esc(it.zoneId)}</span>
          ${it.alreadyAdded ? '<span class="badge ok" style="margin-left:6px">已添加 · 勾选后切换为 AnyNS</span>' : ''}
          <div class="hint" style="margin-top:2px">NS：${esc((it.ns || []).join(' / '))}${it.hasCfZone ? ' · 本站已配 Cloudflare Zone（切换后不再使用）' : ''}</div>
        </span>
      </label>`).join('');
    mask.innerHTML = `
      <div role="dialog" aria-modal="true" aria-label="从 AnyNS 添加根域名" style="background:#fff;border-radius:10px;width:min(640px,96vw);max-height:86vh;display:flex;flex-direction:column;box-shadow:0 18px 50px rgba(20,28,50,.25);overflow:hidden">
        <div style="padding:16px 20px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px">
          <b style="font-size:16px">从 AnyNS 添加根域名</b>
          <span class="dim" style="margin-left:auto;font-size:12px">共 ${items.length} 个解析区域</span>
        </div>
        <div style="padding:6px 20px;overflow-y:auto;flex:1">
          ${items.length ? rows : '<div class="empty" style="padding:40px 0">该令牌下没有解析区域，请先到 anyns.io 面板添加域名</div>'}
          <div class="hint" style="padding:12px 4px">勾选后：未登记的根域名会被添加，已登记的根域名会把 DNS 写入后端切换为 <b>AnyNS</b>。Zone ID 自动保存。同时需将该域名的 NS 指向 AnyNS 提供的服务器。</div>
        </div>
        <div style="padding:14px 20px;border-top:1px solid var(--line);display:flex;justify-content:flex-end;gap:10px">
          <button class="btn" id="anCancel">取消</button>
          <button class="btn primary" id="anAdd">添加选中 / 切换为 AnyNS</button>
        </div>
      </div>`;
    document.body.appendChild(mask);
    const close = pickerClose(mask);
    pickerRelease = trapModal(mask.firstElementChild as HTMLElement, { onEscape: close });
    onCleanup(() => { if (document.getElementById('anMask') === mask) close(); });
    mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
    document.getElementById('anCancel').onclick = close;
    document.getElementById('anAdd').onclick = () => busy(document.getElementById('anAdd'), async () => {
      const picked = [];
      mask.querySelectorAll('.an-chk:checked').forEach((cb) => {
        const i = Number(cb.dataset.i);
        picked.push({ domain: items[i].domain, zoneId: items[i].zoneId });
      });
      if (!picked.length) return pickerError(mask, '请先勾选要添加的域名');
      const btn = document.getElementById('anAdd');
      btn.textContent = '处理中…';
      try {
        const r = await api.post('/api/admin/anyns/add', { domains: picked });
        const parts = [];
        if (r.added && r.added.length) parts.push('已添加 ' + r.added.join('、'));
        if (r.switched && r.switched.length) parts.push('已切换为 AnyNS ' + r.switched.join('、'));
        if (r.invalid && r.invalid.length) parts.push('跳过 ' + r.invalid.join('、'));
        if (showRoots) showRoots(r.rootDomains);
        if (renderRoots) renderRoots();
        close();
        settingsFeedback(parts.join('；') || '已完成');
      } catch (e) {
        btn.textContent = '添加选中 / 切换为 AnyNS';
        pickerError(mask, e.message);
      }
    }, [document.getElementById('anCancel')]);
  }


  /* ══════════════════════════════════════════════════════════════════
     Z.119 · 后台所有列表统一「每页 50 条」
     站长口径：「600 多个人一次看太多了，分成 50 个每一列，其他列表也是」。
     服务端支持 ?limit=&offset= 的端点走真分页（total / hasMore 来自服务端）；
     少数不支持的端点（配额申请、广告、订单、合作方配置等）由这里按同一
     页码客户端切片兜底 —— 12 个 tab 表现完全一致，绝不一次铺 600 多行。
     只包住 load() 里的主列表请求，写操作后的 load() 会保持当前页码。
     ══════════════════════════════════════════════════════════════════ */
  const ADMIN_PAGE_SIZE = 50;
  let adminPage = 0;

  function renderAdminPager(st: any) {
    const host = document.querySelector('.tablewrap');
    if (!host) return;
    document.getElementById('adminPager')?.remove();
    if (!st || st.pages <= 1) return;
    const cur = adminPage;
    const win: number[] = [];
    const from = Math.max(0, Math.min(cur - 3, st.pages - 7));
    for (let i = from; i < Math.min(st.pages, from + 7); i++) win.push(i);
    const btn = (label: string, pg: number, on: boolean, dis = false) =>
      `<button class="pg-btn${on ? ' on' : ''}" data-pg="${pg}"${dis ? ' disabled' : ''}>${label}</button>`;
    const el = document.createElement('div');
    el.id = 'adminPager';
    el.className = 'admin-pager';
    el.innerHTML = `<span class="pg-info">共 ${st.total} 条 · 每页 ${ADMIN_PAGE_SIZE} 条 · 第 ${cur + 1}/${st.pages} 页</span>`
      + `<span class="pg-btns">`
      + btn('首页', 0, false, cur === 0) + btn('上一页', cur - 1, false, cur === 0)
      + win.map((i) => btn(String(i + 1), i, i === cur)).join('')
      + btn('下一页', cur + 1, false, cur >= st.pages - 1)
      + btn('末页', st.pages - 1, false, cur >= st.pages - 1)
      + `</span>`;
    host.insertAdjacentElement('afterend', el);
    el.querySelectorAll('[data-pg]').forEach((b: any) => {
      b.onclick = () => { adminPage = Number(b.dataset.pg); load(); };
    });
  }

  async function adminList(path: string, stale?: () => boolean): Promise<any> {
    const offset = adminPage * ADMIN_PAGE_SIZE;
    const sep = path.includes('?') ? '&' : '?';
    const d: any = await api.get(path + sep + 'limit=' + ADMIN_PAGE_SIZE + '&offset=' + offset);
    /* 快速切 tab 时旧请求迟到：不渲染分页器，调用方随即按序号丢弃整页 */
    if (stale && stale()) return { ...d, items: [] };
    const items = Array.isArray(d.items) ? d.items : [];
    /* 只有服务端明确回了 total / hasMore 才算真分页：/ips 的 limit 是
       「每 IP 最大账号数」配置，不能拿来当分页标志。 */
    const serverPaged = Number.isFinite(d.total) || typeof d.hasMore === 'boolean';
    const rawTotal = Number.isFinite(d.total) ? d.total
      : serverPaged ? offset + items.length + (d.hasMore ? 1 : 0)
        : items.length;
    const total = Math.max(rawTotal, offset + items.length);
    const hasMore = serverPaged
      ? (typeof d.hasMore === 'boolean' ? d.hasMore : offset + items.length < total)
      : offset + ADMIN_PAGE_SIZE < total;
    const pages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
    /* 写操作后数据变少：不留在一个空页上 */
    if (adminPage > pages - 1) adminPage = pages - 1;
    renderAdminPager({ total, pages, hasMore });
    const take = (a: any[]) => serverPaged
      ? a.slice(0, ADMIN_PAGE_SIZE)
      : a.slice(adminPage * ADMIN_PAGE_SIZE, (adminPage + 1) * ADMIN_PAGE_SIZE);
    return {
      ...d,
      items: take(items),
      allowlist: Array.isArray(d.allowlist) ? take(d.allowlist) : d.allowlist,
    };
  }

  /* load 序号守卫：入口快照 tab，快速切 tab 时旧 load 的迟到响应
     不许覆盖新 tab 的表头 / 表体 / 分页器。 */
  let loadSeq = 0;
  async function load() {
    const seq = ++loadSeq;
    const curTab = tab;
    const stale = () => seq !== loadSeq || tab !== curTab;
    document.getElementById('adminPager')?.remove();
    const s = await api.get('/api/admin/stats');
    if (stale()) return;
    document.getElementById('stats').innerHTML = [
      ['用户', s.users], ['已开通域名', s.subdomains], ['待审核', s.pending], ['DNS 记录', s.records], ['验证锁定', s.locked],
    ].map(([l, v]) => `<div class="stat"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('')
     + `<div class="stat"><div class="v" style="font-size:13px;font-family:var(--mono)">${esc(s.rootDomain)}</div><div class="l">根域名${s.mock ? ' · MOCK' : ''}</div></div>`;
    document.getElementById('envTip').textContent = s.mock
      ? '当前为 MOCK 模式：DNS 记录只写入内存，不会真正调用 Cloudflare。'
      : 'DNS 记录按各根域名配置的后端实时同步（Cloudflare / Spaceship）。';
  
    document.getElementById('thead').innerHTML = '<tr>' + HEADS[tab].map((h) => `<th>${h}</th>`).join('') + '</tr>';
    const tb = document.getElementById('tbody');
  
    if (tab === 'pending' || tab === 'subs') {
      const d = await adminList('/api/admin/subdomains' + (tab === 'pending' ? '?status=pending' : ''), stale);
      if (stale()) return;
      if (!d.items.length) return tb.innerHTML = `<tr><td colspan="6" class="empty">暂无数据</td></tr>`;
      tb.innerHTML = d.items.map((s) => `
        <tr>
          <td><span class="fqdn">${esc(s.fqdn)}</span>${s.reason ? `<div class="hint">${esc(s.reason)}</div>` : ''}</td>
          <td class="mono" style="color:var(--muted)">${esc(s.owner_email)}</td>
          ${tab === 'pending' ? `<td>${esc(s.note || '-')}</td>` : `<td>${statusBadge(s.status)}</td><td>${s.record_count}</td>`}
          <td class="nowrap" style="color:var(--muted)">${fmtTime(s.created_at)}</td>
          <td class="right nowrap">
            ${s.status !== 'approved' ? `<button class="btn sm ok" data-act="approve" data-id="${s.id}">通过</button>` : ''}
            ${s.status !== 'rejected' ? `<button class="btn sm" data-act="reject" data-id="${s.id}">驳回</button>` : ''}
            ${s.status === 'approved' ? `<button class="btn sm danger" data-act="suspend" data-id="${s.id}">停用</button>` : ''}
            ${s.status === 'suspended' ? `<button class="btn sm ok" data-act="restore" data-id="${s.id}">恢复</button>` : ''}
            <button class="btn sm" onclick="location.href='/domain?id=${s.id}'">记录</button>
            <button class="btn sm danger" data-act="del" data-id="${s.id}">删除</button>
          </td>
        </tr>`).join('');
      bindSubActions(tb);
    }
  
    /* ★ 无限配额申请：用户在前台提交，站长在这里看 / 批准 / 驳回。
       批准 = users.quota 置 -1（与「配额/角色」里手填 -1 同一语义），
       此后该账号网页注册与开放 API 注册都不再受数量上限约束。 */
    if (tab === 'quotareq') {
      const d = await adminList('/api/admin/quota-requests', stale);
      if (stale()) return;
      if (!d.items.length) return tb.innerHTML = '<tr><td colspan="7" class="empty">还没有配额申请</td></tr>';
      const badge = (x) => x.status === 'pending'
        ? '<span class="badge">待审核</span>'
        : x.status === 'approved'
          ? '<span class="badge inf">已批准 · ∞ 不限</span>'
          : '<span class="badge danger">已驳回</span>';
      tb.innerHTML = d.items.map((x) => `
        <tr>
          <td class="mono">${esc(x.email || ('#' + x.userId))}</td>
          <td>${x.quotaUnlimited || x.quota < 0 ? '<span class="badge inf">∞ 不限</span>' : esc(String(x.quota))}</td>
          <td class="mono">${x.used ?? 0}</td>
          <td>${esc(x.reason || '-')}${x.reviewNote ? `<div class="hint">站长备注：${esc(x.reviewNote)}</div>` : ''}</td>
          <td>${badge(x)}</td>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(x.createdAt)}</td>
          <td class="right nowrap">
            ${x.status === 'pending'
              ? `<button class="btn sm ok" data-qr-approve="${x.id}" data-email="${esc(x.email)}">批准</button>
                 <button class="btn sm danger" data-qr-reject="${x.id}" data-email="${esc(x.email)}">驳回</button>`
              : '<span class="dim">已处理</span>'}
          </td>
        </tr>`).join('');
      tb.querySelectorAll('[data-qr-approve]').forEach((b) => b.onclick = () => {
        openModal('批准无限配额 · ' + b.dataset.email, `
          <div class="alert">批准后会立刻把该用户的配额改为 <b>-1（不限量）</b>：
          他透过 API key 在第三方站点注册的域名、以及网页注册，都不再受数量上限约束，
          但积分、审核、暂停开关等规则照旧。</div>
          <div class="field"><label>备注（选填，会显示给用户）</label><input id="qrNote" placeholder="如：合作站点，已核实用途"></div>
          <div class="row end"><button class="btn" onclick="closeModal()">取消</button><button class="btn primary" id="qrOk">确认批准</button></div>`);
        const qrOkBtn = document.getElementById('qrOk');
        qrOkBtn.onclick = () => modalBusy(qrOkBtn, async () => {
          try {
            await api.post('/api/admin/quota-requests/' + b.dataset.qrApprove + '/approve',
              { note: document.getElementById('qrNote')?.value || '' });
            closeModal(); settingsFeedback('已批准，配额改为不限量'); load();
          } catch (e) { modalError(e.message); }
        });
      });
      tb.querySelectorAll('[data-qr-reject]').forEach((b) => b.onclick = () => {
        openModal('驳回申请 · ' + b.dataset.email, `
          <div class="field"><label>驳回理由（会显示给用户）</label><input id="qrNote" placeholder="如：请先说明预计域名数量"></div>
          <div class="row end"><button class="btn" onclick="closeModal()">取消</button><button class="btn danger" id="qrOk">确认驳回</button></div>`);
        const qrOkBtn = document.getElementById('qrOk');
        qrOkBtn.onclick = () => modalBusy(qrOkBtn, async () => {
          try {
            await api.post('/api/admin/quota-requests/' + b.dataset.qrReject + '/reject',
              { note: document.getElementById('qrNote')?.value || '' });
            closeModal(); settingsFeedback('已驳回'); load();
          } catch (e) { modalError(e.message); }
        });
      });
    }

    if (tab === 'users') {
      const d = await adminList('/api/admin/users', stale);
      if (stale()) return;
      tb.innerHTML = d.items.map((u) => `
        <tr>
          <td class="mono">${esc(u.email)}</td>
          <td>${u.role === 'admin' ? '<span class="badge type">admin</span>' : '<span class="badge">user</span>'}</td>
          <td>${u.status === 'banned' ? `<span class="badge danger">已封禁</span><div class="hint">${esc(u.ban_reason || '')}</div>` : '<span class="badge ok">正常</span>'}</td>
          <td>${u.quotaUnlimited ? '<span class="badge inf">∞ 不限</span>' : u.quota}</td>
          <td>${u.sub_count}</td>
          <td class="right nowrap">
            <button class="btn sm" data-quota="${u.id}" data-email="${esc(u.email)}" data-q="${u.quota}" data-role="${u.role}">配额/角色</button>
            ${u.status === 'banned'
              ? `<button class="btn sm ok" data-unban="${u.id}">解封</button>`
              : `<button class="btn sm danger" data-ban="${u.id}" data-email="${esc(u.email)}">封禁</button>`}
          </td>
        </tr>`).join('');
      tb.querySelectorAll('[data-quota]').forEach((b) => b.onclick = () => {
        openModal('调整 ' + b.dataset.email, `
          <div class="field"><label>子域名配额</label><input id="q" type="number" value="${b.dataset.q}"><div class="hint">该用户可单独设置额度；-1 表示不限量，管理员始终不限。</div></div>
          <div class="field"><label>角色</label><select id="r"><option value="user" ${b.dataset.role === 'user' ? 'selected' : ''}>user</option><option value="admin" ${b.dataset.role === 'admin' ? 'selected' : ''}>admin</option></select></div>
          <div class="field"><button class="btn sm" type="button" id="qUseDefault">填入全局默认</button> <span class="dim" id="qDefaultHint"></span></div>
          <div class="row end"><button class="btn" onclick="closeModal()">取消</button><button class="btn primary" id="ok">保存</button></div>`);
        const qDefBtn = document.getElementById('qUseDefault');
        qDefBtn.onclick = () => busy(qDefBtn, async () => {
          try {
            const s = await api.get('/api/admin/settings');
            const q = s.items?.default_quota ?? 5;
            document.getElementById('q').value = q;
            document.getElementById('qDefaultHint').textContent = String(q);
          } catch (e) { modalError(e.message); }
        });
        const okBtn = document.getElementById('ok');
        okBtn.onclick = () => modalBusy(okBtn, async () => {
          try { await api.post('/api/admin/users/' + b.dataset.quota + '/quota', { quota: Number(document.getElementById('q').value), role: document.getElementById('r').value }); closeModal(); settingsFeedback('已保存'); load(); }
          catch (e) { modalError(e.message); }
        });
      });
      tb.querySelectorAll('[data-ban]').forEach((b) => b.onclick = () => {
        openModal('封禁 ' + b.dataset.email, `
          <div class="alert danger">封禁后该用户立即下线、无法登录，其全部子域名停用。</div>
          <div class="field"><label>封禁原因</label><input id="rs" placeholder="违规使用"></div>
          <label class="check" style="margin-bottom:12px"><input type="checkbox" id="pg"> 同时清空其在 Cloudflare 上的全部 DNS 记录</label>
          <div class="row end"><button class="btn" onclick="closeModal()">取消</button><button class="btn danger" id="ok">确认封禁</button></div>`);
        const okBtn = document.getElementById('ok');
        okBtn.onclick = () => modalBusy(okBtn, async () => {
          try { await api.post('/api/admin/users/' + b.dataset.ban + '/ban', { reason: document.getElementById('rs').value, purgeDns: document.getElementById('pg').checked }); closeModal(); settingsFeedback('已封禁'); load(); }
          catch (e) { modalError(e.message); }
        });
      });
      tb.querySelectorAll('[data-unban]').forEach((b) => b.onclick = () => busy(b, async () => {
        try { await api.post('/api/admin/users/' + b.dataset.unban + '/unban', {}); settingsFeedback('已解封'); load(); } catch (e) { settingsFeedback(e.message, 'err'); }
      }));
    }
  
    if (tab === 'locks') {
      const d = await adminList('/api/admin/locks', stale);
      if (stale()) return;
      if (!d.items.length) return tb.innerHTML = `<tr><td colspan="5" class="empty">当前没有处于锁定状态的验证记录</td></tr>`;
      tb.innerHTML = d.items.map((r) => `
        <tr class="locked">
          <td class="mono">${esc(r.name)}</td>
          <td><span class="badge type">${esc(r.type)}</span></td>
          <td class="mono" style="color:var(--muted)">${esc(r.owner_email)}</td>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(r.locked_at)}</td>
          <td class="right nowrap">
            <button class="btn sm" data-unlock="${r.id}" data-keep="1">仅解锁</button>
            <button class="btn sm danger" data-unlock="${r.id}" data-keep="0">解锁并删除</button>
          </td>
        </tr>`).join('');
      tb.querySelectorAll('[data-unlock]').forEach((b) => b.onclick = () => busy(b, async () => {
        try { await api.post('/api/records/' + b.dataset.unlock + '/force-unlock', { delete: b.dataset.keep !== '1' }); settingsFeedback('已强制解锁'); load(); }
        catch (e) { settingsFeedback(e.message, 'err'); }
      }));
    }
  
    if (tab === 'ips') {
      const d = await adminList('/api/admin/ips', stale);
      if (stale()) return;
      if (!d.items.length) {
        tb.innerHTML = `<tr><td colspan="6" class="empty">暂无注册 IP 记录</td></tr>`;
        return;
      }
      tb.innerHTML = d.items.map((r) => {
        const emails = (r.emails || '').split(',').filter(Boolean);
        const shown = emails.slice(0, 3).join('、') + (emails.length > 3 ? ` 等 ${emails.length} 个` : '');
        const badge = r.ipBanned
          ? `<span class="badge danger">IP 已封禁</span>`
          : r.overLimit
            ? `<span class="badge danger">超限</span>`
            : '<span class="badge ok">正常</span>';
        return `
        <tr class="${r.overLimit && !r.ipBanned ? 'locked' : ''}">
          <td class="mono">${esc(r.ip)}</td>
          <td><b>${r.accounts}</b> <span style="color:var(--muted)">/ ${d.limit}</span></td>
          <td class="mono" style="font-size:11.5px;max-width:280px">${esc(shown)}</td>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(r.last_at)}</td>
          <td>${badge}${r.banned_count ? `<div class="hint">已封 ${r.banned_count} 个</div>` : ''}</td>
          <td class="right nowrap">
            ${r.ipBanned
              ? `<button class="btn sm ok" data-ipunban="${esc(r.ip)}">解封 IP</button>`
              : `<button class="btn sm danger" data-ipban="${esc(r.ip)}" data-n="${r.accounts}">封禁全部</button>`}
          </td>
        </tr>`;
      }).join('');
  
      tb.querySelectorAll('[data-ipban]').forEach((b) => b.onclick = () => {
        const ip = b.dataset.ipban;
        openModal('封禁该 IP 下的全部账号', `
          <div class="alert danger">将封禁 <b>${ip}</b> 下的 ${b.dataset.n} 个账号：立即踢下线、停用其全部子域名。管理员账号不会被封。</div>
          <div class="field"><label>封禁原因</label><input id="ipr" value="同一 IP 注册账号超限，违反服务条款"></div>
          <label class="check" style="margin-bottom:8px"><input type="checkbox" id="ipb" checked> 同时封禁该 IP（禁止再注册/登录）</label>
          <label class="check" style="margin-bottom:14px"><input type="checkbox" id="ipp"> 同时清空其在 Cloudflare 上的全部 DNS 记录</label>
          <div class="row end">
            <button class="btn" onclick="closeModal()">取消</button>
            <button class="btn danger" id="ok">确认封禁</button>
          </div>`);
        const okBtn = document.getElementById('ok');
        okBtn.onclick = () => modalBusy(okBtn, async () => {
          try {
            const r = await api.post('/api/admin/ips/ban', {
              ip,
              reason: document.getElementById('ipr').value,
              banIp: document.getElementById('ipb').checked,
              purgeDns: document.getElementById('ipp').checked,
            });
            closeModal();
            settingsFeedback(`已封禁 ${r.banned} 个账号` + (r.purged ? `，清空 ${r.purged} 条 DNS` : ''));
            load();
          } catch (e) { modalError(e.message); }
        });
      });
      tb.querySelectorAll('[data-ipunban]').forEach((b) => b.onclick = () => busy(b, async () => {
        try { await api.post('/api/admin/ips/unban', { ip: b.dataset.ipunban }); settingsFeedback('已解除 IP 封禁'); load(); }
        catch (e) { settingsFeedback(e.message, 'err'); }
      }));
      return;
    }
  
    /* ── Z.135 · 数据存储：D1 / Supabase 双源并存、后台填凭据与 SQL 库名、
       CSV 自由汇出汇入、按表渐进迁移、D1 故障自动切换 ── */
    if (tab === 'datastore') {
      tb.innerHTML = `<tr><td colspan="2">
        <div style="display:grid;gap:14px;max-width:900px">
          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">当前主数据源</div>
            <div class="hint" style="margin-bottom:12px">切换只改「主源」标记，不删除另一边配置，随时可切回；已迁移的表才真正走 Supabase 读路径。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <label class="field" style="margin:0;flex:1;min-width:170px"><span>主数据源</span>
                <select id="dsActive"><option value="d1">D1（SQLite）</option><option value="supabase">Supabase（PostgreSQL）</option></select></label>
              <label class="field" style="margin:0;flex:1;min-width:170px"><span>备用源</span>
                <select id="dsFallback"><option value="supabase">Supabase</option><option value="d1">D1</option><option value="none">不自动切换</option></select></label>
              <label class="hint" style="display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer">
                <input type="checkbox" id="dsAuto" style="width:15px;height:15px"> D1 故障自动切到 Supabase</label>
              <label class="hint" style="display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer">
                <input type="checkbox" id="dsMirror" style="width:15px;height:15px"> 镜像写入：汇入一边，另一边也汇入（默认开）</label>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
              <button class="btn sm primary" id="dsSaveMode">保存数据源设置</button>
              <button class="btn sm" id="dsHealth">两源健康探测</button>
              <button class="btn sm" id="dsTestD1">测 D1</button>
              <button class="btn sm" id="dsTestSb">测 Supabase</button>
              <button class="btn sm" id="dsFailover">立即切换到另一源</button>
            </div>
            <div id="dsStatus" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.7"></div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">Supabase 接入配置（存后台，不写环境变量）</div>
            <div class="hint" style="margin-bottom:12px">URL、密钥、Project Ref 与 <b>SQL 库名</b>保存在站点设置中，无需配置环境变量。密钥仅显示「已配置」；留空保持原值，填 <code>clear</code> 清空。</div>
            <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr))">
              <div class="field" style="margin:0"><label>Supabase URL</label><input id="dsUrl" placeholder="https://xxxx.supabase.co"></div>
              <div class="field" style="margin:0"><label>Project Ref（20 位）</label><input id="dsRef" placeholder="abcdefghijklmnopqrst"></div>
              <div class="field" style="margin:0"><label>service_role key</label><input id="dsKey" type="password" placeholder="留空保持不变"></div>
              <div class="field" style="margin:0"><label>access token（SQL 通道）</label><input id="dsToken" type="password" placeholder="留空保持不变"></div>
              <div class="field" style="margin:0"><label>SQL 库名</label><input id="dsDb" placeholder="postgres"></div>
              <div class="field" style="margin:0"><label>Schema</label><input id="dsSchema" placeholder="public"></div>
              <div class="field" style="margin:0"><label>表前缀（可选）</label><input id="dsPrefix" placeholder="留空则用 users / subdomains / settings"></div>
              <div class="field" style="margin:0"><label>用户表实际名（覆盖）</label><input id="dsTblUsers" placeholder="留空则用 users"></div>
              <div class="field" style="margin:0"><label>子域名表实际名（覆盖）</label><input id="dsTblSubs" placeholder="如 noxc（CSV 上传时填的名字）"></div>
              <div class="field" style="margin:0"><label>合并表实际名（覆盖）</label><input id="dsTblCombined" placeholder="上传合并 CSV 时填的名字，如 noxc_combined"></div>
            </div>
            <div style="margin-top:10px"><button class="btn sm primary" id="dsSaveCfg">保存配置</button>
              <span class="hint" id="dsCfgState" style="margin-left:10px"></span></div>
            <div class="hint" style="margin-top:10px">库名 / schema / 前缀只允许小写字母、数字、下划线，生成建库 SQL 与 PostgREST profile 都从这几项派生；不会猜测，也不会把库名拼进任何 URL。<br><b>表名覆盖</b>专供「Table Editor 上传 CSV 自动建表」：把上传框里填的名字（如 <code>noxc</code>）填到「子域名表实际名」；上传 33 列合并 CSV 建的表则填到「合并表实际名」。汇出/汇入/建库 SQL/结构自检/一键复制就都用这个名字，不会去猜。留空则用默认表名。</div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">CSV 自由汇出 / 汇入（两边互通）</div>
            <div class="hint" style="margin-bottom:12px">CSV 采用 UTF-8 BOM + CRLF、RFC4180 引号与公式注入防护，列清单固定，与「数据备份」导出的文件互通。<b>D1 导出的文件可直接汇入 Supabase，反之亦然</b>；类型差异由建库 SQL 处理。<br><b>开启「镜像写入」后，一份 CSV 会同时汇入两个源</b>，不跨源删除记录。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
              <div class="field" style="margin:0;flex:1;min-width:150px"><label>数据表</label>
                <select id="dsCsvKind"><option value="users">用户 CSV</option><option value="subdomains">子域名 CSV</option><option value="combined">用户·域名合并 CSV（33 列）</option></select></div>
              <div class="field" style="margin:0;flex:1;min-width:150px"><label>汇出来源</label>
                <select id="dsCsvSource"><option value="d1">D1</option><option value="supabase">Supabase</option></select></div>
              <button class="btn sm" id="dsExport">下载 CSV</button>
            </div>
            <div style="height:12px"></div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
              <div class="field" style="margin:0;flex:1;min-width:200px"><label>备份文件（.csv）</label><input type="file" id="dsFile" accept=".csv,text/csv"></div>
              <div class="field" style="margin:0;flex:1;min-width:150px"><label>汇入目标</label>
                <select id="dsTarget"><option value="supabase">Supabase（推荐先做影子库）</option><option value="d1">D1</option></select></div>
              <div class="field" style="margin:0;flex:1;min-width:150px"><label>汇入模式</label>
                <select id="dsMode"><option value="merge">只补缺失（推荐）</option><option value="replace">覆盖同名记录</option></select></div>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
              <button class="btn sm" id="dsPreview">预览（不写入）</button>
              <button class="btn sm primary" id="dsConfirm" disabled>确认汇入</button>
            </div>
            <div id="dsCsvResult" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.7"></div>
            <div class="hint" style="margin-top:10px">汇入子域名前请先汇入用户；跨库时按 CSV 的 owner_email 在目标库反查 user_id。覆盖模式也不改用户密码哈希与角色。单文件 2MB / 20000 行。<br><b>合并 CSV</b>只汇入 Supabase 的合并表（D1 里没有这张实体表）；要还原成两张业务表请用「数据备份 → 重新汇入」。</div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">Supabase OAuth · 两边都有数据</div>
            <div class="hint" style="margin-bottom:12px">Noxc OAuth 的应用、授权码、令牌、授权记录原本只在 D1；切到 Supabase 后会「一堆数据就没了」。这里给 Supabase 也建同样的 4 张表，并把两边缺的行互相补齐。<br><b>含密钥 / 令牌哈希，不提供 CSV 下载</b>，只走后台直连的结构化对齐；不参与上面「按表迁移」的勾选，也不切主源。只补缺失行，不覆盖、不删除。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <button class="btn sm" id="dsOauthSql">下载 OAuth 建库 SQL</button>
              <button class="btn sm" id="dsOauthPreview">预览双向对齐</button>
              <button class="btn sm primary" id="dsOauthGo" disabled>开始 OAuth 对齐</button>
              <button class="btn sm" id="dsReconcilePreview">预览两边全量补齐</button>
              <button class="btn sm" id="dsReconcileGo" disabled>开始全量补齐</button>
            </div>
            <div id="dsOauthResult" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.7"></div>
            <div class="hint" style="margin-top:8px">「两边全量补齐」＝ 3 张标准表 + OAuth 4 张表一起双向对差；合并宽表在 D1 里没有实体表，不参与（D1 侧用「数据备份 → 重新汇入」）。所有操作都先预览再执行。</div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">慢慢迁移 · 按表推进</div>
            <div class="hint" style="margin-bottom:12px">可以先用建库脚本建标准表，也可以走 Supabase Table Editor 的「上传 CSV」自动建表——后者表名与列类型是推断出来的，请点「检查表结构」，把生成的对齐 SQL 在 SQL Editor 跑一次补齐主键、唯一索引与列类型（不删表、不动数据行）。合并宽表的 <code>id</code> 在用户行与域名行会重复，对齐脚本会自动补一列自增 <code>row_key</code> 当主键，<b>不要去勾 id 当主键</b>。再把 D1 的 CSV 汇入 Supabase；确认数据一致后勾选「已迁移」。未勾选的表仍走 D1，<b>43 条业务 API 一行都不动</b>，避免迁移期写错。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <button class="btn sm" id="dsSql">下载建库 SQL（按所填库名生成）</button>
              <button class="btn sm" id="dsInspect">检查表结构（CSV 上传后用）</button>
              <button class="btn sm" id="dsFixSql" disabled>下载对齐 SQL</button>
              <span class="hint" id="dsMigrationState"></span>
            </div>
            <div id="dsInspectResult" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.7"></div>
            <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:12px">
              <label class="hint" style="display:inline-flex;gap:6px;align-items:center;margin:0;cursor:pointer"><input type="checkbox" class="dsMig" value="users" style="width:15px;height:15px"> users 已迁移</label>
              <label class="hint" style="display:inline-flex;gap:6px;align-items:center;margin:0;cursor:pointer"><input type="checkbox" class="dsMig" value="subdomains" style="width:15px;height:15px"> subdomains 已迁移</label>
              <label class="hint" style="display:inline-flex;gap:6px;align-items:center;margin:0;cursor:pointer"><input type="checkbox" class="dsMig" value="settings" style="width:15px;height:15px"> settings 已迁移</label>
              <label class="hint" style="display:inline-flex;gap:6px;align-items:center;margin:0;cursor:pointer"><input type="checkbox" class="dsMig" value="combined" style="width:15px;height:15px"> 合并宽表已迁移</label>
              <button class="btn sm" id="dsSaveMig">保存迁移进度</button>
            </div>
            <div class="hint" style="margin-top:10px">D1 故障自动切换：开启后每 30 秒最多探测一次，只有 D1 真探针失败、Supabase 健康、备用源为 supabase 时才把主源切过去并写审计；两边都不健康时不切。配置从本进程配置缓存读，冷启动且 D1 完全不可用时需人工切一次。</div>
          </div>

          <div class="hint">汇出 / 健康探测是一次性手动操作，不要放进轮询；CSV 汇入前务必先预览数字。</div>
        </div>
      </td></tr>`;

      const $ = (id: string) => document.getElementById(id) as any;
      const status = $('dsStatus');
      const csvResult = $('dsCsvResult');
      let cfg: any = null;
      let pending: { kind: string; target: string; mode: string; data: string } | null = null;

      const invalidate = () => { pending = null; $('dsConfirm').disabled = true; };
      ['dsFile', 'dsCsvKind', 'dsTarget', 'dsMode'].forEach((id) => $(id).addEventListener('change', invalidate));

      function fill(j: any) {
        cfg = j.config;
        $('dsActive').value = cfg.active;
        $('dsFallback').value = cfg.fallback;
        $('dsAuto').checked = !!cfg.autoFailover;
        $('dsMirror').checked = cfg.mirrorWrites !== false;
        $('dsUrl').value = cfg.supabaseUrl || '';
        $('dsRef').value = cfg.projectRef || '';
        $('dsDb').value = cfg.sqlDatabase || 'postgres';
        $('dsSchema').value = cfg.sqlSchema || 'public';
        $('dsPrefix').value = cfg.tablePrefix || '';
        $('dsTblUsers').value = cfg.tableNames?.users || '';
        $('dsTblSubs').value = cfg.tableNames?.subdomains || '';
        $('dsTblCombined').value = cfg.tableNames?.combined || '';
        $('dsCfgState').textContent = `service_role ${cfg.serviceKeyConfigured ? '已配置' : '未填'} · access token ${cfg.accessTokenConfigured ? '已配置' : '未填'} · 库名 ${cfg.sqlDatabase}`;
        document.querySelectorAll('.dsMig').forEach((b: any) => { b.checked = (cfg.migratedTables || []).includes(b.value); });
        $('dsMigrationState').textContent = `SQL 库名 ${cfg.sqlDatabase} · 已迁移 ${(cfg.migratedTables || []).join(', ') || '无'}`;
        if (cfg.failoverAt) status.textContent = `上次切换：${new Date(cfg.failoverAt).toLocaleString('zh-CN')} · ${cfg.failoverReason || ''}`;
      }
      /* Z.140 · 带时间戳强制绕过前端 sharedGet 与后端 5 分钟 settings 缓存，
         否则保存后刷新到的可能还是另一个 isolate 的旧值（看起来像没保存）。 */
      const freshUrl = (p: string) => `${p}?_=${Date.now()}`;
      async function refresh() { fill(await api.get(freshUrl('/api/admin/datastore'))); }
      function say(msg: string, err = false) { settingsFeedback(msg, err ? 'err' : 'ok'); }

      async function save(body: any, btn: any) {
        return busy(btn, async () => {
          try {
            /* POST 带 ?_= 强读 D1；返回体直接带脱敏新配置，不依赖后续 GET 落到哪个 isolate */
            const j: any = await api.post(freshUrl('/api/admin/datastore/config'), body);
            if (j?.config) fill({ config: j.config }); else await refresh();
            say('已保存');
          } catch (e: any) {
            /* 以前错误被 busy 的 Promise 吞掉，按钮恢复但页面毫无反应 = 「按保存没保存」 */
            say('保存失败：' + (e?.message || '请求失败'), true);
            throw e;
          }
        }).catch(() => {});
      }
      $('dsSaveMode').onclick = () => save({
        active: $('dsActive').value, fallback: $('dsFallback').value,
        autoFailover: $('dsAuto').checked,
        mirrorWrites: $('dsMirror').checked,
      }, $('dsSaveMode'));
      $('dsSaveCfg').onclick = () => save({
        supabaseUrl: $('dsUrl').value, projectRef: $('dsRef').value,
        serviceKey: $('dsKey').value, accessToken: $('dsToken').value,
        sqlDatabase: $('dsDb').value, sqlSchema: $('dsSchema').value,
        tablePrefix: $('dsPrefix').value,
        tableNames: { users: $('dsTblUsers').value, subdomains: $('dsTblSubs').value, combined: $('dsTblCombined').value },
      }, $('dsSaveCfg')).then(() => { $('dsKey').value = ''; $('dsToken').value = ''; });
      $('dsSaveMig').onclick = () => save({
        migratedTables: Array.from(document.querySelectorAll('.dsMig')).filter((b: any) => b.checked).map((b: any) => b.value),
      }, $('dsSaveMig'));

      async function testOne(backend: string, btn: any) {
        return busy(btn, async () => {
          const j = await api.post(freshUrl('/api/admin/datastore/test'), { backend });
          const p = j.probe;
          status.textContent = `[${backend}] ${p.ok ? '通过' : '失败'} · ${p.latencyMs}ms · ${p.dialect} · ${p.message}`;
          say(p.ok ? '连通性通过' : '连通性失败', !p.ok);
        });
      }
      $('dsTestD1').onclick = () => testOne('d1', $('dsTestD1'));
      $('dsTestSb').onclick = () => testOne('supabase', $('dsTestSb'));
      $('dsHealth').onclick = () => busy($('dsHealth'), async () => {
        const j = await api.get(freshUrl('/api/admin/datastore/health'));
        status.textContent = j.probes.map((p: any) =>
          `[${p.backend}] ${p.ok ? 'OK' : 'FAIL'} ${p.latencyMs}ms · ${p.message}`).join('\n')
          + `\n自动切换就绪：${j.readyForFailover ? '是' : '否'} · 已迁移：${j.migratedTables.join(', ') || '无'}`;
      });
      $('dsFailover').onclick = () => busy($('dsFailover'), async () => {
        const to = cfg.active === 'd1' ? 'supabase' : 'd1';
        if (!window.confirm(`确认把主数据源从 ${cfg.active} 切到 ${to}？两个源的配置都会保留，可随时切回。`)) return;
        const j = await api.post(freshUrl('/api/admin/datastore/failover'), { backend: to });
        await refresh(); status.textContent = `已切到 ${to} · ${j.probe.message}`; say('切换完成');
      });

      async function grab(path: string, fallbackName: string) {
        const res = await fetch(path, { credentials: 'same-origin' });
        if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.message || '下载失败'); }
        const blob = await res.blob();
        const m = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = m ? m[1] : fallbackName;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        return a.download;
      }
      $('dsExport').onclick = () => busy($('dsExport'), async () => {
        const kind = $('dsCsvKind').value, source = $('dsCsvSource').value;
        const name = await grab(`/api/admin/datastore/export?kind=${kind}&source=${source}`, `noxc-${kind}.csv`);
        csvResult.textContent = `已汇出 ${name}`;
      });
      $('dsSql').onclick = () => busy($('dsSql'), async () => {
        const name = await grab('/api/admin/datastore/sql', 'noxc-schema.sql');
        csvResult.textContent = `已生成 ${name}（只生成不执行，请到 Supabase SQL Editor 跑一次）`;
      });
      /* Z.141 · Supabase OAuth 双向对齐 / 两源全量补齐 */
      const oauthResult = $('dsOauthResult');
      let oauthPending: 'oauth' | 'reconcile' | null = null;
      const showAlign = (j: any, dry: boolean) => {
        const lines = [
          (dry ? '预览（未写入）' : '对齐完成') + ` · 补到 Supabase ${j.toSupabase} / 补到 D1 ${j.toD1}`,
          ...(j.tables || []).map((t: any) =>
            `  ${t.table}：D1 ${t.d1Rows} / Supabase ${t.supabaseRows} → 补 ${t.toSupabase}/${t.toD1}`),
          j.hint || '',
        ];
        oauthResult.textContent = lines.filter(Boolean).join('\n');
      };
      const alignPath = () => oauthPending === 'oauth' ? '/api/admin/datastore/oauth-mirror' : '/api/admin/datastore/reconcile';
      $('dsOauthSql').onclick = () => busy($('dsOauthSql'), async () => {
        const name = await grab('/api/admin/datastore/oauth-sql', 'noxc-oauth-schema.sql');
        oauthResult.textContent = `已生成 ${name}（只生成不执行，请到 Supabase SQL Editor 跑一次）`;
      });
      async function alignPreview(kind: 'oauth' | 'reconcile', btn: any) {
        return busy(btn, async () => {
          oauthResult.textContent = '正在读取两边数据…';
          const path = kind === 'oauth' ? '/api/admin/datastore/oauth-mirror' : '/api/admin/datastore/reconcile';
          const j = await api.post(freshUrl(path), { dryRun: true });
          showAlign(j, true);
          oauthPending = kind;
          $('dsOauthGo').disabled = kind !== 'oauth';
          $('dsReconcileGo').disabled = kind !== 'reconcile';
        });
      }
      $('dsOauthPreview').onclick = () => alignPreview('oauth', $('dsOauthPreview'));
      $('dsReconcilePreview').onclick = () => alignPreview('reconcile', $('dsReconcilePreview'));
      async function alignGo(btn: any) {
        if (!oauthPending) return say('请先预览', true);
        return busy(btn, async () => {
          const j = await api.post(freshUrl(alignPath()), { dryRun: false });
          showAlign(j, false);
          oauthPending = null; $('dsOauthGo').disabled = true; $('dsReconcileGo').disabled = true;
          say('两边已补齐');
        });
      }
      $('dsOauthGo').onclick = () => alignGo($('dsOauthGo'));
      $('dsReconcileGo').onclick = () => alignGo($('dsReconcileGo'));

      let fixSql = '';
      $('dsInspect').onclick = () => busy($('dsInspect'), async () => {
        const box = $('dsInspectResult');
        box.textContent = '正在读取 Supabase 系统表…';
        const j = await api.get(freshUrl('/api/admin/datastore/inspect'));
        fixSql = j.fixSql || '';
        $('dsFixSql').disabled = j.aligned;
        const lines = [j.aligned ? '✅ 结构已对齐' : '⚠️ ' + j.note,
          ...j.tables.map((t: any) => `${t.exists ? '·' : '✗'} ${t.physical}（${t.columnCount} 列）${t.issues.length ? '' : '：无差异'}`)];
        for (const t of j.tables) for (const s of t.issues.slice(0, 6)) lines.push(`   ${s.level === 'error' ? '✗' : '·'} ${t.physical}: ${s.text}`);
        box.textContent = lines.join('\n');
        say(j.aligned ? '结构已对齐' : '发现结构差异', !j.aligned);
      }).catch((e: any) => { $('dsInspectResult').textContent = '检查失败：' + (e as Error).message; });
      $('dsFixSql').onclick = () => busy($('dsFixSql'), async () => {
        if (!fixSql) return say('请先点「检查表结构」', true);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([fixSql], { type: 'text/plain;charset=utf-8' }));
        a.download = 'noxc-supabase-align.sql';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        csvResult.textContent = '已下载对齐 SQL；粘进 Supabase SQL Editor 执行一次即可（不会删表、不动数据行）。';
      });

      async function readCsv(): Promise<{ kind: string; target: string; mode: string; data: string }> {
        const f = $('dsFile').files?.[0];
        if (!f) throw new Error('请先选择 CSV 文件');
        if (f.size > 2 * 1024 * 1024) throw new Error('文件超过 2MB 上限');
        const data = await f.text();
        const head = data.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
        let kind = $('dsCsvKind').value;
        if (head.includes('fqdn')) kind = 'subdomains';
        else if (head.includes('password_hash')) kind = 'users';
        if (!head.includes(kind === 'users' ? 'email' : 'fqdn')) throw new Error('CSV 表头与所选数据表不符');
        return { kind, target: $('dsTarget').value, mode: $('dsMode').value, data };
      }
      function report(j: any, dry: boolean) {
        const lines = [
          (dry ? '预览（未写入）' : '汇入完成') + `：${j.target} / ${j.kind} · 模式 ${j.mode}`,
          `共 ${j.total} 条 → 新增 ${j.insert} / 更新 ${j.update} / 跳过 ${j.skip}`,
        ];
        for (const s of (j.skipped || []).slice(0, 8)) lines.push(`  第 ${s.row} 条：${s.reason}`);
        for (const w of (j.warnings || [])) lines.push('  ' + w);
        if (j.mirror) {
          const m = j.mirror;
          lines.push(m.error
            ? `镜像到 ${m.target}：失败 · ${m.error}`
            : `镜像到 ${m.target}：共 ${m.total ?? 0} 条 → 新增 ${m.insert ?? 0} / 更新 ${m.update ?? 0} / 跳过 ${m.skip ?? 0}`);
        }
        if (j.mirrorSkippedReason) lines.push('  ' + j.mirrorSkippedReason);
        lines.push(j.hint || '');
        csvResult.textContent = lines.filter(Boolean).join('\n');
      }
      $('dsPreview').onclick = () => busy($('dsPreview'), async () => {
        csvResult.textContent = '正在预览…';
        try {
          pending = await readCsv();
          const j = await api.post('/api/admin/datastore/import', { ...pending, dryRun: true });
          report(j, true); $('dsConfirm').disabled = false;
        } catch (e) { invalidate(); say((e as Error).message, true); csvResult.textContent = ''; }
      });
      $('dsConfirm').onclick = () => busy($('dsConfirm'), async () => {
        if (!pending) return say('请先预览', true);
        if (!window.confirm(`确认把这份 CSV 汇入 ${pending.target} / ${pending.kind}？`)) return;
        csvResult.textContent = '正在汇入…';
        try {
          const j = await api.post('/api/admin/datastore/import', { ...pending, dryRun: false });
          report(j, false); invalidate(); say('汇入完成');
        } catch (e) { say((e as Error).message, true); }
      });

      refresh().catch((e) => { status.textContent = '加载失败：' + (e as Error).message; });
      return;
    }

    /* ── Z.138 · 用户 + 子域名合并表 ──
       一行 = 一个子域名，左侧与子域名导出 CSV 同列，右侧带所属用户资料；
       服务端真分页（每页 50），下载按钮产出一份标准 CSV 而非 JSON。 */
    if (tab === 'combined') {
      const d = await adminList('/api/admin/combined', stale);
      if (stale()) return;
      const rowsHtml = d.items.length ? d.items.map((x: any) => {
        const isUser = x.row_kind === 'user';
        return `<tr>
          <td><span class="badge${isUser ? ' inf' : ''}">${isUser ? '用户' : '子域名'}</span></td>
          <td>${isUser ? `<span class="mono">${esc(x.email || ('#' + x.id))}</span>`
            : `<span class="fqdn">${esc(x.fqdn || '-')}</span>`}</td>
          <td>${statusBadge(x.status)}</td>
          <td>${isUser ? esc(x.role || '-') : '<span class="dim">—</span>'}</td>
          <td class="mono">${isUser ? (Number(x.quota) < 0 ? '∞ 不限' : esc(String(x.quota ?? '-'))) : '<span class="dim">—</span>'}</td>
          <td class="mono" style="color:var(--muted)">${isUser ? '<span class="dim">—</span>' : esc(x.owner_email || ('#' + (x.user_id ?? '?')))}</td>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(x.created_at)}</td>
        </tr>`;
      }).join('') : '<tr><td colspan="7" class="empty">暂无数据</td></tr>';
      tb.innerHTML = `<tr><td colspan="7">
        <div style="display:grid;gap:14px;max-width:860px">
          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">用户 · 子域名合并表</div>
            <div class="hint" style="margin-bottom:12px">把「用户 CSV」和「子域名 CSV」全部行装进一张表：<b>用户行</b>和<b>子域名行</b>用第一列区分，谁都不会漏（没有域名的用户也在）。下面每页 50 条，和后台其它列表一致；下载的就是这张表的完整 CSV。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <button class="btn sm primary" id="cbDownload">下载合并 CSV</button>
              <button class="btn sm" id="cbReload">刷新</button>
            </div>
            <div id="cbResult" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.8"></div>
            <div class="hint" style="margin-top:10px">CSV 采用 UTF-8 BOM + CRLF、RFC4180 引号与公式注入防护：<code>row_kind</code> + 子域名 23 列 + 带 <code>u_</code> 前缀的用户 9 列，共 33 列，Excel 可直接打开。「数据备份 → 重新汇入」选择「合并 CSV」可一次还原两张表，也可拆回两份标准 CSV。<b>文件含用户密码哈希，请加密保存</b>。</div>
          </div>
        </div>
      </td></tr>` + rowsHtml;
      const $ = (id: string) => document.getElementById(id) as any;
      $('cbDownload').onclick = () => busy($('cbDownload'), async () => {
        try {
          const res = await fetch('/api/admin/backup/export/combined', { credentials: 'same-origin' });
          if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.message || '导出失败'); }
          const blob = await res.blob();
          const m = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = m ? m[1] : 'noxc-combined.csv';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 3000);
          $('cbResult').textContent = '已下载 ' + a.download + '（用户 ' + (d.userCount ?? '?') + ' 行 + 子域名 ' + (d.subdomainCount ?? '?') + ' 行，33 列，全表一次性导出）';
        } catch (e) { settingsFeedback((e as Error).message, 'err'); }
      });
      $('cbReload').onclick = () => { void load(); };
      return;
    }

    /* ── 数据备份：导出 CSV / JSON，遗失后可重新汇入 ──
       刻意两步：先 dryRun 预览（只算不写），管理员确认后才真正入库。 */
    if (tab === 'backup') {
      tb.innerHTML = `<tr><td colspan="2">
        <div style="display:grid;gap:14px;max-width:860px">
          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">一键迁移 / 完整备份（推荐）</div>
            <div class="hint" style="margin-bottom:12px"><b>「一键复制到 Supabase」</b>把当前 D1 的用户、子域名与站点设置完整写入 Supabase，无需下载文件。<b>不切换主数据源、不标记已迁移、不删除 D1 数据</b>；确认无误后可在「数据存储」按表推进迁移。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <button class="btn sm" id="bkSyncPreview">预览复制（不写入）</button>
              <button class="btn sm primary" id="bkSyncRun">一键复制到 Supabase</button>
              <button class="btn sm" id="bkExpFull">下载完整备份（单文件）</button>
            </div>
            <div id="bkSyncResult" class="hint" style="margin-top:10px;white-space:pre-wrap;line-height:1.8"></div>
            <div class="hint" style="margin-top:10px">「下载完整备份」把三份导出物装进一个 JSON，遗失时可在下方「重新汇入」一次性还原（自动按 用户 → 子域名 → 设置 的顺序）；里面的 CSV 文本也能单独拆出来给 Supabase 上传。默认含全部凭据，请加密保存。</div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">导出备份</div>
            <div class="hint" style="margin-bottom:12px">子域名与用户为 CSV 表，站点设置为 JSON。文件可下载保存，遗失时从下方重新汇入。</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
              <button class="btn sm" id="bkExpSubs">下载子域名 CSV</button>
              <button class="btn sm" id="bkExpUsers">下载用户 CSV</button>
              <button class="btn sm" id="bkExpSettings">下载站点设置 JSON</button>
              <label class="hint" style="display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer">
                <input type="checkbox" id="bkMask" style="width:15px;height:15px">生成脱敏副本（隐藏凭据）
              </label>
            </div>
            <div class="hint" style="margin-top:10px">用户 CSV 含密码哈希，恢复后可原样登录；站点设置 JSON 默认包含全部凭据真值，遗失后可原样汇入，请加密保存。仅当要把文件发给别人排查时才勾选「生成脱敏副本」。JSON 里的 <code>emptyKeys</code> 是库中本来就没配置的项，不是导出丢值。</div>
          </div>

          <div class="card" style="padding:16px 18px">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">重新汇入</div>
            <div class="hint" style="margin-bottom:12px">先选文件点「预览」，确认统计数字后再点「确认汇入」。预览不会写入数据库。</div>
            <div style="display:grid;gap:10px;max-width:620px">
              <div class="field" style="margin:0"><label>备份文件</label><input type="file" id="bkFile" accept=".csv,.json,text/csv,application/json"></div>
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                <div class="field" style="margin:0;flex:1;min-width:170px"><label>数据类型</label>
                  <select id="bkKind">
                    <option value="auto">自动识别</option>
                    <option value="full">完整备份（单文件，一次还原三张表）</option>
                    <option value="users">用户 CSV</option>
                    <option value="subdomains">子域名 CSV</option>
                    <option value="settings">站点设置 JSON</option>
                  </select>
                </div>
                <div class="field" style="margin:0;flex:1;min-width:170px"><label>汇入模式</label>
                  <select id="bkMode">
                    <option value="merge">只补缺失（推荐）</option>
                    <option value="replace">覆盖同名记录</option>
                  </select>
                </div>
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap">
                <button class="btn sm" id="bkPreview">预览</button>
                <button class="btn sm primary" id="bkConfirm" disabled>确认汇入</button>
              </div>
              <div id="bkResult" class="hint" style="white-space:pre-wrap;line-height:1.8"></div>
            </div>
            <div class="hint" style="margin-top:10px">安全边界：只认白名单列 / 配置键，所有字段逐个校验；「覆盖」也绝不改动现有用户密码哈希与角色；脱敏副本里的空密钥会被跳过，不会冲掉正在使用的配置；内部统计快照与迁移标记不导出、不汇入。单文件上限 2MB / 20000 行。汇入子域名前请先汇入用户，跨库时按邮箱重新对应归属。</div>
          </div>
          <div class="hint">导出是一次性全表读取，属低频手动操作；不要放进轮询或自动化脚本，避免无谓消耗 D1 读取额度。</div>
        </div>
      </td></tr>`;

      const $ = (id: string) => document.getElementById(id) as any;
      const result = $('bkResult');
      let pending: { kind: string; data: string; mode: string } | null = null;
      const invalidate = () => { pending = null; $('bkConfirm').disabled = true; };
      ['bkFile', 'bkKind', 'bkMode'].forEach((id) => $(id).addEventListener('change', invalidate));

      async function backupDownload(kind: string) {
        const masked = kind === 'settings' && !!$('bkMask').checked;
        const res = await fetch('/api/admin/backup/export/' + kind + (masked ? '?maskSecrets=1' : ''),
          { credentials: 'same-origin' });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.message || '导出失败');
        }
        const blob = await res.blob();
        const m = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = m ? m[1] : ('noxc-' + kind + (kind === 'settings' || kind === 'full' ? '.json' : '.csv'));
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        result.textContent = '已导出 ' + a.download + (kind === 'full' ? '（完整备份单文件，可在下方一次性还原）' : masked ? '（脱敏副本，不能用于完整恢复）' : '（含全部凭据，请加密保存）');
      }
      for (const [id, kind] of [['bkExpSubs', 'subdomains'], ['bkExpUsers', 'users'], ['bkExpSettings', 'settings'], ['bkExpFull', 'full']] as const) {
        $(id).onclick = async () => {
          const b = $(id); b.disabled = true;
          try { await backupDownload(kind); } catch (e) { settingsFeedback((e as Error).message, 'err'); }
          finally { b.disabled = false; }
        };
      }

      async function doSync(dryRun: boolean, btn: any) {
        const box = $('bkSyncResult');
        btn.disabled = true; box.textContent = dryRun ? '正在统计…' : '正在复制，请勿关闭页面…';
        try {
          const j = await api.post('/api/admin/datastore/sync', { dryRun });
          const lines = [
            (dryRun ? '预览（未写入 Supabase）' : '复制完成') + `：共 ${j.total} 条 → 待复制 ${j.insert} / 已有 ${j.skip}`,
            ...j.tables.map((x: any) => `  ${x.physical}：${x.total} 条，${dryRun ? '将新增' : '已新增'} ${x.insert}，跳过 ${x.skip}`),
            j.hint || '',
            `当前主源仍是 ${j.active} · 已迁移：${(j.migratedTables || []).join(', ') || '无'}`,
          ];
          box.textContent = lines.filter(Boolean).join('\n');
          settingsFeedback(dryRun ? '预览完成' : '复制完成');
        } catch (e) { box.textContent = '失败：' + (e as Error).message; settingsFeedback((e as Error).message, 'err'); }
        finally { btn.disabled = false; }
      }
      $('bkSyncPreview').onclick = () => doSync(true, $('bkSyncPreview'));
      $('bkSyncRun').onclick = async () => {
        if (!window.confirm('把当前 D1 的用户 / 子域名 / 站点设置整包复制到 Supabase？\n\n不会切换主数据源、不会勾选已迁移、不会删除 D1 数据。')) return;
        await doSync(false, $('bkSyncRun'));
      };

      function pickKind(name: string, data: string): string {
        const chosen = $('bkKind').value;
        if (chosen !== 'auto') return chosen;
        const n = String(name || '').toLowerCase();
        if (/"format"\s*:\s*"noxc-full-backup"/.test(data)) return 'full';
        if (n.includes('settings') || data.trimStart().startsWith('{')) return 'settings';
        if (n.includes('subdomain')) return 'subdomains';
        if (n.includes('user')) return 'users';
        /* 靠表头兜底：用户表有 password_hash，子域名表有 fqdn */
        const head = data.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
        if (head.includes('fqdn')) return 'subdomains';
        if (head.includes('password_hash') || head.includes('email')) return 'users';
        return '';
      }
      async function readFile(): Promise<{ kind: string; data: string; mode: string }> {
        const f = $('bkFile').files?.[0];
        if (!f) throw new Error('请先选择备份文件');
        if (f.size > 2 * 1024 * 1024) throw new Error('文件超过 2MB 上限');
        const data = await f.text();
        const kind = pickKind(f.name, data);
        if (!kind) throw new Error('无法识别文件类型，请在「数据类型」里手动选择');
        return { kind, data, mode: $('bkMode').value };
      }
      function renderReport(j: any, dry: boolean) {
        const lines = [
          (dry ? '预览（未写入）' : '汇入完成') + '：类型 ' + j.kind + ' · 模式 ' + j.mode,
          '共 ' + j.total + ' 条 → 新增 ' + j.insert + ' / 更新 ' + j.update + ' / 跳过 ' + j.skip,
        ];
        for (const s of (j.skipped || []).slice(0, 8)) lines.push('  第 ' + s.row + ' 条：' + s.reason);
        if ((j.skipped || []).length > 8) lines.push('  … 其余跳过项未逐一列出');
        for (const w of (j.warnings || [])) lines.push('  ' + w);
        for (const t of (j.tables || [])) lines.push(`  ${t.kind}：${t.total} 条 → 新增 ${t.insert} / 更新 ${t.update} / 跳过 ${t.skip}`);
        lines.push(j.hint || '');
        result.textContent = lines.filter(Boolean).join('\n');
      }
      $('bkPreview').onclick = async () => {
        const b = $('bkPreview'); b.disabled = true; result.textContent = '正在预览…';
        try {
          pending = await readFile();
          const j = await api.post('/api/admin/backup/import/' + pending.kind,
            { data: pending.data, mode: pending.mode, dryRun: true });
          renderReport(j, true);
          $('bkConfirm').disabled = false;
        } catch (e) { invalidate(); settingsFeedback((e as Error).message, 'err'); result.textContent = ''; }
        finally { b.disabled = false; }
      };
      $('bkConfirm').onclick = async () => {
        if (!pending) return settingsFeedback('请先预览', 'err');
        if (!window.confirm('确认把这份备份汇入当前数据库？建议先在测试环境核对预览结果。')) return;
        const b = $('bkConfirm'); b.disabled = true; result.textContent = '正在汇入…';
        try {
          const j = await api.post('/api/admin/backup/import/' + pending.kind,
            { data: pending.data, mode: pending.mode, dryRun: false });
          renderReport(j, false);
          invalidate();
          settingsFeedback('汇入完成');
        } catch (e) { b.disabled = false; settingsFeedback((e as Error).message, 'err'); result.textContent = ''; }
      };
      return;
    }

    /* 合作方深度接入：站点设置隔壁的独立页，不再塞进大设置 payload。
       常量渲染保证 mountPartnerCard() 里所有 getElementById 都能命中。 */
    if (tab === 'partner') {
      tb.innerHTML = '<tr><td colspan="2" style="padding:0">' + PARTNER_CARD_HTML + '</td></tr>';
      void mountPartnerCard();
      return;
    }

    if (tab === 'settings') {
      const d = await api.get('/api/admin/settings');
      if (stale()) return;
      const s = d.items;
      tb.innerHTML = `
        <tr>
          <td style="width:88px;vertical-align:top">
            <img class="logo-preview" src="${esc(s.logo_url || '/img/logo.jpg')}" alt="logo">
            <div class="hint" style="margin-top:6px">当前预览</div>
          </td>
          <td>
            <div class="grid2" style="margin-bottom:10px">
              <div class="field" style="margin:0"><label>站点名称</label><input id="sName" value="${esc(s.site_name || 'Noxc')}" placeholder="Noxc"></div>
              <div class="field" style="margin:0"><label>Logo 地址</label><input id="sLogo" value="${esc(s.logo_url || '')}" placeholder="/img/logo.jpg"></div>
            </div>
            <div class="grid2" style="margin-bottom:12px">
              <div class="field" style="margin:0"><label>图标地址（favicon）</label><input id="sFav" value="${esc(s.favicon_url || '')}" placeholder="/favicon.ico"></div>
              <div class="field" style="margin:0"><label>站点公告</label><input id="sAnno" value="${esc(s.announcement || '')}" placeholder="留空则不显示"></div>
            </div>
            <div class="field">
              <label>页脚备案号（可选）</label>
              <textarea id="sFooterIcpHtml" rows="2" style="width:100%;resize:vertical" placeholder='&lt;a href="https://icp.gov.moe/?keyword=20269429" target="_blank"&gt;萌ICP备20269429号&lt;/a&gt;'>${esc(s.footer_icp_html || '')}</textarea>
              <div class="hint">直接粘贴备案链接 HTML，会显示在全站页脚 GitHub 链接旁边，电脑与手机端均可见。</div>
              <div class="hint">仅允许 a 标签文字链接，其它标签会被过滤；留空则隐藏。保存后立即生效，不用刷新。</div>
            </div>
            <div class="field">
              <label>页脚联系方式（可选）</label>
              <textarea id="sFooterContactHtml" rows="2" style="width:100%;resize:vertical" placeholder='&lt;a href="https://t.me/+cTDEQy_0HqcxZDVl" target="_blank"&gt;Telegram&lt;/a&gt;'>${esc(s.footer_contact_html || '')}</textarea>
              <div class="hint">直接粘贴联系链接 HTML，会显示在全站页脚 GitHub 链接旁边，电脑与手机端均可见。</div>
              <div class="hint">仅允许 a 标签文字链接，其它标签会被过滤；留空则隐藏。保存后立即生效，不用刷新。</div>
            </div>
            <div class="field">
              <label>同一 IP 最多注册账号数</label>
              <input id="sIpLimit" type="number" min="1" max="50" value="${esc(s.max_accounts_per_ip || '2')}" style="max-width:160px">
              <div class="hint">超出限制注册的账号，可在「同 IP 账号」页一键全部封禁。管理员账号不受影响。</div>
            </div>
            <div class="field">
              <label>注册邮箱规则</label>
              <select id="sEmailRule" style="max-width:420px">
                <option value="whitelist_edu"${(d.emailRule || 'whitelist_edu') === 'whitelist_edu' ? ' selected' : ''}>白名单邮箱 + 任何包含 "edu" 的邮箱（默认）</option>
                <option value="whitelist"${d.emailRule === 'whitelist' ? ' selected' : ''}>仅白名单邮箱（旧规则）</option>
                <option value="edu_only"${d.emailRule === 'edu_only' ? ' selected' : ''}>仅包含 "edu" 的邮箱（严格）</option>
                <option value="any"${d.emailRule === 'any' ? ' selected' : ''}>任意有效邮箱（全放开）</option>
              </select>
              <div class="hint">「包含 edu」按字面判定：邮箱地址任意位置出现这三个字符即放行，不区分大小写，本地部分与域名都算。白名单可用 ALLOWED_EMAIL_DOMAINS 扩展；本规则也可用 EMAIL_RULE 设默认值。修改后立即生效，已有账号不受影响。</div>
              <div class="hint mono" style="margin-top:4px">student@school.edu.cn · edu@gmail.com · me@myedu.org</div>
            </div>
            <div class="field">
              <label>域名有效期</label>
              <div class="grid2">
                <div><span class="dim">新域名有效期（天）</span><input id="sValidDays" type="number" min="1" max="3650" value="365"></div>
                <div><span class="dim">续期窗口（天，留空 = 有效期一半）</span><input id="sRenewWindow" type="number" min="0" max="3650" value="" placeholder="自动"></div>
              </div>
              <div class="hint">有效期剩余少于一半即可续期，窗口默认自动取有效期的一半（改有效期会跟着变）；需要固定天数才在这里填，留空则一直自动。迁移前已注册的域名已设为永久有效，不追溯有效期。</div>
            </div>
            <div class="field">
              <label>DNS 提供商 API（可选 · 突破 200 条记录限制）</label>
              <div class="field" style="margin:0 0 8px">
                <span class="dim">API URL</span>
                <input id="sDnsUrl" type="text" autocomplete="off" placeholder="https://api.example.com/v1">
                <div class="hint">留空则使用 Cloudflare（免费版单区域上限约 200 条记录）。
                  填写后所有 DNS 读写走该接口；支持 <span class="mono">{zone}</span> 占位符，例如
                  <span class="mono">https://api.example.com/zones/{zone}/dns_records</span>。</div>
              </div>
              <div class="grid2">
                <div><span class="dim">API Key</span><input id="sDnsKey" type="text" autocomplete="off" placeholder="留空则不修改"></div>
                <div><span class="dim">API Secret</span><input id="sDnsSecret" type="password" autocomplete="new-password" placeholder="留空则不修改"></div>
              </div>
              <div class="hint" id="dnsProvHint"></div>
            </div>
            <div class="field">
              <label>邮件服务与验证码（Resend / Brevo）</label>
              <div class="grid2">
                <div>
                  <span class="dim">服务商</span>
                  <select id="sMailProvider">
                    <option value="">未启用</option>
                    <option value="resend">Resend</option>
                    <option value="brevo">Brevo</option>
                  </select>
                </div>
                <div><span class="dim">发件人邮箱</span><input id="sMailFrom" placeholder="verify@meoy.top"></div>
              </div>
              <div class="field" style="margin:8px 0 0">
                <span class="dim">API Key</span>
                <input id="sMailKey" type="password" autocomplete="new-password" placeholder="留空则不修改">
                <div class="hint" id="mailHint">发件人需先在服务商处完成域名验证（SPF / DKIM）。</div>
              </div>
              <label class="check" style="margin:8px 0 0">
                <input type="checkbox" id="sMailVerifyRequired">
                <span>注册账号需要邮箱验证码</span>
              </label>
              <div class="hint">未配置邮件服务时，忘记密码验证码功能不可用（会提示联系管理员）。</div>
            </div>
            <div class="field">
              <label>R2 头像公网地址（可选）</label>
              <input id="sR2PublicUrl" placeholder="https://img.meoy.top">
              <div class="hint">留空则头像通过 <span class="mono">/api/avatar/&lt;key&gt;</span> 由 Worker 代理读取（桶无需公开）。
                填写后上传的头像直接外链到该地址，可省 Worker 流量。当前状态：<span id="r2Hint" class="dim">读取中…</span></div>
            </div>
            <div class="field">
              <label>AI 自动审核</label>
              <label class="check" style="margin:0 0 8px">
                <input type="checkbox" id="sAiEnabled">
                <span>启用自动审核（仅对下方根域名生效；通过后无需管理员同意）</span>
              </label>
              <div class="grid2" id="aiConfigGrid" style="margin-bottom:8px">
                <div>
                  <span class="dim">审核服务</span>
                  <select id="sAiProvider" style="margin-top:6px">
                    <option value="custom">自定义 API（OpenAI 兼容网关）</option>
                    <option value="workers-ai">Workers AI（Cloudflare 内置，免 Key）</option>
                  </select>
                </div>
                <div id="aiWorkersHint" style="display:none">
                  <span class="dim">Workers AI 说明</span>
                  <div class="hint" style="margin:4px 0 0">使用 Workers AI 绑定，无需 API Key 或接口地址；需在 <span class="mono">wrangler.toml</span> 配置 <span class="mono">[ai] binding = "AI"</span>。</div>
                </div>
              </div>
              <div class="grid2" id="aiProviderGrid">
                <div id="aiUrlBlock">
                  <span class="dim">接口地址 / Base URL（如 https://host/v1）</span>
                  <input id="sAiUrl" placeholder="https://apihub.agnes-ai.com/v1">
                  <select id="sAiEndpointMode" style="margin-top:6px">
                    <option value="auto">自动：优先 /chat/completions，失败再试其它端点</option>
                    <option value="direct">强制直连：只 POST 填写地址本身（多数网关会 404）</option>
                    <option value="standard">标准 OpenAI：只试 /chat/completions 与 /responses</option>
                  </select>
                </div>
                <div>
                  <span class="dim">审核模型（探测后自动选择，可改选）</span>
                  <input id="sAiModel" placeholder="保存后自动探测 /models">
                  <select id="sAiModelList" style="margin-top:6px"><option value="">— 尚未探测 —</option></select>
                </div>
              </div>
              <div class="field" id="aiKeyBlock" style="margin:8px 0 0">
                <span class="dim">API Key</span>
                <input id="sAiKey" type="password" autocomplete="new-password" placeholder="留空则不修改">
                <div class="hint" id="aiHint">读取中…</div>
              </div>
              <div class="grid2" style="margin-top:8px">
                <div><span class="dim">自动审核的根域名（填 * = 全部）</span><input id="sAiRoots" placeholder="v-1.top"></div>
                <div><span class="dim">不限 DNS 记录数的根域名</span><input id="sAiDnsRoots" placeholder="v-1.top"></div>
              </div>
              <div class="hint"><b>注意：名单里的根域名必须和你实际申请时选的后缀一致</b>；只填了 <span class="mono">v-1.top</span> 时，在 <span class="mono">meoy.top</span> 下申请不会触发 AI。想对所有后缀生效就填 <span class="mono">*</span>。另外 AI 已不再依赖全局「需要审核」开关，即使设为免审核也会照常判定。</div>
              <div class="hint">密钥只存数据库或 Worker Secret <span class="mono">AI_API_KEY</span>，不会写进代码库；后台与公开接口都只回显掩码。审核时会把「AI，你好，你现在要帮我审核一个子域名申请，域名是…，理由：…」发给下面选定的模型，按 <span class="mono">PASS / REJECT</span> 判定。AI 未配置、超时或返回异常时，申请自动回落为人工审核。</div>
              <div class="hint" id="aiModelHint" style="margin:6px 0 0">填好地址与 Key 后点「保存」会自动探测 /models，请从返回的清单里选模型（大小写要一致）。Base URL 本身不是端点，直接 POST 通常返回 404。</div>
              <div class="row" style="gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap">
                <button class="btn sm" id="aiProbeBtn" type="button">探测模型</button>
                <button class="btn sm ghost" id="aiTestBtn" type="button">用此模型测试审核</button>
                <button class="btn sm ghost" id="aiDiagBtn" type="button">一键诊断</button>
                <span class="hint" id="aiTestResult" style="margin:0">每个端点独立超时，成功的地址会被记住后续复用。诊断会列出网关返回的真实模型清单。</span>
              </div>
              <div class="row" style="gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
                <button class="btn sm ghost" id="aiBatchBtn" type="button">立即审核所有待审域名</button>
                <button class="btn sm ghost" id="aiBatchResetBtn" type="button">重试全部（清零失败计数）</button>
                <span class="hint" id="aiBatchHint" style="margin:0">每小时整点自动审核；有新申请时也会立即审核全部待审域名。</span>
              </div>
              <pre class="mono" id="aiDiagOut" style="display:none;white-space:pre-wrap;font-size:12px;line-height:1.7;background:var(--surface-2,#f6f8fc);padding:12px;border-radius:10px;margin:10px 0 0;max-height:260px;overflow:auto"></pre>
            </div>
            <div class="field">
              <label>滥用举报渠道（外部域名 WHOIS 展示）</label>
              <div class="grid2">
                <div><span class="dim">投诉邮箱</span><input id="sAbuseEmail" placeholder="abuse@meoy.top"></div>
                <div><span class="dim">在线举报入口 URL</span><input id="sAbuseUrl" placeholder="https://..."></div>
              </div>
              <div class="hint">查询外部域名并识别到托管平台时，结果下方会展示「滥用与违规举报通道」区块。</div>
            </div>
            <div class="field">
              <label>托管面板域名（CNAME 识别）</label>
              <div class="grid2">
                <div><span class="dim">面板域名</span><input id="sPanelDomain" placeholder="dash.domain.meoy.top"></div>
                <div><span class="dim">显示名称</span><input id="sPanelName" placeholder="Noxc 面板"></div>
              </div>
              <div class="hint">外部域名 WHOIS 会探测 CNAME 指向；指向该域名时显示你设定的名称（如
                <span class="mono">meoy.top CNAME dash.domain.meoy.top</span> → 显示「Noxc 面板」）。
                Vercel / Netlify / GitHub Pages 等常见平台自动识别，无需配置。</div>
            </div>
            <div class="field">
              <label>DNSHE API 凭证（查询 DNSHE 系域名）</label>
              <div class="grid2">
                <div><span class="dim">API Key</span><input id="sDnsheKey" type="text" autocomplete="off" placeholder="cfsd_..."></div>
                <div><span class="dim">API Secret</span><input id="sDnsheSecret" type="password" autocomplete="new-password" placeholder="留空则不修改"></div>
              </div>
              <div class="hint" id="dnsheHint"></div>
            </div>
            <div class="field">
              <label>AnyNS（n.ht 社区）· 站点级 DNS 管理 API</label>
              <div class="hint" style="margin-bottom:10px">
                填入 anyns.io 面板创建的 <b>管理令牌</b>（<span class="mono">nhtdns_</span> 开头）后，
                下面「生效根域名」的 DNS 记录会直接写进 AnyNS 的 zone，用户无需自带 key。
                DDNS / ACME 令牌不能用于管理接口。令牌只存服务端，页面只回掩码；
                Worker Secret <span class="mono">ANYNS_API_TOKEN</span> 优先级更高。
                <b>保存后到下方「根域名管理」点「从 AnyNS 拉取域名」</b>，勾选即可把域名添加或切换为 AnyNS 后端。
              </div>
              <div style="margin-bottom:8px">
                <span class="dim">管理令牌</span>
                <input id="sAnynsToken" type="password" autocomplete="new-password" placeholder="留空则不修改">
              </div>
              <div class="grid2" style="margin-bottom:8px">
                <div><span class="dim">生效根域名（逗号分隔，默认 meoy.top）</span><input id="sAnynsRoots" type="text" autocomplete="off" placeholder="meoy.top"></div>
                <div><span class="dim">Zone ID（可选，留空则按域名自动查）</span><input id="sAnynsZoneId" type="text" autocomplete="off" placeholder="4821"></div>
              </div>
              <div style="margin-bottom:8px">
                <span class="dim">多根 Zone 映射（可选）</span>
                <input id="sAnynsZoneIds" type="text" autocomplete="off" placeholder="meoy.top:4821,noxc.uk:4822">
              </div>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px">
                <input id="sAnynsClearToken" type="checkbox"> 清除已保存的令牌
              </label>
              <div class="hint" style="margin:10px 0 8px;border-top:1px solid var(--zx-hair);padding-top:10px">
                <b>「暂停解析」维护开关</b>：meoy.top 迁移已完成，<b>保持第一格留空即全部正常解析</b>。
                以后需要临时冻结某个后缀时再填（该后缀的子域名会显示「暂停解析」并暂停用户编辑 DNS 记录），
                <b>清空即一次性恢复</b>，不用改数据库。
              </div>
              <div class="grid2">
                <div><span class="dim">暂停解析根域名（留空 = 全部恢复）</span><input id="sDnsPausedRoots" type="text" autocomplete="off" placeholder="留空 = 解析正常"></div>
                <div><span class="dim">维护提示文案（可选）</span><input id="sMigrationNotice" type="text" autocomplete="off" placeholder="仅暂停时显示"></div>
              </div>
              <div class="hint" id="dnsPauseStateHint"></div>
              <div class="hint" id="anynsHint"></div>
            </div>

            <div class="field" id="energySettingsCard">
              <label>NodeLoc 能量兑换 · 官方能量星球支付</label>
              <div class="hint" style="margin-bottom:10px">
                在 <span class="mono">www.nodeloc.com/payment/applications</span> 创建支付应用（信任等级 ≥ 白银、需管理员审批），
                把 <span class="mono">pay_</span> 应用编号与 <span class="mono">tk_</span> 令牌填在下面，
                并把应用回调地址设为下方显示的 <span class="mono">/api/energy/callback</span>。
                <b>在此填写并保存即可生效，无需配置环境变量或 Worker Secret</b>；令牌仅返回掩码，不会进入公开配置。
              </div>
              <div id="sNlPayModeHint" class="hint" style="margin:0 0 8px;padding:8px 10px;border-radius:10px"></div>
              <div class="hint" style="margin:0 0 10px">
                <b>只填这四个</b> —— 对应 NodeLoc「应用详情」里的
                <b>商户号 / 密钥 / 应用编号 / 原生接口令牌</b>。
                填齐 <span class="mono">pay_</span> + <span class="mono">tk_</span> 就自动走原生（推荐，支持积分→能量转出）；
                只填商户号 + 密钥就自动走易支付；<b>四个都填也不会冲突</b>。
                协议、端点、汇率、回调、套餐等都已配好默认值，收在下面「高级设置」里，一般不用动。
              </div>
              <div class="grid2" id="sNlFourCredentials">
                <div><span class="dim">① 商户号（详情「商户号」）</span><input id="sNlPayEpayPid" type="text" autocomplete="off" placeholder="例如 61"></div>
                <div><span class="dim">② 密钥（详情点「显示 / 复制」）</span><input id="sNlPayEpayKey" type="password" autocomplete="new-password" placeholder="留空 = 不修改已保存的密钥"></div>
                <div><span class="dim">③ 应用编号（详情「应用编号」pay_）</span><input id="sNlPayAppId" type="text" autocomplete="off" placeholder="pay_..."></div>
                <div><span class="dim">④ 令牌（详情「原生接口令牌」tk_）</span><input id="sNlPayToken" type="password" autocomplete="new-password" placeholder="留空 = 不修改已保存的令牌"></div>
              </div>
              <div style="margin:10px 0">
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px"><input id="sNlPayEnabled" type="checkbox"> 启用「能量 → 本站积分」收银台</label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:16px"><input id="sNlPayOutEnabled" type="checkbox"> 启用「积分 → NodeLoc 能量」转出</label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:16px"><input id="sNlDebtGate" type="checkbox"> 欠能量用户功能闸门（付回即解除）</label>
              </div>
              <div class="hint" style="margin:0 0 8px">
                <b>功能闸门</b>：用积分兑换过能量、还没付回的账号，登录后会看到全屏提示，
                <b>除「付回能量」外所有功能接口一律 403</b>；付回并服务端查单确认后自动解锁。
                这是<b>暂时性</b>限制，取消勾选即可关闭；管理员不受限制。
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <button class="btn primary" id="btnEnergySave" type="button">保存</button>
                <button class="btn sm ghost" id="btnEnergyRefresh" type="button">刷新订单</button>
              </div>
              <div class="hint" id="energyHint" style="margin-top:8px">载入中…</div>
              <div id="sNlEmergencyBar" class="hint" style="margin:10px 0 8px;padding:8px 10px;border-radius:10px"></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
                <button class="btn sm ghost" id="btnEnergyPause" type="button">紧急止血（关闭转出）</button>
                <button class="btn sm" id="btnEnergyBatchRefund" type="button">全部退回（生成付回单）</button>
                <button class="btn sm ghost" id="btnEnergyDispute" type="button">标记争议 / 导出清单</button>
              </div>
              <div class="hint" style="margin:0 0 8px">
                <b>关于「退回能量」的硬限制</b>：能量已通过官方 <span class="mono">transfer</span>
                真实转入对方 NodeLoc 账户，NodeLoc <b>没有从用户账户反向扣回能量</b>的接口，
                本站也无法单方面收回。「全部退回」会给每笔生成「付回等量能量」的收银台订单，
                对方付回、服务端查单确认后，能量才回应用余额、积分才原额返还；
                「标记争议」则冻结积分并导出清单，方便你向 NodeLoc 交涉追回。
                三个按钮都会先<b>关闭转出</b>止血，避免边退边被继续拿走。
              </div>

              <details id="sNlAdvanced" style="margin:12px 0 10px;border:1px solid var(--zx-hair);border-radius:10px;padding:8px 12px">
                <summary style="cursor:pointer;font-size:13px">高级设置（一般不用改 · 已配好默认值）</summary>
                <div class="hint" style="margin:8px 0">
                  <b>官方流程</b>：能量星球点「新建应用」→ 填<b>一个回调地址</b> → <b>等管理员审核通过</b> →
                  打开「详情」同时拿到上面四个凭据。令牌只在生成时显示一次，<b>别随手点「重新生成」</b>，
                  换发后旧令牌立即失效。密钥在详情里是掩码，需点「显示 / 复制」拿明文；
                  密钥等同支付凭据，<b>不要贴进工单或公开场合</b>，在站点设置填写一次即可。
                  <br>详情里那一个「回调地址」按协议建议：原生 →
                  <span class="mono" id="sNlSetupCbHint">/api/energy/callback</span>；易支付 →
                  <span class="mono">/api/energy/notify</span>。
                  <b>已登记成 /api/energy/callback 也不用回去改</b>：两个端点都兼容易支付异步通知，
                  带 <span class="mono">trade_status</span> 的回纯文本 <span class="mono">success</span>，
                  浏览器回跳 302 回页面。<span class="mono">return_url</span> 是下单时传的参数，不用预先登记。
                  <br>易支付端点按详情给的选：「易支付地址」是 <span class="mono">submit.php</span> 就选浏览器跳转；
                  <span class="mono">pay/create</span> 是 V2 服务器下单（<span class="mono">code:0</span>、
                  收银页在 <span class="mono">pay_info</span>）；查单状态
                  <span class="mono">1 已付 / 2 已退款 / 0 其他</span>。
                  <b>money 是应用所设币种的金额</b>，汇率决定一个币种单位折多少能量，
                  在应用<b>编辑页</b>查看更新。转出只有原生接口支持，始终要 pay_ / tk_。
                </div>
                <div class="grid2">
                  <div><span class="dim">接入协议（默认自动，按四个凭据判定）</span><select id="sNlPayProtocol">
                    <option value="auto">自动（推荐 · 填哪组用哪组）</option>
                    <option value="native">强制原生接口</option>
                    <option value="epay">强制易支付兼容</option>
                  </select></div>
                  <div id="sNlSignTypeCell"><span class="dim">易支付签名方式</span><select id="sNlPaySignType">
                    <option value="MD5">MD5（页面默认，参数排序后拼密钥）</option>
                    <option value="RSA">RSA · SHA256WithRSA（V2）</option>
                  </select></div>
                </div>
                <div id="sNlEpayEndpointRow" class="grid2" style="margin-top:8px">
                  <div><span class="dim">易支付下单端点（详情给的地址）</span><select id="sNlPayEpayEndpoint">
                    <option value="create">V2 服务器下单 /payment/api/pay/create（code:0 · pay_info）</option>
                    <option value="submit">应用详情「易支付地址」/payment/api/submit.php（浏览器跳转）</option>
                    <option value="mapi">旧版服务器下单 /payment/api/mapi.php（code:1 · payurl）</option>
                  </select></div>
                  <div><span class="dim">查单接口</span><input type="text" value="/payment/api/pay/query（统一用 out_trade_no）" disabled></div>
                </div>
                <div class="grid2" style="margin-top:8px">
                  <div><span class="dim">1 个应用币种单位 = 多少能量（详情汇率）</span><input id="sNlPayEnergyPerMoney" type="number" min="1" placeholder="100"></div>
                  <div><span class="dim">平台公钥 PEM（RSA 验通知用）</span><input id="sNlPayPlatformPub" type="text" autocomplete="off" placeholder="-----BEGIN PUBLIC KEY-----"></div>
                  <div><span class="dim">全站每日转出能量上限（0 = 不限，防刷）</span><input id="sNlPayOutDailyCap" type="number" min="0" placeholder="1000"></div>
                </div>
                <div id="sNlEpayExtra" style="margin-top:8px">
                  <div><span class="dim">异步通知 notify_url（易支付；留空 = 自动生成）</span><input id="sNlPayNotifyUrl" type="text" autocomplete="off" placeholder="https://.../api/energy/notify"></div>
                </div>
                <div class="grid2" style="margin-top:8px">
                  <div><span class="dim">每 100 能量兑换积分数</span><input id="sNlPayPointsPer100" type="number" min="1" placeholder="100"></div>
                  <div><span class="dim">每 1 能量消耗积分数</span><input id="sNlPayOutPointsPerEnergy" type="number" min="1" placeholder="3"></div>
                  <div><span class="dim">转出单次最小能量</span><input id="sNlPayOutMin" type="number" min="1" placeholder="10"></div>
                  <div><span class="dim">转出单次最大能量</span><input id="sNlPayOutMax" type="number" min="1" placeholder="2000"></div>
                  <div><span class="dim">能量套餐（逗号分隔）</span><input id="sNlPayPackages" type="text" autocomplete="off" placeholder="100,500,1000"></div>
                  <div><span class="dim">回调地址（留空 = 自动用当前站点）</span><input id="sNlPayCallbackUrl" type="text" autocomplete="off" placeholder="https://..."></div>
                </div>
                <div style="margin:8px 0">
                  <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px"><input id="sNlPayClearEpayKey" type="checkbox"> 清除已保存的易支付密钥</label>
                  <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:16px"><input id="sNlPayClearToken" type="checkbox"> 清除已保存令牌</label>
                </div>
                <div class="hint">回调地址必须 <b>https</b> 且公网可达；收款的平台手续费与转出的转账手续费都由支付应用申请人承担，不从用户积分里扣。订单 30 分钟过期，服务端验签 + 主动查单后才入账。</div>
              </details>

              <div class="hint" style="margin:10px 0 8px;border-top:1px solid var(--zx-hair);padding-top:10px">
                <b>最近 100 笔能量订单</b>：待支付订单可强制补查单；已入账订单可全额退款（能量原路退回、积分回滚）。
              </div>
              <div class="tablewrap" id="energyOrderBox"><div class="hint">载入中…</div></div>
            </div>

            <div class="field">
              <label>域名价格（NL / 个）</label>
              <div class="hint" style="margin-bottom:8px"><b>积分制度已取消</b>：本站自有后缀下所有域名一律用
                NodeLoc 能量（NL）支付，付款走官方收银台、服务端确认到账后自动开通。
                这里改的是<b>每个域名的价格</b>，保存即生效；注册页、/check、下单与查单共用同一份判定。
                zerexa 合作域名（fj.kg / awa.bz / 3fmc …）按合作方限时价另计，不受此价影响。</div>
              <div><span class="dim">本站域名价格（NL / 个，默认 10）</span><input id="sNlFlatPrice" type="number" min="1" max="1000000" placeholder="10" value="${esc(s.nl_flat_price ?? '10')}"></div>
              <div class="hint" style="margin-top:6px">只接受正整数；不提供「0 = 关闭」入口，避免把旧支付渠道放回来。</div>
              <label class="check" style="margin-top:10px"><input id="sFreeRegister" type="checkbox" ${String(s.free_register_enabled ?? '1') !== '0' ? 'checked' : ''}> <b>本站自有域名免费注册 · AI 自动审核</b></label>
              <div class="hint" style="margin-top:6px">开启后本站自有后缀免费注册，提交时由 AI 审核，通过后立即开通，不扣 NL 或积分；未配置 AI 时按免审核放行并明确标注。合作方后缀（fj.kg / awa.bz / 3fmc …）仍按限时价走 NL 收银台。关闭后恢复统一价与原审核方式。</div>
            </div>
            <div class="field">
              <label>保留域名</label>
              <div><span class="dim">额外保留名称</span><input id="sReservedLabels" type="text" autocomplete="off" placeholder="例如：pay,live,lab" value="${esc(s.reserved_labels || '')}"></div>
              <div class="hint">系统基线始终生效，包含 ai、dash、nic、www、mail、admin、whois 等，不能在这里删除。</div>
              <div class="hint">用逗号分隔，保存后立即生效；管理员仍可自建保留名称。留空使用系统基线。</div>
            </div>
            <div class="field">
              <label>注册验证</label>
              <div><label class="check" style="margin-top:2px"><input type="checkbox" id="sCaptchaEnabled" ${String(s.captcha_enabled ?? '1') !== '0' ? 'checked' : ''}> 注册域名前需要完成滑块拼图验证</label></div>
              <div style="margin-top:8px"><span class="dim">验证图库</span><input id="sCaptchaImages" type="text" autocomplete="off" placeholder="typhoon,meoy,miku,cloud" value="${esc(s.captcha_images || 'typhoon,meoy,miku,cloud')}"></div>
              <div class="hint">可选 typhoon / meoy / miku / cloud，逗号分隔，随机抽一张；留空恢复全部。管理员自建域名不经过验证，关闭后全链路放行。</div>
            </div>
            <div class="field">
              <label>第三方登录 · NodeLoc</label>
              <div><label class="check" style="margin-top:2px"><input type="checkbox" id="sNodelocEnabled" ${String(s.nodeloc_enabled ?? '0') === '1' ? 'checked' : ''}> 登录页显示「使用 NodeLoc 登录」</label></div>
              <div class="grid2" style="margin-top:8px">
                <div><span class="dim">Client ID</span><input id="sNodelocClientId" type="text" autocomplete="off" placeholder="应用管理页复制" value="${esc(s.nodeloc_client_id || '')}" ${d.nodeloc?.fromEnv ? 'disabled' : ''}></div>
                <div><span class="dim">Client Secret</span><input id="sNodelocClientSecret" type="password" autocomplete="new-password" placeholder="${d.nodeloc?.secretSet ? '已配置 ' + esc(d.nodeloc.secretMasked) + '（留空不修改）' : '留空则不修改'}" ${d.nodeloc?.fromEnv ? 'disabled' : ''}></div>
              </div>
              <div class="hint">在 <a href="https://www.nodeloc.com/oauth-provider/applications" target="_blank" rel="noopener">NodeLoc 应用管理页</a> 创建应用（需黄金会员 TL2 及以上）。回调 URI 必须逐字符填：<b>${esc(d.nodeloc?.callbackUrl || '/oauth/nodeloc/callback')}</b></div>
              <div style="margin-top:8px">
                <label class="check"><input type="checkbox" id="sNodelocAutoRegister" ${String(s.nodeloc_auto_register ?? '1') !== '0' ? 'checked' : ''}> 首次登录自动创建本地账号</label>
                <div class="hint" style="margin-top:6px">email 权限为必需项（恒开）：账号邮箱直接用 NodeLoc 返回的真实邮箱，不再生成内部乱码地址。请在 <a href="https://www.nodeloc.com/oauth-provider/applications" target="_blank" rel="noopener">NodeLoc 应用管理页</a> 为应用勾选 email 权限。</div>
              </div>
              <div style="margin-top:8px"><span class="dim">自定义回调地址（可选）</span><input id="sNodelocRedirectUri" type="text" autocomplete="off" placeholder="留空则使用上方地址" value="${esc(s.nodeloc_redirect_uri || '')}"></div>
              <div class="hint">关闭自动建号后，访客需先用邮箱注册，再到「个人资料 → 第三方账号」绑定。状态：<span>${d.nodeloc?.ready ? '已就绪' : '未就绪（需开启并填齐 Client ID / Secret）'}</span>${d.nodeloc?.fromEnv ? ' · 凭据来自 Worker 环境变量，后台只读' : ''}</div>
              <div class="hint">Secret 只保存在服务端，页面只显示掩码。</div>
              <div class="field" style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px">
                <label>备用网址 · 多套 NodeLoc 应用</label>
                <div class="hint">站点有多个访问域名（主域名 / 备用网址）时，<b>每个域名要在 NodeLoc 各建一个应用</b>，回调 URI 分别登记为 <span class="mono">https://&lt;该域名&gt;/oauth/nodeloc/callback</span>。登录时按当前访问域名自动选对应的一套，state Cookie 与回调落在同一域名，不会再「对应不上」。<b>用户身份仍按 NodeLoc 的稳定 id 归并</b>，换网址不会变成两个账号。</div>
                <div id="nodelocProfilesBox" style="margin-top:8px">
                  ${(d.nodeloc?.profiles || []).map((p: any) => oauthProfileRow(p, '/oauth/nodeloc/callback')).join('')}
                </div>
                <button type="button" class="btn sm" id="nodelocProfilesAdd">+ 添加备用网址</button>
                <div class="hint" style="margin-top:8px">当前已配置的回调地址清单（复制到 NodeLoc 应用管理页）：<br>${(d.nodeloc?.callbackUrls || []).length
                  ? (d.nodeloc?.callbackUrls || []).map((u: string) => '<span class="mono">' + esc(u) + '</span>').join('<br>')
                  : '<span class="dim">暂无（未配置时，默认仍用上方主域名回调）</span>'}</div>
              </div>
            </div>
            <div class="field">
              <label>第三方登录 · GitHub</label>
              <div><label class="check" style="margin-top:2px"><input type="checkbox" id="sGithubEnabled" ${String(s.github_enabled ?? '0') === '1' ? 'checked' : ''}> 启用 GitHub 登录与「个人资料 → 绑定 GitHub」</label></div>
              <div class="grid2" style="margin-top:8px">
                <div><span class="dim">Client ID</span><input id="sGithubClientId" type="text" autocomplete="off" placeholder="OAuth App 的 Client ID" value="${esc(s.github_client_id || '')}" ${d.github?.fromEnv ? 'disabled' : ''}></div>
                <div><span class="dim">Client Secret</span><input id="sGithubClientSecret" type="password" autocomplete="new-password" placeholder="${d.github?.secretSet ? '已配置 ' + esc(d.github.secretMasked) + '（留空不修改）' : '留空则不修改'}" ${d.github?.fromEnv ? 'disabled' : ''}></div>
              </div>
              <div class="hint">在 <a href="https://github.com/settings/developers" target="_blank" rel="noopener">GitHub → Developer settings → OAuth Apps</a> 创建应用。回调 URI 必须逐字符填：<b>${esc(d.github?.callbackUrl || '/oauth/github/callback')}</b>；授权 scope 需要 <span class="mono">read:user user:email public_repo</span>（最后一项用于校验 Star）。</div>
              <div class="grid2" style="margin-top:8px">
                <div><span class="dim">Star 奖励仓库（owner/repo）</span><input id="sGithubStarRepo" type="text" autocomplete="off" placeholder="wcvjk8tnz8-create/Noxc" value="${esc(s.github_star_repo || 'wcvjk8tnz8-create/Noxc')}"></div>
                <div><span class="dim">Star 后奖励配额</span><input id="sGithubStarBonus" type="number" min="0" max="100" step="1" value="${esc(s.github_star_bonus ?? '5')}"></div>
              </div>
              <div class="hint">用户绑定 GitHub 后，在个人资料里点「领取 Star 奖励」；后端实时向 GitHub 校验确实点了 Star，每个本地账号只能领一次，奖励直接加到域名配额上。绑定本身不加配额。</div>
              <div class="field" style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px">
                <label>备用网址 · 多套 GitHub OAuth App</label>
                <div class="hint">多个访问域名请<b>在 GitHub → OAuth Apps 各建一个应用</b>，回调 URL 分别填 <span class="mono">https://&lt;该域名&gt;/oauth/github/callback</span>。按当前域名自动选组，回调与 state Cookie 同域；<b>GitHub user id 不变</b>，换网址仍是同一个本地账号。</div>
                <div id="githubProfilesBox" style="margin-top:8px">
                  ${(d.github?.profiles || []).map((p: any) => oauthProfileRow(p, '/oauth/github/callback')).join('')}
                </div>
                <button type="button" class="btn sm" id="githubProfilesAdd">+ 添加备用网址</button>
                <div class="hint" style="margin-top:8px">当前已配置的回调地址清单（复制到 GitHub OAuth App）：<br>${(d.github?.callbackUrls || []).length
                  ? (d.github?.callbackUrls || []).map((u: string) => '<span class="mono">' + esc(u) + '</span>').join('<br>')
                  : '<span class="dim">暂无（未配置时，默认仍用上方主域名回调）</span>'}</div>
              </div>
              <div style="margin-top:8px">
                <label class="check"><input type="checkbox" id="sGithubAutoRegister" ${String(s.github_auto_register ?? '1') !== '0' ? 'checked' : ''}> 首次用 GitHub 登录时自动创建本地账号</label>
              </div>
              <div style="margin-top:8px"><span class="dim">自定义回调地址（可选，须 https）</span><input id="sGithubRedirectUri" type="text" autocomplete="off" placeholder="留空则使用上方地址" value="${esc(s.github_redirect_uri || '')}"></div>
              <div class="hint">状态：<span>${d.github?.ready ? '已就绪' : '未就绪（需开启并填齐 Client ID / Secret）'}</span>${d.github?.fromEnv ? ' · 凭据来自 Worker 环境变量，后台只读' : ''}。Secret 与用户 access_token 只保存在服务端，页面只显示掩码。</div>
            </div>
            <div class="field">
              <label>用户配额</label>
              <div class="grid2">
                <div><span class="dim">新用户默认配额</span><input id="sDefaultQuota" type="number" min="-1" max="10000" step="1" value="${esc(s.default_quota ?? '5')}"></div>
                <div><span class="dim">同步到现有普通用户</span><label class="check" style="margin-top:6px"><input type="checkbox" id="sApplyQuota"> 覆盖所有现有普通用户的单独配额</label></div>
              </div>
              <div class="hint">填 -1 = 不限量；0 = 不允许申请。只影响新注册用户；勾选同步会覆盖所有现有普通用户的单独配额（管理员始终不限）。</div>
            </div>
            <div class="field">
              <label>按根域名设置每人注册次数</label>
              <div class="grid2" id="rootRegLimitsBox">
                ${(Array.isArray(d.rootDomains) ? d.rootDomains : []).map(function(r){
                  var rl = d.rootRegLimits || {};
                  var has = Object.prototype.hasOwnProperty.call(rl, r);
                  return '<div><span class="dim">.' + esc(String(r).toUpperCase()) + '</span>'
                    + '<input class="root-reg-limit-input" data-root="' + esc(r) + '" type="number" min="-1" max="10000" step="1" value="' + esc(has ? String(rl[r]) : '') + '" placeholder="留空 = 不限制"></div>';
                }).join('') || '<div class="hint">当前没有生效的根域名</div>'}
              </div>
              <div class="hint">填 <b>1</b> = 每人只能注册该后缀一次；填 <b>-1</b> = 每人无限次；<b>0</b> = 禁止申请该后缀；留空 = 不限制。按累计申请次数计，释放域名不退还次数；从设置生效后开始累计，<b>已注册用户与已有域名不受影响</b>。管理员开通不受限。</div>
            </div>
            <div class="field">
              <label>按后缀单独暂停新申请</label>
              <div class="grid2" id="rootApplyPausedBox">
                ${(Array.isArray(d.rootDomains) ? d.rootDomains : []).map(function(r){
                  var paused = (d.rootApplyPaused || []).indexOf(String(r).toLowerCase()) >= 0;
                  var forced = d.rootApplyPausedFromEnv && (d.rootApplyPaused || []).indexOf(String(r).toLowerCase()) >= 0;
                  return '<label class="check"><input type="checkbox" class="root-apply-paused-input" data-root="' + esc(r) + '"'
                    + (paused ? ' checked' : '') + (forced ? ' disabled' : '') + '><span>.' + esc(String(r).toUpperCase()) + ' 暂停申请</span></label>';
                }).join('') || '<div class="hint">当前没有生效的根域名</div>'}
              </div>
              <div class="hint">勾选后<b>只有该后缀不再接受新的域名申请</b>，其它后缀照常开放。首页后缀卡片标「暂停申请」、注册页切到该后缀会锁定并提示。<b>已注册域名的 DNS 记录、续期、转移、展示与签到全部不受影响</b>；WHOIS 仍可查询；管理员仍可自建。${d.rootApplyPausedFromEnv ? '<br><span class="badge warn">部分后缀由环境变量 ROOT_APPLY_PAUSED 强制暂停，后台不可取消。</span>' : ''}</div>
            </div>
            <div class="field">
              <label>全局字体（中文字体）</label>
              <div class="grid2">
                <div>
                  <span class="dim">正文字体</span>
                  <select id="sFontBody">
                    <option value="system"${(s.font_body || 'system') === 'system' ? ' selected' : ''}>系统默认（苹方 / 微软雅黑）</option>
                    <option value="noto"${s.font_body === 'noto' ? ' selected' : ''}>思源黑体 Noto Sans SC</option>
                    <option value="lxgw"${s.font_body === 'lxgw' ? ' selected' : ''}>霞鹜文楷 LXGW WenKai</option>
                    <option value="zcool"${s.font_body === 'zcool' ? ' selected' : ''}>站酷快乐体（圆润，偏标题）</option>
                  </select>
                </div>
                <div>
                  <span class="dim">标题字体</span>
                  <select id="sFontDisplay">
                    <option value="zcool"${(s.font_display || 'zcool') === 'zcool' ? ' selected' : ''}>站酷快乐体（圆润活泼）</option>
                    <option value="system"${s.font_display === 'system' ? ' selected' : ''}>系统默认（苹方 / 微软雅黑）</option>
                    <option value="noto"${s.font_display === 'noto' ? ' selected' : ''}>思源黑体 Noto Sans SC</option>
                    <option value="lxgw"${s.font_display === 'lxgw' ? ' selected' : ''}>霞鹜文楷 LXGW WenKai</option>
                  </select>
                </div>
              </div>
              <div class="hint">全局生效：前台、WHOIS、管理后台、条款页全部应用。拉丁字母与数字始终使用 Redaction 35（像素感），中文字体只接管中文字符。切换后刷新页面即可看到。</div>
            </div>
            <div class="field">
              <label>WHOIS 持有人邮箱</label>
              <select id="sWhois" style="max-width:260px">
                <option value="masked"${(s.whois_holder || 'masked') === 'masked' ? ' selected' : ''}>脱敏显示（ab***@gmail.com）</option>
                <option value="none"${s.whois_holder === 'none' ? ' selected' : ''}>不显示</option>
                <option value="full"${s.whois_holder === 'full' ? ' selected' : ''}>完整公开</option>
              </select>
              <div class="hint">本人与管理员始终可见完整地址，不受此项影响。</div>
            </div>
            <div class="field">
              <label>Spaceship 域名注册商（自动发现域名）</label>
              <div class="grid2">
                <div><span class="dim">API 地址</span><input id="sSpUrl" placeholder="https://spaceship.dev/api"></div>
                <div><span class="dim">API Key</span><input id="sSpKey" type="text" autocomplete="off" placeholder="留空则不修改"></div>
              </div>
              <div class="field" style="margin:8px 0 0">
                <span class="dim">API Secret</span><input id="sSpSecret" type="password" autocomplete="new-password" placeholder="留空则不修改">
                <div class="hint" id="spHint">在 Spaceship → API Manager 创建 Key（需 domains 读取权限）。本站只读取域名列表，不注册、不续费、不改 NS。</div>
              </div>
              <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
                <button class="btn sm" id="spTest" type="button">测试连接</button>
                <button class="btn sm primary" id="spFetch" type="button">拉取我的域名</button>
              </div>
              <div class="hint" id="spRoots" style="margin-top:8px">当前根域名：读取中…</div>
            </div>
            <div class="field">
              <label>新域名申请开关</label>
              <label class="check"><input type="checkbox" id="sApplyPaused"${d.applyPaused ? ' checked' : ''}${d.applyPausedFromEnv ? ' disabled' : ''}><span>暂停新域名申请</span></label>
              <div class="hint">暂停后普通用户无法提交新的子域名申请（注册页会锁定并展示下方提示语）；<b>已注册域名的 DNS 记录、续期、转移等全部不受影响</b>，管理员仍可自建域名。${d.applyPausedFromEnv ? '<br><span class="badge warn">已由环境变量 APPLY_PAUSED 强制开启，后台不可修改。</span>' : ''}</div>
              <div style="margin-top:8px"><span class="dim">暂停提示语（留空用默认文案）</span><input id="sApplyPausedMsg" maxlength="200" placeholder="站点已暂停新域名申请，请稍后再试。" value="${esc(d.applyPausedMessage || '')}"></div>
            </div>
            <div class="field">
              <label>根域名管理</label>
              <div id="rootAdmin" style="margin:2px 0 8px">读取中…</div>
              <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 8px">
                <button class="btn sm" id="anFetch" type="button">从 AnyNS 拉取域名</button>
                <span class="dim" style="font-size:12px">用「站点设置 → AnyNS」里的管理令牌拉取账号下的解析区域，勾选后即可添加为根域名或切换为 AnyNS 后端</span>
              </div>
              <div class="hint">移除后该后缀立即从注册页、WHOIS 与 DNS 中消失；环境变量配置的后缀写入屏蔽名单，可随时「恢复」。已注册的子域名不受影响，至少需保留一个根域名。每行右侧下拉可切换该后缀的 DNS 写入后端（<b>AnyNS / Cloudflare / Spaceship</b>）。</div>
            </div>
            <div class="alert info" style="margin-bottom:10px">
              <b>合作方深度接入已移到独立页</b>：点上方「合作方接入」标签（就在「站点设置」隔壁）配置 nic.fj.kg / Zerexa、同步 OpenAPI、从对方加载可注册后缀并勾选开放哪些。
            </div>

            <div class="alert info" style="margin-bottom:12px">
              Logo 可以是站内路径（<span class="mono">/img/logo.jpg</span>）或外链图片地址（<span class="mono">https://…</span>）。
              想换成本地图，把图片放进仓库的 <span class="mono">public/img/</span> 再推一次即可。<br>
              图标建议用 <span class="mono">.ico</span>（兼容最好，浏览器默认会请求 <span class="mono">/favicon.ico</span>），
              也可以用 <span class="mono">.png</span>。
            </div>
            <div class="row">
              <button class="btn primary" id="saveSet">保存</button>
              <button class="btn" id="resetLogo">恢复默认 Logo</button>
              <button class="btn ghost" id="reloadLogo">刷新预览</button>
            </div>
          </td>
        </tr>`;
      /* Z.102 · Noxc OAuth 应用：站点设置里的独立卡片，不进大设置 payload */
      tb.insertAdjacentHTML('beforeend', OAUTH_CARD_HTML);
      void mountOAuthCard();
      /* Z.147 · 站点策略卡：注册 / 签到 / 短域名 / 外观一张卡改完 */
      tb.insertAdjacentHTML('beforeend', POLICY_CARD_HTML);
      void mountPolicyCard();
      /* AI 模型探测：填好地址 / Key → 拉 /models → 自动选定一个 → 下拉改选。
         useTyped=true 时把「还没保存」的 Key 临时带上去探测，但不写进数据库。 */
      const aiModelHint = document.getElementById('aiModelHint');
      const aiModelList = document.getElementById('sAiModelList') as HTMLSelectElement | null;
      const aiModelInput = document.getElementById('sAiModel') as HTMLInputElement | null;

      /* 审核服务联动：Workers AI 不需要地址 / Key / 端点模式，隐藏它们，
         并把模型清单直接换成 Cloudflare 内置模型；自定义网关则反之。 */
      const syncAiProvider = (p?: string, workersModels?: string[]): boolean => {
        const sel = document.getElementById('sAiProvider') as HTMLSelectElement | null;
        const provider = p || sel?.value || 'custom';
        if (sel) sel.value = provider;
        const isWorkers = provider === 'workers-ai';
        const show = (id: string, visible: boolean) => {
          const el = document.getElementById(id);
          if (el) el.style.display = visible ? '' : 'none';
        };
        show('aiUrlBlock', !isWorkers);
        show('aiKeyBlock', !isWorkers);
        show('aiWorkersHint', isWorkers);
        const grid = document.getElementById('aiProviderGrid');
        if (grid) grid.style.gridTemplateColumns = isWorkers ? '1fr' : '';
        if (aiModelInput) {
          aiModelInput.placeholder = isWorkers
            ? '保存后自动选择 Workers AI 模型' : '保存后自动探测 /models';
        }
        if (aiModelHint) {
          aiModelHint.textContent = isWorkers
            ? 'Workers AI 使用 Cloudflare 内置模型，点「探测模型」可即时列出（无需联网、无需 Key）。'
            : '填好地址与 Key 后点「保存」会自动探测 /models，请从返回的清单里选模型（大小写要一致）。Base URL 本身不是端点，直接 POST 通常返回 404。';
        }
        const keyHint = document.getElementById('aiHint');
        if (isWorkers && keyHint) {
          keyHint.innerHTML = '<span class="badge ok">无需配置</span> Workers AI 直接调用 Cloudflare 绑定，不读取 API Key。';
        }
        if (isWorkers && aiModelList && workersModels && workersModels.length) {
          const cur = aiModelList.value;
          aiModelList.innerHTML = '<option value="">— 选择模型 —</option>'
            + workersModels.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
          if (workersModels.includes(cur)) aiModelList.value = cur;
        }
        const testResult = document.getElementById('aiTestResult');
        if (testResult) {
          testResult.textContent = isWorkers
            ? '自检直接调用 env.AI.run，无外部网络请求。'
            : '每个端点独立超时，成功的地址会被记住后续复用。诊断会列出网关返回的真实模型清单。';
        }
        return isWorkers;
      };
      const aiProviderSel = document.getElementById('sAiProvider') as HTMLSelectElement | null;
      if (aiProviderSel) {
        aiProviderSel.onchange = () => { syncAiProvider(); };
      }

      /* 手填 / 改选的模型名是未保存编辑：探测与自检同步都不许覆盖，
         保存成功后才清 dirty，允许探测自动选定。 */
      let aiModelDirty = false;
      if (aiModelInput) aiModelInput.addEventListener('input', () => { aiModelDirty = true; });

      const probeModels = async (useTyped: boolean) => {
        const payload: Record<string, string> = {};
        // 带上「刚在下拉里选、还没保存」的 provider，让探测即时按新模式走
        payload.aiProvider = (document.getElementById('sAiProvider') as HTMLSelectElement)?.value || 'custom';
        if (useTyped) {
          payload.aiUrl = (document.getElementById('sAiUrl') as HTMLInputElement)?.value.trim() || '';
          payload.aiEndpointMode = (document.getElementById('sAiEndpointMode') as HTMLSelectElement)?.value || 'auto';
          const k = (document.getElementById('sAiKey') as HTMLInputElement)?.value.trim() || '';
          if (k && !k.startsWith('••')) payload.aiApiKey = k;
        }
        if (aiModelHint) aiModelHint.textContent = '正在探测模型…';
        try {
          const r = await api.post('/api/admin/ai-models', payload);
          if (!aiModelList) return;
          // 网关 /models 挂了也照样给内置官方清单，不让下拉变空
          const list: string[] = (r.models && r.models.length ? r.models : (r.chatModels || []));
          const cur = (aiModelInput?.value || '').trim();
          const preserve = aiModelDirty && !!cur;
          const chosen = preserve ? cur
            : String(r.selected || '') || cur || (r.chatModels || [])[0] || '';
          aiModelList.innerHTML = '<option value="">— 手动填写 —</option>'
            + list.map((m: string) => `<option value="${esc(m)}"${m === chosen ? ' selected' : ''}>${esc(m)}</option>`).join('');
          if (aiModelInput && chosen && !cur) aiModelInput.value = chosen;
          const src = r.source === 'gateway' ? '网关 /models'
            : r.source === 'workers-ai' ? 'Workers AI 内置清单' : '内置 Agnes 官方清单';
          if (aiModelHint) {
            aiModelHint.innerHTML = (r.ok ? '✓ ' : '! ')
              + esc(r.message || '探测异常') + `（来源：${src}），审核模型 <b>${esc(chosen || '未选定')}</b>`
              + (r.autoPicked ? '（已自动选择并保存）' : '')
              + (r.inList === false && chosen ? '；当前模型不在清单中，可从下拉改选' : '')
              + '。改选后点「保存」生效。';
          }
          const at = (r.attempts || []) as { url: string; status: number; sample: string }[];
          if (at.length && r.source !== 'gateway' && aiModelHint) {
            const last = at[at.length - 1];
            aiModelHint.innerHTML += `<br><span class="dim">/models 诊断：${esc(last.url)} → HTTP ${last.status} · ${esc(String(last.sample || '').slice(0, 140))}</span>`;
          }
        } catch (e) {
          if (aiModelHint) aiModelHint.textContent = '探测失败：' + ((e as any).message || e);
        }
      };
      const aiProbeBtn = document.getElementById('aiProbeBtn');
      if (aiProbeBtn) aiProbeBtn.onclick = () => busy(aiProbeBtn, () => probeModels(true));
      if (aiModelList) aiModelList.onchange = () => {
        aiModelDirty = true;
        if (aiModelInput) aiModelInput.value = aiModelList.value;
        if (aiModelHint) aiModelHint.textContent = aiModelList.value
          ? `已选 ${aiModelList.value}，点「保存」后生效。`
          : '可在上方输入框手动填写模型名，然后保存。';
      };

      /* 多备用网址 OAuth：绑定增删行与回调地址实时预览 */
      bindOAuthProfileBox('nodelocProfilesBox', '/oauth/nodeloc/callback');
      bindOAuthProfileBox('githubProfilesBox', '/oauth/github/callback');

      const preview = () => {
        tb.querySelector('.logo-preview').src = document.getElementById('sLogo').value.trim() || '/img/logo.jpg';
      };
      document.getElementById('sLogo').addEventListener('input', preview);
      document.getElementById('reloadLogo').onclick = preview;
      const saveSetBtn = document.getElementById('saveSet');
      saveSetBtn.onclick = () => busy(saveSetBtn, async () => {
        // 只有「写入设置」这一步决定保存成败。模型探测 / Logo 刷新是附带动作，
        // 以前和它共用一个 try，刷新一抛错就把已保存的设置报成「保存失败」。
        try {
          await api.post('/api/admin/settings', {
            siteName: document.getElementById('sName').value,
            logoUrl: document.getElementById('sLogo').value,
            faviconUrl: document.getElementById('sFav').value,
            announcement: document.getElementById('sAnno').value,
            footerIcpHtml: document.getElementById('sFooterIcpHtml').value,
            footerContactHtml: document.getElementById('sFooterContactHtml').value,
            reservedLabels: document.getElementById('sReservedLabels').value,
            nlFlatPrice: document.getElementById('sNlFlatPrice')?.value ?? '10',
            freeRegister: (document.getElementById('sFreeRegister') as HTMLInputElement)?.checked ?? true,
            captchaEnabled: (document.getElementById('sCaptchaEnabled') as HTMLInputElement).checked,
            captchaImages: (document.getElementById('sCaptchaImages') as HTMLInputElement).value,
            nodelocEnabled: (document.getElementById('sNodelocEnabled') as HTMLInputElement).checked,
            ...(d.nodeloc?.fromEnv ? {} : {
              nodelocClientId: document.getElementById('sNodelocClientId').value,
              nodelocClientSecret: document.getElementById('sNodelocClientSecret').value,
              nodelocRedirectUri: document.getElementById('sNodelocRedirectUri').value,
            }),
            ...(document.getElementById('nodelocProfilesBox') ? { nodelocProfiles: collectOAuthProfiles('nodelocProfilesBox') } : {}),
            nodelocAutoRegister: (document.getElementById('sNodelocAutoRegister') as HTMLInputElement).checked,
            githubEnabled: (document.getElementById('sGithubEnabled') as HTMLInputElement).checked,
            ...(d.github?.fromEnv ? {} : {
              githubClientId: document.getElementById('sGithubClientId').value,
              githubClientSecret: document.getElementById('sGithubClientSecret').value,
            }),
            githubAutoRegister: (document.getElementById('sGithubAutoRegister') as HTMLInputElement).checked,
            githubRedirectUri: document.getElementById('sGithubRedirectUri').value,
            ...(document.getElementById('githubProfilesBox') ? { githubProfiles: collectOAuthProfiles('githubProfilesBox') } : {}),
            githubStarRepo: document.getElementById('sGithubStarRepo').value,
            githubStarBonus: document.getElementById('sGithubStarBonus').value,
            rootRegLimits: (function(){
              var o = {};
              document.querySelectorAll('#rootRegLimitsBox .root-reg-limit-input').forEach(function(el){
                o[el.getAttribute('data-root')] = (el as HTMLInputElement).value.trim();
              });
              return o;
            })(),
            rootApplyPaused: (function(){
              var a = [];
              document.querySelectorAll('#rootApplyPausedBox .root-apply-paused-input').forEach(function(el){
                if ((el as HTMLInputElement).checked) a.push(String(el.getAttribute('data-root') || '').toLowerCase());
              });
              return a;
            })(),
            maxAccountsPerIp: document.getElementById('sIpLimit').value,
            emailRule: document.getElementById('sEmailRule').value,
            whoisHolder: document.getElementById('sWhois').value,
            defaultQuota: document.getElementById('sDefaultQuota').value,
            applyQuotaToExisting: document.getElementById('sApplyQuota').checked,
            dnsApiUrl: document.getElementById('sDnsUrl').value,
            dnsApiKey: document.getElementById('sDnsKey').value,
            dnsApiSecret: document.getElementById('sDnsSecret').value,
            domainValidDays: document.getElementById('sValidDays').value,
            renewWindowDays: document.getElementById('sRenewWindow').value,
            abuseEmail: document.getElementById('sAbuseEmail').value,
            abuseReportUrl: document.getElementById('sAbuseUrl').value,
            hostingPanelDomain: document.getElementById('sPanelDomain').value,
            hostingPanelName: document.getElementById('sPanelName').value,
            dnsheApiKey: document.getElementById('sDnsheKey').value,
            dnsheApiSecret: document.getElementById('sDnsheSecret').value,
            anynsApiToken: document.getElementById('sAnynsToken').value,
            anynsClearToken: document.getElementById('sAnynsClearToken').checked,
            anynsRoots: document.getElementById('sAnynsRoots').value,
            anynsZoneId: document.getElementById('sAnynsZoneId').value,
            anynsZoneIds: document.getElementById('sAnynsZoneIds').value,
            dnsPausedRoots: document.getElementById('sDnsPausedRoots').value,
            dnsMigrationNotice: document.getElementById('sMigrationNotice').value,
            fontBody: document.getElementById('sFontBody').value,
            fontDisplay: document.getElementById('sFontDisplay').value,
            mailProvider: document.getElementById('sMailProvider').value,
            mailFrom: document.getElementById('sMailFrom').value,
            mailApiKey: document.getElementById('sMailKey').value,
            mailVerifyRequired: document.getElementById('sMailVerifyRequired').checked,
            r2PublicUrl: document.getElementById('sR2PublicUrl').value,
            spaceshipApiUrl: document.getElementById('sSpUrl').value,
            spaceshipApiKey: document.getElementById('sSpKey').value,
            spaceshipApiSecret: document.getElementById('sSpSecret').value,
            applyPaused: document.getElementById('sApplyPaused').checked,
            applyPausedMessage: document.getElementById('sApplyPausedMsg').value,
            aiEnabled: document.getElementById('sAiEnabled').checked,
            aiProvider: (document.getElementById('sAiProvider') as HTMLSelectElement)?.value || 'custom',
            aiUrl: document.getElementById('sAiUrl').value,
            aiEndpointMode: (document.getElementById('sAiEndpointMode') as HTMLSelectElement)?.value || 'auto',
            aiModel: document.getElementById('sAiModel').value,
            aiApiKey: document.getElementById('sAiKey').value,
            aiRoots: document.getElementById('sAiRoots').value,
            aiDnsUnlimitedRoots: document.getElementById('sAiDnsRoots').value,
          });
        } catch (e) {
          showDialog({ title: '保存失败', message: (e as any).message || String(e), tone: 'err' });
          return;
        }
        aiModelDirty = false;   // 已落库，后续探测可自动选定
        showDialog({
          title: '设置已保存',
          message: '已保存，刷新页面后生效',
          detail: '已尝试即时更新模型列表、导航 Logo 与页脚备案 / 联系方式；若没变化，点「刷新页面」即可。',
          tone: 'ok',
          onReload: () => location.reload(),
        });
        // 探测 /models 并自动选定模型（内部自带错误处理，失败不阻塞保存）
        Promise.resolve(probeModels(false)).catch(() => {});
        // 清掉品牌缓存再重拉一次，站点名 / Logo 不用刷新整页就能生效
        try {
          resetBranding();
          applyBranding(await loadBranding());
        } catch { /* 即时刷新失败只影响预览，设置已落库 */ }
      });
      const resetLogoBtn = document.getElementById('resetLogo');
      resetLogoBtn.onclick = () => busy(resetLogoBtn, async () => {
        try {
          await api.post('/api/admin/settings/reset-logo', {});
          resetBranding();
          applyBranding(await loadBranding());
          /* 只更新 Logo 预览与输入框，不整表 load() 重建丢掉其它未保存编辑 */
          const logoInput = document.getElementById('sLogo') as HTMLInputElement | null;
          if (logoInput) logoInput.value = '';
          const img = tb.querySelector('.logo-preview') as HTMLImageElement | null;
          if (img) img.src = '/img/logo.jpg';
          settingsFeedback('已恢复默认 Logo');
        } catch (e) { settingsFeedback((e as any).message || String(e), 'err'); }
      });

      /* 自检 / 诊断打通后，把「实际生效的模型」同步回输入框。
         否则页面仍显示旧模型名，用户随后点保存会把它写回去，
         又把刚打通的模型覆盖成无效值。 */
      const syncAiModel = (model: string) => {
        if (!model || aiModelDirty) return;   // 手填未保存值不被自检结果覆盖
        const mi = document.getElementById('sAiModel') as HTMLInputElement | null;
        if (mi) mi.value = model;
        const ml = document.getElementById('sAiModelList') as HTMLSelectElement | null;
        if (ml) {
          const has = Array.from(ml.options).some((o) => o.value === model);
          if (!has) {
            const opt = document.createElement('option');
            opt.value = model; opt.textContent = model;
            ml.appendChild(opt);
          }
          ml.value = model;
        }
      };

      /* AI 连接自检：真实调用 chat/completions，回报每个候选模型的具体失败点 */
      const aiTestBtn = document.getElementById('aiTestBtn');
      if (aiTestBtn) aiTestBtn.onclick = () => busy(aiTestBtn, async () => {
        const out = document.getElementById('aiTestResult');
        if (out) { out.textContent = '测试中…'; out.className = 'hint'; }
        try {
          const r = await api.post('/api/admin/ai-test', {});
          if (r.ok && r.model) syncAiModel(r.model);
          if (out) {
            out.className = 'hint';
            const tried = (r.attempts || []) as string[];
            out.innerHTML = r.ok
              ? `<span class="badge ok">可用</span> 模型 <span class="mono">${esc(r.model)}</span> · ${r.latencyMs} ms · 返回「${esc(r.sample || '')}」`
              : `<span class="badge warn">不可用</span> ${esc(r.message || '未知错误')}`
                + (r.detail ? '<br><span class="mono">' + esc(r.detail) + '</span>' : '')
                + (tried.length ? '<br><span class="dim">逐个模型：' + esc(tried.join(' | ').slice(0, 400)) + '</span>' : '');
          }
          settingsFeedback(r.ok ? 'AI 审核可用' : 'AI 审核不可用：' + (r.message || ''), r.ok ? 'ok' : 'err');
        } catch (e) { if (out) out.textContent = '测试失败：' + (e.message || e); }
      });

      /* 一键诊断：Key / 地址 / /models / chat 各自状态一次列清 */
      const aiDiagBtn = document.getElementById('aiDiagBtn');
      if (aiDiagBtn) aiDiagBtn.onclick = () => busy(aiDiagBtn, async () => {
        const box = document.getElementById('aiDiagOut');
        if (!box) return;
        box.style.display = '';
        box.textContent = '诊断中…（会真实请求网关，最多约 45 秒）';
        try {
          const r = await api.post('/api/admin/ai-diagnose', {});
          if (r.testOk && r.testModel) syncAiModel(r.testModel);
          box.textContent = (r.lines || []).join('\n');
          settingsFeedback(r.ok ? 'AI 审核链路可用' : '诊断完成，请查看下方明细', r.ok ? 'ok' : 'err');
        } catch (e) { box.textContent = '诊断失败：' + ((e as any).message || e); }
      });

      /* AI 批量审核：手动立即处理全部待审域名 / 查看队列状态。
         与整点 cron、新申请触发共用同一套后端批处理，靠领取锁互斥。 */
      const aiBatchHint = document.getElementById('aiBatchHint');
      const showBatchStatus = async () => {
        if (!aiBatchHint) return;
        try {
          const s = await api.get('/api/admin/ai-review-status');
          const last = s.lastResult;
          const base = `待审 ${s.pendingTotal} 个 · AI 名单内 ${s.aiCovered} 个 · 名单外人工 ${s.manualOnly} 个 · 超限转人工 ${s.exhausted} 个`;
          aiBatchHint.textContent = base + (last
            ? ` ｜ 上次运行：${last.reason || '已完成'}（${(Number(last.elapsedMs || 0) / 1000).toFixed(1)}s）`
            : ' ｜ 尚未运行过');
        } catch (e) { aiBatchHint.textContent = '队列状态读取失败'; }
      };
      showBatchStatus();
      const runAiBatch = async (reset: boolean) => {
        if (aiBatchHint) aiBatchHint.textContent = reset ? '正在清零并重新审核…' : '正在审核所有待审域名…';
        try {
          const r = await api.post('/api/admin/ai-review-run', { reset: !!reset });
          if (aiBatchHint) {
            aiBatchHint.textContent = (r.reason || '已完成')
              + `（耗时 ${(Number(r.elapsedMs || 0) / 1000).toFixed(1)}s）`
              + (r.details && r.details.length ? ' · ' + r.details.slice(0, 2).join(' | ') : '');
          }
          settingsFeedback(r.scanned
            ? `AI 批量审核完成：通过 ${r.approved} / 驳回 ${r.rejected} / 待重试 ${r.failed}`
            : (r.reason || '没有待审域名'), r.noConfig ? 'err' : 'ok');
          showBatchStatus();
        } catch (e) { if (aiBatchHint) aiBatchHint.textContent = '批量审核失败：' + ((e as any).message || e); }
      };
      const aiBatchBtn = document.getElementById('aiBatchBtn');
      const aiBatchResetBtn = document.getElementById('aiBatchResetBtn');
      if (aiBatchBtn) aiBatchBtn.onclick = () => busy(aiBatchBtn, () => runAiBatch(false), [aiBatchResetBtn]);
      if (aiBatchResetBtn) aiBatchResetBtn.onclick = () => busy(aiBatchResetBtn, () => runAiBatch(true), [aiBatchBtn]);

      // 有效期规则（expiry 已从 secrets 提到顶层，这里才真正读得到）
      {
        const ex = d.expiry || {};
        const vd = document.getElementById('sValidDays');
        const rw = document.getElementById('sRenewWindow');
        if (vd && Number.isFinite(Number(ex.validDays))) vd.value = ex.validDays;
        if (rw) {
          /* 自动口径下输入框必须留空：填了 182 再点保存会把「自动」固化成显式值，
             以后管理员把有效期改成 90 天，窗口就不会跟着变。 */
          rw.value = ex.renewWindowAuto ? '' : String(ex.renewWindowDays ?? '');
          rw.placeholder = `自动：${ex.renewWindowDays} 天`;
        }
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
        set('sAbuseEmail', (d.items || {}).abuse_email);
        set('sAbuseUrl', (d.items || {}).abuse_report_url);
        set('sPanelDomain', (d.items || {}).hosting_panel_domain);
        set('sPanelName', (d.items || {}).hosting_panel_name);
      }
  
      // 邮件服务与验证码
      {
        const m = d.mail || {};
        const pv = document.getElementById('sMailProvider');
        const fm = document.getElementById('sMailFrom');
        const ky = document.getElementById('sMailKey');
        const rq = document.getElementById('sMailVerifyRequired');
        const hint = document.getElementById('mailHint');
        if (pv) pv.value = m.provider || '';
        if (fm) fm.value = m.from || '';
        if (rq) rq.checked = !!m.verifyRequired;
        if (m.fromEnv) {
          [pv, fm, ky, rq].forEach((el) => { if (el) el.disabled = true; });
          if (ky) ky.value = m.keyMasked || '';
          hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> 后台不可修改。';
        } else if (m.enabled) {
          if (ky) { ky.placeholder = m.keyMasked || '已配置，留空不修改'; ky.value = ''; }
          hint.innerHTML = '<span class="badge ok">已启用</span> 服务商 <b>' + esc(m.provider) + '</b>，发件人 <span class="mono">' + esc(m.from) + '</span>。需修改时填入新 Key，留空保持原值。';
        } else {
          hint.innerHTML = '未配置。发件人建议填 <span class="mono">verify@你的域名</span>，并先在服务商完成域名验证。';
        }
      }
  
      // R2 头像公网地址
      {
        const el = document.getElementById('sR2PublicUrl');
        const hint = document.getElementById('r2Hint');
        if (el) el.value = d.r2PublicUrl || '';
        if (d.r2FromEnv) {
          if (el) el.disabled = true;
          if (hint) hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> 后台不可修改';
        } else if (hint) {
          hint.textContent = d.r2PublicUrl
            ? '已配置：' + d.r2PublicUrl
            : '未配置，头像走 /api/avatar/<key> 代理读取（桶无需公开）';
        }
      }
  
      // AI 自动审核：Key 只回掩码，留空表示不修改
      {
        const a = d.ai || {};
        const setv = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
        const isWorkers = a.provider === 'workers-ai';
        const en = document.getElementById('sAiEnabled');
        if (en) en.checked = !!a.enabled;
        setv('sAiUrl', a.url);
        const modeEl = document.getElementById('sAiEndpointMode') as HTMLSelectElement | null;
        if (modeEl) modeEl.value = a.mode || 'auto';
        setv('sAiModel', a.model);
        setv('sAiRoots', a.roots);
        setv('sAiDnsRoots', a.dnsUnlimitedRoots);
        // 先联动显隐，再按需覆盖 Key 提示（syncAiProvider 会写「无需配置」）
        syncAiProvider(a.provider || 'custom', a.workersAiModels);
        const k = document.getElementById('sAiKey');
        const hint = document.getElementById('aiHint');
        if (isWorkers) {
          if (hint) {
            hint.innerHTML = a.workersAiAvailable
              ? '<span class="badge ok">已绑定 env.AI</span> 无需 API Key，直接调用 Cloudflare Workers AI。'
              : '<span class="badge warn">未绑定</span> 需在 <span class="mono">wrangler.toml</span> 配置 <span class="mono">[ai] binding = "AI"</span>，或改用自定义 API。';
          }
        } else if (a.fromEnv) {
          [k].forEach((el) => { if (el) el.disabled = true; });
          if (k) k.value = a.keyMasked || '';
          if (hint) hint.innerHTML = '<span class="badge ok">已由 Worker Secret 配置</span> 后台不可修改。';
        } else if (a.ready) {
          if (k) { k.placeholder = a.keyMasked || '已配置，留空不修改'; k.value = ''; }
          if (hint) hint.innerHTML = '<span class="badge ok">已启用</span> 当前 Key ' + esc(a.keyMasked || '') + '。需更换时填入新 Key，留空保持原值。';
        } else {
          if (hint) hint.innerHTML = '未配置 Key：AI 不会调用，申请照常进入人工审核。也可用 <span class="mono">npx wrangler secret put AI_API_KEY</span> 配置。';
        }
        // 自定义网关配好 Key、或 Workers AI 已绑定时，打开设置页顺带核对模型列表
        if (a.ready || (isWorkers && a.workersAiAvailable)) {
          if (aiModelHint && a.model) {
            aiModelHint.innerHTML = `当前审核模型 <b>${esc(a.model)}</b>，正在核对可用模型列表…`;
          }
          probeModels(false);
        }
      }

      // AnyNS 站点级管理 API：令牌只回掩码，留空不修改；迁移期暂停名单也在这里管
      {
        const a = d.anyns || {};
        const tokEl = document.getElementById('sAnynsToken') as HTMLInputElement | null;
        const rootsEl = document.getElementById('sAnynsRoots') as HTMLInputElement | null;
        const zoneEl = document.getElementById('sAnynsZoneId') as HTMLInputElement | null;
        const zonesEl = document.getElementById('sAnynsZoneIds') as HTMLInputElement | null;
        const pausedEl = document.getElementById('sDnsPausedRoots') as HTMLInputElement | null;
        const noticeEl = document.getElementById('sMigrationNotice') as HTMLInputElement | null;
        const hint = document.getElementById('anynsHint');
        if (rootsEl) rootsEl.value = a.roots || '';
        if (zoneEl) zoneEl.value = a.zoneId || '';
        if (zonesEl) zonesEl.value = a.zoneIds || '';
        if (pausedEl) pausedEl.value = a.dnsPausedRoots || '';
        if (noticeEl) noticeEl.value = a.migrationNotice || '';
        const pauseHint = document.getElementById('dnsPauseStateHint');
        if (pauseHint) {
          pauseHint.innerHTML = (a.dnsPausedRoots || '').trim()
            ? '<span class="badge warn">当前暂停中</span> ' + esc(a.dnsPausedRoots) + ' 下的子域名暂不能编辑 DNS 记录；清空第一格保存即恢复。'
            : '<span class="badge ok">解析已恢复</span> 当前没有暂停任何后缀，meoy.top 等域名的 DNS 记录可正常增删改。';
        }
        if (a.fromEnv) {
          if (tokEl) { tokEl.disabled = true; tokEl.placeholder = '已由 Worker Secret 配置，后台只读'; }
          if (hint) hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> ANYNS_API_TOKEN 优先级更高，后台修改的令牌不会生效。';
        } else if (a.tokenSet) {
          if (tokEl) tokEl.placeholder = (a.tokenMasked || '已配置') + '（留空不修改）';
          if (hint) hint.innerHTML = '<span class="badge ok">已配置</span> 站点后端会用这个 nhtdns_ 管理令牌给根域名 zone 写记录。要换令牌填新值；要停用它勾选「清除」。';
        } else {
          if (tokEl) tokEl.placeholder = 'nhtdns_...（留空则暂不启用，原 DNS 后端照常工作）';
          if (hint) hint.innerHTML = '未配置。meoy.top 的记录继续使用 Cloudflare / Spaceship 后端。';
        }
      }


      /* ---------- NodeLoc 能量兑换：独立配置接口 + 订单管理 ----------
         刻意不塞进 /api/admin/settings 的大 payload：令牌只走
         /api/admin/energy/config，后台只回掩码，保存后服务端立即失效缓存。 */
      const $e = (id) => document.getElementById(id) as HTMLInputElement | null;
      const statusText = (s: string) => ({
        pending: '待支付 / 处理中', completed: '已完成', failed: '失败',
        refunded: '已退款', cancelled: '已撤销', disputed: '争议冻结（待追回）',
        expired: '已过期', redeeming: '付款已确认 · 开通中',
        processing: '转账处理中', settling: '入账处理中', refunding: '退款处理中',
      } as Record<string, string>)[s] || s;
      async function loadEnergyOrders() {
        const box = document.getElementById('energyOrderBox');
        if (!box) return;
        try {
          const d = await adminList('/api/admin/energy/orders', stale);
          if (stale()) return;
          const stuck = await api.get('/api/admin/energy/orders/stuck').catch(() => ({ count: 0, items: [] }));
          const items = d.items || [];
          const stuckNote = Number(stuck?.count || 0) > 0
            ? '<div class="hint" style="margin:0 0 8px;padding:8px 10px;border:1px solid var(--line);border-radius:8px">'
              + '<b>⚠ ' + esc(String(stuck.count)) + ' 笔「已付款但域名未开通」待处理</b>：点对应订单的「补发域名」即可重放发货；'
              + '<b>已经退回 NL 的单不在清单里，也不再补发、不再退款</b>。</div>'
            : '';
          if (!items.length) { box.innerHTML = stuckNote + '<div class="hint">还没有能量订单</div>'; }
          else {
            box.innerHTML = stuckNote + '<table><thead><tr><th>订单号</th><th>用户</th><th>方向</th><th>能量 / 积分</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody>' +
              items.map((o) => '<tr>' +
                '<td class="mono">' + esc(o.orderId) + '</td>' +
                '<td>#' + esc(o.userId || '') + '</td>' +
                '<td>' + (o.kind === 'in' ? '能量→积分' : o.kind === 'refund' ? '退回能量（退款）'
                    : o.kind === 'reserved' ? '保留域名兑换' + (o.targetFqdn ? '<div class="mono" style="font-size:11px">' + esc(o.targetFqdn) + '</div>' : '') : '积分→能量') + '</td>' +
                '<td>' + esc(o.amount) + ' / ' + esc(o.points) + '</td>' +
                '<td>' + esc(statusText(o.status)) + '</td>' +
                '<td class="nowrap" style="color:var(--muted)">' + esc(fmtTime(o.createdAt)) + '</td>' +
                '<td>' + (o.status === 'pending' && (o.kind === 'in' || o.kind === 'refund' || o.kind === 'reserved')
                    ? '<button class="btn sm ghost" data-eact="check" data-eid="' + esc(o.orderId) + '">补查单</button> ' : '') +
                  (o.kind === 'reserved' && !o.delivered && !/refund:/.test(String(o.detail || ''))
                    && ['failed', 'completed', 'redeeming'].indexOf(o.status) >= 0
                    ? '<button class="btn sm ghost" data-eact="replay" data-eid="' + esc(o.orderId) + '">补发域名</button> ' : '') +
                  (o.kind === 'reserved' && !o.delivered && o.status !== 'refunded'
                    && !/refund:/.test(String(o.detail || ''))
                    ? '<button class="btn sm ghost" data-eact="markrefund" data-eid="' + esc(o.orderId) + '">标记已退 NL</button> ' : '') +
                  (['completed', 'failed'].indexOf(o.status) >= 0
                    && (o.kind === 'in' || (o.kind === 'reserved' && !o.delivered))
                    && !/refund:/.test(String(o.detail || ''))
                    ? '<button class="btn sm ghost" data-eact="refund" data-eid="' + esc(o.orderId) + '">全额退款</button>' : '') +
                  (o.kind === 'out' && (o.status === 'completed' || o.status === 'disputed')
                    ? '<button class="btn sm ghost" data-eact="payback" data-eid="' + esc(o.orderId) + '">代发退回</button> ' +
                      '<button class="btn sm ghost" data-eact="force" data-eid="' + esc(o.orderId) + '">确认已追回</button>' : '') +
                '</td></tr>').join('') + '</tbody></table>';
            box.onclick = async (ev) => {
              const btn = (ev.target as HTMLElement)?.closest('[data-eact]') as HTMLElement | null;
              if (!btn) return;
              const act = btn.getAttribute('data-eact');
              const id = btn.getAttribute('data-eid');
              if (!act || !id) return;
              btn.setAttribute('disabled', 'true');
              try {
                const r = await api.post('/api/admin/energy/orders/' + encodeURIComponent(id) + '/' + act, {});
                settingsFeedback(
                  act === 'refund' ? '已全额退款，积分已回滚'
                    : act === 'replay' ? ('已补发：' + (r.message || '') + '（状态 ' + (r.status || '') + '）')
                    : act === 'markrefund' ? (r.message || '已标记「已退回 NL」，不再补发、不再退款')
                    : act === 'payback' ? ('已代发付回单 ' + (r.orderId || '')
                      + '：对方付回 ' + (r.amount || '') + ' 能量、服务端查单确认后才返还 ' + (r.points || '') + ' 积分')
                    : act === 'force' ? ('已确认追回，返还 ' + (r.restoredPoints || 0) + ' 积分')
                    : (r.message || '已补查单'));
                await loadEnergyConfig();
              } catch (e) { settingsFeedback(e.message || '操作失败', 'err'); }
              finally { btn.removeAttribute('disabled'); }
            };
          }
        } catch (e) { box.innerHTML = '<div class="hint">' + esc(e.message || '订单载入失败') + '</div>'; }
      }
      let lastEnergyCfg: any = null;
      /** 主区只有四个凭据框：永远可填、永不灰显。状态条按「填了哪一组」直说会走哪套协议；
       *  只有高级里的易支付专属参数才随协议灰显，避免用户以为四个框有哪个不能填。 */
      function syncNlPayMode() {
        const a = lastEnergyCfg;
        const mode = (document.getElementById('sNlPayProtocol') as HTMLSelectElement | null)?.value || 'auto';
        const hint = document.getElementById('sNlPayModeHint');
        if (hint && a) {
          const four = a.fourCredentials || {};
          const nativeOk = !!four.appId && !!four.token;
          const epayOk = !!four.epayPid && !!four.epayKey;
          const effective = mode === 'epay' ? 'epay' : mode === 'native' ? 'native'
            : (nativeOk ? 'native' : (epayOk ? 'epay' : 'native'));
          const missing: string[] = effective === 'epay'
            ? [four.epayPid ? '' : '商户号', four.epayKey ? '' : '密钥'].filter(Boolean) as string[]
            : [four.appId ? '' : '应用编号 pay_', four.token ? '' : '令牌 tk_'].filter(Boolean) as string[];
          const headline = mode === 'auto'
            ? '<b>自动模式</b>：四个框里填齐哪一组就用哪一组 —— '
            : '<b>手动固定</b>：' + (mode === 'epay' ? '易支付兼容' : '原生接口') + '，只读对应那一组 —— ';
          const which = effective === 'epay'
            ? '收款读 <b>① 商户号 + ② 密钥</b>；③④ 收款时不读（但积分→能量转出仍要用）。'
            : '收款读 <b>③ 应用编号 + ④ 令牌</b>；①② 填了也没关系，不会被读取。';
          const tail = missing.length
            ? '<br><span class="badge warn">还缺</span> ' + esc(missing.join('、')) +
              (effective === 'epay' && !four.epayKey
                ? ' —— 去 NodeLoc「应用详情」点密钥那行的「显示 / 复制」，粘到 ② 密钥框。'
                : '') +
              '<br>其余参数保留默认值即可。'
            : '<br><span class="badge ok">凭据齐全</span> 勾「启用收银台」→ 保存即可收款。' +
              (nativeOk && epayOk ? ' 四个都填了，按原生优先。' : '');
          hint.innerHTML = headline + which + tail +
            '<br><span class="dim">' + esc(a.fourCredentialsHint || '') + '</span>';
        }
        // 高级里只有易支付专属项随协议变化；主区四个框始终 active
        const epayActive = (() => {
          if (mode === 'epay') return true;
          if (mode === 'native') return false;
          const four = a?.fourCredentials || {};
          return !(four.appId && four.token) && !!(four.epayPid && four.epayKey);
        })();
        const setGroup = (id: string, active: boolean) => {
          const el = document.getElementById(id);
          if (!el) return;
          el.style.opacity = active ? '1' : '0.42';
          el.setAttribute('data-nl-active', active ? '1' : '0');
        };
        setGroup('sNlEpayEndpointRow', epayActive);
        setGroup('sNlSignTypeCell', epayActive);
        setGroup('sNlEpayExtra', epayActive);
      }

      /* 能量配置未保存编辑保护：与合作方卡同口径——首次载入 / 订单动作后
         只更新状态区与未编辑字段，保存成功才整表回填。 */
      const energyDirty = new Set<string>();
      let energyFilled = false;
      let energySeq = 0;
      const energyCard = document.getElementById('energySettingsCard');
      if (energyCard) {
        const mark = (e: Event) => {
          const id = (e.target as HTMLElement)?.id;
          if (id) energyDirty.add(id);
        };
        energyCard.addEventListener('input', mark);
        energyCard.addEventListener('change', mark);
      }
      async function loadEnergyConfig(opts?: { fillForm?: boolean }) {
        const seq = ++energySeq;
        const fill = opts?.fillForm ?? !energyFilled;
        if (opts?.fillForm) energyDirty.clear();
        try {
          const a = await api.get('/api/admin/energy/config');
          if (seq !== energySeq) return;
          lastEnergyCfg = a;
          const setVal = (id: string, v: string) => {
            const el = $e(id);
            if (el && !energyDirty.has(id)) el.value = v;
          };
          const setChk = (id: string, v: boolean) => {
            const el = $e(id);
            if (el && !energyDirty.has(id)) el.checked = v;
          };
          const $sel = (id) => document.getElementById(id) as HTMLSelectElement | null;
          setVal('sNlPayProtocol', a.protocolMode || 'auto');
          setVal('sNlPaySignType', a.signType || 'MD5');
          setVal('sNlPayEpayEndpoint', a.epayEndpoint || 'create');
          if ($sel('sNlPayProtocol')) $sel('sNlPayProtocol').onchange = syncNlPayMode;
          syncNlPayMode();
          if ($e('sNlSetupCbHint')) $e('sNlSetupCbHint').textContent = a.setupCallbackUrl || '/api/energy/callback';
          setVal('sNlPayEpayPid', a.epayPid || '');
          setVal('sNlPayPlatformPub', a.platformPublicKeySet ? (a.platformPublicKey || '') : '');
          setVal('sNlPayEnergyPerMoney', String(a.energyPerMoney || 100));
          setVal('sNlPayOutDailyCap', String(a.outDailyCap ?? 1000));
          setChk('sNlDebtGate', a.debtGate !== false);
          setVal('sNlPayNotifyUrl', a.notifyUrlExplicit ? (a.notifyUrl || '') : '');
          setChk('sNlPayClearEpayKey', false);
          if ($e('sNlPayEpayKey')) {
            if (!energyDirty.has('sNlPayEpayKey')) $e('sNlPayEpayKey').value = '';
            $e('sNlPayEpayKey').placeholder = a.epayKeySet ? (a.epayKeyMasked + '（留空不修改）') : 'MD5 密钥 / PEM 私钥';
          }
          setVal('sNlPayAppId', a.appId || '');
          setVal('sNlPayPointsPer100', String(a.pointsPer100));
          setVal('sNlPayOutPointsPerEnergy', String(a.outPointsPerEnergy));
          setVal('sNlPayOutMin', String(a.outMin));
          setVal('sNlPayOutMax', String(a.outMax));
          setVal('sNlPayPackages', a.packages || '');
          setVal('sNlPayCallbackUrl', a.callbackUrlExplicit ? (a.callbackUrl || '') : '');
          setChk('sNlPayEnabled', !!a.enabled);
          setChk('sNlPayOutEnabled', !!a.outEnabled);
          setChk('sNlPayClearToken', false);
          if ($e('sNlPayToken')) {
            if (!energyDirty.has('sNlPayToken')) $e('sNlPayToken').value = '';
            $e('sNlPayToken').placeholder = a.tokenSet ? (a.tokenMasked + '（留空不修改）') : 'tk_...（必填）';
          }
          const ebar = document.getElementById('sNlEmergencyBar');
          if (ebar) {
            ebar.innerHTML = a.emergencyStop
              ? '<span class="badge warn">紧急熔断已开启</span> 「积分 → 能量」转出<b>已关闭</b>，能量不会再被转走。'
                + '要恢复：勾上面「启用积分 → NodeLoc 能量转出」并保存即可。'
                + ' · 全站每日上限 <b class="mono">' + esc(a.outDailyCap) + '</b> 能量（0 = 不限）'
              : '<span class="badge ok">转出正常</span> 全站每日上限 <b class="mono">'
                + esc(a.outDailyCap) + '</b> 能量（0 = 不限）；被刷时点下方「紧急止血」。';
          }
          const hint = document.getElementById('energyHint');
          if (hint) {
            hint.innerHTML = '<span class="badge ' + (a.ready ? 'ok' : 'warn') + '">' + (a.ready ? '收银台可用' : '未启用') + '</span> ' +
              '<span class="badge ' + (a.outReady ? 'ok' : '') + '">' + (a.outReady ? '转出可用' : '转出未启用') + '</span> ' +
              '协议 <b>' + esc(a.protocol === 'epay' ? ('易支付 ' + a.signType) : '原生 HMAC') + '</b> · ' +
              esc(a.credentialHint || '') + ' · ' +
              '异步通知：<b class="mono">' + esc(a.notifyUrl || '(未生成)') + '</b> · ' +
              '同步返回：<b class="mono">' + esc(a.callbackUrl || '(未生成)') + '</b> · ' +
              '共 ' + esc(a.stats?.total || 0) + ' 单，收入 ' + esc(a.stats?.energyIn || 0) + ' 能量 / ' +
              esc(a.stats?.pointsIn || 0) + ' 积分，转出 ' + esc(a.stats?.energyOut || 0) + ' 能量。';
          }
          /** 争议清单导出：纯前端 CSV，不再打一次 D1。 */
          const downloadDisputeCsv = (items: any[]) => {
            const q = (v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
            const head = ['订单号', '用户ID', '能量', '积分', 'NodeLoc交易号', '收款NodeLoc用户名', '时间'];
            const lines = [head.map(q).join(',')].concat(items.map((i: any) => [
              i.orderId, i.userId, i.amount, i.points, i.transactionId, i.toUsername,
              i.createdAt ? new Date(i.createdAt).toLocaleString('zh-CN', { hour12: false }) : '',
            ].map(q).join(',')));
            const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
            const u = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = u; a.download = 'noxc-energy-dispute-' + new Date().toISOString().slice(0, 10) + '.csv';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(u), 2000);
          };
          const batch = async (mode: string, confirmText: string) => {
            if (!window.confirm(confirmText)) return;
            const btn = document.getElementById(
              mode === 'pause' ? 'btnEnergyPause' : mode === 'payback' ? 'btnEnergyBatchRefund' : 'btnEnergyDispute'
            ) as HTMLButtonElement | null;
            const batchBtns = ['btnEnergyPause', 'btnEnergyBatchRefund', 'btnEnergyDispute']
              .map((id) => document.getElementById(id) as HTMLButtonElement | null)
              .filter(Boolean) as HTMLButtonElement[];
            if (btn?.disabled) return;
            batchBtns.forEach((b) => { b.disabled = true; b.setAttribute('aria-busy', 'true'); });
            try {
              const r = await api.post('/api/admin/energy/orders/batch-refund', { mode, limit: 200 });
              settingsFeedback(
                `已关闭转出 · 扫描 ${r.scanned} 单 / ${r.totalEnergy} 能量；` +
                (mode === 'payback' ? `生成付回单 ${r.paybackCreated}（已存在 ${r.paybackExisting}、失败 ${r.paybackFailed}）`
                  : mode === 'dispute' ? `标记争议 ${r.disputed} 单，已导出清单` : '订单未改动') +
                '。' + (r.note || ''), 'ok');
              if (mode === 'dispute' && r.items?.length) downloadDisputeCsv(r.items);
              await loadEnergyConfig();
              await loadEnergyOrders();
            } catch (e: any) {
              settingsFeedback(e?.message || '操作失败', 'err');
            } finally {
              batchBtns.forEach((b) => {
                if (b.isConnected) { b.disabled = false; b.removeAttribute('aria-busy'); }
              });
            }
          };
          const bp = document.getElementById('btnEnergyPause') as HTMLButtonElement | null;
          if (bp) bp.onclick = () => void batch('pause',
            '确定紧急止血？\n\n会立刻关闭「积分 → 能量」转出，订单不做任何改动。\n要恢复：勾「启用积分 → NodeLoc 能量转出」并保存。');
          const br = document.getElementById('btnEnergyBatchRefund') as HTMLButtonElement | null;
          if (br) br.onclick = () => void batch('payback',
            '确定「全部退回」？\n\n1) 先关闭转出止血；\n2) 为所有已转出能量的订单生成「付回等量能量」的 NodeLoc 收银台订单；\n3) 积分只在对方付回、服务端查单确认后才原额返还。\n\n注意：能量已真实转入对方账户，本站无法单方面扣回；对方不付回则能量不会凭空变回来。');
          const bd = document.getElementById('btnEnergyDispute') as HTMLButtonElement | null;
          if (bd) bd.onclick = () => void batch('dispute',
            '确定「标记争议 / 导出清单」？\n\n1) 先关闭转出止血；\n2) 已转出的订单标记为「争议」，积分冻结不返还；\n3) 下载 CSV 清单（订单号 / 用户 / 能量 / NodeLoc 交易号 / 时间）供你向 NodeLoc 交涉。\n\n追回能量后，在对应订单行点「确认已追回」即可返还积分。');

          const save = document.getElementById('btnEnergySave') as HTMLButtonElement | null;
          if (save) save.onclick = async () => {
            save.disabled = true;
            try {
              await api.post('/api/admin/energy/config', {
                enabled: !!$e('sNlPayEnabled')?.checked,
                outEnabled: !!$e('sNlPayOutEnabled')?.checked,
                protocol: (document.getElementById('sNlPayProtocol') as HTMLSelectElement | null)?.value || 'native',
                signType: (document.getElementById('sNlPaySignType') as HTMLSelectElement | null)?.value || 'MD5',
                epayEndpoint: (document.getElementById('sNlPayEpayEndpoint') as HTMLSelectElement | null)?.value || 'create',
                appId: $e('sNlPayAppId')?.value || '',
                token: $e('sNlPayToken')?.value || '',
                clearToken: !!$e('sNlPayClearToken')?.checked,
                epayPid: $e('sNlPayEpayPid')?.value || '',
                epayKey: $e('sNlPayEpayKey')?.value || '',
                clearEpayKey: !!$e('sNlPayClearEpayKey')?.checked,
                platformPublicKey: $e('sNlPayPlatformPub')?.value || '',
                energyPerMoney: Number($e('sNlPayEnergyPerMoney')?.value || 100),
                outDailyCap: Number($e('sNlPayOutDailyCap')?.value ?? 1000),
                debtGate: !!($e('sNlDebtGate') as HTMLInputElement | null)?.checked,
                notifyUrl: $e('sNlPayNotifyUrl')?.value || '',
                pointsPer100: Number($e('sNlPayPointsPer100')?.value || 100),
                outPointsPerEnergy: Number($e('sNlPayOutPointsPerEnergy')?.value || 3),
                outMin: Number($e('sNlPayOutMin')?.value || 10),
                outMax: Number($e('sNlPayOutMax')?.value || 2000),
                packages: $e('sNlPayPackages')?.value || '100,500,1000',
                callbackUrl: $e('sNlPayCallbackUrl')?.value || '',
              });
              settingsFeedback('能量兑换配置已保存，立即生效');
              await loadEnergyConfig({ fillForm: true });
            } catch (e) { settingsFeedback(e.message || '保存失败', 'err'); }
            finally { save.disabled = false; }
          };
          const refresh = document.getElementById('btnEnergyRefresh');
          if (refresh) (refresh as HTMLButtonElement).onclick = () => { void loadEnergyOrders(); };
          if (fill) energyFilled = true;
          await loadEnergyOrders();
        } catch (e) {
          const hintEl = document.getElementById('energyHint');
          if (hintEl) hintEl.textContent = '配置载入失败：' + (e.message || '未知错误');
        }
      }
      void loadEnergyConfig();

      // 自定义 DNS 提供商：URL 可回显，Key/Secret 只显示掩码；留空表示不修改
      {
        const p = d.dnsProvider || {};
        const urlEl = document.getElementById('sDnsUrl');
        const kEl = document.getElementById('sDnsKey');
        const sEl = document.getElementById('sDnsSecret');
        const hint = document.getElementById('dnsProvHint');
        if (urlEl) urlEl.value = p.url || '';
        if (p.fromEnv) {
          urlEl.disabled = true; kEl.disabled = true; sEl.disabled = true;
          hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> 后台不可修改。当前：<span class="mono">' + esc(p.url) + '</span>';
        } else if (p.custom) {
          if (kEl) kEl.placeholder = p.keyMasked || '已配置，留空不修改';
          if (sEl) sEl.placeholder = '已配置，留空不修改';
          hint.innerHTML = '<span class="badge ok">已启用自定义接口</span> DNS 读写走 <span class="mono">' + esc(p.url) + '</span>。清空 URL 即恢复 Cloudflare。';
        } else {
          hint.innerHTML = '当前使用 <b>Cloudflare</b>（免费版单区域约 200 条记录上限）。';
        }
      }
  
      // DNSHE 凭证：后端只回传掩码，不回传明文；留空表示不修改
      {
        const sec = d.secrets || {};
        const keyEl = document.getElementById('sDnsheKey');
        const secEl = document.getElementById('sDnsheSecret');
        const hint = document.getElementById('dnsheHint');
        if (sec.fromEnv) {
          keyEl.disabled = true; secEl.disabled = true;
          keyEl.value = sec.dnsheApiKeyMasked || '';
          secEl.value = '••••••••';
          hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> 后台不可修改（优先级更高）。';
        } else if (sec.dnsheApiKeySet) {
          keyEl.placeholder = sec.dnsheApiKeyMasked || '已配置，留空不修改';
          secEl.placeholder = '已配置，留空不修改';
          hint.innerHTML = '<span class="badge ok">已配置</span> 需修改时填入新值，留空则保持原值。';
        } else {
          hint.innerHTML = '留空则使用公开模式（免认证，官方限制 <b>2 次/分钟/IP</b>）。填写后额度更高、查询更稳定。';
        }
      }
  
      /* ---------- Spaceship：配置状态 + 拉取域名 + 勾选添加 ---------- */
      {
        const sp = d.spaceship || {};
        const u = document.getElementById('sSpUrl');
        const k = document.getElementById('sSpKey');
        const sc = document.getElementById('sSpSecret');
        const hint = document.getElementById('spHint');
        const rootsEl = document.getElementById('spRoots');
        if (u) u.value = sp.url || '';
        if (sp.fromEnv) {
          [u, k, sc].forEach((e) => { if (e) e.disabled = true; });
          if (k) k.value = sp.keyMasked || '';
          if (hint) hint.innerHTML = '<span class="badge ok">已由环境变量配置</span> 后台不可修改。';
        } else if (sp.enabled) {
          if (k) k.placeholder = sp.keyMasked || '已配置，留空不修改';
          if (sc) sc.placeholder = '已配置，留空不修改';
          if (hint) hint.innerHTML = '<span class="badge ok">已配置</span> 点「拉取我的域名」即可查看账号下的域名并选择添加。';
        } else if (hint) {
          hint.innerHTML = '未配置。填写 API Key / Secret 并保存后即可自动发现域名。';
        }
        const showRoots = (list) => {
          if (rootsEl) rootsEl.textContent = '当前根域名：' + ((list && list.length) ? list.join('、') : '（未配置）');
        };
        showRoots(d.rootDomains);
  
        /* 根域名管理：列出来源、移除、恢复 */
        const renderRoots = async () => {
          const box = document.getElementById('rootAdmin');
          if (!box) return;
          try {
            const r = await adminList('/api/admin/roots', stale);
            if (stale()) return;
            const items = r.items || [];
            const removed = r.disabled || [];
            const line = (x, gone) => `<div class="row" style="gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line);flex-wrap:wrap">
              <span class="mono" style="min-width:150px">${esc(gone ? x : x.domain)}</span>
              ${gone
                ? '<span class="badge warn">已移除</span>'
                : `<span class="badge ${x.source === 'dynamic' || x.source === 'external' ? 'ok' : ''}">${x.source === 'dynamic' ? '后台导入' : x.source === 'external' ? '外部根域名' : '环境变量'}</span><span class="dim" style="font-size:12px">${x.hasZone ? '已配 Zone' : '未配 Zone'}</span>
                   ${x.lockedBackend === 'seus'
                     ? `<span class="badge ok" style="font-size:11px">SEUS DNS · 固定后端</span>
                        <select class="input" disabled title="该根域名固定使用 SEUS DNS，不能切换" style="width:auto;padding:5px 8px;font-size:12px;opacity:.6">
                          <option selected>SEUS DNS（固定）</option>
                        </select>`
                     : `<span class="badge ${x.backend === 'anyns' || x.backend === 'spaceship' ? 'ok' : ''}" style="font-size:11px">${x.backend === 'anyns' ? 'ANYNS DNS' + (x.anynsZoneId ? ' · #' + esc(x.anynsZoneId) : '') : x.backend === 'spaceship' ? 'Spaceship DNS' : 'Cloudflare DNS'}${x.backendAuto ? ' · 自动' : ''}</span>
                   <select class="input" data-backend="${esc(x.domain)}" title="DNS 记录写入后端" style="width:auto;padding:5px 8px;font-size:12px">
                     <option value="auto"${x.backendAuto ? ' selected' : ''}>自动</option>
                     <option value="spaceship"${!x.backendAuto && x.backend === 'spaceship' ? ' selected' : ''}>Spaceship</option>
                     <option value="cloudflare"${!x.backendAuto && x.backend === 'cloudflare' ? ' selected' : ''}>Cloudflare</option>
                     <option value="anyns"${!x.backendAuto && x.backend === 'anyns' ? ' selected' : ''}>AnyNS</option>
                   </select>`}`}
              <span style="flex:1"></span>
              ${gone
                ? `<button class="btn sm" data-restore="${esc(x)}">恢复</button>`
                : `<button class="btn sm ghost" data-rm="${esc(x.domain)}">移除</button>`}
            </div>`;
            box.innerHTML = (items.map((x) => line(x, false)).join('') || '<div class="dim">（无生效的根域名）</div>')
              + (removed.length
                  ? '<div style="margin-top:10px"><b style="font-size:13px">已移除（可恢复）</b></div>' + removed.map((x) => line(x, true)).join('')
                  : '');
            box.querySelectorAll('[data-backend]').forEach((sel) => {
              sel.onchange = async () => {
                const dmn = sel.dataset.backend;
                const v = sel.value === 'auto' ? '' : sel.value;
                sel.disabled = true;
                try {
                  await api.post('/api/admin/roots/' + encodeURIComponent(dmn) + '/backend', { backend: v });
                  settingsFeedback('已切换 ' + dmn + ' 的 DNS 写入后端');
                  renderRoots();
                } catch (e) { settingsFeedback(e.message, 'err'); renderRoots(); }
              };
            });
            box.querySelectorAll('[data-rm]').forEach((b) => {
              b.onclick = async () => {
                const dmn = b.dataset.rm;
                if (!confirm('确定移除根域名 ' + dmn + ' 吗？\n\n该后缀将不再可选；已注册在该根域名下的子域名不会被删除。')) return;
                b.disabled = true;
                try {
                  const q = await api.del('/api/admin/roots/' + encodeURIComponent(dmn));
                  settingsFeedback('已移除 ' + dmn); showRoots(q.rootDomains); renderRoots();
                } catch (e) { settingsFeedback(e.message, 'err'); b.disabled = false; }
              };
            });
            box.querySelectorAll('[data-restore]').forEach((b) => {
              b.onclick = async () => {
                b.disabled = true;
                try {
                  const q = await api.post('/api/admin/roots/' + encodeURIComponent(b.dataset.restore) + '/restore', {});
                  settingsFeedback('已恢复 ' + b.dataset.restore); showRoots(q.rootDomains); renderRoots();
                } catch (e) { settingsFeedback(e.message, 'err'); b.disabled = false; }
              };
            });
          } catch (e) {
            box.innerHTML = '<span style="color:var(--danger)">读取失败：' + esc(e.message) + '</span>';
          }
        };
        renderRoots();

  
        const testBtn = document.getElementById('spTest');
        if (testBtn) testBtn.onclick = async () => {
          testBtn.disabled = true;
          try {
            const r = await api.post('/api/admin/spaceship/test', {});
            settingsFeedback('连接成功，账号下共 ' + r.total + ' 个域名');
          } catch (e) { settingsFeedback(e.message, 'err'); }
          testBtn.disabled = false;
        };
  
        const fetchBtn = document.getElementById('spFetch');
        if (fetchBtn) fetchBtn.onclick = async () => {
          fetchBtn.disabled = true;
          fetchBtn.textContent = '拉取中…';
          try {
            const r = await api.get('/api/admin/spaceship/domains');
            fetchBtn.disabled = false;
            fetchBtn.textContent = '拉取我的域名';
            openSpaceshipPicker(r.items || [], showRoots);
          } catch (e) {
            fetchBtn.disabled = false;
            fetchBtn.textContent = '拉取我的域名';
            settingsFeedback(e.message, 'err');
          }
        };

        /* AnyNS：用站点设置里的管理令牌拉取解析区域 → 勾选添加 / 切换后端 */
        const anFetchBtn = document.getElementById('anFetch');
        if (anFetchBtn) anFetchBtn.onclick = async () => {
          anFetchBtn.disabled = true;
          anFetchBtn.textContent = '拉取中…';
          try {
            const r = await api.get('/api/admin/anyns/domains');
            anFetchBtn.disabled = false;
            anFetchBtn.textContent = '从 AnyNS 拉取域名';
            openAnynsPicker(r.items || [], showRoots, renderRoots);
          } catch (e) {
            anFetchBtn.disabled = false;
            anFetchBtn.textContent = '从 AnyNS 拉取域名';
            settingsFeedback(e.message, 'err');
          }
        };
      }
      return;
    }
  
    /* 第三方邮箱注册申请：通过即写入精确白名单，任何规则模式下都放行 */
    if (tab === 'emailreq') {
      const d = await adminList('/api/admin/email-requests', stale);
      if (stale()) return;
      const allow: any[] = d.allowlist || [];
      const items: any[] = d.items || [];
      const stateText: Record<string, string> = { pending: '待审核', approved: '已通过', rejected: '已驳回' };
      const manage = `
        <tr><td colspan="5" style="background:transparent">
          <div style="padding:6px 2px 14px">
            <b>精确邮箱白名单</b>
            <div class="hint" style="margin:4px 0 10px">命中白名单的邮箱在任何注册规则下都能注册。通过下方申请会自动加入白名单。</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
              <input id="erNewEmail" class="input" type="email" placeholder="name@example.com" style="flex:1;min-width:180px;padding:8px 10px">
              <input id="erNewNote" class="input" type="text" maxlength="200" placeholder="备注（选填）" style="flex:1;min-width:140px;padding:8px 10px">
              <button class="btn sm primary" id="erAdd" type="button">添加白名单</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${allow.length ? allow.map((a) => `
                <span class="badge" style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px">
                  <span class="mono">${esc(a.email)}</span>
                  ${a.note ? `<span class="dim" style="font-size:11px">${esc(a.note)}</span>` : ''}
                  <button class="btn sm" type="button" data-erremove="${esc(a.email)}" title="移除" style="padding:0 5px">×</button>
                </span>`).join('') : '<span class="hint">暂无白名单邮箱</span>'}
            </div>
          </div>
        </td></tr>`;
      const rows = items.map((r) => `
        <tr>
          <td class="mono">${esc(r.email)}</td>
          <td class="cell-detail">
            ${esc(r.reason || '（未填写）')}
            ${r.contact ? `<div class="hint mono">${esc(r.contact)}</div>` : ''}
            ${r.note ? `<div class="hint">· ${esc(r.note)}</div>` : ''}
          </td>
          <td><span class="badge ${r.status === 'approved' ? 'ok' : (r.status === 'rejected' ? 'warn' : '')}">${esc(stateText[r.status] || r.status)}</span></td>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(r.created_at)}</td>
          <td class="right nowrap">
            ${r.status === 'pending' ? `
              <button class="btn sm ok" type="button" data-eract="approve" data-id="${r.id}">通过并加白名单</button>
              <button class="btn sm" type="button" data-eract="reject" data-id="${r.id}">驳回</button>` : '<span class="hint">已处理</span>'}
          </td>
        </tr>`).join('');
      tb.innerHTML = manage + (rows || `<tr><td colspan="5" class="empty">${d.unavailable ? '数据表尚未初始化，请稍后重试' : '暂无邮箱注册申请'}</td></tr>`);

      /* 行动作后整表 load() 重建：快照保留上方未提交的白名单表单 */
      const snapForm = () => ({
        email: (document.getElementById('erNewEmail') as HTMLInputElement | null)?.value || '',
        note: (document.getElementById('erNewNote') as HTMLInputElement | null)?.value || '',
      });
      const restoreForm = (snap: { email: string; note: string }) => {
        const em = document.getElementById('erNewEmail') as HTMLInputElement | null;
        const nt = document.getElementById('erNewNote') as HTMLInputElement | null;
        if (em) em.value = snap.email;
        if (nt) nt.value = snap.note;
      };
      tb.querySelectorAll('[data-eract]').forEach((b: any) => {
        b.onclick = async () => {
          const id = b.dataset.id, act = b.dataset.eract;
          let note = '';
          if (act === 'reject') {
            const v = prompt('驳回原因（选填）：');
            if (v === null) return;
            note = v;
          }
          const snap = snapForm();
          await busy(b, async () => {
            try {
              await api.post(`/api/admin/email-requests/${id}/${act}`, { note });
              settingsFeedback(act === 'approve' ? '已通过并加入白名单' : '已驳回申请');
              await load();
              restoreForm(snap);
            } catch (e) { settingsFeedback(e.message, 'err'); }
          });
        };
      });
      tb.querySelectorAll('[data-erremove]').forEach((b: any) => {
        b.onclick = () => busy(b, async () => {
          const snap = snapForm();
          try {
            await api.del('/api/admin/email-allowlist/' + encodeURIComponent(b.dataset.erremove));
            settingsFeedback('已移除白名单');
            await load();
            restoreForm(snap);
          } catch (e) { settingsFeedback(e.message, 'err'); }
        });
      });
      const addBtn = document.getElementById('erAdd') as HTMLButtonElement | null;
      if (addBtn) addBtn.onclick = async () => {
        const email = (document.getElementById('erNewEmail') as HTMLInputElement)?.value.trim() || '';
        const note = (document.getElementById('erNewNote') as HTMLInputElement)?.value.trim() || '';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return settingsFeedback('请填写有效的邮箱地址', 'err');
        addBtn.disabled = true;
        try {
          await api.post('/api/admin/email-allowlist', { email, note });
          settingsFeedback('已加入白名单');
          load();
        } catch (e) { addBtn.disabled = false; settingsFeedback(e.message, 'err'); }
      };
      return;
    }

    /* Z.104 · 广告管理：定价 / 开关 + 全部广告与强制下架 / 删除 */
    if (tab === 'ads') {
      const d = await adminList('/api/admin/ads', stale);
      if (stale()) return;
      const items = d.items || [];
      const stateText = { active: '展示中', expired: '已到期', off: '已下架' };
      const cfg = `<tr><td colspan="5" style="padding:12px">
        <div class="grid2" style="margin-bottom:10px">
          <div class="field" style="margin:0"><label>每月能量（NL / ${esc(String(d.periodDays || 30))} 天）</label>
            <input id="adPrice" type="number" min="1" max="100000" step="1" value="${esc(String(d.priceNL || 500))}"></div>
          <div class="field" style="margin:0"><label>推广位开关</label>
            <label class="check" style="margin:0"><input id="adEnabled" type="checkbox" ${d.enabled !== false ? 'checked' : ''}> 开放打广告</label></div>
        </div>
        <button class="btn sm primary" id="adSaveCfg" type="button">保存设置</button>
        <span class="hint" style="margin-left:10px">到期广告会自动暂停展示并弹出无法关闭的续期弹窗；用户选「不续期」即下架。</span>
      </td></tr>`;
      const rows = items.map((a) => `<tr>
        <td><div style="display:flex;gap:8px;align-items:center">
          <img src="${esc(a.logoUrl)}" alt="" style="width:30px;height:30px;border-radius:7px;object-fit:cover">
          <div><b>${esc(a.title)}</b><div class="hint">${esc(a.copy)}</div></div></div></td>
        <td class="mono" style="color:var(--muted)">${esc(a.ownerEmail || '')}</td>
        <td><span class="badge ${a.status === 'active' ? 'ok' : ''}">${esc(stateText[a.status] || a.status)}</span></td>
        <td class="nowrap" style="color:var(--muted)">${fmtTime(a.expiresAt)}</td>
        <td class="right nowrap">
          ${a.status !== 'off' ? `<button class="btn sm danger" data-ad-off="${a.id}">强制下架</button>` : ''}
          <button class="btn sm danger" data-ad-del="${a.id}">删除</button>
        </td></tr>`).join('');
      tb.innerHTML = cfg + (rows || `<tr><td colspan="5" class="empty">暂无广告</td></tr>`);
      /* 行动作后整表 load() 重建：快照保留未保存的定价 / 开关编辑 */
      const snapCfg = () => ({
        price: (document.getElementById('adPrice') as HTMLInputElement | null)?.value || '',
        enabled: !!(document.getElementById('adEnabled') as HTMLInputElement | null)?.checked,
      });
      const restoreCfg = (snap: { price: string; enabled: boolean }) => {
        const pr = document.getElementById('adPrice') as HTMLInputElement | null;
        const en = document.getElementById('adEnabled') as HTMLInputElement | null;
        if (pr) pr.value = snap.price;
        if (en) en.checked = snap.enabled;
      };
      const save = document.getElementById('adSaveCfg');
      if (save) save.onclick = () => busy(save, async () => {
        try {
          await api.post('/api/admin/ads/settings', {
            priceNL: Number((document.getElementById('adPrice') as HTMLInputElement).value),
            enabled: (document.getElementById('adEnabled') as HTMLInputElement).checked,
          });
          settingsFeedback('广告设置已保存'); load();
        } catch (e) { settingsFeedback(e.message, 'err'); }
      });
      tb.querySelectorAll('[data-ad-off]').forEach((b) => b.onclick = async () => {
        if (!confirm('强制下架这条广告？用户仍可自行重新开通。')) return;
        const snap = snapCfg();
        await busy(b, async () => {
          try {
            await api.post('/api/admin/ads/' + b.dataset.adOff + '/off', {});
            settingsFeedback('已下架');
            await load();
            restoreCfg(snap);
          } catch (e) { settingsFeedback(e.message, 'err'); }
        });
      });
      tb.querySelectorAll('[data-ad-del]').forEach((b) => b.onclick = async () => {
        if (!confirm('删除这条广告及其续期流水？不可恢复。')) return;
        const snap = snapCfg();
        await busy(b, async () => {
          try {
            await api.del('/api/admin/ads/' + b.dataset.adDel);
            settingsFeedback('已删除');
            await load();
            restoreCfg(snap);
          } catch (e) { settingsFeedback(e.message, 'err'); }
        });
      });
      return;
    }

    if (tab === 'audit') {
      const d = await adminList('/api/admin/audit', stale);
      if (stale()) return;
      tb.innerHTML = d.items.map((a) => `
        <tr>
          <td class="nowrap" style="color:var(--muted)">${fmtTime(a.created_at)}</td>
          <td class="mono" style="color:var(--muted)">${esc(a.email || '系统')}</td>
          <td><span class="badge">${esc(a.action)}</span></td>
          <td class="mono">${esc(a.target || '')}</td>
          <td class="cell-detail" title="${esc(a.detail || '')}">${esc(a.detail || '')}</td>
        </tr>`).join('');
    }
  }
  
  function bindSubActions(tb) {
    const call = async (btn, id, act, body = {}) => {
      if (act === 'reject' || act === 'suspend') {
        const reason = prompt(act === 'reject' ? '驳回原因：' : '停用原因：');
        if (reason === null) return;
        body.reason = reason;
      }
      if (act === 'del' && !confirm('删除该子域名并清空其 DNS 记录？')) return;
      /* prompt / confirm 之后才禁用（同行其它动作一并禁用，防并发改同一域名） */
      const rowBtns = Array.from(btn.closest('tr')?.querySelectorAll('button') || [])
        .filter((x: any) => x !== btn);
      await busy(btn, async () => {
        try {
          if (act === 'del') await api.del('/api/admin/subdomains/' + id);
          else await api.post(`/api/admin/subdomains/${id}/${act}`, body);
          settingsFeedback('操作成功'); load();
        } catch (e) { settingsFeedback(e.message, 'err'); }
      }, rowBtns);
    };
    tb.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => call(b, b.dataset.id, b.dataset.act));
  }
  
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      tab = t.dataset.tab;
      adminPage = 0;   /* Z.119：换 tab 回到第 1 页 */
      load();
    };
  });
  
  mountShell('admin', { optional: true }).then(async (u) => {
    applyBranding(await loadBranding());
    /* Z.84 · 拿不到用户时不再往下跑 load()（那会 401 → 被踢去 /login）；
       Admin.tsx 已先做过登录态确认，这里只是第二道保险。 */
    if (!u) {
      const w = document.querySelector('.wrap');
      if (w && !w.querySelector('.card .alert')) {
        w.innerHTML = '<div class="card"><div class="alert">登录状态已失效，请重新登录。</div><a class="btn primary" href="/login">去登录 →</a></div>';
      }
      return;
    }
    if (u.role !== 'admin') {
      document.querySelector('.wrap').innerHTML =
        '<div class="card"><div class="alert danger">当前账号没有管理员权限。</div><a href="/dashboard">返回我的域名</a></div>';
      return;
    }
    load();
  }).catch((e) => console.error("初始化失败", e));
  
}
