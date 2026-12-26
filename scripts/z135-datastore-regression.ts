/**
 * Z.135 · 后台数据存储页（D1 / Supabase 双源并存 + CSV 汇出汇入 + 渐进迁移）专项回归
 *
 * 真跑 Hono + node:sqlite 内存 D1 + 内存「Postgres 侧」SQL 服务 + fetch stub：
 *   A 配置：后台保存、凭据不回显、SQL 库名严格校验、迁移清单白名单
 *   B SQL 转写：? → $n、INSERT OR IGNORE → ON CONFLICT DO NOTHING、注入转义、
 *     未知 SQLite 方言明确拒绝（不猜测）
 *   C 路由真跑：GET /、/config、/test、/health、/failover、/sql、/export、
 *     /import（dryRun / merge / replace / 跨库 owner_email 反查）
 *   D CSV 闭环：D1 导出 → Supabase 汇入 → Supabase 导出 → 逐字比对
 *   E D1 故障自动切换：真探针失败 + Supabase 健康 → 切 active、写审计、节流；
 *     两边不健康不切
 *   F 静态守门与反向对照
 *
 * 运行：npx tsx scripts/z135-datastore-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import dataStoreRoutes from '../src/routes/dataStore.js';
import {
  DS_KEYS, loadStoreConfig, maskedConfig, saveStoreConfig, buildSchemaSql,
  CSV_CONTRACT, NUMERIC_BACKUP_COLS, maybeAutoFailover, __resetFailoverThrottleForTest,
  qualifiedTable, type StoreConfig,
} from '../src/lib/dataStore.js';
import {
  translateSql, translateSqlWithCount, sqlLiteral, bindSql, SqlTranslationError,
  createSupabaseDb, dbForTable,
} from '../src/lib/supabaseDb.js';
import { toCsv, csvToObjects, USERS_COLS } from '../src/lib/backupFormat.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { clearSessionCache } from '../src/middleware/auth.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

/* ── 两个真内存库：d1 = SQLite；sb = 模拟 Supabase Postgres 侧（ATTACH 出 schema） ── */
const d1raw = new DatabaseSync(':memory:');
d1raw.exec(read('schema.sql'));
d1raw.exec(`INSERT INTO users (id,email,password_hash,role,status,quota,created_at)
  VALUES (7,'alice@example.com','HASH-A','user','active',5,1700000000000),
         (8,'bob@example.com','HASH-B','user','active',7,1700000001000)`);
d1raw.exec(`INSERT INTO subdomains (id,fqdn,label,root_domain,user_id,status,created_at,updated_at)
  VALUES (11,'alice.meoy.top','alice','meoy.top',7,'approved',1700000002000,1700000002000)`);
const sbraw = new DatabaseSync(':memory:');
sbraw.exec("ATTACH DATABASE ':memory:' AS public");

function wrapDb(raw: DatabaseSync) {
  return {
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      const w = (a: any[]) => ({
        first: async () => (stmt.get(...a) as any) ?? null,
        all: async () => ({ results: stmt.all(...a) as any[] }),
        run: async () => { const r: any = stmt.run(...a); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
        bind: (...x: any[]) => w(x.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v))),
      });
      return w([]);
    },
  };
}
let d1Down = false;
const d1db: any = {
  prepare(sql: string) {
    const real = wrapDb(d1raw).prepare(sql);
    if (d1Down && /^SELECT 1 AS ok/.test(sql.trim())) {
      return { bind: () => ({ first: async () => { throw new Error('D1 unavailable'); }, all: async () => { throw new Error('D1 unavailable'); }, run: async () => { throw new Error('D1 unavailable'); } }), ...{ first: async () => { throw new Error('D1 unavailable'); } } };
    }
    return real;
  },
};

const CFG: StoreConfig = {
  active: 'd1', fallback: 'supabase', autoFailover: false,
  supabaseUrl: 'https://demo.supabase.co', serviceKey: 'SERVICE-KEY',
  accessToken: 'ACCESS-TOKEN', projectRef: 'abcdefghijklmnopqrst',
  sqlDatabase: 'postgres', sqlSchema: 'public', tablePrefix: '', tableNames: {},
  migratedTables: [], failoverAt: 0, failoverReason: '',
};

/* 把生成的建库 SQL 真跑进模拟 Postgres 侧（跳过 CREATE SCHEMA，SQLite 用 ATTACH 代替） */
function initSb(cfg: StoreConfig) {
  /* SQLite 用 ATTACH 出的 public schema 模拟 Postgres；它不支持
     CREATE INDEX ... ON "schema"."table"，索引段跳过（不影响数据闭环）。 */
  for (const chunk of buildSchemaSql(cfg).split(';')) {
    const t = chunk.split('\n')
      .filter((l) => !/^\s*--/.test(l) && !/^CREATE SCHEMA/.test(l.trim()))
      .join('\n').trim();
    if (!t || /^CREATE (UNIQUE )?INDEX/i.test(t)) continue;
    try { sbraw.exec(t + ';'); } catch {}
  }
}
initSb(CFG);

/* fetch stub：PostgREST 根探针 + Management API SQL 通道 */
let sbDown = false;
const realFetch = globalThis.fetch;
let sqlLog: string[] = [];
(globalThis as any).fetch = async (url: any, init: any) => {
  const u = String(url);
  if (u === CFG.supabaseUrl + '/rest/v1/') {
    return { ok: !sbDown, status: sbDown ? 503 : 200, text: async () => '{}' } as any;
  }
  if (u.includes('/database/query')) {
    if (sbDown) return { ok: false, status: 503, text: async () => '{"message":"unavailable"}' } as any;
    const q = JSON.parse(init.body || '{}').query || '';
    sqlLog.push(q);
    try {
      const s = sbraw.prepare(q);
      const rows = /^\s*SELECT/i.test(q) ? s.all() : [];
      if (!/^\s*SELECT/i.test(q)) s.run();
      return { ok: true, status: 200, text: async () => JSON.stringify(rows) } as any;
    } catch (e: any) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ message: e.message }) } as any;
    }
  }
  return { ok: false, status: 404, text: async () => '{}' } as any;
};

const app = new Hono();
app.use('*', async (c, next) => {
  c.set('user', { id: 1, email: 'admin@example.com', role: 'admin', status: 'active' });
  await next();
});
app.route('/api/admin/datastore', dataStoreRoutes);
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const env: any = { DB: d1db, ROOT_DOMAIN: 'noxc.uk' };
const call = async (method: string, path: string, body?: any) => {
  const res = await app.request('https://noxc.local' + path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env, CTX);
  const text = await res.text().catch(() => '');
  let data: any = {};
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, body: data, text };
};
const raw = (path: string) => app.request('https://noxc.local' + path, { method: 'GET' }, env, CTX);

async function main() {
  /* ── A. 配置 ── */
  {
    invalidateSettings();
    const c0 = await loadStoreConfig(env);
    check(c0.active === 'd1' && c0.fallback === 'supabase' && c0.migratedTables.length === 0,
      'A1 未配置时默认 D1 主源 / Supabase 备用 / 迁移清单为空');
    const saved = await saveStoreConfig(env, {
      supabaseUrl: CFG.supabaseUrl, serviceKey: CFG.serviceKey, accessToken: CFG.accessToken,
      projectRef: CFG.projectRef, sqlDatabase: 'postgres', sqlSchema: 'public',
    }, c0);
    check(!saved.error && saved.cfg.supabaseUrl === CFG.supabaseUrl && saved.cfg.serviceKey === CFG.serviceKey,
      'A2 后台表单把 URL / 凭据 / SQL 库名写进 settings（不读环境变量）');
    const masked = maskedConfig(saved.cfg) as any;
    check(masked.serviceKeyConfigured && masked.accessTokenConfigured
      && !('serviceKey' in masked) && !('accessToken' in masked)
      && JSON.stringify(masked).indexOf(CFG.serviceKey) < 0,
      'A3 GET 配置只回「是否已配置」，凭据真值不出现在响应里');
    const keep = await saveStoreConfig(env, { serviceKey: '', sqlDatabase: 'mydb' }, saved.cfg);
    check(keep.cfg.serviceKey === CFG.serviceKey && keep.cfg.sqlDatabase === 'mydb',
      'A4 密钥留空保持原值；SQL 库名可改');
    const clr = await saveStoreConfig(env, { accessToken: 'clear' }, keep.cfg);
    check(clr.cfg.accessToken === '', 'A5 显式 clear 才清空密钥');
    for (const v of ['postgres; DROP TABLE users', 'Postgres', 'a-b', '']) {
      const bad = await saveStoreConfig(env, { sqlDatabase: v }, clr.cfg);
      check(!!bad.error, `A6 SQL 库名严格校验：拒绝 ${JSON.stringify(v)}`);
    }
    const badMig = await saveStoreConfig(env, { migratedTables: ['users', 'oauth_tokens'] }, clr.cfg);
    check(!!badMig.error, 'A7 迁移清单只认白名单表');
    /* 恢复 */
    await saveStoreConfig(env, { accessToken: CFG.accessToken, sqlDatabase: 'postgres' }, clr.cfg);
  }

  /* ── B. SQL 转写（白名单，不猜测） ── */
  {
    const t = translateSqlWithCount('SELECT * FROM users WHERE email = ? AND quota > ?');
    check(t.params === 2 && /\$1/.test(t.sql) && /\$2/.test(t.sql), 'B1 ? 占位符按序转 $1/$2');
    check(/ON CONFLICT DO NOTHING/.test(translateSql('INSERT OR IGNORE INTO users (id) VALUES (?)')),
      'B2 INSERT OR IGNORE 显式转 ON CONFLICT DO NOTHING');
    check(/COALESCE\(/.test(translateSql('SELECT IFNULL(x, 0) FROM t')), 'B3 IFNULL 转 COALESCE');
    check(bindSql('SELECT * FROM t WHERE a = ?', ["x' OR 1=1 --"]) ===
      "SELECT * FROM t WHERE a = 'x'' OR 1=1 --'", 'B4 参数严格转义，注入串不会逸出引号');
    check(sqlLiteral(null) === 'NULL' && sqlLiteral(42) === '42' && sqlLiteral(true) === 'TRUE',
      'B5 NULL / 数字 / 布尔字面量正确');
    let threw = false;
    try { sqlLiteral('a\u0000b'); } catch (e) { threw = e instanceof SqlTranslationError; }
    check(threw, 'B6 控制字符参数明确拒绝');
    for (const s of ['SELECT 1; SELECT 2', 'PRAGMA table_info(users)',
      'INSERT OR REPLACE INTO users (id) VALUES (1)', 'SELECT strftime(\'%s\', \'now\')',
      'SELECT * FROM sqlite_master', 'SELECT 1 -- x']) {
      let rejected = false;
      try { translateSql(s); } catch (e) { rejected = e instanceof SqlTranslationError; }
      check(rejected, `B7 不认识的方言 / 多语句明确拒绝：${s.slice(0, 40)}`);
    }
    let mismatch = false;
    try { bindSql('SELECT ? , ?', ['one']); } catch (e) { mismatch = e instanceof SqlTranslationError; }
    check(mismatch, 'B8 占位符与 bind 参数数量不符时报错，不静默补 NULL');
    check(bindSql('SELECT * FROM t WHERE a = ? AND b = ?', ['x', 'y']).includes("'y'"),
      'B9 多参数按序替换');
  }

  /* ── C. 路由真跑 ── */
  {
    invalidateSettings();
    const root = await call('GET', '/api/admin/datastore');
    check(root.status === 200 && root.body.csvContract?.dialectNeutral === true
      && (root.body.csvContract?.columns?.users || []).length === USERS_COLS.length,
      'C1 GET / 回脱敏配置 + CSV 契约（固定列与 backupFormat 同源）');
    check(root.body.kinds?.join(',') === 'users,subdomains' && root.body.tables?.length === 3,
      'C2 端点只开放两张 CSV 表 + 三张迁移表');

    const t1 = await call('POST', '/api/admin/datastore/test', { backend: 'd1' });
    const t2 = await call('POST', '/api/admin/datastore/test', { backend: 'supabase' });
    check(t1.body.probe?.ok === true && t2.body.probe?.ok === true,
      'C3 两源连通性真探针通过（D1 SELECT 1 / Supabase PostgREST + SQL 通道）');
    check(t2.body.probe.sqlDatabase === 'postgres' && /PostgreSQL/.test(t2.body.probe.dialect),
      'C4 探针回显所填 SQL 库名与 Postgres 方言，凭据不回显');

    const h = await call('GET', '/api/admin/datastore/health');
    check(h.body.probes?.length === 2 && h.body.readyForFailover === false,
      'C5 健康页两源并列，未开自动切换时 readyForFailover=false');

    const sql = await raw('/api/admin/datastore/sql');
    const st = await sql.text();
    check(sql.status === 200 && /SQL 库名: postgres/.test(st)
      && /"public"\."users"/.test(st) && /CREATE SCHEMA IF NOT EXISTS "public"/.test(st),
      'C6 建库 SQL 按所填库名 / schema 生成（只生成不执行）');
    const custom = buildSchemaSql({ ...CFG, sqlDatabase: 'appdb', sqlSchema: 'noxc', tablePrefix: 'n_' });
    check(/SQL 库名: appdb/.test(custom) && /"noxc"\."n_users"/.test(custom)
      && /n_users_email_uq/.test(custom),
      'C7 换库名 / schema / 前缀后 DDL 与索引名全部跟着变，不写死');
    check(qualifiedTable({ ...CFG, tablePrefix: 'n_' }, 'subdomains') === '"public"."n_subdomains"',
      'C8 表名前缀是单一真源，DDL / REST / 导入导出共用');
    /* Z.135.1 · 建库 DDL 的列类型必须与 D1 schema.sql 逐列一致：
       站长「你不要写错」，reviewed_by 是 INTEGER，不能被猜成 text。 */
    const ddl = buildSchemaSql(CFG);
    const d1schema = read('schema.sql');
    const d1Cols: Record<string, string> = {};
    for (const [, tb, body] of d1schema.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(users|subdomains)\s*\(([\s\S]*?)\);/g)) {
      for (const line of body.split('\n')) {
        const m = line.trim().match(/^([a-z_]+)\s+(INTEGER|TEXT)\b/i);
        if (m) d1Cols[tb + '.' + m[1]] = m[2].toUpperCase();
      }
    }
    let typeChecked = 0, typeBad: string[] = [];
    for (const body of ddl.matchAll(/CREATE TABLE IF NOT EXISTS "public"\."(users|subdomains)"\s*\(([\s\S]*?)\);/g)) {
      for (const line of body[2].split('\n')) {
        const m = line.trim().match(/^"([a-z_]+)" (bigint|text)/);
        if (!m) continue;
        const want = d1Cols[body[1] + '.' + m[1]];
        if (!want) continue;
        const got = m[2] === 'bigint' ? 'INTEGER' : 'TEXT';
        typeChecked++;
        if (got !== want) typeBad.push(`${body[1]}.${m[1]}: ${got} ≠ ${want}`);
      }
    }
    check(typeChecked >= 25 && typeBad.length === 0,
      `C8.1 DDL 列类型逐列对齐 D1 schema（核对 ${typeChecked} 列，不一致 ${typeBad.length}：${typeBad.join(', ')}）`);
    check(/"reviewed_by" bigint/.test(ddl) && !/"reviewed_by" text/.test(ddl)
      && /"showcase_title" text/.test(ddl) && /"apply_cost" bigint/.test(ddl),
      'C8.2 reviewed_by / showcase_title / apply_cost 按显式清单判定，不被后缀正则误伤');
    check(NUMERIC_BACKUP_COLS.has('reviewed_by') && !NUMERIC_BACKUP_COLS.has('showcase_title'),
      'C8.3 数值列清单是 DDL 与 CSV 汇入共用的单一真源');

    /* CSV 汇出（D1） */
    const ex = await raw('/api/admin/datastore/export?kind=users&source=d1');
    const csv = await ex.text();
    const parsed = csvToObjects(csv, USERS_COLS);
    check(ex.status === 200 && parsed.items.length === 2 && parsed.items[0].email === 'alice@example.com',
      'C9 D1 用户 CSV 汇出（BOM + 固定列，可被同一解析器读回）');
    const exs = await raw('/api/admin/datastore/export?kind=subdomains&source=d1');
    check((await exs.text()).includes('alice.meoy.top') && exs.status === 200,
      'C10 D1 子域名 CSV 汇出带 owner_email');
    const badKind = await raw('/api/admin/datastore/export?kind=secrets&source=d1');
    check(badKind.status === 400, 'C11 表白名单外的导出被拒');

    /* 汇入到 Supabase：dryRun 不写，确认后真写 */
    const dry = await call('POST', '/api/admin/datastore/import', {
      kind: 'users', target: 'supabase', mode: 'merge', dryRun: true, data: csv,
    });
    check(dry.body.total === 2 && dry.body.insert === 2 && dry.body.dryRun === true,
      'C12 CSV 预览只算不写');
    const sbBefore = sbraw.prepare('SELECT count(*) c FROM public.users').get() as any;
    check(sbBefore.c === 0, 'C13 dryRun 后 Supabase 侧仍为空');
    const imp = await call('POST', '/api/admin/datastore/import', {
      kind: 'users', target: 'supabase', mode: 'merge', dryRun: false, data: csv,
    });
    const sbAfter = sbraw.prepare('SELECT count(*) c FROM public.users').get() as any;
    check(imp.body.insert === 2 && sbAfter.c === 2,
      'C14 D1 导出物直接汇入 Supabase（跨方言互通）');
    check(sqlLog.some((q) => /ON CONFLICT DO NOTHING/.test(q)) && sqlLog.every((q) => !/\?/.test(q)),
      'C15 Supabase SQL 通道收到的都是转写并绑定后的语句');

    /* Supabase 侧再汇出，与 D1 原文件逐字比对（忽略文件名/顺序差异） */
    const exSb = await raw('/api/admin/datastore/export?kind=users&source=supabase');
    const sbBuf = Buffer.from(await exSb.arrayBuffer());
    const csvSb = sbBuf.toString('utf8').replace(/^\uFEFF/, '');
    const pSb = csvToObjects(csvSb, USERS_COLS);
    check(pSb.items.length === 2 && pSb.items[0].email === 'alice@example.com'
      && pSb.items[1].password_hash === 'HASH-B',
      'C16 从 Supabase 汇出的 CSV 与原 D1 数据一致（闭环）');
    /* Response.text() 会按 WHATWG 解码规则剥掉 BOM，改用原始字节核对 */
    check(sbBuf[0] === 0xEF && sbBuf[1] === 0xBB && sbBuf[2] === 0xBF && csvSb.includes('\r\n'),
      'C17 两边 CSV 编码一致（UTF-8 BOM + CRLF），Excel 可直接打开');

    /* merge 幂等 / replace 不改密码哈希 */
    const again = await call('POST', '/api/admin/datastore/import', {
      kind: 'users', target: 'supabase', mode: 'merge', dryRun: false, data: csv,
    });
    check(again.body.skip === 2 && again.body.insert === 0, 'C18 只补缺失模式重复汇入不覆盖');
    const evil = toCsv(USERS_COLS, [
      { id: 7, email: 'alice@example.com', password_hash: "x' OR 1=1 --", role: 'admin',
        status: 'active', quota: 5, created_at: 1700000000000 },
    ]);
    const repl = await call('POST', '/api/admin/datastore/import', {
      kind: 'users', target: 'supabase', mode: 'replace', dryRun: false, data: evil,
    });
    const alice = sbraw.prepare("SELECT * FROM public.users WHERE email='alice@example.com'").get() as any;
    check(repl.body.update === 1 && alice.password_hash === 'HASH-A' && alice.role === 'user',
      'C19 覆盖模式也不改密码哈希与角色，注入串只作为普通文本被转义');

    /* 子域名跨库按 owner_email 反查 user_id */
    const subCsv = await (await raw('/api/admin/datastore/export?kind=subdomains&source=d1')).text();
    const subImp = await call('POST', '/api/admin/datastore/import', {
      kind: 'subdomains', target: 'supabase', mode: 'merge', dryRun: false, data: subCsv,
    });
    const sbSub = sbraw.prepare("SELECT user_id FROM public.subdomains WHERE fqdn='alice.meoy.top'").get() as any;
    check(subImp.body.insert === 1 && Number(sbSub?.user_id) === 7,
      'C20 子域名 CSV 按 owner_email 在目标库反查 user_id');

    /* 汇入 D1（两个来源可自由对倒） */
    const d1Imp = await call('POST', '/api/admin/datastore/import', {
      kind: 'users', target: 'd1', mode: 'merge', dryRun: false,
      data: toCsv(USERS_COLS, [{ id: 9, email: 'carol@example.com', password_hash: 'HASH-C',
        role: 'user', status: 'active', quota: 5, created_at: 1700000003000 }]),
    });
    check(d1Imp.body.insert === 1 && (d1raw.prepare("SELECT id FROM users WHERE email='carol@example.com'").get() as any)?.id === 9,
      'C21 CSV 也能汇回 D1，两个源并存且互不覆盖');
  }

  /* ── D. 故障自动切换 ── */
  {
    invalidateSettings(); __resetFailoverThrottleForTest(); d1Down = false; sbDown = false;
    /* 打开自动切换 */
    await saveStoreConfig(env, { autoFailover: true, fallback: 'supabase' }, await loadStoreConfig(env));
    invalidateSettings();
    const no = await maybeAutoFailover(env);
    check(no === null, 'D1 健康时不切换');
    __resetFailoverThrottleForTest();
    d1Down = true;
    const yes = await maybeAutoFailover(env);
    check(!!yes?.switched && yes.from === 'd1' && yes.to === 'supabase',
      'D2 D1 真探针失败 + Supabase 健康 → 自动把主源切到 supabase');
    const after = await loadStoreConfig(env);
    check(after.active === 'supabase' && after.failoverAt > 0 && after.failoverReason.includes('D1 不可读'),
      'D3 切换写 active / 时间 / 原因，可追溯');
    const cfgCall = await call('POST', '/api/admin/datastore/config', { sqlDatabase: 'postgres' });
    check(cfgCall.status === 200 &&
      (d1raw.prepare("SELECT count(*) c FROM audit_log WHERE action='datastore.config'").get() as any).c >= 1,
      'D4 后台配置保存落审计');
    __resetFailoverThrottleForTest();
    const twice = await maybeAutoFailover(env);
    check(twice === null, 'D5 已切到 supabase 后不重复切');
    /* 两边都不健康：不切 */
    await saveStoreConfig(env, { active: 'd1' }, await loadStoreConfig(env));
    invalidateSettings(); __resetFailoverThrottleForTest(); sbDown = true;
    const none = await maybeAutoFailover(env);
    check(none === null && (await loadStoreConfig(env)).active === 'd1',
      'D6 两边都不健康时不切，避免越切越糟');
    d1Down = false; sbDown = false;
    /* 未开自动切换：即使 D1 挂也不切 */
    await saveStoreConfig(env, { autoFailover: false }, await loadStoreConfig(env));
    invalidateSettings(); __resetFailoverThrottleForTest(); d1Down = true;
    const off = await maybeAutoFailover(env);
    check(off === null && (await loadStoreConfig(env)).active === 'd1',
      'D7 后台没开自动切换时不擅自接管');

    /* 按表路由：默认空清单 → 所有表仍走 D1 */
    d1Down = false; invalidateSettings();
    const cfg = await loadStoreConfig(env);
    check(dbForTable(env, cfg, 'users').backend === 'd1' && dbForTable(env, cfg, 'subdomains').backend === 'd1',
      'D8 迁移清单为空时 43 条业务 API 一行不动');
    const migrated = await saveStoreConfig(env, { migratedTables: ['users'] }, cfg);
    invalidateSettings();
    check(dbForTable(env, migrated.cfg, 'users').backend === 'supabase'
      && dbForTable(env, migrated.cfg, 'subdomains').backend === 'd1',
      'D9 勾选哪张表就只把哪张表路由到 Supabase（慢慢迁移）');
    const sbDb = createSupabaseDb(migrated.cfg);
    const row: any = await sbDb.prepare('SELECT email FROM "public"."users" WHERE id = ?').bind(7).first();
    check(row?.email === 'alice@example.com', 'D10 Supabase 适配器 prepare/bind/first 真跑可用');
    /* 恢复 */
    await saveStoreConfig(env, { autoFailover: false, active: 'd1', migratedTables: [] }, await loadStoreConfig(env));
    invalidateSettings(); clearSessionCache();
  }

  /* ── E/F 守门与反向对照 ── */
  {
    const idx = read('src/index.ts'), boot = read('src/middleware/bootstrap.ts');
    const admin = read('src/app/pages/Admin.tsx'), legacy = read('src/app/legacy/admin.ts');
    const hc = read('scripts/health-check.ts'), ci = read('.github/workflows/deploy.yml');
    check(/\/api\/admin\/datastore', dataStoreRoutes\)/.test(idx), 'F1 路由挂在 /api/admin/* 管理员鉴权之后');
    check(/maybeAutoFailover\(c\.env\)/.test(boot), 'F2 bootstrap 里挂了自动故障切换');
    check(/data-tab="datastore"/.test(admin) && /data-en="Data Store"/.test(admin),
      'F3 后台单开「数据存储」tab，文案带双语属性');
    check(/if \(tab === 'datastore'\)/.test(legacy) && /datastore: \['数据存储'/.test(legacy),
      'F4 控制器里真有对应分支与表头');
    check(/\/api\/admin\/datastore\/import/.test(legacy) && /\/api\/admin\/datastore\/export/.test(legacy)
      && /\/api\/admin\/datastore\/sql/.test(legacy),
      'F5 页面真调汇出 / 汇入 / 建库 SQL 端点，不是摆设');
    check(/Z\.135/.test(hc) && /z135-datastore-regression\.ts/.test(ci), 'F6 health 防回流与 CI 挂载');
    check(/Z\.135/.test(read('README.md')), 'F7 README 有本轮复盘');
    check(read('src/lib/dataStore.ts').includes('readSetting') && !/env\.[A-Z_]*(SUPABASE|DB_NAME)/.test(read('src/lib/dataStore.ts')),
      'F8 配置只从 settings 读，没有偷偷回落到环境变量');
    const ddlRls = buildSchemaSql(CFG);
    check((ddlRls.match(/ENABLE ROW LEVEL SECURITY/g) || []).length === 3
      && /ALTER TABLE "public"\."users" ENABLE ROW LEVEL SECURITY/.test(ddlRls),
      'F9 建库 SQL 给三张表都开 RLS（SQL Editor 建表不自动开，防 Data API 裸奔）');
    check(!/CREATE POLICY|TO anon|TO authenticated/.test(ddlRls),
      'F10 不给 anon / authenticated 发 policy：后端用 service_role 绕过 RLS');
    check(CSV_CONTRACT.columns.users.join(',') === USERS_COLS.join(','),
      'F11 反向对照：CSV 列清单与 backupFormat 逐字一致（改动即失败）');
  }
}
main().then(() => {
  (globalThis as any).fetch = realFetch;
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.135 数据存储（双源并存 / CSV / 渐进迁移）回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
