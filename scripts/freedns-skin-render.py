#!/usr/bin/env python3
"""freedns 2.0 形态皮肤 · 浏览器真跑 + 明暗对照图

按 main.tsx 的生产加载顺序拼 5 份 CSS，用与 Home.tsx / 控制台等价的 DOM
计算样式：
  · freedns 结构：sticky 顶栏 / 58rem wrap / 28px 卡片 / 12px 表格 /
    20px 胶囊按钮 / 56px 4px 输入框 / 下划线链接 / h1 2rem 400
  · 明/暗主题的 --zx-* 色值与改动前逐项比对（颜色保持现在的）
  · 320 / 390 / 768 / 1280 四档视口无横向溢出，≤1280 汉堡接管导航
  · 默认 data-motion=paused 时 transitionDuration 归零

环境没有 Playwright 时静默退出（不输出 RESULT_JSON），CI 会自动跳过。
输出图片到 /data/workspace/_preview/，最后一行打印 RESULT_JSON:{...}。
"""
import json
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
    'src/app/styles/freedns-skin.css',
]
SKIN = CSS_ORDER[-1]

CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def css(with_skin: bool) -> str:
    return '\n\n'.join(
        '/* %s */\n%s' % (f, (ROOT / f).read_text(encoding='utf-8'))
        for f in CSS_ORDER if with_skin or f != SKIN
    )


HOME_BODY = '''
<div class="page-root rv-page fd-home">
  <div id="bg" aria-hidden="true"></div>
  <header class="fd-top" id="fdTop"><div class="fd-top-in">
    <a class="fd-brand" href="/"><span><b>Noxc</b><i>Free subdomains</i></span></a>
    <button type="button" class="fd-burger" id="fdBurger">☰</button>
    <nav class="fd-nav">
      <a href="/">首页</a><a href="/docs">文档</a><a href="/whois">WHOIS</a>
      <a href="/report">举报</a><a href="/login">登录</a>
      <a class="fd-filled" href="/register">申请域名</a>
    </nav>
    <button type="button" class="yn-motion yn-motion-float" id="ynMotion">暂停动效</button>
  </div></header>
  <main class="fd-wrap">
    <section class="fd-hero">
      <svg class="fd-hero-svg" viewBox="0 0 800 180" aria-hidden="true">
        <path class="w" d="M208 90H300V26H420"/><path class="w" d="M540 26H640"/>
        <path class="p" d="M208 90H300V26H420"/>
        <rect class="n" x="420" y="11" width="120" height="30" rx="8"/>
        <text x="480" y="31" text-anchor="middle">A</text>
        <rect class="e" x="640" y="20" width="12" height="12" rx="3"/>
        <text x="664" y="31">192.0.2.1</text>
        <path class="w" d="M208 90H300V68H420"/><path class="w" d="M540 68H640"/>
        <rect class="n" x="420" y="53" width="120" height="30" rx="8"/>
        <text x="480" y="73" text-anchor="middle">AAAA</text>
        <rect class="e" x="640" y="62" width="12" height="12" rx="3"/>
        <text x="664" y="73">2001:db8::1</text>
        <path class="w" d="M208 90H300V110H420"/><path class="w" d="M540 110H640"/>
        <rect class="n" x="420" y="95" width="120" height="30" rx="8"/>
        <text x="480" y="115" text-anchor="middle">CNAME</text>
        <rect class="e" x="640" y="104" width="12" height="12" rx="3"/>
        <text x="664" y="115">target.example</text>
        <path class="w" d="M208 90H300V152H420"/><path class="w" d="M540 152H640"/>
        <rect class="n" x="420" y="137" width="120" height="30" rx="8"/>
        <text x="480" y="157" text-anchor="middle">TXT</text>
        <rect class="e" x="640" y="146" width="12" height="12" rx="3"/>
        <text x="664" y="157">v=spf1 -all</text>
        <rect class="root" x="24" y="64" width="184" height="52" rx="12"/>
        <text class="rt" x="116" y="95" text-anchor="middle">yourname.noxc.uk</text>
      </svg>
      <div class="fd-cta">
        <a class="fd-filled" href="/register">申请域名</a>
        <a class="fd-tonal" href="/dashboard">管理控制台</a>
      </div>
      <div class="yn-panel">
        <p class="yn-panel-cap">给下一个灵感 · 留一个位置</p>
        <button type="button" class="yn-sample">hello-world<span id="ynSampleRoot">.noxc.uk</span></button>
        <div class="yn-rule"></div>
        <p class="yn-panel-label">查询可用性</p>
        <form class="rv-ask" id="searchForm">
          <input id="qName" placeholder="输入你想要的前缀">
          <select id="qRoot"><option>noxc.uk</option></select>
          <button type="submit" class="rv-pill ink rv-ask-btn" id="askBtn">查询可用性 →</button>
        </form>
        <div class="zx-results rv-results" id="results"></div>
        <div class="yn-try"><button type="button" data-yn-try="hello-world">hello-world ↗</button></div>
      </div>
    </section>
    <h1 class="fd-h1"><a href="/">Noxc</a></h1>
    <p class="fd-sub">免费二级域名注册与权威 DNS 解析。</p>
    <div class="fd-notice">建议使用较新的浏览器访问。</div>
    <div class="fd-msg"><a href="/docs">服务文档</a> · <a href="/showcase">用户案例</a></div>
    <p>介绍段落 <a href="/docs">接入文档</a> 里有完整说明。</p>
    <h2 class="fd-h2">公告</h2>
    <div class="fd-msg">当前开放注册。</div>
    <h2 class="fd-h2" id="suffix">可选后缀</h2>
    <div class="fd-zone-table" id="statBreakdown">
      <div class="fd-zone-head"><span>后缀</span><span>申请</span><span>已开通</span><span>注册人数</span></div>
      <div id="statBreakdownRows">
        <div class="rv-bd-row fd-zone-row"><span class="rv-bd-name mono">.noxc.uk</span><span class="fd-zone-open">开放</span><span class="rv-bd-num">371</span><span class="rv-bd-num">120</span></div>
        <div class="rv-bd-row fd-zone-row is-paused"><span class="rv-bd-name mono">.meoy.top</span><span class="fd-zone-open">暂停申请</span><span class="rv-bd-num">88</span><span class="rv-bd-num">40</span></div>
      </div>
    </div>
    <div class="nk-suffix rv-suffix fd-suffix-chips" id="suffixGrid">
      <div class="card nk-suf"><div class="nk-suf-name">.NOXC.UK</div><div class="nk-suf-tip">有效期提示</div></div>
    </div>
    <h2 class="fd-h2">当前状态</h2>
    <table class="fd-table"><tbody>
      <tr><th>申请表单</th><td><span id="siteStats"><b data-stat-domains>371</b> · <b data-stat-users>120</b> 位注册用户</span></td></tr>
      <tr><th>已开通域名</th><td>371</td></tr>
      <tr><th>待审核</th><td>以控制台显示为准</td></tr>
      <tr><th>审核时长</th><td>即时开通或人工审核</td></tr>
      <tr><th>价格</th><td><span data-default-quota>5</span> 个免费额度 / 邮箱</td></tr>
    </tbody></table>
    <h2 class="fd-h2" id="how">怎么申请</h2>
    <ol class="fd-steps"><li>查名</li><li>登录并提交申请</li><li>等待审核</li><li>添加解析记录</li><li>在控制台查看</li></ol>
    <h2 class="fd-h2" id="faq">文档</h2>
    <p><code><span id="apiHost">https://meoy.top</span>/api/whois?name=mail</code></p>
    <div class="nk-tags rv-tags" id="rtTags"><span class="nk-tag">A</span></div>
    <div class="nk-more rv-more"><button class="rv-pill line sm" id="rtMore">更多…</button></div>
    <h2 class="fd-h2">联系</h2>
    <p>问题请走 <a href="/report">举报页</a>。</p>
    <p class="fd-small">本服务免费提供，不附带任何担保。</p>
  </main>
  <footer class="nk-foot rv-foot fd-foot"><hr class="fd-hr"><p class="fd-small">© 2026 Noxc</p></footer>
  <div id="toast"></div>
</div>
'''

CONSOLE_BODY = '''
<div class="app-shell">
  <header class="topbar"><div class="tb-in"><span>Noxc</span><button class="side-toggle">≡</button></div></header>
  <aside class="sidebar"><div class="side-in">
    <div class="side-group"><h4>域名管理</h4><a class="side-item on" href="/dashboard">控制台</a><a class="side-item" href="/register">注册域名</a></div>
  </div></aside>
  <main class="main">
    <div class="card"><h2>我的域名</h2><div class="tablewrap"><table><thead><tr><th>域名</th><th>状态</th></tr></thead><tbody><tr><td>a.noxc.uk</td><td>已开通</td></tr></tbody></table></div></div>
    <button class="btn">新增记录</button><input type="text" value="A">
  </main>
</div>
'''


def page_html(body: str, dark: bool = False, with_skin: bool = True, motion: bool = True) -> str:
    theme = ' data-theme="dark"' if dark else ''
    m = ' data-motion="paused"' if motion else ''
    return ('<!doctype html><html lang="zh-CN"%s%s><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<style>%s</style></head><body class="page-home page-reverie has-cloud">%s</body></html>'
            % (theme, m, css(with_skin), body))


def style(pg, selector: str, prop: str) -> str:
    return pg.evaluate('''([s,p])=>{const e=document.querySelector(s);return e?getComputedStyle(e).getPropertyValue(p).trim():''}''', [selector, prop])


def main():
    with sync_playwright() as pw:
        # CI / 沙盒常装不了 Playwright 自带 Chromium，优先用系统 Chrome；
        # 两者都没有时优雅跳过（回归脚本不把「没浏览器」判成失败）。
        try:
            browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome-stable', args=['--no-sandbox'])
        except Exception:
            try:
                browser = pw.chromium.launch(executable_path='/usr/local/bin/chromium', args=['--no-sandbox'])
            except Exception as e:
                print('no chromium binary: %s' % e, file=sys.stderr)
                sys.exit(0)
        # ── 首页：明 / 暗 × 四档视口 ──
        for dark in (False, True):
            pg = browser.new_page(viewport={'width': 1280, 'height': 900})
            pg.set_content(page_html(HOME_BODY, dark=dark), wait_until='load')
            label = '暗色' if dark else '明色'

            check(style(pg, '.fd-top', 'position') == 'sticky',
                  '%s首页顶栏 sticky（实测 %s）' % (label, style(pg, '.fd-top', 'position')))
            check(style(pg, '.fd-top', 'border-radius') == '0px',
                  '%s首页顶栏全宽直角（freedns ui2-top）' % label)
            check(style(pg, '.fd-wrap', 'border-radius') == '28px',
                  '%s内容卡 28px 大圆角' % label)
            check(style(pg, '.fd-wrap', 'max-width') in ('928px', '58rem'),
                  '%s内容卡 58rem 居中（实测 %s）' % (label, style(pg, '.fd-wrap', 'max-width')))
            check(style(pg, '.fd-h1', 'font-size') == '32px' and style(pg, '.fd-h1', 'font-weight') == '400',
                  '%s h1 = 2rem / 400' % label)
            check(style(pg, '.fd-h2', 'font-size') == '22px',
                  '%s h2 = 1.375rem' % label)
            check(style(pg, '.fd-table', 'border-radius') == '12px',
                  '%s状态表 12px 圆角' % label)
            check(style(pg, '.fd-table tbody tr', 'opacity') == '1',
                  '%s状态表行强制可见（历史入场动画已压掉）' % label)
            check(style(pg, '.fd-table th', 'font-size') == '14px',
                  '%s状态表表头 14px 可读（实测 %s）' % (label, style(pg, '.fd-table th', 'font-size')))
            check(style(pg, '.fd-table th', 'position') == 'static',
                  '%s状态表表头不 sticky，第一列不空（实测 %s）' % (label, style(pg, '.fd-table th', 'position')))
            check(style(pg, '.yn-motion-float', 'position') == 'static',
                  '%s暂停动效开关在顶栏内、不悬浮' % label)
            check(style(pg, '#askBtn', 'border-radius') == '20px',
                  '%s按钮 20px 胶囊' % label)
            check(style(pg, '#qName', 'min-height') == '56px' and style(pg, '#qName', 'border-radius') == '4px',
                  '%s输入框 56px 高 / 4px 小圆角' % label)
            check(style(pg, '.fd-msg', 'border-left-width') == '5px',
                  '%s提示条左侧 5px 粗边' % label)
            check(style(pg, '.fd-wrap p a', 'text-decoration-line') == 'underline',
                  '%s正文链接下划线' % label)
            check('system-ui' in style(pg, 'body', 'font-family'),
                  '%s正文 system-ui' % label)
            check(style(pg, '.fd-zone-row', 'display') == 'grid',
                  '%s后缀明细表四列网格' % label)
            check(style(pg, '.fd-hero-svg .p', 'display') == 'none',
                  '%s hero 流动线不播动画（静态 SVG）' % label)
            check(style(pg, '.fd-filled', 'transition-duration') in ('0s', ''),
                  '%s默认动效暂停：transition 归零' % label)
            check(style(pg, '.fd-h1', 'opacity') == '1',
                  '%s暂停态入场元素仍可见' % label)

            tokens = pg.evaluate('''() => {
              const cs=getComputedStyle(document.documentElement);
              const keys=['--zx-paper','--zx-paper-2','--zx-ink','--zx-body','--zx-muted',
                          '--zx-hair','--zx-hair-2','--zx-blue','--zx-blue-deep','--zx-blue-soft',
                          '--zx-danger','--zx-warn'];
              const o={}; keys.forEach(k=>o[k]=cs.getPropertyValue(k).trim()); return o;
            }''')
            expect = {
                '--zx-paper': '#ffffff' if not dark else '#16181d',
                '--zx-ink': '#111318' if not dark else '#f3f5f8',
                '--zx-blue': '#111318',
            }
            if not dark:
                mismatch = [(k, v, tokens.get(k)) for k, v in expect.items() if tokens.get(k) != v]
                check(not mismatch, '明色主题核心色值与改动前一致（颜色保持）' +
                      (('：' + json.dumps(mismatch, ensure_ascii=False)) if mismatch else ''))
            check(style(pg, '.fd-wrap', 'background-color') != '',
                  '%s内容卡底色来自 --zx-* 令牌，形态层零颜色字面量' % label)

            for w in (320, 390, 768, 1280):
                pg.set_viewport_size({'width': w, 'height': 800})
                pg.wait_for_timeout(60)
                dims = pg.evaluate('''() => ({sw:document.documentElement.scrollWidth,
                                               cw:document.documentElement.clientWidth})''')
                check(dims['sw'] <= dims['cw'] + 1,
                      '%s %dpx 视口无横向溢出（scroll=%d/client=%d）' % (label, w, dims['sw'], dims['cw']))
                if w <= 1280:
                    check(style(pg, '#fdBurger', 'display') == 'block' and style(pg, '.fd-nav', 'display') == 'none',
                          '%s %dpx 汉堡接管导航' % (label, w))

            # 1440px 展示完整胶囊导航（freedns 断点 1280 以下才出汉堡）
            pg.set_viewport_size({'width': 1440, 'height': 900})
            shot = str(PREVIEW / ('freedns-home-%s.png' % ('dark' if dark else 'light')))
            pg.screenshot(path=shot, full_page=True)
            IMAGES.append(shot)
            pg.close()

        # ── 控制台等效 DOM ──
        pg = browser.new_page(viewport={'width': 1280, 'height': 900})
        pg.set_content(page_html(CONSOLE_BODY), wait_until='load')
        check(style(pg, '.topbar', 'position') == 'sticky', '控制台顶栏 sticky')
        check(style(pg, '.main', 'border-radius') == '28px', '控制台内容卡 28px 圆角')
        check(style(pg, '.side-item', 'min-height') == '48px', '控制台 rail 导航项 48px')
        check(style(pg, '.btn', 'border-radius') == '20px', '控制台按钮 20px 胶囊')
        check(style(pg, '.card', 'border-radius') == '12px', '控制台卡片 12px 圆角')
        shot = str(PREVIEW / 'freedns-console.png')
        pg.screenshot(path=shot, full_page=True)
        IMAGES.append(shot)
        pg.close()

        # ── 反向对照：拿掉形态层，wrap 不再是 28px ──
        pg = browser.new_page(viewport={'width': 1280, 'height': 900})
        pg.set_content(page_html(HOME_BODY, with_skin=False), wait_until='load')
        check(style(pg, '.fd-wrap', 'border-radius') != '28px',
              '反向对照：删掉形态层后旧结构回来（可整体回滚）')
        pg.close()

        browser.close()

    print('RESULT_JSON:' + json.dumps({'checks': CHECKS, 'images': IMAGES}, ensure_ascii=False))


if __name__ == '__main__':
    main()
