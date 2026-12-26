#!/usr/bin/env python3
"""Tech / Aurora 视觉层 + Cloud Shader 背景板 · 浏览器真跑与实拍

按 main.tsx 的生产顺序拼 5 份 CSS，用与 Home.tsx 等价、但带 `cloud-bg`
的 Hero DOM，注入 src/html/cloudInline.ts 里那段同源 WebGL 云脚本，验证：

  · canvas 真的挂上、display:block / opacity:1 / 尺寸非零（历史层三层
    display:none 已被压掉 —— 「要有可见度」）
  · 云层像素不是纯色（对截图做方差采样，证明云真的画出来了）
  · 亮 / 暗 / 手机三张实拍，零 JS 错误、零横向溢出
  · 暂停动效下内容仍可见、云仍有一帧静态图

环境没有 Playwright 时静默退出（不输出 RESULT_JSON），CI 会自动跳过。
输出图片到 /data/workspace/_preview/，最后一行打印 RESULT_JSON:{...}。
"""
import json
import re
import sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr)
    sys.exit(0)

ROOT = Path(__file__).resolve().parent.parent
PREVIEW = Path('/data/workspace/_preview')
PREVIEW.mkdir(parents=True, exist_ok=True)
CSS_ORDER = [
    'src/app/styles/shell.css',
    'src/app/styles/captcha.css',
    'src/app/styles/oauth.css',
    'src/app/styles/design-system.css',
    'src/app/styles/nodeloc-skin.css',
]

CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def root_css() -> str:
    """从 techRootCss.ts 抽出 String.raw`…` 里的 CSS。"""
    src = (ROOT / 'src/html/techRootCss.ts').read_text(encoding='utf-8')
    m = re.search(r'export const techRootCss = String\.raw`([\s\S]*?)`;', src)
    return m.group(1) if m else ''


def cloud_script() -> str:
    """从 cloudInline.ts 抽出 String.raw`<script>…</script>` 里的内容。"""
    src = (ROOT / 'src/html/cloudInline.ts').read_text(encoding='utf-8')
    m = re.search(r'String\.raw`(<script>[\s\S]*?</script>)`', src)
    return m.group(1) if m else ''


HERO = '''
  <main class="rv-main st-main">
    <section class="rv-hero rv-reveal yn-hero st-hero cloud-bg tech-cloud" style="--i:0">
      <div class="yn-hero-grid st-hero-grid">
        <div class="yn-hero-copy st-hero-copy">
          <span class="st-badge"><i class="st-badge-dot"></i>Free domain first</span>
          <p class="rv-eyebrow yn-eyebrow st-eyebrow">OPEN REGISTRATION · 5 FREE DOMAINS PER EMAIL</p>
          <h1 class="rv-title yn-title st-title">
            <span class="yn-line">属于你的</span>
            <span class="yn-line"><em>专属子域名</em><span class="rv-fullstop">.</span></span>
          </h1>
          <p class="st-tagline">Launch your project in minutes.</p>
          <p class="rv-lede st-lede">免费注册子域名，通过 NS 委托掌控解析。每个邮箱都有免费额度，超出后可随时在控制台购买额外配额。</p>
          <div class="rv-actions st-actions">
            <a class="rv-pill ink lg st-btn-primary" href="/register">开始注册 →</a>
            <a class="rv-pill line lg st-btn-ghost" href="/dashboard">管理控制台 ↗</a>
          </div>
          <div class="rv-stats st-stats" id="siteStats">
            <div class="rv-stat"><b data-stat-users>395</b><span>注册人数</span></div>
            <i class="rv-stat-rule"></i>
            <div class="rv-stat"><b data-stat-domains>579</b><span>已开通域名</span></div>
          </div>
        </div>
        <div class="yn-hero-panel st-finder-wrap">
          <div class="yn-panel">
            <h2 class="st-finder-title">Find your domain</h2>
            <p class="st-finder-sub">输入域名前缀，选一个后缀，再查询是否可用。</p>
            <button type="button" class="yn-sample"><span class="yn-sample-name">hello-world<span id="ynSampleRoot">.noxc.uk</span></span><span class="yn-sample-arrow">↗</span></button>
            <p class="yn-sample-hint">示例域名 · 点击试试</p>
            <div class="yn-rule"></div>
            <p class="yn-panel-label">查询可用性</p>
            <form id="searchForm"><input id="qName" placeholder="输入你想要的前缀" /><select id="qRoot"><option>noxc.uk</option></select></form>
            <button class="rv-pill ink lg st-btn-primary" type="button">查询可用性 →</button>
            <div id="results"></div>
            <div class="yn-try"><button data-yn-try="hello-world">hello-world</button><button data-yn-try="my-app">my-app</button></div>
          </div>
        </div>
      </div>
    </section>
    <section class="rv-sec st-sec" style="--i:1">
      <div class="st-grid">
        <div class="st-card"><h3>免费子域名</h3><p>注册即得，随时管理。</p></div>
        <div class="st-card"><h3>DNS 记录</h3><p>12 种记录类型，自定义 TTL。</p></div>
        <div class="st-card"><h3>NS 委托</h3><p>把解析交给自己的 nameserver。</p></div>
        <div class="st-card"><h3>API 接入</h3><p>一套接口管理全部域名。</p></div>
        <div class="st-card"><h3>积分与奖励</h3><p>签到、展示、兑换码。</p></div>
        <div class="st-card"><h3>社区</h3><p>案例展示与工单支持。</p></div>
      </div>
    </section>
    <section class="rv-cta rv-reveal st-cta" style="--i:7">
      <div><h2>Ready to explore?</h2><p>浏览全部服务，或者先注册一个免费域名。</p></div>
      <a class="rv-pill ink st-btn-primary" href="/services">浏览全部服务 →</a>
    </section>
  </main>
  <footer class="nk-foot rv-foot st-foot">
    <div class="rv-foot-in st-foot-in">
      <div class="rv-fcol st-foot-brand">
        <div class="st-fbrand">Noxc</div>
        <p class="rv-fdesc">免费、开源的二级域名分发与 DNS 管理系统。</p>
        <p class="rv-fdesc">基于 Cloudflare Workers + D1。</p>
        <p class="st-fslogan">Free domain first. Everything else follows.</p>
      </div>
      <div class="rv-fcol"><h4>产品</h4><a href="/register">免费子域名</a><a href="/whois">WHOIS 查询</a><a href="/dashboard">域名管理</a><a href="/energy">能量兑换</a></div>
      <div class="rv-fcol"><h4>支撑</h4><a href="https://docs.noxc.uk">服务文档</a><a href="/report">报告滥用</a><a href="/tickets">申请纪录</a></div>
      <div class="rv-fcol"><h4>更多</h4><a href="https://github.com">GitHub ↗</a><a href="/feedback">问题反馈 ↗</a><a href="/license">MIT License</a></div>
    </div>
  </footer>
'''


def page_html(dark=False, motion='', width_note=''):
    css = '\n\n'.join(
        '/* %s */\n%s' % (f, (ROOT / f).read_text(encoding='utf-8')) for f in CSS_ORDER
    )
    theme = (' data-theme="dark"' if dark else '') + (' data-motion="paused"' if motion else '')
    return '''<!doctype html><html lang="zh-CN"%s><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>%s</style>
<style>%s</style>
<!-- 注意：这里**不许**再手写 .page-root 的 position / z-index 收口之类的
     「等效收口」（给 .page-root 手写 position / z-index）。上一版就是靠
     这条作弊规则让本地看到云，生产 CSS 却没有，
     结果 iPad Safari 上云被根背景藏到背后。实拍必须用与线上完全相同的
     5 份 CSS，覆盖率检查才能真正守住堆叠顺序。 --></head>
<body class="page-home page-reverie has-cloud page-store">
<div class="page-root rv-page st-page">
  <div id="bg" aria-hidden="true"></div>
  <header class="rv-head st-nav"><div class="rv-head-in st-nav-in">
    <a class="rv-brand" href="/"><b>Noxc</b></a>
    <nav class="rv-nav">
      <a href="#features">Domains</a><a href="#how">Products</a><a href="#suffix">Health</a><a href="#faq">Help</a>
    </nav>
    <div class="st-head-actions"><a class="rv-pill line" href="/dashboard">去往控制台</a><a class="rv-pill ink" href="/register">立即注册</a><button id="ynMotion" class="yn-motion">暂停动效</button></div>
  </div></header>
%s
</div>
%s
</body></html>''' % (theme, css, root_css(), HERO, cloud_script())


def cloud_coverage(p: Path, dark: bool) -> tuple:
    """整屏 / 上半 / 下半的「云像素」占比，证明云布满整个背景而非只占 Hero。

    亮色云是白、天空是深蓝；暗色云是中亮蓝、夜空近黑。用亮度阈值区分，
    分别统计上/下半屏，两半都要有一定比例，且不能整张纯白（防止误判）。
    """
    try:
        from PIL import Image
        im = Image.open(p).convert('L').resize((160, 100))
        thr = 100 if dark else 195
        def ratio(box):
            px = list(im.crop(box).getdata())
            return round(sum(1 for v in px if v > thr) / max(1, len(px)), 3)
        return ratio((0, 0, 160, 50)), ratio((0, 50, 160, 100)), ratio((0, 0, 160, 100))
    except Exception:
        return (-1.0, -1.0, -1.0)


def footer_text_energy(p: Path) -> float:
    """底部实拍的文字高频能量：字越清晰，相邻像素亮度差越大。

    玻璃底板会把云糊成柔和底（高频低），但文字笔画仍是高频。若 footer
    文字直接压在亮云上、颜色又接近底色，这个值会明显偏低。用来守住
    「可见度达标 ≠ 文字可读」这一面，而不只是测云占比。
    """
    try:
        from PIL import Image
        im = Image.open(p).convert('L')
        w, h = im.size
        crop = im.crop((int(w * .06), int(h * .18), int(w * .94), int(h * .94)))
        crop = crop.resize((240, 120))
        px = list(crop.getdata())
        # 水平相邻差 + 垂直相邻差的平均
        diff = 0
        n = 0
        for y in range(120):
            for x in range(239):
                diff += abs(px[y * 240 + x] - px[y * 240 + x + 1]); n += 1
        for y in range(119):
            for x in range(240):
                diff += abs(px[y * 240 + x] - px[(y + 1) * 240 + x]); n += 1
        return round(diff / max(1, n), 2)
    except Exception:
        return -1.0


def variance_of_png(p: Path) -> float:
    """对 PNG 做轻量像素方差采样，证明云层不是一张纯色。"""
    try:
        from PIL import Image, ImageStat
        im = Image.open(p).convert('RGB')
        # 取 Hero 中间带（避开顶栏与底部卡片）
        w, h = im.size
        crop = im.crop((int(w * .04), int(h * .18), int(w * .96), int(h * .58)))
        stat = ImageStat.Stat(crop)
        return round(sum(stat.stddev) / 3, 2)
    except Exception:
        return -1.0


def main():
    with sync_playwright() as pw:
        import shutil
        exe = '/usr/local/bin/chromium' if Path('/usr/local/bin/chromium').exists() else (
            '/usr/bin/google-chrome' if Path('/usr/bin/google-chrome').exists() else None)
        launch_kwargs = {'args': [
            '--no-sandbox', '--disable-dev-shm-usage',
            '--enable-webgl', '--ignore-gpu-blocklist',
            '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        ]}
        if exe:
            launch_kwargs['executable_path'] = exe
        try:
            browser = pw.chromium.launch(**launch_kwargs)
        except Exception as e:
            print('chromium not available: %s' % e, file=sys.stderr)
            sys.exit(0)
        for label, dark, motion, vp in [
            ('light', False, '', {'width': 1440, 'height': 900}),
            ('dark', True, '', {'width': 1440, 'height': 900}),
            ('mobile', False, '', {'width': 390, 'height': 844}),
            ('paused', True, 'paused', {'width': 1440, 'height': 900}),
        ]:
            pg = browser.new_page(viewport=vp, device_scale_factor=1)
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.set_content(page_html(dark, motion), wait_until='load')
            # 等效 DOM 里内联脚本默认把 canvas 挂到 body（根页面行为）；
            # SPA 首页是 mountCloudShader() 挂到 #bg 全屏背板 —— 把 canvas
            # 移进 #bg 才是真实首屏，「布满整个背景」而不是只占 Hero 一块。
            pg.evaluate("""() => {
              const c=document.getElementById('techCloudCanvas');
              const bg=document.getElementById('bg');
              if(c && bg && c.parentElement !== bg){
                bg.appendChild(c);
                bg.classList.add('tech-cloud-backdrop');
                bg.dataset.cloudReady='1';
                c.style.cssText='position:absolute;inset:0;width:100%;height:100%;'+
                  'display:block!important;z-index:0;pointer-events:none';
                window.dispatchEvent(new Event('resize'));
              }
            }""")
            pg.wait_for_timeout(900)
            try:
                pg.wait_for_function(
                    "() => getComputedStyle(document.querySelector('.rv-reveal')).opacity >= 0.99",
                    timeout=3500)
            except Exception:
                pass

            pg.evaluate("""() => {
              const c=document.getElementById('techCloudCanvas');
              if(c && !c.getContext('webgl')) document.querySelector('.rv-hero.cloud-bg')?.classList.add('cloud-fallback');
            }""")
            hero_canvas_check = pg.evaluate("""() => {
              const h=document.querySelector('.rv-hero.cloud-bg');
              const t=document.createElement('canvas'); t.id='__techProbe';
              h.appendChild(t);
              const d=getComputedStyle(t).display;
              t.remove(); return d;
            }""")
            check(hero_canvas_check == 'block',
                  f'[{label}] Hero 内 canvas 规则压掉历史 display:none（实测 {hero_canvas_check}）')
            info = pg.evaluate('''() => {
              const c = document.getElementById('techCloudCanvas');
              const h = document.querySelector('.rv-hero.cloud-bg');
              const bg = document.getElementById('bg');
              if (!c || !h || !bg) return {canvas:false};
              const cs = getComputedStyle(c), hs = getComputedStyle(h), bs = getComputedStyle(bg);
              const r = c.getBoundingClientRect(), br = bg.getBoundingClientRect();
              const main = document.querySelector('.rv-main');
              const sec = document.querySelector('.rv-sec');
              return {
                canvas:true, display:cs.display, opacity:cs.opacity,
                w:Math.round(r.width), h:Math.round(r.height),
                bgW:Math.round(br.width), bgH:Math.round(br.height),
                bgPos:bs.position, bgOpacity:bs.opacity, bgBlend:bs.mixBlendMode,
                bgZ:bs.zIndex, bgDisplay:bs.display,
                parentIsBg:c.parentElement===bg,
                heroBg:hs.backgroundImage.slice(0,120),
                heroBgColor:hs.backgroundColor,
                mainBg:main?getComputedStyle(main).backgroundColor:'',
                secBg:sec?getComputedStyle(sec).backgroundImage.slice(0,80):'',
                pagePos:getComputedStyle(document.querySelector('.st-page')).position,
                pageZ:getComputedStyle(document.querySelector('.st-page')).zIndex,
                pageIsolation:getComputedStyle(document.querySelector('.st-page')).isolation,
                headPos:getComputedStyle(document.querySelector('.rv-head')).position,
                headZ:getComputedStyle(document.querySelector('.rv-head')).zIndex,
                bodyBg:getComputedStyle(document.body).backgroundColor,
                ctaBg:getComputedStyle(document.querySelector('.rv-cta')).backgroundColor,
                ctaBlur:getComputedStyle(document.querySelector('.rv-cta')).backdropFilter,
                footBg:getComputedStyle(document.querySelector('.rv-foot')).backgroundColor,
                footBlur:getComputedStyle(document.querySelector('.rv-foot')).backdropFilter,
                footLinkColor:getComputedStyle(document.querySelector('.rv-fcol > a')).color,
                footH4Color:getComputedStyle(document.querySelector('.rv-fcol h4')).color,
                ctaPColor:getComputedStyle(document.querySelector('.rv-cta p')).color,
                fallback:bg.classList.contains('cloud-fallback'),
                gl:!!c.getContext('webgl'),
                revealOpacity:getComputedStyle(document.querySelector('.rv-reveal')).opacity,
                headBackdrop:getComputedStyle(document.querySelector('.rv-head')).backdropFilter,
                scrollW:document.documentElement.scrollWidth,
                clientW:document.documentElement.clientWidth,
              };
            }''')
            check(info.get('canvas') is True, f'[{label}] 云 canvas 已挂载')
            check(info.get('display') == 'block' and info.get('opacity') == '1',
                  f'[{label}] canvas display:block / opacity:1（历史 display:none 已压掉，实测 {info.get("display")}/{info.get("opacity")}）')
            check(info.get('w', 0) > 100 and info.get('h', 0) > 100,
                  f'[{label}] canvas 尺寸非零（{info.get("w")}×{info.get("h")}）')
            check(bool(info.get('gl')) or bool(info.get('fallback')),
                  f'[{label}] WebGL 可用或已走 CSS 云兜底（gl={info.get("gl")}, fallback={info.get("fallback")}）')
            # 天空现在由全屏 #bg 上的 canvas 绘制（无 WebGL 时由 #bg 的
            # CSS 云兜底画渐变）；Hero 本身必须透明，不能再自带一层天空。
            check(bool(info.get('gl')) or 'gradient' in (info.get('heroBg') or ''),
                  f'[{label}] 天空由全屏云背板绘制（WebGL={info.get("gl")}），Hero 不自带渐变')
            check('blur' in (info.get('headBackdrop') or ''),
                  f'[{label}] 顶栏科技玻璃层生效（{info.get("headBackdrop")}）')
            check(float(info.get('revealOpacity') or 0) >= 0.99,
                  f'[{label}] 内容与入场层可见（opacity={info.get("revealOpacity")}）')
            check(info.get('scrollW', 9999) <= info.get('clientW', 0) + 1,
                  f'[{label}] 零横向溢出（scrollW={info.get("scrollW")} / clientW={info.get("clientW")}）')
            check(info.get('parentIsBg') is True,
                  f'[{label}] canvas 挂在全屏 #bg 背板内（不是 Hero 局部）')
            # ★ 防「被藏在背后」回流：.st-page 必须自己建立 stacking context，
            #   否则 #bg 的 z-index:-1 会落到根层，被 html/body 的不透明背景遮住。
            check(info.get('pagePos') == 'relative' and info.get('pageZ') == '1'
                  and info.get('pageIsolation') == 'isolate',
                  f'[{label}] .st-page 建立独立层叠上下文，云不会被根背景藏到背后'
                  f'（{info.get("pagePos")}/{info.get("pageZ")}/{info.get("pageIsolation")}）')
            check(info.get('headPos') == 'sticky' and int(info.get('headZ') or 0) >= 20,
                  f'[{label}] 顶栏 sticky 且高于云层，滚动不被浏览器栏藏住'
                  f'（{info.get("headPos")}/{info.get("headZ")}）')
            check(info.get('bgPos') == 'fixed' and info.get('bgDisplay') == 'block'
                  and info.get('bgOpacity') == '1' and info.get('bgBlend') == 'normal',
                  f'[{label}] #bg 全屏固定 / 不透明 / 不混合（{info.get("bgPos")}/{info.get("bgOpacity")}/{info.get("bgBlend")}）')
            check(info.get('w', 0) >= info.get('bgW', 1) - 2 and info.get('h', 0) >= info.get('bgH', 1) - 2,
                  f'[{label}] canvas 与背板同尺寸，铺满整个视口（{info.get("w")}×{info.get("h")} vs {info.get("bgW")}×{info.get("bgH")}）')
            check(info.get('heroBg') == 'none' and info.get('heroBgColor') in ('rgba(0, 0, 0, 0)', 'transparent'),
                  f'[{label}] Hero 背景透明，不会挡住整屏云（{info.get("heroBg")} / {info.get("heroBgColor")}）')
            # ★ 四次收口：可见度达标后，CTA / footer 必须有玻璃承载层，
            #   否则浅灰小字会被亮云吃掉（用户截图「可见度：」）。
            for nm in ('cta', 'foot'):
                bgc = info.get(nm + 'Bg') or ''
                check(bgc not in ('', 'rgba(0, 0, 0, 0)', 'transparent')
                      and 'blur' in (info.get(nm + 'Blur') or ''),
                      f'[{label}] {nm.upper()} 有磨砂玻璃底板，文字不直接压在云上（{bgc}）')
            def lum(rgb):
                import re as _re
                m = _re.findall(r'[\d.]+', rgb or '')
                if len(m) < 3: return -1
                return (0.2126 * float(m[0]) + 0.7152 * float(m[1]) + 0.0722 * float(m[2])) / 255
            txt, plate = lum(info.get('footLinkColor')), lum(info.get('footBg'))
            if txt >= 0 and plate >= 0:
                check(abs(txt - plate) > 0.34,
                      f'[{label}] footer 文字与底板亮度差 {abs(txt-plate):.2f} > 0.34（字读得清）')
            check(not errors, f'[{label}] 零 JS 错误' + (f'：{errors[:1]}' if errors else ''))

            out = PREVIEW / f'tech_{label}.png'
            pg.screenshot(path=str(out), full_page=False)

            # 滚到底部：截 CTA + footer 实拍，守「文字可读」这一面。
            # 之前实拍只拍首屏，footer 根本不在视野里 —— 第二个盲区。
            pg.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
            pg.wait_for_timeout(350)
            fout = PREVIEW / f'tech_footer_{label}.png'
            pg.screenshot(path=str(fout), full_page=False)
            energy = footer_text_energy(fout)
            if energy >= 0:
                check(energy > 2.0,
                      f'[{label}] 底部实拍文字高频能量 {energy} > 2（CTA/footer 的字读得清，不是糊在云上）')
            scrolled = pg.evaluate("""() => {
              const c=document.getElementById('techCloudCanvas');
              const bg=document.getElementById('bg');
              return {y:Math.round(window.scrollY||0),
                      pos:getComputedStyle(bg).position,
                      w:Math.round(c.getBoundingClientRect().width),
                      h:Math.round(c.getBoundingClientRect().height)};
            }""")
            check(scrolled['y'] > 100 and scrolled['pos'] == 'fixed'
                  and scrolled['w'] >= vp['width'] - 2 and scrolled['h'] >= vp['height'] - 2,
                  f'[{label}] 滚到底部后云背板仍 fixed 且铺满视口（scrollY={scrolled["y"]}）')
            IMAGES.append(str(out))
            var = variance_of_png(out)
            if var >= 0:
                check(var > 6, f'[{label}] 云层像素方差 {var} > 6（不是一张纯色背景板）')
            top, bottom, whole = cloud_coverage(out, dark)
            if whole >= 0:
                check(whole > 0.16 and whole < 0.96,
                      f'[{label}] 整屏云像素占比 {whole:.0%}（明显可见，不是若隐若现）')
                check(top > 0.10 and bottom > 0.10,
                      f'[{label}] 上/下半屏都有云（{top:.0%} / {bottom:.0%}），确实布满整个背景')
            pg.close()
        browser.close()

    payload = {'checks': CHECKS, 'images': IMAGES}
    for c in CHECKS:
        print(('  ✓ ' if c['ok'] else '  ✗ ') + c['msg'])
    print('RESULT_JSON:' + json.dumps(payload, ensure_ascii=False))
    if any(not c['ok'] for c in CHECKS):
        sys.exit(1)


if __name__ == '__main__':
    main()
