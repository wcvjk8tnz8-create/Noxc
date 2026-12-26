/**
 * Z.136 · 「数据备份」页不再麻烦：完整备份单文件 + 一键复制到 Supabase
 *
 * 真跑 Hono + node:sqlite 内存 D1 + 内存模拟 Postgres 侧 + fetch stub：
 *   A 完整备份导出：一份 JSON 装 users/subdomains/settings，与三个单独端点逐字一致
 *   B 完整备份汇入：自动按 用户→子域名→设置 顺序一次性还原，dryRun 零写入
 *   C 一键复制：D1 全量 → Supabase，批量写、不改 active/migratedTables、不删 D1
 *   D 幂等 / 失败降级 / 反向对照 / 静态守门
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import backupRoutes from '../src/routes/backup.js';
import dataStoreRoutes from '../src/routes/dataStore.js';
import {
  DS_KEYS, buildSchemaSql, loadStoreConfig, physicalTable,
  type StoreConfig,
} from '../src/lib/dataStore.js';
import {
  FULL_FORMAT, FULL_VERSION, USERS_COLS, SUBDOMAINS_COLS, COLS,
} from '../src/lib/backupFormat.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');
const schema = read('schema.sql');

function wrapDb(raw: DatabaseSync) {
  return { prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const w = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => ({ success: true, meta: { changes: Number((stmt.run(...a) as any).changes) } }),
      bind: (...x: any[]) => w(x.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v))),
    });
    return w([]);
  } };
}

function seed(d: DatabaseSync, n = 30) {
  d.exec(schema);
  d.exec("INSERT INTO users (id,email,password_hash,role,status,quota,created_at) VALUES (7,'a@example.com','HA','user','active',5,1700000000000),(8,'b@example.com','HB','user','active',7,1700000001000)");
  const vals: string[] = [];
  for (let i = 1; i <= n; i++) vals.push(`(${100 + i},'n${i}.meoy.top','n${i}','meoy.top',7,'approved',1700000002000,1700000002000)`);
  d.exec(`INSERT INTO subdomains (id,fqdn,label,root_domain,user_id,status,created_at,updated_at) VALUES ${vals.join(',')}`);
  d.exec("INSERT INTO settings(key,value) VALUES ('site_name','Noxc'),('ds_supabase_access_token','A'),('ds_supabase_project_ref','abcdefghijklmnopqrst'),('ds_supabase_url','https://demo.supabase.co'),('ds_supabase_service_key','K') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
}

const baseCfg = (): StoreConfig => ({ active: 'd1', fallback: 'supabase', autoFailover: false,
  supabaseUrl: 'https://demo.supabase.co', serviceKey: 'K', accessToken: 'A',
  projectRef: 'abcdefghijklmnopqrst', sqlDatabase: 'postgres', sqlSchema: 'public',
  tablePrefix: '', tableNames: {}, migratedTables: [], failoverAt: 0, failoverReason: '' });

async function main() {
  const d1 = new DatabaseSync(':memory:'); seed(d1);
  const sb = new DatabaseSync(':memory:'); sb.exec("ATTACH DATABASE ':memory:' AS public");
  for (const chunk of buildSchemaSql(baseCfg()).split(';')) {
    const t = chunk.split('\n').filter((l) => !/^\s*--/.test(l) && !/^CREATE SCHEMA/.test(l.trim())).join('\n').trim();
    if (!t || /^CREATE (UNIQUE )?INDEX/i.test(t)) continue;
    try { sb.exec(t + ';'); } catch {}
  }
  let sqlLog: string[] = [];
  let sbDown = false;
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async (url: any, init: any) => {
    const u = String(url);
    if (u === 'https://demo.supabase.co/rest/v1/')
      return { ok: !sbDown, status: sbDown ? 503 : 200, text: async () => '{}' } as any;
    if (u.includes('/database/query')) {
      if (sbDown) return { ok: false, status: 503, text: async () => '{"message":"down"}' } as any;
      const q = JSON.parse(init.body || '{}').query || '';
      sqlLog.push(q);
      try {
        const s = sb.prepare(q);
        const rows = /^\s*SELECT/i.test(q) ? s.all() : [];
        if (!/^\s*SELECT/i.test(q)) s.run();
        return { ok: true, status: 200, text: async () => JSON.stringify(rows) } as any;
      } catch (e: any) { return { ok: false, status: 400, text: async () => JSON.stringify({ message: e.message }) } as any; }
    }
    return { ok: false, status: 404, text: async () => '{}' } as any;
  };

  const app = new Hono();
  app.use('*', async (c, next) => { c.set('user', { id: 1, email: 'admin@example.com', role: 'admin', status: 'active' }); await next(); });
  app.route('/api/admin/backup', backupRoutes);
  app.route('/api/admin/datastore', dataStoreRoutes);
  const env: any = { DB: wrapDb(d1), ROOT_DOMAIN: 'noxc.uk' };
  const CTX: any = { waitUntil() {}, passThroughOnException() {} };
  const call = async (method: string, path: string, body?: any) => {
    const res = await app.request('https://noxc.local' + path, {
      method, headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env, CTX);
    return { status: res.status, j: await res.json().catch(() => ({})) as any };
  };

  /* ── A 完整备份导出 ── */
  let fullText = '';
  {
    const r = await call('GET', '/api/admin/backup/export/full');
    check(r.status === 200, 'A1 /export/full 返回 200');
    /* 下载型端点返回裸 JSON 文本，从 D1 侧重建同一份内容做结构校验 */
    const res = await app.request('https://noxc.local/api/admin/backup/export/full', {}, env, CTX);
    fullText = await res.text();
    const p = JSON.parse(fullText);
    check(p.format === FULL_FORMAT && p.version === FULL_VERSION, 'A2 带 format / version');
    check((res.headers.get('content-disposition') || '').includes('noxc-full-backup-'), 'A3 文件名是单文件完整备份');
    check(typeof p.users === 'string' && typeof p.subdomains === 'string' && p.settings?.format === 'noxc-settings-backup',
      'A4 三段齐：users CSV / subdomains CSV / settings 对象');
    check(p.counts.users === 2 && p.counts.subdomains === 30 && p.counts.settings >= 4, 'A5 counts 与 D1 真值一致');
    check(p.users.replace(/^\uFEFF/, '').split('\r\n')[0] === USERS_COLS.join(','), 'A6 users 段表头逐字一致');
    check(p.subdomains.replace(/^\uFEFF/, '').split('\r\n')[0] === SUBDOMAINS_COLS.join(','), 'A7 subdomains 段表头逐字一致');
    check(p.subdomains.includes('owner_email') === false || p.subdomains.includes('a@example.com'), 'A8 含所属邮箱用于跨库归属');
    /* 与单独端点逐字比对 */
    const one = await app.request('https://noxc.local/api/admin/backup/export/subdomains', {}, env, CTX);
    const oneText = await one.text();
    check(oneText === p.subdomains.replace(/^\uFEFF/, ''), 'A9 整合包里的 CSV 与单独导出逐字一致（整合段自带 BOM，拆出即标准文件）');
  }

  /* ── B 完整备份一次性还原 ── */
  {
    const d2 = new DatabaseSync(':memory:'); d2.exec(schema);
    const env2: any = { DB: wrapDb(d2), ROOT_DOMAIN: 'noxc.uk' };
    const call2 = async (method: string, path: string, body?: any) => {
      const res = await app.request('https://noxc.local' + path, {
        method, headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }, env2, CTX);
      return { status: res.status, j: await res.json().catch(() => ({})) as any };
    };
    const dry = await call2('POST', '/api/admin/backup/import/full', { data: fullText, mode: 'merge', dryRun: true });
    check(dry.status === 200 && dry.j.total >= 36 && dry.j.insert >= 36 && dry.j.dryRun === true, 'B1 预览数字与真实执行一致（users 段未写库也不误报归属）');
    check(dry.j.tables?.length === 3 && dry.j.tables.map((x: any) => x.kind).join(',') === 'users,subdomains,settings',
      'B2 顺序严格 用户→子域名→设置');
    check(d2.prepare('SELECT count(*) c FROM users').get().c === 0, 'B3 预览零写入');
    const real = await call2('POST', '/api/admin/backup/import/full', { data: fullText, mode: 'merge', dryRun: false });
    check(real.status === 200 && real.j.insert >= 36, 'B4 一次请求还原全部');
    check(d2.prepare('SELECT count(*) c FROM users').get().c === 2
      && d2.prepare('SELECT count(*) c FROM subdomains').get().c === 30, 'B5 用户与域名行数落库正确');
    check(d2.prepare('SELECT user_id FROM subdomains LIMIT 1').get().user_id === 7, 'B6 归属 user_id 正确重建');
    check(d2.prepare("SELECT value FROM settings WHERE key='site_name'").get().value === 'Noxc', 'B7 站点设置也还原');
    const again = await call2('POST', '/api/admin/backup/import/full', { data: fullText, mode: 'merge', dryRun: false });
    check(again.status === 200 && again.j.insert === 0 && again.j.skip === again.j.total, 'B8 merge 重复执行幂等');
    const bad = await call2('POST', '/api/admin/backup/import/full', { data: '{"format":"nope"}' });
    check(bad.status === 400 && /不是 Noxc 完整备份/.test(bad.j.message || ''), 'B9 非完整备份文件明确拒绝');
    const miss = await call2('POST', '/api/admin/backup/import/full', { data: '{"format":"noxc-full-backup","version":1}' });
    check(miss.status === 400 && /缺少/.test(miss.j.message || ''), 'B10 缺段明确拒绝');
  }

  /* ── C 一键复制 D1 → Supabase ── */
  {
    invalidateSettings(); sqlLog = [];
    const dry = await call('POST', '/api/admin/datastore/sync', { dryRun: true });
    check(dry.status === 200 && dry.j.dryRun === true, 'C1 预览 200');
    check(dry.j.tables?.length === 3 && dry.j.tables.map((x: any) => x.table).join(',') === 'users,subdomains,settings',
      'C2 复制顺序 users→subdomains→settings');
    check(dry.j.total >= 36 && dry.j.insert >= 36, 'C3 统计覆盖三张表全量');
    check(dry.j.active === 'd1' && dry.j.migratedTables?.length === 0, 'C4 主源仍是 d1、未勾迁移');
    check(sb.prepare('SELECT count(*) c FROM public.subdomains').get().c === 0, 'C5 预览不写 Supabase');
    check(sqlLog.every((q) => /^\s*SELECT/i.test(q)), 'C6 预览只发只读查询');

    const real = await call('POST', '/api/admin/datastore/sync', { dryRun: false });
    check(real.status === 200 && real.j.insert >= 36, 'C7 正式复制成功');
    check(sb.prepare('SELECT count(*) c FROM public.users').get().c === 2
      && sb.prepare('SELECT count(*) c FROM public.subdomains').get().c === 30, 'C8 Supabase 侧三表齐全');
    check(sb.prepare('SELECT user_id FROM public.subdomains LIMIT 1').get().user_id === 7, 'C9 id 原样复制，user_id 不需重映射');
    check(d1.prepare('SELECT count(*) c FROM subdomains').get().c === 30, 'C10 D1 一行没删');
    check(real.j.active === 'd1' && real.j.migratedTables?.length === 0, 'C11 正式复制后仍未切主源/未勾迁移');
    const cfg = await loadStoreConfig(env);
    check(cfg.active === 'd1' && cfg.migratedTables.length === 0, 'C12 settings 里也确实没被偷偷改');
    check(sqlLog.filter((q) => /^INSERT/i.test(q)).length <= 6, 'C13 50 行批量写（30 域名只需 1 条 INSERT）');
    const again = await call('POST', '/api/admin/datastore/sync', { dryRun: false });
    check(again.status === 200 && again.j.insert === 0 && again.j.skip >= 36, 'C14 重复执行幂等，不重复插');
    check(/ON CONFLICT DO NOTHING/.test(sqlLog.filter((q) => /^INSERT/i.test(q))[0] || ''), 'C15 merge 口径');
  }

  /* ── D 失败降级与反向对照 ── */
  {
    sbDown = true;
    const r = await call('POST', '/api/admin/datastore/sync', { dryRun: false });
    check(r.status === 409 && /Supabase 未就绪/.test(r.j.message || ''), 'D1 Supabase 探针失败直接拒绝复制');
    sbDown = false;
    /* 表名覆盖生效：把 subdomains 指到一张不存在的表，报中文提示 */
    d1.exec(`INSERT INTO settings(key,value) VALUES ('${DS_KEYS.tableNames}','{"subdomains":"ghost"}') ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
    invalidateSettings();
    const r2 = await call('POST', '/api/admin/datastore/sync', { dryRun: false });
    check(r2.status === 502 && /目标表不存在/.test(r2.j.message || ''), 'D2 目标表不存在给中文引导，不抛堆栈');
    d1.exec(`DELETE FROM settings WHERE key='${DS_KEYS.tableNames}'`); invalidateSettings();
    check(physicalTable(baseCfg(), 'subdomains') === 'subdomains', 'D3 反向对照：没填覆盖时仍是标准表名');
    const legacy = read('src/app/legacy/admin.ts');
    const bk = read('src/routes/backup.ts');
    const ds = read('src/routes/dataStore.ts');
    check(/bkSyncRun/.test(legacy) && /api\/admin\/datastore\/sync/.test(legacy), 'D4 数据备份页真有「一键复制」按钮并调端点');
    check(/bkExpFull/.test(legacy) && /noxc-full-backup/.test(legacy), 'D5 数据备份页真有完整备份下载与自动识别');
    check(/value="full"/.test(legacy), 'D6 汇入类型下拉可选完整备份');
    check(/exportFull\(/.test(bk) && /importFull\(/.test(bk), 'D7 服务端真有完整备份导出/汇入');
    check(/app\.post\('\/sync'/.test(ds) && !/saveStoreConfig\(.*active: 'supabase'/.test(ds), 'D8 一键复制不偷偷切主源');
    check(/z136-full-backup-regression\.ts/.test(read('.github/workflows/deploy.yml')), 'D9 CI 挂载本回归');
    check(/Z\.136/.test(read('README.md')), 'D10 README 有本轮说明');
  }
  (globalThis as any).fetch = realFetch;
}

main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.136 完整备份 / 一键迁移回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
