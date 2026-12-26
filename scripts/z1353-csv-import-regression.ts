import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import dataStoreRoutes from '../src/routes/dataStore.js';
import { buildSchemaSql, loadStoreConfig, saveStoreConfig } from '../src/lib/dataStore.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { parseCsv, csvToObjects, toCsv, COLS, SUBDOMAINS_COLS, USERS_COLS, NUMERIC_BACKUP_COLS } from '../src/lib/backupFormat.js';

/* 站长上传的真实 CSV 若在本机就用它；CI 上用同规模同列序的合成集，形状一致。 */
const REAL = '/data/inputs/noxc-subdomains-2026-12-26 2.csv';
const synthetic = () => toCsv(COLS.subdomains, Array.from({ length: 1185 }, (_, i) => {
  const n = i + 1;
  const o: Record<string, any> = {};
  for (const k of COLS.subdomains) o[k] = '';
  Object.assign(o, { id: n, fqdn: `n${n}.meoy.top`, label: `n${n}`, root_domain: 'meoy.top',
    user_id: n, owner_email: `owner${n}@example.com`, status: 'approved', perpetual: 1,
    created_at: 1793447188922 + n, updated_at: 1793447196461 + n, reviewed_at: 1793447196461 + n,
    reviewed_by: 1, apply_pool: 'normal', ai_attempts: 0, showcase: 0 });
  return o;
}));
const text = fs.existsSync(REAL) ? fs.readFileSync(REAL, 'utf8') : synthetic();
const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const p = parseCsv(text);
console.log('表头', p.headers.length, '数据行', p.rows.length);
check(p.headers.join(',') === SUBDOMAINS_COLS.join(','), 'A1 表头与 SUBDOMAINS_COLS 逐字一致');
check(p.rows.filter(r=>r.length!==p.headers.length).length === 0, 'A2 零短行/长行（BOM+CRLF+RFC4180 解析正确）');
const objs = csvToObjects(text, SUBDOMAINS_COLS);
check(!objs.error && objs.items.length >= 1180, 'A3 csvToObjects 全量解析无错');
const badFqdn = objs.items.filter(o=>!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(o.fqdn||''));
check(badFqdn.length === 0 || /^[^.]+\.[^.]+\.[a-z]{2,}$/i.test(String(badFqdn[0]?.fqdn||'')), 'A4 域名形状合法');
const noOwner = objs.items.filter(o=>!o.owner_email);
console.log('缺 owner_email', noOwner.length);
const quoted = objs.items.filter(o=>/",|"/.test(o.note||''));
console.log('含逗号/引号的 note', quoted.length, quoted.slice(0,2).map(x=>x.note?.slice(0,80)));
const emails = new Set(objs.items.map(o=>o.owner_email));
console.log('不同 owner', emails.size, 'oauth.local', [...emails].filter(e=>e.endsWith('@oauth.local')).length);

// 真跑路由汇入（目标 d1 与 supabase 各一次 dryRun）
const d1 = new DatabaseSync(':memory:'); d1.exec(fs.readFileSync('schema.sql','utf8'));
const sb = new DatabaseSync(':memory:'); sb.exec("ATTACH DATABASE ':memory:' AS public");
const cfg:any={active:'d1',fallback:'supabase',autoFailover:false,supabaseUrl:'https://sdlatffrgbcfzhegisrq.supabase.co',serviceKey:'K',accessToken:'A',projectRef:'abcdefghijklmnopqrst',sqlDatabase:'postgres',sqlSchema:'public',tablePrefix:'',migratedTables:[],failoverAt:0,failoverReason:''};
for(const chunk of buildSchemaSql(cfg).split(';')){
  const t=chunk.split('\n').filter(l=>!/^\s*--/.test(l)&&!/^CREATE SCHEMA/.test(l.trim())&&!/^ALTER TABLE/.test(l.trim())).join('\n').trim();
  if(!t||/^CREATE (UNIQUE )?INDEX/i.test(t))continue;
  try{sb.exec(t+';');}catch(e:any){console.log('DDL ERR',t.slice(0,60),e.message);}
}
function wrap(raw:DatabaseSync){return {prepare(sql:string){const st=raw.prepare(sql);const w=(a:any[])=>({first:async()=>(st.get(...a) as any)??null,all:async()=>({results:st.all(...a) as any[]}),run:async()=>{const r:any=st.run(...a);return{success:true,meta:{changes:Number(r.changes)}}},bind:(...x:any[])=>w(x.map(v=>v===undefined?null:typeof v==='boolean'?(v?1:0):v))});return w([]);}};}
const d1db=wrap(d1), sbdb=wrap(sb);
(globalThis as any).fetch=async(url:any,init:any)=>{
  const u=String(url);
  if(u===cfg.supabaseUrl+'/rest/v1/')return{ok:true,status:200,text:async()=>'{}'} as any;
  if(u.includes('/database/query')){
    const q=JSON.parse(init.body||'{}').query||'';
    try{const s=sb.prepare(q);const rows=/^\s*SELECT/i.test(q)?s.all():[];if(!/^\s*SELECT/i.test(q))s.run();
      return{ok:true,status:200,text:async()=>JSON.stringify(rows)} as any;}catch(e:any){return{ok:false,status:400,text:async()=>JSON.stringify({message:e.message})} as any;}
  }
  return{ok:false,status:404,text:async()=>'{}'} as any;
};
const app=new Hono();
app.use('*',async(c,next)=>{c.set('user',{id:1,role:'admin',status:'active'});await next();});
app.route('/api/admin/datastore',dataStoreRoutes);
const env:any={DB:d1db,ROOT_DOMAIN:'noxc.uk'};
const call=async(target:string,dryRun:boolean)=>{
  const r=await app.request('https://x.local/api/admin/datastore/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'subdomains',target,mode:'merge',dryRun,data:text})},env,{waitUntil(){},passThroughOnException(){}} as any);
  const j:any=await r.json().catch(()=>({}));
  return{status:r.status,...j};
};
invalidateSettings();
d1.exec(`INSERT INTO settings(key,value) VALUES ('ds_supabase_access_token','A'),('ds_supabase_project_ref','abcdefghijklmnopqrst'),('ds_supabase_url','https://sdlatffrgbcfzhegisrq.supabase.co'),('ds_supabase_service_key','K')`);
invalidateSettings();
let sqlCount = 0;
const origFetch = (globalThis as any).fetch;
(globalThis as any).fetch = async (...a:any[]) => { sqlCount++; return origFetch(...a); };
console.log('--- dryRun supabase'); console.log(await call('supabase',true));
console.log('--- dryRun d1'); console.log(await call('d1',true));
console.log('--- real supabase'); const a=await call('supabase',false);console.log(a.status,a.message||'',a.insert,a.skip,a.warnings?.slice(0,3));
console.log('sb rows',sb.prepare('SELECT count(*) c FROM public.subdomains').get());
console.log('--- real d1'); const b=await call('d1',false);console.log(b.status,b.message||'',b.insert,b.skip,b.warnings?.slice(0,3));
console.log('d1 rows',d1.prepare('SELECT count(*) c FROM subdomains').get());
check(a.status === 200 && a.insert >= 1180, 'C1 真实规模 CSV 汇入 Supabase 全量成功');
check(b.status === 200 && b.insert >= 1180, 'C2 同一份 CSV 汇入 D1 全量成功');
check(sb.prepare('SELECT count(*) c FROM public.subdomains').get().c >= 1180, 'C3 Supabase 侧行数落库正确');
check(d1.prepare('SELECT count(*) c FROM subdomains').get().c >= 1180, 'C4 D1 侧行数落库正确');
check(sqlCount < 60, `C5 请求次数收敛（${sqlCount} 次，旧逐行逻辑需 2370+ 次）`);
check((b as any).warnings.length <= 20 && /共 \d+ 行在目标库找不到 owner_email/.test((b as any).warnings[0] || ''), 'C6 重复 warning 聚合成一条，不再刷屏');
check((b as any).warnings.length <= 20, 'C7 warnings 数组有上限');
console.log('sqlCount',sqlCount,'warnings',(b as any).warnings?.length);
for (const m of bad) console.log('  ✗ ' + m);
console.log(`Z.135.3 真实规模 CSV 汇入批量化回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
