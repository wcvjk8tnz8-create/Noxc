/**
 * 根域名静态落地页（meoy.top / v-1.top）· Tech / Aurora 视觉层
 *
 * 这两个页面是自包含 HTML（Worker 按 Host 直出，或 `npm run emit:root-pages`
 * 导出到任意静态托管），拿不到官网的 Vite 构建产物，所以单独内联一段 CSS。
 * 色值只在这里定义，官网那边统一放 design-system.css，两边口径一致：
 *   亮色 蓝 + 浅蓝 / 暗色 蓝 + 黑，加辉光、玻璃、细网格与云层背景板。
 *
 * 参考 Anime.js / React Bits / Uiverse / Aceternity UI / Showreel /
 * MotionSites / yunamo.com 的气质，不搬任何 DOM、类名或源码。
 * 零外部资源：不加载字体、图片、脚本库；WebGL 云由 cloudInline.ts 内联。
 */
export const techRootCss = String.raw`
/* ── Noxc · Tech (root domains) ───────────────────────────── */
:root{
  --tech-bg:#f2f6ff;--tech-grid:rgba(11,87,208,.055);
  --tech-glass:rgba(255,255,255,.74);--tech-glass-2:rgba(242,246,255,.86);
  --tech-line:rgba(11,87,208,.18);--tech-line-hi:rgba(11,87,208,.36);
  --tech-glow-a:rgba(11,87,208,.30);--tech-glow-b:rgba(56,182,255,.20);
  --tech-glow-c:rgba(56,232,255,.13);--tech-grad-a:#0b57d0;
  --tech-grad-b:#38b6ff;--tech-grad-c:#38e8ff;
  --tech-on-grad:#fff;--tech-ring:rgba(11,87,208,.30);
  --tech-sky-top:#1a55c0;--tech-sky-bottom:#86c8f7;--tech-cloud:#ffffff;
  --tech-cloud-cover:1;--tech-cloud-contrast:.34;--tech-cloud-count:6;--tech-cloud-speed:.85;
  --tech-fallback-1:rgba(255,255,255,.66);--tech-fallback-2:rgba(255,255,255,.48);
}
@media(prefers-color-scheme:dark){
  :root{
    --tech-bg:#05070d;--tech-grid:rgba(138,180,255,.055);
    --tech-glass:rgba(12,20,36,.66);--tech-glass-2:rgba(8,14,28,.80);
    --tech-line:rgba(140,190,255,.20);--tech-line-hi:rgba(140,190,255,.40);
    --tech-glow-a:rgba(47,125,255,.34);--tech-glow-b:rgba(56,232,255,.16);
    --tech-glow-c:rgba(138,180,255,.12);--tech-grad-a:#8ab4ff;
    --tech-grad-b:#38b6ff;--tech-grad-c:#38e8ff;
    --tech-on-grad:#03050a;--tech-ring:rgba(138,180,255,.40);
    --tech-sky-top:#01040b;--tech-sky-bottom:#08265c;--tech-cloud:#7ea9e8;
    --tech-cloud-cover:1;--tech-cloud-contrast:.34;--tech-cloud-count:6;--tech-cloud-speed:.7;
    --tech-fallback-1:rgba(126,169,232,.42);--tech-fallback-2:rgba(126,169,232,.28);
  }
}
html,body{
  background-color:var(--tech-bg);
  background-image:
    /* 常驻 CSS 云兜底：WebGL 不可用（或编译失败）时云仍然明显可见；
       WebGL 正常时不透明 canvas 会盖住这两团，不会重影。 */
    radial-gradient(46% 34% at 16% 74%,var(--tech-fallback-1),transparent 76%),
    radial-gradient(40% 30% at 70% 64%,var(--tech-fallback-2),transparent 78%),
    radial-gradient(38% 26% at 44% 30%,var(--tech-fallback-1),transparent 78%),
    radial-gradient(32% 22% at 86% 22%,var(--tech-fallback-2),transparent 78%),
    radial-gradient(64% 48% at 10% -10%,var(--tech-glow-a),transparent 72%),
    radial-gradient(52% 42% at 94% 4%,var(--tech-glow-b),transparent 74%),
    radial-gradient(70% 50% at 50% 108%,var(--tech-glow-c),transparent 76%),
    linear-gradient(var(--tech-grid) 1px,transparent 1px),
    linear-gradient(90deg,var(--tech-grid) 1px,transparent 1px);
  background-size:auto,auto,auto,auto,auto,auto,auto,46px 46px,46px 46px;
  background-attachment:fixed,fixed,fixed,fixed,fixed,fixed,fixed,fixed,fixed;
}
/* 云层背景板 canvas：铺满整屏、在内容之后，不透明且明显可见 */
#techCloudCanvas{
  position:fixed;inset:0;width:100%;height:100%;
  display:block!important;z-index:0;pointer-events:none;
}
.stage{position:relative;z-index:1}
.brand,.lang button,.checker,.pill,.icp-slot,.contact-slot{
  -webkit-backdrop-filter:blur(14px) saturate(1.2);
  backdrop-filter:blur(14px) saturate(1.2);
}
.checker{
  background:var(--tech-glass);
  border:1px solid var(--tech-line-hi);
  box-shadow:0 1px 0 var(--tech-line-hi),0 20px 60px var(--tech-glow-a),
             inset 0 1px 0 var(--tech-line);
}
.checker:hover{box-shadow:0 0 0 1px var(--tech-ring),0 26px 72px var(--tech-glow-a)}
.field input,.suffix select{color:var(--ink)}
.checker button.check{
  background:linear-gradient(120deg,var(--tech-grad-a),var(--tech-grad-b),var(--tech-grad-c),var(--tech-grad-a));
  background-size:260% 100%;color:var(--tech-on-grad);
  box-shadow:0 8px 26px var(--tech-glow-a);
  animation:techBtnSweep 5.2s linear infinite;
}
@keyframes techBtnSweep{from{background-position:0% 50%}to{background-position:200% 50%}}
h1 em{
  background:linear-gradient(100deg,var(--tech-grad-a),var(--tech-grad-b),var(--tech-grad-c));
  -webkit-background-clip:text;background-clip:text;
  -webkit-text-fill-color:transparent;
  filter:drop-shadow(0 4px 18px var(--tech-glow-a));
}
.brand i,.pill .dot{box-shadow:0 0 14px var(--tech-glow-b)}
.pill{border:1px solid var(--tech-line);background:var(--tech-glass);
  box-shadow:0 0 22px var(--tech-glow-c)}
.rise{animation:techRise .66s cubic-bezier(.2,0,0,1) both}
.rise:nth-of-type(1){animation-delay:0ms}
.rise:nth-of-type(2){animation-delay:90ms}
.rise:nth-of-type(3){animation-delay:180ms}
.rise:nth-of-type(4){animation-delay:270ms}
@keyframes techRise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){
  .rise,.checker button.check{animation:none!important;opacity:1!important;transform:none!important}
  .check:hover{transform:none}
}
`;
