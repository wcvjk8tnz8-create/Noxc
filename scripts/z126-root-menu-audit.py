#!/usr/bin/env python3
"""Z.126 · 注册页后缀菜单不遮挡表单（真跑 Chromium · PR1 文档流方案）

站长实拍（深色 iPad）：菜单展开后中部被一大块深色卡片压住，只露出头几项
与最底一项。真跑 elementFromPoint 确认命中 #note；菜单 z-index:120 反而
排在 static textarea 之下（.reg-card 的 transform 层叠上下文 + 原生滚动
控件合成层提升），调 z-index / translateZ / 去 transform 都无效。

修复（PR1）：展开时菜单改为文档流内整行块（position:static，把下方表单
往下推），补回网格排布并限高滚动；关闭时 display:none 不占位。

验收：桌面 / iPad / 手机三视口 × 浅色 / 深色，5 点命中全在菜单内、
点击选项能选中并移回、切页无孤儿、零 JS 错误、零横向溢出。
报告写 /data/workspace/_preview/z126_root_menu_audit.json，有问题 exit 1。
"""
import json, shutil, sys
from pathlib import Path
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('playwright not available', file=sys.stderr); sys.exit(0)
exec(open(str(Path(__file__).resolve().parent / '_probe126.py')).read().split('with sync_playwright() as p:')[0].replace(
    "#!/usr/bin/env python3\n", '').replace('"""临时复现：注册页后缀下拉展开后是否被别的卡片盖住 / 是否超高"""\n', ''))

PREVIEW = Path('/data/workspace/_preview'); PREVIEW.mkdir(exist_ok=True)
bad, ok, errs = [], [], []
def check(v, m): (ok if v else bad).append(m)

HITS = """()=>{const m=document.querySelector('#rootPickerMenu');const r=m.getBoundingClientRect();
  const out=[];for(const f of [0.15,0.35,0.55,0.75,0.9]){
    const x=r.left+r.width/2,y=Math.min(innerHeight-2,r.top+r.height*f);
    const e=document.elementFromPoint(x,y);out.push(!!(e&&m.contains(e)));}
  const cs=getComputedStyle(m);
  const n=document.querySelector('#note');const nr=n?n.getBoundingClientRect():null;
  return {hits:out,rect:{x:r.x,y:r.y,w:r.width,h:r.height},z:cs.zIndex,pos:cs.position,
    display:cs.display,cls:m.className,vis:cs.visibility,portal:m.getAttribute('data-portal'),
    parent:m.parentElement.id||m.parentElement.tagName,opts:m.querySelectorAll('.root-opt').length,
    note:nr?{x:nr.x,y:nr.y,w:nr.width,h:nr.height}:null,
    groups:[...m.querySelectorAll('.root-group-label')].map(x=>x.textContent),
    bg:cs.backgroundColor,maxH:cs.maxHeight};}"""

with sync_playwright() as p:
    b = p.chromium.launch(**LAUNCH)
    for label, vp in [('desktop', (1440, 1000)), ('ipad', (1024, 768)), ('phone', (390, 844))]:
        for dark in [False, True]:
            tag = f'{label}{"_dark" if dark else ""}'
            ctx = b.new_context(viewport={'width': vp[0], 'height': vp[1]})
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.route('**/*', handler)
            if dark:
                pg.add_init_script("try{localStorage.setItem('noxc-theme','dark')}catch(e){}")
            pg.goto('https://noxc.local/register', wait_until='networkidle'); pg.wait_for_timeout(2800)
            if dark:
                pg.evaluate("()=>document.documentElement.setAttribute('data-theme','dark')")
            btn = pg.locator('#rootPickerBtn')
            check(btn.count() == 1, f'{tag} 后缀按钮存在')
            btn.click(); pg.wait_for_timeout(450)
            d = pg.evaluate(HITS)
            check(all(d['hits']), f'{tag} 菜单 5 点全部可命中，无卡片遮挡（实测 {d["hits"]}）')
            check(d['pos'] == 'static' and d['parent'] == 'rootPicker' and d['display'] == 'block',
                  f'{tag} 展开为文档流内整行块，不挂 body（实测 pos={d["pos"]}, parent={d["parent"]}）')
            check(d['note'] is None or d['rect']['y'] + d['rect']['h'] <= d['note']['y'] + 1,
                  f'{tag} 菜单与用途说明 textarea 几何不重叠')
            check(d['maxH'] in ('320px', 'min(46vh, 320px)') and d['rect']['h'] <= 321,
                  f'{tag} 限高 320px 可滚（实测 {d["maxH"]} / {d["rect"]["h"]:.0f}px）')
            check(d['opts'] == 13 and len(d['groups']) == 2,
                  f'{tag} 13 个后缀 / 2 个分组完整渲染')
            check(d['rect']['x'] >= 0 and d['rect']['x'] + d['rect']['w'] <= vp[0] + 1,
                  f'{tag} 整行菜单不越左右边界（w={d["rect"]["w"]:.0f}）')
            check(d['rect']['y'] >= 0 and d['rect']['h'] <= 321,
                  f'{tag} 菜单高度受控（y={d["rect"]["y"]:.0f}, h={d["rect"]["h"]:.0f}）')
            check(pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),
                  f'{tag} 零横向溢出')
            if label == 'desktop' and not dark:
                pg.screenshot(path=str(PREVIEW/'z126_menu_desktop.png'), full_page=False)
            if label == 'ipad' and dark:
                pg.screenshot(path=str(PREVIEW/'z126_menu_ipad_dark.png'), full_page=False)
            # 点击「限时免费」那一项：选中生效、菜单关闭并移回
            target = pg.locator('#rootPickerMenu .root-opt[data-root="ccp.tw"]')
            check(target.count() == 1, f'{tag} 目标后缀项存在')
            if target.count():
                target.click(); pg.wait_for_timeout(400)
                st = pg.evaluate("""()=>{const m=document.querySelector('#rootPickerMenu');
                  return {show:m.classList.contains('show'),portal:m.getAttribute('data-portal'),
                    parent:m.parentElement.id||m.parentElement.tagName,
                    root:document.querySelector('#rootPickerBtn').getAttribute('data-root'),
                    span:(document.querySelector('#rootDomain')||{}).textContent};}""")
                check(not st['show'] and st['portal'] is None and st['parent'] == 'rootPicker',
                      f'{tag} 关闭后移回 #rootPicker，不留孤儿（{st}）')
                check(st['root'] == 'ccp.tw' or st['span'] == 'ccp.tw',
                      f'{tag} 点击选项真的切换了后缀（{st}）')
            ctx.close()

    # 切页清理：展开态直接跳首页，不应留下可见孤儿浮层
    ctx = b.new_context(viewport={'width': 1440, 'height': 1000})
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route('**/*', handler)
    pg.goto('https://noxc.local/register', wait_until='networkidle'); pg.wait_for_timeout(2800)
    pg.locator('#rootPickerBtn').click(); pg.wait_for_timeout(400)
    pg.evaluate("()=>{const a=document.createElement('a');a.href='/';a.id='z126nav';document.body.appendChild(a);a.click();a.remove()}")
    pg.wait_for_timeout(600)
    leftover = pg.evaluate("""()=>[...document.querySelectorAll('.root-picker-menu')]
      .filter(m=>m.classList.contains('show')).map(m=>m.parentElement.id||m.parentElement.tagName)""")
    check(len(leftover) == 0, f'切页后无可见展开菜单残留（实测 {leftover}）')
    ctx.close()
    b.close()

check(not errs, f'零 JS 错误（实测 {errs[:3]}）')
report = {'ok': len(ok), 'failed': len(bad), 'checks': ok, 'failures': bad, 'jsErrors': errs}
(PREVIEW/'z126_root_menu_audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=1))
for m in bad: print('  ✗ ' + m)
print(f'Z.126 后缀菜单遮挡验收：{len(ok)} 通过，{len(bad)} 失败')
if bad: sys.exit(1)
