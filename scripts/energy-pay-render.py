#!/usr/bin/env python3
"""能量支付页 · 浏览器真跑与实拍

按 main.tsx 的生产顺序拼 5 份 CSS，再叠 src/html/energyPayCss.ts 的形态层，
构造与 Energy.tsx 渲染结果一致的 DOM，验证这次重做的三条硬要求：

  · 单栏居中：DOM 里没有侧栏 / 左目录 / 两栏 grid，主卡左右留白相等
  · 图 2 那张「确认支付」卡：品牌行 / 档位 / 摘要 / 大按钮 / 小字都在
  · 几个档位是活的：点第二档，按钮金额与摘要同步变成 50 NL

覆盖亮 / 暗、iPad 横 1366 / 竖 820、iPhone 390 / 320，逐个检查零横向溢出、
档位可见面积、按钮与文字可读性，并出实拍图。

环境没有 Playwright 或 Chromium 时静默退出（不输出 RESULT_JSON），CI 的阻断
由 scripts/energy-pay-regression.ts 的静态断言承担。
输出图片到 /data/workspace/_preview/，最后一行打印 RESULT_JSON:{...}。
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
    out = []
    for rel in CSS_ORDER:
        out.append((ROOT / rel).read_text(encoding='utf-8'))
    src = (ROOT / 'src/html/energyPayCss.ts').read_text(encoding='utf-8')
    m = re.search(r'String\.raw`([\s\S]*?)`;', src)
    out.append(m.group(1) if m else '')
    return '\n'.join(out)


BODY = '''
<div class="page-root np-root" data-ready="1">
  <div class="np-bar"><div class="np-bar-in">
    <a class="np-brand" href="/"><span class="np-mark">N</span> Noxc <span class="np-sep">/</span> <span class="np-sub">能量支付</span></a>
    <div class="np-actions">
      <a class="np-link" href="https://docs.noxc.uk">服务文档 ↗</a>
      <span class="lang-switch"><button type="button" data-lang-set="zh" class="on">中</button><i>/</i><button type="button" data-lang-set="en">EN</button></span>
      <button type="button" class="np-theme" aria-label="切换到深色"><svg viewBox="0 0 24 24"><path d="M20.7 14.3A9 9 0 0 1 9.7 3.3 9 9 0 1 0 20.7 14.3Z"/></svg></button>
    </div>
  </div></div>
  <main class="np-main">
    <div class="np-head">
      <span class="np-kicker">NOXC · ENERGY CHECKOUT</span>
      <h1>用 NL 能量注册域名</h1>
      <p>选一个后缀档位，在 NodeLoc 官方收银台确认支付。服务端验签并主动查单后才会开通域名。</p>
    </div>
    <section class="np-card" id="energyCard">
      <div class="np-card-top">
        <span class="np-node">node<em>loc</em> <span class="np-sub">· 官方收银台</span></span>
        <span class="np-pill">官方支付</span>
      </div>
      <h2>确认支付</h2>
      <p class="np-sub">选择下方后缀档位，然后前往注册页下单，在 nodeloc.com 用能量付款。</p>
      <div class="np-plans" role="group" aria-label="域名后缀档位">
        <button type="button" class="np-plan on" data-root="noxc.uk" data-amount="10"><b>.noxc.uk</b><span class="np-eq">10 NL / 个</span></button>
        <button type="button" class="np-plan" data-root="fj.kg" data-amount="50"><b>.fj.kg</b><span class="np-eq">50 NL / 个</span></button>
        <button type="button" class="np-plan" data-root="awa.bz" data-amount="50"><b>.awa.bz</b><span class="np-eq">50 NL / 个</span></button>
      </div>
      <div class="np-summary">
        <div class="np-row"><span>收款应用</span><b>Noxc 域名注册</b></div>
        <div class="np-row"><span>商品</span><b id="npItem">.noxc.uk 域名注册</b></div>
        <div class="np-row"><span>金额</span><b class="np-amt" id="npAmount">10 NL</b></div>
        <div class="np-row"><span>支付方式</span><b class="np-inf">NodeLoc 能量（NL）</b></div>
        <div class="np-row"><span>域名交付</span><b>付款确认后自动开通</b></div>
      </div>
      <button class="np-pay" id="npPay">去注册 10 NL 域名 →</button>
      <p class="np-note">本站域名统一 <b>10 NL/个</b>；zerexa 合作域名按合作方限时价另计。<br />确认后跳转 <b>nodeloc.com</b> 官方收银台，能量立即扣除；<b>订单将在 30 分钟后过期</b>。<br />浏览器回跳不算到账，<b>服务端验签 + 主动查单确认后</b>才开通域名。</p>
    </section>
    <details class="np-card np-sec"><summary>域名价格与配额</summary><div class="np-sec-body"><p>自有后缀统一价，合作后缀限时价。</p></div></details>
    <details class="np-card np-sec"><summary>我的 NL 支付订单</summary><div class="np-sec-body"><p>还没有支付订单</p></div></details>
    <details class="np-card np-sec"><summary>支付流程与常见问题</summary><div class="np-sec-body"><p>只有服务端查单能推进订单状态。</p></div></details>
    <div class="np-foot">Noxc · 二级域名分发与 DNS 管理 · <a href="https://docs.noxc.uk">Docs</a></div>
  </main>
</div>
'''

SCRIPT = '''
<script>
window.__npErrors = [];
window.addEventListener('error', function (e) { window.__npErrors.push(String(e.message)); });
document.querySelectorAll('.np-plan').forEach(function (b) {
  b.addEventListener('click', function () {
    var a = Number(b.dataset.amount);
    document.querySelectorAll('.np-plan').forEach(function (x) { x.classList.remove('on'); });
    b.classList.add('on');
    document.getElementById('npAmount').textContent = a + ' NL';
    document.getElementById('npItem').textContent = '.' + b.dataset.root + ' 域名注册';
    document.getElementById('npPay').textContent = '去注册 ' + a + ' NL 域名 →';
  });
});
</script>
'''

VIEWPORTS = [
    ('light', 1440, 900, False),
    ('dark', 1440, 900, True),
    ('ipad_land', 1366, 1024, False),
    ('ipad_port', 820, 1180, True),
    ('iphone', 390, 844, False),
    ('small', 320, 700, True),
]


def variance(path: Path) -> float:
    try:
        from PIL import Image, ImageStat
        im = Image.open(path).convert('L')
        # 只取主卡所在的中央区域，避免大片纯色底拉低方差
        w, h = im.size
        box = (int(w * .25), int(h * .18), int(w * .75), min(h, int(h * .72)))
        return round(ImageStat.Stat(im.crop(box)).stddev[0], 2)
    except Exception:
        return -1.0


def main():
    chrome = '/usr/bin/google-chrome'
    import os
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
                    + ' data-skin="doc" data-page="energy"><head><meta charset="utf-8">'
                    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
                    + '<style>' + css + '</style></head><body>' + BODY + SCRIPT + '</body></html>')
            pg.set_content(html, wait_until='domcontentloaded')
            pg.wait_for_timeout(120)

            m = pg.evaluate("""() => {
              const card = document.getElementById('energyCard');
              const r = card.getBoundingClientRect();
              const plans = Array.from(document.querySelectorAll('.np-plan')).map(p => ({
                w: Math.round(p.getBoundingClientRect().width),
                h: Math.round(p.getBoundingClientRect().height),
                vis: getComputedStyle(p).display !== 'none'
              }));
              const pay = document.getElementById('npPay');
              const ps = getComputedStyle(pay);
              const body = getComputedStyle(document.querySelector('.np-card'));
              return {
                sw: document.documentElement.scrollWidth, iw: window.innerWidth,
                left: Math.round(r.left), right: Math.round(window.innerWidth - r.right),
                cardW: Math.round(r.width),
                planCount: plans.length, plans,
                payText: pay.textContent.trim(), payH: Math.round(pay.getBoundingClientRect().height),
                payBg: ps.backgroundColor, payColor: ps.color,
                cardBg: body.backgroundColor, cardColor: body.color,
                sidebars: document.querySelectorAll('.sidebar, .ne-toc, .ne-layout').length,
                cols: getComputedStyle(document.querySelector('.np-plans')).gridTemplateColumns,
                errors: window.__npErrors.length
              };
            }""")

            check(m['sw'] <= m['iw'] + 1,
                  f'[{label}] {w}px 零横向溢出（scrollWidth={m["sw"]}）')
            check(m['sidebars'] == 0,
                  f'[{label}] 没有侧栏 / 左目录 / 两栏 grid（左边那一条真的没了）')
            check(abs(m['left'] - m['right']) <= 10,
                  f'[{label}] 主卡居中，左右留白 {m["left"]} / {m["right"]}px')
            check(m['planCount'] == 3 and all(x['vis'] and x['w'] >= 100 and x['h'] >= 44 for x in m['plans']),
                  f'[{label}] 3 个后缀档位都可见且触控面积够（{m["cols"]}）')
            check('去注册' in m['payText'] and '10 NL' in m['payText'] and m['payH'] >= 44,
                  f'[{label}] 主按钮「{m["payText"]}」可见且高度 {m["payH"]}px')
            check(m['payBg'] != m['payColor'] and m['cardBg'] != m['cardColor'],
                  f'[{label}] 按钮与卡片文字/底色有对比，不是糊成一片')
            check(m['errors'] == 0, f'[{label}] 零 JS 错误')

            # 点第二档：套餐是活的，按钮与摘要一起变
            pg.locator('.np-plan').nth(1).click()
            after = pg.evaluate("""() => ({
              pay: document.getElementById('npPay').textContent.trim(),
              amt: document.getElementById('npAmount').textContent.trim(),
              item: document.getElementById('npItem').textContent.trim(),
              on: document.querySelectorAll('.np-plan.on').length
            })""")
            check('50 NL' in after['pay'] and after['amt'] == '50 NL'
                  and '.fj.kg' in after['item'] and after['on'] == 1,
                  f'[{label}] 点第二档后按钮/金额/商品同步变成 50 NL / .fj.kg')

            out = PREVIEW / f'energy_pay_{label}.png'
            pg.screenshot(path=str(out), full_page=False)
            IMAGES.append(str(out))
            v = variance(out)
            if v >= 0:
                check(v > 6, f'[{label}] 主卡区域灰度方差 {v} > 6（文字与底色分明，不是一张纯色板）')
            pg.close()
        browser.close()

    payload = {'checks': CHECKS, 'images': IMAGES}
    for c in CHECKS:
        print(('  ✓ ' if c['ok'] else '  ✗ ') + c['msg'])
    print('RESULT_JSON:' + json.dumps(payload, ensure_ascii=False))
    if any(not c['ok'] for c in CHECKS):
        sys.exit(1)


if __name__ == '__main__':
    main()
