/**
 * Z.130 · 后端 DNS 残留清理真跑自测（mock D1 REST + Spaceship + AnyNS）
 *
 * 真跑 scripts/z130-provider-dns-purge.ts：
 *   ① 正常：按 root_dns_backends 分发，Spaceship 4 条 + AnyNS 1 条真删，
 *      清单外记录不动，凭据不落日志/报告，审计与锁齐全
 *   ② 再跑：幂等零改动
 *   ③ 审计目标换成别人：拒绝执行且零删除
 *   ④ 静态：CI / health 防回流、Node 24 段、反向对照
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
raw.exec(`INSERT INTO audit_log (user_id, action, target, detail, created_at)
  VALUES (NULL,'z122.ban_release','een@muse.ai',
  '封禁 een@muse.ai（#401）并释放 5 个域名：a.noxc.uk、b.noxc.uk、yy.noxc.cc、yingying.meoy.top、x.nloc.im · DNS 5 条 · 合作方镜像 0 条',5000)`);
raw.exec(`INSERT OR REPLACE INTO settings (key,value) VALUES
  ('spaceship_api_key','sk_test'),('spaceship_api_secret','ss_test'),
  ('anyns_api_token','nhtdns_test'),
  ('root_dns_backends','noxc.uk:spaceship,noxc.cc:spaceship,meoy.top:anyns,nloc.im:spaceship')`);

const sp: Record<string, any[]> = {
  'noxc.uk': [
    { name: 'a', type: 'A', address: '1.1.1.1' },
    { name: 'b', type: 'TXT', value: 'v=1' },
    { name: 'keep', type: 'A', address: '2.2.2.2' },
  ],
  'noxc.cc': [{ name: 'yy', type: 'A', address: '3.3.3.3' }],
  'nloc.im': [{ name: 'x', type: 'A', address: '4.4.4.4' }],
};
const anyns: any[] = [
  { id: 11, name: 'yingying', type: 'A', value: '5.5.5.5' },
  { id: 12, name: 'other', type: 'A', value: '6.6.6.6' },
];
let spDeletes = 0; let anDeletes = 0;
const server = http.createServer((req, res) => {
  const send = (code: number, obj: any) => {
    res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj));
  };
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/accounts/acc/d1/database') {
    return send(200, { success: true, result: [{ name: 'subdomain-hub-db', uuid: 'db-uuid' }] });
  }
  if (req.method === 'POST' && url.pathname === '/accounts/acc/d1/database/db-uuid/query') {
    let body = ''; req.on('data', (d) => body += d);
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
  const spM = /^\/v1\/dns\/records\/([^/]+)$/.exec(url.pathname);
  if (spM) {
    const root = decodeURIComponent(spM[1]);
    if (req.method === 'GET') return send(200, { items: sp[root] || [] });
    if (req.method === 'DELETE') {
      let body = ''; req.on('data', (d) => body += d);
      req.on('end', () => {
        const arr = (() => { try { const j = JSON.parse(body); return Array.isArray(j) ? j : j.items || []; } catch { return []; } })();
        for (const r of arr) {
          const i = (sp[root] || []).findIndex((x: any) => x.name === r.name && x.type === r.type);
          if (i >= 0) { sp[root].splice(i, 1); spDeletes++; }
        }
        send(200, { success: true });
      });
      return;
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/dns/v1/zones') {
    return send(200, { data: { zones: [{ id: '4821', zone_name: 'meoy.top.' }] } });
  }
  if (req.method === 'GET' && url.pathname === '/api/dns/v1/zones/4821/records') {
    return send(200, { records: anyns });
  }
  const anM = /^\/api\/dns\/v1\/zones\/4821\/records\/(\d+)$/.exec(url.pathname);
  if (req.method === 'DELETE' && anM) {
    const i = anyns.findIndex((x: any) => String(x.id) === anM[1]);
    if (i >= 0) { anyns.splice(i, 1); anDeletes++; }
    return send(200, { success: true });
  }
  send(404, { success: false, message: 'unknown mock path ' + url.pathname });
});

const n = (sql: string) => Number((raw.prepare(sql).get() as any)?.n ?? 0);
async function runScript(): Promise<{ code: number; out: string }> {
  const summary = `${os.tmpdir()}/z130-summary-${Date.now()}-${Math.random()}.md`;
  const child = spawn('npx', ['tsx', 'scripts/z130-provider-dns-purge.ts'], {
    env: { ...process.env,
      CLOUDFLARE_API_BASE: `http://127.0.0.1:${(server.address() as any).port}`,
      SPACESHIP_API_BASE: `http://127.0.0.1:${(server.address() as any).port}`,
      ANYNS_API_BASE: `http://127.0.0.1:${(server.address() as any).port}`,
      CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_API_TOKEN: 'tok',
      D1_DATABASE_NAME: 'subdomain-hub-db', D1_DATABASE_ID: '',
      GITHUB_STEP_SUMMARY: summary, GITHUB_TOKEN: '', GITHUB_REPOSITORY: '',
      SPACESHIP_API_URL: '', SPACESHIP_API_KEY: '', SPACESHIP_API_SECRET: '', ANYNS_API_TOKEN: '',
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
  raw.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('spaceship_api_url',?)")
    .run(`http://127.0.0.1:${(server.address() as any).port}`);
  let r = await runScript();
  check(r.code === 0, 'A1 清理脚本正常退出（' + r.code + '）' + (r.code ? '\n' + r.out.slice(-1200) : ''));
  check(spDeletes === 4 && anDeletes === 1, `A2 Spaceship 4 条 + AnyNS 1 条真删（实测 ${spDeletes}/${anDeletes}）`);
  check(sp['noxc.uk'].length === 1 && sp['noxc.uk'][0].name === 'keep'
    && sp['noxc.cc'].length === 0 && sp['nloc.im'].length === 0
    && anyns.length === 1 && anyns[0].name === 'other',
    'A3 清单外的 keep / other 记录一根不动');
  check(!/sk_test|ss_test|nhtdns_test/.test(r.out),
    'A4 凭据绝不出现在日志 / Step Summary');
  const marker = String((raw.prepare("SELECT value FROM settings WHERE key='z130_provider_dns_purge_v3'").get() as any)?.value || '');
  const rep = JSON.parse(marker);
  check(rep.totalDeleted === 5 && rep.totalScanned === 7 && rep.targetFqdns === 5
    && rep.credentials.spaceship === true && rep.credentials.anyns === true
    && rep.roots['noxc.uk'].backend === 'spaceship' && rep.roots['meoy.top'].backend === 'anyns'
    && rep.roots['meoy.top'].zoneSource === 'zone-list' && rep.anynsZones?.anynsZoneCount === 1
    && rep.anynsZones.anynsZoneNames[0] === 'meoy.top'
    && !/sk_test|ss_test|nhtdns_test/.test(marker),
    'A5 报告按后端逐根记录扫描/删除数，credentials 只回布尔');
  check(n("SELECT COUNT(*) AS n FROM audit_log WHERE action='z130.provider_dns_purge'") === 1
    && /Z\.130 后端 DNS 残留清理报告/.test(r.out), 'A6 审计与 Step Summary 留痕');

  r = await runScript();
  check(r.code === 0 && /已执行过，本次跳过/.test(r.out) && spDeletes === 4 && anDeletes === 1
    && n("SELECT COUNT(*) AS n FROM audit_log WHERE action='z130.provider_dns_purge'") === 1,
    'A7 重复执行零改动');

  raw.exec("DELETE FROM settings WHERE key='z130_provider_dns_purge_v3'");
  raw.exec("UPDATE audit_log SET target='someone@example.com' WHERE action='z122.ban_release'");
  r = await runScript();
  check(r.code !== 0 && /拒绝执行/.test(r.out) && spDeletes === 4 && anDeletes === 1,
    'A8 审计目标不符时拒绝执行且零删除');

  const ci = read('.github/workflows/deploy.yml'), hc = read('scripts/health-check.ts');
  const src = read('scripts/z130-provider-dns-purge.ts');
  check(/z130-provider-dns-purge\.ts/.test(ci) && /z130-provider-dns-purge-regression\.ts/.test(ci),
    'B1 清理与真跑回归都挂进 CI');
  check(ci.indexOf('z130-provider-dns-purge-regression.ts') > ci.indexOf('切换 Node 24')
    && ci.indexOf('z130-provider-dns-purge-regression.ts') < ci.indexOf('切回 Node 20（构建与部署沿用既有版本）'),
    'B2 回归留在 Node 24 段');
  check(/Z\.130/.test(hc) && /z130-provider-dns-purge/.test(hc), 'B3 health-check 防回流');
  check(/absoluteName/.test(src) && /zoneHints\(/.test(src) && /function asArray/.test(src)
    && /const norm =/.test(src)
    && /root_dns_backends/.test(src) && /'DELETE'/.test(src)
    && /z122\.ban_release/.test(src) && /z130_provider_dns_purge_v3/.test(src),
    'B4 名字归一 / 后端分发 / 删除 / 审计来源 / 幂等锁不可绕过');
  check(src.replace('z122.ban_release', '') !== src && src.replace('absoluteName', '') !== src,
    'B5 反向：撤掉审计来源或名字归一，A1 / B4 必失败');
  server.close();
}
main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.130 后端 DNS 清理回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
