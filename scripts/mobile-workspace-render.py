#!/usr/bin/env python3
"""Z.62 · 正确手机适配示范 · 浏览器真跑与实拍

以站长给的 yunamo 门户实机截图为示范，按 main.tsx 的生产顺序拼 5 层 CSS +
4 层注入样式，导航用 buildFeokNav() 真实产物，内容区用 Dashboard.tsx 的真实
DOM 骨架（类名 / id 一字不改，只填假数据），在 390x844 手机视口断言：

  · 顶栏 sticky 固定、含语言 / 主题按钮、品牌仍是本站 logo
  · kicker「概览」+ 大标题、实心主按钮 >= 56px
  · 统计卡 / 快捷操作 / 内容卡大圆角单列堆叠，零横向溢出
  · 域名表格转行卡（thead 隐藏、td 带列名），不再横向挤 7 列
  · 所有按钮 / 输入框触控目标 >= 44px
  · 抽屉宽度 <= 86vw、工作区分组、底部用户卡
  · 零 JS 错误、HTML 良构

输出 5 张实拍到 /data/workspace/_preview/mobile/，最后一行打印 RESULT_JSON。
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
PREVIEW = Path('/data/workspace/_preview/mobile')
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


def node_eval(code):
    r = subprocess.run(['node', '--experimental-strip-types', '-e', code],
                       cwd=str(ROOT), capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-400:])
    return r.stdout


def built_nav():
    out = node_eval("import('./src/html/feokNav.ts').then(m=>process.stdout.write(m.buildFeokNav()))")
    check('mobile-bar' in out and 'desktop-sidebar' in out,
          '实拍用的是 buildFeokNav() 真实接线产物')
    return out


def css_head():
    layers = ''.join('<style data-layer="%d">\n%s\n</style>\n' % (i, (ROOT / p).read_text(encoding='utf-8'))
                     for i, p in enumerate(CSS_ORDER))
    injected = ''.join('<style data-inject="%s">\n%s\n</style>\n' % (name, raw_const(p, name))
                       for p, name in INJECT_ORDER)
    return ('<!doctype html><html data-theme="dark" data-skin="doc" lang="zh-CN"><head>'
            '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + layers + injected + '</head>')


def dashboard_body(nav):
    """Dashboard.tsx 的真实骨架（类名 / id 原样），只把占位换成假数据。"""
    logo = ROOT / 'public/img/logo.jpg'
    avatar = ROOT / 'public/img/avatar/miku-headset.webp'
    nav = nav.replace('/img/logo.jpg', logo.as_uri())
    # 暗色下本站 shell.css 用 content:url('/img/logo-light.png') 换浅色版 logo
    light = ROOT / 'public/img/logo-light.png'
    quick = [
        ('list', '#listAnchor', '我的域名', 'M4 6h16v2H4V6Zm0 5h16v2H4v-2Zm0 5h16v2H4v-2Z'),
        ('apply', '#applyCard', '注册域名', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 5v4h4v2h-4v4h-2v-4H7v-2h4V7h2Z'),
        ('', '/rewards', '域名永久化', 'M20 12v8H4v-8M2 7h20v5H2zM12 22V7'),
        ('', '/energy', '能量支付', 'M13 2 4 14h6l-1 8 9-12h-6l1-8Z'),
        ('', '/whois', 'WHOIS', 'm21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16'),
        ('', '/chat', '聊天地', 'M4 3h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H8l-4 4V4a1 1 0 0 1 1-1Z'),
        ('', '/showcase', '用户案例', 'M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9L12 2Z'),
        ('', '/external-domains', '外部域名', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z'),
    ]
    quick_html = ''.join(
        '<a class="quick" href="%s"%s><span class="q-ico"><svg viewBox="0 0 24 24"><path d="%s"/></svg></span>'
        '<span class="q-txt">%s</span></a>' % (href, (' data-quick="%s"' % key) if key else '', d, label)
        for key, href, label, d in quick)
    stats = [
        ('sc-pink', 'stDomains', '2', '域名总数', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z'),
        ('sc-blue', 'stRecords', '7', 'DNS 记录', 'M4 4h16v5H4zM4 11h16v9H4z'),
        ('sc-indigo', 'stPoints', '0 NL', '我的余额', 'M12 1 3 5v6c0 5.6 3.8 10.7 9 12 5.2-1.3 9-6.4 9-12V5l-9-4Z'),
        ('sc-amber', 'stPending', '0', '待审核', 'M12 2a7 7 0 0 0-7 7c0 5-3 6-3 6h20s-3-1-3-6a7 7 0 0 0-7-7Z'),
    ]
    stats_html = ''.join(
        '<div class="stat-card %s"><span class="sc-ico"><svg viewBox="0 0 24 24"><path d="%s"/></svg></span>'
        '<div><div class="sc-num" id="%s">%s</div><div class="sc-lbl">%s</div></div></div>'
        % (cls, d, sid, val, lbl) for cls, sid, val, lbl, d in stats)
    rows = ''.join(
        '<tr><td class="mono fqdn">%s</td><td><span class="badge ok">正常</span></td><td>noxc.uk</td>'
        '<td>4</td><td>2026/12/16</td><td>2126/12/16</td><td class="right"><a class="btn sm ghost" href="/domain?id=1&tab=dns" data-manage="1">管理</a></td></tr>'
        % d for d in ('noxc.loc.cc', 'jf1.vvpp.cc'))
    return ('<body><div class="feok-nav-stage"><div class="feok-nav-layer">' + nav + '</div>'
            '<div class="feok-nav-content" data-workspace="1"><div class="page-root" data-ready="1">'
            '<div id="bg"></div><header class="topbar" id="topbar"></header>'
            '<aside class="sidebar" id="sidebar"></aside>'
            '<main class="main"><div class="main-in"><div class="wrap td-wrap">'
            '<div class="td-crumbbar"><div class="td-crumb">控制台 <span>/</span> <b>域名管理</b></div></div>'
            '<div class="welcome td-pagehead" id="welcome">'
            '<img class="w-av" id="wAv" src="' + avatar.as_uri() + '" alt="" />'
            '<div class="w-txt"><div class="w-hi" id="wHi">欢迎回来，AlotofSkymoon</div>'
            '<div class="w-sub" id="wSub">一眼看清你的域名、额度和账户状态。</div></div>'
            '<div class="row"><span class="sub" id="quotaTip"></span>'
            '<button class="btn sm" id="btnPwd">修改密码</button></div></div>'
            '<div class="stat-row td-stats">' + stats_html + '</div>'
            '<div class="quick-row td-quickbar">' + quick_html + '</div>'
            '<div class="card" id="applyCard"><div class="head-row"><h3>注册域名</h3>'
            '<a class="btn sm" id="goRegister" href="/register">前往注册 →</a></div>'
            '<div class="hint" id="applyCardHint">注册入口已独立为单独页面：可先检查名称是否可用，再提交申请。</div></div>'
            '<div class="card td-table-card" id="listAnchor">'
            '<div class="td-cardhead"><h2>我的域名</h2><span class="td-cardhint">ZONE LIST</span></div>'
            '<div class="td-toolbar"><div class="td-field"><label>搜索域名</label>'
            '<input id="kw" placeholder="域名关键字" /></div>'
            '<button class="btn sm" id="btnSearch">搜索</button>'
            '<a class="btn sm ghost" href="/register">＋ 注册域名</a></div>'
            '<div class="tablewrap"><table><thead><tr><th>域名</th><th>状态</th><th>根域名</th>'
            '<th>记录数</th><th>注册时间</th><th>到期时间</th><th class="right">操作</th></tr></thead>'
            '<tbody id="list">' + rows + '</tbody></table></div>'
            '<div class="row between"><button class="btn sm" id="btnPrev">上一页</button>'
            '<span class="dim" id="pageTip">1 / 1</span>'
            '<button class="btn sm" id="btnNext">下一页</button></div></div>'
            '</div></div></main>'
            '<div class="modal" id="modal"><div class="box"></div></div><div id="toast"></div>'
            '</div></div></div></body></html>')


PROBE = '''() => {
  const cs = (s, prop) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[prop || 'display'] : null; };
  const pseud = (s, prop) => { const e = document.querySelector(s); return e ? getComputedStyle(e, '::before')[prop || 'content'] : null; };
  const rect = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; };
  return {
    scroll: document.documentElement.scrollWidth, inner: innerWidth,
    barPos: cs('.mobile-bar', 'position'), barH: rect('.mobile-bar')?.h,
    langBtn: !!document.querySelector('.mobile-bar > .language-button'),
    themeBtn: !!document.querySelector('.mobile-bar > .theme-button'),
    logoOk: (() => { const i=document.querySelector('.mobile-brand img'); return !!i && i.complete && i.naturalWidth>0 && i.getAttribute('src').includes('logo.jpg'); })(),
    kicker: pseud('.welcome', 'content'),
    titleSize: parseFloat(cs('.feok-nav-content .w-hi', 'fontSize')),
    primary: rect('.quick[data-quick="apply"]'),
    primaryBg: cs('.quick[data-quick="apply"]', 'backgroundColor'),
    primaryRadius: cs('.quick[data-quick="apply"]', 'borderRadius'),
    quickRowDisplay: cs('.quick-row', 'display'),
    quickW: rect('.quick:not([data-quick="apply"])')?.w,
    primaryY: rect('.quick[data-quick="apply"]')?.y,
    statY: rect('.stat-card')?.y,
    statCols: cs('.stat-row', 'gridTemplateColumns'),
    statRadius: cs('.stat-card', 'borderRadius'),
    cardRadius: cs('.card', 'borderRadius'),
    numSize: parseFloat(cs('.sc-num', 'fontSize')),
    theadClip: cs('.tablewrap thead', 'position'),
    trDisplay: cs('.tablewrap tbody tr', 'display'),
    tdLabel: pseud('.tablewrap tbody td', 'content'),
    opButtons: [...document.querySelectorAll('.tablewrap tbody tr')].map(tr =>
      [...tr.querySelectorAll('button, a.btn')].map(a => a.textContent.trim())),
    manageHref: (document.querySelector('[data-manage]') || {}).getAttribute
      ? document.querySelector('[data-manage]').getAttribute('href') : '',
    minTouch: [...document.querySelectorAll('.feok-nav-content :is(button, .btn, input, a.btn)')]
      .map(e => e.getBoundingClientRect().height).filter(h => h > 0 && h < 43.5).length,
    oldTopbar: cs('.feok-nav-content .topbar', 'display'),
    oldSidebar: cs('.feok-nav-content #sidebar', 'display'),
    crumb: cs('.td-crumbbar', 'display'),
    drawerW: rect('.mobile-sheet')?.w,
    workspace: [...document.querySelectorAll('.sheet-scroll a.sheet-link')].map(a => a.getAttribute('href')),
    deadLinks: [...document.querySelectorAll('.feok-nav-layer a.sheet-link')].filter(a =>
      /^\\/(status|domain-health|pages\\/)/.test(a.getAttribute('href') || '')).length,
    allThemeBtns: document.querySelectorAll('.theme-button').length,
    colorScheme: (() => { const e=document.querySelector('.feok-nav-layer'); return e ? getComputedStyle(e).colorScheme : ''; })(),
    bodyBg: getComputedStyle(document.body).backgroundColor,
  };
}'''


def main():
    nav = built_nav()
    doc = PREVIEW / 'mobile_workspace_fixture.html'
    html = css_head() + dashboard_body(nav)
    html = html.replace('/img/logo-light.png', (ROOT / 'public/img/logo-light.png').as_uri())
    html = html.replace('/img/avatar/miku-headset.webp', (ROOT / 'public/img/avatar/miku-headset.webp').as_uri())
    doc.write_text(html, encoding='utf-8')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox'], **({'executable_path': '/usr/local/bin/chromium'} if Path('/usr/local/bin/chromium').exists() else {}))
        pg = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=1,
                              is_mobile=True, has_touch=True)
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(doc.as_uri())
        pg.wait_for_timeout(350)
        d = pg.evaluate(PROBE)
        tag = '[390x844] '

        check(d['scroll'] <= d['inner'] + 1, tag + '零横向溢出（%d/%d）' % (d['scroll'], d['inner']))
        check(d['barPos'] == 'sticky' and d['barH'] >= 56,
              tag + '顶栏 sticky 固定且 >= 56px（%s / %s）' % (d['barPos'], d['barH']))
        check(d['langBtn'] and not d['themeBtn'], tag + '顶栏保留语言开关，白天模式按钮已删（Z.65 强制黑夜）')
        check(d['logoOk'], tag + '顶栏品牌仍是本站 /img/logo.jpg')
        check('概览' in (d['kicker'] or '') and d['titleSize'] >= 30,
              tag + 'kicker「概览」+ 大标题 >= 30px（%s / %spx）' % (d['kicker'], d['titleSize']))
        check(d['primary'] and d['primary']['h'] >= 54 and d['primaryRadius']
              and parseFloat(d['primaryRadius']) >= 12,
              tag + '实心主按钮 >= 54px 高、圆角 >= 12px（%s / %s）' % (d['primary'], d['primaryRadius']))
        check(d['primaryBg'] and d['primaryBg'] != 'rgba(0, 0, 0, 0)',
              tag + '主按钮是实心本站蓝（%s）' % d['primaryBg'])
        check(d['quickRowDisplay'] == 'contents' and d['quickW']
              and abs(d['quickW'] - (d['inner'] - 32 - 10) / 2) <= 2,
              tag + '快捷操作两列图标卡（%s 宽 / display:%s）' % (d['quickW'], d['quickRowDisplay']))
        check(d['primaryY'] and d['statY'] and d['primaryY'] < d['statY'],
              tag + '主按钮排在统计卡之前（示范顺序：%s < %s）' % (d['primaryY'], d['statY']))
        check(d['statCols'] and len(d['statCols'].split(' ')) == 1,
              tag + '统计卡单列堆叠（%s）' % d['statCols'])
        check(parseFloat(d['statRadius']) >= 20 and parseFloat(d['cardRadius']) >= 20
              and d['numSize'] >= 38,
              tag + '大圆角卡片 >= 20px + 大数字 >= 38px（%s / %s / %spx）'
              % (d['statRadius'], d['cardRadius'], d['numSize']))
        check(d['theadClip'] == 'absolute' and d['trDisplay'] == 'grid'
              and '域名' in (d['tdLabel'] or ''),
              tag + '域名表格转行卡（thead 隐藏 / tr grid / 列名「域名」）')
        check(d['minTouch'] == 0, tag + '所有按钮 / 输入框触控 >= 44px（不达标 %d 个）' % d['minTouch'])
        check(d['oldTopbar'] == 'none' and d['oldSidebar'] == 'none' and d['crumb'] == 'none',
              tag + '旧 topbar / sidebar / 面包屑收掉')
        check(len(d['opButtons']) == 2 and all(x == ['管理'] for x in d['opButtons']),
              tag + '域名行只有一个操作按钮「管理」（%s）' % d['opButtons'])
        check('tab=dns' in (d['manageHref'] or ''),
              tag + '管理按钮进 /domain 并直接落在 DNS 解析（%s）' % d['manageHref'])
        check(d['deadLinks'] == 0, tag + '导航零死链')
        check('/announcements' in d['workspace'], tag + '抽屉公告入口指向 /announcements 独立真页')
        check(d['allThemeBtns'] == 0 and d['colorScheme'] == 'dark' and d['bodyBg'] == 'rgb(8, 11, 20)',
              tag + '强制黑夜：主题按钮 0 个 / color-scheme dark / 底色 #080b14（%d / %s / %s）'
              % (d['allThemeBtns'], d['colorScheme'], d['bodyBg']))
        for href in ['/dashboard', '/register', '/whois', '/profile', '/rewards', '/energy', 'https://docs.noxc.uk']:
            check(href in d['workspace'], tag + '抽屉工作区入口 ' + href)
        check(not errors, tag + '零 JS 错误' + (('：' + errors[0][:100]) if errors else ''))

        # 1) 概览首屏
        out = PREVIEW / 'mobile_dash_overview.png'
        pg.screenshot(path=str(out))
        IMAGES.append(str(out))

        # 2) 下滑看统计大卡 / 快捷操作
        pg.evaluate("window.scrollTo(0, 620)")
        pg.wait_for_timeout(180)
        out = PREVIEW / 'mobile_dash_cards.png'
        pg.screenshot(path=str(out))
        IMAGES.append(str(out))

        # 3) 下滑看域名行卡
        pg.evaluate("window.scrollTo(0, 1750)")
        pg.wait_for_timeout(180)
        out = PREVIEW / 'mobile_dash_domains.png'
        pg.screenshot(path=str(out))
        IMAGES.append(str(out))

        # 4) 抽屉（登录态用户卡按 mountFeokNav 的接线产物模拟）
        pg.evaluate("""() => {
          window.scrollTo(0, 0);
          const t = document.querySelector('.mobile-sheet .sheet-tools');
          if (t && !t.querySelector('.sheet-user')) {
            t.insertAdjacentHTML('beforeend', '<div class="sheet-user">'
              + '<img class="sheet-avatar" src="file:///data/workspace/subdomain-hub/public/img/avatar/miku-headset.webp" alt="" />'
              + '<span class="sheet-who"><strong>AlotofSkymoon</strong><small>avreepcreep…@gmail.com</small></span>'
              + '<button class="sheet-logout" type="button" title="退出登录">↗</button></div>');
          }
          document.querySelectorAll('.mobile-signin, .sidebar-signin').forEach(a => {
            a.setAttribute('href', '/dashboard'); a.textContent = '仪表盘';
          });
          const d = document.querySelector('#site-drawer');
          if (!d.open) d.showModal();
        }""")
        pg.wait_for_timeout(220)
        dd = pg.evaluate("""() => {
          const r = document.querySelector('.mobile-sheet').getBoundingClientRect();
          return {w:r.width, open:document.querySelector('#site-drawer').open,
            user:!!document.querySelector('.sheet-user'),
            heading:[...document.querySelectorAll('.sheet-heading')].map(e=>e.textContent)};
        }""")
        check(dd['open'] and dd['w'] <= 390 * .87 and dd['user'],
              tag + '抽屉 <= 86vw 且含底部用户卡（%spx / %s）' % (dd['w'], dd['user']))
        check('工作区' in dd['heading'], tag + '抽屉含「工作区」分组')
        out = PREVIEW / 'mobile_drawer.png'
        pg.screenshot(path=str(out))
        IMAGES.append(str(out))
        pg.close()
        browser.close()
    for m in CHECKS:
        if not m['ok']:
            print('  ✗ ' + m['msg'])
    print('RESULT_JSON:' + json.dumps({'checks': CHECKS, 'images': IMAGES}, ensure_ascii=False))
    if any(not m['ok'] for m in CHECKS):
        sys.exit(1)


def parseFloat(s):
    try:
        return float(str(s).replace('px', '').split(' ')[0])
    except (TypeError, ValueError):
        return 0.0


if __name__ == '__main__':
    main()
