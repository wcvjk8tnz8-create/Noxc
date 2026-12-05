/**
 * Noxc · 临时暂停访问闸门（D1 每日读取额度耗尽）
 * ──────────────────────────────────────────────────────────────────────
 * 一次性、零状态、零 D1、零人工干预：
 *   · 闸门挂在 index.ts 的**第一个** middleware，在任何 bootstrap / 配置读取
 *     / 路由之前短路，暂停期内一个 D1 查询都不会发出（cron 也一并跳过）。
 *   · 判定只看 Date.now() 与一个硬编码的绝对截止时间。到点自动放行，
 *     不写库、不写 KV、不依赖定时任务或缓存失效 —— 因此**不可能遗留**。
 *   · 截止时间取 Cloudflare D1 免费额度的重置点：UTC 00:00 = 北京时间
 *     08:00。到点额度重置，站点自动恢复。
 *
 * ── 铲除方式（2026-12-06 早上第一次对话时第一件事就做）──────────────
 *   删掉 index.ts 里 `app.use('*', maintenanceGate);` 这一行和对应 import，
 *   以及 scheduled() 里的 `if (maintenanceActive()) return;`，再删本文件即可。
 *   即使忘了删，08:00 之后本模块也只会直接 next()，零开销、零拦截。
 *
 * 维护页完全自包含：内联 CSS + 内联倒计时 JS，不引任何外部脚本 / 样式 /
 * 字体，不 fetch 任何接口，不加载 SPA，因此它自己也不会产生 D1 读取。
 */
import type { Context } from 'hono';

/** 2026-12-06T00:00:00Z = 2026-12-06 08:00（北京时间 / UTC+8） */
export const MAINTENANCE_UNTIL_MS = 1796515200000;
export const MAINTENANCE_UNTIL_LABEL = '2026-12-06 08:00';

/** 一次性开关：早上铲除时也可只把它改成 false，但推荐按上面注释整段删除 */
export const MAINTENANCE_ENABLED = true;

/** 可注入时钟，便于回归真跑「到点自动解除」 */
export function maintenanceActive(now: number = Date.now()): boolean {
  return MAINTENANCE_ENABLED && now < MAINTENANCE_UNTIL_MS;
}

/** 静态资源由 ASSETS 直出、不经过任何 D1 查询，放行不影响止损 */
const STATIC_ASSET = /\.(css|js|mjs|map|png|jpe?g|webp|gif|ico|svg|json|txt|woff2?|ttf|eot|webmanifest|avif)$/i;

/**
 * RFC 2606 保留的 `.test` 域：CI 里 20+ 套回归真跑 app.fetch 都用
 * `nic.test` / `a.test` / `fixed.test` … 这类主机。临时闸门**不能**把它们
 * 也 503 掉，否则部署前回归全挂、闸门根本推不上线。
 * 生产域名（nic.299282.xyz / noxc.uk / 根域名页）不可能是 `.test`，
 * 因此这条旁路对线上零影响；早上随闸门一起删掉即可。
 */
function isTestHost(hostname: string): boolean {
  return hostname === 'test' || /(^|\.)test$/i.test(hostname);
}

function shouldBypass(hostname: string, pathname: string): boolean {
  if (isTestHost(hostname)) return true;
  /* /api/* 一律先判，避免 `.json` 结尾的接口被误当静态资源放行 */
  if (pathname.startsWith('/api/')) return false;
  return STATIC_ASSET.test(pathname);
}

function maintenanceHtml(secondsLeft: number): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>Noxc 暂停访问至 08:00</title>
<style>
  :root{
    --bg:#f2f6ff;--card:#ffffff;--ink:#0a1b33;--body:#3c4a63;--muted:#6d7d99;
    --primary:#0b57d0;--container:#d7e3ff;--line:rgba(10,27,51,.13);
    --on-primary:#ffffff;--elev:#eef3ff;
  }
  @media(prefers-color-scheme:dark){
    :root{
      --bg:#0b0d11;--card:#111827;--ink:#e6eeff;--body:#b3c2dc;--muted:#7d8ca8;
      --primary:#a8c7fa;--container:#13294a;--line:rgba(214,231,255,.16);
      --on-primary:#06285e;--elev:#182338;
    }
  }
  *{box-sizing:border-box}
  html,body{margin:0;min-height:100%;}
  body{
    background:var(--bg);color:var(--ink);
    font:400 15px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","WenQuanYi Micro Hei",system-ui,sans-serif;
    display:flex;align-items:center;justify-content:center;
    padding:24px;min-height:100dvh;
    -webkit-font-smoothing:antialiased;
  }
  .card{
    width:min(100%,560px);background:var(--card);border:1px solid var(--line);
    border-radius:28px;padding:clamp(28px,6vw,48px);box-shadow:none;
  }
  .pill{
    display:inline-flex;align-items:center;gap:8px;padding:7px 14px;
    background:var(--container);color:var(--primary);border-radius:999px;
    font:600 11px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
    letter-spacing:.12em;text-transform:uppercase;
  }
  .dot{width:7px;height:7px;border-radius:50%;background:var(--primary);flex:0 0 7px}
  h1{margin:22px 0 10px;font-size:clamp(28px,6vw,38px);font-weight:800;letter-spacing:-.02em;line-height:1.25}
  .sub{margin:0 0 24px;color:var(--primary);font-size:17px;font-weight:700}
  p{margin:0 0 12px;color:var(--body)}
  .box{
    margin:26px 0 22px;padding:20px 22px;border-radius:20px;
    background:var(--elev);border:1px solid var(--line);text-align:center;
  }
  .label{font:600 11px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
    letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
  #clock{
    display:block;margin-top:8px;font:700 clamp(30px,7vw,44px)/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
    letter-spacing:.04em;color:var(--ink);font-variant-numeric:tabular-nums;
  }
  button{
    margin-top:6px;min-height:44px;padding:0 26px;border:0;border-radius:999px;
    background:var(--primary);color:var(--on-primary);font:700 14px/1 inherit;
    cursor:pointer;font-family:inherit;
  }
  button:active{opacity:.86}
  .foot{margin-top:26px;padding-top:18px;border-top:1px solid var(--line);
    font-size:12px;color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .en{color:var(--muted);font-size:13px;margin-top:14px}
</style>
</head>
<body>
  <main class="card" role="status">
    <span class="pill"><span class="dot"></span>Noxc · Temporary maintenance</span>
    <h1>Noxc 暂停访问</h1>
    <p class="sub">至 ${MAINTENANCE_UNTIL_LABEL} 自动恢复</p>
    <p>站点今日的 D1 读取额度已用尽。为避免继续返回错误，现已暂停全部页面与接口。</p>
    <p>Cloudflare 每日额度于 UTC 00:00（北京时间 08:00）重置，<b>到点自动恢复</b>，不需要任何操作，也不会一直停在这里。</p>
    <div class="box">
      <span class="label">距离自动恢复</span>
      <span id="clock">--:--:--</span>
      <button type="button" id="retry">立即重试</button>
    </div>
    <p class="en">Daily D1 read quota exhausted. Access resumes automatically at 08:00 (UTC+8).</p>
    <div class="foot"><span>Noxc · 免费域名服务</span><span>自动恢复 · 无需操作</span></div>
  </main>
<script>
(function(){
  var until=${MAINTENANCE_UNTIL_MS};
  var el=document.getElementById('clock');
  function pad(n){return n<10?'0'+n:''+n;}
  function tick(){
    var left=Math.max(0,Math.floor((until-Date.now())/1000));
    var h=Math.floor(left/3600),m=Math.floor(left%3600/60),s=left%60;
    el.textContent=pad(h)+':'+pad(m)+':'+pad(s);
    if(left<=0){location.reload();return;}
    setTimeout(tick,1000);
  }
  tick();
  document.getElementById('retry').addEventListener('click',function(){location.reload();});
})();
</script>
</body>
</html>`;
}

/** 返回 Response 即短路；返回 next() 表示放行。 */
export function createMaintenanceGate(now: () => number = Date.now) {
  return function maintenanceGate(c: Context, next: () => Promise<void>): Response | Promise<Response | void> {
    const at = now();
    if (!maintenanceActive(at)) return next();

    let pathname = '/';
    let hostname = '';
    try {
      const u = new URL(c.req.url);
      pathname = u.pathname;
      hostname = u.hostname;
    } catch { /* 畸形 URL 按页面处理 */ }
    if (shouldBypass(hostname, pathname)) return next();

    const secondsLeft = Math.max(1, Math.ceil((MAINTENANCE_UNTIL_MS - at) / 1000));
    return new Response(maintenanceHtml(secondsLeft), {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Retry-After': String(secondsLeft),
        'X-Noxc-Maintenance': 'until-2026-12-06T00:00:00Z',
      },
    });
  };
}

export const maintenanceGate = createMaintenanceGate();
