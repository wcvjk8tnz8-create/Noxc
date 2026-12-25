#!/usr/bin/env python3
"""Z.117 · 全站真实页面巡检：dist/client 构建产物 × 全部 ROUTES × 2 视口

站长口径：「你去看你的所有页面 你就知道什么没做好了」。
之前的巡检跑的是历史夹具 / 单页实拍，没有覆盖当前真实站点的全部路由。
本脚本用真实构建产物逐页 goto，已登录态 mock /api/*，收集：
  · 文字：undefined / NaN / [object Object]
  · 空壳：可见正文过短、可见卡片 0
  · 外框：横向溢出、元素越过右边界、巨大 SVG、破图
  · 主题：初版羊皮纸令牌、深色块残留、后期注入元素
  · 按钮：可见按钮 <44px（手机视口）
  · 运行：零 JS 错误
报告写 /data/workspace/_preview/z117_fullsite_audit.json
"""
import json
import shutil
import sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr)
    sys.exit(0)

EXE = next((p for p in ['/usr/local/bin/chromium', shutil.which('google-chrome'),
                        shutil.which('chromium')] if p and Path(p).exists()), None)
LAUNCH = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
if EXE:
    LAUNCH['executable_path'] = EXE

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist' / 'client'
PREVIEW = Path('/data/workspace/_preview')
PREVIEW.mkdir(parents=True, exist_ok=True)
ASSETS = {str(p.relative_to(DIST)): p.read_bytes() for p in DIST.rglob('*') if p.is_file()}
SHELL = (DIST / 'index.html').read_bytes()  # 缓存，避免运行中读文件

# 从 App.tsx ROUTES 抄来的真实路由（去掉 .html 别名）
ROUTES = [
    '/', '/login', '/dashboard', '/domain', '/register', '/checkout', '/whois',
    '/admin', '/chat', '/tickets', '/transfer', '/rewards', '/profile', '/terms',
    '/report', '/showcase', '/energy', '/api-console',
    '/orders', '/balance', '/coupons', '/invite', '/ads', '/announcements',
    '/open-login',
]

CONFIG = {
    'success': True, 'siteName': 'Noxc', 'rootDomain': 'noxc.uk',
    'rootDomains': ['noxc.uk', 'fj.kg', 'awa.bz'], 'partnerRoots': ['fj.kg', 'awa.bz'],
    'partnerFreeRoots': ['fj.kg'], 'partnerFreeActive': True,
    'freeRegister': True, 'pausedRoots': [], 'recordTypes': ['A', 'AAAA', 'CNAME'],
    'publicStats': {'domains': 828, 'users': 618, 'roots': 3},
}
USER = {'id': 1, 'email': 'a@b.c', 'role': 'admin', 'status': 'active', 'quota': 55}
EMPTY = {'success': True, 'user': USER, 'items': [], 'keys': [], 'total': 0,
         'hasMore': False, 'balance': 0, 'points': 0}


def handler(route):
    u = route.request.url
    path = u.split('noxc.local', 1)[-1].split('?')[0]
    def js(obj):
        return route.fulfill(status=200, content_type='application/json',
                             body=json.dumps(obj, ensure_ascii=False))
    if path.startswith('/api/config'):
        return js(CONFIG)
    if path.startswith('/api/admin/stats'):
        return js({'success': True, 'users': 628, 'subdomains': 830, 'pending': 0,
                   'records': 1240, 'locked': 3, 'rootDomain': 'noxc.uk'})
    if path.startswith('/api/auth/me'):
        return js({'success': True, 'user': USER})
    if path.startswith('/api/oauth-apps'):
        return js({'success': True, 'requests': [], 'apps': [], 'consents': [],
                   'scopes': ['user:read'], 'endpoints': {'discovery': '/.well-known/oauth-authorization-server'},
                   'pkce': 'S256 强制'})
    if path.startswith('/api/ads/active'):
        return js({'success': True, 'enabled': False, 'items': []})
    # 按真实接口形态补齐，避免把 mock 缺字段误报成页面 bug
    if path.startswith('/api/subdomains'):
        return js({**EMPTY, 'quota': 55, 'used': 0, 'quotaUnlimited': False,
                   'rejected': 0, 'pendingApplication': None})
    if path.startswith('/api/points/me'):
        return js({'success': True, 'points': 0, 'unlimited': False,
                   'rules': {'checkin': 5, 'domainCost': 1, 'shortCost': 10}})
    if path.startswith('/api/profile'):
        return js({'success': True, 'domains': 0, 'profile': {}})
    if path.startswith('/api/tickets'):
        return js({**EMPTY, 'page': 1, 'pages': 1})
    if path.startswith('/api/terms'):
        return js({'success': True, 'version': '1.0', 'lang': 'zh', 'sections': []})
    if path.startswith('/api/api-keys'):
        return js({**EMPTY, 'endpoints': [{'method': 'GET', 'path': '/api/whois', 'desc': 'WHOIS'}]})
    if path.startswith('/api/quota-request/mine'):
        return js({'success': True, 'quota': 55, 'quotaUnlimited': False, 'used': 0,
                   'canApply': True, 'hasPending': False})
    if path.startswith('/api/oauth/provider'):
        return js({'success': True, 'provider': 'Noxc', 'version': 'oauth2', 'scopes': ['user:read', 'domains:read'], 'endpoints': {}, 'discovery': '', 'docs': '', 'note': ''})
    if path.startswith('/api/'):
        return js(EMPTY)
    rel = path.lstrip('/') or 'index.html'
    if rel in ASSETS:
        ct = ('text/html' if rel.endswith('.html') else
              'text/javascript' if rel.endswith('.js') else
              'text/css' if rel.endswith('.css') else
              'image/png' if rel.endswith('.png') else
              'image/webp' if rel.endswith('.webp') else 'application/octet-stream')
        return route.fulfill(status=200, content_type=ct, body=ASSETS[rel])
    # 非页面静态资源缺失直接 404，不能把 html 当 js/css 返回把页面打挂
    if rel.endswith(('.js', '.css', '.png', '.jpg', '.webp', '.svg', '.woff2', '.ico')):
        return route.fulfill(status=404, body='')
    return route.fulfill(status=200, content_type='text/html', body=SHELL)


PROBE = r"""() => {
  const q = s => document.querySelector(s);
  const n = s => document.querySelectorAll(s).length;
  const vis = e => { const r = e.getBoundingClientRect(), c = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none'; };
  const txt = (document.body.innerText || '').trim();
  const badWords = ['undefined', 'NaN', '[object Object]'].filter(w => txt.includes(w));
  const hugeSvg = [...document.querySelectorAll('svg')].filter(e => vis(e))
    .map(e => Math.round(e.getBoundingClientRect().width)).filter(w => w > 100);
  const overRight = [...document.querySelectorAll('body *')].filter(e => {
    if (!vis(e)) return false;
    const r = e.getBoundingClientRect();
    if (r.right <= innerWidth + 3 || r.width >= innerWidth * 3) return false;
    let p = e.parentElement;
    while (p && p !== document.body) {
      const o = getComputedStyle(p).overflowX;
      if (o === 'auto' || o === 'scroll' || o === 'hidden') return false;
      p = p.parentElement;
    }
    return true;
  }).slice(0, 5).map(e => e.tagName + '.' + (e.className || '').toString().slice(0, 40));
  const btns = [...document.querySelectorAll('button, a.btn, .rv-pill')].filter(vis);
  const smallBtns = btns.filter(e => e.getBoundingClientRect().height > 0
    && e.getBoundingClientRect().height < 44).length;
  const imgs = [...document.querySelectorAll('img')].filter(vis);
  const brokenImgs = imgs.filter(e => !e.complete || e.naturalWidth === 0).length;
  const cs = getComputedStyle(document.documentElement);
  const darkBlocks = [...document.querySelectorAll('div, section, main, aside, table, .card')]
    .filter(e => { if (!vis(e) || e.classList.contains('rv-term')) return false;
      const c = getComputedStyle(e).backgroundColor;
      const m = c.match(/rgba?\((\d+), (\d+), (\d+)/); if (!m) return false;
      const [r, g, b] = [+m[1], +m[2], +m[3]];
      const a = c.includes('rgba') ? parseFloat(c.split(',')[3]) : 1;
      return a > .5 && r < 70 && g < 70 && b < 70;
    }).slice(0, 6).map(e => e.tagName + '.' + (e.className || '').toString().slice(0, 40));
  return {
    title: document.title,
    paper: cs.getPropertyValue('--rv-paper').trim(),
    textLen: txt.length, badWords,
    cards: [...document.querySelectorAll('.card, .rv-card, .stat, .stat-card')].filter(vis).length,
    buttons: btns.length, smallBtns,
    smallSamples: btns.filter(e => e.getBoundingClientRect().height > 0
      && e.getBoundingClientRect().height < 44).slice(0, 5)
      .map(e => e.tagName + '.' + (e.className || '').toString().slice(0, 50)
        + ':' + Math.round(e.getBoundingClientRect().height)),
    hugeSvg, overRight, brokenImgs, imgCount: imgs.length,
    darkBlocks,
    injectedStyles: n('style[id^="noxc-"]'),
    aurora: n('#gl-aurora'), adSpot: n('#noxc-ad-spot'),
    scrollH: document.documentElement.scrollHeight,
    scrollW: document.documentElement.scrollWidth, inner: innerWidth,
  };
}"""


def main():
    report = {'routes': [], 'issues': []}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(**LAUNCH)
        for vp in (390, 1440):
            ctx = browser.new_context(viewport={'width': vp, 'height': 900})
            page = ctx.new_page()
            errs = []
            page.on('pageerror', lambda e: errs.append(str(e)[:200]))
            page.route('**/*', handler)
            for path in ROUTES:
                errs.clear()
                try:
                    page.goto('http://noxc.local' + path, wait_until='domcontentloaded')
                    page.wait_for_selector('.reverie-shell > *', timeout=6000)
                    page.wait_for_timeout(300)
                    d = page.evaluate(PROBE)
                except Exception as e:
                    report['issues'].append({'path': path, 'vp': vp, 'kind': 'load',
                                             'detail': str(e)[:200]})
                    continue
                row = {'path': path, 'vp': vp, **d, 'jsErrors': list(errs)}
                report['routes'].append(row)
                def add(kind, detail):
                    report['issues'].append({'path': path, 'vp': vp, 'kind': kind,
                                             'detail': detail})
                if errs: add('jsError', errs)
                if d['badWords']: add('badText', d['badWords'])
                if d['textLen'] < 120: add('emptyShell', d['textLen'])
                if d['scrollW'] > d['inner'] + 3:
                    add('overflow', [d['scrollW'], d['inner']])
                if d['overRight']: add('overRight', d['overRight'])
                if d['hugeSvg']: add('hugeSvg', d['hugeSvg'])
                if d['brokenImgs']: add('brokenImg', d['brokenImgs'])
                if d['darkBlocks']: add('darkBlock', d['darkBlocks'])
                if d['paper'] != '#f6f2e8': add('noReverieToken', d['paper'])
                if d['injectedStyles'] or d['aurora'] or d['adSpot']:
                    add('lateElement', [d['injectedStyles'], d['aurora'], d['adSpot']])
                if vp == 390 and d['smallBtns']:
                    # 首屏布局抖动不算 bug：复测一次，仍不达标才记，并带上元素样本
                    page.wait_for_timeout(260)
                    d2 = page.evaluate(PROBE)
                    if d2['smallBtns']:
                        add('smallButton', d2['smallSamples'] or d2['smallBtns'])
            ctx.close()
        browser.close()
    (PREVIEW / 'z117_fullsite_audit.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')
    print('巡检 %d 组（%d 路由 × 2 视口），%d 项问题' %
          (len(report['routes']), len(ROUTES), len(report['issues'])))
    agg = {}
    for it in report['issues']:
        agg.setdefault(it['kind'], []).append(it)
    for k, v in sorted(agg.items(), key=lambda x: -len(x[1])):
        print('  %-16s %3d 项  例：' % (k, len(v)))
        for it in v[:6]:
            print('       /%s @%s %s' % (it['path'], it['vp'],
                  json.dumps(it['detail'], ensure_ascii=False)[:130]))
    print('RESULT_JSON:' + json.dumps({'issues': len(report['issues']),
                                      'routes': len(report['routes']),
                                      'report': str(PREVIEW / 'z117_fullsite_audit.json')},
                                     ensure_ascii=False))
    if report['issues']:
        sys.exit(1)   # 发现问题即失败，不放假绿


main()
