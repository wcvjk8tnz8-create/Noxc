/**
 * Noxc · DC 积分优惠码（注册域名时抵扣）
 *
 * 真实用途：管理员在「奖励中心」生成 DC-XXXXXX，用户申请子域名时填写，
 * 直接抵扣本次的积分消耗；同一账号对同一张券只能用一次。
 * 「奖励中心」里直接兑换成积分余额的旧路径保留兼容（见 routes/redeem.ts），
 * 两条路径共用同一张 redeem_codes / redeem_logs，去重口径完全一致。
 *
 * 校验与消耗拆成两步，方便注册接口在「域名写入前」先占位：
 *   1) resolveDiscountCode —— 纯读，算出 discount / payable，不写任何东西
 *   2) consumeDiscountCode —— 写 log + 条件 UPDATE used_count（并发安全）
 *   3) rollbackDiscountCode —— 域名写入失败时把占位还回去
 *
 * 原子性说明：D1 没有跨语句事务。消耗券放在域名 INSERT 之前，
 * 若 INSERT 因唯一约束失败就立刻回滚券；AI 驳回 / 积分不足 / 配额不足
 * 都在消耗之前拦下，券绝不会被白白吃掉。
 */

export interface DiscountResolution {
  /** 命中的券；null = 未填写 / 本次免费 / 不可用 */
  row: any | null;
  /** 本次实际抵扣的积分 */
  discount: number;
  /** 抵扣后仍需支付的积分 */
  payable: number;
  /** 不可用原因（空串 = 可用或未填写） */
  reason: string;
  /** 规范化后的码，供写日志与返回前端 */
  code: string;
}

/** 校验并规范化兑换码输入（大小写不敏感，去掉空白） */
export function normCode(raw: unknown): string {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * 解析一张 DC 码能抵扣多少。cost <= 0 时直接跳过（本次免费，不浪费券）。
 * 不抛错：所有失败都通过 reason 返回，由调用方决定是拦下还是忽略。
 */
export async function resolveDiscountCode(
  db: any,
  rawCode: unknown,
  userId: number,
  cost: number,
  nowMs: number = Date.now(),
): Promise<DiscountResolution> {
  const base: DiscountResolution = { row: null, discount: 0, payable: Math.max(0, Number(cost) || 0), reason: '', code: '' };
  const code = normCode(rawCode);
  if (!code) return base;
  base.code = code;
  if (cost <= 0) {
    return { ...base, reason: '本次申请不消耗积分，优惠码未使用' };
  }
  if (!/^DC-[A-Z0-9]{4,12}$/.test(code)) {
    return { ...base, reason: '积分优惠码格式应为 DC-XXXXXX' };
  }

  const row: any = await db.prepare('SELECT * FROM redeem_codes WHERE code = ?')
    .bind(code).first().catch(() => null);
  if (!row) return { ...base, reason: '优惠码不存在' };
  if (String(row.type) !== 'points') return { ...base, reason: '该兑换码不是积分优惠码（请使用 DC- 开头的码）' };
  if (String(row.status) !== 'active') return { ...base, reason: '该优惠码已被停用' };
  if (row.expires_at && Number(row.expires_at) < nowMs) return { ...base, reason: '该优惠码已过期' };

  await ensureRedeemClaimSchema(db).catch(() => null);
  const dup: any = await db.prepare(
    `SELECT 1 AS id FROM redeem_claims WHERE code = ? AND user_id = ?
     UNION ALL SELECT id FROM redeem_logs WHERE code = ? AND user_id = ? LIMIT 1`
  ).bind(code, userId, code, userId).first().catch(() => null);
  if (dup) return { ...base, reason: '你已经使用过这个优惠码了' };
  if (Number(row.used_count) >= Number(row.max_uses)) return { ...base, reason: '该优惠码已被用完' };

  /* 只抵扣本次真正要付的部分：面值 3000 的券用在 60 分域名上，
     实际只抵 60 分，不会「找零」把积分余额凭空变多。 */
  const value = Math.max(0, Math.min(Number(row.value) || 0, 100000));
  const discount = Math.min(base.payable, value);
  return {
    row, discount, payable: base.payable - discount, reason: '', code,
  };
}

/* ── 本人 claim（每人每券一次的并发凭据） ─────────────────────────────
   redeem_logs 对 V 码是一券多行（每个域名一行），没法对整表加
   UNIQUE(code, user_id)。单独建 redeem_claims 主键 (code, user_id)：
   谁先 INSERT 成功谁占用，同人并发第二笔直接撞唯一约束。
   存量回填：INSERT OR IGNORE 从 redeem_logs 汇总（每组最早一条时间）。
   管理员清券口径见 routes/redeem.ts（删码 / 清全部时同步清 claim）。
   DC 路径另有部分唯一索引 redeem_logs(code,user_id) WHERE type='points'
   兜底（schema.sql 建索引前先去重存量重复行，运行时这里 try 建）。 */
const claimSchemaReady = new WeakSet<object>();
export async function ensureRedeemClaimSchema(db: any): Promise<void> {
  if (!db || (typeof db === 'object' && claimSchemaReady.has(db))) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS redeem_claims (
       code       TEXT    NOT NULL,
       user_id    INTEGER NOT NULL,
       created_at INTEGER NOT NULL,
       PRIMARY KEY (code, user_id)
     )`
  ).run();
  await db.prepare(
    `INSERT OR IGNORE INTO redeem_claims (code, user_id, created_at)
     SELECT code, user_id, MIN(created_at) FROM redeem_logs GROUP BY code, user_id`
  ).run().catch(() => null);
  /* 存量若有同人重复 points 日志，索引建不上就跳过 —— claim 表仍是
     并发去重的硬凭据；schema.sql 迁移里带去重后建索引。 */
  await db.prepare(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_redeem_logs_points_once
       ON redeem_logs(code, user_id) WHERE type = 'points'`
  ).run().catch(() => null);
  if (typeof db === 'object') claimSchemaReady.add(db);
}

/** 占本人 claim；已被本人占用（并发 / 重复兑换）返回 false。 */
export async function claimRedeemCode(db: any, code: string, userId: number, nowMs = Date.now()): Promise<boolean> {
  await ensureRedeemClaimSchema(db);
  try {
    const r: any = await db.prepare(
      'INSERT INTO redeem_claims (code, user_id, created_at) VALUES (?,?,?)'
    ).bind(code, userId, nowMs).run();
    return Number(r?.meta?.changes || 0) === 1;
  } catch (e: any) {
    if (/UNIQUE|constraint/i.test(String(e?.message || e))) return false;
    throw e;
  }
}

/** 释放本人 claim（占位失败 / 发权益失败回滚时）。 */
export async function releaseRedeemClaim(db: any, code: string, userId: number): Promise<void> {
  await db.prepare('DELETE FROM redeem_claims WHERE code = ? AND user_id = ?')
    .bind(code, userId).run().catch(() => null);
}

/**
 * 消耗一张券：先占本人 claim（同人并发只赢一笔），再写兑换记录，
 * 最后条件累加用量（总量并发不超发）。任一步失败按日志 id 精确撤销。
 * @param applied 本次实际抵扣的积分（写进日志便于对账）
 * @returns 本次日志 id，回滚时必须带上（按 id 删，绝不按 code+user 批量删）
 */
export async function consumeDiscountCode(
  db: any,
  row: any,
  userId: number,
  applied: number,
  nowMs: number = Date.now(),
): Promise<{ logId: number }> {
  const code = String(row.code || '').toUpperCase();
  if (!(await claimRedeemCode(db, code, userId, nowMs))) {
    throw new Error('coupon_used_by_user');
  }
  let logId = 0;
  try {
    const ins: any = await db.prepare(
      'INSERT INTO redeem_logs (code, user_id, type, subdomain_id, value, created_at) VALUES (?,?,?,?,?,?) RETURNING id'
    ).bind(code, userId, 'points', null, applied, nowMs).first();
    logId = Number(ins?.id || 0);
    if (!logId) throw new Error('coupon_log_failed');
    const upd: any = await db.prepare(
      `UPDATE redeem_codes SET used_count = used_count + 1
        WHERE id = ? AND status = 'active' AND used_count < max_uses
          AND (expires_at IS NULL OR expires_at >= ?)`
    ).bind(row.id, nowMs).run();
    if (Number(upd?.meta?.changes || 0) <= 0) throw new Error('coupon_exhausted');
  } catch (e) {
    if (logId) {
      await db.prepare('DELETE FROM redeem_logs WHERE id = ?').bind(logId).run().catch(() => null);
    }
    await releaseRedeemClaim(db, code, userId);
    throw e;
  }
  return { logId };
}

/**
 * 域名写入失败等场景：把上面的占位完整还回去。
 * 只删本次日志 id 这一行；确实删掉 1 行才递减 used_count 并释放 claim，
 * 避免误删同人另一笔（或历史）记录后还多退一次总量。
 */
export async function rollbackDiscountCode(
  db: any, row: any, userId: number, logId?: number,
): Promise<void> {
  const code = String(row.code || '').toUpperCase();
  let deleted = 0;
  if (logId) {
    const r: any = await db.prepare('DELETE FROM redeem_logs WHERE id = ? AND code = ? AND user_id = ?')
      .bind(logId, code, userId).run().catch(() => null);
    deleted = Number(r?.meta?.changes || 0);
  } else {
    /* 兼容旧调用方（没带 logId）：只删最早一行，仍按 changes 决定递减 */
    const r: any = await db.prepare(
      `DELETE FROM redeem_logs WHERE id = (
         SELECT MIN(id) FROM redeem_logs
          WHERE code = ? AND user_id = ? AND type = 'points' AND subdomain_id IS NULL)`
    ).bind(code, userId).run().catch(() => null);
    deleted = Number(r?.meta?.changes || 0);
  }
  if (deleted === 1) {
    await db.prepare('UPDATE redeem_codes SET used_count = MAX(0, used_count - 1) WHERE id = ?')
      .bind(row.id).run().catch(() => null);
    await releaseRedeemClaim(db, code, userId);
  }
}
