/**
 * Z.135.2 · Supabase「Table Editor 上传 CSV 自动建表」的结构自检与对齐 SQL
 *
 * 站长澄清：截图 90~93 里那一堆列不是逐列手填的，是 Table Editor 的
 * 「上传 CSV」按文件内容自动推断出来的。它确实能一把把数据灌进去，但会：
 *   · 表名跟上传框里填的一样（截图里叫 noxc），不是 users / subdomains；
 *   · 类型按 CSV 内容猜（expires_at / renewed_at / apply_cost 常被猜成 text）；
 *   · 没有主键、没有 fqdn / email 唯一索引；
 *   · RLS 自动开了（这点没问题，service_role 绕过 RLS）。
 *
 * 所以「直接汇入」能进数据，却和后台汇入器 / 渐进迁移的读路径对不上。
 * 这里不删表、不重建、不自动执行任何 DDL：只做只读诊断 + 生成一段
 * 可粘进 SQL Editor 的对齐脚本，让站长慢慢迁移时不写错。
 */
import { execSupabaseQuery } from './supabaseDb.js';
import {
  EXPECTED_TABLE_COLS, TABLE_KEYS, DS_TABLES, physicalTable, qualifiedTable,
  type StoreConfig, type DsTable,
} from './dataStore.js';

export type SchemaSnapshot = {
  columns: { table_name: string; column_name: string; data_type: string }[];
  indexes: { table_name: string; column_name: string; indisprimary: boolean; indisunique: boolean }[];
  rls: { relname: string; relrowsecurity: boolean }[];
};

const arr = (v: any): any[] => Array.isArray(v) ? v : [];
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** 三次只读系统表查询；手动按钮触发，不进任何轮询 */
export async function describeSupabaseSchema(cfg: StoreConfig): Promise<SchemaSnapshot> {
  const names = DS_TABLES.map((t) => physicalTable(cfg, t));
  const list = names.map((n) => `'${n.replace(/'/g, "''")}'`).join(',');
  const where = `n.nspname = '${cfg.sqlSchema.replace(/'/g, "''")}'`;
  const [c, i, r] = await Promise.all([
    execSupabaseQuery(cfg,
      `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = '${cfg.sqlSchema.replace(/'/g, "''")}' AND table_name IN (${list}) ORDER BY table_name, ordinal_position`),
    execSupabaseQuery(cfg,
      `SELECT t.relname AS table_name, a.attname AS column_name, i.indisprimary, i.indisunique FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey::int2[]) WHERE ${where} AND t.relname IN (${list})`),
    execSupabaseQuery(cfg,
      `SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${where} AND c.relkind = 'r' AND c.relname IN (${list})`),
  ]);
  return {
    columns: arr(c.rows) as any,
    indexes: arr(i.rows) as any,
    rls: arr(r.rows) as any,
  };
}

export type TableReport = {
  table: DsTable;
  physical: string;
  exists: boolean;
  columnCount: number;
  issues: { level: 'error' | 'warn'; text: string }[];
  fix: string[];
};
export type InspectReport = {
  aligned: boolean;
  sqlSchema: string;
  sqlDatabase: string;
  tables: TableReport[];
  fixSql: string;
  note: string;
};

/** 纯函数：把系统表快照与期望结构逐项比对，产出 issues + 对齐 SQL */
export function analyzeSchema(cfg: StoreConfig, snap: SchemaSnapshot): InspectReport {
  const tables: TableReport[] = [];
  const fix: string[] = [];

  for (const t of DS_TABLES) {
    const physical = physicalTable(cfg, t);
    const q = qualifiedTable(cfg, t);
    const want = EXPECTED_TABLE_COLS[t];
    const cols = snap.columns.filter((c) => String(c.table_name) === physical);
    const rep: TableReport = { table: t, physical, exists: cols.length > 0, columnCount: cols.length, issues: [], fix: [] };
    const idx = snap.indexes.filter((c) => String(c.table_name) === physical);
    const rls = snap.rls.find((c) => String(c.relname) === physical);

    if (!rep.exists) {
      rep.issues.push({ level: 'error', text: `表 ${physical} 不存在（上传 CSV 时可能用了别的名字）` });
      rep.fix.push(`-- ${physical} 整表缺失：请先跑「下载建库 SQL」生成标准结构；若已把 CSV 上传到别的表名，在上方「表名覆盖」填那个名字再检查。`);
      tables.push(rep); fix.push(...rep.fix); continue;
    }

    for (const w of want) {
      const got = cols.find((c) => String(c.column_name) === w.name);
      if (!got) {
        rep.issues.push({ level: 'error', text: `缺列 ${w.name}（应为 ${w.type}）` });
        rep.fix.push(`ALTER TABLE ${q} ADD COLUMN IF NOT EXISTS ${ident(w.name)} ${w.type};`);
      } else {
        const dt = String(got.data_type || '').toLowerCase();
        const ok = w.type === 'bigint'
          ? /^(bigint|int8|integer|int4|smallint|numeric)$/.test(dt)
          : /^(text|character varying|varchar|character|char)$/.test(dt);
        if (!ok) {
          rep.issues.push({ level: 'error', text: `${w.name} 类型是 ${dt}，应为 ${w.type}（CSV 自动推断常把时间戳猜成 text）` });
          rep.fix.push(w.type === 'bigint'
            ? `ALTER TABLE ${q} ALTER COLUMN ${ident(w.name)} TYPE bigint USING NULLIF(${ident(w.name)}::text, '')::bigint;`
            : `ALTER TABLE ${q} ALTER COLUMN ${ident(w.name)} TYPE text USING ${ident(w.name)}::text;`);
        }
      }
    }
    const extra = cols.filter((c) => !want.some((w) => w.name === String(c.column_name)));
    if (extra.length) rep.issues.push({ level: 'warn', text: `多出 ${extra.length} 列（如 ${extra.slice(0, 3).map((x) => x.column_name).join(', ')}），汇入器按白名单取列，可忽略` });

    const { pk, unique } = TABLE_KEYS[t];
    if (!idx.some((x) => x.indisprimary && String(x.column_name) === pk)) {
      rep.issues.push({ level: 'error', text: `缺主键 ${pk}（CSV 上传建的表默认没有）` });
      rep.fix.push(`-- 先确认 ${ident(pk)} 非空且无重复，再执行：\nALTER TABLE ${q} ADD PRIMARY KEY (${ident(pk)});`);
    }
    for (const u of unique) {
      if (!idx.some((x) => x.indisunique && String(x.column_name) === u)) {
        rep.issues.push({ level: 'error', text: `缺唯一约束 ${u}（否则 merge 汇入会重复插入）` });
        rep.fix.push(`-- 先确认 ${ident(u)} 无重复，再执行：\nCREATE UNIQUE INDEX IF NOT EXISTS ${ident(physical + '_' + u + '_uq')} ON ${q} (${ident(u)});`);
      }
    }
    if (!rls?.relrowsecurity) {
      rep.issues.push({ level: 'error', text: 'RLS 未启用（SQL Editor 建表不会自动开）' });
      rep.fix.push(`ALTER TABLE ${q} ENABLE ROW LEVEL SECURITY;`);
    }
    tables.push(rep);
    fix.push(...rep.fix);
  }

  const errors = tables.reduce((n, t) => n + t.issues.filter((x) => x.level === 'error').length, 0);
  const fixSql = [
    `-- Noxc · Supabase 表结构对齐脚本（只读诊断生成，不自动执行）`,
    `-- schema ${cfg.sqlSchema} · 库 ${cfg.sqlDatabase} · 由「检查表结构」生成`,
    `-- 适用：Table Editor 上传 CSV 自动推断出来的表；按顺序粘进 SQL Editor 跑一次。`,
    `-- 加主键 / 唯一索引前务必先确认对应列无重复且非空，否则 Postgres 会拒绝并提示。`,
    `-- 不要给 anon / authenticated 建 policy：后端用 service_role 与 Management API，均绕过 RLS。`,
    '',
    ...(fix.length ? fix : ['-- 三张表结构已对齐，无需改动。']),
    '',
  ].join('\n');

  return {
    aligned: errors === 0,
    sqlSchema: cfg.sqlSchema, sqlDatabase: cfg.sqlDatabase,
    tables, fixSql,
    note: errors === 0
      ? '结构已对齐，可以直接在后台做 CSV 预览与汇入。'
      : `发现 ${errors} 处结构差异。可下载对齐 SQL 后在 Supabase SQL Editor 执行一次；不会删表、不会动已有数据行。`,
  };
}
