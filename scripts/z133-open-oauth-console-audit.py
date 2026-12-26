#!/usr/bin/env python3
"""Z.133 · API 控制台「人人可申请 Noxc OAuth」+ 文档按 docs.noxc.uk 跳转浏览器验收

真实 dist/client 构建产物 + Chromium：
  A 控制台里真点「+ 申请接入」→ 填表 → 提交 → AI 通过 → 一次性 secret
  B 我的申请摘要渲染、未登录引导
  C 「查看对接文档 ↗」按 https://docs.noxc.uk 跳转（href 与点击目标）
  D 英文模式零中文残留、桌面 1440 / 手机 390 零横向溢出与零 JS 错误
"""
import json, sys
from pathlib import Path
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr); sys.exit(0)

import shutil, os
EXE = (os.environ.get('CHROMIUM_PATH') or shutil.which('chromium') or shutil.which('chromium-browser')
       or shutil.which('google-chrome') or '')
LAUNCH = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
if EXE: LAUNCH['executable_path'] = EXE

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist' / 'client'
PREVIEW = Path('/data/workspace/_preview'); PREVIEW.mkdir(exist_ok=True)
ASSETS = {str(p.relative_to(DIST)): p.read_bytes() for p in DIST.rglob('*') if p.is_file()}
SHELL = (DIST / 'index.html').read_bytes()
SITE = 'https://docs.noxc.uk'

USER = {'id': 21, 'email': 'anyone@example.com', 'role': 'user', 'status': 'active', 'quota': 5}
CONFIG = {'success': True, 'siteName': 'Noxc', 'rootDomain': 'noxc.uk',
          'rootDomains': ['noxc.uk'], 'recordTypes': [], 'ttlChoices': [],
          'recordTypesByProvider': {}, 'rootBackends': {},
          'publicStats': {'domains': 828, 'users': 618, 'roots': 1},
          'announcement': '', 'captchaEnabled': False}
PROVIDER = {'success': True, 'provider': 'Noxc OAuth', 'version': 'oauth2 / authorization-code + PKCE S256',
            'scopes': ['user:read', 'domains:read'],
            'endpoints': {'authorize': '/oauth/authorize', 'token': '/oauth/token',
                          'userinfo': '/oauth/userinfo', 'revoke': '/oauth/revoke',
                          'discovery': '/.well-known/oauth-authorization-server'},
            'discovery': '/.well-known/oauth-authorization-server', 'docs': SITE,
            'note': '应用登记与 client_secret 由站长在「站点设置 → Noxc OAuth 应用」完成，本接口不下发任何凭据。'}
VIEW = {'success': True,
        'requests': [{'id': 3, 'name': '我的博客', 'homepage': 'https://blog.example.com',
                      'note': '个人技术博客', 'redirectUris': ['https://blog.example.com/oauth/callback'],
                      'scopes': ['user:read'], 'status': 'approved', 'reason': '',
                      'approvalSource': 'ai-pass', 'aiModel': 'agnes-2.5-flash', 'aiSkipText': '',
                      'appId': 11, 'clientId': 'nxc_9e510f0863e24de9a4e1', 'clientHint': 'nxc_9e510f08…',
                      'createdAt': 1766620800000, 'reviewedAt': 1766620801000}],
        'apps': [{'id': 11, 'clientId': 'nxc_9e510f0863e24de9a4e1', 'clientHint': 'nxc_9e510f08…',
                  'name': '我的博客', 'homepage': 'https://blog.example.com',
                  'redirectUris': ['https://blog.example.com/oauth/callback'], 'scopes': ['user:read'],
                  'enabled': True, 'createdAt': 1766620800000, 'consentCount': 11, 'revoked': False}],
        'consents': [], 'scopes': ['user:read', 'domains:read'],
        'endpoints': {'authorize': '/oauth/authorize', 'token': '/oauth/token',
                      'userinfo': '/oauth/userinfo', 'revoke': '/oauth/revoke',
                      'discovery': '/.well-known/oauth-authorization-server'},
        'pkce': 'S256 强制', 'maxAppsPerUser': 5}
CREATED = {'success': True, 'created': True, 'aiReviewed': True, 'aiReason': '用途正常',
           'approvalSource': 'ai-pass', 'aiSkipText': '', 'model': 'agnes-2.5-flash',
           'clientSecret': 'nxcs_' + 'c' * 32, 'app': VIEW['apps'][0],
           'request': {**VIEW['requests'][0], 'id': 4, 'name': '控制台接入站点'}}

ANON = {'success': False, 'message': '未登录'}
posted = []

def js(route, obj):
    route.fulfill(status=200, content_type='application/json', body=json.dumps(obj, ensure_ascii=False))

def make_handler(anon=False):
    def handler(route):
        path = route.request.url.split('noxc.local', 1)[-1].split('?')[0]
        method = route.request.method
        if path.startswith('/api/config'): return js(route, CONFIG)
        if path.startswith('/api/auth/me'): return js(route, ANON if anon else {'success': True, 'user': USER})
        if path == '/api/oauth/provider': return js(route, PROVIDER)
        if path == '/api/oauth-apps':
            if method == 'POST':
                posted.append(route.request.post_data or '')
                return js(route, CREATED)
            return js(route, VIEW)
        if path.startswith('/api/'):
            return js(route, {'success': True, 'items': [], 'keys': [], 'total': 0,
                              'hasMore': False, 'balance': 0, 'points': 0})
        rel = path.lstrip('/') or 'index.html'
        if rel in ASSETS:
            ct = ('text/html' if rel.endswith('.html') else 'text/javascript' if rel.endswith('.js')
                  else 'text/css' if rel.endswith('.css') else 'application/octet-stream')
            return route.fulfill(status=200, content_type=ct, body=ASSETS[rel])
        if rel.endswith(('.js', '.css', '.png', '.jpg', '.webp', '.svg', '.woff2', '.ico')):
            return route.fulfill(status=404, body='')
        return route.fulfill(status=200, content_type='text/html', body=SHELL)
    return handler

EN_PROBE = r"""() => {
  const skip = new Set(['SCRIPT','STYLE','CODE','PRE','KBD','SVG','PATH','NOSCRIPT']);
  const vis = e => { const r=e.getBoundingClientRect(), c=getComputedStyle(e);
    return r.width>0 && r.height>0 && c.visibility!=='hidden' && c.display!=='none'; };
  const out=[]; const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n=w.nextNode())) { const t=(n.data||'').trim();
    if (!t || !/[\u4e00-\u9fa5]/.test(t)) continue; const p=n.parentElement;
    if (!p || !vis(p)) continue; let bad=false,q=p;
    while (q && q!==document.body) { if (skip.has(q.tagName)||q.hasAttribute('data-no-i18n')) {bad=true;break;} q=q.parentElement; }
    if (!bad) out.push(t.slice(0,120)); }
  return out;
}"""

bad, ok, errs = [], [], []
def check(v, msg):
    (ok if v else bad).append(msg)
    print(('  ✓ ' if v else '  ✗ ') + msg)

def main():
    with sync_playwright() as pw:
        br = pw.chromium.launch(**LAUNCH)
        # ── A/C/D 桌面 1440 ──
        ctx = br.new_context(viewport={'width': 1440, 'height': 900})
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg.route('**/*', make_handler())
        pg.goto('http://noxc.local/api-console', wait_until='domcontentloaded')
        pg.wait_for_selector('.ak-root', timeout=8000)
        pg.wait_for_timeout(400)
        check(pg.locator('#oauth-apply').count() == 1 and pg.locator('#oauth-apply').is_visible(),
              'A1 API 控制台里真的出现「人人可申请接入」区块')
        docs = pg.locator('#oauth-apply-docs')
        check(docs.count() == 1 and docs.get_attribute('href') == SITE,
              'C1 「查看对接文档 ↗」href 按 https://docs.noxc.uk 跳转')
        check(pg.locator('.ak-link[href="%s"]' % SITE).count() >= 1
              and pg.locator('.ak-foot a[href="%s"]' % SITE).count() >= 1,
              'C2 顶栏 DOCS ↗ 与页脚 Docs 也是同一文档站')
        pg.click('#oauth-apply-open')
        pg.wait_for_selector('#oauth-apply-form', timeout=4000)
        check(pg.locator('#oauth-apply-form').is_visible(), 'A2 真点「+ 申请接入」展开表单')
        form = pg.locator('#oauth-apply-form')
        form.locator('input.ak-input').nth(0).fill('控制台接入站点')
        form.locator('input.ak-input').nth(1).fill('https://panel.example.com')
        form.locator('textarea').nth(0).fill('https://panel.example.com/oauth/callback')
        form.locator('textarea').nth(1).fill('个人技术面板，用 Noxc 账号登录')
        pg.click('#oauth-apply-submit')
        pg.wait_for_selector('#oauth-apply-secret', timeout=5000)
        check('nxcs_' in pg.locator('#oauth-apply-secret').inner_text()
              and len(posted) == 1 and '控制台接入站点' in posted[0],
              'A3 真调 POST /api/oauth-apps，AI 通过后一次性 client_secret 出现')
        check('我的申请' in pg.locator('#oauth-apply').inner_text()
              or 'MY APPLICATIONS' in pg.locator('#oauth-apply').inner_text(),
              'A4 我的申请摘要渲染（状态 / 客户端编号 / 日期）')
        check(pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),
              'D1 桌面 1440 零横向溢出')
        # 英文模式零中文残留
        pg.click('.lang-switch [data-lang-set="en"]')
        pg.wait_for_timeout(400)
        left = pg.evaluate(EN_PROBE)
        check(not left, 'D2 英文模式零中文残留' + ('：' + ' / '.join(left[:3]) if left else ''))
        pg.click('.lang-switch [data-lang-set="zh"]')
        pg.wait_for_timeout(300)
        pg.screenshot(path=str(PREVIEW / 'z133_api_console_desktop.png'))
        ctx.close()

        # ── B 未登录引导 ──
        ctx2 = br.new_context(viewport={'width': 1440, 'height': 900})
        pg2 = ctx2.new_page()
        pg2.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg2.route('**/*', make_handler(anon=True))
        pg2.goto('http://noxc.local/api-console', wait_until='domcontentloaded')
        pg2.wait_for_selector('#oauth-apply', timeout=8000)
        pg2.wait_for_timeout(400)
        check('申请接入需要 Noxc 账号' in pg2.locator('#oauth-apply').inner_text()
              and pg2.locator('#oauth-apply a[href="/login"]').count() == 1,
              'B1 未登录不给假按钮，明确引导去登录（登录后人人可申请）')
        ctx2.close()

        # ── D 手机 390 ──
        ctx3 = br.new_context(viewport={'width': 390, 'height': 844})
        pg3 = ctx3.new_page()
        pg3.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg3.route('**/*', make_handler())
        pg3.goto('http://noxc.local/api-console', wait_until='domcontentloaded')
        pg3.wait_for_selector('#oauth-apply', timeout=8000)
        pg3.wait_for_timeout(400)
        check(pg3.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),
              'D3 手机 390 零横向溢出')
        pg3.click('#oauth-apply-open')
        pg3.wait_for_selector('#oauth-apply-form', timeout=4000)
        check(pg3.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),
              'D4 表单展开后手机仍零横向溢出')
        pg3.screenshot(path=str(PREVIEW / 'z133_api_console_phone.png'))
        ctx3.close()
        check(not errs, 'D5 全程零 JS 错误' + ('：' + errs[0] if errs else ''))
        br.close()

    (PREVIEW / 'z133_audit.json').write_text(json.dumps(
        {'checks': len(ok) + len(bad), 'failed': len(bad), 'ok': ok, 'bad': bad,
         'posted': len(posted), 'docs': SITE}, ensure_ascii=False, indent=1), encoding='utf-8')
    print('Z.133 控制台开放登录浏览器验收：%d 通过，%d 失败' % (len(ok), len(bad)))
    if bad: sys.exit(1)

main()
