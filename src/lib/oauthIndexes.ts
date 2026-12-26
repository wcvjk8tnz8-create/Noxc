/**
 * Z.134 · OAuth 热查询补索引（跨 isolate 一次性迁移）
 *
 * 背景：站长问「你 D1 有加索引吗」。全库审计（schema.sql + 运行时建表共
 * 73 个索引）后发现，Z.128/Z.133 上线的开放登录三张表恰好漏了索引，
 * EXPLAIN QUERY PLAN 实测三条高频查询是全表 SCAN：
 *   · myOpenLoginView 的「我的应用」→ SCAN oauth_apps（WHERE owner_user_id）
 *   · 「我授权过的」            → SCAN oauth_consents（PK 是 app_id 前缀，
 *                                  按 user_id 查走不上）
 *   · 撤销授权 UPDATE tokens    → SCAN oauth_tokens（只有 refresh_hash 索引）
 * 控制台申请区块每次打开都会跑前两条，属于最该修的一档。
 *
 * 为什么不塞进 ensureOAuthTables()：那边有 WeakSet，每个冷 isolate 首个
 * OAuth 请求都会重跑全部 6 条 CREATE ... IF NOT EXISTS；再加 3 条等于把
 * 冷启动 D1 写放大。这里用 settings 表一行 marker 做跨 isolate 幂等，
 * readSetting 与 mergeRootEnv 共用 settingsCache 的同一份全表读，稳态
 * 零额外 D1；只有老库首次升级才执行 3 条 DDL + 1 次 marker 写入。
 */
import { readSetting, invalidateSettings } from './settingsCache.js';

const MARKER_KEY = 'oauth_indexes_v1';

/** 单一真源：回归脚本读这份数组真跑，不另抄一份。 */
export const OAUTH_INDEX_DDL = [
  'CREATE INDEX IF NOT EXISTS idx_oauth_apps_owner ON oauth_apps(owner_user_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_oauth_consents_user ON oauth_consents(user_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_oauth_tokens_app_user ON oauth_tokens(app_id, user_id, revoked_at)',
] as const;

let localChecked = false;

export async function ensureOAuthIndexes(env: any): Promise<void> {
  if (localChecked) return;
  try {
    const hit = await readSetting(env, MARKER_KEY);
    if (String(hit || '').trim() === '1') { localChecked = true; return; }
  } catch { /* 表未建：继续尝试建索引，失败也不阻断请求 */ }

  /* 表可能还没由 ensureOAuthTables 建出来：IF NOT EXISTS 的索引在表不存在时
     会报错，逐条吞掉，下个 isolate 重试（marker 不写）。 */
  let done = 0;
  for (const ddl of OAUTH_INDEX_DDL) {
    try { await env.DB.prepare(ddl).run(); done++; } catch { /* 表未就绪 */ }
  }
  if (done !== OAUTH_INDEX_DDL.length) return;

  try {
    await env.DB.prepare(
      "INSERT INTO settings(key, value) VALUES (?, '1') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(MARKER_KEY).run();
    localChecked = true;
    /* Map 里还没有 marker：立刻失效，本 isolate 后续读配置会带回它 */
    invalidateSettings();
  } catch { /* 写 marker 失败：下个 isolate 会重试，不影响站点 */ }
}

/** 仅供回归：模拟冷启动 isolate */
export function __resetOAuthIndexesForTest(): void { localChecked = false; }
