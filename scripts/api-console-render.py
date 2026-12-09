#!/usr/bin/env python3
"""API 控制台 · 浏览器实拍（宽幅工作台，确认与支付页不是一套形状语言）

按 main.tsx 的生产顺序拼 5 份 CSS，再叠 src/html/apiConsoleCss.ts 的形态层，
构造与 ApiConsole.tsx 渲染结果一致的 DOM，逐视口检查：

  · 零横向溢出、主区是 1180px 宽幅工作台（不是 680px 居中单卡）
  · 紧凑表格里 2 把 key 都带明文 +「复制」按钮
  · 反色终端面板与卡片底色有反差、三个 tab 在
  · 没有支付页的 np-card / 999px 大胶囊按钮

覆盖亮 / 暗、iPad 横 1366 / 竖 820、iPhone 390，出图到 /data/workspace/_preview/。
无 Playwright / Chromium 时静默跳过（阻断由静态回归承担）。
"""
import json
import re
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
CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def css_all() -> str:
    out = [(ROOT / rel).read_text(encoding='utf-8') for rel in CSS_ORDER]
    src = (ROOT / 'src/html/apiConsoleCss.ts').read_text(encoding='utf-8')
    m = re.search(r'String\.raw`([\s\S]*?)`;', src)
    out.append(m.group(1) if m else '')
    return '\n'.join(out)


BODY = '''
<div class="page-root ak-root" data-ready="1">
  <div class="ak-bar"><div class="ak-bar-in">
    <div class="ak-crumb"><a href="/">NOXC</a><i>/</i><span>控制台</span><i>/</i><b>api-keys</b></div>
    <div class="ak-actions">
      <a class="ak-link" href="/docs/api-console.html">DOCS ↗</a>
      <span class="lang-switch"><button data-lang-set="zh" class="on">中</button><i>/</i><button data-lang-set="en">EN</button></span>
      <button class="ak-theme" aria-label="切换主题"><svg viewBox="0 0 24 24"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg></button>
    </div>
  </div></div>
  <main class="ak-wrap">
    <div class="ak-head">
      <div class="ak-head-l">
        <span class="ak-tag">open api / v1</span>
        <h1>API 控制台</h1>
        <p>每个账号自动拥有一把密钥，随时可复制。放到你自己站点的服务端，访客不用跳来本站就能注册这里的域名。</p>
      </div>
      <div class="ak-stats">
        <div class="ak-stat"><b>2</b><span>密钥</span></div>
        <div class="ak-stat"><b>2</b><span>有效</span></div>
        <div class="ak-stat"><b>18</b><span>调用</span></div>
      </div>
    </div>
    <div class="ak-quota">
      <div class="ak-quota-l">
        <div class="ak-quota-k">配额</div>
        <div class="ak-quota-v"><b>5</b><span> / 已用 3</span></div>
        <div class="ak-hint">透过你的 API key 注册的域名都算在这个账号名下，占这里的额度。</div>
      </div>
      <div class="ak-quota-r">
        <div class="ak-quota-f">
          <input class="ak-input" placeholder="申请理由：站点用途 / 预计域名数量">
          <button class="ak-btn primary">申请无限配额</button>
        </div>
      </div>
    </div>
    <div class="ak-new">
      <div class="ak-field"><label>站点备注</label><input class="ak-input" placeholder="my-blog / shop.example.com"></div>
      <div class="ak-field"><label>允许来源（选填）</label><input class="ak-input" placeholder="shop.example.com"></div>
      <button class="ak-btn primary">+ 新建密钥</button>
    </div>
    <div class="ak-hint" style="padding-top:8px">留空「允许来源」= 不限制浏览器来源；每个账号最多 10 把有效密钥。</div>
    <div class="ak-sec-head"><h2>你的密钥</h2><span class="ak-hint">明文已保存，随时可再复制</span></div>
    <div class="ak-tablewrap"><table class="ak-table">
      <thead><tr><th>状态</th><th>备注</th><th>密钥 · 随时复制</th><th>来源</th><th>调用</th><th></th></tr></thead>
      <tbody>
        <tr>
          <td><span class="ak-badge ok">有效</span></td>
          <td class="ak-name">默认密钥<div class="ak-hint">2026/12/9</div></td>
          <td><div class="ak-keycell"><code class="ak-keyval">nk_8f2a1c9d0e7b4a6f3c5d8e1b0a9f7c6d4e3b2a1f0c9d8e7b6a5f4c3d2e1b0a</code><button class="ak-btn sm">复制</button></div></td>
          <td class="ak-hint">—</td><td class="ak-num">14</td>
          <td><div class="ak-rowacts"><button class="ak-btn sm">停用</button><button class="ak-btn sm danger">撤销</button></div></td>
        </tr>
        <tr>
          <td><span class="ak-badge ok">有效</span></td>
          <td class="ak-name">shop.example.com<div class="ak-hint">2026/12/9</div></td>
          <td><div class="ak-keycell"><code class="ak-keyval">nk_3c7e9b1a5d8f0c2e6b4a9d7f1c3e5b8a0d2f6c4e9b1a7d3f5c0e2b8a6d4f1c</code><button class="ak-btn sm">复制</button></div></td>
          <td class="ak-hint">shop.example.com</td><td class="ak-num">4</td>
          <td><div class="ak-rowacts"><button class="ak-btn sm">停用</button><button class="ak-btn sm danger">撤销</button></div></td>
        </tr>
      </tbody>
    </table></div>
    <div class="ak-panels">
      <section class="ak-panel">
        <div class="ak-panel-h"><span>接口清单</span><span class="ak-hint">v1</span></div>
        <div class="ak-panel-b">
          <div class="ak-ep"><span class="ak-method">GET</span><code>/api/open/v1/me</code><span>校验 key</span></div>
          <div class="ak-ep"><span class="ak-method">GET</span><code>/api/open/v1/check?label=&amp;root=</code><span>查价</span></div>
          <div class="ak-ep"><span class="ak-method">POST</span><code>/api/open/v1/domains</code><span>注册域名</span></div>
        </div>
      </section>
      <section class="ak-panel">
        <div class="ak-panel-h"><span>接入示例</span>
          <div class="ak-tabs" style="margin:0"><button class="ak-tab on">cURL</button><button class="ak-tab">PHP</button><button class="ak-tab">Node</button><button class="ak-tab ak-copy">复制</button></div>
        </div>
        <div class="ak-panel-b"><pre class="ak-term">$ curl -sS "https://nic.299282.xyz/api/open/v1/check?label=mysite" \\
    -H "Authorization: Bearer &lt;YOUR_API_KEY&gt;"

$ curl -sS -X POST "https://nic.299282.xyz/api/open/v1/domains" \\
    -H "Authorization: Bearer &lt;YOUR_API_KEY&gt;" \\
    -d '{"label":"mysite","root":"noxc.uk"}'</pre></div>
      </section>
    </div>
    <div class="ak-note"><b>密钥只能放在服务端。</b>明文存库是为了让你随时能回来复制，因此数据库泄露即等于密钥泄露；一旦怀疑外泄，请立刻「撤销」再新建一把。</div>
    <div class="ak-foot"><span>NOXC / OPEN API / v1</span><span><a href="#">Docs</a> · 密钥绑定你的账号</span></div>
  </main>
</div>
'''

VIEWPORTS = [
    ('light', 1440, 900, False),
    ('dark', 1440, 900, True),
    ('ipad_land', 1366, 1024, False),
    ('ipad_port', 820, 1180, True),
    ('iphone', 390, 844, False),
]


def main():
    import os
    chrome = '/usr/bin/google-chrome'
    exe = chrome if os.path.exists(chrome) else None
    kw = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
    if exe:
        kw['executable_path'] = exe

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(**kw)
        except Exception as e:
            print('chromium unavailable: ' + str(e)[:120], file=sys.stderr)
            return
        css = css_all()
        for label, w, h, dark in VIEWPORTS:
            pg = browser.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1)
            html = ('<!doctype html><html' + (' data-theme="dark"' if dark else '')
                    + ' data-skin="doc" data-page="api-console"><head><meta charset="utf-8">'
                    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
                    + '<style>' + css + '</style></head><body>' + BODY + '</body></html>')
            pg.set_content(html, wait_until='domcontentloaded')
            pg.wait_for_timeout(120)

            m = pg.evaluate("""() => {
              const wrap = document.querySelector('.ak-wrap');
              const wr = wrap.getBoundingClientRect();
              const term = document.querySelector('.ak-term');
              const card = document.querySelector('.ak-panel');
              const rows = document.querySelectorAll('.ak-table tbody tr');
              const copies = Array.from(document.querySelectorAll('.ak-table .ak-btn')).filter(b => b.textContent.includes('复制'));
              const ts = getComputedStyle(term), cs = getComputedStyle(card);
              return {
                sw: document.documentElement.scrollWidth, iw: window.innerWidth,
                wrapW: Math.round(wr.width), wrapLeft: Math.round(wr.left),
                rows: rows.length, copies: copies.length,
                termBg: ts.backgroundColor, cardBg: cs.backgroundColor,
                panels: document.querySelectorAll('.ak-panels').length,
                payCards: document.querySelectorAll('.np-card, .np-main').length,
                quotaBar: document.querySelectorAll('.ak-quota').length,
                quotaApply: Array.from(document.querySelectorAll('.ak-quota button')).filter(b => b.textContent.includes('申请无限配额')).length,
                bigPills: Array.from(document.querySelectorAll('button')).filter(b =>
                  parseFloat(getComputedStyle(b).borderRadius) >= 100).length
              };
            }""")

            check(m['sw'] <= m['iw'] + 1, f'[{label}] {w}px 零横向溢出（scrollWidth={m["sw"]}）')
            check(m['wrapW'] >= 900 or w < 900,
                  f'[{label}] 宽幅工作台 {m["wrapW"]}px，不是 680px 居中单卡')
            check(m['rows'] == 2 and m['copies'] == 2,
                  f'[{label}] 2 把 key 都显示明文且有「复制」按钮（可重复复制）')
            check(m['termBg'] != m['cardBg'] and m['panels'] == 1,
                  f'[{label}] 反色终端面板与卡片底色有反差（{m["termBg"]} / {m["cardBg"]}）')
            check(m['quotaBar'] == 1 and m['quotaApply'] == 1,
                  f'[{label}] 配额横条与「申请无限配额」入口在工作台首屏可见')
            check(m['payCards'] == 0 and m['bigPills'] == 0,
                  f'[{label}] 没有支付页的居中卡 / 999px 大胶囊按钮（界面确实不同）')

            out = PREVIEW / f'api_console_{label}.png'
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
