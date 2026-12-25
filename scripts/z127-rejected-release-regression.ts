/**
 * Z.127 · 被驳回（rejected）的域名重新释放（专项回归）
 *
 * 站长：「rejected 的域名要重新释放 不然别人无法注册」。
 * 旧行为：驳回留一行 status='rejected' 占住 fqdn 唯一约束，
 * lookupLabel 对非本人回「暂不可用（原申请人正在处理）」。
 *
 * 真跑 releaseRejectedRow / sweepRejected（纯 JS MemDB，兼容 CI Node 20），
 * 加静态契约与反向对照；不依赖线上库。
 */
import fs from 'node:fs';
import { releaseRejectedRow, sweepRejected, REJECTED_SWEEP_KEY } from '../src/lib/rejectedRelease.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

/* ── A. 静态契约 ── */
const core = read('src/routes/subdomains.ts');
const batch = read('src/lib/aiBatch.ts');
const admin = read('src/routes/admin.ts');
const boot = read('src/middleware/bootstrap.ts');
const ci = read('.github/workflows/deploy.yml');
check(/Z\.127/.test(core) && /status: 'rejected'[\s\S]{0,240}reclaimable: true/.test(core)
  && !core.includes('暂不可用（原申请人正在处理）'),
  'A1 查名对任何人放行被驳回名称，不再回「原申请人正在处理」');
check(/if \(!aiRejected\) \{[\s\S]{0,900}INSERT INTO subdomains/.test(core)
  && /const createdId = res/.test(core),
  'A2 AI 同步驳回不写 subdomains 行，结果返回空 id');
check(/subdomain\.rejected-release/.test(core)
  && /被驳回同名记录一律回收/.test(core),
  'A3 存量 rejected 行在任何人注册同名时回收（含 DNS）');
check(/releaseRejectedRow/.test(batch) && /releaseRejectedRow/.test(admin)
  && /sweepRejected/.test(boot),
  'A4 队列驳回 / 后台驳回 / 启动引导三处都接释放');
check(/z127-rejected-release-regression\.ts/.test(ci),
  'A5 专项回归挂进 CI');

/* ── B. 真跑单条释放（纯 JS MemDB） ── */
function makeEnv() {
  const subs: any[] = [];
  const recs: any[] = [];
  const settings = new Map<string, string>();
  const audit: any[] = [];
  const calls: string[] = [];
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  const exec = (sql: string, args: any[]) => {
    const s = norm(sql); calls.push(s);
    let changes = 0; const rows: any[] = [];
    if (/^SELECT key, value FROM settings$/.test(s)) {
      for (const [key, value] of settings) rows.push({ key, value });
    } else if (/^INSERT INTO settings\(key, value\) VALUES \(\?, '1'\) ON CONFLICT\(key\) DO NOTHING/.test(s)) {
      const k = String(args[0]);
      if (!settings.has(k)) { settings.set(k, '1'); changes = 1; }
    } else if (/^DELETE FROM settings WHERE key = \?/.test(s)) {
      changes = settings.delete(String(args[0])) ? 1 : 0;
    } else if (/^DELETE FROM dns_records WHERE subdomain_id = \?/.test(s)) {
      const before = recs.length;
      for (let i = recs.length - 1; i >= 0; i--) if (recs[i].subdomain_id === Number(args[0])) recs.splice(i, 1);
      changes = before - recs.length;
    } else if (/^DELETE FROM dns_records WHERE subdomain_id IN/.test(s)) {
      const ids = new Set(subs.filter((x) => x.status === 'rejected').map((x) => x.id));
      const before = recs.length;
      for (let i = recs.length - 1; i >= 0; i--) if (ids.has(recs[i].subdomain_id)) recs.splice(i, 1);
      changes = before - recs.length;
    } else if (/^DELETE FROM subdomains WHERE id = \? AND status = 'rejected'/.test(s)) {
      const i = subs.findIndex((x) => x.id === Number(args[0]) && x.status === 'rejected');
      if (i >= 0) { subs.splice(i, 1); changes = 1; }
    } else if (/^DELETE FROM subdomains WHERE status = 'rejected'/.test(s)) {
      const before = subs.length;
      for (let i = subs.length - 1; i >= 0; i--) if (subs[i].status === 'rejected') subs.splice(i, 1);
      changes = before - subs.length;
    } else if (/^INSERT INTO audit_log /.test(s)) {
      audit.push({ action: args[1], detail: args[3] }); changes = 1;
    }
    return { rows, changes };
  };
  const wrap = (sql: string, args: any[]) => ({
    first: async () => exec(sql, args).rows[0] ?? null,
    all: async () => ({ results: exec(sql, args).rows }),
    run: async () => ({ meta: { changes: exec(sql, args).changes, last_row_id: 0 } }),
  });
  const DB = { prepare(sql: string) { const w = wrap(sql, []); return { bind: (...a: any[]) => wrap(sql, a), ...w }; } };
  return { env: { DB } as any, subs, recs, settings, audit, calls };
}

{
  const e = makeEnv();
  e.subs.push({ id: 1, status: 'rejected', fqdn: 'a.noxc.uk' },
              { id: 2, status: 'approved', fqdn: 'b.noxc.uk' });
  e.recs.push({ subdomain_id: 1 }, { subdomain_id: 2 });
  invalidateSettings();
  const done = await releaseRejectedRow(e.env, { id: 1 });
  check(done && e.subs.length === 1 && e.subs[0].status === 'approved',
    'B1 条件删除只清驳回行，已开通域名不受影响');
  check(e.recs.length === 1 && e.recs[0].subdomain_id === 2,
    'B2 驳回行的 DNS 镜像一并清掉，别人域名的记录不动');
  const again = await releaseRejectedRow(e.env, { id: 2 });
  check(again === false && e.subs.length === 1, 'B3 status 守卫：approved 行删不动');
}

/* ── C. 真跑整批 sweep（一次性 / 并发 / 失败重试） ── */
{
  const e = makeEnv();
  e.subs.push({ id: 3, status: 'rejected' }, { id: 4, status: 'rejected' }, { id: 5, status: 'pending' });
  e.recs.push({ subdomain_id: 3 }, { subdomain_id: 5 });
  invalidateSettings();
  const r1 = await sweepRejected(e.env);
  check(r1.swept === true && r1.affected === 2 && e.subs.length === 1
    && e.subs[0].status === 'pending' && e.recs.length === 1,
    'C1 一次性清空历史驳回行与其 DNS，pending 保留');
  check(e.settings.get(REJECTED_SWEEP_KEY) === '1'
    && e.audit.some((a) => a.action === 'system.rejected_sweep'), 'C2 marker 落库 + 系统审计留痕');
  invalidateSettings();
  const r2 = await sweepRejected(e.env);
  check(r2.swept === false && r2.affected === 0, 'C3 稳态 marker 命中直接跳过，不重复扫');
  invalidateSettings();
  e.settings.delete(REJECTED_SWEEP_KEY);
  e.subs.push({ id: 6, status: 'rejected' });
  const r3 = await sweepRejected(e.env);
  check(r3.swept === true && r3.affected === 1 && e.subs.length === 1,
    'C4 marker 被撤后下个请求能重试，不吞掉清理');
}
{
  /* 并发：两个 isolate 同时抢锁，只有赢家执行 DELETE */
  const e = makeEnv();
  e.subs.push({ id: 7, status: 'rejected' });
  invalidateSettings();
  const [a, b] = await Promise.all([sweepRejected(e.env), sweepRejected(e.env)]);
  check((a.swept ? 1 : 0) + (b.swept ? 1 : 0) === 1 && e.subs.length === 0,
    'C5 跨 isolate 原子锁：只有一个赢家执行清理');
}

/* ── D. 反向对照 ── */
check(core.replace('reclaimable: true', 'reclaimable: false') !== core
  && admin.replace(/releaseRejectedRow\(c\.env, sub\);/, '') !== admin,
  'D1 撤掉 reclaimable / 后台释放会被 A1、A4 抓到');
check(read('src/lib/rejectedRelease.ts').includes("AND status = 'rejected'"),
  'D2 删除带 status 守卫，不存在误删开通域名的旁路');

for (const m of bad) console.log('  ✗ ' + m);
console.log(`Z.127 驳回域名释放回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
