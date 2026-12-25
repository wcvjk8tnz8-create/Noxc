import { useEffect, useState } from 'react';
import { api, refreshRuntime, cleanupPage, authProbe, toast } from '../lib/runtime';
import { openLoginCss } from '../../html/openLoginCss';

/**
 * Z.128 · 开放登录（/open-login）
 *
 * 站长：「单独写一个类似 NodeLoc 开放登录的页面，noxc 的 oauth 可以给
 * 所有人申请，然后 ai 审核」。页面信息架构照实拍：标题 + 双 tab
 * （我的应用 / 我授权过的）+ 说明行右侧「申请接入」+ 应用卡片
 * （客户端编号 / 状态 / 授权人数 / 详情·修改·删除）+ 接口地址面板。
 *
 * 数据全部来自 /api/oauth-apps（用户端，owner 由服务端从会话判定）：
 * 提交申请后由 aiReviewOAuthApp 自动审核，通过即登记 oauth_apps 并
 * 回一次 client_secret（只在这一刻展示），驳回展示 AI 给的原因。
 * 协议端点 / scope / PKCE 不写死，取 /api/oauth-apps 的 endpoints 字段。
 */
type View = {
  requests: Req[]; apps: App[]; consents: Consent[];
  scopes: string[]; endpoints: Record<string, string>; pkce: string; maxAppsPerUser: number;
};
type Req = {
  id: number; name: string; homepage: string; note: string; redirectUris: string[];
  scopes: string[]; status: string; reason: string; approvalSource: string;
  aiModel: string; aiSkipText: string; appId: number | null; clientId: string;
  clientHint: string; createdAt: number; reviewedAt: number | null;
};
type App = {
  id: number; clientId: string; clientHint: string; name: string; homepage: string;
  redirectUris: string[]; scopes: string[]; enabled: boolean; createdAt: number;
  consentCount: number; revoked: boolean;
};
type Consent = {
  appId: number; name: string; homepage: string; clientId: string;
  scopes: string[]; createdAt: number;
};

const fmt = (t: number) => t ? new Date(t).toLocaleDateString('zh-CN') : '—';
const STATUS_EN: Record<string, string> = {
  approved: 'Approved', pending: 'Reviewing', rejected: 'Rejected', revoked: 'Deleted',
};
const statusOf = (s: string) => ({
  approved: ['已通过', ''], pending: ['审核中', 'warn'], rejected: ['已驳回', 'bad'],
  revoked: ['已删除', 'off'],
} as Record<string, string[]>)[s] || [s, 'off'];

const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); toast('已复制'); }
  catch { toast('复制失败，请手动选中', 'err'); }
};

export default function OpenLoginPage() {
  const [view, setView] = useState<View | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<'apps' | 'consents'>('apps');
  const [modal, setModal] = useState<'' | 'apply' | 'detail' | 'edit' | 'secret'>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [current, setCurrent] = useState<Req | null>(null);
  const [secret, setSecret] = useState('');
  const [fName, setFName] = useState('');
  const [fHome, setFHome] = useState('');
  const [fRedirects, setFRedirects] = useState('');
  const [fNote, setFNote] = useState('');
  const [fScopes, setFScopes] = useState<string[]>(['user:read']);

  useEffect(() => {
    document.documentElement.setAttribute('data-page', 'open-login');
    document.body.className = '';
    let alive = true;
    (async () => {
      const u = await authProbe().catch(() => null);
      if (!alive) return;
      setAuthed(!!(u && u.id));
      if (u && u.id) { try { setView(await api.get('/api/oauth-apps')); } catch (e: any) { setErr(e?.message || '加载失败'); } }
      try { refreshRuntime(); } catch {}
    })();
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setModal(''); };
    document.addEventListener('keydown', onEsc);
    return () => { alive = false; document.removeEventListener('keydown', onEsc);
      document.documentElement.removeAttribute('data-page'); cleanupPage(); };
  }, []);

  const reload = async () => { try { setView(await api.get('/api/oauth-apps')); } catch (e: any) { setErr(e?.message || '加载失败'); } };
  const appOf = (r: Req) => view?.apps.find((a) => a.id === r.appId) || null;
  const openApply = () => {
    setFName(''); setFHome(''); setFRedirects(''); setFNote('');
    setFScopes(view?.scopes?.length ? [view.scopes[0]] : ['user:read']);
    setErr(''); setModal('apply');
  };
  const toggleScope = (s: string) => setFScopes((cur) => cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]);

  const submit = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      const d: any = await api.req('POST', '/api/oauth-apps', {
        name: fName, homepage: fHome, note: fNote,
        redirectUris: fRedirects, scopes: fScopes,
      });
      await reload();
      if (d.created && d.clientSecret) { setSecret(d.clientSecret); setModal('secret'); }
      else {
        setModal('');
        toast(d.aiReviewed ? `AI 审核未通过：${d.aiReason || '请修改用途后重试'}` : '申请未通过', 'err');
      }
    } catch (e: any) { setErr(e?.message || '提交失败'); }
    finally { setBusy(false); }
  };

  const remove = async (r: Req) => {
    if (!r.appId || busy) return;
    if (!window.confirm(`确定删除「${r.name}」？应用会被停用、全部已发 token 立即作废，且不可恢复。`)) return;
    setBusy(true);
    try { await api.req('DELETE', `/api/oauth-apps/${r.appId}`); await reload(); setModal(''); toast('应用已删除'); }
    catch (e: any) { toast(e?.message || '删除失败', 'err'); }
    finally { setBusy(false); }
  };
  const rotate = async (r: Req) => {
    if (!r.appId || busy) return;
    setBusy(true);
    try { const d: any = await api.req('POST', `/api/oauth-apps/${r.appId}/rotate`);
      setSecret(d.clientSecret); setModal('secret'); toast('旧密钥已失效'); }
    catch (e: any) { toast(e?.message || '轮换失败', 'err'); }
    finally { setBusy(false); }
  };
  const saveEdit = async (r: Req) => {
    if (!r.appId || busy) return;
    setBusy(true); setErr('');
    try { await api.req('PATCH', `/api/oauth-apps/${r.appId}`, { name: fName, homepage: fHome, note: fNote });
      await reload(); setModal(''); toast('资料已更新'); }
    catch (e: any) { setErr(e?.message || '保存失败'); }
    finally { setBusy(false); }
  };
  const revokeConsent = async (c: Consent) => {
    if (busy) return;
    setBusy(true);
    try { await api.req('DELETE', `/api/oauth-apps/consent/${c.appId}`); await reload(); toast('授权已撤销'); }
    catch (e: any) { toast(e?.message || '撤销失败', 'err'); }
    finally { setBusy(false); }
  };

  const discovery = view?.endpoints?.discovery || '/.well-known/oauth-authorization-server';
  const discoveryUrl = (typeof location !== 'undefined' ? location.origin : '') + discovery;

  return (
    <div className="page-root ol-root" data-ready="1">
      <style>{openLoginCss}</style>
      <div className="ol-bar">
        <div className="ol-crumb"><a href="/">NOXC</a><span>/</span><b data-en="Open Login">开放登录</b></div>
        <span className="ol-spacer" />
        <span className="ol-lang">OAUTH 2.0 · PKCE {view?.pkce || 'S256'}</span>
      </div>

      <div className="ol-head">
        <h1 data-en="Open Login">开放登录</h1>
        <p className="ol-sub" data-en="Let your site sign in with Noxc accounts. Any signed-in user can submit an integration request; AI reviews it automatically, approves instantly, and a rejection always comes with a reason without taking up an app slot.">让你的网站「用 Noxc 账号登录」。任何登录用户都可以提交接入申请，由 AI 自动审核，通过后立即开通；被驳回会给出原因，且不占用应用名额。</p>
      </div>

      <div className="ol-tabs" role="tablist">
        <button type="button" className={`ol-tab ${tab === 'apps' ? 'on' : ''}`} role="tab"
          aria-selected={tab === 'apps'} data-en="My Apps" onClick={() => setTab('apps')}>我的应用</button>
        <button type="button" className={`ol-tab ${tab === 'consents' ? 'on' : ''}`} role="tab"
          aria-selected={tab === 'consents'} data-en="My Authorizations" onClick={() => setTab('consents')}>我授权过的</button>
      </div>

      {authed === false && (
        <div className="ol-panel"><div className="ol-empty">
          <span data-en="An account is required to apply." >申请接入需要 Noxc 账号。</span><a href="/login" className="ol-doc" data-en="Sign in →">去登录 →</a>
        </div></div>
      )}
      {authed === null && <div className="ol-panel"><div className="ol-empty" data-en="Loading…">加载中…</div></div>}
      {err && !modal && <div className="ol-panel"><div className="ol-empty" data-no-i18n>{err}</div></div>}

      {authed && tab === 'apps' && (
        <>
          <div className="ol-intro">
            <p data-en="AI reviews the purpose, homepage and redirect URIs; the client ID is issued only after approval. The client_secret is shown once, at issuance or rotation.">提交之后要由 AI 审核用途、主页与回调地址，通过后才下发客户端编号；client_secret 只在开通或轮换时显示一次。</p>
            <button type="button" className="ol-btn primary" data-en="+ Apply for access" onClick={openApply}>+ 申请接入</button>
          </div>
          <div className="ol-panel">
            {!view ? <div className="ol-empty" data-en="Loading…">加载中…</div>
              : view.requests.length === 0 ? (
                <div className="ol-empty">还没有接入申请。点右上角「申请接入」，填好用途说明就能交给 AI 审核。</div>
              ) : view.requests.map((r) => {
                const [label, tone] = statusOf(r.status);
                const app = appOf(r);
                return (
                  <div className="ol-row" key={r.id}>
                    <div className="ol-avatar" data-no-i18n>{r.name.slice(0, 1).toUpperCase()}</div>
                    <div className="ol-row-main">
                      <b data-no-i18n>{r.name}</b>
                      <small data-en="No website provided">{r.homepage || '未填写网站'}</small>
                    </div>
                    <div className="ol-cell">
                      <span className="k" data-en="Client ID">客户端编号</span>
                      <span className="v">{r.clientHint || '—'}</span>
                    </div>
                    <div className="ol-cell">
                      <span className="k" data-en="Status">状态</span>
                      <span className="v"><i className={`ol-badge ${tone}`} data-en={STATUS_EN[r.status] || label}>{label}</i></span>
                    </div>
                    <div className="ol-cell">
                      <span className="k" data-en="Authorizations">授权人数</span>
                      <span className="v" data-en={app ? `${app.consentCount} people authorized` : '—'}>{app ? `${app.consentCount} 人授权过` : '—'}</span>
                    </div>
                    <div className="ol-cell">
                      <span className="k" data-en="Applied">申请日期</span>
                      <span className="v">{fmt(r.createdAt)}</span>
                    </div>
                    <div className="ol-row-ops">
                      <button type="button" className="ol-btn sm" data-en="Details" onClick={() => { setCurrent(r); setErr(''); setModal('detail'); }}>详情</button>
                      {app && app.enabled && (
                        <button type="button" className="ol-btn sm" onClick={() => {
                          setCurrent(r); setFName(r.name); setFHome(r.homepage); setFNote(r.note);
                          setErr(''); setModal('edit');
                        }} data-en="Edit">修改</button>
                      )}
                      {app && app.enabled && (
                        <button type="button" className="ol-btn sm danger" data-en="Delete" disabled={busy} onClick={() => remove(r)}>删除</button>
                      )}
                      {r.status === 'rejected' && (
                        <button type="button" className="ol-btn sm" data-en="Apply again" onClick={openApply}>重新申请</button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </>
      )}

      {authed && tab === 'consents' && (
        <>
          <div className="ol-intro"><p data-en="Third-party apps you have authorized with your Noxc account. Revoking immediately invalidates the tokens they already hold.">这里列出你用 Noxc 账号授权登录过的第三方应用；撤销后该应用已拿到的 token 会立即作废。</p></div>
          <div className="ol-panel">
            {!view ? <div className="ol-empty" data-en="Loading…">加载中…</div>
              : view.consents.length === 0 ? <div className="ol-empty" data-en="You have not authorized any third-party app yet.">还没有授权过任何第三方应用。</div>
                : view.consents.map((c) => (
                  <div className="ol-row" key={c.appId}>
                    <div className="ol-avatar" data-no-i18n>{(c.name || '?').slice(0, 1).toUpperCase()}</div>
                    <div className="ol-row-main"><b data-en="(app removed)" data-no-i18n>{c.name || '（应用已移除）'}</b><small>{c.homepage || c.clientId}</small></div>
                    <div className="ol-cell"><span className="k" data-en="Scopes">授权范围</span><span className="v">{c.scopes.join(' · ') || '—'}</span></div>
                    <div className="ol-cell"><span className="k" data-en="Authorized">授权日期</span><span className="v">{fmt(c.createdAt)}</span></div>
                    <div className="ol-row-ops">
                      <button type="button" className="ol-btn sm danger" data-en="Revoke" disabled={busy} onClick={() => revokeConsent(c)}>撤销授权</button>
                    </div>
                  </div>
                ))}
          </div>
        </>
      )}

      <div className="ol-panel ol-api">
        <h2 data-en="Endpoints">接口地址</h2>
        <p className="ol-hint" data-en="Give this URL to any OpenID Connect client: authorization, token and userinfo endpoints are all inside. Only read-only scopes are offered, PKCE S256 is mandatory.">对接时把这个地址交给支持 OpenID Connect 的程序，授权、换令牌、取用户信息的地址都在里面。本站只开放只读 scope，强制 PKCE S256。</p>
        <div className="ol-url">
          <code>{discoveryUrl}</code>
          <button type="button" className="ol-btn sm" data-en="Copy" onClick={() => copy(discoveryUrl)}>复制</button>
        </div>
        {view && <div className="ol-ep">
          {Object.entries(view.endpoints).map(([k, p]) => <span key={k}>{k}: {p}</span>)}
          {view.scopes.map((s) => <span key={s}>scope: {s}</span>)}
        </div>}
        <a className="ol-doc" href="/docs/oauth-provider.html" data-en="Integration docs ↗">查看对接文档 ↗</a>
      </div>

      {modal && (
        <div className="ol-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) setModal(''); }}>
          <div className="ol-modal" role="dialog" aria-modal="true" aria-label={
            modal === 'apply' ? 'Apply for access' : modal === 'detail' ? 'App details' : modal === 'edit' ? 'Edit app' : 'Client secret'
          }>
            {modal === 'apply' && <>
              <h3 data-en="Apply for access">申请接入</h3>
              <p className="ol-mh" data-en="AI reviews the app name, homepage, redirect URIs and purpose. On approval a client ID and secret are issued immediately.">提交后由 AI 自动审核应用名、主页、回调地址与用途说明；通过后立即下发客户端编号与密钥。</p>
              <div className="ol-field"><label data-en="App name">应用名称</label>
                <input className="ol-input" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="e.g. My Blog" /></div>
              <div className="ol-field"><label data-en="Homepage (optional)">网站主页（选填）</label>
                <input className="ol-input" value={fHome} onChange={(e) => setFHome(e.target.value)} placeholder="https://example.com" /></div>
              <div className="ol-field"><label data-en="Redirect URIs">回调地址</label>
                <textarea className="ol-textarea" value={fRedirects} onChange={(e) => setFRedirects(e.target.value)}
                  placeholder={'https://example.com/oauth/callback\nOne per line, or separated by commas'} />
                <div className="ol-tip" data-en="HTTPS only (http://localhost allowed for local testing), exact match, up to 10 URIs. Redirect URIs cannot be changed after approval.">必须 https（本地联调可用 http://localhost），精确匹配，最多 10 个。审核通过后不可自助修改。</div></div>
              <div className="ol-field"><label data-en="Purpose">用途说明</label>
                <textarea className="ol-textarea" value={fNote} onChange={(e) => setFNote(e.target.value)}
                  placeholder="What your site does and why it needs Noxc sign-in" />
                <div className="ol-tip" data-en="AI uses this to detect phishing, impersonation or malicious sites. Please be specific.">AI 据此判断是否为钓鱼 / 仿冒 / 恶意站点，请写清楚。</div></div>
              <div className="ol-field"><label data-en="Scopes">申请权限</label>
                <div className="ol-checks">{(view?.scopes || ['user:read', 'domains:read']).map((s) => (
                  <label key={s}><input type="checkbox" checked={fScopes.includes(s)} onChange={() => toggleScope(s)} />{s}</label>
                ))}</div></div>
              {err && <div className="ol-alert" data-no-i18n>{err}</div>}
              <div className="ol-modal-ops">
                <button type="button" className="ol-btn" data-en="Cancel" onClick={() => setModal('')}>取消</button>
                <button type="button" className="ol-btn primary" data-en={busy ? 'AI reviewing…' : 'Submit'} disabled={busy} onClick={submit}>{busy ? 'AI 审核中…' : '提交申请'}</button>
              </div>
            </>}

            {modal === 'detail' && current && <>
              <h3 data-no-i18n>{current.name}</h3>
              <p className="ol-mh" data-en={`Request #${current.id} · ${fmt(current.createdAt)}`}>申请编号 #{current.id} · {fmt(current.createdAt)}</p>
              <div className="ol-kv"><b data-en="Status">状态</b><span><i className={`ol-badge ${statusOf(current.status)[1]}`} data-en={STATUS_EN[current.status] || statusOf(current.status)[0]}>{statusOf(current.status)[0]}</i></span></div>
              <div className="ol-kv"><b data-en="Client ID">客户端编号</b><span data-en={current.clientId || '(issued after approval)'}>{current.clientId || '（审核通过后才生成）'}</span></div>
              {current.clientId && <div className="ol-modal-ops" style={{ marginTop: 8, justifyContent: 'flex-start' }}>
                <button type="button" className="ol-btn sm" data-en="Copy ID" onClick={() => copy(current.clientId)}>复制编号</button></div>}
              <div className="ol-kv"><b data-en="Homepage">主页</b><span>{current.homepage || '—'}</span></div>
              <div className="ol-kv"><b data-en="Redirect URIs">回调地址</b><span>{current.redirectUris.join('\n') || '—'}</span></div>
              <div className="ol-kv"><b data-en="Scopes">权限</b><span>{current.scopes.join(' · ') || '—'}</span></div>
              <div className="ol-kv"><b data-en="Purpose">用途说明</b><span style={{ whiteSpace: 'pre-wrap' }} data-no-i18n>{current.note || '—'}</span></div>
              <div className="ol-kv"><b data-en="Review">审核来源</b><span data-en={current.approvalSource === 'ai-pass' ? `AI approved${current.aiModel ? ` · ${current.aiModel}` : ''}`
                : current.approvalSource === 'ai-reject' ? 'AI rejected' : current.approvalSource || '—'}>{current.approvalSource === 'ai-pass' ? `AI 自动审核通过${current.aiModel ? ` · ${current.aiModel}` : ''}`
                : current.approvalSource === 'ai-reject' ? 'AI 自动审核驳回' : current.approvalSource || '—'}</span></div>
              {current.status === 'rejected' && <div className="ol-alert" data-en="Rejected. The name and redirect URIs are released, so you can apply again with changes."><span data-no-i18n>审核未通过：{current.reason || '未给出原因'}。</span>名称与回调地址已释放，可以修改后重新申请。</div>}
              {current.aiSkipText && <div className="ol-alert" data-no-i18n>{current.aiSkipText}</div>}
              <div className="ol-modal-ops">
                <button type="button" className="ol-btn" data-en="Close" onClick={() => setModal('')}>关闭</button>
                {current.appId && appOf(current)?.enabled && <>
                  <button type="button" className="ol-btn sm" data-en="Rotate secret" disabled={busy} onClick={() => rotate(current)}>轮换密钥</button>
                </>}
              </div>
            </>}

            {modal === 'edit' && current && <>
              <h3 data-en="Edit app">修改应用</h3>
              <p className="ol-mh" data-en="Only display info is editable; redirect URIs and scopes were AI-reviewed and cannot be changed here. Delete and re-apply to change them.">可修改展示资料；回调地址与权限经过 AI 审核，不能自助更改，需要改动请删除后重新申请。</p>
              <div className="ol-field"><label>应用名称</label>
                <input className="ol-input" value={fName} onChange={(e) => setFName(e.target.value)} /></div>
              <div className="ol-field"><label data-en="Homepage">网站主页</label>
                <input className="ol-input" value={fHome} onChange={(e) => setFHome(e.target.value)} placeholder="https://example.com" /></div>
              <div className="ol-field"><label>用途说明</label>
                <textarea className="ol-textarea" value={fNote} onChange={(e) => setFNote(e.target.value)} /></div>
              {err && <div className="ol-alert">{err}</div>}
              <div className="ol-modal-ops">
                <button type="button" className="ol-btn" onClick={() => setModal('')}>取消</button>
                <button type="button" className="ol-btn primary" data-en="Save" disabled={busy} onClick={() => saveEdit(current)}>保存</button>
              </div>
            </>}

            {modal === 'secret' && <>
              <h3 data-en="Client secret">客户端密钥</h3>
              <p className="ol-mh" data-en="The client_secret is shown only once. Save it in your server config now; after closing you can only rotate it.">client_secret 只显示这一次，请立即保存到你的服务端配置；关闭后无法再次查看，只能轮换。</p>
              <code className="ol-secret">{secret}</code>
              <div className="ol-modal-ops">
                <button type="button" className="ol-btn" data-en="Copy" onClick={() => copy(secret)}>复制</button>
                <button type="button" className="ol-btn primary" data-en="I saved it" onClick={() => { setSecret(''); setModal(''); }}>我已保存</button>
              </div>
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
