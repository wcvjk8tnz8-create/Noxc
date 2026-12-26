/** v-1.top 根域名落地页（自包含，供静态托管导出或 Worker 按 Host 直出） */
import { reverieRootCss } from './reverieRootCss.js';
import { techRootCss } from './techRootCss.js';
import { liquidGlassCss } from './liquidGlassCss.js';
import { CLOUD_INLINE_SCRIPT } from './cloudInline.js';
import { ANNOUNCEMENT_CSS, ANNOUNCEMENT_BODY, ANNOUNCEMENT_JS } from './announcement.js';

export const v1TopHtml = String.raw`<!doctype html>
<html lang="en" data-lg-root="1">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<title>v-1.top · Noxc</title>
<link rel="icon" type="image/png" href="data:image/png;base64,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">

<meta name="description" content="v-1.top — Noxc public subdomain service">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Redaction+35:ital,wght@0,400;0,700;1,400&display=swap" media="print" onload="this.media='all'">
<style>
:root{
  --paper:#ffffff;--paper2:#f2f6ff;--card:#fff;--ink:#0a1b33;--body:#3c4a63;
  --muted:#6d7d99;--line:rgba(10,27,51,.13);--line2:rgba(10,27,51,.07);--acc:#0b57d0;--accSoft:#d7e3ff;
  --blue:#0b57d0;--red:#ba1a1a;--radius:10px;
  --serif:"Redaction 35","Noto Serif CJK SC","Songti SC","STSong",Georgia,"Times New Roman",serif;
  --sans:"Redaction 35",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;
  --mono:"Redaction 35",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;
  --ease:cubic-bezier(.22,1,.36,1);--easeSoft:cubic-bezier(.4,0,.2,1);
  --dur1:160ms;--dur2:280ms;--dur3:420ms;--dur4:620ms;
}
@media(prefers-color-scheme:dark){
  :root{--paper:#101315;--paper2:#171b1e;--card:#171b1e;--ink:#f2f0e9;--body:#c8cdd2;
    --muted:#858d94;--line:#2b3134;--line2:#3a4246;--acc:#a8c7fa;--accSoft:#13294a;
    --blue:#8ab4ff;--red:#ffb4ab}
}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{
  height:100dvh;overflow:hidden;color:var(--ink);background:var(--paper);
  font-family:var(--sans);-webkit-font-smoothing:antialiased;
  background-image:radial-gradient(900px 560px at 12% -10%,var(--accSoft),transparent 66%),
                   radial-gradient(760px 520px at 100% 110%,var(--paper2),transparent 70%);
}
a{color:inherit;text-decoration:none}
.stage{
  height:100%;display:flex;flex-direction:column;
  padding:calc(20px + env(safe-area-inset-top)) calc(clamp(20px,5vw,72px) + env(safe-area-inset-right))
          calc(16px + env(safe-area-inset-bottom)) calc(clamp(20px,5vw,72px) + env(safe-area-inset-left));
}
/* ── 顶栏 ── */
.head{display:flex;align-items:center;gap:24px;border-bottom:1px solid var(--line);padding-bottom:14px;flex-shrink:0}
.brand{font-family:var(--serif);font-size:26px;font-weight:700;letter-spacing:-.035em;white-space:nowrap}
.brand i{display:inline-block;width:9px;height:9px;margin-right:10px;border-radius:2px;background:var(--acc);transform:rotate(45deg)}
.nav{display:flex;gap:24px;margin-left:auto;font-size:13.5px;font-weight:600;color:var(--body)}
.nav a:hover{color:var(--acc)}
.lang{display:flex;gap:2px;border:1px solid var(--line2);border-radius:8px;padding:3px;flex-shrink:0}
.lang button{font:inherit;font-size:12.5px;font-weight:700;color:var(--muted);padding:0 13px;border-radius:8px;cursor:pointer;background:none;border:0;min-height:44px;min-width:44px;display:inline-flex;align-items:center;justify-content:center}
.lang button.on{background:var(--ink);color:var(--paper)}
/* ── 主体：单屏居中，不上下滑 ── */
.hero{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:0}
.eyebrow{font-family:var(--mono);font-size:12.5px;letter-spacing:.28em;color:var(--acc);text-transform:uppercase}
h1{font-family:var(--serif);font-size:clamp(38px,5.4vw,76px);font-weight:700;letter-spacing:-.055em;line-height:1.14;margin:18px 0 0}
h1 em{font-style:italic;color:var(--acc)}
.sub{margin-top:16px;font-size:clamp(14px,1.4vw,18px);line-height:1.7;color:var(--body);max-width:660px}
/* ── 域名查询框（dnshe.org 式单屏） ── */
.checker{
  width:min(100%,860px);margin-top:clamp(24px,3.4vh,40px);display:flex;align-items:stretch;
  background:var(--card);border:1px solid var(--line2);border-radius:var(--radius);overflow:hidden;
  box-shadow:0 14px 44px rgba(10,27,51,.06);
}
.checker .field{flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:0 22px}
.field label{font-family:var(--mono);font-size:12px;letter-spacing:.1em;color:var(--muted);white-space:nowrap}
.field input{flex:1;min-width:0;height:64px;border:0;outline:0;background:transparent;font:600 19px/1 var(--mono);color:var(--ink)}
.field input::placeholder{color:var(--muted);font-weight:400}
.suffix{position:relative;flex-shrink:0;border-left:1px solid var(--line);display:flex;align-items:center}
.suffix select{appearance:none;border:0;outline:0;background:transparent;color:var(--acc);font:700 17px/1 var(--mono);padding:0 38px 0 22px;height:64px;cursor:pointer}
.suffix:after{content:"▾";position:absolute;right:16px;color:var(--muted);font-size:13px;pointer-events:none}
.checker button.check{
  flex-shrink:0;border:0;cursor:pointer;background:var(--ink);color:var(--paper);
  padding:0 clamp(20px,3vw,42px);font:700 16px/1 var(--sans);letter-spacing:.01em;
}
.checker button.check:hover{background:var(--acc)}
/* ── 状态条 ── */
.status{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;margin-top:18px;font-size:13px;color:var(--muted)}
.pill{border:1px solid var(--line2);border-radius:8px;padding:6px 15px;font-weight:600}
.pill b{color:var(--acc);font-family:var(--mono)}
.pill.live{color:var(--acc);border-color:var(--acc)}
.pill .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--acc);margin-right:8px}
/* ── 细线指标 ── */
.metrics{width:min(100%,860px);margin-top:clamp(22px,3.2vh,40px);display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.metric{padding:clamp(12px,2vh,20px) 14px;text-align:left;border-right:1px solid var(--line)}
.metric:last-child{border-right:0}
.metric small{display:block;font-family:var(--mono);font-size:11px;letter-spacing:.16em;color:var(--muted)}
.metric b{display:block;font-family:var(--serif);font-size:clamp(17px,1.9vw,23px);font-weight:700;margin-top:6px;letter-spacing:-.02em}
/* ── 合规声明 ── */
.legal{width:min(100%,860px);margin-top:clamp(14px,2.2vh,26px);font-size:12.5px;line-height:1.75;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 14px}
.legal a{border-bottom:1px solid var(--line2);color:var(--body);font-weight:600}
.legal a:hover{color:var(--acc);border-color:var(--acc)}
/* ── 页脚 ── */
.foot{flex-shrink:0;border-top:1px solid var(--line);padding-top:12px;display:flex;justify-content:space-between;gap:12px;font-family:var(--mono);font-size:11.5px;letter-spacing:.08em;color:var(--muted);flex-wrap:wrap}
.foot a:hover{color:var(--acc)}
.foot{flex-wrap:wrap;align-items:center}
.foot a:hover,.icp-slot a:hover,.contact-slot a:hover{color:var(--acc)}
.icp-slot,.contact-slot{display:none;align-items:center;gap:8px;white-space:nowrap;color:inherit;font:inherit;letter-spacing:inherit}
.icp-slot::before,.contact-slot::before{content:'';width:1px;height:10px;background:currentColor;opacity:.3;flex:0 0 auto}
.icp-slot a,.contact-slot a{color:inherit;text-decoration:none;border-bottom:1px solid transparent}
.icp-slot a:hover,.contact-slot a:hover{border-bottom-color:currentColor}

/* ── 交互：与控制台共用同一组缓动，只动颜色 / 边框 / 阴影 / 滤镜 ── */
a,.lang button,.nav a,.legal a,.foot a,.checker button.check,.suffix select,.pill{
  transition:color var(--dur1) var(--easeSoft),background-color var(--dur1) var(--easeSoft),
             border-color var(--dur1) var(--easeSoft),box-shadow var(--dur2) var(--ease),
             filter var(--dur2) var(--ease),opacity var(--dur1) var(--easeSoft);
}
.checker{transition:box-shadow var(--dur2) var(--ease),border-color var(--dur1) var(--easeSoft)}
.checker:focus-within{border-color:var(--acc);box-shadow:0 18px 52px rgba(10,27,51,.10)}
.checker button.check:hover{filter:brightness(1.10)}
.checker button.check:active{filter:brightness(.94)}
.lang button:hover{color:var(--ink)}
.pill.live .dot{animation:tdPulse 2.4s var(--easeSoft) infinite}
@keyframes tdPulse{0%,100%{opacity:.55}50%{opacity:1}}
:focus-visible{outline:2px solid var(--acc);outline-offset:3px;border-radius:6px}
/* ── 入场 ── */
.rise{animation:rise var(--dur4) var(--ease) both;animation-delay:var(--d,0s)}
@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
/* ── 紧凑屏：压缩间距，仍然一屏 ── */
@media(max-height:760px){
  h1{margin-top:10px;font-size:clamp(32px,4.4vw,58px)}
  .sub{margin-top:10px}
  .checker{margin-top:20px}.field input,.suffix select{height:54px}
  .metrics{margin-top:18px}.metric{padding:10px 14px}
  .legal{margin-top:12px}
}
@media(max-height:560px) and (orientation:landscape){
  .stage{padding-top:10px;padding-bottom:8px}
  .head{padding-bottom:8px}.brand{font-size:20px}.nav{font-size:12px;gap:14px}
  h1{font-size:34px;margin-top:6px}.sub{margin-top:6px;font-size:13px}
  .checker{margin-top:12px}.field input,.suffix select{height:44px}
  .status{margin-top:10px}.metrics{margin-top:12px}.metric{padding:7px 12px}
  .legal{margin-top:8px;font-size:11px}.foot{padding-top:7px}
}
@media(max-width:640px){
  .nav{display:none}.brand{font-size:21px}
  .checker{flex-wrap:wrap}.checker .field{width:100%;flex:1 1 100%;border-bottom:1px solid var(--line)}
  .field input{height:52px}.suffix{flex:1}.suffix select{height:50px;width:100%}
  .checker button.check{height:50px;padding:0 22px}
  .metrics{grid-template-columns:repeat(3,1fr)}.metric{text-align:center;padding:10px 5px}
  .metric b{font-size:14px}.metric small{font-size:9px;letter-spacing:.08em}
  .legal{font-size:11px}.foot{font-size:10px}
}
/* 极矮屏才允许局部滚动，避免内容被切 */
@media(max-height:430px){body{overflow:auto}.stage{min-height:100dvh;height:auto}}
@media(max-aspect-ratio:9/19) and (max-width:520px){h1{font-size:clamp(32px,9vw,44px)}}
@media(prefers-reduced-motion:reduce){
  .rise{animation:none}
  *,*::before,*::after{animation-duration:.001ms!important;animation-delay:0ms!important;
    transition-duration:.001ms!important;transition-delay:0ms!important;scroll-behavior:auto!important}
}
</style>
<style id="td-liquid-glass">
/* Noxc · Liquid Glass（根域名单屏页）
   只换材质与绿色主题，保留 原本的衬线标题、等宽小标、细线与单屏布局 */
:root{
  --lg-glass:linear-gradient(152deg,rgba(255,255,255,.78) 0%,rgba(255,255,255,.50) 58%,rgba(240,248,242,.46) 100%);
  --lg-soft:linear-gradient(152deg,rgba(255,255,255,.64),rgba(255,255,255,.36));
  --lg-stroke:rgba(255,255,255,.90);
  --lg-blur:blur(30px) saturate(180%);
  --lg-sh:0 24px 60px rgba(10,27,51,.12),0 4px 14px rgba(10,27,51,.06),inset 0 1px 0 rgba(255,255,255,.9);
  --lg-sh-sm:0 10px 26px rgba(10,27,51,.08),inset 0 1px 0 rgba(255,255,255,.8);
  --lg-hair:rgba(27,36,48,.12);
}
@media(prefers-color-scheme:dark){
  :root{
    --lg-glass:linear-gradient(152deg,rgba(10,27,51,.78),rgba(10,27,51,.60) 60%,rgba(10,27,51,.64));
    --lg-soft:linear-gradient(152deg,rgba(10,27,51,.64),rgba(10,27,51,.42));
    --lg-stroke:rgba(214,231,255,.16);
    --lg-sh:0 24px 60px rgba(0,0,0,.48),0 4px 14px rgba(0,0,0,.30),inset 0 1px 0 rgba(255,255,255,.10);
    --lg-sh-sm:0 10px 26px rgba(0,0,0,.34),inset 0 1px 0 rgba(255,255,255,.08);
    --lg-hair:rgba(214,231,255,.14);
  }
}
body{
  background-image:
    radial-gradient(1000px 620px at 6% -12%,rgba(91,147,255,.30),transparent 64%),
    radial-gradient(900px 620px at 102% 4%,rgba(214,231,255,.34),transparent 62%),
    radial-gradient(1100px 780px at 76% 112%,rgba(91,147,255,.24),transparent 66%),
    linear-gradient(158deg,#fafcf8 0%,#f2f7f0 56%,#edf4ec 100%);
}
@media(prefers-color-scheme:dark){
  body{background-image:
    radial-gradient(1000px 620px at 6% -12%,rgba(27,36,48,.32),transparent 64%),
    radial-gradient(900px 620px at 102% 4%,rgba(10,27,51,.30),transparent 62%),
    radial-gradient(1100px 780px at 76% 112%,rgba(10,27,51,.26),transparent 66%),
    linear-gradient(158deg,#0a1b33 0%,#0c1410 56%,#0a120e 100%);}
}
.head,.foot{border-color:var(--lg-hair)}
.lang,.pill{
  background:var(--lg-soft);border:1px solid var(--lg-stroke);
  backdrop-filter:var(--lg-blur);-webkit-backdrop-filter:var(--lg-blur);
  box-shadow:var(--lg-sh-sm);
}
.pill.live{border-color:rgba(27,36,48,.40)}
.checker{
  background:var(--lg-glass);border:1px solid var(--lg-stroke);
  border-radius:10px;box-shadow:var(--lg-sh);
  backdrop-filter:var(--lg-blur);-webkit-backdrop-filter:var(--lg-blur);
}
.checker .field{border-bottom-color:var(--lg-hair)}
.suffix{border-left-color:var(--lg-hair)}
.checker button.check{
  background:linear-gradient(150deg,#1b2430,#1b2430);
  color:#fff;border-radius:10px;
  box-shadow:0 12px 26px rgba(27,36,48,.24),inset 0 1px 0 rgba(255,255,255,.30);
}
.metrics{
  background:var(--lg-glass);border:1px solid var(--lg-stroke);
  border-radius:10px;box-shadow:var(--lg-sh);overflow:hidden;
  backdrop-filter:var(--lg-blur);-webkit-backdrop-filter:var(--lg-blur);
}
.metric{border-right-color:var(--lg-hair)}
.field input,.suffix select{background:transparent}
</style>
<style id="td-reverie">
${reverieRootCss}
</style>
<style id="td-tech">
${techRootCss}
</style>
<style id="td-liquid-glass-buttons">
${liquidGlassCss}
</style>
${ANNOUNCEMENT_CSS}
</head>
<body>
${ANNOUNCEMENT_BODY}
<div class="stage">
  <header class="head rise" style="--d:.02s">
    <a class="brand" id="brandLink" href="#"><i></i>Noxc</a>
    <nav class="nav">
      <a data-go="/whois" data-i18n="navWhois">WHOIS Lookup</a>
      <a data-go="/showcase" data-i18n="navShowcase">User Showcase</a>
      <a data-go="/terms" data-i18n="navTos">Terms of Service</a>
      <a data-go="/report" data-i18n="navReport">Report Abuse</a>
      <a data-go="/dashboard" data-i18n="navConsole">Console</a>
    </nav>
    <div class="lang" role="group" aria-label="Language">
      <button type="button" data-lang="en" class="on">EN</button>
      <button type="button" data-lang="zh">中</button>
    </div>
  </header>

  <main class="hero">
    <div class="eyebrow rise" style="--d:.06s" data-i18n="eyebrow">FREE PUBLIC SUBDOMAIN · GLOBAL ANYCAST</div>
    <h1 class="rise" style="--d:.1s"><span data-i18n="h1a">A domain</span> <em data-i18n="h1b">to begin with</em></h1>
    <p class="sub rise" style="--d:.14s" data-i18n="sub">Check a prefix, pick a root domain, and put your service online in minutes — free of charge.</p>

    <form class="checker rise" style="--d:.18s" id="checker">
      <div class="field">
        <label for="prefix">PREFIX</label>
        <input id="prefix" type="text" maxlength="63" autocomplete="off" spellcheck="false" placeholder="your-name" data-i18n-ph="prefixPh">
      </div>
      <div class="suffix">
        <select id="root" aria-label="Root domain">
          <option value="meoy.top">.meoy.top</option>
          <option value="v-1.top">.v-1.top</option>
        </select>
      </div>
      <button class="check" type="submit" data-i18n="checkBtn">Check availability →</button>
    </form>

    <div class="status rise" style="--d:.22s">
      <span class="pill"><span data-i18n="rootLabel">Current public domain</span> <b id="curRoot">meoy.top</b></span>
      <span class="pill live"><span class="dot"></span><span data-i18n="liveLabel">Open for registration</span></span>
      <span class="pill" id="rootNote" data-i18n="rootNote">AI auto-review · unlimited DNS records</span>
    </div>

    <div class="metrics rise" style="--d:.26s">
      <div class="metric"><small>01 / DNS</small><b data-i18n="m1">12 record types</b></div>
      <div class="metric"><small>02 / NETWORK</small><b data-i18n="m2">Global Anycast</b></div>
      <div class="metric"><small>03 / PRICE</small><b data-i18n="m3">Free, forever</b></div>
    </div>

    <div class="legal rise" style="--d:.3s">
      <span data-i18n="legal">DNS resolution only. Owners are solely responsible for their content.</span>
      <a id="reportLink" href="#"><span data-i18n="legalReport">Report abuse</span></a>
      <a id="abuseMail" href="#"><span data-i18n="legalMail">abuse@meoy.top</span></a>
      <a data-go="/terms" href="#"><span data-i18n="legalTos">Terms</span></a>
      <a href="https://docs.noxc.uk" target="_blank" rel="noopener noreferrer"><span data-i18n="legalDocs">Service Docs</span></a>
      <a data-go="/register" href="#"><span data-i18n="legalReg">Register →</span></a>
    </div>
  </main>

  <footer class="foot rise" style="--d:.34s">
    <span>© <span id="yr">2026</span> Noxc</span>
    <a id="siteLink" href="#">nic.299282.xyz</a>
    <span id="icpSlot" class="icp-slot"></span>
    <span id="contactSlot" class="contact-slot"></span>
  </footer>
</div>

<script>
${ANNOUNCEMENT_JS}
/* ── 部署配置：只改这两行 ── */
var PANEL = "https://nic.299282.xyz";   /* 官网 / 控制台地址，不带结尾斜杠 */
var ABUSE_EMAIL = "abuse@v-1.top";     /* 举报邮箱，改成你能收信的地址 */
var ROOT = "v-1.top";                  /* 本页对应的根域名 */
/* 跨域拉不到官网 /api/config 时的兜底清单；新增根域名时请同步加进来 */
var KNOWN_ROOTS = ["meoy.top", "v-1.top"];

var DICT = {
  en: {
    navWhois:"WHOIS Lookup",navShowcase:"User Showcase",navTos:"Terms of Service",navReport:"Report Abuse",navConsole:"Console",
    eyebrow:"FREE PUBLIC SUBDOMAIN · GLOBAL ANYCAST",
    h1a:"A domain",h1b:"to begin with",
    sub:"Check a prefix, pick a root domain, and put your service online in minutes — free of charge.",
    prefixPh:"your-name",checkBtn:"Check availability →",
    rootLabel:"Current public domain",liveLabel:"Open for registration",
    rootNote:"AI auto-review · unlimited DNS records",
    m1:"12 record types",m2:"Global Anycast",m3:"Free, forever",
    legal:"DNS resolution only. Owners are solely responsible for their content.",
    legalReport:"Report abuse",legalMail:"abuse@" + ROOT,legalTos:"Terms",legalDocs:"Service Docs",legalReg:"Register →"
  },
  zh: {
    navWhois:"WHOIS 查询",navShowcase:"用户案例",navTos:"服务条款",navReport:"举报滥用",navConsole:"控制台",
    eyebrow:"免费公共子域名 · 全球 ANYCAST 解析",
    h1a:"属于你的",h1b:"专属子域名",
    sub:"输入前缀、选好根域名，几分钟就能把服务挂上线 —— 完全免费。",
    prefixPh:"输入前缀",checkBtn:"查询可用性 →",
    rootLabel:"当前公共域名",liveLabel:"开放注册中",
    rootNote:"AI 自动审核 · DNS 记录数不限",
    m1:"12 种记录类型",m2:"全球 Anycast",m3:"永久免费",
    legal:"本站仅提供 DNS 解析，各子域名的内容与用途由所有者独立负责。",
    legalReport:"举报滥用",legalMail:"abuse@" + ROOT,legalTos:"服务条款",legalDocs:"服务文档",legalReg:"免费注册 →"
  }
};

function fillLinks(){
  document.getElementById("brandLink").href = PANEL + "/";
  document.getElementById("siteLink").href = PANEL + "/";
  document.querySelectorAll("[data-go]").forEach(function(a){
    a.href = PANEL + a.getAttribute("data-go");
  });
  document.getElementById("reportLink").href = PANEL + "/report";
  document.getElementById("abuseMail").href = "mailto:" + ABUSE_EMAIL;
  document.getElementById("yr").textContent = new Date().getFullYear();
  document.getElementById("curRoot").textContent = ROOT;
  document.getElementById("root").value = ROOT;
  document.title = ROOT + " · Noxc";
}

function apply(lang){
  var d = DICT[lang] || DICT.en;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach(function(el){
    var v = d[el.getAttribute("data-i18n")]; if (v) el.textContent = v;
  });
  var ph = document.querySelector("[data-i18n-ph]");
  if (ph) ph.placeholder = d.prefixPh;
  document.querySelectorAll("[data-lang]").forEach(function(b){
    b.classList.toggle("on", b.getAttribute("data-lang") === lang);
  });
  try { localStorage.setItem("td_root_lang", lang); } catch(e){}
}

/* 查询框：点提交立即跳站内 WHOIS（过渡层已移除，不再延后 300ms） */
document.getElementById("checker").addEventListener("submit", function(e){
  e.preventDefault();
  var label = document.getElementById("prefix").value.trim().replace(/^https?:\/\//i,"").replace(/\..*$/,"");
  var root = document.getElementById("root").value;
  if (!label) { document.getElementById("prefix").focus(); return; }
  /* 本页后缀被暂停时自动切到主推域名，不带一个不能申请的后缀去 WHOIS */
  if (window.__NOXC_ROOT_PAUSED__) {
    var alt = window.__NOXC_PRIMARY_ROOT__;
    if (!alt) return;
    root = alt;
  }
  location.href = PANEL.replace(/\/$/,"") + "/whois?name=" + encodeURIComponent(label + "." + root) + "&root=" + encodeURIComponent(root);
}, true);

/* 根域名下拉：优先从控制台 /api/config 拉取全部生效后缀，
   跨域被拦或接口不可用时回落到内置的两个，保证静态页永远可用。 */
function loadRoots(){
  var sel = document.getElementById("root");
  /* 服务端清单优先（会反映后台「移除根域名」）；
     只有跨域被拦或接口不可用，才退回 KNOWN_ROOTS，保证静态页永远可选 */
  var fallback = (typeof KNOWN_ROOTS !== "undefined" && KNOWN_ROOTS.length)
    ? KNOWN_ROOTS.slice() : [ROOT];
  function fill(list){
    list = (list && list.length) ? list.slice() : fallback.slice();
    if (list.indexOf(ROOT) < 0) list.unshift(ROOT);
    /* 被暂停申请的根域名不进下拉：不能被点击，也不会显示在列表里。 */
    var paused = window.__NOXC_PAUSED_ROOTS__ || [];
    var seen = {}, out = [];
    list.forEach(function(d){
      d = String(d).trim().toLowerCase().replace(/^\.+|\.+$/g,"");
      if (d && !seen[d] && paused.indexOf(d) < 0) { seen[d] = 1; out.push(d); }
    });
    sel.innerHTML = out.map(function(d){ return '<option value="'+d+'">.'+d+'</option>'; }).join("");
    /* 当前落地页后缀被暂停时自动落到主推域名（noxc.uk 优先），
       不让用户停在一个已经不能申请的后缀上。 */
    var primary = out.indexOf("noxc.uk") >= 0 ? "noxc.uk" : (out[0] || "");
    sel.value = out.indexOf(ROOT) >= 0 ? ROOT : (primary || ROOT);
  }
  fill(fallback);
  try {
    fetch(PANEL.replace(/\/$/,"") + "/api/config", { headers: { "Accept": "application/json" } })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(j){
        var d = j || {};
        var list = Array.isArray(d.rootDomains) && d.rootDomains.length
          ? d.rootDomains
          : (Array.isArray(d.roots) && d.roots.length ? d.roots
            : (d.rootDomain ? [d.rootDomain] : []));
        /* 按后缀暂停申请：先存名单再重绘下拉，保证 fill() 直接过滤掉它们。
           名单与 /api/config、注册页、首页同源。 */
        var pausedList = Array.isArray(d.pausedRoots)
          ? d.pausedRoots.map(function(x){ return String(x).trim().toLowerCase().replace(/\.+$/,''); })
          : [];
        window.__NOXC_PAUSED_ROOTS__ = pausedList;
        window.__NOXC_PRIMARY_ROOT__ = (function(){
          var open = (Array.isArray(d.rootDomains) ? d.rootDomains : [])
            .map(function(x){ return String(x).trim().toLowerCase().replace(/^\.+|\.+$/g,""); })
            .filter(function(x){ return x && pausedList.indexOf(x) < 0; });
          return open.indexOf("noxc.uk") >= 0 ? "noxc.uk" : (open[0] || "");
        })();
        /* 服务端确实给了清单才覆盖；空清单不覆盖，避免「有些域名没加载出来」 */
        if (list.length) fill(list);
        /* 按后缀暂停申请：当前落地页根域名被暂停时，注册入口直接禁用。
           所有入口最终都落到 /register，那里还有按钮硬锁；这里提前一步，
           不让用户白点一次。 */
        var rootPaused = !!d.applyPaused || pausedList.indexOf(String(ROOT).trim().toLowerCase()) >= 0;
        window.__NOXC_ROOT_PAUSED__ = rootPaused;
        document.querySelectorAll('[data-go="/register"]').forEach(function(a){
          a.style.pointerEvents = rootPaused ? 'none' : '';
          a.style.opacity = rootPaused ? '.5' : '';
          if (rootPaused) a.setAttribute('aria-disabled','true');
          else a.removeAttribute('aria-disabled');
        });
        /* 站点公告：与后缀清单共用同一次请求，不新增往返 */
        renderAnnouncement(d);
        /* 页脚备案号：后台「站点设置」可覆盖；管理员清空则隐藏。
           接口没给这个字段（跨域失败 / 旧后端）时保留首屏默认值 */
        var icp = document.getElementById("icpSlot");
        if (icp && typeof d.footerIcpHtml === "string") {
          var fh = d.footerIcpHtml;
          icp.innerHTML = fh;
          icp.style.display = fh ? "inline-flex" : "none";
        }
        /* 页脚联系方式：后台可覆盖；管理员清空则隐藏。接口没给该字段时保留首屏默认值 */
        var contact = document.getElementById("contactSlot");
        if (contact && typeof d.footerContactHtml === "string") {
          var ch = d.footerContactHtml;
          contact.innerHTML = ch;
          contact.style.display = ch ? "inline-flex" : "none";
        }
      })
      .catch(function(){});
  } catch(e){}
}

fillLinks();
/* 首屏先渲染默认备案号：跨域接口慢或不可用时，审核方打开页面就能看到 */
var DEFAULT_ICP_HTML = '<a href="https://icp.gov.moe/?keyword=20269429" target="_blank" rel="noopener noreferrer" data-no-i18n>萌ICP备20269429号</a>';
var DEFAULT_CONTACT_HTML = '<a href="https://t.me/+cTDEQy_0HqcxZDVl" target="_blank" rel="noopener noreferrer" data-no-i18n>Telegram</a>';
(function(){
  var el = document.getElementById("icpSlot");
  if (el) { el.innerHTML = DEFAULT_ICP_HTML; el.style.display = "inline-flex"; }
  var ct = document.getElementById("contactSlot");
  if (ct) { ct.innerHTML = DEFAULT_CONTACT_HTML; ct.style.display = "inline-flex"; }
})();
loadRoots();
var saved = "en";
try { saved = localStorage.getItem("td_root_lang") || "en"; } catch(e){}
apply(DICT[saved] ? saved : "en");
document.querySelectorAll("[data-lang]").forEach(function(b){
  b.addEventListener("click", function(){ apply(b.getAttribute("data-lang")); });
});
</script>

<!-- 切页过渡（Miku 遮罩 / 气泡 / 300ms 延后跳转）已移除：点链接立即跳，不再预热素材。 -->
${CLOUD_INLINE_SCRIPT}
</body>
</html>
`;
