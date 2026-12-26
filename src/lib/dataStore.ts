/**
 * Z.135 · 数据存储：D1 / Supabase 双源并存、后台配置、SQL 库名、渐进迁移
 *
 * 站长口径：
 *   「后台单开一个数据存储页，可以选择 d1 或者 supabase；数据因为是 csv
 *     所以可以自由汇出汇入；我不在环境变量加 api 那些，我在后台加；
 *     我也要写 sql 库名；注意之后慢慢迁移，你不要写错，可以两个并存；
 *     d1 坏了就切换到 supabase。」
 *
 * 本文件是配置的唯一真源：
 *   · 所有 Supabase 凭据与库名**只从 settings 表读**（后台表单写入），
 *     绝不从 Worker 环境变量取 —— 这是站长明确要求的口径。
 *   · 两个源始终并存：active 只是「当前主源」，切换不删除另一边的配置；
 *     fallback + autoFailover 决定 D1 故障时的自动接管。
 *   · 「SQL 库名」显式配置（sqlDatabase / sqlSchema / sqlTablePrefix），
 *     生成建库 SQL 与 PostgREST 的 profile 头都从它派生，严格校验标识符，
 *     不做任何猜测或字符串拼接进 URL 之外的自由文本。
 *   · 迁移按表推进：migratedTables 是「已经搬到 Supabase 的表」清单，
 *     默认空 = 本轮不动任何一条业务 API 的读路径（慢慢迁移，不写错）。
 */
import { readSetting, invalidateSettings } from './settingsCache.js';
import { USERS_COLS, SUBDOMAINS_COLS, COLS } from './backupFormat.js';

export type Backend = 'd1' | 'supabase';
export type Fallback = 'supabase' | 'd1' | 'none';
export type CsvKind = 'users' | 'subdomains';

/** settings 键：统一前缀 ds_，与站点设置 / 内部 marker 不冲突 */
export const DS_KEYS = {
  active: 'ds_active',
  fallback: 'ds_fallback',
  autoFailover: 'ds_auto_failover',
  supabaseUrl: 'ds_supabase_url',
  serviceKey: 'ds_supabase_service_key',
  accessToken: 'ds_supabase_access_token',
  projectRef: 'ds_supabase_project_ref',
  sqlDatabase: 'ds_sql_database',
  sqlSchema: 'ds_sql_schema',
  tablePrefix: 'ds_sql_table_prefix',
  tableNames: 'ds_table_names',
  migratedTables: 'ds_migrated_tables',
  failoverAt: 'ds_failover_at',
  failoverReason: 'ds_failover_reason',
} as const;

export const SECRET_KEYS = new Set<string>([DS_KEYS.serviceKey, DS_KEYS.accessToken]);

/** 可按表迁移的表清单；CSV 固定列只覆盖前两张 */
export const DS_TABLES = ['users', 'subdomains', 'settings'] as const;
export type DsTable = typeof DS_TABLES[number];
export const CSV_KINDS: CsvKind[] = ['users', 'subdomains'];

export const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

/** 备份 CSV 中的数值列（逐列对齐 schema.sql 的 INTEGER / TEXT，不靠后缀猜）。
 *  站长要求「你不要写错」：DDL 生成与 CSV 汇入共用这一份清单，避免
 *  reviewed_by（INTEGER）被当成 text、showcase_title（TEXT）被当成数字。 */
export const NUMERIC_BACKUP_COLS = new Set([
  'id', 'quota', 'created_at', 'last_login_at',
  'user_id', 'expires_at', 'renewed_at', 'perpetual', 'updated_at',
  'reviewed_at', 'reviewed_by', 'apply_cost', 'ai_attempts', 'showcase',
]);
const TABLE_PREFIX_RE = /^[a-z_][a-z0-9_]{0,30}$/;
const REF_RE = /^[a-z0-9]{20}$/;

export type TableNameOverrides = Partial<Record<DsTable, string>>;
export type StoreConfig = {
  active: Backend;
  fallback: Fallback;
  autoFailover: boolean;
  supabaseUrl: string;
  serviceKey: string;
  accessToken: string;
  projectRef: string;
  sqlDatabase: string;      /* 「SQL 库名」：Supabase 项目里的数据库名 */
  sqlSchema: string;        /* schema（PostgREST profile） */
  tablePrefix: string;      /* 表前缀，允许同一库里并存多个站点 */
  tableNames: TableNameOverrides; /* CSV 上传自动建表时的实际表名覆盖 */
  migratedTables: DsTable[];
  failoverAt: number;
  failoverReason: string;
};

export const DEFAULT_CONFIG: StoreConfig = {
  active: 'd1', fallback: 'supabase', autoFailover: false,
  supabaseUrl: '', serviceKey: '', accessToken: '', projectRef: '',
  sqlDatabase: 'postgres', sqlSchema: 'public', tablePrefix: '', tableNames: {},
  migratedTables: [], failoverAt: 0, failoverReason: '',
};

/** 后台 GET 的脱敏形状：只回「是否已配置」，永不回传凭据真值 */
export function maskedConfig(cfg: StoreConfig): Record<string, unknown> {
  return {
    active: cfg.active, fallback: cfg.fallback, autoFailover: cfg.autoFailover,
    supabaseUrl: cfg.supabaseUrl, projectRef: cfg.projectRef,
    sqlDatabase: cfg.sqlDatabase, sqlSchema: cfg.sqlSchema, tablePrefix: cfg.tablePrefix,
    tableNames: cfg.tableNames,
    migratedTables: cfg.migratedTables,
    failoverAt: cfg.failoverAt, failoverReason: cfg.failoverReason,
    serviceKeyConfigured: !!cfg.serviceKey, accessTokenConfigured: !!cfg.accessToken,
    d1Configured: true,
    dialect: { d1: 'SQLite (Cloudflare D1)', supabase: 'PostgreSQL (Supabase)' },
  };
}

const num = (v: unknown, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : d;
};

/** 从 settings 表读配置；不走环境变量。缺失项用 DEFAULT_CONFIG 补齐。 */
export async function loadStoreConfig(env: any): Promise<StoreConfig> {
  const get = async (k: string) => String((await readSetting(env, k)) ?? '');
  const active = await get(DS_KEYS.active);
  const fallback = await get(DS_KEYS.fallback);
  let migrated: DsTable[] = [];
  try {
    const raw = JSON.parse(await get(DS_KEYS.migratedTables) || '[]');
    if (Array.isArray(raw)) migrated = raw.filter((x): x is DsTable => (DS_TABLES as readonly string[]).includes(String(x)));
  } catch { /* 脏配置按空清单处理，绝不因此让站点挂掉 */ }
  let tableNames: TableNameOverrides = {};
  try {
    const raw = JSON.parse(await get(DS_KEYS.tableNames) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const k of ['users', 'subdomains', 'settings'] as const) {
        const v = String((raw as any)[k] ?? '').trim();
        if (v && IDENT_RE.test(v)) tableNames[k] = v;
      }
    }
  } catch { /* 脏覆盖按空处理，绝不因此让站点挂掉 */ }
  return {
    active: active === 'supabase' ? 'supabase' : 'd1',
    fallback: fallback === 'd1' || fallback === 'none' ? fallback : 'supabase',
    autoFailover: /^(1|true|on)$/i.test(await get(DS_KEYS.autoFailover)),
    supabaseUrl: (await get(DS_KEYS.supabaseUrl)).replace(/\/+$/, ''),
    serviceKey: await get(DS_KEYS.serviceKey),
    accessToken: await get(DS_KEYS.accessToken),
    projectRef: await get(DS_KEYS.projectRef),
    sqlDatabase: await get(DS_KEYS.sqlDatabase) || DEFAULT_CONFIG.sqlDatabase,
    sqlSchema: await get(DS_KEYS.sqlSchema) || DEFAULT_CONFIG.sqlSchema,
    tablePrefix: await get(DS_KEYS.tablePrefix),
    tableNames,
    migratedTables: migrated,
    failoverAt: num(await get(DS_KEYS.failoverAt), 0),
    failoverReason: await get(DS_KEYS.failoverReason),
  };
}

/** 后台表单 → 配置。密钥字段留空 = 保持原值（不覆盖、不清空）。 */
export async function saveStoreConfig(env: any, body: any, current: StoreConfig): Promise<{ cfg: StoreConfig; error?: string }> {
  const patch: Record<string, string> = {};
  const set = (k: string, v: unknown) => { if (v !== undefined && v !== null) patch[k] = String(v); };

  const active = String(body.active ?? current.active);
  if (!['d1', 'supabase'].includes(active)) return { cfg: current, error: '主数据源只能是 d1 或 supabase' };
  set(DS_KEYS.active, active);

  const fallback = String(body.fallback ?? current.fallback);
  if (!['d1', 'supabase', 'none'].includes(fallback)) return { cfg: current, error: '备用源只能是 supabase / d1 / none' };
  set(DS_KEYS.fallback, fallback);
  set(DS_KEYS.autoFailover, body.autoFailover ? '1' : '0');

  const url = String(body.supabaseUrl ?? current.supabaseUrl).trim().replace(/\/+$/, '');
  if (url && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(url)) return { cfg: current, error: 'Supabase URL 必须是 https 域名' };
  set(DS_KEYS.supabaseUrl, url);

  const ref = String(body.projectRef ?? current.projectRef).trim();
  if (ref && !REF_RE.test(ref)) return { cfg: current, error: 'Project Ref 应为 20 位小写字母数字' };
  set(DS_KEYS.projectRef, ref);

  /* 「SQL 库名」严格校验：只允许 SQL 标识符，生成 DDL / REST profile 都用它 */
  const db = String(body.sqlDatabase ?? current.sqlDatabase).trim();
  const schema = String(body.sqlSchema ?? current.sqlSchema).trim();
  const prefix = String(body.tablePrefix ?? current.tablePrefix).trim();
  if (!IDENT_RE.test(db)) return { cfg: current, error: 'SQL 库名不合法（小写字母/数字/下划线，字母或下划线开头，≤63 字符）' };
  if (!IDENT_RE.test(schema)) return { cfg: current, error: 'Schema 名不合法' };
  if (prefix && !TABLE_PREFIX_RE.test(prefix)) return { cfg: current, error: '表前缀不合法（≤31 字符）' };
  set(DS_KEYS.sqlDatabase, db);
  set(DS_KEYS.sqlSchema, schema);
  set(DS_KEYS.tablePrefix, prefix);

  /* 密钥：非空才写；传 'clear' 显式清空 */
  for (const [field, key] of [['serviceKey', DS_KEYS.serviceKey], ['accessToken', DS_KEYS.accessToken]] as const) {
    const v = body[field];
    if (v === undefined || v === null || v === '') continue;
    const s = String(v);
    if (s === 'clear') patch[key] = '';
    else if (s.length > 4096) return { cfg: current, error: `${field} 过长` };
    else patch[key] = s;
  }

  /* Z.135.2 · Supabase Table Editor 上传 CSV 自动建表时，表名由站长在上传框里
     决定（截图里叫 noxc），未必是 users/subdomains。允许显式覆盖，绝不猜。 */
  if (body.tableNames !== undefined) {
    const raw = body.tableNames;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { cfg: current, error: '表名覆盖格式不合法' };
    const next: TableNameOverrides = {};
    for (const k of ['users', 'subdomains', 'settings'] as const) {
      const v = String((raw as any)[k] ?? '').trim();
      if (!v) continue;
      if (!IDENT_RE.test(v)) return { cfg: current, error: `表名覆盖 ${k} 不合法（小写字母/数字/下划线）` };
      next[k] = v;
    }
    set(DS_KEYS.tableNames, JSON.stringify(next));
  }

  if (body.migratedTables !== undefined) {
    const arr = Array.isArray(body.migratedTables) ? body.migratedTables : [];
    const ok = arr.every((x: unknown) => (DS_TABLES as readonly string[]).includes(String(x)));
    if (!ok) return { cfg: current, error: '迁移表清单含未知表' };
    set(DS_KEYS.migratedTables, JSON.stringify([...new Set(arr.map(String))]));
  }

  for (const [k, v] of Object.entries(patch)) {
    await env.DB.prepare(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(k, v).run();
  }
  invalidateSettings();
  return { cfg: await loadStoreConfig(env) };
}

/** 表名带前缀（唯一来源，DDL / REST / 导入导出都从这里取） */
export function physicalTable(cfg: StoreConfig, table: string): string {
  /* 覆盖优先于前缀：CSV 上传建出来的表已经有名字，不能给它再加前缀 */
  const override = cfg.tableNames?.[table as DsTable];
  return override || `${cfg.tablePrefix}${table}`;
}
/** 期望列与类型：自检 / 建库 SQL / CSV 汇入共用的单一真源 */
export const EXPECTED_TABLE_COLS: Record<DsTable, { name: string; type: 'bigint' | 'text' }[]> = {
  users: USERS_COLS.map((c) => ({ name: c, type: NUMERIC_BACKUP_COLS.has(c) ? 'bigint' : 'text' })),
  subdomains: SUBDOMAINS_COLS.filter((c) => c !== 'owner_email')
    .map((c) => ({ name: c, type: NUMERIC_BACKUP_COLS.has(c) ? 'bigint' : 'text' })),
  settings: [{ name: 'key', type: 'text' }, { name: 'value', type: 'text' }],
};
/** 自检要盯的键：主键 / 唯一索引 / RLS */
export const TABLE_KEYS: Record<DsTable, { pk: string; unique: string[] }> = {
  users: { pk: 'id', unique: ['email'] },
  subdomains: { pk: 'id', unique: ['fqdn'] },
  settings: { pk: 'key', unique: [] },
};
export function qualifiedTable(cfg: StoreConfig, table: string): string {
  return `"${cfg.sqlSchema}"."${physicalTable(cfg, table)}"`;
}

/** CSV 契约：回答站长「csv 那些我不知道兼不兼容」。
 *  两边共用 backupFormat 的固定列与编码，CSV 不含方言类型，故可互导。 */
export const CSV_CONTRACT = {
  encoding: 'UTF-8 with BOM, CRLF (RFC 4180)',
  quoting: '含逗号/引号/换行的单元格用双引号包裹，内部 " 写成 ""',
  formulaGuard: '以 = + - @ 或制表符开头的单元格前置单引号，导入精确还原',
  nulls: 'NULL 与空串都导出为空，导入按列类型解析（csvNum 只接受有限数字）',
  columns: { users: USERS_COLS, subdomains: SUBDOMAINS_COLS },
  dialectNeutral: true,
  note: 'D1 是 SQLite、Supabase 是 PostgreSQL；CSV 本身不含 SQL 方言类型，' +
    '因此同一份导出物可汇入任意一边。类型映射只在建库 DDL 里发生：' +
    'INTEGER→bigint、TEXT→text、时间列统一 bigint 存 epoch ms，避免时区与方言差异。',
};

/** 按填写的 SQL 库名生成建库 SQL：只生成、不自动执行，供 Supabase SQL Editor 跑一次。
 *  「你不要写错」——库名/schema/前缀全从配置派生，标识符已严格校验。 */
export function buildSchemaSql(cfg: StoreConfig): string {
  const q = (t: string) => qualifiedTable(cfg, t);
  const cols: Record<string, string> = {};
  for (const [kind, list] of Object.entries(COLS)) {
    cols[kind] = (list as readonly string[])
      .filter((c) => c !== 'owner_email')
      .map((c) => `  "${c}" ${NUMERIC_BACKUP_COLS.has(c) ? 'bigint' : 'text'}`)
      .join(',\n');
  }
  return `-- Noxc 数据存储 · Supabase 建库脚本
-- SQL 库名: ${cfg.sqlDatabase}    schema: ${cfg.sqlSchema}    表前缀: ${cfg.tablePrefix || '(无)'}
-- 由后台「数据存储 → 生成建库 SQL」按所填库名生成；在 Supabase SQL Editor 执行一次即可。
-- 只建结构与索引，不动任何现有数据；可重复执行。
CREATE SCHEMA IF NOT EXISTS "${cfg.sqlSchema}";

CREATE TABLE IF NOT EXISTS ${q('users')} (
${cols.users},
  PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "${physicalTable(cfg, 'users')}_email_uq"
  ON ${q('users')} ("email");

CREATE TABLE IF NOT EXISTS ${q('subdomains')} (
${cols.subdomains},
  PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "${physicalTable(cfg, 'subdomains')}_fqdn_uq"
  ON ${q('subdomains')} ("fqdn");
CREATE INDEX IF NOT EXISTS "${physicalTable(cfg, 'subdomains')}_user_idx"
  ON ${q('subdomains')} ("user_id");

CREATE TABLE IF NOT EXISTS ${q('settings')} (
  "key" text PRIMARY KEY,
  "value" text NOT NULL DEFAULT ''
);

-- RLS：Table Editor 建的表会自动开，SQL Editor 建的必须自己开（Supabase 官方要求）。
-- public schema 的表会经 Data API 暴露；不启用 RLS 时持有 anon / publishable key
-- 的人可读写全表。本站后端用 service_role key / Management API SQL 通道，
-- 两者都绕过 RLS，所以**不要**再给 anon / authenticated 加 policy。
ALTER TABLE ${q('users')} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${q('subdomains')} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${q('settings')} ENABLE ROW LEVEL SECURITY;
`;
}

/** 探测结果（不回传任何凭据） */
export type Probe = {
  backend: Backend; ok: boolean; latencyMs: number;
  dialect: string; sqlDatabase: string; message: string;
};

/** D1 探针：真的执行一次 SELECT 1，失败即视为主源故障 */
export async function probeD1(env: any, cfg: StoreConfig): Promise<Probe> {
  const t0 = Date.now();
  try {
    const r: any = await env.DB.prepare('SELECT 1 AS ok').first();
    if (!r || Number(r.ok) !== 1) throw new Error('探针返回异常');
    return { backend: 'd1', ok: true, latencyMs: Date.now() - t0,
      dialect: 'SQLite (Cloudflare D1)', sqlDatabase: 'D1 binding', message: 'D1 可读' };
  } catch (e: any) {
    return { backend: 'd1', ok: false, latencyMs: Date.now() - t0,
      dialect: 'SQLite (Cloudflare D1)', sqlDatabase: 'D1 binding',
      message: `D1 不可读：${String(e?.message || e).slice(0, 160)}` };
  }
}

/** Supabase 探针：PostgREST 根 + 带 schema profile 的轻量请求 */
export async function probeSupabase(_env: any, cfg: StoreConfig): Promise<Probe> {
  const t0 = Date.now();
  const base = { dialect: 'PostgreSQL (Supabase)', sqlDatabase: cfg.sqlDatabase };
  const miss = (m: string): Probe => ({ backend: 'supabase', ok: false, latencyMs: Date.now() - t0, ...base, message: m });
  if (!cfg.supabaseUrl) return miss('未填 Supabase URL');
  if (!cfg.serviceKey && !cfg.accessToken) return miss('未填 service_role key 或 access token');
  try {
    const headers: Record<string, string> = { 'Accept-Profile': cfg.sqlSchema };
    if (cfg.serviceKey) { headers.apikey = cfg.serviceKey; headers.Authorization = 'Bearer ' + cfg.serviceKey; }
    const res = await fetch(cfg.supabaseUrl + '/rest/v1/', { headers, signal: AbortSignal.timeout(8000) });
    if (res.status === 401 || res.status === 403) return miss(`PostgREST 拒绝凭据（HTTP ${res.status}）`);
    if (!res.ok && res.status >= 500) return miss(`PostgREST 不可用（HTTP ${res.status}）`);
    /* Management API 只在给了 access token + ref 时探测，失败不影响 PostgREST 判定 */
    let mgmt = '';
    if (cfg.accessToken && cfg.projectRef) {
      try {
        const m = await fetch(
          `https://api.supabase.com/v1/projects/${cfg.projectRef}/database/query`,
          { method: 'POST', headers: { Authorization: 'Bearer ' + cfg.accessToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: 'SELECT 1 AS ok' }), signal: AbortSignal.timeout(8000) },
        );
        mgmt = m.ok ? ' · SQL 通道就绪' : ` · SQL 通道 HTTP ${m.status}`;
      } catch { mgmt = ' · SQL 通道不可达'; }
    }
    return { backend: 'supabase', ok: true, latencyMs: Date.now() - t0, ...base,
      message: `PostgREST 可达（HTTP ${res.status}）${mgmt}` };
  } catch (e: any) {
    return miss('连接失败：' + String(e?.message || e).slice(0, 160));
  }
}

/* 自动故障切换的探测节流：同一 isolate 30 秒内最多一次，避免每请求打两边 */
let lastProbeAt = 0;
export function __resetFailoverThrottleForTest(): void { lastProbeAt = 0; }

/**
 * D1 坏了就切到 Supabase：
 *   条件 = active=d1 + autoFailover 开启 + fallback=supabase + Supabase 已配置
 *          + D1 真探针失败 + Supabase 真探针成功。
 *   动作 = 写 ds_active=supabase、记录切换时间与原因、失效配置缓存、返回给调用方记审计。
 *   两个源的配置都保留，随时可一键切回；不删除、不改写任何业务数据。
 */
export async function maybeAutoFailover(env: any): Promise<{
  switched: boolean; from: Backend; to: Backend; reason: string;
} | null> {
  const cfg = await loadStoreConfig(env);
  if (cfg.active !== 'd1' || !cfg.autoFailover || cfg.fallback !== 'supabase') return null;
  if (!cfg.supabaseUrl || (!cfg.serviceKey && !cfg.accessToken)) return null;
  if (Date.now() - lastProbeAt < 30_000) return null;
  lastProbeAt = Date.now();
  const d1 = await probeD1(env, cfg);
  if (d1.ok) return null;
  const sb = await probeSupabase(env, cfg);
  if (!sb.ok) return null;   /* 两边都不健康：不切，避免切过去更糟 */
  const reason = `${d1.message} · ${sb.message}`.slice(0, 500);
  await env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(DS_KEYS.active, 'supabase').run();
  await env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(DS_KEYS.failoverAt, String(Date.now())).run();
  await env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(DS_KEYS.failoverReason, reason).run();
  invalidateSettings();
  return { switched: true, from: 'd1', to: 'supabase', reason };
}
