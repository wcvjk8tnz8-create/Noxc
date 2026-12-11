import { useEffect, useState } from 'react';
import {
  api, refreshRuntime, cleanupPage, authProbe, readUserCache, toast,
} from '../lib/runtime';
import { setLang as setI18nLang, currentLang, type Lang } from '../lib/i18n';
import { apiConsoleCss } from '../../html/apiConsoleCss';
import { liquidGlassCss } from '../../html/liquidGlassCss';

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
type Quota = {
  email: string; quota: number; quotaUnlimited: boolean; used: number;
  request: { id: number; reason: string; status: string; reviewNote: string; createdAt: number } | null;
  hasPending: boolean; canApply: boolean;
};

const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m11.32 0 1.41 1.41M4.93 4.93l1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';
const fmt = (t: number | null) => t ? new Date(t).toLocaleDateString('zh-CN') : '—';

export default function ApiConsolePage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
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

  const load = async () => {
    try {
      const d = await api.get('/api/api-keys');
      setCfg(d); setErr('');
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
            <a className="ak-link" href="/docs/api-console.html" data-en="DOCS ↗">DOCS ↗</a>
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
                  <span> / {quota ? `已用 ${quota.used}` : '已用 —'}</span>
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

            {/* 两个内容面板：端点清单 + 反色终端（都不是左侧导航） */}
            <div className="ak-panels">
              <section className="ak-panel">
                <div className="ak-panel-h"><span data-en="ENDPOINTS">接口清单</span><span className="ak-hint">v1</span></div>
                <div className="ak-panel-b">
                  {cfg.endpoints.map((e) => (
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

        <div className="ak-foot">
          <span>NOXC / OPEN API / v1</span>
          <span><a href="/docs/api-console.html">Docs</a> · <span data-en="keys bind to your account">密钥绑定你的账号</span></span>
        </div>
      </main>
      <div id="toast"></div>
    </div>
  );
}
