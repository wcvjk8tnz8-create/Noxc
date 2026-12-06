/* ============================================================
   Cloud Shader —— 程序化云层背景板（WebGL，纯原生，零依赖 / 零请求）

   2026-12-06 复活并强化：
     · 之前被历史 CSS 三层 `display:none` 关掉（App.tsx 也停止调用），
       首页变成纯色底。现在作为**首页 Hero 背景板**重新挂上，且刻意
       保持高可见度 —— canvas 不透明、云与天空对比明显、占满 Hero。
     · 参数语义对齐 Aceternity UI 的 Cloud Shader（speed / count /
       cloudColor / skyTopColor / skyBottomColor），但**不复制其源码**：
       GLSL 是自己写的值噪声 + FBM 双层云，配色全部读 design-system.css
       的 --tech-* 令牌，明暗主题自动跟随。
     · 参考≠抄：只借「soft procedural clouds drift across the sky」这个
       效果和参数命名，不搬组件、不装 npm 包、不引外部资源。

   用法：mountCloudShader() 优先复用页面已有的 `#bg`（position:fixed /
        inset:0 / z-index:-1）作为**全屏背景板**，云铺满整个视口、贯穿所有
        section；没有 #bg 的老页面才回退扫描 .cloud-bg（局部背景板）。
        Home.tsx 的 Hero 保留 cloud-bg 类作为语义标记，但不再单独挂 canvas。
   降级：
     · 无 WebGL / 编译失败 → .cloud-fallback（CSS 天空渐变，仍可见）
     · prefers-reduced-motion 或 html[data-motion="paused"] → 只画一帧静态云，
       不循环 —— 「要有可见度」不依赖动效开关
     · 页面不可见时暂停 rAF
   ============================================================ */

export type CloudOptions = {
  /** 动画速度倍率（Aceternity: speed，默认 1） */
  speed?: number;
  /** 云层数量 1–6（Aceternity: count，默认 6），控制细节层强度 */
  count?: number;
  /** 云色（默认读 --tech-cloud 令牌） */
  cloudColor?: string;
  /** 天空顶色（默认读 --tech-sky-top 令牌） */
  skyTopColor?: string;
  /** 天空底色（默认读 --tech-sky-bottom 令牌） */
  skyBottomColor?: string;
  /** 云量 0–1，越高越密 */
  cover?: number;
  /** 边缘对比 0–1，越低云边越锐利、越显眼 */
  contrast?: number;
};

const VERT = [
  'attribute vec2 p;',
  'void main(){ gl_Position = vec4(p, 0.0, 1.0); }',
].join('\n');

/* 自己写的值噪声 FBM：5 层叠加做云的大形，再叠一层高频做绒边。
   与 Aceternity 的实现无任何代码关系，只是同类图形学手法。 */
const FRAG = [
  'precision highp float;',
  'uniform vec2  uRes;',
  'uniform float uTime;',
  'uniform vec3  uSkyTop;',
  'uniform vec3  uSkyBottom;',
  'uniform vec3  uCloud;',
  'uniform float uSpeed;',
  'uniform float uCover;',
  'uniform float uCount;',
  'uniform float uContrast;',

  'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
  'float noise(vec2 p){',
  '  vec2 i = floor(p), f = fract(p);',
  '  vec2 u = f*f*(3.0-2.0*f);',
  '  return mix(mix(hash(i), hash(i+vec2(1.0,0.0)), u.x),',
  '             mix(hash(i+vec2(0.0,1.0)), hash(i+vec2(1.0,1.0)), u.x), u.y);',
  '}',
  'float fbm(vec2 p){',
  '  float v = 0.0, a = 0.5;',
  '  for(int i=0;i<5;i++){ v += a*noise(p); p *= 2.02; a *= 0.5; }',
  '  return v;',
  '}',

  'void main(){',
  '  vec2 uv = gl_FragCoord.xy / uRes;',
  /* 宽高比校正：x 用「相对高度」的坐标，手机的窄高屏才不会把低频
     噪声拉成竖条纹（2026-12-06 390px 实拍发现）。 */
  '  float aspect = uRes.x / max(uRes.y, 1.0);',
  '  vec2 q = vec2(uv.x * aspect, uv.y) * 2.2;',
  '  vec3 sky = mix(uSkyBottom, uSkyTop, pow(uv.y, 0.85));',
  '  float t = uTime * uSpeed;',
  /* 两层云做视差：远处慢、近处快；uCount 控制第二层细节强度（1–6） */
  '  float layers = clamp(uCount, 1.0, 6.0) / 6.0;',
  '  float c1 = fbm(q * 1.6 + vec2(t * 0.06, t * 0.012));',
  '  float c2 = fbm(q * (2.2 + layers * 1.4) + vec2(-t * 0.035, t * 0.02) + 7.3);',
  '  float c  = c1 * 0.70 + c2 * (0.26 + layers * 0.18);',
  /* 收紧阈值 + 提高 cover：云不再若隐若现，而是清晰成片 */
  /* 2026-12-06 二次收口：用户要「有可见度 + 布满整个背景」。
     阈值整体下移让云成片、顶部不再衰减到 0.52、受光更亮、暗角更轻。 */
  '  float lo = 0.32 + uContrast * 0.05;',
  '  float hi = 0.66 + uContrast * 0.12;',
  '  float d  = smoothstep(lo, hi, c);',
  '  d *= mix(0.86, 1.0, 1.0 - uv.y);',
  '  d = clamp(d * uCover, 0.0, 1.0);',
  /* 受光：底部偏灰、顶部更亮；再叠一道云边高光，边界更立体 */
  '  vec3 litHi = min(uCloud * 1.12, vec3(1.0));',
  '  vec3 lit = mix(uCloud * 0.86, litHi, smoothstep(0.42, 0.90, c1 + 0.18));',
  '  float rim = smoothstep(lo, lo + 0.09, c) - smoothstep(hi - 0.09, hi, c);',
  '  lit += vec3(clamp(rim, 0.0, 1.0)) * 0.12;',
  '  vec3 col = mix(sky, lit, d);',
  '  float vig = smoothstep(1.25, 0.35, length((uv - 0.5) * vec2(1.15, 1.0)));',
  '  col *= mix(0.97, 1.0, vig);',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
].join('\n');

function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex || '').trim();
  /* 支持 CSS 变量解析后的 #rgb / #rrggbb，也兼容 rgb() 回退 */
  const rgb = h.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  h = h.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (!isFinite(n)) return [0.66, 0.78, 0.98];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** 从 design-system.css 的 --tech-* 令牌取配色：色值不在 JS 里硬编码 */
function palette(opt: CloudOptions) {
  let v = (name: string, fallback: string) => fallback;
  try {
    const cs = getComputedStyle(document.documentElement);
    v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  } catch { /* jsdom / 无 getComputedStyle：用内置兜底 */ }
  return {
    top: opt.skyTopColor || v('--tech-sky-top', '#2b6fd6'),
    bottom: opt.skyBottomColor || v('--tech-sky-bottom', '#a9d8ff'),
    cloud: opt.cloudColor || v('--tech-cloud', '#ffffff'),
    /* esbuild 不允许 ?? 与 || 直接混用，右侧必须加括号。
       兜底值与 design-system.css 的令牌保持一致（cover 1 / contrast .34）。 */
    cover: opt.cover ?? (Number(v('--tech-cloud-cover', '1')) || 1),
    contrast: opt.contrast ?? (Number(v('--tech-cloud-contrast', '0.34')) || 0.34),
    count: opt.count ?? (Number(v('--tech-cloud-count', '6')) || 6),
    speed: opt.speed ?? (Number(v('--tech-cloud-speed', '0.85')) || 0.85),
  };
}

function isMotionPaused(): boolean {
  try {
    if (document.documentElement.dataset.motion === 'paused') return true;
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

/** 在指定元素里挂载云层背景；返回 stop 函数 */
export function mountCloud(el: HTMLElement, opt: CloudOptions = {}): () => void {
  if (!el) return () => {};
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  const cvs = document.createElement('canvas');
  cvs.setAttribute('aria-hidden', 'true');
  cvs.dataset.cloudCanvas = '1';
  cvs.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  el.appendChild(cvs);

  let gl: WebGLRenderingContext | null = null;
  try {
    gl = (cvs.getContext('webgl', { antialias: false, alpha: false, depth: false })
      || cvs.getContext('experimental-webgl', { antialias: false, alpha: false, depth: false })) as WebGLRenderingContext | null;
  } catch { /* 安全策略禁用 WebGL */ }
  if (!gl) { el.classList.add('cloud-fallback'); return () => {}; }

  const ctx = gl;
  function compile(type: number, src: string) {
    const s = ctx.createShader(type);
    if (!s) return null;
    ctx.shaderSource(s, src); ctx.compileShader(s);
    if (!ctx.getShaderParameter(s, ctx.COMPILE_STATUS)) { ctx.deleteShader(s); return null; }
    return s;
  }
  const vs = compile(ctx.VERTEX_SHADER, VERT);
  const fs = compile(ctx.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) { el.classList.add('cloud-fallback'); return () => {}; }
  const prog = ctx.createProgram();
  if (!prog) { el.classList.add('cloud-fallback'); return () => {}; }
  ctx.attachShader(prog, vs); ctx.attachShader(prog, fs); ctx.linkProgram(prog);
  if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
    el.classList.add('cloud-fallback'); return () => {};
  }
  ctx.useProgram(prog);

  const buf = ctx.createBuffer();
  ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
  ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), ctx.STATIC_DRAW);
  const loc = ctx.getAttribLocation(prog, 'p');
  ctx.enableVertexAttribArray(loc);
  ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);

  const U = {
    res: ctx.getUniformLocation(prog, 'uRes'),
    time: ctx.getUniformLocation(prog, 'uTime'),
    top: ctx.getUniformLocation(prog, 'uSkyTop'),
    bottom: ctx.getUniformLocation(prog, 'uSkyBottom'),
    cloud: ctx.getUniformLocation(prog, 'uCloud'),
    speed: ctx.getUniformLocation(prog, 'uSpeed'),
    cover: ctx.getUniformLocation(prog, 'uCover'),
    count: ctx.getUniformLocation(prog, 'uCount'),
    contrast: ctx.getUniformLocation(prog, 'uContrast'),
  };

  let pal = palette(opt);
  function applyPalette() {
    pal = palette(opt);
    ctx.uniform3fv(U.top, hexToRgb(pal.top));
    ctx.uniform3fv(U.bottom, hexToRgb(pal.bottom));
    ctx.uniform3fv(U.cloud, hexToRgb(pal.cloud));
    ctx.uniform1f(U.cover, pal.cover);
    ctx.uniform1f(U.count, pal.count);
    ctx.uniform1f(U.speed, pal.speed);
    ctx.uniform1f(U.contrast, pal.contrast);
  }
  applyPalette();

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);   // 限制 DPR，移动端省性能
    const w = Math.max(1, Math.round(el.clientWidth * dpr));
    const h = Math.max(1, Math.round(el.clientHeight * dpr));
    if (cvs.width !== w || cvs.height !== h) {
      cvs.width = w; cvs.height = h;
      ctx.viewport(0, 0, w, h);
      ctx.uniform2f(U.res, w, h);
    }
  }

  let raf = 0;
  const start = performance.now();
  let visible = true;
  let stopped = false;
  let frozen = false;   // 暂停动效时冻结时间，但保留一帧清晰云图

  function draw(now: number) {
    resize();
    ctx.uniform1f(U.time, frozen ? 0 : (now - start) / 1000);
    ctx.drawArrays(ctx.TRIANGLES, 0, 3);
  }
  function frame(now: number) {
    if (stopped) return;
    if (visible) draw(now);
    raf = requestAnimationFrame(frame);
  }
  function syncMotion() {
    const pause = isMotionPaused();
    if (pause === frozen) return;
    frozen = pause;
    cancelAnimationFrame(raf);
    if (frozen) draw(0);                       // 静态一帧，云仍然清晰可见
    else raf = requestAnimationFrame(frame);
  }

  resize();
  syncMotion();
  if (!frozen) raf = requestAnimationFrame(frame);

  function onVis() { visible = !document.hidden; }
  document.addEventListener('visibilitychange', onVis);
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(resize); ro.observe(el); }
  window.addEventListener('resize', resize);

  /* 主题 / 动效开关变化时重取配色或切换冻结态 */
  let mo: MutationObserver | null = null;
  if (typeof MutationObserver === 'function') {
    mo = new MutationObserver(() => {
      applyPalette();
      syncMotion();
      if (frozen) draw(0);
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-motion', 'class'],
    });
  }

  return function stop() {
    stopped = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('resize', resize);
    if (ro) ro.disconnect();
    if (mo) mo.disconnect();
  };
}

/** 自动挂载：优先把云铺到全屏 `#bg` 背景板；返回统一 stop
 *
 *  之前只挂 Hero 内的 .cloud-bg，云只占首屏上半块。用户 2026-12-06 明确
 *  要「布满整个背景」，改为复用 #bg（首页已有，fixed / inset:0 / z-index:-1），
 *  一个 canvas 覆盖整个视口，滚动时始终铺满，所有 section 都透得到云。
 *  没有 #bg 的老页面才回退到局部 .cloud-bg，避免白屏。 */
export function mountCloudShader(): () => void {
  const stops: Array<() => void> = [];
  function boot() {
    const bg = document.getElementById('bg') as HTMLElement | null;
    if (bg) {
      if (bg.dataset.cloudReady !== '1') {
        bg.dataset.cloudReady = '1';
        bg.classList.add('tech-cloud-backdrop');
        stops.push(mountCloud(bg, {
          speed: parseFloat(bg.dataset.cloudSpeed || '') || undefined,
          count: parseFloat(bg.dataset.cloudCount || '') || undefined,
        }));
      }
      return;   /* 已有全屏背板，绝不在 Hero 里再挂第二个 rAF */
    }
    const nodes = document.querySelectorAll<HTMLElement>('.cloud-bg');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.dataset.cloudReady === '1') continue;
      el.dataset.cloudReady = '1';
      stops.push(mountCloud(el, {
        speed: parseFloat(el.dataset.cloudSpeed || '') || undefined,
        count: parseFloat(el.dataset.cloudCount || '') || undefined,
        cloudColor: el.dataset.cloudColor || undefined,
        skyTopColor: el.dataset.cloudTop || undefined,
        skyBottomColor: el.dataset.cloudBottom || undefined,
      }));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
  const timer = setTimeout(boot, 400);
  try { (window as any).MeoyCloud = { mount: mountCloud, boot }; } catch { /* 非浏览器环境 */ }
  return () => {
    clearTimeout(timer);
    for (const s of stops) s();
  };
}
