#!/usr/bin/env python3
"""Z.155 · 赞助页前端验收：两个渠道真展示、二维码真可扫、未登录可访问

站长口径：「这两个是赞助渠道，开一个赞助页，就说会用于续费域名」。
真打开 /sponsor（dist/client 真实构建产物），未登录态 mock，断言：
  · 文案只说「会用于续费域名」；两个渠道各一张码，图片不破
  · /sponsor 不跳 /login（公开页）；侧栏与落地页能找到入口
  · 两张码用 OpenCV 真解码，解出的收款链接与页面渠道对应
  · 手机零溢出、零 JS 错误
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

CONFIG = dict(g['CONFIG'])

def handler(route):
    p = route.request.url.split('noxc.local', 1)[-1].split('?')[0]
    if p.startswith('/api/auth/me'):
        # 公开页验收：未登录态，看页面会不会把访客踢去 /login
        return route.fulfill(status=200, content_type='application/json',
                             body=json.dumps({'success': False, 'user': None}))
    return base_handler(route)

# ── A. 静态 ──
ci = (ROOT/'.github/workflows/deploy.yml').read_text(encoding='utf-8')
check('z155-sponsor-audit.py' in ci, 'A1 本验收挂进 CI')

# ── B. 二维码真解码（cv2 可用时；CI 无 cv2 则跳过并说明） ──
try:
    import cv2
    qr = cv2.QRCodeDetector()
    for key, want in [('alipayhk', 'alipay.hk'), ('alipay', 'qr.alipay.com')]:
        f = ROOT/'public'/'img'/'sponsor'/f'{key}.png'
        txt, _, _ = qr.detectAndDecode(cv2.imread(str(f), cv2.IMREAD_GRAYSCALE))
        check(bool(txt) and ('alipay' in txt.lower()),
              'B1 %s.png 真解码出支付宝收款链接（%.60s…）' % (key, txt or 'FAILED'))
        if key == 'alipayhk': check('alipay.hk' in txt, 'B2 AlipayHK 码含 alipay.hk 收款域')
        if key == 'alipay': check('qr.alipay.com' in txt, 'B2 内地支付宝码含 qr.alipay.com')
    # 反向对照：随便一张非二维码图不能解出内容，证明解码器不是恒真
    logo = ROOT/'public'/'img'/'logo.png'
    t2, _, _ = qr.detectAndDecode(cv2.imread(str(logo), cv2.IMREAD_GRAYSCALE))
    check(not t2, 'B3 反向对照：普通图片解不出二维码（检测有效）')
except ImportError:
    print('  · cv2 不可用，跳过后段二维码真解码（静态路径仍由后端回归覆盖）', file=sys.stderr)

# ── C. Chromium 真跑 ──
with sync_playwright() as pw:
    br = pw.chromium.launch(**LAUNCH)
    errs = []
    pg = br.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: errs.append(str(e)[:180]))
    pg.route('**/*', handler)
    pg.goto('http://noxc.local/sponsor', wait_until='domcontentloaded')
    pg.wait_for_timeout(1500)
    check(pg.url.rstrip('/').endswith('/sponsor'), 'C1 未登录访客停在 /sponsor，不被踢到 /login')
    body = pg.locator('body').inner_text()
    check('赞助支持' in body and '会用于续费域名' in body, 'C2 页面写明「赞助款会用于续费域名」')
    check('AlipayHK' in body and '支付宝' in body, 'C3 两个赞助渠道都可见')
    d = pg.evaluate("""() => {
      const imgs = [...document.querySelectorAll('[data-sponsor-qr]')];
      return {n: imgs.length, keys: imgs.map(e => e.dataset.sponsorQr),
        alive: imgs.filter(e => e.complete && e.naturalWidth > 0).length,
        srcs: imgs.map(e => e.getAttribute('src')),
        nav: [...document.querySelectorAll('#sidebar a')].some(a => a.getAttribute('href') === '/sponsor'),
        cards: document.querySelectorAll('.card').length};
    }""")
    check(d['n'] == 2 and set(d['keys']) == {'alipayhk', 'alipay'},
          'C4 正好两张收款码（AlipayHK / 支付宝）')
    check(d['alive'] == 2 and all('/img/sponsor/' in s for s in d['srcs']),
          'C5 两张码真实加载成功，无破图')
    check(d['cards'] >= 3, 'C6 说明卡 + 两张渠道卡都在')
    check(d['nav'], 'C7 侧栏有 /sponsor 入口')
    pg.screenshot(path=str(PREVIEW/'z155_sponsor_desktop.png'), full_page=True)

    m = br.new_page(viewport={'width': 390, 'height': 844})
    m.on('pageerror', lambda e: errs.append(str(e)[:180]))
    m.route('**/*', handler)
    m.goto('http://noxc.local/sponsor', wait_until='domcontentloaded'); m.wait_for_timeout(1400)
    ov = m.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
    check(ov <= 2, 'C8 手机视口零横向溢出（%dpx）' % ov)
    m.screenshot(path=str(PREVIEW/'z155_sponsor_mobile.png'), full_page=True)
    m.close()
    check(not errs, 'C9 全程零 JS 错误' + (errs[0] if errs else ''))
    br.close()

for c in CHECKS: print(('  ✓ ' if c['ok'] else '  ✗ ') + c['msg'])
fails = [c for c in CHECKS if not c['ok']]
print('Z.155 赞助页前端验收：%d 通过，%d 失败' % (len(CHECKS)-len(fails), len(fails)))
(PREVIEW/'z155_sponsor_audit.json').write_text(
    json.dumps({'checks': len(CHECKS), 'failed': len(fails)}, indent=1))
if fails: sys.exit(1)
