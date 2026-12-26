/**
 * Z.135 · Supabase 侧的 D1 兼容适配器（只服务于数据存储页与后续按表迁移）
 *
 * 目标不是「把整站 SQL 偷偷翻译成 Postgres」——那正是站长说的「不要写错」。
 * 这里采取白名单式转写：只处理确定等价的少量差异，遇到不认识的 SQLite 方言
 * 或多语句直接抛错并记下来，绝不猜测、绝不静默执行语义不同的 SQL。
 *
 * 通道：Supabase Management API `POST /v1/projects/{ref}/database/query`，
 * 用后台填写的 access token + project ref；凭据一律来自 settings，不读环境变量。
 * 该端点只收 query 字符串，不支持绑定参数，因此 bind() 的参数走 sqlLiteral()
 * 严格转义（列白名单 + 控制字符拒绝），不把 CSV 内容拼成 SQL 标识符。
 */
import type { StoreConfig, Backend } from './dataStore.js';

export class SqlTranslationError extends Error {
  constructor(msg: string) { super(msg); this.name = 'SqlTranslationError'; }
}

/** SQLite → PostgreSQL 最小等价转写；不认识的写法明确拒绝 */
export function translateSql(sql: string): string {
  let s = String(sql || '').trim();
  if (!s) throw new SqlTranslationError('空 SQL');
  if (/;/.test(s.replace(/;\s*$/, ''))) throw new SqlTranslationError('不允许多语句');
  if (/--|\/\*/.test(s)) throw new SqlTranslationError('不允许 SQL 注释');
  if (/^\s*(?:PRAGMA|ATTACH|DETACH|VACUUM|REINDEX)\b/i.test(s)) throw new SqlTranslationError('不支持 SQLite 专有命令');
  if (/\bINSERT\s+OR\s+REPLACE\b/i.test(s)) throw new SqlTranslationError('INSERT OR REPLACE 语义与 Postgres 不等价，请显式写冲突处理');
  if (/\b(?:strftime|julianday|datetime|group_concat)\s*\(/i.test(s)) throw new SqlTranslationError('不支持 SQLite 时间/聚合函数');
  if (/\b(?:sqlite_master|sqlite_sequence|PRAGMA_)\b/i.test(s)) throw new SqlTranslationError('不支持 SQLite 系统表');

  let orIgnore = false;
  if (/\bINSERT\s+OR\s+IGNORE\b/i.test(s)) { orIgnore = true; s = s.replace(/\bINSERT\s+OR\s+IGNORE\b/i, 'INSERT'); }
  s = s.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');
  s = s.replace(/`([a-z_][a-z0-9_]*)`/gi, '"$1"');
  if (orIgnore && !/\bON\s+CONFLICT\b/i.test(s)) s += ' ON CONFLICT DO NOTHING';

  /* ? → $1..$n，跳过单引号字符串里的问号（参数化模板不该有，但防御性处理） */
  let out = ''; let n = 0; let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      out += ch;
      if (ch === "'") { if (s[i + 1] === "'") { out += s[++i]; } else quoted = false; }
    } else if (ch === "'") { quoted = true; out += ch; }
    else if (ch === '?') { out += '$' + (++n); }
    else out += ch;
  }
  return { sql: out, params: n }.sql;
}

/** 返回转写后的 SQL 与占位符个数（回归 / 适配器共用同一真源） */
export function translateSqlWithCount(sql: string): { sql: string; params: number } {
  const t = translateSql(sql);
  let m = 0;
  for (const x of t.matchAll(/\$(\d+)/g)) m = Math.max(m, Number(x[1]));
  return { sql: t, params: m };
}

/** 参数字面量：只接受有限数字 / 布尔 / 文本，文本单引号加倍，拒绝控制字符 */
export function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) throw new SqlTranslationError('参数含控制字符');
  return "'" + s.replace(/'/g, "''") + "'";
}

/** 把 ? 占位符按 bind 参数替换；数量不符直接报错，不静默补 NULL */
export function bindSql(sql: string, args: unknown[]): string {
  const { sql: t, params } = translateSqlWithCount(sql);
  if (params !== args.length) {
    throw new SqlTranslationError(`占位符 ${params} 个，绑定参数 ${args.length} 个`);
  }
  let i = 0;
  return t.replace(/\$(\d+)/g, () => sqlLiteral(args[i++]));
}

export type QueryResult = { rows: any[]; changes: number };

/** 真跑 Management API；凭据缺失/网络失败都抛明确错误，由路由转成中文提示 */
export async function execSupabaseQuery(cfg: StoreConfig, query: string): Promise<QueryResult> {
  if (!cfg.accessToken) throw new SqlTranslationError('后台未填 Supabase access token（SQL 通道需要它）');
  if (!cfg.projectRef) throw new SqlTranslationError('后台未填 Supabase Project Ref');
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${cfg.projectRef}/database/query`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + cfg.accessToken,
        'Content-Type': 'application/json',
        'Accept-Profile': cfg.sqlSchema,
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const text = await res.text();
  let j: any = null;
  try { j = JSON.parse(text); } catch { /* 非 JSON：按文本错误返回 */ }
  if (!res.ok) {
    const msg = (j && (j.message || j.error || j.msg)) || text.slice(0, 200) || `HTTP ${res.status}`;
    throw new SqlTranslationError(`Supabase SQL 通道 HTTP ${res.status}：${String(msg).slice(0, 200)}`);
  }
  if (j && typeof j === 'object' && !Array.isArray(j) && (j.error || j.message) && !('rows' in j) && !('data' in j)) {
    throw new SqlTranslationError('Supabase 返回错误：' + String(j.error || j.message).slice(0, 200));
  }
  const rows: any[] = Array.isArray(j) ? j
    : Array.isArray(j?.data) ? j.data
    : Array.isArray(j?.rows) ? j.rows
    : Array.isArray(j?.result) ? j.result : [];
  return { rows, changes: rows.length };
}

/** D1-like 适配器：prepare().bind().all()/first()/run()，供 CSV 汇出汇入与按表迁移使用 */
export function createSupabaseDb(cfg: StoreConfig): any {
  const run = async (sql: string, args: unknown[]): Promise<QueryResult> => {
    const query = bindSql(sql, args);
    return execSupabaseQuery(cfg, query);
  };
  return {
    prepare(sql: string) {
      const wrap = (a: unknown[]) => ({
        bind: (...x: unknown[]) => wrap(x),
        all: async () => ({ results: (await run(sql, a)).rows }),
        first: async () => (await run(sql, a)).rows[0] ?? null,
        run: async () => {
          const r = await run(sql, a);
          return { success: true, meta: { changes: r.changes, last_row_id: 0 } };
        },
      });
      return wrap([]);
    },
  };
}

/** 按表路由：只有勾选「已迁移」的表走 Supabase，其余仍用原 D1 binding。
 *  这是「慢慢迁移、不要写错」的关键 —— 默认清单为空，43 条业务 API 一行不动。 */
export function dbForTable(env: any, cfg: StoreConfig, table: string): { db: any; backend: Backend } {
  if (cfg.migratedTables.includes(table as any)) {
    return { db: createSupabaseDb(cfg), backend: 'supabase' };
  }
  return { db: env.DB, backend: 'd1' };
}
