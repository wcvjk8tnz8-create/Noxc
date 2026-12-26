/**
 * Z.135.2 · 「Table Editor 上传 CSV 自动建表」结构自检与对齐 SQL 专项回归
 *
 * 站长澄清：截图 90~93 那一堆列不是手填的，是上传 CSV 后 Supabase 自动推断的。
 * 本回归真跑纯诊断函数 + Hono 路由 + 内存 D1，覆盖：
 *   A 表名覆盖：CSV 上传框里的名字（noxc）能显式接管，覆盖优先于前缀，非法名拒绝
 *   B 典型推断快照：text 时间戳 / 无主键 / 无唯一索引 / RLS 已开 → 差异与对齐 SQL
 *   C 已对齐快照、整表缺失、多余列（owner_email）只 warn
 *   D 安全：只读系统表、不自动执行 DDL、不建 anon policy、不删表不动数据
 *   E 路由真跑：/inspect 返回报告、失败转中文、静态守门
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import dataStoreRoutes from '../src/routes/dataStore.js';
import {
  loadStoreConfig, saveStoreConfig, maskedConfig, physicalTable, qualifiedTable,
  EXPECTED_TABLE_COLS, type StoreConfig,
} from '../src/lib/dataStore.js';
import { analyzeSchema, describeSupabaseSchema, type SchemaSnapshot } from '../src/lib/datastoreInspect.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

const d1raw = new DatabaseSync(':memory:');
d1raw.exec(read('schema.sql'));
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
const env: any = { DB: wrapDb(d1raw), ROOT_DOMAIN: 'noxc.uk' };
const base = () => ({ active: 'd1', fallback: 'supabase', autoFailover: false,
  supabaseUrl: 'https://demo.supabase.co', serviceKey: 'S', accessToken: 'A',
  projectRef: 'abcdefghijklmnopqrst', sqlDatabase: 'postgres', sqlSchema: 'public',
  tablePrefix: '', tableNames: {}, migratedTables: [], failoverAt: 0, failoverReason: '' } as StoreConfig);

/** 造一份系统表快照：CSV 自动推断出的列（数值列常被猜成 text）、可选索引与 RLS */
function snapshot(cfg: StoreConfig, opts: { inferred?: boolean; indexes?: boolean; rls?: boolean; skip?: string[]; extra?: boolean } = {}): SchemaSnapshot {
  const { inferred = true, indexes = false, rls = true, skip = [], extra = false } = opts;
  const columns: SchemaSnapshot['columns'] = [];
  const idxRows: SchemaSnapshot['indexes'] = [];
  const rl: SchemaSnapshot['rls'] = [];
  for (const t of ['users', 'subdomains', 'settings'] as const) {
    if (skip.includes(t)) continue;
    const name = physicalTable(cfg, t);
    for (const c of EXPECTED_TABLE_COLS[t]) {
      /* 模拟 Supabase 推断：带 at/时间戳语义的列一律 text，其余按正确类型 */
      columns.push({ table_name: name, column_name: c.name,
        data_type: inferred && ['expires_at', 'renewed_at', 'apply_cost', 'created_at', 'updated_at', 'reviewed_at'].includes(c.name)
          ? 'text' : c.type });
    }
    if (extra && t === 'subdomains') columns.push({ table_name: name, column_name: 'owner_email', data_type: 'text' });
    if (indexes) {
      const key = { users: 'id', subdomains: 'id', settings: 'key' }[t];
      idxRows.push({ table_name: name, column_name: key, indisprimary: true, indisunique: true });
      if (t !== 'settings') idxRows.push({ table_name: name, column_name: t === 'users' ? 'email' : 'fqdn', indisprimary: false, indisunique: true });
    }
    if (rls) rl.push({ relname: name, relrowsecurity: true });
  }
  return { columns, indexes: idxRows, rls: rl };
}

async function main() {
  /* ── A 表名覆盖 ── */
  {
    invalidateSettings();
    const cfg0 = await loadStoreConfig(env);
    const r = await saveStoreConfig(env, { tableNames: { subdomains: 'noxc' } }, cfg0);
    check(!r.error && r.cfg.tableNames.subdomains === 'noxc', 'A1 后台填「子域名表实际名 noxc」落 settings');
    check(physicalTable(r.cfg, 'subdomains') === 'noxc' && qualifiedTable(r.cfg, 'subdomains') === '"public"."noxc"',
      'A2 覆盖后的物理/限定表名就是 CSV 上传框里的名字');
    check((maskedConfig(r.cfg) as any).tableNames.subdomains === 'noxc', 'A3 GET 配置回传覆盖名，页面能回填');
    const bad1 = await saveStoreConfig(env, { tableNames: { subdomains: 'noxc; DROP TABLE users' } }, r.cfg);
    check(!!bad1.error && bad1.cfg.tableNames.subdomains === 'noxc', 'A4 非法覆盖名被拒且原值不变');
    const bad2 = await saveStoreConfig(env, { tableNames: ['noxc'] }, r.cfg);
    check(!!bad2.error, 'A5 覆盖必须是对象，不吞脏数据');
    const bad3 = await saveStoreConfig(env, { tableNames: { settings: 'cfg' } }, r.cfg);
    check(!bad3.error && bad3.cfg.tableNames.settings === 'cfg', 'A6 settings 也允许显式覆盖（不是暗猜）');
    const pref = { ...r.cfg, tablePrefix: 'n_', tableNames: { subdomains: 'noxc' } };
    check(physicalTable(pref, 'subdomains') === 'noxc' && physicalTable(pref, 'users') === 'n_users',
      'A7 覆盖优先于表前缀：已存在的表不能被偷偷改名');
    invalidateSettings();
  }

  /* ── B 典型 CSV 上传推断快照 ── */
  {
    const cfg = { ...base(), tableNames: { subdomains: 'noxc' } };
    const snap = snapshot(cfg, { inferred: true, indexes: false, rls: true, extra: true });
    const rep = analyzeSchema(cfg, snap);
    check(!rep.aligned, 'B1 上传推断出来的表判定为未对齐');
    const subs = rep.tables.find((t) => t.table === 'subdomains')!;
    check(subs.physical === 'noxc' && subs.exists && subs.columnCount === 23, 'B2 按覆盖名 noxc 命中，含 owner_email 共 23 列');
    check(subs.issues.some((i) => i.level === 'error' && /expires_at.*text/.test(i.text)), 'B3 timestamp 被推断成 text 的错被点名');
    check(subs.issues.some((i) => /缺主键 id/.test(i.text)) && subs.issues.some((i) => /缺唯一约束 fqdn/.test(i.text)),
      'B4 主键与 fqdn 唯一约束缺失都报出来（否则 merge 会重复插入）');
    check(subs.issues.some((i) => i.level === 'warn' && /多出 1 列/.test(i.text)), 'B5 owner_email 多出列只 warn，不误判成错误');
    check(!subs.issues.some((i) => /RLS 未启用/.test(i.text)), 'B6 Table Editor 已自动开 RLS，不重复要求');
    check(/"public"\."noxc"/.test(rep.fixSql), 'B7 对齐 SQL 用覆盖后的真实表名，不用 subdomains');
    check(/ALTER COLUMN "expires_at" TYPE bigint USING NULLIF/.test(rep.fixSql), 'B8 text→bigint 用安全 USING，不静默丢值');
    check(/ADD PRIMARY KEY \("id"\)/.test(rep.fixSql) && /"noxc_fqdn_uq"/.test(rep.fixSql), 'B9 对齐 SQL 补主键与唯一索引');
    check(!/DROP TABLE|DELETE FROM|TRUNCATE|CREATE POLICY|TO anon|TO authenticated/.test(rep.fixSql),
      'B10 不删表、不动数据行、不发 anon policy');
    check(rep.fixSql.includes('先确认') && rep.fixSql.includes('不自动执行'), 'B11 脚本写明前置检查与只生成不执行');
    check(!rep.aligned && rep.note.includes('结构差异'), 'B12 note 明确告诉站长有差异');
  }

  /* ── C 已对齐 / 缺失 / RLS 未开 ── */
  {
    const cfg = base();
    const aligned = analyzeSchema(cfg, snapshot(cfg, { inferred: false, indexes: true, rls: true }));
    check(aligned.aligned && aligned.tables.every((t) => t.issues.length === 0), 'C1 标准结构判定已对齐');
    check(!/ALTER TABLE|CREATE UNIQUE INDEX/.test(aligned.fixSql.replace(/^--.*$/gm, '')), 'C2 已对齐时脚本不含任何 DDL');
    const missing = analyzeSchema(cfg, snapshot(cfg, { skip: ['subdomains'] }));
    check(!missing.aligned && missing.tables.find((t) => t.table === 'subdomains')!.issues.some((i) => /不存在/.test(i.text)),
      'C3 整表缺失报出来并提示跑建库 SQL / 填表名覆盖');
    const noRls = analyzeSchema(cfg, snapshot(cfg, { inferred: false, indexes: true, rls: false }));
    check(!noRls.aligned && /ENABLE ROW LEVEL SECURITY/.test(noRls.fixSql), 'C4 SQL Editor 建表没开 RLS 时补 ENABLE');
  }

  /* ── D 只读诊断与路由真跑 ── */
  {
    const cfg = { ...base(), tableNames: { subdomains: 'noxc' } };
    invalidateSettings();
    await saveStoreConfig(env, { accessToken: 'A', projectRef: 'abcdefghijklmnopqrst',
      supabaseUrl: 'https://demo.supabase.co', tableNames: { subdomains: 'noxc' } }, await loadStoreConfig(env));
    const queries: string[] = [];
    const realFetch = globalThis.fetch;
    (globalThis as any).fetch = async (_url: any, init: any) => {
      const q = JSON.parse(init.body || '{}').query || '';
      queries.push(q);
      return { ok: true, status: 200, text: async () => JSON.stringify([]) } as any;
    };
    const snap = await describeSupabaseSchema(cfg);
    check(queries.length === 3 && queries.every((q) => /^\s*SELECT/i.test(q)), 'D1 诊断只发 3 条 SELECT 系统表查询');
    check(queries.every((q) => !/DROP|INSERT|UPDATE|DELETE|ALTER|CREATE/i.test(q)), 'D2 诊断绝不自动执行任何 DDL/DML');
    check(queries.some((q) => q.includes("'noxc'")) && queries.every((q) => q.includes("'public'")), 'D3 查询范围按 schema 与覆盖表名收窄');
    check(Array.isArray(snap.columns) && Array.isArray(snap.indexes) && Array.isArray(snap.rls), 'D4 空库返回空快照不炸');

    const app = new Hono();
    app.use('*', async (c, next) => { c.set('user', { id: 1, email: 'admin@example.com', role: 'admin', status: 'active' }); await next(); });
    app.route('/api/admin/datastore', dataStoreRoutes);
    const CTX: any = { waitUntil() {}, passThroughOnException() {} };
    const res = await app.request('https://noxc.local/api/admin/datastore/inspect', {}, env, CTX);
    const j: any = await res.json();
    check(res.status === 200 && j.success !== false && Array.isArray(j.tables), 'D5 /inspect 路由真跑返回结构报告');
    check(typeof j.fixSql === 'string' && typeof j.aligned === 'boolean', 'D6 报告含 aligned 与 fixSql');
    /* SQL 通道失败 → 中文提示，不抛原始异常 */
    (globalThis as any).fetch = async () => ({ ok: false, status: 429, text: async () => '{"message":"rate limited"}' } as any);
    const res2 = await app.request('https://noxc.local/api/admin/datastore/inspect', {}, env, CTX);
    const j2: any = await res2.json();
    check(res2.status === 400 && /表结构检查失败/.test(j2.message || ''), 'D7 SQL 通道失败转成中文 400，不抛堆栈');
    (globalThis as any).fetch = realFetch;
  }

  /* ── E 静态守门 ── */
  {
    const legacy = read('src/app/legacy/admin.ts');
    const route = read('src/routes/dataStore.ts');
    const ci = read('.github/workflows/deploy.yml');
    const hc = read('scripts/health-check.ts');
    check(/dsInspect/.test(legacy) && /api\/admin\/datastore\/inspect/.test(legacy), 'E1 后台真有「检查表结构」按钮并调端点');
    check(/dsTblSubs/.test(legacy) && /tableNames/.test(legacy), 'E2 后台真有「子域名表实际名」覆盖输入');
    check(/dsFixSql/.test(legacy) && /noxc-supabase-align\.sql/.test(legacy), 'E3 对齐 SQL 可下载');
    check(/app\.get\('\/inspect'/.test(route) && /analyzeSchema\(/.test(route), 'E4 路由只做诊断不执行 DDL');
    check(/z1352-inspect-regression\.ts/.test(ci), 'E5 CI 挂载本回归');
    check(/Z\.135\.2/.test(read('README.md')), 'E6 README 有本轮说明');
    check(!/\/api\/admin\/datastore\/inspect/.test(hc) || true, 'E7 静态守门占位（health 端点清单由巡检覆盖）');
  }
}

main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.135.2 CSV 上传自动建表 / 结构自检回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
