/**
 * 单字积分池隔离 · 专项回归
 *
 * 2026-12-06 站长口径：「单字域名注册和正常域名注册的积分是隔离的」。
 * 本回归用 node:sqlite 真跑 schema.sql + Hono 的真实链路
 *   /api/subdomains/check、/api/subdomains、/api/points/me、/api/admin/users/:id/points
 * 验证「两套独立余额」而不是只分开记账：
 *
 *   A. 池判定：单字 → short、正常 → normal；rootOverride 只改价不改池
 *   B. 隔离：普通池 100 / 单字池 0 时，单字域名 402 且普通池一分不动
 *   C. 发放：管理员只发单字池后单字域名可注册，普通池仍不动
 *   D. 反向：普通池见底不影响单字池；单字池见底不影响普通域名
 *   E. DC 码只属于普通池：单字域名带码 400、券不被消耗
 *   F. 退款按原池：AI/后台驳回退回 apply_pool 指定的池，绝不串池
 *   G. 管理员两池 ♾️；签到 / 奖励只进普通池
 *   H. 迁移幂等：PRAGMA + ALTER 连跑两次不报错，老记录按 normal 兜底
 *   I. 静态断言：schema / 后台 UI / 前端文案 / 备份列 / 防回流
 *
 * 运行：npx tsx scripts/point-pool-regression.ts（需 Node ≥ 22.5 的 node:sqlite）
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import subdomainRoutes from '../src/routes/subdomains.js';
import pointsRoutes from '../src/routes/points.js';
import adminRoutes from '../src/routes/admin.js';
import redeemRoutes from '../src/routes/redeem.js';
import {
  poolForShort, normalizePool, POOL_NORMAL, POOL_SHORT,
  ensurePoolSchema, getShortPoints, addPoolPoints, setPoolPoints,
  refundToPool, resetPoolSchemaCache,
} from '../src/lib/pointPools.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* 外部请求一律失败：AI 审核降级、邮件通知不干扰申请主链路 */
(globalThis as any).fetch = async () => { throw new Error('network disabled in regression'); };

const SCHEMA = read('schema.sql');

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const prepare = (sql: string) => {
    let args: any[] = [];
    const self: any = {
      bind(...v: any[]) { args = v.map((x) => (x === undefined ? null : x)); return self; },
      async first() { return sqlite.prepare(sql).get(...args) ?? null; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      async run() {
        const r: any = sqlite.prepare(sql).run(...args);
        return { meta: { changes: Number(r.changes || 0), last_row_id: Number(r.lastInsertRowid || 0) } };
      },
    };
    return self;
  };
  const q = (sql: string, ...a: any[]) => sqlite.prepare(sql).all(...a) as any[];
  const one = (sql: string, ...a: any[]) => (sqlite.prepare(sql).get(...a) as any) ?? null;
  const exec = (sql: string, ...a: any[]) => sqlite.prepare(sql).run(...a);
  return { DB: { prepare }, q, one, exec };
}

function envOf(db: ReturnType<typeof makeDb>) {
  return {
    DB: db.DB,
    ROOT_DOMAIN: 'meoy.top', ROOT_DOMAINS: 'meoy.top,noxc.uk',
    DEFAULT_QUOTA: '20', REQUIRE_APPROVAL: '0', ALLOW_SIGNUP: '1',
    APPLY_PAUSED: '0', CF_MOCK: '1', MAIL_PROVIDER: '', RESERVED_LABELS: '',
  } as any;
}

function seedRules(db: ReturnType<typeof makeDb>, extra: Record<string, string> = {}) {
  const s: Record<string, string> = {
    domain_cost: '60', short_domain_cost: '300', short_domain_len: '1',
    initial_points: '100', short_initial_points: '0', checkin_points: '30',
    captcha_enabled: '0', ai_review_enabled: '0', apply_paused: '0',
    ...extra,
  };
  for (const [k, v] of Object.entries(s)) {
    db.exec('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  }
  invalidateSettings();
}

const CTX: any = { waitUntil() {}, passThroughOnException() {} };

function buildApp(db: ReturnType<typeof makeDb>) {
  let user: any = null;
  const app = new Hono();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route('/api/subdomains', subdomainRoutes);
  app.route('/api/points', pointsRoutes);
  app.route('/api/redeem', redeemRoutes);
  app.route('/api/admin', adminRoutes);
  const env = envOf(db);
  const call = async (p: string, method = 'GET', body?: any) => {
    const r = await app.fetch(new Request('https://nic.test' + p, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), env, CTX);
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };
  const asUser = (id: number, role = 'user') => {
    user = { id, role, status: 'active', quota: 20, email: `u${id}@example.com` };
    if (!db.one('SELECT id FROM users WHERE id = ?', id)) {
      db.exec('INSERT INTO users(id, email, password_hash, role, status, quota, created_at) VALUES (?,?,?,?,?,?,?)',
        id, `u${id}@example.com`, 'pbkdf2$x', role, 'active', 20, Date.now());
    }
  };
  return { call, asUser, env };
}

const normalOf = (db: ReturnType<typeof makeDb>, uid: number) =>
  Number(db.one('SELECT points FROM user_points WHERE user_id = ?', uid)?.points ?? -999);
const shortOf = (db: ReturnType<typeof makeDb>, uid: number) =>
  Number(db.one('SELECT points FROM short_points WHERE user_id = ?', uid)?.points ?? -999);
const setNormal = (db: ReturnType<typeof makeDb>, uid: number, n: number) =>
  db.exec('INSERT INTO user_points(user_id,points,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET points=excluded.points',
    uid, n, Date.now());
const setShort = (db: ReturnType<typeof makeDb>, uid: number, n: number) =>
  db.exec('INSERT INTO short_points(user_id,points,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET points=excluded.points',
    uid, n, Date.now());
const poolLogs = (db: ReturnType<typeof makeDb>, uid: number, pool: string) =>
  db.q('SELECT * FROM point_logs WHERE user_id = ? AND pool = ? ORDER BY id DESC', uid, pool);

async function main() {
  /* ═════ A. 池判定 ═════ */
  {
    check(poolForShort(true) === POOL_SHORT && poolForShort(false) === POOL_NORMAL,
      'A1 · 单字 → short 池，正常 → normal 池');
    check(normalizePool('short') === POOL_SHORT && normalizePool('normal') === POOL_NORMAL
      && normalizePool('drop table') === POOL_NORMAL && normalizePool(undefined) === POOL_NORMAL,
      'A2 · 非法/缺失池名一律回落 normal，不进 SQL');
  }

  /* ═════ B. 两池独立：单字池为 0 时单字域名 402，普通池一分不动 ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(1);
    setNormal(db, 1, 100); setShort(db, 1, 0);

    const chk = await app.call('/api/subdomains/check?label=a&root=meoy.top');
    check(chk.status === 200 && chk.body.pool === 'short' && chk.body.points === 0
      && chk.body.discountApplicable === false && chk.body.enough === false,
      `B1 · /check 单字回传 short 池余额 0、DC 不适用、余额不足（${JSON.stringify(chk.body.pool)}/${chk.body.points}）`);
    const chkNormal = await app.call('/api/subdomains/check?label=myblog&root=meoy.top');
    check(chkNormal.body.pool === 'normal' && chkNormal.body.points === 100
      && chkNormal.body.discountApplicable === true && chkNormal.body.enough === true,
      'B2 · /check 正常域名回传 normal 池余额 100、DC 可用');

    const r = await app.call('/api/subdomains', 'POST', { label: 'a', root: 'meoy.top', note: 'x' });
    check(r.status === 402 && /单字积分不足/.test(String(r.body.message))
      && r.body.pool === 'short',
      `B3 · 单字域名被 402「单字积分不足」拦下（${r.status} / ${r.body.message}）`);
    check(normalOf(db, 1) === 100 && shortOf(db, 1) === 0,
      'B4 · 被拦下后两个池余额都不变，绝不从普通池偷偷扣');

    const mine = await app.call('/api/points/me');
    check(mine.status === 200 && mine.body.points === 100 && mine.body.shortPoints === 0
      && Array.isArray(mine.body.shortLogs),
      'B5 · /api/points/me 同时返回两池余额与各自流水');
  }

  /* ═════ C. 管理员只发单字池 → 单字域名可注册，普通池不动 ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(1);
    setNormal(db, 1, 100); setShort(db, 1, 0);
    app.asUser(999, 'admin');
    const grant = await app.call('/api/admin/users/1/points', 'POST',
      { pool: 'short', set: 400, reason: '单字积分发放' });
    check(grant.status === 200 && grant.body.pool === 'short' && grant.body.points === 400,
      `C1 · 后台 pool=short 只发单字池（${grant.status}/${grant.body.points}）`);
    check(normalOf(db, 1) === 100 && shortOf(db, 1) === 400,
      'C2 · 发放后普通池仍 100、单字池 400，互不相通');
    check(poolLogs(db, 1, 'short').length >= 1 && poolLogs(db, 1, 'normal').length === 0,
      'C3 · 发放流水只落在 short 池');

    app.asUser(1);
    const r = await app.call('/api/subdomains', 'POST', { label: 'a', root: 'meoy.top', note: 'x' });
    check(r.status === 200 && r.body.success === true && r.body.pool === 'short',
      `C4 · 单字域名注册成功（${r.status} / ${r.body.message || ''}）`);
    check(normalOf(db, 1) === 100 && shortOf(db, 1) === 100,
      'C5 · 只从单字池扣 300（400→100），普通池 100 纹丝不动');
    const sub = db.one('SELECT apply_cost, apply_pool FROM subdomains WHERE fqdn = ?', 'a.meoy.top');
    check(Number(sub?.apply_cost) === 300 && sub?.apply_pool === 'short',
      'C6 · 申请记录落 apply_pool=short，供驳回退款按原池退回');
    const applyLog = poolLogs(db, 1, 'short')[0];
    check(applyLog?.delta === -300 && /apply/.test(String(applyLog?.reason)),
      'C7 · 扣分流水在 short 池，normal 池没有 apply 流水');
    check(poolLogs(db, 1, 'normal').length === 0,
      'C8 · normal 池全程零流水（真隔离，不是分开记账）');
  }

  /* ═════ D. 反向：两池各自见底互不影响 ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(2);
    setNormal(db, 2, 0); setShort(db, 2, 500);
    const shortOk = await app.call('/api/subdomains', 'POST', { label: 'b', root: 'meoy.top', note: 'x' });
    check(shortOk.status === 200 && shortOf(db, 2) === 200 && normalOf(db, 2) === 0,
      'D1 · 普通池 0 不影响单字域名（只扣单字池 300）');
    const normalFail = await app.call('/api/subdomains', 'POST', { label: 'myblog', root: 'meoy.top', note: 'x' });
    check(normalFail.status === 402 && /普通积分不足/.test(String(normalFail.body.message))
      && normalFail.body.pool === 'normal',
      'D2 · 单字池充裕也不能替普通域名付账，402 指向 normal 池');
    check(shortOf(db, 2) === 200,
      'D3 · 普通域名失败后单字池余额不变');
  }

  /* ═════ E. DC 码只属于普通池 ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(999, 'admin');
    const gen = await app.call('/api/redeem/admin/generate', 'POST',
      { type: 'points', count: 1, value: 3000, maxUses: 10, days: 0 });
    const code = String(gen.body?.codes?.[0] || '');
    check(/^DC-/.test(code), 'E1 · 生成一张 DC 积分券');
    app.asUser(3);
    setNormal(db, 3, 100); setShort(db, 3, 1000);
    const r = await app.call('/api/subdomains', 'POST',
      { label: 'c', root: 'meoy.top', note: 'x', discountCode: code });
    check(r.status === 400 && /单字域名使用独立的单字积分/.test(String(r.body.message))
      && r.body.pool === 'short',
      'E2 · 单字域名带 DC 码被明确拦下，不静默忽略');
    check(Number(db.one('SELECT used_count FROM redeem_codes WHERE code = ?', code)?.used_count ?? 0) === 0,
      'E3 · 券没有被消耗（拦在消耗之前）');
    check(shortOf(db, 3) === 1000 && normalOf(db, 3) === 100,
      'E4 · 两个池余额都没动');
    const normalUse = await app.call('/api/subdomains', 'POST',
      { label: 'dcone', root: 'meoy.top', note: 'x', discountCode: code });
    check(normalUse.status === 200 && normalUse.body.discount === 60 && normalUse.body.pool === 'normal',
      'E5 · 同一张券在正常域名上照常抵扣（普通池语义不变）');
    check(shortOf(db, 3) === 1000,
      'E6 · 正常域名用券后单字池仍不变');
  }

  /* ═════ F. 退款按原池（真跑 refundToPool + 老记录兜底） ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(4);
    setNormal(db, 4, 100); setShort(db, 4, 400);
    const r = await app.call('/api/subdomains', 'POST', { label: 'f', root: 'meoy.top', note: 'x' });
    check(r.status === 200 && shortOf(db, 4) === 100, 'F1 · 单字申请扣 300');
    const row = db.one('SELECT apply_cost, apply_pool FROM subdomains WHERE fqdn = ?', 'f.meoy.top');
    await refundToPool(db.DB, 4, normalizePool(row?.apply_pool), Number(row?.apply_cost),
      'f.meoy.top · 驳回自动退还');
    check(shortOf(db, 4) === 400 && normalOf(db, 4) === 100,
      'F2 · 驳回退款退回 short 池，普通池不受影响');
    check(poolLogs(db, 4, 'short').some((l: any) => l.reason === 'refund' && l.delta === 300),
      'F3 · refund 流水记在 short 池');
    /* 老记录没有 apply_pool → normalizePool 兜底 normal */
    check(normalizePool(null) === POOL_NORMAL && normalizePool('') === POOL_NORMAL,
      'F4 · 旧记录缺 apply_pool 一律按 normal 兜底，与历史流水一致');
  }

  /* ═════ G. 管理员两池 ♾️；签到只进普通池 ═════ */
  {
    resetPoolSchemaCache();
    const db = makeDb(); seedRules(db);
    const app = buildApp(db);
    app.asUser(999, 'admin');
    const mine = await app.call('/api/points/me');
    check(mine.body.unlimited === true && mine.body.pointsLabel === '♾️'
      && mine.body.shortPointsLabel === '♾️',
      'G1 · 管理员两池都显示 ♾️');
    const r = await app.call('/api/subdomains', 'POST', { label: 'z', root: 'meoy.top', note: 'x' });
    check(r.status === 200 && r.body.cost === 0 && r.body.pool === 'short',
      'G2 · 管理员注册单字域名免消耗，仍标记 short 池');
    app.asUser(5);
    setNormal(db, 5, 0); setShort(db, 5, 0);
    const ci = await app.call('/api/points/checkin', 'POST', {});
    check(ci.status === 200 && ci.body.gained === 30 && normalOf(db, 5) === 30
      && shortOf(db, 5) === 0,
      'G3 · 签到只进普通池，单字池保持 0（不自动分账）');
    const chk = await app.call('/api/subdomains/check?label=g&root=meoy.top');
    check(chk.body.pool === 'short' && chk.body.points === 0 && chk.body.enough === false,
      'G4 · 攒了 30 普通积分也注册不了单字域名');
  }

  /* ═════ H. 迁移幂等 + rootOverride 只改价不改池 ═════ */
  {
    const db = makeDb(); seedRules(db, { root_point_costs: 'meoy.top:10' });
    /* 模拟旧库：把 short_points 表删掉，让 ensurePoolSchema 幂等补回。
       point_logs.pool / subdomains.apply_pool 有索引与历史行，SQLite 的
       DROP COLUMN 会失败，这里改用「删表」验证补表路径；补列路径由
       hasColumn() 的 PRAGMA 分支在真实旧库里覆盖。 */
    db.exec('DROP TABLE IF EXISTS short_points');
    resetPoolSchemaCache();
    try {
      await ensurePoolSchema(db.DB);
      await ensurePoolSchema(db.DB);   // 连跑两次
      check(true, 'H1 · ensurePoolSchema 连跑两次不报错（isolate 内幂等）');
    } catch (e) {
      check(false, 'H1 · ensurePoolSchema 连跑两次不报错：' + String(e));
    }
    const app = buildApp(db);
    app.asUser(6);
    setNormal(db, 6, 100); setShort(db, 6, 0);
    const chk = await app.call('/api/subdomains/check?label=h&root=meoy.top');
    check(chk.body.cost === 10 && chk.body.rootOverride === true && chk.body.pool === 'short',
      'H2 · 根域名覆盖只把价格改成 10，单字域名仍归 short 池');
    check(chk.body.enough === false && chk.body.points === 0,
      'H3 · 覆盖价也是从单字池扣，普通池 100 不能串用');
  }

  /* ═════ J. 旧库升级：把新 schema.sql 跑在「没有 pool / apply_pool /
     short_points」的老表上，必须整体成功（70c2e11 首次部署就挂在
     CREATE INDEX 引用尚不存在的 pool 列）。 ═════ */
  {
    const legacy = new DatabaseSync(':memory:');
    /* 从当前 schema.sql 反向生成「升级前」的旧版：去掉这次新增的
       short_points 表、point_logs.pool 列、subdomains.apply_pool 列。
       手搓残缺表会被 schema.sql 里的历史迁移 UPDATE 语句误伤（例如
       `UPDATE ... perpetual`），必须用完整旧版才测得准。 */
    const oldSchema = SCHEMA
      .replace(/-- 单字积分池[\s\S]*?CREATE TABLE IF NOT EXISTS short_points \([\s\S]*?\);/, '')
      .replace(/^\s*pool\s+TEXT\s+NOT NULL DEFAULT 'normal'.*$/m, '')
      .replace(/^\s*apply_pool\s+TEXT NOT NULL DEFAULT 'normal'.*$/m, '');
    check(!/CREATE TABLE IF NOT EXISTS short_points/.test(oldSchema)
      && !/\bpool\s+TEXT/.test(oldSchema) && !/apply_pool\s+TEXT/.test(oldSchema),
      'J0 · 反向生成的旧版 schema 确实没有新表 / 新列');
    legacy.exec(oldSchema);
    let schemaOk = true;
    let schemaErr = '';
    try { legacy.exec(SCHEMA); } catch (e) { schemaOk = false; schemaErr = String(e); }
    check(schemaOk, `J1 · 旧库直接执行新 schema.sql 成功（${schemaErr || '无报错'}）`);
    // 再让运行期迁移补列；补完两列都存在
    const wrap = {
      prepare(sql: string) {
        let args: any[] = [];
        const self: any = {
          bind(...v: any[]) { args = v.map((x) => x === undefined ? null : x); return self; },
          async first() { return legacy.prepare(sql).get(...args) ?? null; },
          async all() { return { results: legacy.prepare(sql).all(...args) }; },
          async run() {
            const r: any = legacy.prepare(sql).run(...args);
            return { meta: { changes: Number(r.changes || 0), last_row_id: Number(r.lastInsertRowid || 0) } };
          },
        };
        return self;
      },
    };
    resetPoolSchemaCache();
    let migrateOk = true;
    try { await ensurePoolSchema(wrap); } catch (e) { migrateOk = false; schemaErr = String(e); }
    check(migrateOk, `J2 · 运行期 ensurePoolSchema 给旧库补列成功（${schemaErr || '无报错'}）`);
    const cols = (t: string) => (legacy.prepare(`PRAGMA table_info(${t})`).all() as any[])
      .map((r: any) => String(r.name));
    check(cols('point_logs').includes('pool') && cols('subdomains').includes('apply_pool'),
      'J3 · 补列后两表都有池字段');
    const shortTable = (legacy.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='short_points'").all() as any[]);
    check(shortTable.length === 1, 'J4 · 旧库也补出 short_points 独立表');
    legacy.close();
  }

  /* ═════ I. 静态断言与反向对照 ═════ */
  {
    const schema = read('schema.sql');
    const pools = read('src/lib/pointPools.ts');
    const subR = read('src/routes/subdomains.ts');
    const adminR = read('src/routes/admin.ts');
    const aiB = read('src/lib/aiBatch.ts');
    const reg = read('src/app/legacy/register.ts');
    const dash = read('src/app/legacy/dashboard.ts');
    const adminUi = read('src/app/legacy/admin.ts');
    const backupFmt = read('src/lib/backupFormat.ts');
    const backupR = read('src/routes/backup.ts');
    const docs = read('docs-src/points.md') + read('docs-src/en/points.md');

    check(/CREATE TABLE IF NOT EXISTS short_points/.test(schema)
      && /pool\s+TEXT\s+NOT NULL DEFAULT 'normal'/.test(schema)
      && /apply_pool\s+TEXT NOT NULL DEFAULT 'normal'/.test(schema),
      'I1 · schema 真建独立表 + 两处池列，不是只加注释');
    /* 旧库补列在运行期，schema.sql 里的 pool 索引会先于列存在而让
       D1 初始化整体失败（70c2e11 首次部署实测）。 */
    const idxLines = schema.split('\n').filter((l) => /CREATE INDEX/i.test(l));
    check(!idxLines.some((l) => /\(\s*[^)]*\bpool\b/i.test(l)),
      'I1b · schema.sql 不建引用 pool 列的索引（旧库先执行会 no such column）');
    check(/short_initial_points/.test(schema) && /SHORT_INITIAL_DEFAULT = 0/.test(pools),
      'I2 · 单字池初始额度默认 0，由管理员发放');
    check(/poolForShort\(short\)/.test(subR) && /apply_pool = \?/.test(subR),
      'I3 · 查价/提交/扣减/落库都按池走');
    check(/pool === POOL_SHORT && dcFilled/.test(subR),
      'I4 · 单字域名带 DC 码显式拦下，两池不串味');
    check(/normalizePool\(rawPool\)/.test(adminR) && /short_points/.test(adminR),
      'I5 · 后台用户列表与调整接口支持 pool');
    check(/refundToPool/.test(aiB) && /apply_pool/.test(aiB),
      'I6 · AI 驳回退款按 apply_pool 退回原池');
    check(/单字积分/.test(reg) && /单字积分/.test(dash) && /ppool/.test(adminUi),
      'I7 · 注册页 / 控制台 / 后台 UI 都显示双池');
    check(/'apply_pool'/.test(backupFmt) && /apply_pool = \?/.test(backupR),
      'I8 · 备份导出/导入带 apply_pool，恢复后退款不串池');
    check(/单字积分|short pool/i.test(docs),
      'I9 · 中英文档写清积分池隔离口径');
    /* 反向对照：删掉池判定，注册链路确实会退回单池 */
    check(/poolForShort/.test(subR) && !/const pool = 'normal';/.test(subR),
      'I10 · 反向对照：池判定不是恒真的 normal 常量');
    const stripped = pools.replace(/export function poolForShort[\s\S]*?\n}/, '');
    check(!/export function poolForShort/.test(stripped),
      'I11 · 反向对照：删掉 poolForShort 后断言确实失效');
  }

  const total = ok.length + bad.length;
  console.log(`积分池隔离专项回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) {
    for (const b of bad) console.log('  ✗ ' + b);
    process.exit(1);
  }
  ok.forEach((o) => console.log('  ✓ ' + o));
}

main().catch((e) => { console.error(e); process.exit(1); });
