import { useEffect, useState } from 'react';
import {
  api, refreshRuntime, cleanupPage, authProbe, readUserCache, toast,
} from '../lib/runtime';
import { setLang as setI18nLang, currentLang, type Lang } from '../lib/i18n';
import { apiConsoleCss } from '../../html/apiConsoleCss';

/**
 * API 控制台 · 独立直达页 /api-console
 *
 * 站长口径：「给某些使用者一些 api 控制台，可以接驳 api key 去她的站点，
 * 然后就可以在另外一个注册这里的域名了」。
 *
 * 只有管理员在后台逐用户开通后，这里才出现「生成 key」的界面；其他人看到
 * 的是一句「尚未开通」。key 明文只在创建那一次显示，之后列表永远只给前缀。
 * 页面自带三种服务端接入示例（cURL / PHP / Node.js）与端点清单，
 * 让对方站点复制过去就能注册本站域名 —— 不用再来问接口怎么写。
 *
 * 不挂控制台骨架（没有左侧栏），单栏居中，与 /energy 支付页同一套形态语言。
 */

type KeyRow = {
  id: number; name: string; prefix: string; scopes: string;
  allowedOrigins: string[]; enabled: boolean; revoked: boolean;
  lastUsedAt: number | null; useCount: number; createdAt: number;
};
type Cfg = {
  authorized: boolean; grantedAt: number; note: string;
  keys: KeyRow[]; scopes: string[]; base: string;
  endpoints: { method: string; path: string; desc: string }[];
};

const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg>';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.66-5.66 1.41-1.41M4.93 19.07l1.41-1.41m11.32 0 1.41 1.41M4.93 4.93l1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';
const fmt = (t: number | null) => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '从未';

export default function ApiConsolePage() {
  const [authed, setAuthed] = useState(() => !!(readUserCache() && readUserCache().id));
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [err, setErr] = useState<string>('');
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [once, setOnce] = useState<string>('');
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
    setBusy(true); setMsg(null); setOnce('');
    try {
      const d = await api.post('/api/api-keys', { name, allowedOrigins: origins });
      setOnce(d.key);
      setName(''); setOrigins('');
      setMsg({ text: 'key 已创建。请立刻复制保存，刷新后不会再显示明文。', err: false });
      await load();
    } catch (e: any) { setMsg({ text: e?.message || '创建失败', err: true }); }
    finally { setBusy(false); }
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
    try { await navigator.clipboard.writeText(text); toast('已复制'); }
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
      '# 1) 查询名称是否可注册（价格 / 积分 / NL 报价与网页一致）',
      `curl -sS "${base}/api/open/v1/check?label=mysite&root=${rootHint}" \\`,
      '  -H "Authorization: Bearer <YOUR_API_KEY>"',
      '',
      '# 2) 注册域名：归属该 key 绑定的账号，扣该账号积分、占该账号配额',
      `curl -sS -X POST "${base}/api/open/v1/domains" \\`,
      '  -H "Authorization: Bearer <YOUR_API_KEY>" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '{"label":"mysite","root":"${rootHint}","note":"registered from my site"}'`,
      '',
      '# 3) 列出该账号名下已有域名',
      `curl -sS "${base}/api/open/v1/domains" -H "Authorization: Bearer <YOUR_API_KEY>"`,
    ].join('\n'),
    php: [
      '<?php',
      '// 必须放服务端：API key 绝不能出现在浏览器 JS / 前端源码里',
      '$key  = "<YOUR_API_KEY>";',
      `$base = "${base}/api/open/v1";`,
      '',
      '$payload = json_encode([',
      '  "label" => "mysite",',
      `  "root"   => "${rootHint}",`,
      '  "note"   => "registered from my site",',
      ']);',
      '',
      '$ch = curl_init($base . "/domains");',
      'curl_setopt_array($ch, [',
      '  CURLOPT_POST => true,',
      '  CURLOPT_POSTFIELDS => $payload,',
      '  CURLOPT_RETURNTRANSFER => true,',
      '  CURLOPT_HTTPHEADER => [',
      '    "Authorization: Bearer " . $key,',
      '    "Content-Type: application/json",',
      '  ],',
      ']);',
      '$res = json_decode(curl_exec($ch), true);',
      'curl_close($ch);',
      '',
      'if (!empty($res["success"])) {',
      '  echo "已开通：" . $res["fqdn"] . " · 状态 " . $res["status"];',
      '} else {',
      '  echo "失败：" . ($res["message"] ?? "未知错误");',
      '}',
    ].join('\n'),
    js: [
      '// Node.js 服务端（Express / Next.js API route / Cloudflare Worker 均可）',
      'const KEY  = process.env.NOXC_API_KEY;   // 放环境变量，别写进前端',
      `const BASE = "${base}/api/open/v1";`,
      '',
      'async function register(label) {',
      '  const r = await fetch(`${BASE}/domains`, {',
      '    method: "POST",',
      '    headers: {',
      '      "Authorization": `Bearer ${KEY}`,',
      '      "Content-Type": "application/json",',
      '    },',
      `    body: JSON.stringify({ label, root: "${rootHint}", note: "from my site" }),`,
      '  });',
      '  const d = await r.json();',
      '  if (!d.success) throw new Error(d.message);',
      '  return d.fqdn;',
      '}',
      '',
      'register("mysite").then(console.log).catch(console.error);',
    ].join('\n'),
  };

  return (
    <div className="page-root ak-root" data-ready="1">
      <style>{apiConsoleCss}</style>
      <div id="bg"></div>
      <div className="ak-bar">
        <div className="ak-bar-in">
          <a className="ak-brand" href="/">
            <span className="ak-mark">N</span>
            Noxc <span className="ak-sep">/</span> <span className="ak-sub" data-en="API console">API 控制台</span>
          </a>
          <div className="ak-actions">
            <a className="ak-link" href="/docs/api-console.html" data-en="Integration docs">接入文档 ↗</a>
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

      <main className="ak-main">
        <div className="ak-head">
          <span className="ak-kicker">NOXC · OPEN API</span>
          <h1 data-en="API console">API 控制台</h1>
          <p data-en="Generate an API key, put it on your own site's server, and let your visitors register Noxc subdomains without leaving your site.">
            生成一枚 API key 放到你自己站点的服务端，访客不用跳来本站，就能在你的站点注册这里的域名。
          </p>
        </div>

        {msg && <div className={msg.err ? 'ak-alert err' : 'ak-alert ok'}>{msg.text}</div>}

        {!authed ? (
          <section className="ak-card">
            <h2 data-en="Sign in first">请先登录</h2>
            <p data-en="Log in to see whether your account has been granted API console access and to manage your keys.">
              登录后才能查看你的账号是否已开通 API 控制台，并管理自己的 key。
            </p>
            <a className="ak-btn primary" href="/login" data-en="Sign in →">去登录 →</a>
          </section>
        ) : err ? (
          <section className="ak-card">
            <h2>载入失败</h2>
            <div className="ak-alert err">{err}</div>
            <button className="ak-btn" onClick={() => void load()}>重试</button>
          </section>
        ) : !cfg ? (
          <section className="ak-card"><div className="ak-empty">载入中…</div></section>
        ) : !cfg.authorized ? (
          <section className="ak-card">
            <span className="ak-badge off" data-en="NOT GRANTED">尚未开通</span>
            <h2 style={{ marginTop: 12 }} data-en="API console is not enabled for your account">你的账号还没开通 API 控制台</h2>
            <p data-en="The site owner grants this per account in Site Settings → Users → API. Ask the owner to enable it, then refresh this page.">
              这是站长在「站点设置 → 用户 → API」里逐用户发放的权限。联系站长开通后刷新本页即可。
            </p>
            <p className="ak-hint" data-en="Keys are bound to your own account: domains registered through them belong to you, use your quota and your points.">
              key 绑定你自己的账号：通过它注册的域名归你，占用你的配额、扣你的积分。
            </p>
            <button className="ak-btn" onClick={() => void load()} data-en="Refresh">刷新状态</button>
          </section>
        ) : (
          <>
            {/* ① 生成 key */}
            <section className="ak-card">
              <span className="ak-badge ok" data-en="GRANTED">已开通</span>
              <h2 style={{ marginTop: 12 }} data-en="Create an API key">生成一枚 API key</h2>
              <p className="ak-hint" data-en="The plaintext key is shown ONCE. We only store its SHA-256 hash; if you lose it, revoke this key and create a new one.">
                明文只显示一次，服务端只存 SHA-256 哈希。弄丢了就撤销重发，取不回来。
              </p>
              <div className="ak-form">
                <div className="ak-field">
                  <label data-en="Site name (for your reference)">站点名称（自己看的备注）</label>
                  <input className="ak-input" value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="my-blog / shop.example.com" maxLength={60} />
                </div>
                <div className="ak-field">
                  <label data-en="Allowed origins (optional, comma separated)">允许来源（选填，逗号分隔）</label>
                  <input className="ak-input" value={origins} onChange={(e) => setOrigins(e.target.value)}
                    placeholder="shop.example.com, app.example.com" />
                </div>
                <button className="ak-btn primary" disabled={busy} onClick={() => void create()}
                  data-en="Generate key">生成 key</button>
              </div>
              <p className="ak-hint" data-en="Leave origins empty for no browser-origin restriction. Server-to-server calls without an Origin header are always allowed.">
                留空 = 不限制浏览器来源；不带 Origin 头的服务端调用始终放行。每个账号最多 10 个有效 key。
              </p>

              {once && (
                <div className="ak-once">
                  <b data-en="COPY IT NOW · shown only once">请立刻复制 · 只显示这一次</b>
                  <code className="ak-key">{once}</code>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="ak-btn primary sm" onClick={() => void copy(once)} data-en="Copy key">复制 key</button>
                    <button className="ak-btn sm" onClick={() => setOnce('')} data-en="I've saved it">我已保存</button>
                  </div>
                </div>
              )}
            </section>

            {/* ② 已有 key */}
            <section className="ak-card">
              <h2 data-en="Your keys">我的 key <span className="ak-badge">{cfg.keys.length}</span></h2>
              {cfg.keys.length === 0 ? (
                <div className="ak-empty" data-en="No keys yet. Generate one above.">还没有 key，在上面生成第一枚。</div>
              ) : (
                <div className="ak-keys">
                  {cfg.keys.map((k) => (
                    <div className="ak-keyrow" key={k.id}>
                      <div className="ak-keymeta">
                        <b>{k.name}</b>{' '}
                        <span className={k.enabled && !k.revoked ? 'ak-badge ok' : 'ak-badge off'}>
                          {k.revoked ? (lang === 'en' ? 'Revoked' : '已撤销') : k.enabled ? (lang === 'en' ? 'Active' : '启用') : (lang === 'en' ? 'Paused' : '已停用')}
                        </span>
                        <div className="ak-mono">{k.prefix}</div>
                        <div className="ak-line">
                          {new Date(k.createdAt).toLocaleDateString('zh-CN')} · {lang === 'en' ? 'used' : '调用'} {k.useCount} · {lang === 'en' ? 'last' : '最近'} {fmt(k.lastUsedAt)}
                          {k.allowedOrigins.length > 0 && ` · ${k.allowedOrigins.join(', ')}`}
                        </div>
                      </div>
                      <div className="ak-keyacts">
                        {!k.revoked && <button className="ak-btn sm" disabled={busy}
                          onClick={() => void act(k.id, 'toggle', { enabled: !k.enabled })}>
                          {k.enabled ? (lang === 'en' ? 'Pause' : '停用') : (lang === 'en' ? 'Enable' : '启用')}
                        </button>}
                        {!k.revoked && <button className="ak-btn sm danger" disabled={busy}
                          onClick={() => void act(k.id, 'revoke')} data-en="Revoke">撤销</button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* ③ 接驳到她的站点：可复制的示例代码 */}
            <section className="ak-card">
              <h2 data-en="Wire it into your site">接驳到你的站点</h2>
              <p data-en="Put the key on your SERVER only. Never ship it in browser JavaScript, HTML or a public repo — anyone holding it can register domains under your account.">
                把 key 放在<b>服务端</b>。绝不能写进浏览器 JS、HTML 或公开仓库 —— 拿到 key 的人就能以你的账号注册域名。
              </p>
              <div className="ak-tabs">
                {(['curl', 'php', 'js'] as const).map((t) => (
                  <button key={t} className={tab === t ? 'ak-tab on' : 'ak-tab'} onClick={() => setTab(t)}>
                    {t === 'curl' ? 'cURL' : t === 'php' ? 'PHP' : 'Node.js'}
                  </button>
                ))}
                <button className="ak-tab" onClick={() => void copy(examples[tab])} data-en="Copy example">复制示例</button>
              </div>
              <pre className="ak-code">{examples[tab]}</pre>
              <p className="ak-hint" style={{ marginTop: 10 }}>
                {lang === 'en'
                  ? 'Replace <YOUR_API_KEY> with the key you just copied. root must be one of the suffixes listed by /roots.'
                  : '把 <YOUR_API_KEY> 换成刚复制的 key；root 必须是 /roots 列出的后缀之一。返回的 fqdn / status / pay 与网页注册完全一致。'}
              </p>
            </section>

            {/* ④ 端点清单 */}
            <section className="ak-card">
              <h2 data-en="Endpoints">接口清单</h2>
              <div className="ak-tablewrap"><table className="ak-table">
                <thead><tr><th>Method</th><th>Path</th><th data-en="Purpose">用途</th></tr></thead>
                <tbody>{cfg.endpoints.map((e) => (
                  <tr key={e.path + e.method}>
                    <td><span className="ak-badge">{e.method}</span></td>
                    <td className="ak-mono">{e.path}</td>
                    <td>{e.desc}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              <div className="ak-sec">
                <h3 data-en="Same rules as the website">与网页注册完全同规则</h3>
                <p className="ak-hint" data-en="Availability, reserved names, NL-only pricing, apply pauses, per-root limits, quota, points pool, AI review and audit all reuse the website's own code path. The only difference: no slider captcha (your server cannot solve it).">
                  可用性、保留名、NL 专售、暂停申请、后缀次数、配额、积分池、AI 审核与审计全部复用网页注册同一段代码。唯一区别是不用滑块验证（服务端过不了滑块）。
                </p>
              </div>
            </section>
          </>
        )}

        <div className="ak-foot">
          Noxc · <span data-en="Free subdomains & DNS">二级域名分发与 DNS 管理</span> · <a href="/docs/api-console.html">Docs</a>
          <br /><span data-en="Keys bind to your account; revoke immediately if leaked">key 绑定你的账号，一旦泄露请立刻撤销</span>
        </div>
      </main>
      <div id="toast"></div>
    </div>
  );
}
