#!/usr/bin/env python3
"""临时复现：注册页后缀下拉展开后是否被别的卡片盖住 / 是否超高"""
import json, shutil, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT/'dist'/'client'
ASSETS = {str(p.relative_to(DIST)): p.read_bytes() for p in DIST.rglob('*') if p.is_file()}
SHELL = (DIST/'index.html').read_bytes()
UNION = ['A','AAAA','CNAME','MX','TXT','NS','SRV','CAA','PTR','HTTPS','SVCB','TLSA','SSHFP']
PARTNER = ['fj.kg','ccp.tw','awa.bz','844880.xyz','3fmc','nodeloc.wiki']
OWN = ['noxc.uk','meoy.top','v-1.top','noxc.cc','nloc.im','fr-e.org','sbeam.net']
ALLROOTS = OWN + PARTNER
ROOTS = {r: ('seus' if r in PARTNER else 'cloudflare') for r in ALLROOTS}
CONFIG = {
 'success':True,'siteName':'Noxc','rootDomain':'noxc.uk','rootDomains':ALLROOTS,
 'partnerRoots':PARTNER,'partnerFreeRoots':['fj.kg'],'partnerFreeActive':True,
 'partnerRootKinds':{'fj.kg':'psl'},
 'partnerNlPrices':{**{r:50 for r in PARTNER},'fj.kg':0},
 'partnerNlPrice':50,'partnerNlDefaultPrice':50,'partnerNlPhase':'promo','partnerNlNextPrice':150,
 'rootNlPrices':{**{r:0 for r in OWN},**{r:50 for r in PARTNER},'fj.kg':0},
 'freeRegister':True,'pausedRoots':[],'applyPaused':False,
 'recordTypes':[{'key':k,'label':k,'desc':k+' 记录'} for k in UNION],
 'ttlChoices':[{'value':1,'label':'自动'}],'verifyPresets':[],'hostingNsPresets':[],
 'captchaEnabled':False,'aiStatus':{'ready':True,'enabled':True,'model':'@cf/meta/llama-3.3-70b-instruct-fp8-fast'},
 'publicStats':{'domains':828,'users':618,'roots':len(ALLROOTS)},
}
USER={'id':1,'email':'a@b.c','role':'user','status':'active','quota':55}
EMPTY={'success':True,'user':USER,'items':[],'total':0}
def js(route,obj): route.fulfill(status=200,content_type='application/json',body=json.dumps(obj,ensure_ascii=False))
def handler(route):
    path=route.request.url.split('noxc.local',1)[-1].split('?')[0]
    if path.startswith('/api/config'): return js(route,CONFIG)
    if path.startswith('/api/auth/me'): return js(route,{'success':True,'user':USER})
    if path.startswith('/api/subdomains/check'):
        return js(route,{'success':True,'available':True,'message':'可以注册','fqdn':'x.noxc.uk','cost':0,'pay':0,'enough':True})
    if path.startswith('/api/'): return js(route,EMPTY)
    rel=path.lstrip('/') or 'index.html'
    if rel in ASSETS:
        ct='text/html' if rel.endswith('.html') else ('text/javascript' if rel.endswith('.js') else 'text/css' if rel.endswith('.css') else 'application/octet-stream')
        return route.fulfill(status=200,content_type=ct,body=ASSETS[rel])
    if rel.endswith(('.js','.css','.png','.jpg','.webp','.svg','.woff2','.ico')): return route.fulfill(status=404,body='')
    return route.fulfill(status=200,content_type='text/html',body=SHELL)
LAUNCH={'headless':True,'args':['--no-sandbox','--disable-dev-shm-usage']}
EXE=next((p for p in ['/usr/local/bin/chromium',shutil.which('google-chrome')] if p and Path(p).exists()),None)
if EXE: LAUNCH['executable_path']=EXE
with sync_playwright() as p:
    b=p.chromium.launch(**LAUNCH)
    for label,vp in [('desktop',(1440,1000)),('ipad',(1024,768)),('phone',(390,844))]:
        ctx=b.new_context(viewport={'width':vp[0],'height':vp[1]})
        pg=ctx.new_page();pg.route('**/*',handler)
        pg.goto('https://noxc.local/register',wait_until='networkidle');pg.wait_for_timeout(3200)
        btn=pg.locator('#rootPickerBtn')
        if not btn.count(): print(label,'NO BTN');ctx.close();continue
        btn.click();pg.wait_for_timeout(400)
        info=pg.evaluate("""()=>{
          const m=document.querySelector('#rootPickerMenu');
          const r=m.getBoundingClientRect();const cs=getComputedStyle(m);
          const pts=[];
          for(const f of [0.15,0.35,0.55,0.75,0.9]){
            const x=Math.min(innerWidth-2,r.left+r.width/2), y=Math.min(innerHeight-2,r.top+r.height*f);
            const el=document.elementFromPoint(x,y);
            pts.push({f,x:Math.round(x),y:Math.round(y),hit:el?(el.id||el.className||el.tagName).toString().slice(0,70):'null',
                      inMenu:!!(el&&m.contains(el))});
          }
          const x=r.left+r.width/2,y=Math.min(innerHeight-2,r.top+r.height*0.35);
          return {cls:m.className,vis:cs.visibility,pos:cs.position,pe:cs.pointerEvents,
                  parent:m.parentElement.tagName+'#'+m.parentElement.id,
                  stack:document.elementsFromPoint(x,y).slice(0,6).map(e=>String(e.id||e.className||e.tagName).slice(0,40)),
                  rect:{x:r.x,y:r.y,w:r.width,h:r.height},maxH:cs.maxHeight,overflowY:cs.overflowY,z:cs.zIndex,
                  bg:cs.backgroundColor,opacity:cs.opacity,display:cs.display,
                  scrollH:m.scrollHeight,clientH:m.clientHeight,opts:m.querySelectorAll('.root-opt').length,
                  groups:[...m.querySelectorAll('.root-group-label')].map(x=>x.textContent),pts};
        }""")
        print('\n==',label,vp);print(json.dumps(info,ensure_ascii=False,indent=1))
        d=pg.evaluate('''()=>{
          const m=document.querySelector('#rootPickerMenu');const r=m.getBoundingClientRect();
          const x=r.left+r.width/2,y=Math.min(innerHeight-2,r.top+r.height*0.6);
          const el=document.elementFromPoint(x,y);
          const chain=[];let e=el;
          while(e&&e!==document.documentElement){const c=getComputedStyle(e);chain.push({tag:e.tagName,id:e.id,cls:String(e.className).slice(0,60),pos:c.position,z:c.zIndex,transform:c.transform,opacity:c.opacity,filter:c.filter,overflow:c.overflow});e=e.parentElement}
          const mc=[];e=m;
          while(e&&e!==document.documentElement){const c=getComputedStyle(e);mc.push({tag:e.tagName,id:e.id,cls:String(e.className).slice(0,60),pos:c.position,z:c.zIndex,transform:c.transform,opacity:c.opacity,filter:c.filter,overflow:c.overflow});e=e.parentElement}
          return {x,y,hit:String(el&&(el.id||el.className||el.tagName)),chain,menuChain:mc};
        }''')
        print('DEEP',label,json.dumps(d,ensure_ascii=False,indent=1))
        d2=pg.evaluate('''()=>{
          const m=document.querySelector('#rootPickerMenu');const r=m.getBoundingClientRect();
          const x=r.left+r.width/2,y=Math.min(innerHeight-2,r.top+r.height*0.6);
          const list=document.elementsFromPoint(x,y).map(e=>({tag:e.tagName,id:e.id,cls:String(e.className).slice(0,50)}));
          const cs=getComputedStyle(m),ta=getComputedStyle(document.querySelector('#note'));
          return {x,y,list,menu:{bg:cs.backgroundColor,pe:cs.pointerEvents,vis:cs.visibility,iso:cs.isolation,blend:cs.mixBlendMode,clip:cs.clipPath,contain:cs.contain},ta:{bg:ta.backgroundColor,pos:ta.position,z:ta.zIndex,transform:ta.transform,pe:ta.pointerEvents}};
        }''')
        print('STACK',label,json.dumps(d2,ensure_ascii=False,indent=1))
        pg.screenshot(path=f'/data/workspace/_preview/probe126_{label}.png',full_page=False)
        ctx.close()
    b.close()
