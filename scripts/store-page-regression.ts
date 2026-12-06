/**
 * Noxc Store 獨立頁專項回歸（CI 步驟：Store 獨立頁回歸）
 *
 * 背景：使用者要求「模仿 store.9v4.com」，並提供一份「做很多東西」單頁 HTML
 * 作相近參考。本案做法：
 *   · 資訊架構模仿 store.9v4.com（頂欄 → Find your domain → Everything after
 *     the dot → 產品卡矩陣 → CTA → 多欄 footer + Free domain first.）
 *   · 視覺語言參考提供的單頁 HTML（2px 粗描邊、偏移硬陰影、奶油米／墨黑、
 *     橙紅・綠・金・藍標籤、Oswald 數字、卡片牆、篩選 chips、明暗雙主題）
 *   · **只參考不複製**：無它的 DOM / 文案 / 16 個小工具，卡片全換成 Noxc 真實能力
 *
 * 鐵律（D1 每日讀取額度已耗盡、站點暫停訪問至 08:00）：
 *   呢一頁必須**零 API 請求、零 D1、零 SPA**，可以喺隔離環境直接開。
 *   所有互動（組域名、DDNS 金鑰、DNS 速查、試算、篩選、語言、深淺色）
 *   全部喺瀏覽器本機完成。
 *
 * 運行：npx tsx scripts/store-page-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const FILE = 'public/store.html';
check(fs.existsSync(FILE), `${FILE} 存在`);
const html = fs.existsSync(FILE) ? read(FILE) : '';
const script = (html.match(/<script>([\s\S]*?)<\/script>/) || ['', ''])[1];
const style = (html.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1];

/* ─── A. 自包含 / 零請求（最重要） ─── */
{
  check(/<!doctype html>/i.test(html) && /<html lang="zh-Hant-HK">/.test(html),
    '單檔案 HTML，語系沿用香港繁中（與參考頁一致）');
  check(!/<script[^>]+src=/i.test(html), '無任何外部 <script src>（零第三方 JS）');
  check((html.match(/<script>/g) || []).length === 1, '只有一段內聯 JS');
  const cssLinks = [...html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi)].map((m) => m[0]);
  check(cssLinks.length > 0 && cssLinks.every((l) => /fonts\.googleapis\.com/.test(l)),
    '外部樣式表只有 Google Fonts（實測 ' + cssLinks.length + ' 條）');
  check(!/\bfetch\s*\(/.test(script) && !/XMLHttpRequest/.test(script)
    && !/navigator\.sendBeacon/.test(script) && !/WebSocket/.test(script),
    'JS 零網路請求（無 fetch / XHR / beacon / WS）');
  check(!/\/api\//.test(script), 'JS 腳本裡零 /api/ 呼叫');
  const codeBlock = (html.match(/<pre class="code"[^>]*>([\s\S]*?)<\/pre>/) || ['', ''])[1];
  check(/\/api\/subdomains/.test(codeBlock), '/api/ 只出現喺靜態 curl 示意片段，唔係真請求');
  check(!/import\s+.*from|require\s*\(/.test(script), '無模組載入（唔依賴 Vite / SPA）');
  check(!/localStorage\.setItem\([^)]*token|session|cookie/i.test(script),
    '本機只記主題 / 語言偏好，唔掱任何登入憑據');
  check(!/document\.cookie/.test(script), '唔讀寫 Cookie');
  check(/零接口請求|zero API calls/.test(html), '頁面自己聲明零接口請求');
}

/* ─── B. 資訊架構：模仿 store.9v4.com ─── */
{
  const must = [
    ['Find your domain', 'hero  eyebrow'],
    ['Everything after the dot', '產品分區標題'],
    ['Free domain first. Everything else follows.', 'footer 標語'],
    ['Ready to explore?', 'CTA 標題'],
    ['Browse all products', 'CTA / hero 文案'],
  ];
  for (const [kw, label] of must) check(html.includes(kw), `模仿 store 骨架：${label}（${kw}）`);
  check(/<nav class="nav"/.test(html) && /class="nav-links"/.test(html), '頂欄導覽列');
  check(/id="domainForm"/.test(html) && /id="suffix"/.test(html) && /id="registerLink"/.test(html),
    'hero 有前綴輸入 + 後綴選擇 + 註冊入口');
  check(/class="foot-grid"/.test(html) && (html.match(/class="foot-col"/g) || []).length === 3,
    '多欄 footer（品牌 + 產品 / 支援 / 條款）');
  check(/class="cta"/.test(html), '底部 CTA 區塊');
  const cards = (html.match(/<article class="card/g) || []).length;
  check(cards === 10, `產品卡 10 張（實測 ${cards}）`);
  check(/data-f="all"/.test(html) && /data-f="domain"/.test(html) && /data-f="tool"/.test(html)
    && /data-f="dev"/.test(html) && /data-f="account"/.test(html),
    '五類篩選 chips');
  check(/class="chips"/.test(html) && /class="chip"/.test(html), '篩選 chips 元件');
  check(/id="toast"/.test(html) && /showToast/.test(script), 'toast 提示（沿用參考頁嘅做法）');
}

/* ─── C. 視覺語言：參考提供嘅單頁 HTML，但唔複製 ─── */
{
  const refs: [RegExp, string][] = [
    [/--bg:\s*#F1EDE1/, '奶油米底'],
    [/--ink:\s*#23201A/, '墨黑字'],
    [/--accent:\s*#E8541F/, '橙紅主色'],
    [/--green:\s*#1E7A4C/, '綠'],
    [/--gold:\s*#F0B429/, '金'],
    [/--blue:\s*#2B6CB0/, '藍'],
    [/--line-w:\s*2px/, '2px 粗描邊'],
    [/box-shadow:\s*6px 6px 0 var\(--shadow\)/, '偏移硬陰影'],
    [/--font-num:"Oswald"/, 'Oswald 數字'],
    [/Noto\+Sans\+TC/, 'Noto Sans TC 字體'],
    [/prefers-color-scheme:\s*dark/, '明暗雙主題'],
    [/prefers-reduced-motion:\s*reduce/, '尊重減少動態偏好'],
    [/grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(300px,\s*1fr\)\)/, '卡片牆'],
    [/class="card-head"[\s\S]{0,200}class="num"/, '卡片編號'],
    [/class="ctag/, '分類膠囊標籤'],
    [/\.chip\[aria-pressed="true"\]/, 'chips 選中態'],
    [/\.btn:active\{transform:translate\(2px,2px\)/, '按鈕按落位移'],
  ];
  for (const [re, label] of refs) check(re.test(style) || re.test(html), `參考視覺：${label}`);
  check(/html\[data-theme="dark"\]/.test(style), '手動深淺色覆蓋（localStorage 記憶）');
  check(/@media \(max-width:700px\)/.test(style) && /@media \(max-width:480px\)/.test(style),
    '手機 / 窄屏斷點');
  const title = (html.match(/<title>([\s\S]*?)<\/title>/) || ['', ''])[1];
  const h1 = (html.match(/<h1>([\s\S]*?)<\/h1>/) || ['', ''])[1];
  check(/只參考，不複製/.test(html) && !/做很多東西/.test(title + h1),
    '檔案頭聲明「只參考，不複製」，且 title / h1 無抄參考頁標題（註釋提及來源除外）');
  check(!/開心膠囊|井字棋|掟骰|擲毫|畫板|BMI/.test(html),
    '無複製參考頁嘅 16 個小工具 / 遊戲內容');
  /* 與站點 Material 3 藍黑主題並存，但呢頁係獨立復古風格，兩者唔衝突 */
  check(/--bg:\s*#F1EDE1/.test(style) && !/--md-primary/.test(style),
    '獨立頁自帶色板，唔依賴站點 M3 令牌（可離線 / 隔離開啟）');
}

/* ─── D. 內容：全部係 Noxc 真實能力，唔作大 ─── */
{
  const real: [string, string][] = [
    ['免費子域名', '免費子域名'], ['DDNS 金鑰', 'DDNS'],
    ['DNS 記錄速查', 'DNS 記錄'], ['開發者 API', 'API'],
    ['第三方域名接入', '第三方域名'], ['NodeLoc 能量兌換', '能量兌換'],
    ['保留域名 · NL 定價', '保留域名 NL 定價'], ['WHOIS · 域名健康', 'WHOIS'],
    ['HTTPS 憑證', 'HTTPS'], ['NS 委派 · AnyNS', 'NS 委派'],
  ];
  for (const [kw, label] of real) check(html.includes(kw), `真實能力：${label}`);
  check(!/Free VPS|Virtual hosting|Wallet|add it to your cart/i.test(html),
    '無抄 store.9v4.com 本站冇嘅產品（VPS / 虛擬主機 / Wallet / 購物車）');
  const links = [...html.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1]);
  const known = new Set(['/','/register','/dashboard','/docs/','/energy','/external-domains',
    '/whois.html','/report','/terms','/login']);
  const unknown = [...new Set(links.filter((u) => ![...known].some((k) => u === k || u.startsWith(k + '?'))))];
  check(unknown.length === 0, '所有連結都指向站內既有路由' + (unknown.length ? '：' + unknown.join(',') : ''));
  check(/gTLD/.test(html) && /TXT/.test(html) && /SEUS/.test(html) && /站長批准/.test(html),
    '第三方域名流程寫明 gTLD → TXT → SEUS → 站長批准');
  check(/註冊商 NS 未改之前全球 DNS 唔會查佢/.test(html),
    'NS 委派卡保留「寫入記錄唔等於生效」嘅如實說明');
  check(/實際比例同限額以站點設定為準|server re-checks the price/.test(html),
    '試算工具明確標註「以站點設定為準」，唔冒充即時資料');
}

/* ─── E. 互動邏輯（靜態錨點） ─── */
{
  const fns = ['showToast','copyText','syncThemeBtn','applyLang','cleanPrefix','buildDomain',
    'genKey','renderDnsInfo','renderEnergy','renderReserved','renderWhois'];
  for (const f of fns) check(new RegExp('function\\s+' + f + '\\s*\\(').test(script), `互動函式 ${f}()`);
  check(/noxc-store-theme/.test(script) && /noxc-store-lang/.test(script),
    '主題 / 語言偏好本機記憶');
  check(/getRandomValues/.test(script) && /ddns_/.test(script), 'DDNS 金鑰用 crypto 本機產生');
  check(/document\.querySelector\("#recSeg button\[aria-pressed='true'\]"\)/.test(script),
    'DNS 速查用 querySelector 攞選中態（$() 只食 id，唔好再退回錯寫法）');
  check(/\[data-zh\]/.test(script) && /dataset\.en/.test(script), '繁 / EN 雙語切換');
  check(/classList\.(add|remove)\("flash"\)/.test(script) && /scrollIntoView/.test(script),
    '隨機傳送 + highlight');
  check(/reduceMotion/.test(script), '隨機傳送尊重減少動態偏好');
  check(/encodeURIComponent/.test(script), '組連結有 URL 編碼');
}

/* ─── F. CI / 文檔 ─── */
{
  const yml = read('.github/workflows/deploy.yml');
  check(/store-page-regression\.ts/.test(yml), '專項回歸掛進 CI');
  check(yml.includes('if [ -f scripts/store-page-regression.ts ]'),
    'CI 步驟帶檔案存在判斷（刪頁漏刪步驟都唔會掛）');
  check(/README\.md/.test(read('README.md')) && /Z\.21/.test(read('README.md')),
    'README 文末 Z.21 記錄呢頁嘅定位同上線清單');
}

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`Store 獨立頁回歸：${ok.length} 通過，${bad.length} 失敗`);
if (bad.length) process.exit(1);
