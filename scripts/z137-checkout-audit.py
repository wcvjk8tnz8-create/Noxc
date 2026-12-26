#!/usr/bin/env python3
"""Z.137 · /checkout 真实构建产物 + Chromium 真点按钮验收

站长实拍「接口不存在 / 创建不了订单也不能支付」。
用 dist/client 真实产物逐场景 goto，mock 真实接口字段，真点按钮：
  · 免费窗口内：按钮「免费注册 →」跳 /register 预填，不发 NL 单
  · 限时价：按钮「创建订单并支付」真打 /api/energy/reserved/redeem 并跳收银台
  · 查名失败：明确原因 + 按钮禁用，不出现「接口不存在」
  · 390/1440 两视口零溢出、零 JS 错误
报告写 /data/workspace/_preview/z137_checkout_audit.json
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
SHELL = (DIST / 'index.html').read_bytes()

CONFIG = {'success': True, 'siteName': 'Noxc', 'rootDomain': 'noxc.uk',
          'rootDomains': ['noxc.uk', 'fj.kg'], 'partnerRoots': ['fj.kg'],
          'partnerFreeRoots': [], 'partnerFreeActive': False,
          'freeRegister': True, 'pausedRoots': [], 'recordTypes': ['A', 'AAAA'],
          'publicStats': {'domains': 828, 'users': 618, 'roots': 3}}
USER = {'id': 7, 'email': 'u@x.com', 'role': 'user', 'status': 'active', 'quota': 55}
EMPTY = {'success': True, 'user': USER, 'items': [], 'keys': [], 'total': 0,
         'hasMore': False, 'balance': 0, 'points': 0}

results = []
fails = []


def check(cond, msg):
    (results if cond else fails).append(msg)


def js(route, obj, status=200):
    return route.fulfill(status=status, content_type='application/json',
                         body=json.dumps(obj, ensure_ascii=False))


def quote(free=False, price=50.0):
    return {'success': True, 'fqdn': 'ifjf.fj.kg', 'root': 'fj.kg',
            'available': True, 'freeMode': free, 'nlOnly': not free,
            'applyPaused': False, 'singleCharBlocked': False,
            'message': '该域名可以注册',
            'nlReserve': {'price': 0 if free else price, 'enabled': not free,
                          'freeMode': free, 'partnerFreeMode': free}}


def run(pw, name, q, free, price, viewport, click=True):
    calls = []
    errors = []
    browser = pw.chromium.launch(**LAUNCH)
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)[:200]))

    def handler(route):
        u = route.request.url
        path = u.split('noxc.local', 1)[-1].split('?')[0]
        if path.startswith('/api/config'):
            return js(route, CONFIG)
        if path.startswith('/api/subdomains/check'):
            calls.append({'path': path, 'method': route.request.method})
            if q is None:
                return js(route, {'success': False, 'message': '查名服务暂不可用'}, 502)
            return js(route, q)
        if path.startswith('/api/energy/reserved/redeem'):
            calls.append({'path': path, 'method': route.request.method,
                          'body': route.request.post_data})
            return js(route, {'success': True, 'paymentUrl': 'https://pay.noxc.local/go',
                              'orderId': 'NLRVTEST', 'amount': price})
        if path.startswith('/api/auth/me'):
            return js(route, {'success': True, 'user': USER})
        if path.startswith('/api/ads/active'):
            return js(route, {'success': True, 'enabled': False, 'items': []})
        if path.startswith('/api/'):
            return js(route, EMPTY)
        if u.startswith('https://pay.noxc.local'):
            return route.fulfill(status=200, content_type='text/html', body='<html><body>CHECKOUT_OK</body></html>')
        rel = path.lstrip('/') or 'index.html'
        if rel in ASSETS:
            ct = ('text/html' if rel.endswith('.html') else
                  'text/javascript' if rel.endswith('.js') else
                  'text/css' if rel.endswith('.css') else 'application/octet-stream')
            return route.fulfill(status=200, content_type=ct, body=ASSETS[rel])
        if rel.endswith(('.js', '.css', '.png', '.jpg', '.webp', '.svg', '.woff2', '.ico')):
            return route.fulfill(status=404, body='')
        return route.fulfill(status=200, content_type='text/html', body=SHELL)

    page.route('**/*', handler)
    page.goto('https://noxc.local/checkout?label=ifjf&root=fj.kg', wait_until='networkidle')
    page.wait_for_timeout(500)

    txt = page.locator('body').inner_text()
    btn = page.locator('.checkout-actions button').first
    label = btn.inner_text()
    disabled = btn.is_disabled()
    overflow = page.evaluate('() => document.documentElement.scrollWidth > innerWidth + 2')

    check('接口不存在' not in txt, f'{name} · 不再出现「接口不存在」')
    check(not overflow, f'{name} · 零横向溢出')
    check(len(errors) == 0, f'{name} · 零 JS 错误 {errors[:1]}')

    if q is None:
        check(disabled and '查名服务暂不可用' in txt, f'{name} · 查名失败禁用按钮并给原因')
    elif free:
        check(not disabled and '免费注册' in label and '免费' in txt,
              f'{name} · 免费态按钮可点且标注免费')
        check(not any('/api/energy/reserved/redeem' in c['path'] for c in calls),
              f'{name} · 免费态不创建 NL 订单')
        if click:
            btn.click()
            page.wait_for_load_state('domcontentloaded')
            check('/register?label=ifjf' in page.url or '/register?' in page.url,
                  f'{name} · 真点后跳注册页预填（实际 {page.url}）')
    else:
        check(not disabled and '创建订单并支付' in label and 'NL 50.00' in txt,
              f'{name} · 限时价显示真实报价且按钮可点')
        if click:
            btn.click()
            page.wait_for_timeout(700)
            check(any(c['path'] == '/api/energy/reserved/redeem' and c['method'] == 'POST'
                      for c in calls), f'{name} · 真点按钮发出兑换单请求')
            check('pay.noxc.local' in page.url or 'CHECKOUT_OK' in page.content(),
                  f'{name} · 拿到 paymentUrl 后真跳收银台（实际 {page.url}）')

    check(any('/api/subdomains/check' in c['path'] and c['method'] == 'GET' for c in calls),
          f'{name} · 报价确实走真实 GET /api/subdomains/check')
    check(not any(c['path'] == '/api/check' for c in calls),
          f'{name} · 不再请求不存在的 POST /api/check')

    browser.close()
    return {'name': name, 'calls': calls, 'label': label, 'disabled': disabled,
            'errors': errors, 'overflow': overflow}


def main():
    detail = []
    with sync_playwright() as pw:
        detail.append(run(pw, '免费窗口内 · 1440', quote(free=True), True, 0,
                          {'width': 1440, 'height': 900}))
        detail.append(run(pw, '限时 50 NL · 1440', quote(free=False), False, 50,
                          {'width': 1440, 'height': 900}))
        detail.append(run(pw, '限时 50 NL · 390 手机', quote(free=False), False, 50,
                          {'width': 390, 'height': 844}))
        detail.append(run(pw, '查名失败 · 1440', None, False, 50,
                          {'width': 1440, 'height': 900}))
    (PREVIEW / 'z137_checkout_audit.json').write_text(
        json.dumps({'pass': results, 'fail': fails, 'detail': detail}, ensure_ascii=False, indent=1))
    for m in fails:
        print('  ✗ ' + m)
    print(f'Z.137 结算页浏览器验收：{len(results)} 通过，{len(fails)} 失败')
    if fails:
        sys.exit(1)


if __name__ == '__main__':
    main()
