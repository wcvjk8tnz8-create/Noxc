#!/usr/bin/env python3
"""Z.154 · @nodeloc.com 前端不弹换邮箱遮罩、不被登录页规则拦

站长口径：「不要把 @nodeloc.com 封了」。
真点 /login 与 /dashboard：允许邮箱清单含 nodeloc.com、无强制换邮箱弹窗、
邮箱登录仍在、零 JS 错误、手机零溢出。
"""
import json, sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr); sys.exit(0)
src = Path('scripts/z117-fullsite-audit.py').read_text(encoding='utf-8')
g = {'__name__': 'z117_base', '__file__': 'scripts/z117-fullsite-audit.py'}
exec(src[:src.find('\ndef main():')], g)
LAUNCH, base_handler = g['LAUNCH'], g['handler']
ROOT = Path(__file__).resolve().parent.parent
PREVIEW = Path('/data/workspace/_preview'); PREVIEW.mkdir(parents=True, exist_ok=True)
CHECKS = []
def check(v, msg): CHECKS.append({'ok': bool(v), 'msg': msg})

DOMAINS = ['gmail.com', 'googlemail.com', 'qq.com', 'hotmail.com', 'outlook.com', 'foxmail.com', 'nodeloc.com']
POL = {'emailSignupEnabled': False, 'roundCorners': True, 'siteStylePath': '/site-style',
       'oauthEmailDomains': DOMAINS, 'oauthEmailChangeDays': 14}
CONFIG = dict(g['CONFIG'], sitePolicy=POL)
USER = dict(g['USER'], email='staff@nodeloc.com')
MODE = {'anon': False}

def handler(route):
    p = route.request.url.split('noxc.local', 1)[-1].split('?')[0]
    def js(o): return route.fulfill(status=200, content_type='application/json',
                                    body=json.dumps(o, ensure_ascii=False))
    if p.startswith('/api/config'): return js(CONFIG)
    if p.startswith('/api/auth/me'):
        if MODE['anon']: return js({'success': False, 'user': None})
        return js({'success': True, 'user': USER,
                   'emailChange': {'required': False, 'expired': False,
                                   'deadline': 0, 'daysLeft': 0, 'allowedDomains': DOMAINS}})
    if p.startswith('/api/rules'):
        return js({'success': True, 'hint': '支持白名单邮箱，以及教育网邮箱（域名含 edu）注册',
                   'emailRules': DOMAINS})
    return base_handler(route)

# ── 静态 ──
ci = (ROOT/'.github/workflows/deploy.yml').read_text(encoding='utf-8')
check('z154-nodeloc-frontend-audit.py' in ci, 'A1 本验收挂进 CI')

with sync_playwright() as pw:
    br = pw.chromium.launch(**LAUNCH)
    errs = []
    pg = br.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: errs.append(str(e)[:180]))
    pg.route('**/*', handler)
    pg.goto('http://noxc.local/dashboard', wait_until='domcontentloaded')
    pg.wait_for_timeout(1600)
    check(pg.locator('#emailChangeOverlay').count() == 0
          and pg.locator('#emailChangeBanner').count() == 0,
          'B1 @nodeloc.com 账号不弹换邮箱遮罩 / 横幅')
    check(pg.locator('#topbar').count() == 1 and pg.locator('#sidebar').count() == 1,
          'B2 控制台外壳正常，账号没被挡')
    pg.screenshot(path=str(PREVIEW/'z154_nodeloc_dashboard.png'))

    MODE['anon'] = True   # 已登录态会把 /login 跳到控制台，先以访客真测登录页
    pg.goto('http://noxc.local/login', wait_until='domcontentloaded'); pg.wait_for_timeout(1500)
    check(pg.locator('#emailChangeOverlay').count() == 0, 'B3 登录页也不弹换邮箱遮罩')
    # 邮箱注册关闭的站点，邮箱登录表单仍在
    b = pg.evaluate("""() => {const v=s=>{const e=document.querySelector(s);if(!e)return false;
      const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).display!=='none';};
      return v('#paneLogin') && v('#lEmail');}""")
    check(b, 'B4 邮箱登录表单仍在（不被 @nodeloc.com 规则误挡）')
    pg.screenshot(path=str(PREVIEW/'z154_nodeloc_login.png'))
    MODE['anon'] = False

    m = br.new_page(viewport={'width': 390, 'height': 844})
    m.on('pageerror', lambda e: errs.append(str(e)[:180]))
    m.route('**/*', handler)
    m.goto('http://noxc.local/dashboard', wait_until='domcontentloaded'); m.wait_for_timeout(1500)
    ov = m.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
    check(ov <= 2, f'C1 手机视口零横向溢出（{ov}px）')
    m.close()
    check(not errs, 'C2 全程零 JS 错误' + (errs[0] if errs else ''))
    br.close()

for c in CHECKS: print(('  ✓ ' if c['ok'] else '  ✗ ') + c['msg'])
fails = [c for c in CHECKS if not c['ok']]
print('Z.154 @nodeloc.com 前端验收：%d 通过，%d 失败' % (len(CHECKS)-len(fails), len(fails)))
(PREVIEW/'z154_audit.json').write_text(json.dumps({'checks': len(CHECKS), 'failed': len(fails)}, indent=1))
if fails: sys.exit(1)
