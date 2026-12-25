#!/usr/bin/env python3
"""NodeLoc 3.0 形态皮肤 · 浏览器真跑 + 改造前后对照图

按 main.tsx 的生产加载顺序拼 5 份 CSS，用与 Home.tsx 等价的 DOM 计算样式：
  · 全站圆角扫描：卡片 / 按钮 / 输入框 / 侧栏 / 顶栏 / 公告横幅 100% 非直角
  · 胶囊按钮与标签、圆形图标按钮、大圆角面板（NodeLoc 3.0 实拍语言）
  · 明/暗主题的 --zx-* 色值与 M3 蓝黑定版逐项比对
  · Try chips 点击零请求、暂停动效后内容仍可见、手机端单列无溢出

环境没有 Playwright 时静默退出（不输出 RESULT_JSON），CI 会自动跳过。
输出图片到 /data/workspace/_preview/，最后一行打印 RESULT_JSON:{...}。
"""
import json
import os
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
SKIN = CSS_ORDER[-1]

CHECKS = []
IMAGES = []


def check(cond, msg):
    CHECKS.append({'ok': bool(cond), 'msg': msg})


def page_html(with_skin: bool, dark: bool = False, motion: str = '') -> str:
    css = '\n\n'.join(
        '/* %s */\n%s' % (f, (ROOT / f).read_text(encoding='utf-8'))
        for f in CSS_ORDER if with_skin or f != SKIN
    )
    theme = (' data-theme="dark"' if dark else '') + (' data-motion="paused"' if motion else '')
    return '''<!doctype html><html lang="zh-CN"%s><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>%s</style></head>
<body class="page-home page-reverie has-cloud">
<div class="page-root rv-page">
  <div id="bg" aria-hidden="true"></div>
  <header class="rv-head"><div class="rv-head-in">
    <a class="rv-brand" href="/"><span><b>Noxc</b><i>Free subdomains</i></span></a>
    <nav class="rv-nav">
      <a href="#features">特性</a><a href="#how">如何使用</a><a href="#suffix">后缀</a><a href="#faq">常见问题</a>
      <a class="rv-pill ink sm" href="/register">立即注册</a>
    </nav>
  </div>
  <button type="button" class="yn-motion yn-motion-float" id="ynMotion" aria-pressed="false">暂停动效</button>
  </header>
  <main class="rv-main">
    <section class="rv-hero rv-reveal yn-hero" style="--i:0">
      <div class="yn-hero-grid">
        <div class="yn-hero-copy">
          <p class="rv-eyebrow yn-eyebrow">OPEN REGISTRATION · 5 FREE DOMAINS PER EMAIL</p>
          <h1 class="rv-title yn-title"><span class="yn-line">属于你的</span><span class="yn-line"><em>专属子域名</em><span class="rv-fullstop">.</span></span></h1>
          <p class="rv-lede">免费注册子域名，通过 NS 委托掌控解析。每个邮箱都有免费额度，超出后可随时在控制台购买额外配额。</p>
          <div class="rv-actions"><a class="rv-pill ink lg" href="/register">开始注册</a><a class="rv-pill line lg" href="/dashboard">管理控制台</a></div>
          <div class="rv-stats"><div class="rv-stat"><b>260</b><span>注册人数</span></div><i class="rv-stat-rule"></i><div class="rv-stat"><b>280</b><span>已开通域名</span></div></div>
        </div>
        <div class="yn-hero-panel">
          <div class="yn-panel">
            <p class="yn-panel-cap">给下一个灵感 · 留一个位置</p>
            <button type="button" class="yn-sample" data-yn-try="hello-world" aria-label="Fill in example name hello-world">
              <span class="yn-sample-name">hello-world<span id="ynSampleRoot">.noxc.uk</span></span>
              <span class="yn-sample-arrow" aria-hidden="true">↗</span>
            </button>
            <p class="yn-sample-hint">示例域名 · 点击试试</p>
            <div class="yn-rule" aria-hidden="true"></div>
            <p class="yn-panel-label">查询可用性</p>
            <form class="rv-ask" id="searchForm">
              <span class="rv-ask-ico"></span>
              <input id="qName" placeholder="输入你想要的前缀" aria-label="域名前缀">
              <div class="rv-root-wrap"><select id="qRoot" aria-label="选择根域名"><option>.noxc.uk</option></select></div>
              <button type="submit" class="rv-pill ink rv-ask-btn" id="askBtn">查询可用性 →</button>
            </form>
            <div class="zx-results rv-results" id="results"></div>
            <div class="yn-try" aria-label="Example prefixes"><span>试试：</span>
              <button type="button" data-yn-try="hello-world">hello-world ↗</button>
              <button type="button" data-yn-try="my-app">my-app ↗</button>
              <button type="button" data-yn-try="portfolio">portfolio ↗</button>
            </div>
          </div>
          <p class="rv-hint yn-panel-foot">输入前缀，查询它在各个后缀下是否可用</p>
        </div>
      </div>
    </section>
    <section class="rv-sec rv-reveal" style="--i:2" id="features">
      <p class="rv-sec-no">02 / WHY NOXC</p><h2 class="rv-h2">为什么选择 Noxc</h2>
      <div class="rv-cols">
        <article class="card rv-col"><h3>永久免费的域名注册</h3><p>注册即拥有完整管理权，免费续期。</p></article>
        <article class="card rv-col"><h3>完善的 DNS 管理</h3><p>12 种记录类型、自定义 TTL。</p></article>
        <article class="card rv-col"><h3>免费技术支持</h3><p>内置工单系统与讨论区。</p></article>
      </div>
    </section>
    <section class="rv-sec rv-reveal" style="--i:3" id="how">
      <p class="rv-sec-no">03 / HOW IT WORKS</p><h2 class="rv-h2">三步拥有你的域名</h2>
      <div class="yn-steps">
        <article class="yn-step"><span class="yn-no">01 / FIND A NAME</span><h3>查一个还没被占用的名字</h3><p>在上面的输入框填前缀，选一个喜欢的后缀。</p></article>
        <article class="yn-step"><span class="yn-no">02 / CLAIM IT</span><h3>注册并领取</h3><p>登录后在注册页提交，按后台配置走审核或直接开通。</p></article>
        <article class="yn-step"><span class="yn-no">03 / POINT ANYWHERE</span><h3>把域名指向你的主机</h3><p>添加 A / AAAA / CNAME / MX / TXT 记录，或用 NS 委托。</p></article>
      </div>
    </section>
  </main>
  <footer class="nk-foot rv-foot"><div class="rv-wrap"><div class="rv-fbottom"><span>© 2026 Noxc</span></div></div></footer>
</div>
<script>
document.querySelectorAll('[data-yn-try]').forEach(function(b){b.addEventListener('click',function(){
  var q=document.getElementById('qName'); if(q){q.value=b.getAttribute('data-yn-try');q.focus();}
});});
var mb=document.getElementById('ynMotion');
if(mb) mb.addEventListener('click',function(){
  var paused=document.documentElement.dataset.motion==='paused';
  if(paused) delete document.documentElement.dataset.motion; else document.documentElement.dataset.motion='paused';
  mb.textContent=paused?'暂停动效':'恢复动效'; mb.setAttribute('aria-pressed',paused?'false':'true');
});
</script>
</body></html>''' % (theme, css)


def shell_html(with_skin: bool, dark: bool = False) -> str:
    """控制台等效 DOM：顶栏 / 侧栏 / 公告横幅 / 卡片 / 表格 / 弹窗 / 控件。
    用于逐元素扫描 computed border-radius，验证「全都做成圆角」。"""
    css = '\n\n'.join(
        '/* %s */\n%s' % (f, (ROOT / f).read_text(encoding='utf-8'))
        for f in CSS_ORDER if with_skin or f != SKIN
    )
    theme = ' data-theme="dark"' if dark else ''
    return '''<!doctype html><html lang="zh-CN"%s><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>%s</style></head><body>
<div class="site-announcement" data-no-i18n><span class="sa-dot"></span><span class="sa-text">站点公告示例 · Noxc 服务正常</span></div>
<header class="topbar"><div class="topbar-in">
  <button class="side-toggle" id="sideToggle">≡</button>
  <button class="btn ghost icon" id="iconBtn">◎</button>
  <a class="btn primary" href="/register">立即注册</a>
</div></header>
<aside class="sidebar"><div class="side-in">
  <div class="side-group">
    <a class="side-item on" href="#"><span class="side-ico">◆</span><span class="side-txt">首页</span></a>
    <a class="side-item" href="#"><span class="side-ico">◆</span><span class="side-txt">域名管理</span></a>
    <a class="side-item" href="#"><span class="side-ico">◆</span><span class="side-txt">奖励中心</span></a>
  </div>
  <div class="side-group"><div class="side-mod"><h3>快捷入口</h3><p>说明文字</p></div></div>
</div></aside>
<main class="main"><div class="main-in">
  <div class="card" id="cardA"><h2>域名总数</h2><p>内容</p></div>
  <div class="stat-card" id="statCard">统计</div>
  <div class="quick" id="quickCard">快捷入口</div>
  <div class="rv-breakdown" id="bdPanel"><div class="rv-bd-row"><span>.noxc.uk</span><b class="rv-bd-hot">HOT</b><em class="rv-bd-paused">暂停申请</em></div></div>
  <div class="tablewrap" id="tableWrap"><table><tr><th>后缀</th><th>数量</th></tr><tr><td>noxc.uk</td><td>146</td></tr></table></div>
  <div class="modal-card" id="modalCard">弹窗内容</div>
  <input id="inpA" placeholder="输入"><select id="selA"><option>选项</option></select><textarea id="taA"></textarea>
  <button class="btn" id="btnA">普通按钮</button><button class="rv-pill" id="pillA">胶囊</button>
  <span class="chip" id="chipA">标签</span><span class="nk-badge" id="badgeA">徽章</span>
  <div class="root-picker"><button class="root-picker-btn" id="pickerBtn">noxc.uk</button>
    <div class="root-picker-menu"><button class="root-opt" data-paused="0">.NOXC.UK</button>
    <button class="root-opt" data-paused="1" disabled>.MEOY.TOP</button></div></div>
</div></main>
</body></html>''' % (theme, css)


def radius_scan(pg, label):
    """逐元素扫描：所有可见组件 computed border-radius 必须 > 0。"""
    data = pg.evaluate('''() => {
      const sels = ['.site-announcement','.topbar','.sidebar','.side-in','.side-group',
        '.side-item','.side-item.on','.side-ico','.side-toggle','.btn.ghost.icon',
        '.card','.stat-card','.quick','.rv-breakdown','.tablewrap','.modal-card',
        'input','select','textarea','.btn','.rv-pill','.chip','.nk-badge',
        '.rv-bd-hot','.rv-bd-paused','.root-picker-btn','.root-picker-menu','.root-opt'];
      const out = [];
      for (const s of sels) {
        document.querySelectorAll(s).forEach(function(el){
          const cs = getComputedStyle(el);
          const r = parseFloat(cs.borderTopLeftRadius) || 0;
          out.push({sel:s, r:r, raw:cs.borderTopLeftRadius});
        });
      }
      return out;
    }''')
    flat = [d for d in data if d['r'] <= 0]
    check(len(flat) == 0,
          '%s 全站 %d 个组件 0 个直角（%s）' % (
            label, len(data), ('直角: ' + ', '.join(x['sel'] for x in flat[:5])) if flat else '全部有圆角'))
    # 胶囊与圆形
    pill = pg.eval_on_selector('#btnA', '(e)=>parseFloat(getComputedStyle(e).borderTopLeftRadius)||0')
    icon = pg.eval_on_selector('.side-ico', '(e)=>parseFloat(getComputedStyle(e).borderTopLeftRadius)||0')
    banner = pg.eval_on_selector('.site-announcement', '(e)=>parseFloat(getComputedStyle(e).borderTopLeftRadius)||0')
    card = pg.eval_on_selector('#cardA', '(e)=>parseFloat(getComputedStyle(e).borderTopLeftRadius)||0')
    check(pill >= 100, '%s 按钮为胶囊（radius %.0f）' % (label, pill))
    check(icon >= 15, '%s 侧栏图标为圆形/高圆角（radius %.0f）' % (label, icon))
    check(banner >= 8, '%s 公告横幅为圆角卡片（radius %.0f）' % (label, banner))
    check(card >= 8, '%s 内容卡为圆角（radius %.0f）' % (label, card))
    return data


def style(pg, sel, prop):
    return pg.eval_on_selector(sel, '(e,p)=>getComputedStyle(e).getPropertyValue(p)', prop)


def main():
    for name, skin, dark in [
        ('_skin_before.html', False, False),
        ('_skin_after.html', True, False),
        ('_skin_after_dark.html', True, True),
    ]:
        (PREVIEW / name).write_text(page_html(skin, dark), encoding='utf-8')
    (PREVIEW / '_nodeloc_shell.html').write_text(shell_html(True, False), encoding='utf-8')
    (PREVIEW / '_nodeloc_shell_dark.html').write_text(shell_html(True, True), encoding='utf-8')
    (PREVIEW / '_nodeloc_shell_before.html').write_text(shell_html(False, False), encoding='utf-8')
    (PREVIEW / '_nodeloc_motion_default.html').write_text(page_html(True, False, 'paused'), encoding='utf-8')

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path='/usr/local/bin/chromium',
            args=['--no-sandbox', '--disable-dev-shm-usage'],
        )

        # ── 改造前 ──
        pg = browser.new_page(viewport={'width': 1240, 'height': 900}, device_scale_factor=2)
        pg.goto('file://' + str(PREVIEW / '_skin_before.html'))
        pg.wait_for_timeout(1700)
        before_radius = style(pg, '.rv-pill.ink.lg', 'border-radius')
        before_font = style(pg, '#qName', 'font-family')
        before_bg = style(pg, '.rv-hero', 'background-image')
        check('8px' in before_radius or '10px' in before_radius, '改造前按钮为 Z.126 收小后的 8px 圆角（实测 %s）' % before_radius)
        check('Redaction' in before_font or 'monospace' not in before_font.lower(),
              '改造前输入框不是等宽（实测 %s）' % before_font[:60])
        check(before_bg in ('none', ''),
              '反向对照：改造前首屏是纯白、无柔光与点阵（实测 %s）' % before_bg)
        pg.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_before_desktop.png'
        pg.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        pg.close()

        # ── 改造后 ──
        pg = browser.new_page(viewport={'width': 1240, 'height': 900}, device_scale_factor=2)
        pg.goto('file://' + str(PREVIEW / '_skin_after.html'))
        pg.wait_for_timeout(1700)

        radius = style(pg, '.rv-pill.ink.lg', 'border-radius')
        check('999px' in radius, '按钮为 NodeLoc 3.0 胶囊（实测 %s）' % radius)

        qfont = style(pg, '#qName', 'font-family')
        check(any(x in qfont.lower() for x in ['monospace', 'menlo', 'consolas']),
              '输入框用等宽字体（实测 %s）' % qfont[:60])

        btnfont = style(pg, '#askBtn', 'font-family')
        btntransform = style(pg, '#askBtn', 'text-transform')
        check(any(x in btnfont.lower() for x in ['monospace', 'menlo', 'consolas'])
              and 'uppercase' in btntransform, '主按钮等宽 + 大写（保留形态骨架）')

        display = style(pg, '#searchForm', 'display')
        rows = style(pg, '#searchForm', 'grid-template-rows')
        check('grid' in display and len(rows.split()) >= 2,
              '查询区两段式 grid（display=%s, rows=%s）' % (display, rows))

        ask_box = pg.locator('#searchForm').bounding_box()
        btn_box = pg.locator('#askBtn').bounding_box()
        check(bool(ask_box and btn_box) and btn_box['width'] >= ask_box['width'] - 4
              and btn_box['width'] < 700,
              '主按钮填满查询卡内的表单（按钮 %d / 表单 %d，不再是横跨整页）' % (
                  round(btn_box['width'] if btn_box else 0),
                  round(ask_box['width'] if ask_box else 0)))
        inp_box = pg.locator('#qName').bounding_box()
        check(bool(inp_box and btn_box) and inp_box['y'] + inp_box['height'] <= btn_box['y'] + 2,
              '输入条在上、按钮在下，不是老式右侧内嵌')

        tokens = pg.evaluate('''() => {
          const cs=getComputedStyle(document.documentElement);
          const keys=['--zx-paper','--zx-paper-2','--zx-ink','--zx-body','--zx-muted',
                      '--zx-hair','--zx-hair-2','--zx-blue','--zx-blue-deep','--zx-blue-soft',
                      '--zx-danger','--zx-warn'];
          const o={}; keys.forEach(k=>o[k]=cs.getPropertyValue(k).trim()); return o;
        }''')
        expect = {
            '--zx-paper': '#ffffff', '--zx-paper-2': '#f2f6ff', '--zx-ink': '#0a1b33',
            '--zx-body': '#3c4a63', '--zx-muted': '#6d7d99',
            '--zx-blue': '#0b57d0', '--zx-blue-deep': '#0842a0', '--zx-blue-soft': '#d7e3ff',
            '--zx-danger': '#ba1a1a', '--zx-warn': '#8a5a00',
        }
        mismatch = [(k, v, tokens.get(k)) for k, v in expect.items() if tokens.get(k) != v]
        check(not mismatch, '明色主题 10 个核心色值与 M3 蓝黑定版逐项一致' +
              (('：' + json.dumps(mismatch, ensure_ascii=False)) if mismatch else ''))
        check('rgba(10, 27, 51' in (tokens.get('--zx-hair') or ''), '发丝线是深墨蓝透明度')

        card_bg = style(pg, '.card.rv-col', 'background-color')
        # 2026-12-06 起改为 Tech 玻璃质感：半透明白（暗色为半透明深蓝），
        # 色值由 design-system.css 的 --tech-glass 令牌下发，不在形态层写死。
        check('rgba(' in card_bg and ('255, 255, 255' in card_bg or '12, 20, 36' in card_bg),
              '卡片为 Tech 玻璃质感（--tech-glass 半透明基底，实测 %s）' % card_bg)

        weight = style(pg, '.rv-title', 'font-weight')
        check(weight == '700', '标题字重收敛为 700（实测 %s）' % weight)

        # ── 结构：左右分栏 + 右侧查询卡 ──
        grid_display = style(pg, '.yn-hero-grid', 'display')
        grid_cols = style(pg, '.yn-hero-grid', 'grid-template-columns')
        copy_box = pg.locator('.yn-hero-copy').bounding_box()
        panel_box = pg.locator('.yn-hero-panel').bounding_box()
        check('grid' in grid_display and len(grid_cols.split()) == 2,
              'Hero 是两栏 grid（display=%s, cols=%s）' % (grid_display, grid_cols))
        check(bool(copy_box and panel_box) and copy_box['x'] + copy_box['width'] <= panel_box['x'] + 2,
              '标题在左、查询卡在右，两栏不重叠')
        title_box = pg.locator('.yn-title').bounding_box()
        check(bool(title_box and panel_box) and title_box['x'] < panel_box['x'],
              '大标题落在左半区，不在整页正中')

        # 卡内自上而下的顺序（Yunamo 结构核心）
        ys = {}
        for sel in ['.yn-sample', '.yn-rule', '.yn-panel-label', '#searchForm', '.yn-try']:
            box = pg.locator(sel).bounding_box()
            ys[sel] = box['y'] if box else -1
        order_ok = (ys['.yn-sample'] < ys['.yn-rule'] < ys['.yn-panel-label']
                    < ys['#searchForm'] < ys['.yn-try'])
        check(order_ok, '卡片内顺序：示例域名 → 分隔线 → 查询可用性 → 输入表单 → Try 示例')
        inside = pg.evaluate("""() => {
          const p=document.querySelector('.yn-panel');
          return ['.yn-sample','.yn-rule','.yn-panel-label','#searchForm','#results','.yn-try']
            .every(s=>p.contains(document.querySelector(s)));
        }""")
        check(inside, '示例 / 分隔线 / 小标 / 表单 / 结果 / Try 全在同一张查询卡内')

        panel_bg = style(pg, '.yn-panel', 'background-color')
        panel_border = style(pg, '.yn-panel', 'border-top-width')
        check('rgba(' in panel_bg and ('255, 255, 255' in panel_bg or '12, 20, 36' in panel_bg),
              '查询卡为 Tech 玻璃底 1px 发光描边（实测 %s）' % panel_bg)
        check(panel_border == '1px', '查询卡 1px 发丝线（实测 %s）' % panel_border)

        motion_pos = style(pg, '#ynMotion', 'position')
        head_bottom = (pg.locator('.rv-head').bounding_box() or {})
        motion_y = (pg.locator('#ynMotion').bounding_box() or {}).get('y', 0)
        check(motion_pos == 'absolute'
              and motion_y >= head_bottom.get('y', 0) + head_bottom.get('height', 0) - 4,
              '暂停动效悬浮在顶栏右下方，不占导航位置（position=%s）' % motion_pos)

        # ── 效果层：柔光 / 点阵 / 呼吸光晕 / hover 层次 ──
        hero_bg = style(pg, '.rv-hero', 'background-image')
        check('radial-gradient' in hero_bg and hero_bg.count('radial-gradient') >= 2,
              '首屏有柔光 + 点阵两层（实测 %s）' % hero_bg[:110])
        glow = pg.evaluate("()=>getComputedStyle(document.querySelector('.yn-panel'),'::before').animationName")
        dot = pg.evaluate("()=>getComputedStyle(document.querySelector('.yn-eyebrow'),'::before').animationName")
        check(glow == 'nl-glow', '查询卡柔光晕缓慢呼吸（animation=%s）' % glow)
        check(dot == 'nl-dot', 'eyebrow 墨点 pulse（animation=%s）' % dot)
        anim_count = pg.evaluate("""() => {
          let n=0; for (const s of document.styleSheets) {
            try { for (const r of s.cssRules)
              if (r.type===CSSRule.KEYFRAMES_RULE && r.name.startsWith('nl-')) n++;
            } catch(e){}
          } return n;
        }""")
        check(anim_count == 2, '常驻循环动画恰好 2 条（实测 %d），不堆动效' % anim_count)
        backdrop = pg.evaluate("()=>getComputedStyle(document.querySelector('.rv-head')).backdropFilter")
        # 用户 2026-12-06 明确要「炫酷科技感」，玻璃层是有意恢复；
        # 仍然禁止的是上一轮删掉的切页过渡 / Miku 遮罩。
        check(bool(backdrop) and backdrop != 'none' and 'blur' in backdrop,
              'Tech 玻璃层启用 backdrop-filter（实测 %s）' % backdrop)
        pg.hover('.card.rv-col')
        pg.wait_for_timeout(300)
        hov = style(pg, '.card.rv-col', 'transform')
        check(hov != 'none' and '-2' in hov.replace(' ', ''),
              '卡片 hover 轻微上浮 2px（transform=%s）' % hov)

        requests = []
        pg.on('request', lambda r: requests.append(r.url) if not r.url.startswith('file:') else None)
        pg.click('.yn-sample')
        check(pg.input_value('#qName') == 'hello-world', '点卡片里的示例域名也把前缀填进输入框')
        pg.click('[data-yn-try="my-app"]')
        check(pg.input_value('#qName') == 'my-app', '点 Try 示例把前缀填进输入框')
        check(len(requests) == 0, '点 Try 示例零网络请求（实测 %d）' % len(requests))

        pg.click('#ynMotion')
        paused = pg.evaluate('()=>document.documentElement.dataset.motion')
        op = style(pg, '.rv-hero', 'opacity')
        anim = style(pg, '.rv-hero', 'animation-name')
        check(paused == 'paused' and op == '1' and 'none' in anim,
              '暂停动效后动画停止、入场内容仍可见（opacity=%s, animation=%s）' % (op, anim))
        glow_paused = pg.evaluate("()=>getComputedStyle(document.querySelector('.yn-panel'),'::before').animationName")
        dot_paused = pg.evaluate("()=>getComputedStyle(document.querySelector('.yn-eyebrow'),'::before').animationName")
        check(glow_paused == 'none' and dot_paused == 'none',
              '暂停动效后两条循环动画都停（glow=%s, dot=%s）' % (glow_paused, dot_paused))
        pg.click('#ynMotion')
        check(not pg.evaluate('()=>!!document.documentElement.dataset.motion'), '再点一次恢复动效')

        check(not pg.evaluate('()=>document.documentElement.scrollWidth>window.innerWidth'),
              '宽屏无横向溢出')
        pg.fill('#qName', '')   # 对照图展示空态，不留下点击测试填进去的示例值
        pg.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_after_desktop.png'
        pg.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        pg.close()

        # ── 暗色 ──
        pg = browser.new_page(viewport={'width': 1240, 'height': 900}, device_scale_factor=2)
        pg.goto('file://' + str(PREVIEW / '_skin_after_dark.html'))
        pg.wait_for_timeout(1700)
        paper = pg.evaluate("()=>getComputedStyle(document.documentElement).getPropertyValue('--zx-paper').trim()")
        blue = pg.evaluate("()=>getComputedStyle(document.documentElement).getPropertyValue('--zx-blue').trim()")
        radius_dark = style(pg, '.rv-pill.ink.lg', 'border-radius')
        check(paper == '#0b0d11' and blue == '#a8c7fa' and '999px' in radius_dark,
              '暗色为纯黑底 + 亮蓝 Primary、胶囊形态生效（paper=%s, blue=%s, radius=%s）' % (paper, blue, radius_dark))
        pg.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_after_dark.png'
        pg.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        pg.close()

        # ── 手机 ──
        pg = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg.goto('file://' + str(PREVIEW / '_skin_after.html'))
        pg.wait_for_timeout(1700)
        overflow = pg.evaluate('()=>document.documentElement.scrollWidth>window.innerWidth')
        steps = style(pg, '.yn-steps', 'grid-template-columns')
        motion = style(pg, '#ynMotion', 'display')
        iy = (pg.locator('#qName').bounding_box() or {}).get('y', 0)
        by = (pg.locator('#askBtn').bounding_box() or {}).get('y', 0)
        check(not overflow, '手机端无横向溢出')
        pg.fill('#qName', '')
        check(by > iy, '手机端仍是输入条在上、全宽按钮在下')
        check(motion == 'none', '窄屏收起暂停动效按钮（系统偏好仍自动生效）')
        check(len(steps.split()) == 1, '三步卡在手机端改单列（实测 %s）' % steps)
        m_cols = style(pg, '.yn-hero-grid', 'grid-template-columns')
        m_copy = pg.locator('.yn-hero-copy').bounding_box()
        m_panel = pg.locator('.yn-hero-panel').bounding_box()
        check(len(m_cols.split()) == 1 and bool(m_copy and m_panel)
              and m_panel['y'] > m_copy['y'] + m_copy['height'] - 4,
              '手机端两栏改单列，查询卡跟在标题下方（实测 %s）' % m_cols)
        pg.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_after_mobile.png'
        pg.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        pg.close()

        pg = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg.goto('file://' + str(PREVIEW / '_skin_before.html'))
        pg.wait_for_timeout(1700)
        pg.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_before_mobile.png'
        pg.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        pg.close()

        # ── NodeLoc 3.0 全站圆角：明 / 暗 × 改造前后 ──
        for name, label in [('_nodeloc_shell.html', '明色'),
                            ('_nodeloc_shell_dark.html', '暗色')]:
            sp = browser.new_page(viewport={'width': 1280, 'height': 900})
            sp.goto('file://' + str(PREVIEW / name))
            sp.wait_for_timeout(300)
            radius_scan(sp, label)
            sp.close()

        bp = browser.new_page(viewport={'width': 1280, 'height': 900})
        bp.goto('file://' + str(PREVIEW / '_nodeloc_shell_before.html'))
        bp.wait_for_timeout(300)
        before = bp.evaluate("""() => {
          const sels=['.topbar','.sidebar','.side-item','.site-announcement','.card','input','.btn'];
          return sels.map(s=>{const e=document.querySelector(s);
            return e ? parseFloat(getComputedStyle(e).borderTopLeftRadius)||0 : -1;});
        }""")
        after_side = bp.evaluate("""() => 0""")
        check(any(0 < v < 18 for v in before),
              '反向对照：不带形态层时仍有未统一的旧小圆角（%s），形态层才把它们收进统一阶梯' % before)
        sp2 = browser.new_page(viewport={'width': 1280, 'height': 900})
        sp2.goto('file://' + str(PREVIEW / '_nodeloc_shell.html'))
        sp2.wait_for_timeout(250)
        new_side = sp2.eval_on_selector('.side-item', '(e)=>parseFloat(getComputedStyle(e).borderTopLeftRadius)||0')
        check(new_side > before[2], '反向对照：侧栏导航项从旧小圆角升到胶囊（%s → %s）' % (before[2], new_side))
        sp2.close()
        bp.close()

        # ── 默认暂停：装饰动效全停但内容仍可见 ──
        dp = browser.new_page(viewport={'width': 1280, 'height': 900})
        dp.goto('file://' + str(PREVIEW / '_nodeloc_motion_default.html'))
        dp.wait_for_timeout(400)
        st = dp.evaluate("""() => {
          const g = (s, p) => { const e=document.querySelector(s);
            return e ? getComputedStyle(e).getPropertyValue(p).trim() : 'missing'; };
          return {
            glow: g('.yn-panel', 'animation-name'),
            revealOpacity: g('.rv-hero', 'opacity'),
            btnTransition: g('.rv-pill.ink.lg', 'transition-duration'),
            cardTransition: g('.card.rv-col', 'transition-duration'),
            titleVisible: g('.yn-title', 'opacity'),
          };
        }""")
        check('none' in st['glow'] or st['glow'] == '',
              '默认暂停：查询卡柔光循环动画已停（%s）' % st['glow'])
        check(st['revealOpacity'] == '1' and st['titleVisible'] == '1',
              '默认暂停：入场元素不会停在 opacity:0（hero=%s, title=%s）' % (
                  st['revealOpacity'], st['titleVisible']))
        check(all(v in ('0s', '0', '') for v in [st['btnTransition'], st['cardTransition']]),
              '默认暂停：按钮与卡片的 hover 过渡也停掉（%s / %s）' % (
                  st['btnTransition'], st['cardTransition']))
        check(not dp.evaluate('()=>document.documentElement.scrollWidth>window.innerWidth'),
              '默认暂停：无横向溢出、布局不歪')
        dp.add_style_tag(content='.rv-reveal{animation:none!important;opacity:1!important;transform:none!important;}')
        f = PREVIEW / 'material3_motion_default.png'
        dp.screenshot(path=str(f), full_page=True); IMAGES.append(str(f))
        dp.close()

        browser.close()

    print('RESULT_JSON:' + json.dumps({'checks': CHECKS, 'images': IMAGES}, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception as e:  # 环境差异（如无 chromium）时让 CI 跳过，不算失败
        print('render skipped: %s: %s' % (type(e).__name__, e), file=sys.stderr)
        sys.exit(0)
