#!/usr/bin/env python3
"""Z.128 · 开放登录独立页浏览器验收（真实构建产物 × Chromium）

站长实拍参考：NodeLoc「开放登录」页。验收本站 /open-login 的信息架构：
标题 + 双 tab、说明行右侧申请接入、应用卡片（客户端编号 / 状态 / 授权人数 /
详情·修改·删除）、接口地址面板；真点一遍申请弹窗 → AI 通过 → secret 一次性
弹窗；切到「我授权过的」看授权记录；桌面 1440 与手机 390 两视口零 JS 错误、
零横向溢出。报告写 /data/workspace/_preview/z128_open_login_audit.json。
"""
import json, shutil, sys
from pathlib import Path
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr); sys.exit(0)

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist' / 'client'
PREVIEW = Path('/data/workspace/_preview'); PREVIEW.mkdir(exist_ok=True)
ASSETS = {str(p.relative_to(DIST)): p.read_bytes() for p in DIST.rglob('*') if p.is_file()}
SHELL = (DIST / 'index.html').read_bytes()

USER = {'id': 7, 'email': 'alice@example.com', 'role': 'user', 'status': 'active', 'quota': 5}
CONFIG = {'success': True, 'siteName': 'Noxc', 'rootDomain': 'noxc.uk',
          'rootDomains': ['noxc.uk'], 'recordTypes': [], 'ttlChoices': [],
          'publicStats': {'domains': 828, 'users': 618, 'roots': 1},
          'announcement': '', 'captchaEnabled': False}
VIEW = {
    'success': True,
    'requests': [{
        'id': 3, 'name': '我的博客', 'homepage': 'https://blog.example.com',
        'note': '个人技术博客，读者用 Noxc 账号登录后可以评论',
        'redirectUris': ['https://blog.example.com/oauth/callback'], 'scopes': ['user:read'],
        'status': 'approved', 'reason': '', 'approvalSource': 'ai-pass',
        'aiModel': 'agnes-2.5-flash', 'aiSkipText': '', 'appId': 11,
        'clientId': 'nxc_9e510f0863e24de9a4e1', 'clientHint': 'nxc_9e510f08…',
        'createdAt': 1766620800000, 'reviewedAt': 1766620801000,
    }, {
        'id': 2, 'name': '仿冒站', 'homepage': '', 'note': '测试', 'redirectUris': [],
        'scopes': ['user:read'], 'status': 'rejected', 'reason': '疑似仿冒站点',
        'approvalSource': 'ai-reject', 'aiModel': 'agnes-2.5-flash', 'aiSkipText': '',
        'appId': None, 'clientId': '', 'clientHint': '',
        'createdAt': 1766534400000, 'reviewedAt': 1766534401000,
    }],
    'apps': [{
        'id': 11, 'clientId': 'nxc_9e510f0863e24de9a4e1', 'clientHint': 'nxc_9e510f08…',
        'name': '我的新博客', 'homepage': 'https://new.example.com',
        'redirectUris': ['https://blog.example.com/oauth/callback'], 'scopes': ['user:read'],
        'enabled': True, 'createdAt': 1766620800000, 'consentCount': 11, 'revoked': False,
    }],
    'consents': [{'appId': 11, 'name': '我的新博客', 'homepage': 'https://new.example.com',
                  'clientId': 'nxc_9e510f0863e24de9a4e1', 'scopes': ['user:read'],
                  'createdAt': 1766620900000}],
    'scopes': ['user:read', 'domains:read'],
    'endpoints': {'authorize': '/oauth/authorize', 'token': '/oauth/token',
                  'userinfo': '/oauth/userinfo', 'revoke': '/oauth/revoke',
                  'discovery': '/.well-known/oauth-authorization-server'},
    'pkce': 'S256 强制', 'maxAppsPerUser': 5,
}
CREATED = {'success': True, 'created': True, 'aiReviewed': True, 'aiReason': '用途正常',
           'approvalSource': 'ai-pass', 'aiSkipText': '', 'model': 'agnes-2.5-flash',
           'clientSecret': 'nxcs_' + 'b' * 32,
           'app': VIEW['apps'][0],
           'request': {**VIEW['requests'][0], 'id': 4, 'name': '新接入站点'}}

def js(route, obj):
    route.fulfill(status=200, content_type='application/json', body=json.dumps(obj, ensure_ascii=False))

def handler(route):
    path = route.request.url.split('noxc.local', 1)[-1].split('?')[0]
    method = route.request.method
    if path.startswith('/api/config'): return js(route, CONFIG)
    if path.startswith('/api/auth/me'): return js(route, {'success': True, 'user': USER})
    if path == '/api/oauth-apps':
        if method == 'POST': return js(route, CREATED)
        return js(route, VIEW)
    if path.startswith('/api/oauth-apps/'): return js(route, {'success': True, 'ok': True})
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

bad, ok, errs = [], [], []
def check(v, m): (ok if v else bad).append(m)
LAUNCH = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
EXE = next((p for p in ['/usr/local/bin/chromium', shutil.which('google-chrome')]
            if p and Path(p).exists()), None)
if EXE: LAUNCH['executable_path'] = EXE

with sync_playwright() as p:
    b = p.chromium.launch(**LAUNCH)
    for label, vp in [('desktop', (1440, 1000)), ('phone', (390, 844))]:
        ctx = b.new_context(viewport={'width': vp[0], 'height': vp[1]})
        pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.route('**/*', handler)
        pg.goto('https://noxc.local/open-login', wait_until='networkidle'); pg.wait_for_timeout(1200)
        tag = label
        check(pg.locator('h1').inner_text().strip() == '开放登录', f'{tag} 标题「开放登录」')
        check(pg.locator('.ol-tab').count() == 2
              and '我的应用' in pg.locator('.ol-tab').all_inner_texts()[0]
              and '我授权过的' in pg.locator('.ol-tab').all_inner_texts()[1],
              f'{tag} 双 tab：我的应用 / 我授权过的')
        check(pg.get_by_role('button', name='+ 申请接入').count() == 1, f'{tag}「申请接入」主按钮')
        check(pg.locator('.ol-row').count() == 2, f'{tag} 应用卡片渲染 2 条（通过 / 驳回）')
        check('nxc_9e510f08…' in pg.locator('.ol-panel').first.inner_text(), f'{tag} 卡片显示客户端编号')
        check('已通过' in pg.locator('.ol-panel').first.inner_text()
              and '已驳回' in pg.locator('.ol-panel').first.inner_text()
              and '11 人授权过' in pg.locator('.ol-panel').first.inner_text(),
              f'{tag} 状态徽标 / 授权人数与真实视图数据一致')
        check('接口地址' in pg.locator('.ol-api').inner_text()
              and '/.well-known/oauth-authorization-server' in pg.locator('.ol-url').inner_text(),
              f'{tag} 接口地址面板含 OIDC discovery 地址')
        check(pg.locator('.ol-doc').count() >= 1, f'{tag} 对接文档入口')
        check(pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),
              f'{tag} 零横向溢出')
        # 详情弹窗
        pg.locator('.ol-row').first.get_by_role('button', name='详情').click(); pg.wait_for_timeout(250)
        check(pg.locator('.ol-modal[role="dialog"]').count() == 1
              and 'AI 自动审核通过' in pg.locator('.ol-modal').inner_text()
              and 'https://blog.example.com/oauth/callback' in pg.locator('.ol-modal').inner_text(),
              f'{tag} 详情弹窗含审核来源与回调地址')
        pg.locator('.ol-modal').get_by_role('button', name='关闭').click()
        # 申请弹窗 → AI 通过 → secret 一次展示
        pg.get_by_role('button', name='+ 申请接入').click(); pg.wait_for_timeout(200)
        check(pg.locator('.ol-field').count() >= 5
              and '用途说明' in pg.locator('.ol-modal').inner_text(),
              f'{tag} 申请表单含名称 / 主页 / 回调 / 用途 / 权限')
        pg.locator('.ol-input').first.fill('新接入站点')
        pg.locator('.ol-textarea').first.fill('https://new.example.com/oauth/callback')
        pg.locator('.ol-textarea').nth(1).fill('个人站点，需要 Noxc 账号登录')
        pg.get_by_role('button', name='提交申请').click(); pg.wait_for_timeout(500)
        check('nxcs_' in pg.locator('.ol-secret').inner_text()
              and '只显示这一次' in pg.locator('.ol-modal').inner_text(),
              f'{tag} 通过后 client_secret 只在一次性弹窗展示')
        pg.get_by_role('button', name='我已保存').click(); pg.wait_for_timeout(250)
        # 切到「我授权过的」
        pg.locator('.ol-tab').nth(1).click(); pg.wait_for_timeout(250)
        check('我的新博客' in pg.locator('.ol-panel').first.inner_text()
              and pg.get_by_role('button', name='撤销授权').count() == 1,
              f'{tag}「我授权过的」渲染授权记录与撤销入口')
        if label == 'desktop':
            pg.screenshot(path=str(PREVIEW/'z128_open_login_desktop.png'), full_page=True)
        else:
            pg.screenshot(path=str(PREVIEW/'z128_open_login_phone.png'), full_page=True)
        ctx.close()
    b.close()

check(not errs, f'零 JS 错误（实测 {errs[:3]}）')
report = {'ok': len(ok), 'failed': len(bad), 'checks': ok, 'failures': bad, 'jsErrors': errs}
(PREVIEW/'z128_open_login_audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=1))
for m in bad: print('  ✗ ' + m)
print(f'Z.128 开放登录页验收：{len(ok)} 通过，{len(bad)} 失败')
if bad: sys.exit(1)
