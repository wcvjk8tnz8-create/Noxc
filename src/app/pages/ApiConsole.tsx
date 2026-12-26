import { useEffect, useRef, useState } from 'react';
import { MorphIcon } from 'morphicons/react';
import {
  api, refreshRuntime, cleanupPage, authProbe, readUserCache, toast,
} from '../lib/runtime';
import { setLang as setI18nLang, currentLang, type Lang } from '../lib/i18n';
import { apiConsoleCss } from '../../html/apiConsoleCss';
import { liquidGlassCss } from '../../html/liquidGlassCss';
/* Z.124 · 记录类型下拉与 /api/config 共用同一份常量，不再手抄一份 9 种清单 */
import { TYPE_NAMES } from '../../lib/records';

/**
 * API 控制台 · 独立直达页 /api-console（宽幅开发者工作台）
 *
 * 站长第二轮口径：
 *   · 「所有人都可以用 api key，不是我给，是自动生成的」—— 不再有管理员
 *     授权态，登录用户第一次打开就自动拿到一把默认密钥；
 *   · 「在新建密钥后仍然可以复制」—— 明文由服务端持久化，列表每行都有
 *     「复制」，关掉页面隔天回来照样能复制，不再「只显示一次」；
 *   · 「控制台界面做的不同点，不要和支付界面相近」—— 这一版不是
 *     /energy 那种居中圆角单卡，而是宽幅 1180px 工作台：左对齐标题 +
 *     方角数据块 + 行内新建条 + 紧凑表格 + 反色终端面板。
 *
 * 不挂控制台骨架（没有左侧导航），形态层与支付页刻意反着来。
 */

type KeyRow = {
  id: number; name: string; key: string; prefix: string; scopes: string;
  allowedOrigins: string[]; enabled: boolean; revoked: boolean;
  lastUsedAt: number | null; useCount: number; createdAt: number;
};
type Cfg = {
  keys: KeyRow[]; autoCreated: boolean; scopes: string[]; base: string;
  endpoints: { method: string; path: string; desc: string }[];
};
/* Z.125 · 按域名后端对应的记录类型清单（/api/config 同源，公开可缓存） */
type SiteCfg = {
  recordTypesByProvider?: Record<string, { key: string }[]>;
  rootBackends?: Record<string, string>;
};
type Quota = {
  email: string; quota: number; quotaUnlimited: boolean; used: number;
  request: { id: number; reason: string; status: string; reviewNote: string; createdAt: number } | null;
  hasPending: boolean; canApply: boolean;
};
/* Z.102 · Noxc OAuth Provider：API 控制台里的「用 Noxc 账号登录你的站点」接入面板。
   只下发端点 / scope；应用登记不再由站长独揽，Z.133 起任何登录用户都能在
   本控制台直接提交申请（AI 自动审核），client_secret 只在开通时显示一次。 */
type OAuthInfo = {
  provider: string; version: string; scopes: string[];
  endpoints: Record<string, string>; discovery: string; docs: string; note: string;
};

const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m11.32 0 1.41 1.41M4.93 4.93l1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';
const CHEVRON_DOWN = 'M6 9l6 6 6-6';
const CHEVRON_UP = 'M6 15l6-6 6 6';

const fmt = (t: number | null) => t ? new Date(t).toLocaleDateString('zh-CN') : '—';

export default function ApiConsolePage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [siteCfg, setSiteCfg] = useState<SiteCfg | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [oauth, setOauth] = useState<OAuthInfo | null>(null);
  const [reason, setReason] = useState('');
  const [quotaBusy, setQuotaBusy] = useState(false);
  const [err, setErr] = useState<string>('');
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [tab, setTab] = useState<'curl' | 'php' | 'js'>('curl');
  const [lang, setLangState] = useState<Lang>(() => currentLang());
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try { return (window as any).MeoyTheme?.get?.() === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });

  /* ── Z.93 · 域名工作台：控制台里直接改 DNS / 续费 / NS / 备注 / 释放 ──
     全部走登录态 cookie 会话调网页端同一套接口，与 /domain、后台、开放 API
     的归属校验 / 审计 / DNS 后端逐字一致；不另写一套写逻辑。 */
  type Dom = { id: number; fqdn: string; status: string; note?: string; expiry?: any };
  type Rec = { id: number; type: string; host: string; content: string; ttl: number; verify_lock?: boolean };
  const [opsOpen, setOpsOpen] = useState(false);
  const [domains, setDomains] = useState<Dom[]>([]);
  const [selId, setSelId] = useState(0);
  const [recs, setRecs] = useState<Rec[]>([]);
  const [deleg, setDeleg] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [opsBusy, setOpsBusy] = useState(false);
  const [opsMsg, setOpsMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [rType, setRType] = useState('A');
  const [rHost, setRHost] = useState('@');
  const [rContent, setRContent] = useState('');
  const [rTtl, setRTtl] = useState('600');
  const [editId, setEditId] = useState<number | null>(null);
  const [nsProvider, setNsProvider] = useState('custom');
  const [nsText, setNsText] = useState('');
  const [noteText, setNoteText] = useState('');
  const [releaseText, setReleaseText] = useState('');
  const [reduce, setReduce] = useState(() => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  });

  const opsSay = (text: string, err = false) => setOpsMsg({ text, err });
  const loadDomains = async () => {
    try {
      const d = await api.get('/api/subdomains/mine');
      setDomains(d.items || []);
      setSelId((cur) => cur || (d.items && d.items[0] ? d.items[0].id : 0));
    } catch { setDomains([]); }
  };
  const opsSeq = useRef(0);
  const loadDomainOps = async (id: number) => {
    if (!id) return;
    const seq = ++opsSeq.current;
    try { const r = await api.get(`/api/subdomains/${id}/records`); if (seq === opsSeq.current) setRecs(r.records || []); }
    catch { if (seq === opsSeq.current) setRecs([]); }
    try { const d = await api.get(`/api/delegation/${id}/delegation`); if (seq === opsSeq.current) setDeleg(d); }
    catch { if (seq === opsSeq.current) setDeleg(null); }
    if (seq !== opsSeq.current) return;
    const dom = domains.find((x) => x.id === id);
    if (dom) setNoteText(dom.note || '');
  };
  /* 切域名必须同步清掉上一域名的编辑态，否则界面是 B、PATCH 的是 A 的记录 */
  const switchDomain = (id: number) => {
    opsSeq.current++;
    setSelId(id); setOpsMsg(null);
    setEditId(null); setRContent(''); setRHost('@'); setRType('A');
    setRecs([]); setDeleg(null); setNoteText(''); setReleaseText(''); setNsText('');
  };
  const opsRun = async (fn: () => Promise<any>, okText: string) => {
    setOpsBusy(true); setOpsMsg(null);
    try {
      await fn(); opsSay(okText);
      await loadDomains(); await loadDomainOps(selId);
      setEditId(null); setRContent(''); setRHost('@'); setRType('A');
    } catch (e: any) { opsSay(e?.message || '操作失败', true); }
    finally { setOpsBusy(false); }
  };
  const recBody = () => ({ type: rType, host: rHost, content: rContent, ttl: Number(rTtl) || 600 });
  const editRec = (r: Rec) => {
    setEditId(r.id); setRType(r.type); setRHost(r.host); setRContent(r.content);
    setRTtl(String(r.ttl || 600));
  };

  const load = async () => {
    try {
      const d = await api.get('/api/api-keys');
      setCfg(d); setErr('');
      /* Z.125：按后端对应的清单在 /api/config，与 key 列表分开取，零改动服务端 */
      api.get('/api/config').then((s: any) => setSiteCfg(s)).catch(() => setSiteCfg(null));
      /* Z.79：拿到 key 列表就说明会话有效 —— 不依赖 authProbe 单次结果 */
      if (d && Array.isArray(d.keys)) setAuthed(true);
      /* 配额概况与申请状态：API 注册的域名占的就是这个账号的额度 */
      api.get('/api/quota-request/mine').then((q) => setQuota(q)).catch(() => setQuota(null));
    } catch (e: any) {
      setErr(e?.message || '配置载入失败');
      setCfg(null);
    }
  };

  useEffect(() => {
    document.body.className = '';
    document.documentElement.setAttribute('data-skin', 'doc');
    document.documentElement.setAttribute('data-page', 'api-console');
    (window as any).MEOY_PUBLIC_PAGE = true;
    let alive = true;
    (async () => {
      void load();
      void loadDomains();
      api.get('/api/delegation/providers').then((p) => setProviders(p.items || [])).catch(() => {});
      api.get('/api/oauth/provider').then((d) => setOauth(d)).catch(() => setOauth(null));
      authProbe().then((u) => { if (alive) setAuthed(!!(u && u.id)); });
      if (alive) refreshRuntime();
    })();
    return () => {
      alive = false;
      document.documentElement.removeAttribute('data-page');
      cleanupPage();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (opsOpen && selId) void loadDomainOps(selId); }, [opsOpen, selId]);
  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const fn = () => setReduce(mq.matches);
      mq.addEventListener?.('change', fn);
      return () => mq.removeEventListener?.('change', fn);
    } catch { return undefined; }
  }, []);

  const create = async () => {
    setBusy(true); setMsg(null);
    try {
      const d = await api.post('/api/api-keys', { name, allowedOrigins: origins });
      setName(''); setOrigins('');
      setMsg({ text: '已创建。明文已保存，关掉页面后回到这里点「复制」仍可取回。', err: false });
      await load();
    } catch (e: any) { setMsg({ text: e?.message || '创建失败', err: true }); }
    finally { setBusy(false); }
  };

  const applyQuota = async () => {
    setQuotaBusy(true); setMsg(null);
    try {
      await api.post('/api/quota-request', { reason });
      setReason('');
      setMsg({ text: '已提交，站长会在后台「配额申请」里看到并审核。', err: false });
      const q = await api.get('/api/quota-request/mine');
      setQuota(q);
      toast('申请已提交');
    } catch (e: any) { setMsg({ text: e?.message || '提交失败', err: true }); }
    finally { setQuotaBusy(false); }
  };

  const act = async (id: number, path: 'revoke' | 'toggle', body: any = {}) => {
    setBusy(true); setMsg(null);
    try {
      await api.post(`/api/api-keys/${id}/${path}`, body);
      toast(path === 'revoke' ? '已撤销，该 key 立即失效' : '已更新');
      await load();
    } catch (e: any) { setMsg({ text: e?.message || '操作失败', err: true }); }
    finally { setBusy(false); }
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast('密钥已复制'); }
    catch { toast('复制失败，请手动选中', 'err'); }
  };

  const switchLang = (next: Lang) => { setI18nLang(next); setLangState(next); };
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try { (window as any).MeoyTheme?.set?.(next); } catch { /* 运行时未就绪时忽略 */ }
    setThemeState(next);
  };

  /* Z.125 · 所选域名的 DNS 后端决定下拉清单：AnyNS=图1、Spaceship=图2+3、
     Cloudflare=8 种。后端未知时回退全量 TYPE_NAMES。 */
  const backendOfFqdn = (fqdn: string) => {
    const backs = siteCfg?.rootBackends || {};
    return Object.keys(backs).filter((r) => fqdn === r || fqdn.endsWith('.' + r))
      .sort((a, b) => b.length - a.length)[0];
  };
  const selDomain = domains.find((d) => d.id === selId);
  const selBackend = selDomain ? backendOfFqdn(String(selDomain.fqdn || '').toLowerCase()) : '';
  const backendKey = selBackend ? String(siteCfg?.rootBackends?.[selBackend] || '') : '';
  const consoleTypes = (backendKey && siteCfg?.recordTypesByProvider?.[backendKey])
    || TYPE_NAMES.map((k) => ({ key: k }));
  const consoleTypeKeys = consoleTypes.map((x: any) => String(x.key));
  const base = cfg?.base || (typeof location !== 'undefined' ? location.origin : 'https://your-domain.example');
  const rootHint = 'noxc.uk';
  const examples: Record<string, string> = {
    curl: [
      '$ # 查询名称是否可注册（价格 / 积分与网页一致）',
      `$ curl -sS "${base}/api/open/v1/check?label=mysite&root=${rootHint}" \\`,
      '    -H "Authorization: Bearer <YOUR_API_KEY>"',
      '',
      '$ # 注册域名：归属该 key 绑定的账号，扣该账号积分',
      `$ curl -sS -X POST "${base}/api/open/v1/domains" \\`,
      '    -H "Authorization: Bearer <YOUR_API_KEY>" \\',
      '    -H "Content-Type: application/json" \\',
      `    -d '{"label":"mysite","root":"${rootHint}","note":"from my site"}'`,
      '',
      '$ # 列出该账号名下已有域名',
      `$ curl -sS "${base}/api/open/v1/domains" \\`,
      '    -H "Authorization: Bearer <YOUR_API_KEY>"',
    ].join('\n'),
    php: [
      '$ <?php',
      '$ // 必须放服务端：key 绝不出现在浏览器 JS / 前端源码里',
      '$ $key  = getenv("NOXC_API_KEY");',
      `$ $base = "${base}/api/open/v1";`,
      '$',
      '$ $ch = curl_init($base . "/domains");',
      '$ curl_setopt_array($ch, [',
      '$   CURLOPT_POST => true,',
      '$   CURLOPT_RETURNTRANSFER => true,',
      '$   CURLOPT_HTTPHEADER => [',
      '$     "Authorization: Bearer " . $key,',
      '$     "Content-Type: application/json",',
      '$   ],',
      `$   CURLOPT_POSTFIELDS => json_encode(["label"=>"mysite","root"=>"${rootHint}"]),`,
      '$ ]);',
      '$ $res = json_decode(curl_exec($ch), true);',
      '$ curl_close($ch);',
      '$ echo $res["fqdn"] ?? $res["message"];',
    ].join('\n'),
    js: [
      '$ // Node.js 服务端（Express / Next.js API route / Worker 均可）',
      '$ const KEY  = process.env.NOXC_API_KEY;',
      `$ const BASE = "${base}/api/open/v1";`,
      '$',
      '$ async function register(label) {',
      '$   const r = await fetch(`${BASE}/domains`, {',
      '$     method: "POST",',
      '$     headers: {',
      '$       "Authorization": `Bearer ${KEY}`,',
      '$       "Content-Type": "application/json",',
      '$     },',
      `$     body: JSON.stringify({ label, root: "${rootHint}" }),`,
      '$   });',
      '$   const d = await r.json();',
      '$   if (!d.success) throw new Error(d.message);',
      '$   return d.fqdn;',
      '$ }',
    ].join('\n'),
  };

  const keys = cfg?.keys || [];
  const activeCount = keys.filter((k) => k.enabled && !k.revoked).length;
  const totalCalls = keys.reduce((n, k) => n + (k.useCount || 0), 0);

  return (
    <div className="page-root ak-root" data-ready="1">
      <style>{apiConsoleCss + liquidGlassCss}</style>
      <div id="bg"></div>
      <div className="ak-bar">
        <div className="ak-bar-in">
          <div className="ak-crumb">
            <a href="/">NOXC</a><i>/</i><span data-en="console">控制台</span><i>/</i><b data-en="api-keys">api-keys</b>
          </div>
          <div className="ak-actions">
            <a className="ak-link" href="https://docs.noxc.uk" data-en="DOCS ↗">DOCS ↗</a>
            <span className="lang-switch" data-no-i18n role="group" aria-label="Language">
              <button type="button" data-lang-set="zh" className={lang === 'zh' ? 'on' : ''}
                onClick={() => switchLang('zh')}>中</button>
              <i>/</i>
              <button type="button" data-lang-set="en" className={lang === 'en' ? 'on' : ''}
                onClick={() => switchLang('en')}>EN</button>
            </span>
            <button type="button" className="ak-theme" onClick={toggleTheme}
              aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
              dangerouslySetInnerHTML={{ __html: theme === 'dark' ? SUN : MOON }} />
          </div>
        </div>
      </div>

      <main className="ak-wrap">
        <div className="ak-head">
          <div className="ak-head-l">
            <span className="ak-tag">open api / v1</span>
            <h1 data-en="API Console">API 控制台</h1>
            <p data-en="Every account gets a key automatically. Copy it anytime, put it on your server, and register Noxc domains from your own site.">
              每个账号自动拥有一把密钥，随时可复制。放到你自己站点的服务端，访客不用跳来本站就能注册这里的域名。
            </p>
          </div>
          <div className="ak-stats">
            <div className="ak-stat"><b>{keys.length}</b><span data-en="KEYS">密钥</span></div>
            <div className="ak-stat"><b>{activeCount}</b><span data-en="ACTIVE">有效</span></div>
            <div className="ak-stat"><b>{totalCalls}</b><span data-en="CALLS">调用</span></div>
          </div>
        </div>

        {msg && <div className={msg.err ? 'ak-alert err' : 'ak-alert'}>{msg.text}</div>}

        {!authed ? (
          <div className="ak-alert" data-en="Sign in to see your keys. A default key is created automatically on your first visit.">
            请先登录 —— 登录后会自动为你生成一把默认密钥，无需站长开通。<a href="/login"> 去登录 →</a>
          </div>
        ) : err ? (
          <div className="ak-alert err" data-en="Load failed">载入失败：{err} <button className="ak-btn sm" onClick={() => void load()}>重试</button></div>
        ) : !cfg ? (
          <div className="ak-empty">loading…</div>
        ) : (
          <>
            {/* 配额横条：API 注册的域名占本账号额度，这里可申请不限量 */}
            <div className="ak-quota">
              <div className="ak-quota-l">
                <div className="ak-quota-k" data-en="QUOTA">配额</div>
                <div className="ak-quota-v">
                  <b>{quota ? (quota.quotaUnlimited ? '∞ 不限量' : quota.quota) : '—'}</b>
                  <span> / {quota ? `已用 ${quota.used ?? 0}` : '已用 —'}</span>
                </div>
                <div className="ak-hint" data-en="Domains registered through your API keys count against this quota.">
                  透过你的 API key 注册的域名都算在这个账号名下，占这里的额度。
                </div>
              </div>
              <div className="ak-quota-r">
                {quota && quota.quotaUnlimited ? (
                  <span className="ak-badge ok" data-en="UNLIMITED GRANTED">已获无限配额</span>
                ) : quota && quota.hasPending ? (
                  <span className="ak-badge" data-en="PENDING REVIEW">申请待审核</span>
                ) : quota && quota.request && quota.request.status === 'rejected' ? (
                  <span className="ak-badge off" data-en="LAST REQUEST REJECTED">上次申请被驳回</span>
                ) : null}
                {quota && quota.request && quota.request.reviewNote && (
                  <div className="ak-hint" data-en="review note">站长备注：{quota.request.reviewNote}</div>
                )}
                {quota && quota.canApply && (
                  <div className="ak-quota-f">
                    <input className="ak-input" value={reason} onChange={(e) => setReason(e.target.value)}
                      placeholder="申请理由：站点用途 / 预计域名数量" maxLength={300} />
                    <button className="ak-btn primary" disabled={quotaBusy} onClick={() => void applyQuota()}
                      data-en="APPLY UNLIMITED">申请无限配额</button>
                  </div>
                )}
              </div>
            </div>

            {/* 行内新建条：不是支付页那种卡片表单 */}
            <div className="ak-new">
              <div className="ak-field">
                <label data-en="site label">站点备注</label>
                <input className="ak-input" value={name} onChange={(e) => setName(e.target.value)}
                  placeholder="my-blog / shop.example.com" maxLength={60} />
              </div>
              <div className="ak-field">
                <label data-en="allowed origins">允许来源（选填，逗号分隔）</label>
                <input className="ak-input" value={origins} onChange={(e) => setOrigins(e.target.value)}
                  placeholder="shop.example.com, app.example.com" />
              </div>
              <button className="ak-btn primary" disabled={busy} onClick={() => void create()}
                data-en="+ NEW KEY">+ 新建密钥</button>
            </div>
            <div className="ak-hint" style={{ paddingTop: 8 }}>
              留空「允许来源」= 不限制浏览器来源；不带 Origin 头的服务端调用始终放行。每个账号最多 10 把有效密钥。
            </div>

            {/* 紧凑表格：明文随时可复制 */}
            <div className="ak-sec-head">
              <h2 data-en="YOUR KEYS">你的密钥</h2>
              <span className="ak-hint" data-en="Plaintext is saved. Re-copy anytime.">明文已保存，随时可再复制</span>
            </div>
            {keys.length === 0 ? (
              <div className="ak-empty" data-en="No keys yet">还没有密钥，点右上「新建密钥」</div>
            ) : (
              <div className="ak-tablewrap"><table className="ak-table">
                <thead><tr>
                  <th data-en="STATUS">状态</th>
                  <th data-en="LABEL">备注</th>
                  <th data-en="KEY (COPY ANYTIME)">密钥 · 随时复制</th>
                  <th data-en="ORIGINS">来源</th>
                  <th data-en="CALLS">调用</th>
                  <th></th>
                </tr></thead>
                <tbody>{keys.map((k) => (
                  <tr key={k.id}>
                    <td><span className={k.enabled && !k.revoked ? 'ak-badge ok' : 'ak-badge off'}>
                      {k.revoked ? (lang === 'en' ? 'REVOKED' : '已撤销') : k.enabled ? (lang === 'en' ? 'ACTIVE' : '有效') : (lang === 'en' ? 'PAUSED' : '停用')}
                    </span></td>
                    <td className="ak-name">{k.name}<div className="ak-hint">{fmt(k.createdAt)}</div></td>
                    <td>
                      <div className="ak-keycell">
                        <code className={k.enabled && !k.revoked ? 'ak-keyval' : 'ak-keyval off'}>{k.key || k.prefix}</code>
                        <button className="ak-btn sm" disabled={!k.key} onClick={() => void copy(k.key)}
                          data-en="COPY">复制</button>
                      </div>
                    </td>
                    <td className="ak-hint">{k.allowedOrigins.length ? k.allowedOrigins.join(', ') : '—'}</td>
                    <td className="ak-num">{k.useCount}</td>
                    <td><div className="ak-rowacts">
                      {!k.revoked && <button className="ak-btn sm" disabled={busy}
                        onClick={() => void act(k.id, 'toggle', { enabled: !k.enabled })}>
                        {k.enabled ? (lang === 'en' ? 'PAUSE' : '停用') : (lang === 'en' ? 'ENABLE' : '启用')}
                      </button>}
                      {!k.revoked && <button className="ak-btn sm danger" disabled={busy}
                        onClick={() => void act(k.id, 'revoke')} data-en="REVOKE">撤销</button>}
                    </div></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}

            {/* Z.93 · 域名工作台：DNS 记录 / 续费 / NS 委派 / 备注 / 释放，
                全部走登录态会话调网页端同一套接口，不复制写逻辑。 */}
            <div className="ak-ops">
              <div className="ak-sec-head">
                <h2 data-en="DOMAIN OPS">域名工作台</h2>
                <button type="button" className="ak-btn sm ak-ops-toggle"
                  onClick={() => setOpsOpen(!opsOpen)} aria-expanded={opsOpen}>
                  <MorphIcon icon={opsOpen ? CHEVRON_UP : CHEVRON_DOWN} size={16}
                    reducedMotion={reduce} label={opsOpen ? '收起' : '展开'} />
                  <span data-en="TOGGLE">{opsOpen ? '收起' : '展开'}</span>
                </button>
              </div>
              {opsOpen && (
                <>
                  <div className="ak-ops-bar">
                    <select className="ak-input ak-mono ak-ops-sel" value={selId}
                      onChange={(e) => switchDomain(Number(e.target.value))}>
                      {domains.length === 0 && <option value={0}>暂无域名</option>}
                      {domains.map((d) => (
                        <option key={d.id} value={d.id}>{d.fqdn} · {d.status}</option>
                      ))}
                    </select>
                    <span className="ak-hint">选一个域名，下面所有改动都直接落到本站同一套接口，与 /domain 和开放 API 同源。</span>
                  </div>
                  {opsMsg && <div className={opsMsg.err ? 'ak-alert err' : 'ak-alert'}>{opsMsg.text}</div>}
                  {selId > 0 ? (
                    <div className="ak-ops-grid">
                      <div className="ak-ops-col">
                        <div className="ak-ops-h" data-en="DNS RECORDS">DNS 记录</div>
                        <div className="ak-ops-form">
                          <select className="ak-input ak-mono" value={rType} onChange={(e) => setRType(e.target.value)}>
                            {consoleTypeKeys.map((t) => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                          <input className="ak-input ak-mono" value={rHost} onChange={(e) => setRHost(e.target.value)}
                            placeholder="主机 @ / www" maxLength={120} />
                          <input className="ak-input ak-mono" value={rContent} onChange={(e) => setRContent(e.target.value)}
                            placeholder="记录值 1.2.3.4" maxLength={500} />
                          <input className="ak-input ak-mono ak-ttl" value={rTtl} onChange={(e) => setRTtl(e.target.value)}
                            placeholder="TTL" inputMode="numeric" maxLength={8} />
                          <button type="button" className="ak-btn primary sm" disabled={opsBusy || !rContent}
                            onClick={() => void opsRun(() => editId
                              ? api.req('PATCH', `/api/records/${editId}`, recBody())
                              : api.req('POST', `/api/subdomains/${selId}/records`, recBody()),
                            editId ? 'DNS 记录已修改' : 'DNS 记录已添加')}>
                            {editId ? '保存记录' : '+ 新增记录'}
                          </button>
                          {editId !== null && <button type="button" className="ak-btn sm"
                            onClick={() => { setEditId(null); setRContent(''); setRHost('@'); setRType('A'); }}>取消编辑</button>}
                        </div>
                        <div className="ak-tablewrap"><table className="ak-table ak-ops-table">
                          <thead><tr>
                            <th data-en="TYPE">类型</th><th data-en="HOST">主机</th>
                            <th data-en="VALUE">记录值</th><th>TTL</th><th></th>
                          </tr></thead>
                          <tbody>{recs.length === 0 ? (
                            <tr><td colSpan={5} className="ak-hint">暂无记录，用上面一行添加</td></tr>
                          ) : recs.map((r) => (
                            <tr key={r.id}>
                              <td className="ak-mono">{r.type}</td>
                              <td className="ak-mono">{r.host}</td>
                              <td className="ak-mono ak-ops-val">{r.content}</td>
                              <td className="ak-num">{r.ttl}</td>
                              <td><div className="ak-rowacts">
                                <button type="button" className="ak-btn sm" disabled={!!r.verify_lock || opsBusy}
                                  onClick={() => editRec(r)}>编辑</button>
                                <button type="button" className="ak-btn sm danger" disabled={!!r.verify_lock || opsBusy}
                                  onClick={() => { if (window.confirm(`删除 ${r.type} ${r.host} 这条记录？`))
                                    void opsRun(() => api.req('DELETE', `/api/records/${r.id}`), 'DNS 记录已删除'); }}>删除</button>
                              </div></td>
                            </tr>
                          ))}</tbody>
                        </table></div>
                      </div>

                      <div className="ak-ops-col">
                        <div className="ak-ops-h" data-en="DOMAIN ACTIONS">域名操作</div>
                        <div className="ak-ops-line">
                          <button type="button" className="ak-btn sm" disabled={opsBusy}
                            onClick={() => void opsRun(() => api.req('POST', `/api/subdomains/${selId}/renew`, {}), '续期成功')}>
                            续费 / 续期
                          </button>
                          <span className="ak-hint">仅到期前窗口内可续；永久域名无需续期。</span>
                        </div>
                        <div className="ak-ops-line">
                          <input className="ak-input" value={noteText} onChange={(e) => setNoteText(e.target.value)}
                            placeholder="域名备注" maxLength={300} />
                          <button type="button" className="ak-btn sm" disabled={opsBusy}
                            onClick={() => void opsRun(() => api.req('PATCH', `/api/subdomains/${selId}`, { note: noteText }), '备注已保存')}>
                            保存备注
                          </button>
                        </div>
                        <div className="ak-ops-line ak-ops-danger">
                          <input className="ak-input ak-mono" value={releaseText}
                            onChange={(e) => setReleaseText(e.target.value)}
                            placeholder="手输完整域名以确认释放" maxLength={200} />
                          <button type="button" className="ak-btn sm danger" disabled={opsBusy
                            || releaseText !== (domains.find((d) => d.id === selId)?.fqdn || '___')}
                            onClick={() => void opsRun(async () => {
                              await api.req('DELETE', `/api/subdomains/${selId}`);
                              setSelId(0); setReleaseText('');
                            }, '域名已释放')}>释放域名</button>
                          <span className="ak-hint">不可恢复，会同步删 DNS 与合作方镜像域名。</span>
                        </div>

                        <div className="ak-ops-h" data-en="NS DELEGATION" style={{ marginTop: 18 }}>NS 委派 / 改 NS</div>
                        <div className="ak-ops-line">
                          <select className="ak-input" value={nsProvider} onChange={(e) => setNsProvider(e.target.value)}>
                            {providers.length === 0 && <option value="custom">自定义 NS</option>}
                            {providers.map((p: any) => <option key={p.key} value={p.key}>{p.name}</option>)}
                          </select>
                        </div>
                        <div className="ak-ops-line">
                          <input className="ak-input ak-mono" value={nsText} onChange={(e) => setNsText(e.target.value)}
                            placeholder="自定义 NS，逗号或空格分隔（至少 2 个）" maxLength={400} />
                        </div>
                        <div className="ak-ops-line">
                          <button type="button" className="ak-btn sm" disabled={opsBusy}
                            onClick={() => void opsRun(() => api.req('POST', `/api/delegation/${selId}/delegation`, {
                              provider: nsProvider,
                              customNs: nsText.split(/[\n,\s]+/).filter(Boolean),
                            }), 'NS 委派已设置')}>设置 / 改 NS</button>
                          <button type="button" className="ak-btn sm" disabled={opsBusy || !deleg?.delegated}
                            onClick={() => void opsRun(() => api.req('DELETE', `/api/delegation/${selId}/delegation`), '已撤销 NS 委派')}>撤销委派</button>
                          <button type="button" className="ak-btn sm" disabled={opsBusy || !deleg?.delegated}
                            onClick={() => void opsRun(() => api.req('POST', `/api/delegation/${selId}/delegation/check`, {}), 'NS 检查已发起')}>检查生效</button>
                        </div>
                        <div className="ak-hint">
                          当前 NS：{deleg?.delegated && deleg.delegation?.ns?.length
                            ? deleg.delegation.ns.join(' / ') : '未委派（用本站默认解析）'}
                        </div>
                      </div>
                    </div>
                  ) : <div className="ak-empty">账号下还没有域名，先去注册一个再回来操作。</div>}
                </>
              )}
            </div>

            {/* 两个内容面板：端点清单 + 反色终端（都不是左侧导航） */}
            <div className="ak-panels">
              <section className="ak-panel">
                <div className="ak-panel-h"><span data-en="ENDPOINTS">接口清单</span><span className="ak-hint">v1</span></div>
                <div className="ak-panel-b">
                  {(Array.isArray(cfg.endpoints) ? cfg.endpoints : []).map((e) => (
                    <div className="ak-ep" key={e.path + e.method}>
                      <span className="ak-method">{e.method}</span>
                      <code>{e.path}</code>
                      <span>{e.desc}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="ak-panel">
                <div className="ak-panel-h">
                  <span data-en="QUICK START">接入示例</span>
                  <div className="ak-tabs" style={{ margin: 0 }}>
                    {(['curl', 'php', 'js'] as const).map((t) => (
                      <button key={t} className={tab === t ? 'ak-tab on' : 'ak-tab'} onClick={() => setTab(t)}>
                        {t === 'curl' ? 'cURL' : t === 'php' ? 'PHP' : 'Node'}
                      </button>
                    ))}
                    <button className="ak-tab ak-copy" onClick={() => void copy(examples[tab])} data-en="COPY">复制</button>
                  </div>
                </div>
                <div className="ak-panel-b">
                  <pre className="ak-term">{examples[tab]}</pre>
                </div>
              </section>
            </div>

            <div className="ak-note">
              <b data-en="Server-side only.">密钥只能放在服务端。</b>{' '}
              绝不能写进浏览器 JS、HTML 或公开仓库 —— 拿到 key 的人就能以你的账号注册域名。
              明文存库是为了让你随时能回来复制，因此<b>数据库泄露即等于密钥泄露</b>；一旦怀疑外泄，请立刻「撤销」再新建一把。
              <br />
              注册域名与网页完全同规则：暂停申请、保留名、NL 专售、配额、积分池、AI 审核与审计全部复用同一段代码；
              唯一区别是不需要滑块验证。审计会写明是哪把 key 代注册的。
            </div>
          </>
        )}

        {/* Z.102 · Noxc OAuth：让第三方站点用 Noxc 账号登录，
            端点与 scope 由 /api/oauth/provider 下发，不含任何凭据 */}
        {oauth && (
          <div className="ak-ops" style={{ marginTop: 18 }}>
            <div className="ak-sec-head">
              <h2 data-en="NOXC OAUTH">Noxc OAuth · 用 Noxc 账号登录你的站点</h2>
              <span className="ak-hint">authorization code + PKCE S256</span>
            </div>
            <div className="ak-hint" style={{ paddingBottom: 10 }}
              data-en="This is Noxc's own OAuth authorization server, not NodeLoc / GitHub sign-in. Any signed-in user can apply for an integration right below; AI reviews it automatically. On approval a client ID and secret are issued immediately; after the user consents on this site, your site exchanges the code for a token and reads the profile.">
              这是 <b>Noxc 自己</b>的 OAuth 授权服务，不是 NodeLoc / GitHub 登录。
              <b>任何登录用户都能在控制台里直接申请接入，由 AI 自动审核</b>，
              通过后立即下发 client_id / client_secret；用户在本站确认授权后，你的站点拿授权码换 token，再用 token 读用户资料。
            </div>
            <div className="ak-panels">
              <section className="ak-panel">
                <div className="ak-panel-h"><span data-en="OAUTH ENDPOINTS">端点清单</span><span className="ak-hint">oauth2</span></div>
                <div className="ak-panel-b">
                  {Object.entries(oauth.endpoints || {}).map(([k, v]) => (
                <div className="ak-ep" key={k}>
                  <span className="ak-method">{k === 'token' || k === 'revoke' ? 'POST' : 'GET'}</span>
                  <code>{v}</code>
                  <span>{(lang === 'en' ? {
                    authorize: 'Signed-in authorization + consent', token: 'Exchange code / refresh for token',
                    userinfo: 'Bearer reads profile', revoke: 'Revoke token',
                    discovery: 'Discovery metadata',
                  } : {
                    authorize: '登录态授权 + 确认页', token: '授权码 / refresh 换 token',
                    userinfo: 'Bearer 读用户资料', revoke: '撤销 token',
                    discovery: '自动发现元数据',
                  } as Record<string, string>)[k] || k}</span>
                </div>
                  ))}
                </div>
              </section>
              <section className="ak-panel">
                <div className="ak-panel-h"><span data-en="AUTHORIZE URL">发起授权</span>
                  <button className="ak-tab ak-copy" onClick={() => void copy(
                `${base}/oauth/authorize?response_type=code&client_id=<CLIENT_ID>` +
                `&redirect_uri=<CALLBACK>&scope=${encodeURIComponent('user:read')}` +
                '&state=<RANDOM>&code_challenge=<PKCE_S256>&code_challenge_method=S256')}>复制</button>
                </div>
                <div className="ak-panel-b">
                  <pre className="ak-term">{[
                '$ # 1. 跳转到本站授权页（你的服务端生成 verifier / challenge）',
                `$ GET ${base}/oauth/authorize`,
                '$     ?response_type=code&client_id=<CLIENT_ID>',
                '$     &redirect_uri=<CALLBACK>&scope=user:read',
                '$     &state=<RANDOM>&code_challenge=<PKCE_S256>',
                '$     &code_challenge_method=S256',
                '',
                '$ # 2. 用户确认后回调你的地址，带 code & state',
                '$ # 3. 服务端用 code + code_verifier 换 token（client_secret_basic 或 body）',
                `$ POST ${base}/oauth/token`,
                '$     grant_type=authorization_code&code=<CODE>',
                '$     &redirect_uri=<CALLBACK>&code_verifier=<VERIFIER>',
                '',
                '$ # 4. 用 Bearer 读用户（sub / email / role / quota，domains:read 附域名列表）',
                `$ GET ${base}/oauth/userinfo`,
                '$ Authorization: Bearer <ACCESS_TOKEN>',
                  ].join('\n')}</pre>
                </div>
              </section>
            </div>
            <div className="ak-hint" style={{ paddingTop: 10 }}>
              scope：{(oauth.scopes || []).join(' · ')}（全只读）· PKCE S256 强制 · 授权码 5 分钟一次性 ·
              自动发现 {oauth.discovery} · 完整文档 <a href={oauth.docs}>{oauth.docs}</a>
            </div>
            <div className="ak-note" style={{ marginTop: 10 }}>
              <b data-en="Server-side only.">client_secret 只能放服务端。</b>{' '}
              回调地址必须和登记值逐字一致；state 用于防 CSRF，请自行校验。
              本站只给出最小必要的只读资料，不会给出密码、会话或改域名的权限。
            </div>
          </div>
        )}

        {/* Z.133 · 人人可申请：控制台内真调 /api/oauth-apps，与 /open-login 同一套
            数据层与 AI 审核。刻意独立于上面的 oauth 面板——/api/oauth/provider
            抖动时也不能把「申请接入」能力一起带走。 */}
        <OAuthApplyPanel />

        <div className="ak-foot">
          <span>NOXC / OPEN API / v1</span>
          <span><a href="https://docs.noxc.uk">Docs</a> · <span data-en="keys bind to your account">密钥绑定你的账号</span></span>
        </div>
      </main>
      <div id="toast"></div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   Z.133 · 开放登录「人人可申请」区块（API 控制台内）

   站长口径：「把 noxc 的 oauth 改成人人都可以申请，在 api 控制台」。
   此前 /open-login 已实现任何登录用户申请 + AI 自动审核（Z.128），但 API
   控制台的 Z.102 面板仍写着「应用由站长登记」且没有申请入口 —— 口径冲突。
   这里把申请能力直接接进控制台：真调 GET/POST /api/oauth-apps，与独立页
   共用 oauthAppRequests 数据层、同一份 AI 审核与 owner 判定，不复制写逻辑。
   client_secret 只在开通这一刻显示一次；完整管理（详情/修改/删除/轮换/
   我授权过的）仍走 /open-login，文档按 docs.noxc.uk 跳转。
   ══════════════════════════════════════════════════════════════════════ */
type ApplyReq = {
  id: number; name: string; homepage: string; note: string; status: string;
  reason: string; clientHint: string; appId: number | null; createdAt: number;
};
type ApplyView = {
  requests: ApplyReq[]; apps: any[]; scopes: string[];
  endpoints: Record<string, string>; maxAppsPerUser: number;
};
const APPLY_STATUS: Record<string, [string, string]> = {
  approved: ['已通过', '#1a7f37'], pending: ['审核中', '#9a6700'],
  rejected: ['已驳回', '#cf222e'], revoked: ['已删除', '#59636e'],
};

function OAuthApplyPanel() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [view, setView] = useState<ApplyView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [secret, setSecret] = useState('');
  const [fName, setFName] = useState('');
  const [fHome, setFHome] = useState('');
  const [fRedirects, setFRedirects] = useState('');
  const [fNote, setFNote] = useState('');
  const [fScopes, setFScopes] = useState<string[]>(['user:read']);

  const reload = async () => {
    try { setView(await api.get('/api/oauth-apps')); }
    catch (e: any) { setErr(e?.message || '加载失败'); }
  };
  useEffect(() => {
    let alive = true;
    (async () => {
      const u = await authProbe().catch(() => null);
      if (!alive) return;
      setAuthed(!!(u && u.id));
      if (u && u.id) await reload();
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (view?.scopes?.length) setFScopes([view.scopes[0]]);
  }, [view?.scopes]);

  const toggleScope = (s: string) =>
    setFScopes((cur) => cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]);
  const startApply = () => {
    setFName(''); setFHome(''); setFRedirects(''); setFNote(''); setErr(''); setSecret('');
    setFScopes(view?.scopes?.length ? [view.scopes[0]] : ['user:read']);
    setOpen(true);
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      const d: any = await api.req('POST', '/api/oauth-apps', {
        name: fName, homepage: fHome, note: fNote,
        redirectUris: fRedirects, scopes: fScopes,
      });
      await reload();
      if (d.created && d.clientSecret) { setSecret(d.clientSecret); setOpen(false); }
      else {
        setOpen(false);
        toast(d.aiReviewed ? `AI 审核未通过：${d.aiReason || '请修改用途后重试'}` : '申请未通过', 'err');
      }
    } catch (e: any) { setErr(e?.message || '提交失败'); }
    finally { setBusy(false); }
  };

  return (
    <div className="ak-ops" id="oauth-apply" style={{ marginTop: 14 }}>
      <div className="ak-sec-head">
        <h2 data-en="OPEN LOGIN · APPLY FOR ACCESS">开放登录 · 人人可申请接入</h2>
        <span className="ak-hint">/api/oauth-apps · AI review</span>
      </div>
      <div className="ak-hint" style={{ paddingBottom: 10 }}>
        <span data-en="Any signed-in Noxc user can submit an integration request here; AI automatically reviews the app name, homepage, redirect URIs and purpose. On approval a client ID and secret are issued immediately, and a rejection always comes with a reason without taking up an app slot.">任何登录用户都可以在这里提交接入申请，由 AI 自动审核应用名、主页、回调地址与用途说明；通过后立即下发客户端编号与密钥，被驳回会给出原因且不占用应用名额。</span>
        {' '}<a href="https://docs.noxc.uk" id="oauth-apply-docs" data-en="Integration docs ↗">查看对接文档 ↗</a>
        {' · '}<a href="/open-login" id="oauth-apply-manage" data-en="Manage my apps →">管理我的应用 →</a>
      </div>
      <div className="ak-panel-b" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        {authed === false ? (
          <span data-en="An account is required to apply." >申请接入需要 Noxc 账号。</span>
        ) : (
          <button type="button" className="ak-tab" id="oauth-apply-open" onClick={startApply}
            disabled={authed === null} data-en="+ APPLY FOR ACCESS">+ 申请接入</button>
        )}
        {authed === false && <a href="/login" className="ak-link" data-en="Sign in →">去登录 →</a>}
        {authed === null && <span className="ak-hint" data-en="Loading…">加载中…</span>}
        <span className="ak-hint" data-en="Only read-only scopes; PKCE S256 mandatory.">只开放只读 scope · 强制 PKCE S256</span>
      </div>
      {err && !open && <div className="ak-note" style={{ marginTop: 10 }} data-no-i18n>{err}</div>}
      {Array.isArray(view?.requests) && view.requests.length > 0 && (
        <div className="ak-panel" style={{ marginTop: 12 }}>
          <div className="ak-panel-h"><span data-en="MY APPLICATIONS">我的申请</span><span className="ak-hint" data-no-i18n>{view.requests.length}</span></div>
          <div className="ak-panel-b">
            {view.requests.slice(0, 5).map((r) => {
              const [label, color] = APPLY_STATUS[r.status] || [r.status, '#59636e'];
              return (
                <div className="ak-ep" key={r.id}>
                  <span className="ak-method" style={{ color }} data-no-i18n>{label}</span>
                  <code data-no-i18n>{r.name}</code>
                  <span data-no-i18n>{r.clientHint || '—'}</span>
                  <span className="ak-hint" data-no-i18n>{fmt(r.createdAt)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {secret && (
        <div className="ak-note" style={{ marginTop: 12 }} id="oauth-apply-secret">
          <b data-en="CLIENT SECRET (SHOWN ONCE)">client_secret（只显示一次）</b>
          <div className="ak-panel-b" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
            <code data-no-i18n style={{ wordBreak: 'break-all' }}>{secret}</code>
            <button type="button" className="ak-tab" onClick={() => {
              navigator.clipboard?.writeText(secret).then(() => toast('已复制')).catch(() => toast('复制失败', 'err'));
            }} data-en="COPY">复制</button>
          </div>
          <div className="ak-hint" style={{ marginTop: 8 }} data-en="Store it server-side now; it cannot be retrieved later. Rotate it on the Open Login page if lost.">请立刻存到服务端，之后无法再次查看；遗失可在「开放登录」页轮换密钥。</div>
        </div>
      )}
      {open && (
        <div className="ak-panel" style={{ marginTop: 12 }} id="oauth-apply-form">
          <div className="ak-panel-h"><span data-en="APPLY FOR ACCESS">申请接入</span>
            <button type="button" className="ak-tab" onClick={() => setOpen(false)} data-en="CANCEL">取消</button></div>
          <div className="ak-panel-b" style={{ display: 'grid', gap: 10 }}>
            <label><span className="ak-hint" data-en="App name">应用名称</span>
              <input className="ak-input" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="My Blog" /></label>
            <label><span className="ak-hint" data-en="Homepage (optional)">网站主页（选填）</span>
              <input className="ak-input" value={fHome} onChange={(e) => setFHome(e.target.value)} placeholder="https://example.com" /></label>
            <label><span className="ak-hint" data-en="Redirect URIs (https only, one per line)">回调地址（仅 https，每行一个）</span>
              <textarea className="ak-input" style={{ minHeight: 68, resize: "vertical" }} value={fRedirects} onChange={(e) => setFRedirects(e.target.value)}
                placeholder={'https://example.com/oauth/callback'} /></label>
            <label><span className="ak-hint" data-en="Purpose (used by AI review)">用途说明（AI 据此审核）</span>
              <textarea className="ak-input" style={{ minHeight: 68, resize: "vertical" }} value={fNote} onChange={(e) => setFNote(e.target.value)}
                placeholder="What your site does and why it needs Noxc sign-in" /></label>
            <div className="ak-hint" data-en="Scopes">申请权限</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {(view?.scopes || ['user:read', 'domains:read']).map((s) => (
                <label key={s} className="ak-hint"><input type="checkbox" checked={fScopes.includes(s)}
                  onChange={() => toggleScope(s)} /> {s}</label>
              ))}
            </div>
            {err && <div className="ak-note" data-no-i18n>{err}</div>}
            <div><button type="button" className="ak-tab" id="oauth-apply-submit" onClick={() => void submit()}
              disabled={busy} data-en="SUBMIT FOR AI REVIEW">提交，交给 AI 审核</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
