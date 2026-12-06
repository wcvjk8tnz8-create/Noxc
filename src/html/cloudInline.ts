/**
 * 根域名静态落地页的 Cloud Shader 内联脚本（零外部请求）
 *
 * 与 src/app/lib/cloudShader.ts 同源思路：值噪声 + FBM 双层云 + 高对比度，
 * 但这里是自包含 HTML 用的一段独立脚本，不能 import 前端模块。
 * 配色读 techRootCss.ts 定义的 --tech-* CSS 变量，明暗主题自动跟随。
 * 尊重 prefers-reduced-motion：只画一帧静态云，仍然清晰可见。
 * 无 WebGL 时静默降级（CSS 渐变天空已经在 body 上），绝不抛错。
 */
export const CLOUD_INLINE_SCRIPT = String.raw`<script>
(function(){
  if (window.__techCloudBooted) return;
  window.__techCloudBooted = true;
  var VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var FRAG = [
    'precision highp float;',
    'uniform vec2 uRes;uniform float uTime,uSpeed,uCount,uCover,uContrast;',
    'uniform vec3 uSkyTop,uSkyBottom,uCloud;',
    'float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}',
    'float noise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);',
    ' return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);}',
    'float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*noise(p);p*=2.02;a*=.5;}return v;}',
    'void main(){',
    ' vec2 uv=gl_FragCoord.xy/uRes;',
    ' float aspect=uRes.x/max(uRes.y,1.);',
    ' vec2 q=vec2(uv.x*aspect,uv.y)*2.2;',
    ' vec3 sky=mix(uSkyBottom,uSkyTop,pow(uv.y,.85));',
    ' float t=uTime*uSpeed;',
    ' float layers=clamp(uCount,1.,6.)/6.;',
    ' float c1=fbm(q*1.6+vec2(t*.06,t*.012));',
    ' float c2=fbm(q*(2.2+layers*1.4)+vec2(-t*.035,t*.02)+7.3);',
    ' float c=c1*.70+c2*(.26+layers*.18);',
    ' float lo=.32+uContrast*.05,hi=.66+uContrast*.12;',
    ' float d=smoothstep(lo,hi,c);d*=mix(.86,1.,1.-uv.y);d=clamp(d*uCover,0.,1.);',
    ' vec3 litHi=min(uCloud*1.25,vec3(1.));',
    ' vec3 lit=mix(uCloud*.86,litHi,smoothstep(.42,.90,c1+.18));',
    ' float rim=smoothstep(lo,lo+.09,c)-smoothstep(hi-.09,hi,c);',
    ' lit+=vec3(clamp(rim,0.,1.))*.12;',
    ' vec3 col=mix(sky,lit,d);',
    ' float vig=smoothstep(1.25,.35,length((uv-.5)*vec2(1.15,1.)));',
    ' col*=mix(.97,1.,vig);gl_FragColor=vec4(col,1.);',
    '}'
  ].join('\n');
  function rgb(s){
    s=String(s||'').trim();
    var m=s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if(m)return [+m[1]/255,+m[2]/255,+m[3]/255];
    var h=s.replace('#','');if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    var n=parseInt(h,16);if(!isFinite(n))return [.66,.78,.98];
    return [((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255];
  }
  function css(n,f){try{return getComputedStyle(document.documentElement).getPropertyValue(n).trim()||f;}catch(e){return f;}}
  function boot(){
    var cvs=document.getElementById('techCloudCanvas');
    if(!cvs){cvs=document.createElement('canvas');cvs.id='techCloudCanvas';cvs.setAttribute('aria-hidden','true');document.body.appendChild(cvs);}
    var gl=null;
    try{gl=cvs.getContext('webgl',{antialias:false,alpha:false,depth:false})||cvs.getContext('experimental-webgl');}catch(e){}
    if(!gl){document.documentElement.classList.add('tech-no-webgl');return;}
                       /* CSS 多层云兜底（techRootCss.ts），仍然明显可见 */
    function sh(t,src){var s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){gl.deleteShader(s);return null;}return s;}
    var vs=sh(gl.VERTEX_SHADER,VERT),fs=sh(gl.FRAGMENT_SHADER,FRAG);
    if(!vs||!fs)return;
    var pr=gl.createProgram();gl.attachShader(pr,vs);gl.attachShader(pr,fs);gl.linkProgram(pr);
    if(!gl.getProgramParameter(pr,gl.LINK_STATUS))return;
    gl.useProgram(pr);
    var b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    var a=gl.getAttribLocation(pr,'p');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
    var U={};['uRes','uTime','uSpeed','uCount','uCover','uContrast','uSkyTop','uSkyBottom','uCloud']
      .forEach(function(k){U[k]=gl.getUniformLocation(pr,k);});
    function palette(){
      gl.uniform3fv(U.uSkyTop,rgb(css('--tech-sky-top','#1a55c0')));
      gl.uniform3fv(U.uSkyBottom,rgb(css('--tech-sky-bottom','#86c8f7')));
      gl.uniform3fv(U.uCloud,rgb(css('--tech-cloud','#ffffff')));
      gl.uniform1f(U.uSpeed,parseFloat(css('--tech-cloud-speed','.85'))||.85);
      gl.uniform1f(U.uCount,parseFloat(css('--tech-cloud-count','6'))||6);
      gl.uniform1f(U.uCover,parseFloat(css('--tech-cloud-cover','1'))||1);
      gl.uniform1f(U.uContrast,parseFloat(css('--tech-cloud-contrast','.34'))||.34);
    }
    function resize(){
      var dpr=Math.min(window.devicePixelRatio||1,1.75);
      /* 用 canvas 自身显示尺寸而非视口：挂进窄 Hero / 手机时不会被拉伸成条纹 */
      var w=Math.max(1,Math.round((cvs.clientWidth||innerWidth)*dpr));
      var h=Math.max(1,Math.round((cvs.clientHeight||innerHeight)*dpr));
      if(cvs.width!==w||cvs.height!==h){cvs.width=w;cvs.height=h;gl.viewport(0,0,w,h);gl.uniform2f(U.uRes,w,h);}
    }
    palette();resize();
    var reduced=false;try{reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){}
    var t0=performance.now();
    function draw(t){resize();gl.uniform1f(U.uTime,reduced?0:(t-t0)/1000);gl.drawArrays(gl.TRIANGLES,0,3);}
    if(reduced){draw(0);}else{(function loop(t){draw(t);requestAnimationFrame(loop);})(t0);}
    addEventListener('resize',resize);
    try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',palette);}catch(e){}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
</script>`;
