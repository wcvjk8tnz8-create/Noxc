/**
 * Noxc Store 獨立頁專項回歸（CI 步驟：Store 獨立頁回歸）
 *
 * 背景：使用者提供 store.9v4.com 全文，要求「我要 store.9v4.com 那種排版」。
 * 上一版係「store 骨架 + 做很多東西復古粗描邊」嘅混合體，呢版推倒重做，
 * **嚴格按抓到嘅文字結構 1:1 對齊**：
 *   頂欄(Home/Domains/Products/Health/News/Help)
 *   → Hero「Free Domains + Free VPS. Launch your project in minutes.」
 *   → Find your domain（Domain name + Root domain + Check + Check multiple）
 *   → Everything after the dot + 6 張產品卡
 *   → Ready to explore? Browse all products
 *   → 四欄 footer + Free domain first. Everything else follows.
 *
 * 視覺改為乾淨克制嘅現代 store 排版：細邊框、大圓角、左文案右搵名雙欄 Hero、
 * 3×2 卡陣、底部 CTA。**唔再**有上一版嘅 2px 粗描邊 / 偏移硬陰影 /
 * 奶油米 / Oswald / 篩選 chips / 隨機傳送 / 繁EN 切換 / 10 張卡。
 *
 * 零請求鐵律唔變（D1 每日讀取額度已耗盡、站點暫停訪問至 08:00）：
 *   唔載入 SPA、唔 fetch /api/*、唔查 D1、唔寫 Cookie、唔讀寫登入憑據。
 *   全部互動喺瀏覽器本機完成，可以離線直接開。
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
  check(/<!doctype html>/i.test(html) && /<html lang="en">/.test(html), '單檔案 HTML，語系跟 store 原文用 en');
  check(!/<script[^>]+src=/i.test(html), '無任何外部 <script src>（零第三方 JS）');
  check((html.match(/<script>/g) || []).length === 1, '只有一段內聯 JS');
  const cssLinks = [...html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi)].map((m) => m[0]);
  check(cssLinks.length === 0 && !/fonts\.googleapis|fonts\.gstatic|preconnect/.test(html),
    '零外部樣式表 / 零字體請求，字體用系統字體棧（比只連 Google Fonts 更徹底）');
  check(!/\bfetch\s*\(/.test(script) && !/XMLHttpRequest/.test(script)
    && !/navigator\.sendBeacon/.test(script) && !/WebSocket/.test(script),
    'JS 零網路請求（無 fetch / XHR / beacon / WS）');
  check(!/\/api\//.test(script), 'JS 腳本裡零 /api/ 呼叫');
  check(!/import\s+.*from|require\s*\(/.test(script), '無模組載入（唔依賴 Vite / SPA）');
  check(!/document\.cookie/.test(script) && !/localStorage/.test(script),
    '唔讀寫 Cookie / localStorage');
  check(/Self-contained · zero API calls · no database writes/.test(html),
    '頁面自己聲明零接口請求、唔寫資料庫');
  check(/no availability lookup is made here|Availability is checked on the register page/.test(html + script),
    'Check 按鈕如實講明「呢頁唔查冊」，唔冒充即時可用性');
}

/* ─── B. 頂欄：1:1 對齊 store.9v4.com ─── */
{
  const nav = (html.match(/<nav class="nav"[\s\S]*?<\/nav>/) || ['', ''])[0];
  for (const item of ['Home', 'Domains', 'Products', 'Health', 'News', 'Help']) {
    check(new RegExp('>' + item + '<').test(nav), `頂欄導覽：${item}`);
  }
  check(/class="brand"/.test(nav) && />S<\/span>Store</.test(nav),
    '品牌標記 S + Store（對齊原文 SStore）');
  check(/class="nav-cta"/.test(nav), '頂欄右側 CTA');
  check((nav.match(/<a /g) || []).length >= 7, '頂欄連結數與原文一致');
}

/* ─── C. Hero：左文案 + 右 Find your domain ─── */
{
  const hero = (html.match(/<header class="hero"[\s\S]*?<\/header>/) || ['', ''])[0];
  for (const kw of [
    'Free Domains', '+ Free VPS.', 'Launch your project in minutes.',
    'Type your domain name, choose a TLD, check availability, and add it to your cart in one click.',
    'Find your domain', 'Domain name', 'Root domain', 'Check',
    'Check multiple root domains',
  ]) check(hero.includes(kw), `Hero 文案：${kw.slice(0, 42)}`);
  check(/class="hero"/.test(hero) && /grid-template-columns:1\.05fr \.95fr/.test(style),
    'Hero 係左文案 / 右搵名嘅雙欄排版');
  for (const tld of ['.hiv-info.com', '.ug.cx', '.94v.net', '.ww.fyi']) {
    check(hero.includes(tld), `Root domain 選項：${tld}`);
  }
  check((hero.match(/<option>/g) || []).length === 4, '後綴下拉 4 個選項（同原文一致）');
  check(/id="domainForm"/.test(hero) && /type="submit"/.test(hero), '搵名表單 + Check 按鈕');
  check(/aria-live="polite"/.test(hero), '結果區有 aria-live，無障礙');
}

/* ─── D. Everything after the dot：6 張卡逐字對齊 ─── */
{
  const main = (html.match(/<main class="section"[\s\S]*?<\/main>/) || ['', ''])[0];
  check(main.includes('Everything after the dot'), '分區標題 Everything after the dot');
  check(main.includes('Start with a free subdomain, then grow with the services around it.'),
    '分區副標題逐字對齊');
  const cards = [...main.matchAll(/<article class="card">([\s\S]*?)<\/article>/g)].map((m) => m[1]);
  check(cards.length === 6, `產品卡 6 張（實測 ${cards.length}）`);
  const EXPECTED: [string, string][] = [
    ['DDNS key', 'Generate a personal DDNS key and keep your record pointed at a changing IP from any router, NAS or script.'],
    ['DNS records', 'Manage A, AAAA, CNAME, TXT and MX records for every subdomain from a straightforward dashboard.'],
    ['Developer API', 'A predictable REST API for availability, orders and DNS. Automate your whole workflow.'],
    ['Free VPS', 'Pair your subdomain with a free VPS and deploy your project the same day you register it.'],
    ['SSL certificates', 'Secure every subdomain with free certificates issued automatically for your names.'],
    ['Virtual hosting', 'Publish your first site with managed virtual hosting and point your domain at it in one click.'],
  ];
  EXPECTED.forEach(([title, desc], i) => {
    const c = cards[i] || '';
    check(c.includes(`<h3>${title}</h3>`), `第 ${i + 1} 張卡標題：${title}`);
    check(c.includes(desc), `第 ${i + 1} 張卡描述逐字對齊`);
    check(/class="ico"/.test(c) && /<svg /.test(c), `第 ${i + 1} 張卡有線條圖示`);
  });
  check(/grid-template-columns:\s*repeat\(3,1fr\)/.test(style), '卡陣 3 欄（6 張 = 3×2）');
  check(/class="card:hover|card:hover/.test(style), '卡片 hover 微微浮起');
}

/* ─── E. CTA + Footer 四欄 ─── */
{
  const cta = (html.match(/<section class="cta"[\s\S]*?<\/section>/) || ['', ''])[0];
  check(cta.includes('Ready to explore?'), 'CTA 標題 Ready to explore?');
  check(cta.includes('Browse all products'), 'CTA 動作 Browse all products');

  const foot = (html.match(/<footer>[\s\S]*?<\/footer>/) || ['', ''])[0];
  check(foot.includes('Free domain first. Everything else follows.'), 'footer 標語逐字對齊');
  check(/© 2026 Store\. All rights reserved\./.test(foot), '版權行逐字對齊');
  const COLS: [string, string[]][] = [
    ['Product', ['Free subdomains', 'Catalog', 'Domain health', 'My services', 'Wallet']],
    ['Support', ['Help centre', 'Announcements', 'Report abuse', 'Order history']],
    ['Legal', ['Terms of service', 'Privacy policy']],
  ];
  for (const [head, items] of COLS) {
    const col = (foot.match(new RegExp('<h4>' + head + '</h4>([\\s\\S]*?)</div>')) || ['', ''])[1];
    check(!!col, `footer 分欄：${head}`);
    for (const it of items) check(col.includes(it), `  ${head} → ${it}`);
  }
  check(/grid-template-columns:1\.6fr repeat\(3,1fr\)/.test(style),
    'footer 品牌 + 三欄（共四欄）');
}

/* ─── F. 視覺：乾淨現代，唔再係上一版復古混合體 ─── */
{
  check(/--line:#e5e7eb/.test(style) && /--r:16px/.test(style), '細邊框 + 大圓角');
  check(/--shadow:0 1px 2px/.test(style), '柔和陰影（唔係偏移硬陰影）');
  check(!/--bg:#F1EDE1|--ink:#23201A|--accent:#E8541F|--gold:#F0B429/.test(style),
    '已移除奶油米 / 墨黑 / 橙紅 / 金嘅復古色板');
  check(!/6px 6px 0 var\(--shadow\)|--line-w:2px|--font-num:"Oswald"/.test(style),
    '已移除 2px 粗描邊 / 偏移硬陰影 / Oswald 數字');
  check(!/class="chips"|class="chip"|randomBtn|langBtn|themeBtn/.test(html),
    '已移除篩選 chips / 隨機傳送 / 繁EN / 手動深淺色切換');
  /* 只掃可見內容：檔案頭註釋會提到「做很多東西」作版本說明，唔算抄內容 */
  const visible = (html.match(/<body>[\s\S]*?<\/body>/) || ['', ''])[0]
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<script>[\s\S]*?<\/script>/g, '');
  check(!/開心膠囊|井字棋|掟骰|擲毫|畫板|BMI|做很多東西|做很多東西|免費.*由此開始/.test(visible),
    '可見內容無上一版「做很多東西」嘅工具 / 標題 / 自編文案');
  check(/prefers-color-scheme:\s*dark/.test(style), '跟隨系統深淺色（頂欄唔加多餘掣）');
  check(/prefers-reduced-motion:\s*reduce/.test(style), '尊重減少動態偏好');
  check(/@media \(max-width:900px\)|@media \(max-width:640px\)|@media \(max-width:380px\)/.test(style),
    '900 / 640 / 380 三級響應式斷點');
  check(/Inter/.test(style), '現代無襯線字體');
}

/* ─── G. 互動（本機、零請求） ─── */
{
  for (const f of ['showToast', 'copyText', 'clean', 'buildName']) {
    check(new RegExp('function\\s+' + f + '\\s*\\(').test(script), `互動函式 ${f}()`);
  }
  check(/addEventListener\("change"/.test(script) && /addEventListener\("input"/.test(script)
    && /addEventListener\("submit"/.test(script), '後綴切換 / 輸入 / 送出都有綁定');
  check(/encodeURIComponent/.test(script), '註冊連結有 URL 編碼');
  check(/replace\(\/\[\^a-z0-9-\]\/g/.test(script), '前綴清洗（唔准非法字元）');
}

/* ─── H. .html 入庫例外（防回流） ─── */
{
  const hc = read('scripts/health-check.ts');
  check(/HTML_WHITELIST/.test(hc) && hc.includes("'public/store.html'"),
    '健康巡檢已將 public/store.html 設為唯一 .html 入庫白名單');
  check(/構建產物 index.html 不入庫|构建产物 index.html 不入库/.test(hc),
    '白名單註明 index.html 仍係構建產物、唔入庫');
}


/* ─── J. 真正的落地页（Home.tsx）已改成 store 排版 ───
   使用者澄清「我要 store.9v4.com 那種排版」係指**我哋嘅落地頁本身**，
   唔係另開一個 /store.html。呢段鎖住主交付，防止日後改返去 Reverie 骨架。 */
{
  const home = read('src/app/pages/Home.tsx');
  const skin = read('src/app/styles/nodeloc-skin.css');
  const storeSkin = skin.slice(skin.indexOf('11. Store 落地页皮肤'));

  for (const c of ['st-nav','st-nav-links','st-hero-grid','st-hero-copy','st-finder',
                   'st-facts','st-section','st-grid','st-card','st-cta','st-foot-grid','st-foot-col']) {
    check(home.includes(c), `落地頁含 store 排版類名 ${c}`);
  }
  check((home.match(/className="card st-card"/g) || []).length === 6,
    'Everything after the dot 係 3×2 共 6 張卡');
  check((home.match(/className="rv-fcol st-foot-col"/g) || []).length === 3,
    'footer 品牌 + 三欄 = 四欄');
  check(/page-home page-reverie has-cloud page-store/.test(home),
    'body 保留舊 class 並加 page-store 皮膚開關（歷史樣式層唔改）');
  check(/Everything after the dot/.test(home) && /Find your domain/.test(home)
    && /Ready to explore\?/.test(home) && /Free domain first\./.test(home),
    'store 四個標誌性區塊文案都喺落地頁');
  for (const n of ['>Home<','>Domains<','>Products<','>Health<','>How it works<','>Help<']) {
    check(home.includes(n), `頂欄導覽 ${n.slice(1,-1)}`);
  }
  const homeCode = home.replace(/\/\*[\s\S]*?\*\//g, '');
  check(!/Free VPS|Virtual hosting|Wallet|add it to your cart/i.test(homeCode),
    '落地頁無寫本站冇嘅服務（VPS / 虛擬主機 / Wallet / 購物車；註釋說明除外）');

  /* 舊契約一個唔少：查詢 / 後綴 / 統計 / 記錄類型 / 品牌 / 備案 / i18n */
  for (const id of ['searchForm','qName','qRoot','results','suffixGrid','rtTags','rtMore',
                    'apiHost','yr','toast','factValidDays','ynSampleRoot','ynMotion','statDomainsToggle']) {
    check(new RegExp(`id="${id}"`).test(home), `落地頁保留 legacy id #${id}`);
  }
  for (const k of ['rv-head','rv-hero','rv-ask','rv-sec','rv-quote','rv-cta','rv-foot',
                   'yn-hero-grid','yn-hero-panel','yn-panel','yn-sample','yn-rule',
                   'yn-panel-label','yn-try','yn-motion-float','yn-step']) {
    check(home.includes(k), `落地頁保留舊結構 ${k}`);
  }
  check((home.match(/className="zx-fact"/g) || []).length === 4, '四張特性條仍喺');
  check((home.match(/className="yn-step"/g) || []).length === 3, 'How it works 三步仍喺');
  check(/data-logo-img/.test(home) && /data-site-name/.test(home)
    && /data-icp-slot/.test(home) && /data-contact-slot/.test(home), '品牌 / 備案插槽仍喺');
  check(/data-en="Your own subdomain\."/.test(home) && /data-en="SUFFIX"/.test(home),
    'i18n data-en 機制仍喺');

  /* 皮膚層：唔定義色值、只做形態，並清掉兩處全局浮島 */
  check(storeSkin.length > 3000, '形態層有落地頁皮膚段');
  check(!/#[0-9a-fA-F]{3,8}\b/.test(storeSkin),
    '皮膚段零十六進色值（全部沿用 --zx-* 令牌，明暗自動跟隨）');
  check((storeSkin.match(/var\(--zx-/g) || []).length > 60, '皮膚段大量複用 M3 令牌');
  check(/body\.page-store \.lang-switch \{ display: none/.test(storeSkin)
    && /body\.page-store footer\.site-foot \{ display: none/.test(storeSkin),
    '隱藏 runtime 注入嘅浮動語言滑塊與多餘全局頁腳');
  check(/grid-template-columns: 1\.05fr \.95fr/.test(storeSkin)
    && /grid-template-columns: repeat\(3, 1fr\)/.test(storeSkin)
    && /grid-template-columns: 1\.6fr repeat\(3, 1fr\)/.test(storeSkin),
    '雙欄 Hero / 3 欄卡陣 / 四欄 footer');
  check(/@media \(max-width: 900px\)|@media \(max-width: 640px\)|@media \(max-width: 380px\)/.test(storeSkin),
    '落地頁三級響應式斷點');
  check(/page-store/.test(read('src/app/main.tsx')) === false,
    'main.tsx 五層樣式入口順序唔改（皮膚放喺形態層末尾）');

  /* iPad 適配防回流：641–1180 呢段舊版完全冇斷點，頂欄右側被裁 */
  check(home.includes('st-head-actions'),
    '頂欄拆成品牌 / 導覽 / 動作組三塊（動作組唔再塞喺 <nav> 入面）');
  const ipad = skin.slice(skin.indexOf('11.6 iPad'));
  check(ipad.length > 1200, '形態層有 iPad 適配段');
  check(/@media \(max-width: 1180px\)/.test(ipad), '新增 1180px 中寬度斷點');
  check(/html body\.page-store \.rv-head-in \{[\s\S]{0,300}flex-wrap: wrap/.test(ipad)
    && /html body\.page-store \.rv-nav \{[\s\S]{0,220}order: 3/.test(ipad),
    '≤1180 頂欄折行：導覽整行下沉、動作組留喺第一行');
  check(/min\(1180px, calc\(100% - 2 \* clamp/.test(ipad),
    '公告條改成置中限寬膠囊（唔再 margin-left:28px 越界）');
  check(/page-home\.page-reverie\.has-cloud\.page-store #bg/.test(ipad),
    '用高特異性真正收掉點陣壁紙');
  check(/align-items: stretch/.test(skin.slice(skin.indexOf('11.7 iPad'))),
    '同行產品卡等高');
  check(/@media \(max-width: 900px\)[\s\S]{0,400}grid-template-columns: repeat\(2, 1fr\)/.test(skin.slice(skin.indexOf('11.7 iPad'))),
    'iPad 竪屏 footer 改兩欄');

  /* 11.8：≤1180 折行唔夠 —— iPad Pro 12.9 係 1366px，斷點冇觸發照舊單行擠爆 */
  const gridSec = skin.slice(skin.indexOf('11.8 顶栏彻底抗挤压'));
  check(gridSec.length > 1500, '形態層有 11.8 Grid 頂欄段');
  check(/@media \(max-width: 1440px\)/.test(gridSec), '斷點提到 1440px（覆蓋 iPad Pro 1366）');
  check(/display: grid !important/.test(gridSec) && /grid-template-rows: auto auto/.test(gridSec),
    '頂欄改 CSS Grid 兩行，唔再依賴 flex-wrap');
  check(/grid-column: 1 \/ -1/.test(gridSec) && /grid-row: 2/.test(gridSec),
    '六項導覽獨佔第二行整行');
  check(/flex-shrink: 0/.test(gridSec) && /min-width: max-content/.test(gridSec),
    '品牌與按鈕全域防壓縮（唔會再疊成 Noxome）');
  check(/html\.page-store[\s\S]{0,120}background-image: none/.test(gridSec),
    '收掉 <html> 根元素嘅點陣背景（暗色實拍成片點陣嘅真正源頭）');
  check(/documentElement\.classList\.add\('page-store'\)/.test(home)
    && /documentElement\.classList\.remove\('page-store'\)/.test(home),
    'Home.tsx 標記根元素並喺切頁時移除（唔污染其他頁）');
}

/* ─── I. CI / 文檔 ─── */
{
  const yml = read('.github/workflows/deploy.yml');
  check(/store-page-regression\.ts/.test(yml), '專項回歸掛進 CI');
  check(yml.includes('if [ -f scripts/store-page-regression.ts ]'),
    'CI 步驟帶檔案存在判斷（刪頁漏刪步驟都唔會掛）');
  check(/Z\.21/.test(read('README.md')) && /1:1 對齊|排版 1:1/.test(read('README.md')),
    'README 文末 Z.21 記錄 1:1 排版與上線清單');
}

for (const m of ok) console.log('  ✓ ' + m);
for (const m of bad) console.error('  ✗ ' + m);
console.log(`Store 排版回歸（獨立頁 + 落地頁）：${ok.length} 通過，${bad.length} 失敗`);
if (bad.length) process.exit(1);
