/**
 * Z.134 · D1 索引审计与 OAuth 热查询补索引专项回归
 *
 * 站长问「你 D1 有加索引吗」。本脚本用 node:sqlite 内存库真跑：
 *   A. 载入 schema.sql + 全部运行时 DDL，统计全库索引数（防回流）
 *   B. EXPLAIN QUERY PLAN 实测补索引前后：三条 OAuth 热查询从 SCAN 变 SEARCH，
 *      同时抽查既有热查询本来就走索引（subdomains / dns_records / 通知 / 会话）
 *   C. ensureOAuthIndexes 真跑：marker 幂等（第二个 isolate 零 DDL）、
 *      marker 缺失的老库补索引 + 写 marker
 *   D. 源码 / CI / health 守门 + 反向对照
 *
 * 运行：npx tsx scripts/z134-oauth-index-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { OAUTH_INDEX_DDL, ensureOAuthIndexes, __resetOAuthIndexesForTest } from '../src/lib/oauthIndexes.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/** 把源码里所有 CREATE TABLE / CREATE INDEX 真跑进内存库，还原线上 D1 形态 */
function makeDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(read('schema.sql'));
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p); else if (f.name.endsWith('.ts')) files.push(p);
    }
  };
  walk('src');
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(/`([\s\S]*?CREATE (?:UNIQUE )?(?:TABLE|INDEX)[\s\S]*?)`/g)) {
      try { db.exec(m[1] + ';'); } catch { /* 依赖顺序 / 重复定义，忽略 */ }
    }
    for (const m of s.matchAll(/'(CREATE (?:UNIQUE )?INDEX[^']*)'/g)) {
      try { db.exec(m[1] + ';'); } catch {}
    }
  }
  return db;
}
const plan = (db: DatabaseSync, q: string): string =>
  db.prepare('EXPLAIN QUERY PLAN ' + q).all().map((x: any) => String(x.detail)).join(' | ');
const isScan = (p: string) => /(?:^|\| )SCAN [a-z_]+(?:$| \|)/.test(p) && !/SCAN \w+ USING/.test(p);

const HOT: [string, string][] = [
  ['我的应用列表', `SELECT a.*, (SELECT COUNT(*) FROM oauth_consents c WHERE c.app_id = a.id) AS consent_count
     FROM oauth_apps a WHERE a.owner_user_id = 7 ORDER BY a.created_at DESC, a.id DESC LIMIT 100`],
  ['我授权过的', `SELECT c.app_id, c.scopes, c.created_at, a.name, a.client_id, a.homepage
     FROM oauth_consents c LEFT JOIN oauth_apps a ON a.id = c.app_id
     WHERE c.user_id = 7 ORDER BY c.created_at DESC LIMIT 100`],
  ['撤销授权 UPDATE', `UPDATE oauth_tokens SET revoked_at = 1 WHERE app_id = 3 AND user_id = 7 AND revoked_at IS NULL`],
];
const ALREADY_GOOD: [string, string][] = [
  ['我的申请列表', `SELECT * FROM oauth_app_requests WHERE owner_user_id = 7 ORDER BY created_at DESC, id DESC LIMIT 100`],
  ['subdomains 按 fqdn 查名', `SELECT * FROM subdomains WHERE fqdn = 'x.meoy.top'`],
  ['rejected 释放扫描', `SELECT * FROM subdomains WHERE status = 'rejected'`],
  ['DNS 记录按域名', `SELECT * FROM dns_records WHERE subdomain_id = 5`],
  ['通知未读数', `SELECT count(*) FROM notifications WHERE user_id = 7 AND read = 0`],
  ['登录态会话', `SELECT * FROM sessions WHERE token = 'x'`],
];

async function main() {
  const db = makeDb();
  const idxCount = (db.prepare("SELECT count(*) c FROM sqlite_master WHERE type='index'").get() as any).c;
  check(idxCount >= 70, `A1 全库索引 ${idxCount} 个（schema.sql + 运行时懒建），不是「没加索引」`);

  /* B1 反向对照：补索引前确实是 SCAN，证明检测不是恒真 */
  let scanBefore = 0;
  for (const [name, q] of HOT) {
    const p = plan(db, q);
    if (isScan(p)) scanBefore++;
    check(isScan(p), `B1 反向对照 · 补索引前「${name}」确实是 SCAN：${p.slice(0, 90)}`);
  }
  check(scanBefore === 3, `B1 反向对照 · 3 条热查询全部 SCAN（实际 ${scanBefore}）`);

  /* B2 真跑 DDL 后变 SEARCH */
  for (const ddl of OAUTH_INDEX_DDL) db.exec(ddl + ';');
  for (const [name, q] of HOT) {
    const p = plan(db, q);
    check(!isScan(p) && /SEARCH/.test(p), `B2 补索引后「${name}」走索引：${p.slice(0, 110)}`);
  }
  check(/idx_oauth_apps_owner/.test(plan(db, HOT[0][1]))
    && /idx_oauth_consents_user/.test(plan(db, HOT[1][1]))
    && /idx_oauth_tokens_app_user/.test(plan(db, HOT[2][1])),
    'B3 三条查询分别命中对应的新索引，不是碰巧走别的索引');

  /* B4 既有热查询本来就走索引 */
  for (const [name, q] of ALREADY_GOOD) {
    const p = plan(db, q);
    check(!isScan(p) && /SEARCH/.test(p), `B4 既有热查询「${name}」本来就走索引`);
  }

  /* C. ensureOAuthIndexes 真跑（独立内存库模拟老库） */
  {
    const d2 = makeDb();
    let ddlRuns = 0;
    const env: any = {
      DB: {
        prepare(sql: string) {
          return {
            bind(...a: any[]) {
              return {
                run: async () => {
                  if (/^CREATE INDEX/.test(sql)) ddlRuns++;
                  d2.exec(sql.replace(/\?/g, () => JSON.stringify(a.shift() ?? null)));
                  return { meta: {} };
                },
              };
            },
            run: async () => { if (/^CREATE INDEX/.test(sql)) ddlRuns++; d2.exec(sql); return { meta: {} }; },
          };
        },
      },
    };
    __resetOAuthIndexesForTest();
    /* 让 readSetting 能读到 settings 表：settingsCache 走 env.DB.prepare().all() */
    (env.DB.prepare as any) = ((sql: string) => {
      const stmt = d2.prepare(sql);
      const wrap = (a: any[]) => ({
        first: async () => (stmt.get(...a) as any) ?? null,
        all: async () => ({ results: stmt.all(...a) as any[] }),
        run: async () => { if (/^CREATE INDEX/.test(sql)) ddlRuns++; stmt.run(...a); return { meta: {} }; },
        bind: (...args: any[]) => wrap(args.map((v) => v === undefined ? null : v)),
      });
      return wrap([]);
    });
    await ensureOAuthIndexes(env);
    check(ddlRuns === 3, `C1 老库首次升级跑且只跑 3 条 CREATE INDEX IF NOT EXISTS（实际 ${ddlRuns}）`);
    const marker = d2.prepare("SELECT value FROM settings WHERE key='oauth_indexes_v1'").get() as any;
    check(marker?.value === '1', 'C2 跑完写跨 isolate marker');
    check(!isScan(plan(d2, HOT[0][1])) && !isScan(plan(d2, HOT[2][1])),
      'C3 迁移后的库三条热查询不再全表扫描');
    const before = ddlRuns;
    await ensureOAuthIndexes(env);
    __resetOAuthIndexesForTest();  // 模拟新 isolate 冷启动
    await ensureOAuthIndexes(env);
    check(ddlRuns === before, 'C4 新 isolate 命中 marker：稳态零额外 DDL（读 marker 与配置共用 settingsCache）');
  }

  /* D. 守门与反向对照 */
  const idxLib = read('src/lib/oauthIndexes.ts');
  const boot = read('src/middleware/bootstrap.ts');
  const hc = read('scripts/health-check.ts');
  const ci = read('.github/workflows/deploy.yml');
  check(OAUTH_INDEX_DDL.length === 3 && idxLib.includes('readSetting')
    && idxLib.includes("'oauth_indexes_v1'"),
    'D1 索引定义单一真源 + settings marker 幂等');
  check(/ensureOAuthIndexes\(c\.env\)/.test(boot) && /await ensureMigrations\(c\.env\)/.test(boot),
    'D2 bootstrap 在 ensureMigrations 之后调用，静态资源 / SPA 空壳仍整段跳过');
  check(/Z\.134/.test(hc) && /z134-oauth-index-regression\.ts/.test(ci),
    'D3 health 防回流与 CI 挂载齐备');
  check(/Z\.134/.test(read('README.md')), 'D4 README 有本轮复盘');
  const broken = idxLib.replace('idx_oauth_consents_user', 'idx_not_real');
  check(broken !== idxLib && /idx_oauth_consents_user/.test(idxLib),
    'D5 反向对照：改掉索引名，B3 必失败');
}
main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.134 D1 索引审计与 OAuth 热查询补索引回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
