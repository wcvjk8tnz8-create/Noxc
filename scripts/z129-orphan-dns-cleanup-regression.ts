/**
 * Z.129 · 残留 DNS 记录清理运维脚本真跑自测
 *
 * 用本地 mock Cloudflare API（D1 REST + Zones/DNS 记录，GitHub 不上报）
 * 真跑 scripts/z129-orphan-dns-cleanup.ts：
 *   ① 正常执行 → D1 孤儿 2 条、CF 旧记录 3 条真删；新用户同名 / 清单外 /
 *      释放后新建的记录一根不动；审计、marker、Step Summary 齐全
 *   ② 再跑一次 → 幂等锁零改动
 *   ③ 清掉 marker 且审计目标改成别人 → 拒绝执行、零删除
 *   ④ 静态：CI 挂载、Node 24 段、health 防回流、反向对照
 *
 * 运行：npx tsx scripts/z129-orphan-dns-cleanup-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');

const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
const AUDIT_DETAIL = '封禁 een@muse.ai（#401）并释放 5 个域名：a.noxc.uk、b.noxc.uk、c.noxc.uk、yy.noxc.cc、yingying.meoy.top · DNS 4 条 · 合作方镜像 0 条';
const RELEASED_AT = 5000;
raw.exec(`INSERT INTO users (id,email,password_hash,role,status,quota,created_at)
  VALUES (401,'een@muse.ai','H','user','banned',5,1000)`);
raw.exec(`INSERT INTO audit_log (user_id, action, target, detail, created_at)
  VALUES (NULL,'z122.ban_release','een@muse.ai','${AUDIT_DETAIL}',${RELEASED_AT})`);
/* a.noxc.uk 释放后被别人重新注册（id=1），带一条新的本地记录 */
raw.exec(`INSERT INTO subdomains (id,label,root_domain,fqdn,user_id,status,created_at,updated_at)
  VALUES (1,'a','noxc.uk','a.noxc.uk',8,'approved',9000,9000)`);
raw.exec(`INSERT INTO dns_records (id,subdomain_id,cf_record_id,type,host,name,content,created_at,updated_at)
  VALUES (1,1,'ffffffffffffffffffffffffffffffff','A','@','a.noxc.uk','1.1.1.1',9000,9000),
         (2,99,'anyns:xyz','A','@','b.noxc.uk','2.2.2.2',1000,1000),
         (3,98,'cccccccccccccccccccccccccccccccc','TXT','@','c.noxc.uk','v=1',1000,1000),
         (4,1,null,'A','@','other.noxc.uk','3.3.3.3',1000,1000)`);

const BEFORE = '1970-01-01T00:00:01.000Z';
const AFTER = '1970-01-01T00:00:09.000Z';
const zones: Record<string, any[]> = {
  'noxc.uk': [
    { id: 'cf1', name: 'b.noxc.uk', created_on: BEFORE },
    { id: 'cf2', name: 'c.noxc.uk', created_on: BEFORE },
    { id: 'cf3', name: 'a.noxc.uk', created_on: AFTER },
    { id: 'cf4', name: 'zz.noxc.uk', created_on: BEFORE },
  ],
  'noxc.cc': [{ id: 'cf5', name: 'yy.noxc.cc', created_on: BEFORE }],
  'meoy.top': [],
};
const ZHEX: Record<string, string> = {
  'noxc.uk': 'a'.repeat(32), 'noxc.cc': 'b'.repeat(32), 'meoy.top': 'c'.repeat(32),
};
const HEXROOT: Record<string, string> = Object.fromEntries(Object.entries(ZHEX).map(([k, v]) => [v, k]));
let cfDeletes = 0; let zoneFail = false;
const server = http.createServer((req, res) => {
  const send = (code: number, obj: any) => {
    res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj));
  };
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/accounts/acc/d1/database') {
    return send(200, { success: true, result: [{ name: 'subdomain-hub-db', uuid: 'db-uuid' }] });
  }
  if (req.method === 'GET' && url.pathname === '/zones') {
    const name = url.searchParams.get('name') || '';
    if (zoneFail && name === 'noxc.cc') return send(500, { success: false, errors: [{ message: 'zone api down' }] });
    /* 不带 name = 分页列账号可见 Zone（v2 主路径） */
    if (!name) return send(200, { success: true, result: Object.keys(zones).map((z) => ({ id: ZHEX[z], name: z })) });
    return send(200, { success: true, result: name in zones ? [{ id: ZHEX[name] }] : [] });
  }
  const listM = /^\/zones\/([^/]+)\/dns_records$/.exec(url.pathname);
  if (req.method === 'GET' && listM) {
    return send(200, { success: true, result: zones[HEXROOT[decodeURIComponent(listM[1])]] || [] });
  }
  const delM = /^\/zones\/([^/]+)\/dns_records\/([^/]+)$/.exec(url.pathname);
  if (req.method === 'DELETE' && delM) {
    const root = HEXROOT[decodeURIComponent(delM[1])]; const id = delM[2];
    const i = (zones[root] || []).findIndex((r: any) => r.id === id);
    if (i < 0) return send(404, { success: false, errors: [{ message: 'not found' }] });
    zones[root].splice(i, 1); cfDeletes++;
    return send(200, { success: true, result: { id } });
  }
  if (req.method === 'POST' && url.pathname === '/accounts/acc/d1/database/db-uuid/query') {
    let body = '';
    req.on('data', (d) => body += d);
    req.on('end', () => {
      try {
        const sql = JSON.parse(body).sql as string;
        const stmt = raw.prepare(sql);
        const results = /^\s*(SELECT|PRAGMA)/i.test(sql) ? stmt.all() : (stmt.run(), []);
        send(200, { success: true, result: [{ results, success: true, meta: {} }] });
      } catch (e: any) { send(200, { success: false, errors: [{ message: e.message }] }); }
    });
    return;
  }
  send(404, { success: false, errors: [{ message: 'unknown mock path ' + url.pathname }] });
});

const n = (sql: string) => Number((raw.prepare(sql).get() as any)?.n ?? 0);
async function runScript(): Promise<{ code: number; out: string }> {
  const summary = `${os.tmpdir()}/z129-summary-${Date.now()}-${Math.random()}.md`;
  const child = spawn('npx', ['tsx', 'scripts/z129-orphan-dns-cleanup.ts'], {
    env: { ...process.env,
      CLOUDFLARE_API_BASE: `http://127.0.0.1:${(server.address() as any).port}`,
      CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_API_TOKEN: 'tok',
      D1_DATABASE_NAME: 'subdomain-hub-db', D1_DATABASE_ID: '',
      GITHUB_STEP_SUMMARY: summary, GITHUB_TOKEN: '', GITHUB_REPOSITORY: '',
      CF_ZONE_IDS: Object.entries(ZHEX).map(([k, v]) => `${k}:${v}`).join(','),
    }, cwd: process.cwd(),
  });
  let out = '';
  child.stdout.on('data', (d) => out += d);
  child.stderr.on('data', (d) => out += d);
  const code: number = await new Promise((resolve) => child.on('close', (c) => resolve(c ?? -1)));
  if (fs.existsSync(summary)) { out += '\n[SUMMARY]\n' + fs.readFileSync(summary, 'utf8'); fs.unlinkSync(summary); }
  return { code, out };
}

async function main() {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));

  /* ① 正常执行 */
  let r = await runScript();
  check(r.code === 0, 'A1 清理脚本正常退出（' + r.code + '）' + (r.code ? '\n' + r.out.slice(-1200) : ''));
  check(n("SELECT COUNT(*) AS n FROM dns_records WHERE subdomain_id NOT IN (SELECT id FROM subdomains)") === 0,
    'A2 D1 孤儿 DNS 记录 2 条全删（含非 CF 32 位 id 的 anyns 残留）');
  check(n('SELECT COUNT(*) AS n FROM dns_records') === 2
    && n("SELECT COUNT(*) AS n FROM dns_records WHERE name='a.noxc.uk'") === 1
    && n("SELECT COUNT(*) AS n FROM dns_records WHERE name='other.noxc.uk'") === 1,
    'A3 新用户同名记录与清单外记录一根不动');
  check(cfDeletes === 3 && zones['noxc.cc'].length === 0
    && zones['noxc.uk'].some((x: any) => x.id === 'cf3')
    && zones['noxc.uk'].some((x: any) => x.id === 'cf4')
    && !zones['noxc.uk'].some((x: any) => x.id === 'cf1' || x.id === 'cf2'),
    'A4 CF 只删 3 条早于释放时刻且命中清单的旧记录；释放后新建的 cf3 与清单外 cf4 都保留');
  check(n("SELECT COUNT(*) AS n FROM audit_log WHERE action='z129.orphan_dns_cleanup'") === 1
    && n("SELECT COUNT(*) AS n FROM settings WHERE key='z129_orphan_dns_cleanup_v3'") === 1,
    'A5 审计与幂等锁各写一条');
  const marker = String((raw.prepare("SELECT value FROM settings WHERE key='z129_orphan_dns_cleanup_v3'").get() as any).value);
  const rep = JSON.parse(marker);
  check(rep.d1OrphansRemoved === 2 && rep.cfRecordsRemoved === 3
    && rep.skippedReRegistered.includes('a.noxc.uk') && rep.targetFqdns === 5,
    'A6 报告如实记录删除数 / 跳过已重新注册 / 目标清单大小');
  check(rep.configuredZoneSources?.some((s: string) => s.includes('vars.CF_ZONE_IDS'))
    && rep.zoneLookup['noxc.uk'] === 'configured-id'
    && rep.zoneLookup['noxc.cc'] === 'configured-id',
    'A6c v3 走站点已配置 Zone ID 直连，不再依赖 ?name= 查 Zone');
  check(Array.isArray(rep.visibleZones) && rep.visibleZones.length === 3
    && rep.zoneLookup['noxc.uk'] === 'configured-id' && !!rep.d1Check
    && rep.d1Check.user?.status === 'banned' && rep.d1Check.domainsOfUser === 0
    && rep.d1Check.dnsRowsMatchingTarget === 0 && rep.d1Check.orphanDnsRows === 0,
    'A6b v2 报告含可见 Zone 清单、逐后缀命中结果与 D1 真相核对');
  check(/Z\.129 残留 DNS 记录清理报告/.test(r.out) && /D1 孤儿记录删除 2 条/.test(r.out),
    'A7 Step Summary 写明实际删除量');

  /* ② 幂等 */
  const before = JSON.stringify(zones);
  r = await runScript();
  check(r.code === 0 && /已执行过，本次跳过/.test(r.out) && JSON.stringify(zones) === before
    && cfDeletes === 3 && n("SELECT COUNT(*) AS n FROM audit_log WHERE action='z129.orphan_dns_cleanup'") === 1,
    'A8 重复执行零改动（不重复删、不重复写审计）');

  /* ③ 目标不符拒绝执行 */
  raw.exec("DELETE FROM settings WHERE key='z129_orphan_dns_cleanup_v3'");
  raw.exec("UPDATE audit_log SET target='someone@example.com' WHERE action='z122.ban_release'");
  r = await runScript();
  check(r.code !== 0 && /拒绝执行/.test(r.out) && cfDeletes === 3
    && n("SELECT COUNT(*) AS n FROM audit_log WHERE action='z129.orphan_dns_cleanup'") === 1,
    'A9 审计目标不是 een@muse.ai 时拒绝执行且零删除');
  raw.exec("UPDATE audit_log SET target='een@muse.ai' WHERE action='z122.ban_release'");

  /* ④ zone 失败只告警不阻断 */
  zoneFail = true;
  zones['meoy.top'] = [{ id: 'cf6', name: 'yingying.meoy.top', created_on: BEFORE }];
  r = await runScript();
  check(r.code === 0 && /告警/.test(r.out) && zones['meoy.top'].length === 0,
    'A10 某个 Zone 接口失败只记告警，其余 Zone 继续清理');

  /* 静态守门 */
  const ci = read('.github/workflows/deploy.yml'), hc = read('scripts/health-check.ts');
  const src = read('scripts/z129-orphan-dns-cleanup.ts');
  check(/z129-orphan-dns-cleanup\.ts/.test(ci) && /z129-orphan-dns-cleanup-regression\.ts/.test(ci),
    'B1 清理与真跑回归都挂进 CI');
  check(ci.indexOf('z129-orphan-dns-cleanup-regression.ts') > ci.indexOf('切换 Node 24')
    && ci.indexOf('z129-orphan-dns-cleanup-regression.ts') < ci.indexOf('切回 Node 20（构建与部署沿用既有版本）'),
    'B2 回归留在 Node 24 段（node:sqlite 需要 22.5+）');
  check(/Z\.129/.test(hc) && /z129-orphan-dns-cleanup/.test(hc), 'B3 health-check 防回流');
  check(/created >= releasedAt/.test(src) && /subdomain_id NOT IN \(SELECT id FROM subdomains\)/.test(src)
    && /FQDN_RE/.test(src) && /z122\.ban_release/.test(src),
    'B4 时间护栏 / 孤儿限定 / fqdn 白名单 / 审计来源四处不可绕过');
  check(/visibleZones\(\)/.test(src) && /configuredZones\(\)/.test(src)
    && /configured-id/.test(src) && /z129_orphan_dns_cleanup_v3/.test(src),
    'B4b v3 优先站点已配 Zone ID，幂等锁换新 key 保证重跑一轮');
  check(src.replace('z122.ban_release', '') !== src && src.replace('FQDN_RE', '') !== src,
    'B5 反向：撤掉审计来源或白名单，A1 / B4 必失败');

  server.close();
}
main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.129 残留 DNS 清理回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
