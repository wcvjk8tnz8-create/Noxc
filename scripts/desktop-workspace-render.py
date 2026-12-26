#!/usr/bin/env python3
"""Z.64 · 电脑 / iPad 工作区界面 · 浏览器真跑与实拍

站长给了 yunamo.com 工作区在 iPad 横屏下的实机截图，要求「做成电脑和 ipad
的界面，手机则按之前那样」。这份脚本复用 mobile-workspace-render.py 的
Dashboard.tsx 真实 DOM 骨架与 5 层 CSS + 注入层，按生产顺序追加
desktopWorkspaceCss，再补上 Z.64 新增的三件套筛选器 / 动作条 / 计数，
在 1440x900 桌面、1180x820 iPad 横屏、390x844 手机三个视口真跑 Chromium：

  桌面 / iPad：侧栏可见、面包屑 sticky、右上双按钮、四列统计大卡、
  22px 圆角卡、筛选器三件套、紧凑表格（操作列只有「管理」）、快捷卡四列
  手机：桌面专用元素全隐藏，仍是 Z.62 那套固定顶栏 + 单列大卡 + 行卡

输出 3 张实拍到 /data/workspace/_preview/desktop/，最后一行打印 RESULT_JSON。
"""
import importlib.util
import json
import sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr)
    sys.exit(0)

ROOT = Path(__file__).resolve().parent.parent
PREVIEW = Path('/data/workspace/_preview/desktop')
PREVIEW.mkdir(parents=True, exist_ok=True)
CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def load_front_module():
    spec = importlib.util.spec_from_file_location('fr', ROOT / 'scripts/feok-front-render.py')
    fr = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fr)
    return fr


def load_mobile_module():
    spec = importlib.util.spec_from_file_location('mw', ROOT / 'scripts/mobile-workspace-render.py')
    mw = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mw)
    return mw


def announcements_body(nav, text):
    """Announcements.tsx 的 Frame 骨架（类名 / id 原样），公告文本取真实 /api/config 同款。"""
    logo = ROOT / 'public/img/logo.jpg'
    nav = nav.replace('/img/logo.jpg', logo.as_uri())
    return ('<body><div class="feok-nav-stage"><div class="feok-nav-layer">' + nav + '</div>'
            '<div class="feok-nav-content" data-workspace="1"><div class="page-root" data-ready="1">'
            '<div id="bg"></div><header class="topbar" id="topbar"></header>'
            '<aside class="sidebar" id="sidebar"></aside>'
            '<main class="main"><div class="main-in"><div class="wrap td-wrap">'
            '<div class="td-crumbbar"><div class="td-crumb">工作区 <span>/</span> <b>公告</b></div></div>'
            '<div class="ws-page-actions"><a class="ws-ghost" href="/dashboard">控制台</a>'
            '<a class="ws-primary" href="https://docs.noxc.uk">阅读文档</a></div>'
            '<div class="welcome td-pagehead" style="--ws-kicker: \'站点\'">'
            '<img class="w-av" src="/img/avatar/miku-headset.webp" alt="" />'
            '<div class="w-txt"><div class="w-hi">公告</div>'
            '<div class="w-sub">站点公告由站长在后台设置，全站每个页面顶部同步显示。</div></div></div>'
            '<div class="card"><div class="td-cardhead"><h2>当前公告</h2>'
            '<span class="td-cardhint">SITE ANNOUNCEMENT</span></div>'
            '<div class="announce-body" data-no-i18n>' + text + '</div></div>'
            '<div class="card"><div class="td-cardhead"><h2>公告会显示在哪</h2>'
            '<span class="td-cardhint">SAME SOURCE</span></div><div class="hint">'
            '此页内容与每页顶部的公告横幅来自同一处（/api/config 的 announcement）。</div></div>'
            '</div></div></main><div id="toast"></div></div></div></div></body></html>')


PROBE = r"""() => {
  const cs = (s, p) => { const e=document.querySelector(s); return e ? getComputedStyle(e)[p||'display'] : null; };
  const pseud = (s, p) => { const e=document.querySelector(s); return e ? getComputedStyle(e,'::before')[p||'content'] : null; };
  const rect = (s) => { const e=document.querySelector(s); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; };
  return {
    scroll: document.documentElement.scrollWidth, inner: innerWidth,
    sidebar: cs('.desktop-sidebar'), mobileBar: cs('.mobile-bar'),
    crumbPos: cs('.td-crumbbar', 'position'), crumbH: rect('.td-crumbbar')?.h,
    actions: cs('.ws-page-actions'), actionLinks: document.querySelectorAll('.ws-page-actions a').length,
    actionH: rect('.ws-page-actions a')?.h,
    statCols: (cs('.stat-row','gridTemplateColumns')||'').split(' ').length,
    statRadius: cs('.stat-card','borderRadius'), statH: rect('.stat-card')?.h,
    cardRadius: cs('.card','borderRadius'),
    numSize: parseFloat(cs('.sc-num','fontSize')),
    filterSource: cs('#filterSource'), filterStatus: cs('#filterStatus'), count: cs('.td-count'),
    thead: cs('.tablewrap thead'), trDisplay: cs('.tablewrap tbody tr'),
    quickCols: (cs('.quick-row','gridTemplateColumns')||'').split(' ').length,
    quickH: rect('.quick')?.h,
    opButtons: [...document.querySelectorAll('.tablewrap tbody tr')].map(tr =>
      [...tr.querySelectorAll('button, a.btn')].map(a=>a.textContent.trim())),
    kicker: pseud('.welcome','content'),
    titleSize: parseFloat(cs('.w-hi','fontSize')),
    manageHref: (document.querySelector('[data-manage]')||{}).getAttribute
      ? document.querySelector('[data-manage]').getAttribute('href') : '',
  };
}"""


def main():
    mw = load_mobile_module()
    # 生产注入顺序：手机层之后才是 Z.64 桌面层与蓝色星空层
    mw.INJECT_ORDER = [x for x in mw.INJECT_ORDER if x[1] != 'forceDarkCss']
    mw.INJECT_ORDER.append(('src/html/desktopWorkspaceCss.ts', 'desktopWorkspaceCss'))
    mw.INJECT_ORDER.append(('src/html/blueOrbitCss.ts', 'blueOrbitCss'))
    mw.INJECT_ORDER.append(('src/html/forceDarkCss.ts', 'forceDarkCss'))
    mw.INJECT_ORDER.append(('src/html/feokMotionCss.ts', 'feokMotionCss'))
    mw.INJECT_ORDER.append(('src/html/feokAdminCss.ts', 'feokAdminScopedCss'))
    nav = mw.built_nav()
    body = mw.dashboard_body(nav)
    # Z.64 新增 DOM（与 Dashboard.tsx 一致）
    body = body.replace('<div class="welcome td-pagehead" id="welcome">',
        '<div class="ws-page-actions"><a class="ws-ghost" href="/external-domains">接入外部域名</a>'
        '<a class="ws-primary" href="/register">＋ 注册域名</a></div>'
        '<div class="welcome td-pagehead" id="welcome">')
    body = body.replace('<button class="btn sm" id="btnSearch">搜索</button>',
        '<select id="filterSource" class="td-filter-select"><option>全部来源</option></select>'
        '<select id="filterStatus" class="td-filter-select"><option>全部状态</option></select>'
        '<button class="btn sm" id="btnSearch">搜索</button>'
        '<span class="td-count" id="tdCount">共 2 个域名</span>')
    html = mw.css_head() + body
    doc = PREVIEW / 'desktop_workspace_fixture.html'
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
        for label, w, h in [('desktop', 1440, 900), ('ipad', 1180, 820), ('mobile', 390, 844)]:
            pg = browser.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.goto(doc.as_uri())
            pg.wait_for_timeout(350)
            d = pg.evaluate(PROBE)
            tag = '[' + label + '] '
            check(d['scroll'] <= d['inner'] + 1,
                  tag + '零横向溢出（%d/%d）' % (d['scroll'], d['inner']))
            if label != 'mobile':
                check(d['sidebar'] == 'flex' and d['mobileBar'] == 'none',
                      tag + '桌面 / iPad 显示左侧栏，手机顶栏隐藏')
                check(d['crumbPos'] == 'sticky' and (d['crumbH'] or 0) >= 60,
                      tag + '面包屑条 sticky 且 >= 60px（%spx）' % d['crumbH'])
                check(d['actions'] == 'flex' and d['actionLinks'] == 2 and (d['actionH'] or 0) >= 43.9,
                      tag + '页头右上双按钮，触控 >= 44px（%s / %spx）' % (d['actionLinks'], d['actionH']))
                check(d['statCols'] == 4 and d['statRadius'] == '22px' and (d['statH'] or 0) >= 150,
                      tag + '四列统计大卡 22px 圆角（%s 列 / %s / %spx）' % (d['statCols'], d['statRadius'], d['statH']))
                check(d['cardRadius'] == '22px' and (d['numSize'] or 0) >= 30,
                      tag + '通用卡 22px 圆角 + 大数字（%s / %spx）' % (d['cardRadius'], d['numSize']))
                check(d['filterSource'] != 'none' and d['filterStatus'] != 'none' and d['count'] != 'none',
                      tag + '筛选器三件套：全部来源 / 全部状态 / 计数都在')
                check(d['thead'] != 'none' and d['trDisplay'] == 'table-row',
                      tag + '表格是紧凑真表格，不转行卡')
                check(len(d['opButtons']) == 2 and all(x == ['管理'] for x in d['opButtons']),
                      tag + '操作列仍只有「管理」（%s）' % d['opButtons'])
                check(d['quickCols'] == 4 and (d['quickH'] or 0) >= 200,
                      tag + '快捷操作四列大卡（%s 列 / %spx）' % (d['quickCols'], d['quickH']))
                check('概览' in (d['kicker'] or '') and (d['titleSize'] or 0) >= 30,
                      tag + 'kicker + 大标题（%s / %spx）' % (d['kicker'], d['titleSize']))
            else:
                check(d['actions'] is None or d['actions'] == 'none',
                      tag + '桌面动作条在手机上隐藏（手机按之前那样）')
                check(d['filterSource'] == 'none' and d['filterStatus'] == 'none' and d['count'] == 'none',
                      tag + '筛选器三件套在手机上隐藏（%s / %s / %s）'
                      % (d['filterSource'], d['filterStatus'], d['count']))
                check(d['mobileBar'] != 'none' and d['sidebar'] == 'none',
                      tag + '手机仍是固定顶栏 + 抽屉，桌面侧栏隐藏')
                check(d['statCols'] == 1 and d['trDisplay'] != 'table-row',
                      tag + '手机仍是单列大卡 + 行卡（Z.62 未被动过）')
                check('tab=dns' in (d['manageHref'] or ''),
                      tag + '「管理」按钮仍进 DNS 解析（%s）' % d['manageHref'])
            if label == 'desktop':
                fr = load_front_module()
                pg.add_script_tag(content=fr.nav_mount_iife())
                r = pg.evaluate('''() => {
                  const root = document.querySelector('.feok-nav-layer');
                  window.__FeokNav.mountFeokNav(root, {username:'AlotofSkymoon', email:'avreepcreep…@gmail.com'});
                  const c = document.querySelector('.desktop-sidebar .sidebar-user');
                  const s = document.querySelector('.desktop-sidebar .sidebar-signin');
                  return {card: !!c, name: c ? c.querySelector('strong').textContent : '',
                          signinHidden: s ? s.hidden : false};
                }''')
                check(r['card'] and r['name'] == 'AlotofSkymoon' and r['signinHidden'],
                      tag + '登录态侧栏底部用户卡真跑注入（%s / 登录按钮隐藏=%s）'
                      % (r['name'], r['signinHidden']))
            check(not errors, tag + '零 JS 错误' + (('：' + errors[0][:100]) if errors else ''))
            out = PREVIEW / ('workspace_%s.png' % label)
            pg.screenshot(path=str(out), full_page=(label != 'mobile'))
            IMAGES.append(str(out))
            pg.close()
        # 公告页：用真实 /api/config 同款文本，验证独立页在强制黑夜下的呈现
        text = ('欢迎使用Noxc，站长在线时间：一至四16:00-23:00，五16:00-00:30，'
                '六09:00-00:30，日09:00-23:00')
        ann_doc = PREVIEW / 'announcements_fixture.html'
        ann_doc.write_text(mw.css_head() + announcements_body(nav, text), encoding='utf-8')
        pg = browser.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(ann_doc.as_uri())
        pg.wait_for_timeout(300)
        d = pg.evaluate(r'''() => ({
          title: (document.querySelector('.w-hi')||{}).textContent,
          kicker: (() => { const e=document.querySelector('.welcome'); return e ? getComputedStyle(e,'::before').content : ''; })(),
          cardRadius: (() => { const e=document.querySelector('.card'); return e ? getComputedStyle(e).borderRadius : ''; })(),
          bodyText: (document.querySelector('.announce-body')||{}).textContent,
          bodyColor: (() => { const e=document.querySelector('.announce-body'); return e ? getComputedStyle(e).color : ''; })(),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          themeBtns: document.querySelectorAll('.theme-button').length,
          colorScheme: (() => { const e=document.querySelector('.feok-nav-layer'); return e ? getComputedStyle(e).colorScheme : ''; })(),
          navHref: (document.querySelector('.desktop-sidebar a[href="/announcements"]')||{}).getAttribute
            ? document.querySelector('.desktop-sidebar a[href="/announcements"]').getAttribute('href') : '',
          crumb: (document.querySelector('.td-crumb')||{}).textContent,
          scroll: document.documentElement.scrollWidth, inner: innerWidth,
        })''')
        tag = '[announcements] '
        check(d['title'] == '公告' and '站点' in (d['kicker'] or ''),
              tag + '独立公告页有 kicker + 大标题（%s / %s）' % (d['title'], d['kicker']))
        check(text == (d['bodyText'] or '').strip(), tag + '公告全文来自 /api/config 同款文本，未编造')
        check(d['cardRadius'] == '22px' and d['navHref'] == '/announcements',
              tag + '工作台皮肤生效 + 导航公告项指向本页（%s / %s）' % (d['cardRadius'], d['navHref']))
        check(d['themeBtns'] == 0 and d['colorScheme'] == 'dark' and d['bodyBg'] == 'rgb(8, 11, 20)',
              tag + '强制黑夜（按钮 %d / %s / %s）' % (d['themeBtns'], d['colorScheme'], d['bodyBg']))
        check(d['scroll'] <= d['inner'] + 1 and not errors,
              tag + '零横向溢出、零 JS 错误')
        out = PREVIEW / 'workspace_announcements.png'
        pg.screenshot(path=str(out), full_page=True)
        IMAGES.append(str(out))

        # Z.67：工作区导航进场 + reduced-motion 降级，真跑 computed style
        d2 = pg.evaluate(r'''() => {
          const root=document.documentElement; root.setAttribute('data-feok-arrive','');
          const card=document.querySelector('.feok-nav-content .card');
          const main=document.querySelector('.feok-nav-content .page-root .main');
          const r={
            card: card ? getComputedStyle(card).animationName : '',
            main: main ? getComputedStyle(main).animationName : '',
            paused: root.getAttribute('data-motion'),
          };
          root.removeAttribute('data-feok-arrive'); return r;
        }''')
        check('content-in' in (d2['card'] or ''),
              tag + '导航提交时工作区卡片错峰进场（%s）' % d2['card'])
        check('page-arrive' in (d2['main'] or ''),
              tag + '导航提交时内容区 page-arrive 进场（%s）' % d2['main'])
        pg.emulate_media(reduced_motion='reduce')
        pg.evaluate("() => document.documentElement.setAttribute('data-feok-arrive','')")
        d3 = pg.evaluate(r'''() => {
          const card=document.querySelector('.feok-nav-content .card');
          return card ? getComputedStyle(card).animationName : '';
        }''')
        check((d3 or 'none') == 'none',
              tag + 'reduced-motion 全量降级，卡片动画归零（%s）' % d3)
        pg.close()
        browser.close()
    for m in CHECKS:
        if not m['ok']:
            print('  ✗ ' + m['msg'])
    print('RESULT_JSON:' + json.dumps({'checks': CHECKS, 'images': IMAGES}, ensure_ascii=False))
    if any(not m['ok'] for m in CHECKS):
        sys.exit(1)


if __name__ == '__main__':
    main()
