/**
 * Z.135 · 后台「数据存储」页的服务端（仅管理员）
 *
 * 端点（全部挂在 /api/admin/datastore，受 /api/admin/* 的 requireAuth + requireAdmin）：
 *   GET  /                    配置（脱敏）/ CSV 契约 / 表清单 / 迁移进度
 *   POST /config              后台表单保存（凭据与 SQL 库名写 settings，不进环境变量）
 *   POST /test               真跑单源连通性探针
 *   GET  /health              两源健康（低频，不进轮询）
 *   POST /failover            手动切换主源（两个源配置都保留）
 *   GET  /inspect             只读表结构诊断 + 生成对齐 SQL（CSV 上传自动建表用）
 *   GET  /sql                 按所填 SQL 库名生成建库 SQL，只生成不执行
 *   GET  /export              CSV 汇出（source=d1|supabase，kind=users|subdomains）
 *   POST /import              CSV 汇入（target=d1|supabase，支持 dryRun / merge / replace）
 *   POST /sync                一键把 D1 三张表复制到 Supabase（不切主源、不勾迁移）
 *
 * 安全：管理员二次校验、固定列白名单、所有 SQL 参数化（D1）或严格字面量
 * 转义（Supabase）、行数与文本上限、状态/邮箱/域名逐个校验。
 * CSV 编码与 backupFormat 完全一致，故与原有「数据备份」页的导出物互通。
 */
import { Hono } from 'hono';
import { ok, fail, audit } from '../lib/util.js';
import {
  loadStoreConfig, saveStoreConfig, maskedConfig, buildSchemaSql,
  probeD1, probeSupabase, CSV_CONTRACT, CSV_KINDS, DS_TABLES,
  qualifiedTable, physicalTable, NUMERIC_BACKUP_COLS, type StoreConfig, type CsvKind, type Backend,
} from '../lib/dataStore.js';
import { createSupabaseDb, SqlTranslationError } from '../lib/supabaseDb.js';
import { describeSupabaseSchema, analyzeSchema } from '../lib/datastoreInspect.js';
import {
  COLS, USERS_COLS, SUBDOMAINS_COLS, toCsv, csvToObjects, csvNum,
  EMAIL_RE, FQDN_RE, USER_ROLES, USER_STATUSES, SUB_STATUSES, rootOfFqdn,
} from '../lib/backupFormat.js';

const app = new Hono();
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_ROWS = 20_000;
const isKind = (v: unknown): v is CsvKind => CSV_KINDS.includes(v as CsvKind);
const isBackend = (v: unknown): v is Backend => v === 'd1' || v === 'supabase';

function requireAdmin(c: any): boolean {
  const u = c.get('user');
  return !!u && u.role === 'admin' && u.status !== 'banned';
}
const ask = (c: any) => c.get('user')?.id;
const csvFilename = (kind: CsvKind, source: Backend) =>
  `noxc-${kind}-${source}-${new Date().toISOString().slice(0, 10)}.csv`;

function download(c: any, body: string, name: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** 目标库：CSV 汇出汇入显式指定，不受 active 影响 —— 两个源可以自由对倒 */
function dbOf(env: any, cfg: StoreConfig, source: Backend): any {
  return source === 'supabase' ? createSupabaseDb(cfg) : env.DB;
}
function userTable(cfg: StoreConfig, source: Backend): string {
  return source === 'supabase' ? qualifiedTable(cfg, 'users') : 'users';
}
function subTable(cfg: StoreConfig, source: Backend): string {
  return source === 'supabase' ? qualifiedTable(cfg, 'subdomains') : 'subdomains';
}

/* ───────────────────────── 配置 / 探针 / 切换 ───────────────────────── */

app.get('/', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const cfg = await loadStoreConfig(c.env);
  return ok(c, {
    config: maskedConfig(cfg), csvContract: CSV_CONTRACT,
    kinds: CSV_KINDS, tables: DS_TABLES,
    note: '凭据与 SQL 库名全部存后台 settings，不从环境变量读取；两个源始终并存，切换不删除另一边配置。',
  });
});

app.post('/config', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const body = await c.req.json().catch(() => ({}));
  const cur = await loadStoreConfig(c.env);
  const { cfg, error } = await saveStoreConfig(c.env, body, cur);
  if (error) return fail(c, error, 400);
  await audit(c, ask(c), 'datastore.config', `${cfg.active}/${cfg.sqlDatabase}`,
    `后台保存数据存储配置 · 库名 ${cfg.sqlDatabase} · schema ${cfg.sqlSchema} · 已迁移 ${cfg.migratedTables.join(',') || '无'}`);
  return ok(c, { config: maskedConfig(cfg) });
});

app.post('/test', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const body = await c.req.json().catch(() => ({}));
  const backend = String(body.backend || 'supabase');
  if (!isBackend(backend)) return fail(c, '不支持的数据源', 400);
  const cfg = await loadStoreConfig(c.env);
  const probe = backend === 'd1' ? await probeD1(c.env, cfg) : await probeSupabase(c.env, cfg);
  await audit(c, ask(c), 'datastore.test', backend, `${probe.ok ? '通过' : '失败'} · ${probe.message}`);
  return ok(c, { probe });
});

app.get('/health', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const cfg = await loadStoreConfig(c.env);
  const [d1, supabase] = await Promise.all([probeD1(c.env, cfg), probeSupabase(c.env, cfg)]);
  return ok(c, { active: cfg.active, fallback: cfg.fallback, autoFailover: cfg.autoFailover,
    migratedTables: cfg.migratedTables, probes: [d1, supabase],
    readyForFailover: !!cfg.autoFailover && cfg.fallback === 'supabase' && supabase.ok,
    note: '这是低频手动探测，不会自动进入页面轮询。' });
});

/** 手动切换：两个源配置都在，只改 active 标记；可随时切回 */
app.post('/failover', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const body = await c.req.json().catch(() => ({}));
  const to = String(body.backend || '');
  if (!isBackend(to)) return fail(c, '目标数据源只能是 d1 或 supabase', 400);
  const cfg = await loadStoreConfig(c.env);
  if (to === cfg.active) return fail(c, `当前主源已经是 ${to}`, 400);
  const probe = to === 'd1' ? await probeD1(c.env, cfg) : await probeSupabase(c.env, cfg);
  if (!probe.ok) return fail(c, `目标源健康检查未通过，拒绝切换：${probe.message}`, 409);
  const { cfg: next } = await saveStoreConfig(c.env, { active: to, failoverAt: undefined }, cfg);
  await c.env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind('ds_failover_reason', `手动切换 ${cfg.active} → ${to} · ${probe.message}`.slice(0, 500)).run();
  await c.env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind('ds_failover_at', String(Date.now())).run();
  await audit(c, ask(c), 'datastore.failover', to, `${cfg.active} → ${to} · ${probe.message}`);
  return ok(c, { config: maskedConfig(next), probe });
});

/** Z.135.2 · 只读诊断：Table Editor 上传 CSV 自动建表后的结构对齐检查。
 *  只查系统表，不执行任何 DDL；fixSql 交给站长手动粘进 SQL Editor。 */
app.get('/inspect', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const cfg = await loadStoreConfig(c.env);
  let report: any;
  try {
    report = analyzeSchema(cfg, await describeSupabaseSchema(cfg));
  } catch (e: any) {
    await audit(c, ask(c), 'datastore.inspect', cfg.sqlDatabase, `失败 · ${String(e?.message || e).slice(0, 160)}`);
    return fail(c, `表结构检查失败：${String(e?.message || e).slice(0, 200)}`, 400);
  }
  await audit(c, ask(c), 'datastore.inspect', cfg.sqlDatabase,
    `${report.aligned ? '已对齐' : '有差异'} · ${report.tables.map((x: any) => x.physical + ':' + x.issues.filter((i: any) => i.level === 'error').length).join(' ')}`);
  return ok(c, report);
});

/** 只生成，不自动执行：库名 / schema / 前缀均来自后台配置 */
app.get('/sql', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const cfg = await loadStoreConfig(c.env);
  const sql = buildSchemaSql(cfg);
  await audit(c, ask(c), 'datastore.sql', cfg.sqlDatabase, '生成建库 SQL（未执行）');
  return new Response(sql, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="noxc-${cfg.sqlDatabase}-schema.sql"`,
      'Cache-Control': 'no-store, private' },
  });
});

/** Z.136 · 一键复制：D1 全量 → Supabase，不用下载、不用上传、不用填表名。
 *
 *  站长说「数据备份那里迁移数据很麻烦」：原来要分三次下载 CSV/JSON、三次上传、
 *  还要跑建库 SQL 与对齐脚本。这里把整条链路收成一个按钮。
 *
 *  严格守住「慢慢迁移、两个并存」：只往 Supabase 写副本，
 *  **不改 active、不改 migratedTables、不删 D1 任何一行**。
 *  顺序 users → subdomains → settings：id 原样复制，子域名的 user_id 不需要重映射。
 *  merge 口径（ON CONFLICT DO NOTHING），重复执行安全。
 */
app.post('/sync', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const body: any = await c.req.json().catch(() => ({}));
  const dryRun = body?.dryRun === true;
  const cfg = await loadStoreConfig(c.env);
  const probe = await probeSupabase(c.env, cfg);
  if (!probe.ok) return fail(c, `Supabase 未就绪，拒绝复制：${probe.message}`, 409);

  const sb = createSupabaseDb(cfg);
  const q = (s: string) => `"${s}"`;
  const plan: { table: string; cols: string[]; pk: string }[] = [
    { table: 'users', cols: USERS_COLS.filter((x) => x !== 'owner_email'), pk: 'id' },
    { table: 'subdomains', cols: SUBDOMAINS_COLS.filter((x) => x !== 'owner_email'), pk: 'id' },
    { table: 'settings', cols: ['key', 'value'], pk: 'key' },
  ];
  const tables: { table: string; physical: string; total: number; insert: number; skip: number }[] = [];
  try {
    for (const p of plan) {
      const physical = physicalTable(cfg, p.table);
      const target = qualifiedTable(cfg, p.table);
      const src: any = await c.env.DB.prepare(
        `SELECT ${p.cols.map((k) => q(k)).join(',')} FROM ${p.table} ORDER BY ${q(p.pk)} ASC`).all();
      const rows: any[] = src?.results || [];
      const got: any = await sb.prepare(
        `SELECT ${q(p.pk)} AS ds_pk FROM ${target}`).all();
      const existing = new Set<string>((got?.results || []).map((x: any) => String(x.ds_pk)));
      const fresh: any[] = [];
      let skip = 0;
      for (const r of rows) {
        const key = String(r[p.pk] ?? '');
        if (!key || existing.has(key)) { skip++; continue; }
        existing.add(key); fresh.push(r);
      }
      if (!dryRun && fresh.length) {
        const holders = `(${p.cols.map(() => '?').join(',')})`;
        for (let i = 0; i < fresh.length; i += 50) {
          const batch = fresh.slice(i, i + 50);
          const stmt = `INSERT INTO ${target} (${p.cols.map(q).join(',')}) VALUES ${batch.map(() => holders).join(',')} ON CONFLICT DO NOTHING`;
          await sb.prepare(stmt).bind(...batch.flatMap((v: any) => p.cols.map((k) => v[k] ?? null))).run();
        }
      }
      tables.push({ table: p.table, physical, total: rows.length, insert: fresh.length, skip });
    }
  } catch (e: any) {
    const m = String(e?.message || e);
    const hint = /does not exist|relation|undefined_table|42P01|no such table/i.test(m)
      ? '（目标表不存在：先在「慢慢迁移」下载建库 SQL 到 Supabase SQL Editor 跑一次，或上传 CSV 后点「检查表结构」）' : '';
    return fail(c, `复制中断：${m.slice(0, 180)}${hint}`, 502);
  }
  const sum = tables.reduce((a, x) => ({ total: a.total + x.total, insert: a.insert + x.insert, skip: a.skip + x.skip }), { total: 0, insert: 0, skip: 0 });
  await audit(c, ask(c), 'datastore.sync', cfg.sqlDatabase,
    `${dryRun ? '预览' : '执行'} · 共${sum.total} 待复制${sum.insert} 已有${sum.skip} · 未切主源未勾迁移`);
  return ok(c, {
    dryRun, tables, ...sum,
    active: cfg.active, migratedTables: cfg.migratedTables,
    hint: dryRun
      ? '这是预览，尚未写入 Supabase。确认数字后点「开始复制」。'
      : '已把 D1 的 users / subdomains / settings 复制到 Supabase。主数据源与「已迁移」勾选都没动，两个源仍然并存；确认无误后再去「慢慢迁移」按表勾选。',
  });
});

/* ───────────────────────── CSV 汇出 ───────────────────────── */

app.get('/export', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const kind = String(c.req.query('kind') || '');
  const source = String(c.req.query('source') || '');
  if (!isKind(kind)) return fail(c, '不支持的 CSV 类型（users / subdomains）', 400);
  if (!isBackend(source)) return fail(c, '不支持的来源（d1 / supabase）', 400);
  const cfg = await loadStoreConfig(c.env);
  try {
    const db = dbOf(c.env, cfg, source);
    let rows: any[] = [];
    if (kind === 'users') {
      const cols = USERS_COLS.join(',');
      const r: any = await db.prepare(`SELECT ${cols} FROM ${userTable(cfg, source)} ORDER BY id ASC`).all();
      rows = r.results || [];
    } else {
      const cols = SUBDOMAINS_COLS.filter((k) => k !== 'owner_email');
      if (source === 'd1') {
        const r: any = await db.prepare(
          `SELECT ${cols.map((k) => 's.' + k).join(',')}, u.email AS owner_email
           FROM subdomains s LEFT JOIN users u ON u.id = s.user_id ORDER BY s.id ASC`).all();
        rows = r.results || [];
      } else {
        const r: any = await db.prepare(
          `SELECT ${cols.map((k) => '"' + k + '"').join(',')} FROM ${subTable(cfg, source)} ORDER BY "id" ASC`).all();
        rows = (r.results || []).map((x: any) => ({ ...x, owner_email: '' }));
      }
    }
    await audit(c, ask(c), 'datastore.export', `${source}/${kind}`, `${rows.length} 行 CSV`);
    return download(c, toCsv(COLS[kind], rows), csvFilename(kind, source));
  } catch (e: any) {
    return fail(c, `汇出失败：${String(e?.message || e).slice(0, 200)}`, 502);
  }
});

/* ───────────────────────── CSV 汇入 ───────────────────────── */

type Counters = { total: number; insert: number; update: number; skip: number;
  skipped: Array<{ row: number; reason: string }>; warnings: string[] };

const newCounters = (): Counters => ({ total: 0, insert: 0, update: 0, skip: 0, skipped: [], warnings: [] });
function skipRow(r: Counters, row: number, reason: string) {
  r.skip++;
  if (r.skipped.length < 30) r.skipped.push({ row, reason });
}

/** 把 CSV 的一行归一成「列名 → 值」，文本/数字/枚举逐列校验 */
function normalizeRow(kind: CsvKind, o: Record<string, string>): { vals: Record<string, unknown> | null; reason: string } {
  if (kind === 'users') {
    const email = String(o.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return { vals: null, reason: '邮箱格式不正确' };
    if (!String(o.password_hash || '').trim()) return { vals: null, reason: '缺少密码哈希' };
    const vals: Record<string, unknown> = {};
    for (const k of USERS_COLS) {
      const raw = o[k] ?? '';
      if (NUMERIC_BACKUP_COLS.has(k)) vals[k] = csvNum(raw);
      else if (k === 'role') vals[k] = USER_ROLES.has(raw) ? raw : 'user';
      else if (k === 'status') vals[k] = USER_STATUSES.has(raw) ? raw : 'active';
      else vals[k] = String(raw).slice(0, k === 'password_hash' ? 500 : 300);
    }
    vals.email = email;
    vals.quota = vals.quota ?? 5;
    vals.created_at = vals.created_at ?? Date.now();
    return { vals, reason: '' };
  }
  const fqdn = String(o.fqdn || '').trim().toLowerCase();
  if (!FQDN_RE.test(fqdn)) return { vals: null, reason: '域名格式不正确' };
  const vals: Record<string, unknown> = {};
  for (const k of SUBDOMAINS_COLS) {
    if (k === 'owner_email') continue;
    const raw = o[k] ?? '';
    if (NUMERIC_BACKUP_COLS.has(k)) vals[k] = csvNum(raw);
    else if (k === 'status') vals[k] = SUB_STATUSES.has(raw) ? raw : 'pending';
    else vals[k] = String(raw).slice(0, 600);
  }
  vals.fqdn = fqdn;
  vals.label = vals.label || fqdn.split('.')[0];
  vals.root_domain = vals.root_domain || rootOfFqdn(fqdn);
  vals.status = SUB_STATUSES.has(String(o.status || '')) ? o.status : 'approved';
  return { vals, reason: '' };
}

async function importCsv(c: any, cfg: StoreConfig, kind: CsvKind, target: Backend,
  data: string, dryRun: boolean, mode: 'merge' | 'replace'): Promise<Counters> {
  const r = newCounters();
  if (data.length > MAX_TEXT) throw new Error(`文本超过 ${MAX_TEXT / 1024 / 1024}MB 上限`);
  const parsed = csvToObjects(data, COLS[kind]);
  if (parsed.error) throw new Error(parsed.error);
  if (parsed.items.length > MAX_ROWS) throw new Error(`行数超过上限 ${MAX_ROWS}`);
  r.total = parsed.items.length;
  const db = dbOf(c.env, cfg, target);
  const table = kind === 'users' ? userTable(cfg, target) : subTable(cfg, target);
  const cols = (kind === 'users' ? USERS_COLS : SUBDOMAINS_COLS)
    .filter((k) => k !== 'owner_email') as string[];
  const pk = kind === 'users' ? 'email' : 'fqdn';
  const q = (s: string) => target === 'supabase' ? `"${s}"` : s;

  /* Z.135.3 · 开跑前批量预取两张索引表，循环内零读请求。
     旧逻辑每行「查 owner_email + 查是否已存在」两次 SELECT，1185 行 = 2370 次
     Management API 请求，必然撞 429 限流；且每条找不到 owner 都单独 warning，
     返回上千条把结果区刷屏。这里改成内存索引 + 聚合提示。 */
  const owners = new Map<string, number>();
  if (kind === 'subdomains') {
    const got: any = await db.prepare(
      `SELECT ${q('email')}, ${q('id')} FROM ${userTable(cfg, target)}`).all();
    for (const x of (got?.results || [])) {
      const em = String(x.email ?? '').trim().toLowerCase();
      if (em && x.id != null) owners.set(em, Number(x.id));
    }
  }
  const existing = new Set<string>();
  {
    const got: any = await db.prepare(`SELECT ${q(pk)} AS ds_pk FROM ${table}`).all();
    for (const x of (got?.results || [])) if (x.ds_pk != null) existing.add(String(x.ds_pk));
  }

  const missingOwner: number[] = [];
  let inserts: Record<string, unknown>[] = [];
  const pushWarning = (s: string) => { if (r.warnings.length < 20) r.warnings.push(s); };
  const flush = async () => {
    if (!inserts.length || dryRun) { inserts = []; return; }
    const use = cols;
    const holders = `(${use.map(() => '?').join(',')})`;
    const stmt = target === 'd1'
      ? `INSERT OR IGNORE INTO ${table} (${use.join(',')}) VALUES ${inserts.map(() => holders).join(',')}`
      : `INSERT INTO ${table} (${use.map(q).join(',')}) VALUES ${inserts.map(() => holders).join(',')} ON CONFLICT DO NOTHING`;
    await db.prepare(stmt).bind(...inserts.flatMap((v) => use.map((k) => v[k] ?? null))).run();
    inserts = [];
  };

  for (const [i, o] of parsed.items.entries()) {
    const row = i + 2;
    const { vals, reason } = normalizeRow(kind, o);
    if (!vals) { skipRow(r, row, reason); continue; }

    /* 跨库归属：CSV 带 owner_email 时按预取的 email→id 反查 user_id */
    if (kind === 'subdomains' && String(o.owner_email || '').trim()) {
      const em = String(o.owner_email).trim().toLowerCase();
      if (EMAIL_RE.test(em)) {
        const uid = owners.get(em);
        if (uid) vals.user_id = uid;
        else missingOwner.push(row);
      }
    }
    if (!vals.user_id && kind === 'subdomains') { skipRow(r, row, '无法确定归属用户'); continue; }

    if (existing.has(String(vals[pk]))) {
      if (mode === 'merge') { skipRow(r, row, '已存在（只补缺失模式）'); continue; }
      if (!dryRun) {
        /* 与 backup.ts 同口径：replace 也绝不动密码哈希与角色 */
        const upd = cols.filter((k) => k !== 'id' && !(kind === 'users' && ['password_hash', 'role', 'email'].includes(k)));
        await db.prepare(
          `UPDATE ${table} SET ${upd.map((k) => `${q(k)} = ?`).join(', ')} WHERE ${q('id')} = ?`
        ).bind(...upd.map((k) => vals[k] ?? null), vals.id ?? null).run();
      }
      r.update++;
      continue;
    }
    existing.add(String(vals[pk]));
    inserts.push(vals);
    r.insert++;
    if (inserts.length >= 50) await flush();
  }
  await flush();
  if (missingOwner.length) {
    pushWarning(`共 ${missingOwner.length} 行在目标库找不到 owner_email，保留原 user_id（示例行：${missingOwner.slice(0, 3).join('、')}）`);
  }
  if (r.skip > r.skipped.length) pushWarning(`另有 ${r.skip - r.skipped.length} 行被跳过，未逐一列出`);
  return r;
}

app.post('/import', async (c) => {
  if (!requireAdmin(c)) return fail(c, '需要管理员权限', 403);
  const body = await c.req.json().catch(() => ({}));
  const kind = String(body.kind || '');
  const target = String(body.target || '');
  const mode = String(body.mode || 'merge');
  if (!isKind(kind)) return fail(c, '不支持的 CSV 类型（users / subdomains）', 400);
  if (!isBackend(target)) return fail(c, '不支持的目标（d1 / supabase）', 400);
  if (mode !== 'merge' && mode !== 'replace') return fail(c, '不支持的汇入模式', 400);
  const data = String(body.data || '');
  if (!data) return fail(c, '请先选择 CSV 文件', 400);
  const dryRun = !!body.dryRun;
  const cfg = await loadStoreConfig(c.env);
  try {
    const report = await importCsv(c, cfg, kind, target, data, dryRun, mode);
    await audit(c, ask(c), 'datastore.import', `${target}/${kind}`,
      `${dryRun ? '预览' : '汇入'} · ${report.total} 行 → 新增 ${report.insert} / 更新 ${report.update} / 跳过 ${report.skip}`);
    return ok(c, { kind, target, mode, dryRun, ...report,
      hint: dryRun ? '预览未写入。确认数字后再点「确认汇入」。' : '汇入完成，可到另一源再做一次比对。' });
  } catch (e: any) {
    const msg = e instanceof SqlTranslationError ? e.message : String(e?.message || e).slice(0, 200);
    return fail(c, `汇入失败：${msg}`, 400);
  }
});

export default app;
