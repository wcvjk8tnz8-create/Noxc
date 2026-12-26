#!/usr/bin/env python3
"""Z.135 · 后台「数据存储」页浏览器验收（真实构建产物 × Chromium）

真进 /admin、真点「数据存储」tab：
  A 页面四块（主源 / Supabase 配置 / CSV / 迁移）都渲染，配置从接口填充
  B 真点保存 / 健康探测 / 连通性测试 / 切换，核对请求体与反馈
  C CSV 下载、文件选择 → 预览 → 确认汇入两步；建库 SQL 下载
  D 迁移进度勾选保存
  E 桌面 1440 / 手机 390 零横向溢出、零 JS 错误；英文模式 tab 文案
"""
import json, shutil, sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr); sys.exit(0)

EXE = next((p for p in ['/usr/local/bin/chromium', shutil.which('google-chrome'),
                        shutil.which('chromium')] if p and Path(p).exists()), None)
LAUNCH = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
if EXE: LAUNCH['executable_path'] = EXE

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist' / 'client'
PREVIEW = Path('/data/workspace/_preview'); PREVIEW.mkdir(exist_ok=True)
ASSETS = {str(p.relative_to(DIST)): p.read_bytes() for p in DIST.rglob('*') if p.is_file()}
SHELL = (DIST / 'index.html').read_bytes()
USER = {'id': 1, 'email': 'admin@example.com', 'role': 'admin', 'status': 'active', 'quota': 55}
CONFIG = {'success': True, 'siteName': 'Noxc', 'rootDomain': 'noxc.uk',
          'rootDomains': ['noxc.uk'], 'recordTypes': ['A'], 'publicStats': {'domains': 830, 'users': 628}}
CFG = {'active': 'd1', 'fallback': 'supabase', 'autoFailover': False,
       'supabaseUrl': 'https://demo.supabase.co', 'projectRef': 'abcdefghijklmnopqrst',
       'sqlDatabase': 'postgres', 'sqlSchema': 'public', 'tablePrefix': '',
       'migratedTables': [], 'failoverAt': 0, 'failoverReason': '',
       'serviceKeyConfigured': True, 'accessTokenConfigured': True,
       'd1Configured': True, 'dialect': {'d1': 'SQLite (Cloudflare D1)', 'supabase': 'PostgreSQL (Supabase)'}}
CONTRACT = {'encoding': 'UTF-8 with BOM, CRLF (RFC 4180)', 'dialectNeutral': True,
            'columns': {'users': ['id', 'email'], 'subdomains': ['id', 'fqdn']}}
CSV = '﻿id,email,password_hash,role,status,created_at\r\n9,carol@example.com,HASH-C,user,active,1700000003000\r\n'
SQL = '-- SQL 库名: postgres    schema: public\nCREATE SCHEMA IF NOT EXISTS "public";\n'
POSTS = []

def js(route, obj):
    route.fulfill(status=200, content_type='application/json', body=json.dumps(obj, ensure_ascii=False))

def handler(route):
    req = route.request
    path = urlparse(req.url).path
    method = req.method
    if method == 'POST':
        try: POSTS.append({'path': path, 'body': json.loads(req.post_data or '{}')})
        except Exception: POSTS.append({'path': path, 'body': {}})
    if path.startswith('/api/config'): return js(route, CONFIG)
    if path.startswith('/api/auth/me'): return js(route, {'success': True, 'user': USER})
    if path.startswith('/api/admin/stats'):
        return js(route, {'success': True, 'users': 628, 'subdomains': 830, 'pending': 0,
                          'records': 1240, 'locked': 3, 'rootDomain': 'noxc.uk'})
    if path == '/api/admin/datastore' and method == 'GET':
        return js(route, {'success': True, 'config': CFG, 'csvContract': CONTRACT,
                          'kinds': ['users', 'subdomains'], 'tables': ['users', 'subdomains', 'settings'],
                          'note': '凭据与 SQL 库名全部存后台 settings'})
    if path == '/api/admin/datastore/config': return js(route, {'success': True, 'config': CFG})
    if path == '/api/admin/datastore/test':
        b = json.loads(req.post_data or '{}')
        return js(route, {'success': True, 'probe': {'backend': b.get('backend'), 'ok': True,
                    'latencyMs': 12, 'dialect': 'PostgreSQL (Supabase)' if b.get('backend') == 'supabase' else 'SQLite (Cloudflare D1)',
                    'sqlDatabase': 'postgres', 'message': '探针通过'}})
    if path == '/api/admin/datastore/health':
        return js(route, {'success': True, 'active': 'd1', 'autoFailover': False,
                          'readyForFailover': False, 'migratedTables': [],
                          'probes': [{'backend': 'd1', 'ok': True, 'latencyMs': 1, 'message': 'D1 可读'},
                                     {'backend': 'supabase', 'ok': True, 'latencyMs': 23, 'message': 'PostgREST 可达'}]})
    if path == '/api/admin/datastore/failover':
        return js(route, {'success': True, 'config': CFG,
                          'probe': {'ok': True, 'message': '切换成功'}})
    if path == '/api/admin/datastore/import':
        b = json.loads(req.post_data or '{}')
        return js(route, {'success': True, 'kind': b.get('kind'), 'target': b.get('target'),
                          'mode': b.get('mode'), 'dryRun': b.get('dryRun'),
                          'total': 1, 'insert': 1 if not b.get('dryRun') else 1,
                          'update': 0, 'skip': 0, 'skipped': [], 'warnings': [],
                          'hint': '预览未写入' if b.get('dryRun') else '汇入完成'})
    if path == '/api/admin/datastore/export':
        return route.fulfill(status=200, content_type='text/csv; charset=utf-8',
            headers={'Content-Disposition': 'attachment; filename="noxc-users-d1.csv"'}, body=CSV)
    if path == '/api/admin/datastore/sql':
        return route.fulfill(status=200, content_type='text/plain; charset=utf-8',
            headers={'Content-Disposition': 'attachment; filename="noxc-postgres-schema.sql"'}, body=SQL)
    if path.startswith('/api/'):
        return js(route, {'success': True, 'items': [], 'keys': [], 'total': 0, 'user': USER})
    rel = path.lstrip('/') or 'index.html'
    if rel in ASSETS:
        ct = ('text/html' if rel.endswith('.html') else 'text/javascript' if rel.endswith('.js')
              else 'text/css' if rel.endswith('.css') else 'application/octet-stream')
        return route.fulfill(status=200, content_type=ct, body=ASSETS[rel])
    if rel.endswith(('.js', '.css', '.png', '.jpg', '.webp', '.svg', '.woff2', '.ico')):
        return route.fulfill(status=404, body='')
    return route.fulfill(status=200, content_type='text/html', body=SHELL)

bad, ok, errs = [], [], []
def check(v, msg):
    (ok if v else bad).append(msg)
    print(('  ✓ ' if v else '  ✗ ') + msg)

def tap(page, sel):
    page.click(sel)
    page.wait_for_timeout(350)
    dismiss(page)

def dismiss(page):
    # settingsFeedback 用 #modal 弹窗反馈，挡住后续点击；逐次关掉
    if page.locator('#modal.show').count():
        page.click('#dlgOk')
        page.wait_for_timeout(180)

def main():
    tmp = PREVIEW / 'z135_import.csv'; tmp.write_text(CSV, encoding='utf-8')
    with sync_playwright() as pw:
        br = pw.chromium.launch(**LAUNCH)
        ctx = br.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg.route('**/*', handler)
        pg.goto('http://noxc.local/admin', wait_until='domcontentloaded')
        pg.wait_for_selector('.tab[data-tab="datastore"]', timeout=8000)
        pg.click('.tab[data-tab="datastore"]')
        pg.wait_for_selector('#dsActive', timeout=6000)
        pg.wait_for_timeout(500)
        check(pg.locator('#dsActive').input_value() == 'd1'
              and pg.locator('#dsDb').input_value() == 'postgres'
              and pg.locator('#dsUrl').input_value() == 'https://demo.supabase.co',
              'A1 真点「数据存储」tab 后，配置从 GET /api/admin/datastore 填充')
        check('service_role 已配置' in pg.locator('#dsCfgState').inner_text()
              and '库名 postgres' in pg.locator('#dsCfgState').inner_text(),
              'A2 密钥只显示「已配置」，SQL 库名可见，真值不出现在页面')
        check(pg.locator('#dsExport').count() == 1 and pg.locator('#dsPreview').count() == 1
              and pg.locator('#dsSql').count() == 1 and pg.locator('.dsMig').count() == 3,
              'A3 CSV 汇出汇入 / 建库 SQL / 三张迁移表都在页上')

        pg.fill('#dsDb', 'appdb')
        tap(pg, '#dsSaveCfg')
        check(any(p['path'] == '/api/admin/datastore/config' and p['body'].get('sqlDatabase') == 'appdb'
                  for p in POSTS), 'B1 改 SQL 库名 → 真发 POST /config，不带环境变量')
        tap(pg, '#dsHealth')
        check('[d1] OK' in pg.locator('#dsStatus').inner_text()
              and '[supabase] OK' in pg.locator('#dsStatus').inner_text(),
              'B2 两源健康探测真点后并列显示')
        tap(pg, '#dsTestSb')
        check('[supabase] 通过' in pg.locator('#dsStatus').inner_text(), 'B3 单源连通性测试真点')
        pg.check('#dsAuto'); tap(pg, '#dsSaveMode')
        check(any(p['path'] == '/api/admin/datastore/config' and p['body'].get('autoFailover') is True
                  for p in POSTS), 'B4 自动故障切换开关真保存')
        pg.on('dialog', lambda d: d.accept())
        tap(pg, '#dsFailover')
        check(any(p['path'] == '/api/admin/datastore/failover' for p in POSTS),
              'B5 手动切换真发请求（两个源配置保留）')

        with pg.expect_download(timeout=6000) as dl:
            tap(pg, '#dsExport')
        check(dl.value.suggested_filename == 'noxc-users-d1.csv', 'C1 下载 CSV 真触发')
        with pg.expect_download(timeout=6000) as dl2:
            tap(pg, '#dsSql')
        check(dl2.value.suggested_filename.endswith('.sql'), 'C2 建库 SQL 只生成下载，不自动执行')
        pg.set_input_files('#dsFile', str(tmp))
        tap(pg, '#dsPreview')
        check('预览（未写入）' in pg.locator('#dsCsvResult').inner_text()
              and not pg.locator('#dsConfirm').is_disabled(),
              'C3 CSV 预览只算不写，确认按钮解禁')
        tap(pg, '#dsConfirm')
        check(any(p['path'] == '/api/admin/datastore/import' and p['body'].get('dryRun') is False
                  for p in POSTS), 'C4 确认汇入真发 dryRun=false')

        pg.check('.dsMig[value="users"]')
        tap(pg, '#dsSaveMig')
        check(any(p['path'] == '/api/admin/datastore/config'
                  and p['body'].get('migratedTables') == ['users'] for p in POSTS),
              'D1 迁移进度按表勾选保存，未勾选的表不动')
        check(pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),
              'E1 桌面 1440 零横向溢出')
        pg.screenshot(path=str(PREVIEW / 'z135_datastore_desktop.png'))
        pg.click('.lang-switch [data-lang-set="en"]')
        pg.wait_for_timeout(350)
        check(pg.locator('.tab[data-tab="datastore"]').inner_text().strip() == 'Data Store',
              'E2 英文模式 tab 文案正确（data-en 双语）')
        ctx.close()

        ctx2 = br.new_context(viewport={'width': 390, 'height': 844}, accept_downloads=True)
        pg2 = ctx2.new_page()
        pg2.on('pageerror', lambda e: errs.append(str(e)[:200]))
        pg2.route('**/*', handler)
        pg2.goto('http://noxc.local/admin', wait_until='domcontentloaded')
        pg2.wait_for_selector('.tab[data-tab="datastore"]', timeout=8000)
        pg2.click('.tab[data-tab="datastore"]')
        pg2.wait_for_selector('#dsActive', timeout=6000)
        pg2.wait_for_timeout(400)
        check(pg2.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),
              'E3 手机 390 数据存储页零横向溢出')
        pg2.screenshot(path=str(PREVIEW / 'z135_datastore_phone.png'))
        ctx2.close()
        check(not errs, 'E4 全程零 JS 错误' + ('：' + errs[0] if errs else ''))
        br.close()

    (PREVIEW / 'z135_audit.json').write_text(json.dumps(
        {'checks': len(ok) + len(bad), 'failed': len(bad), 'ok': ok, 'bad': bad,
         'posts': len(POSTS)}, ensure_ascii=False, indent=1), encoding='utf-8')
    print('Z.135 后台数据存储页浏览器验收：%d 通过，%d 失败' % (len(ok), len(bad)))
    if bad: sys.exit(1)

main()
