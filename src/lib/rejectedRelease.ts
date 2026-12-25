/**
 * Z.127 · 被驳回（rejected）的域名必须释放名字，别人才能注册
 *
 * 旧行为：AI 同步驳回 / 后台驳回 / 队列驳回都把 subdomains 行留成
 * status='rejected'，fqdn 唯一约束继续占名。lookupLabel 对非本人返回
 * 「该子域名暂不可用（原申请人正在处理）」，提交侧也一并拒绝 ——
 * 名字实际上被永久锁死，原申请人又不一定回来重申请。
 *
 * 新口径：**驳回 = 释放名字**。
 *   · 新驳回不再写 / 不再留 rejected 行（提交侧、aiBatch、后台审核）；
 *   · 查名时存量 rejected 行对任何人 available + reclaimable，
 *     提交时由 createDomainCore 的 dup 清理（含 DNS）真正回收；
 *   · bootstrap 挂一次性 sweep，把历史积压的 rejected 行整批清掉，
 *     不用等别人来抢注才释放。
 * 通知 / 退款 / 审计照旧，只是「驳回记录」不再是一张占名的行。
 */
import { readSetting, invalidateSettings } from './settingsCache.js';

export const REJECTED_SWEEP_KEY = 'rejected_sweep_v1';

/** 条件删除单条被驳回记录（含本地 DNS 镜像）。status 守卫防误删已开通域名。 */
export async function releaseRejectedRow(env: any, row: any): Promise<boolean> {
  const id = Number(row?.id || 0);
  if (!id) return false;
  const res: any = await env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(id).run().catch(() => null);
  void res;
  const del: any = await env.DB.prepare(
    "DELETE FROM subdomains WHERE id = ? AND status = 'rejected'"
  ).bind(id).run();
  return Number(del?.meta?.changes ?? 0) === 1;
}

/**
 * 一次性清理历史 rejected 行。settings marker 抢锁（跨 isolate 原子），
 * 稳态走 settingsCache 零额外 D1；失败撤锁让下个请求重试。
 */
export async function sweepRejected(env: any): Promise<{ swept: boolean; affected: number }> {
  try {
    const hit = await readSetting(env, REJECTED_SWEEP_KEY);
    if (String(hit || '').trim() === '1') return { swept: false, affected: 0 };
  } catch { /* 表未建：继续尝试抢锁 */ }

  let claimed: any;
  try {
    claimed = await env.DB.prepare(
      "INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO NOTHING"
    ).bind(REJECTED_SWEEP_KEY).run();
  } catch { return { swept: false, affected: 0 }; }
  if (Number(claimed?.meta?.changes ?? 0) !== 1) {
    invalidateSettings();
    return { swept: false, affected: 0 };
  }

  try {
    await env.DB.prepare(
      "DELETE FROM dns_records WHERE subdomain_id IN (SELECT id FROM subdomains WHERE status = 'rejected')"
    ).run();
    const res: any = await env.DB.prepare(
      "DELETE FROM subdomains WHERE status = 'rejected'"
    ).run();
    const affected = Number(res?.meta?.changes ?? 0);
    try {
      await env.DB.prepare(
        'INSERT INTO audit_log (user_id, action, target, detail, ip, created_at) VALUES (?,?,?,?,?,?)'
      ).bind(null, 'system.rejected_sweep', 'subdomains',
        `一次性释放被驳回域名，affected=${affected}`, '', Date.now()).run();
    } catch { /* 审计失败不影响清理 */ }
    invalidateSettings();
    return { swept: true, affected };
  } catch {
    try {
      await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(REJECTED_SWEEP_KEY).run();
    } catch { /* 下个 isolate 会看到 claimed 状态 */ }
    invalidateSettings();
    return { swept: false, affected: 0 };
  }
}
