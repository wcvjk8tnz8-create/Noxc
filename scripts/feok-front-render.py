#!/usr/bin/env python3
"""feok.uk 前端 1:1 照抄 · 浏览器真跑与实拍（Z.60）

按 main.tsx 的生产顺序拼 5 层 CSS + 3 层注入样式，hero 用
src/html/feokFrontHtml.ts 的 buildFeokFront() 真实产物，在手机 / 桌面视口断言：

  · 零横向溢出
  · 真源结构：3 个 section / 1 个 form / 3 个 examples chip / 3 张 feature
  · 真源 CSS 生效：--bg 深色底、按钮 42px/10px、chip 34px/7px、
    手机显示 .mobile-bar、桌面显示 .desktop-sidebar
  · 本站接线：#qName / #qRoot / #results / #feokPrice / data-stat-* 都在
  · 品牌星球图已加载、零 JS 错误、HTML 良构

Z.59 的教训：静态断言（字符串存在）会假绿，必须真跑浏览器看 computed style。
CI 有 Playwright 就真跑，没有则静默跳过。
输出图片到 /data/workspace/_preview/，最后一行打印 RESULT_JSON:{...}。
"""
import json
import re
import subprocess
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
INJECT_ORDER = [
    ('src/html/liquidGlassCss.ts', 'liquidGlassCss'),
    ('src/html/frontendMotionCss.ts', 'frontendMotionCss'),
    ('src/html/feokFrontCss.ts', 'feokScopedCss'),
    ('src/html/feokFrontCss.ts', 'feokNavScopedCss'),
    ('src/html/feokFrontCss.ts', 'mobileWorkspaceCss'),
    ('src/html/blueOrbitCss.ts', 'blueOrbitCss'),
    ('src/html/desktopWorkspaceCss.ts', 'desktopWorkspaceCss'),
    ('src/html/forceDarkCss.ts', 'forceDarkCss'),
    ('src/html/feokMotionCss.ts', 'feokMotionCss'),
    ('src/html/feokAdminCss.ts', 'feokAdminScopedCss'),
]

CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def raw_const(path, name):
    src = (ROOT / path).read_text(encoding='utf-8')
    m = re.search(r'export const ' + re.escape(name) + r' = String\.raw`([\s\S]*?)`;', src)
    return m.group(1) if m else ''


def built_front():
    """用仓库自带的运行时跑真正的 buildFeokFront()，不手抄 HTML。"""
    code = "import('./src/html/feokFrontHtml.ts').then(m=>process.stdout.write(m.buildFeokFront()))"
    for cmd in (['node', '--experimental-strip-types', '-e', code],
                ['npx', 'tsx', '-e', code]):
        try:
            r = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=120)
            if r.returncode == 0 and '<section' in r.stdout:
                return r.stdout
        except Exception:
            pass
    check(False, 'buildFeokFront() 可由运行时导出（实拍用的是真实接线产物）')
    return (ROOT / 'scripts/fixtures/feok-front/home.html.txt').read_text(encoding='utf-8')


def built_nav():
    code = "import('./src/html/feokNav.ts').then(m=>process.stdout.write(m.buildFeokNav()))"
    r = subprocess.run(['node', '--experimental-strip-types', '-e', code],
                       cwd=str(ROOT), capture_output=True, text=True, timeout=120)
    if r.returncode == 0 and 'mobile-bar' in r.stdout:
        return r.stdout
    check(False, 'buildFeokNav() 可由运行时导出（实拍用的是真实导航产物）')
    return (ROOT / 'scripts/fixtures/feok-front/nav.html.txt').read_text(encoding='utf-8')


def css_head():
    layers = ''.join('<style data-layer="%d">\n%s\n</style>\n' % (i, (ROOT / p).read_text(encoding='utf-8'))
                     for i, p in enumerate(CSS_ORDER))
    injected = ''.join('<style data-inject="%s">\n%s\n</style>\n' % (name, raw_const(p, name))
                       for p, name in INJECT_ORDER)
    return ('<!doctype html><html class="page-store" data-skin="doc" lang="zh-CN" data-motion="paused"><head>'
            '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + layers + injected + '</head>')


def page_html(front, nav):
    img = ROOT / 'public/brand/planet-horizon-2880x1800.jpg'
    logo = ROOT / 'public/img/logo.jpg'
    front = front.replace('/brand/planet-horizon-2880x1800.jpg', img.as_uri())
    nav = nav.replace('/img/logo.jpg', logo.as_uri())
    return (css_head()
            + '<body class="page-home page-reverie has-cloud page-store st-page">'
            '<div class="feok-nav-stage">'
            '<div class="feok-nav-layer">' + nav + '</div>'
            '<div class="feok-nav-content"><div class="page-root rv-page st-page">'
            '<div class="feok-stage" data-theme="dark">' + front + '</div>'
            '<div class="noxc-legacy-hooks" hidden aria-hidden="true"></div>'
            '</div></div></div></body></html>')


def inner_html(nav):
    """模拟 dashboard 内页：本站旧壳 + 全站 feok 导航，验证接线层隔离。"""
    logo = ROOT / 'public/img/logo.jpg'
    nav = nav.replace('/img/logo.jpg', logo.as_uri())
    return (css_head()
            + '<body><div class="feok-nav-stage"><div class="feok-nav-layer">' + nav + '</div>'
            '<div class="feok-nav-content" data-workspace="1"><div class="page-root">'
            '<div id="bg"></div><header class="topbar" id="topbar"></header>'
            '<aside class="sidebar" id="sidebar"></aside>'
            '<main class="main"><div class="main-in"><div class="wrap td-wrap">'
            '<div class="card" id="applyCard"><div class="head-row"><h3>注册域名</h3>'
            '<a class="btn sm" id="goRegister" href="/register">前往注册</a></div></div>'
            '<div class="stat-row"><div class="stat-card"><div class="sc-num" id="stDomains">3</div>'
            '<div class="sc-lbl">域名总数</div></div></div>'
            '</div></div></main></div></div></div></body></html>')


PROBE = r"""() => {
  const box = (s) => {
    const e = document.querySelector(s);
    if (!e) return null;
    const c = getComputedStyle(e), r = e.getBoundingClientRect();
    return {w: Math.round(r.width), h: Math.round(r.height),
            minH: c.minHeight, radius: c.borderRadius, color: c.color,
            bg: c.backgroundColor, bgImage: c.backgroundImage.slice(0, 50),
            font: c.fontSize, display: c.display, text: (e.textContent || '').trim().slice(0, 48)};
  };
  const chips = [...document.querySelectorAll('.examples button')].map((e) => {
    const c = getComputedStyle(e), r = e.getBoundingClientRect();
    return {w: Math.round(r.width), h: Math.round(r.height), radius: c.borderRadius,
            color: c.color, text: (e.textContent || '').trim(), attr: e.getAttribute('data-yn-try')};
  });
  const img = document.querySelector('.hero-visual img');
  const stage = document.querySelector('.feok-stage');
  return {scroll: document.documentElement.scrollWidth, inner: innerWidth,
          bodyScroll: document.body.scrollWidth,
          stageBg: stage && getComputedStyle(stage).backgroundColor,
          bgToken: stage && getComputedStyle(stage).getPropertyValue('--bg').trim(),
          accent: stage && getComputedStyle(stage).getPropertyValue('--accent').trim(),
          hero: box('.home-hero'), submit: box('.search-frame button.button'),
          chips, chipsBox: box('.examples'), input: box('#qName'), select: box('#qRoot'),
          mobileBar: box('.mobile-bar'), sidebar: box('.desktop-sidebar'),
          capabilities: box('.capabilities'), footer: box('.site-footer'),
          preview: box('.hero-visual button'), imgOk: !!img && img.complete && img.naturalWidth > 0,
          sections: document.querySelectorAll('section').length,
          forms: document.querySelectorAll('form').length,
          features: document.querySelectorAll('.feature').length,
          buttons: document.querySelectorAll('button').length,
          ids: ['qName','qRoot','results','feokPrice','ynSampleRoot','siteStats'],
          stats: [...document.querySelectorAll('[data-stat-domains],[data-stat-users]')].length,
          divOpen: (document.body.innerHTML.match(/<div/g) || []).length,
          divClose: (document.body.innerHTML.match(/<\/div>/g) || []).length,
          logoOk: (() => { const i = document.querySelector('.sidebar-top .brand img'); return !!i && i.complete && i.naturalWidth > 0; })(),
          logoSrc: (document.querySelector('.sidebar-top .brand img') || {}).getAttribute
            ? document.querySelector('.sidebar-top .brand img').getAttribute('src') : '',
          shell: !!document.querySelector('.feok-nav-layer') && !!document.querySelector('.feok-nav-content'),
          workspace: [...document.querySelectorAll('.feok-nav-layer a.sheet-link')].map(a => a.getAttribute('href')),
          deadLinks: [...document.querySelectorAll('.feok-nav-layer a.sheet-link')].filter(a =>
            /^\/(status|domain-health|pages\/)/.test(a.getAttribute('href') || '')).length,
          orbitPaths: document.querySelectorAll('.noxc-orbit-track path').length,
          orbitDots: document.querySelectorAll('.noxc-orbit-track circle').length,
          orbitAnim: (() => { const e=document.querySelector('.feok-stage'); return e ? getComputedStyle(e,'::before').animationName : ''; })(),
          starAnim: (() => { const e=document.querySelector('.feok-stage'); return e ? getComputedStyle(e,'::after').animationName : ''; })(),
          orbitFixed: (() => { const e=document.querySelector('.noxc-orbit-track'); return e ? getComputedStyle(e).position : ''; })(),
          orbitZ: (() => { const e=document.querySelector('.feok-stage'); return e ? getComputedStyle(e,'::before').zIndex : ''; })(),
          heroBg: (() => { const e=document.querySelector('.home-hero'); return e ? getComputedStyle(e).backgroundColor : ''; })(),
          themeBtns: document.querySelectorAll('.theme-button').length,
          themeAttr: (document.querySelector('.feok-nav-layer') || {}).getAttribute
            ? document.querySelector('.feok-nav-layer').getAttribute('data-theme') : '',
          colorScheme: (() => { const e=document.querySelector('.feok-nav-layer'); return e ? getComputedStyle(e).colorScheme : ''; })(),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          positive: stage && getComputedStyle(stage).getPropertyValue('--positive').trim(),
          previewBorder: (() => { const e=document.querySelector('.hero-visual button'); return e ? getComputedStyle(e).borderColor : ''; })(),
          planetOpacity: (() => { const e=document.querySelector('.hero-visual img'); return e ? parseFloat(getComputedStyle(e).opacity) : 0; })(),
          planetBackdrop: (() => { const e=document.querySelector('.hero-visual'); return e ? getComputedStyle(e).backdropFilter : ''; })(),
          planetSrc: (document.querySelector('.hero-visual img') || {}).getAttribute
            ? document.querySelector('.hero-visual img').getAttribute('src') : '',
          heroVisual: box('.hero-visual'),
          haloAnim: (() => { const e=document.querySelector('.feok-stage'); return e ? getComputedStyle(e,'::before').animationName : ''; })(),
          starAnim2: (() => { const e=document.querySelector('.feok-stage'); return e ? getComputedStyle(e,'::after').animationName : ''; })(),
          trackAnim: (() => { const e=document.querySelector('.noxc-orbit-track'); return e ? getComputedStyle(e).animationName : ''; })(),
          heroCopyAnim: (() => { const e=document.querySelector('.home-hero .hero-copy'); return e ? getComputedStyle(e).animationName : ''; })(),
          oldSkinAnim: (() => { const e=document.querySelector('#bg') || document.querySelector('.rv-page'); return e ? getComputedStyle(e).animationName : 'none'; })(),
          pausedAttr: (document.documentElement.getAttribute('data-motion')||'')};
}"""


def lum(rgb):
    m = re.findall(r'[\d.]+', rgb or '')
    if len(m) < 3:
        return -1
    return (0.2126 * float(m[0]) + 0.7152 * float(m[1]) + 0.0722 * float(m[2])) / 255


def nav_mount_iife():
    """把 src/html/feokNav.ts 的 mountFeokNav 原样 strip 类型后注入浏览器真跑。

    静态断言只证明字符串存在；这里在真实 Chromium 里点菜单、点导航项，
    验证抽屉确实自动收起（Z.63 站长反馈的那一处）。
    """
    src = (ROOT / 'src/html/feokNav.ts').read_text(encoding='utf-8')
    fn = src[src.index('export function mountFeokNav'):]
    fn = fn.replace('export function mountFeokNav', 'function mountFeokNav')
    fn = re.sub(r'\(root: HTMLElement \| null, user: \{[^}]*\} \| null = null\): \(\) => void \{',
                '(root, user = null) {', fn)
    fn = fn.replace('const off: Array<() => void> = [];', 'const off = [];')
    fn = re.sub(r'\(el: Element \| null, type: string, fn: EventListener\)', '(el, type, fn)', fn)
    fn = re.sub(r'(querySelector|querySelectorAll|closest)<[^>]+>', r'\1', fn)
    fn = re.sub(r'\(e\.target as Element \| null\)', '(e.target)', fn)
    fn = re.sub(r'\s+as EventListener', '', fn)
    fn = re.sub(r'\(e: Event\)', '(e)', fn)
    assert ': ' not in fn.split('\n')[0], '函数签名仍有 TS 类型注解'
    return fn.rstrip() + '\nwindow.__FeokNav = { mountFeokNav };\n'


def main():
    html = page_html(built_front(), built_nav())
    doc = PREVIEW / 'feok_front_fixture.html'
    doc.write_text(html, encoding='utf-8')
    exe = ('/usr/local/bin/chromium' if Path('/usr/local/bin/chromium').exists()
           else '/usr/bin/google-chrome' if Path('/usr/bin/google-chrome').exists() else None)
    kw = {'args': ['--no-sandbox', '--disable-dev-shm-usage']}
    if exe:
        kw['executable_path'] = exe
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(**kw)
        except Exception as e:
            print('chromium not available: ' + str(e)[:120], file=sys.stderr)
            sys.exit(0)
        for label, w, h in [('mobile', 390, 844), ('desktop', 1440, 900)]:
            pg = browser.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.goto(doc.as_uri())
            pg.wait_for_timeout(500)
            d = pg.evaluate(PROBE)
            tag = '[' + label + '] '

            check(d['scroll'] <= d['inner'] + 1 and d['bodyScroll'] <= d['inner'] + 1,
                  tag + '零横向溢出（scrollWidth=%d / body=%d / inner=%d）' % (d['scroll'], d['bodyScroll'], d['inner']))
            check(d['sections'] == 3 and d['forms'] == 1 and d['features'] == 3,
                  tag + '真源结构：3 个 section / 1 个 form / 3 张 feature（%d/%d/%d）'
                  % (d['sections'], d['forms'], d['features']))
            check(d['divOpen'] == d['divClose'],
                  tag + 'HTML 良构：div 标签配对（%d/%d）' % (d['divOpen'], d['divClose']))
            check(len(d['chips']) == 3, tag + '示例 chips 恰好 3 个（实际 %d）' % len(d['chips']))
            for i, (c, name) in enumerate(zip(d['chips'], ['hello-world', 'my-app', 'portfolio'])):
                check(c['text'] == name and c['attr'] == name,
                      tag + 'chip %d 文本 / data-yn-try 都是 %s（实际 %r / %r）' % (i + 1, name, c['text'], c['attr']))
                check(c['w'] >= 45 and 28 <= c['h'] <= 38 and c['radius'].startswith('7px'),
                      tag + 'chip %d 形状按真源：%dx%d / %s' % (i + 1, c['w'], c['h'], c['radius']))
            check(d['submit'] and 38 <= d['submit']['h'] <= 50
                  and d['submit']['radius'].startswith('10px'),
                  tag + '查询按钮按真源 42px / 10px（实际 %s / %s）'
                  % ((d['submit'] or {}).get('h'), (d['submit'] or {}).get('radius')))
            if d['submit']:
                diff = abs(lum(d['submit']['color']) - lum(d['submit']['bg']))
                check(diff > 0.3, tag + '查询按钮文字与底色亮度差 %.2f > 0.3（字读得清）' % diff)
            check(d['input'] and d['input']['w'] > 30,
                  tag + '#qName 输入框可见（%s）' % ((d['input'] or {}).get('w')))
            check(d['select'] and d['select']['w'] > 40,
                  tag + '#qRoot 后缀选择可见（%s）' % ((d['select'] or {}).get('w')))
            check(d['bgToken'] == '#080b14' and d['accent'] == '#83b5ff'
                  and d['stageBg'] in ('rgba(0, 0, 0, 0)', 'transparent'),
                  tag + '真源令牌 --bg #080b14 / --accent #83b5ff 生效，舞台透明让背景星空透出（%s / %s / %s）'
                  % (d['bgToken'], d['accent'], d['stageBg']))
            check(d['imgOk'], tag + '品牌星球图已加载')
            check((d['planetOpacity'] or 0) >= .9
                  and (d['planetBackdrop'] or '').strip() in ('', 'none')
                  and 'planet-horizon-2880x1800.jpg' in (d['planetSrc'] or ''),
                  tag + '蓝色星球图在预览卡里清晰可见（opacity=%s / backdrop=%s），不再是空蓝框'
                  % (d['planetOpacity'], d['planetBackdrop']))
            check(d['orbitPaths'] >= 3 and d['orbitDots'] >= 3,
                  tag + '蓝色星轨已叠回 hero（%d 条轨道 / %d 个信号点）' % (d['orbitPaths'], d['orbitDots']))
            check('orbitHalo' in (d['orbitAnim'] or '') and 'orbitDrift' in (d['starAnim'] or ''),
                  tag + '光晕呼吸 / 星点漂浮动效生效（%s / %s）' % (d['orbitAnim'], d['starAnim']))
            check(d['orbitFixed'] == 'fixed' and d['orbitZ'] == '-1',
                  tag + '星光在背景层（星轨 fixed / 舞台伪元素 z-index=%s）' % (d['orbitZ']))
            check(d['heroBg'] in ('rgba(0, 0, 0, 0)', 'transparent'),
                  tag + '首屏 hero 背景透明，背景星空能透出来（%s）' % d['heroBg'])
            check(d['pausedAttr'] == 'paused' and 'orbitHalo' in (d['haloAnim'] or '')
                  and 'orbitDrift' in (d['starAnim2'] or '') and 'orbitDrift' in (d['trackAnim'] or '')
                  and 'orbitEnter' in (d['heroCopyAnim'] or ''),
                  tag + '生产默认动效关闭下 feok 舞台动画照跑（光晕 %s / 星点 %s / 星轨 %s / 入场 %s）'
                  % (d['haloAnim'], d['starAnim2'], d['trackAnim'], d['heroCopyAnim']))
            check((d['oldSkinAnim'] or 'none') == 'none',
                  tag + '旧皮肤历史动效仍全停，不把「动画太多」放回来（%s）' % d['oldSkinAnim'])

            check(d['positive'] in ('#83b5ff', '#7ab8ff') and '168, 199, 250' not in str(d['positive']),
                  tag + '状态色是蓝不是青绿（%s）' % d['positive'])
            check(d['previewBorder'] and ('74, 110, 168' in d['previewBorder'] or '#4a6ea8' in d['previewBorder']),
                  tag + '预览按钮边框已由绿改蓝（%s）' % d['previewBorder'])
            if label == 'mobile':
                check(d['heroVisual'] and d['heroVisual']['h'] <= 225,
                      tag + '手机端星球图不再拉成竖长黑框（%spx）' % (d['heroVisual'] or {}).get('h'))
            check(d['capabilities'] and d['footer'] and d['stats'] == 2,
                  tag + 'capabilities / footer / 本站统计接线都在')
            for key in d['ids']:
                check(pg.evaluate('(id)=>!!document.getElementById(id)', key),
                      tag + '本站接线 id #' + key + ' 存在')
            if label == 'mobile':
                check(d['mobileBar'] and d['mobileBar']['display'] != 'none',
                      tag + '真源 .mobile-bar 手机顶栏可见')
                check(d['sidebar'] and d['sidebar']['display'] == 'none',
                      tag + '真源 .desktop-sidebar 手机隐藏')
            else:
                check(d['sidebar'] and d['sidebar']['display'] == 'flex' and d['sidebar']['w'] >= 200,
                      tag + '真源 .desktop-sidebar 桌面侧栏可见（%s）' % ((d['sidebar'] or {}).get('w')))
                check(d['mobileBar'] and d['mobileBar']['display'] == 'none',
                      tag + '真源 .mobile-bar 桌面隐藏')
            check(d['shell'], tag + '全站壳 .feok-nav-layer / .feok-nav-content 都在（首页与内页共用一份导航）')
            check(d['logoOk'] and 'logo.jpg' in d['logoSrc'] and 'lezidomain' not in d['logoSrc'],
                  tag + 'logo 用回 Noxc 的 /img/logo.jpg 并已加载（不再抄对方品牌 mark）')
            check(d['deadLinks'] == 0, tag + '导航零死链（%d 个指向不存在路由）' % d['deadLinks'])
            check('/announcements' in d['workspace'], tag + '公告入口指向 /announcements 独立真页')
            check('/sponsor' in d['workspace'], tag + 'Z.155 赞助入口指向 /sponsor 真实页')
            check(d['themeBtns'] == 0 and d['colorScheme'] == 'dark' and d['bodyBg'] == 'rgb(8, 11, 20)',
                  tag + '强制黑夜：主题按钮 0 个 / color-scheme dark / 底色 #080b14（%d / %s / %s）'
                  % (d['themeBtns'], d['colorScheme'], d['bodyBg']))
            for href in ['/dashboard', '/register', '/whois', '/profile', '/rewards', '/energy']:
                check(href in d['workspace'], tag + '工作区入口 ' + href + ' 指向本站真实路由')
            check('https://docs.noxc.uk' in d['workspace'] and '/docs' not in d['workspace'],
                  tag + '文档入口外跳 docs.noxc.uk（Z.132），无本地 /docs')
            check(len(d['workspace']) >= 12 and d['workspace'].count('/dashboard') >= 1,
                  tag + '导航共 %d 项，工作区分组已补齐' % len(d['workspace']))
            if label == 'mobile':
                pg.add_script_tag(content=nav_mount_iife())
                r = pg.evaluate('''() => {
                  const root = document.querySelector('.feok-nav-layer');
                  window.__FeokNav.mountFeokNav(root, {username:'tester', email:'t@example.com'});
                  const dlg = document.querySelector('#site-drawer');
                  const trigger = document.querySelector('.mobile-bar > .menu-trigger');
                  trigger.click();
                  const opened = dlg.open;
                  const a = document.querySelector('.sheet-scroll a[href="/whois"]');
                  a.addEventListener('click', e => e.preventDefault(), {once:true});
                  a.click();
                  return {opened, closed: !dlg.open, aria: trigger.getAttribute('aria-expanded')};
                }''')
                check(r['opened'] and r['closed'] and r['aria'] == 'false',
                      tag + '点抽屉导航项后自动收起（真跑 mountFeokNav：打开=%s / 已收起=%s / aria=%s）'
                      % (r['opened'], r['closed'], r['aria']))
            check(not errors, tag + '零 JS 错误' + (('：' + errors[0][:100]) if errors else ''))

            out = PREVIEW / ('feok_front_%s.png' % label)
            pg.screenshot(path=str(out), full_page=False)
            IMAGES.append(str(out))
            pg.close()
        # Z.61：内页壳（dashboard 等）也真跑一次，确认旧壳收掉、内容区不被改形
        doc_inner = PREVIEW / 'feok_front_inner_fixture.html'
        doc_inner.write_text(inner_html(built_nav()), encoding='utf-8')
        for label, w, h in [('inner-mobile', 390, 844), ('inner-desktop', 1440, 900)]:
            pg = browser.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.goto(doc_inner.as_uri())
            pg.wait_for_timeout(300)
            d = pg.evaluate('''() => {
              const disp = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).display : null; };
              const main = document.querySelector('.feok-nav-content .main');
              const btn = document.querySelector('.feok-nav-content .btn');
              const c = btn && getComputedStyle(btn);
              return {scroll: document.documentElement.scrollWidth, inner: innerWidth,
                topbar: disp('.feok-nav-content .topbar'), sidebar: disp('.feok-nav-content #sidebar'),
                card: disp('.feok-nav-content .card'),
                mainMargin: main && getComputedStyle(main).marginLeft,
                btnRadius: c && c.borderRadius, btnBg: c && c.backgroundColor, btnBorder: c && c.border,
                btnMinH: c && c.minHeight,
                navSidebar: disp('.desktop-sidebar'), mobileBar: disp('.mobile-bar'),
                logoOk: (() => { const i=document.querySelector('.sidebar-top .brand img'); return !!i && i.complete && i.naturalWidth>0; })()};
            }''')
            tag = '[' + label + '] '
            check(d['scroll'] <= d['inner'] + 1, tag + '内页零横向溢出（%d/%d）' % (d['scroll'], d['inner']))
            check(d['topbar'] == 'none' and d['sidebar'] == 'none',
                  tag + '内页自带的旧 topbar / sidebar 已收掉（%s / %s）' % (d['topbar'], d['sidebar']))
            check(d['card'] != 'none' and d['mainMargin'] == '0px',
                  tag + '内容区可见且 .main 左边距归零（%s）' % d['mainMargin'])
            check(d['btnRadius'] == '999px' and '1px solid' in (d['btnBorder'] or ''),
                  tag + '内容区本站按钮仍是 999px 胶囊 + 线框，未被导航接线层改掉（%s / %s）'
                  % (d['btnRadius'], d['btnBorder']))
            check(d['logoOk'], tag + '内页侧栏 logo 仍是 Noxc 本站图')
            if label == 'inner-desktop':
                check(d['navSidebar'] == 'flex', tag + '桌面仍显示 feok 侧栏')
            else:
                check(d['mobileBar'] == 'flex', tag + '手机仍显示 feok 顶栏')
            check(not errors, tag + '内页零 JS 错误' + (('：' + errors[0][:100]) if errors else ''))
            out = PREVIEW / ('feok_front_%s.png' % label)
            pg.screenshot(path=str(out), full_page=False)
            IMAGES.append(str(out))
            pg.close()
        browser.close()

    for c in CHECKS:
        print(('  ✓ ' if c['ok'] else '  ✗ ') + c['msg'])
    print('RESULT_JSON:' + json.dumps({'checks': CHECKS, 'images': IMAGES}, ensure_ascii=False))
    if any(not c['ok'] for c in CHECKS):
        sys.exit(1)


if __name__ == '__main__':
    main()
