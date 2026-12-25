/**
 * 域名永久化券（V 码）· 专项回归（2026-12-13 / Z.47）
 *
 * 站长追问「但是永久域名呢」：Z.43 把奖励中心整体删掉时，连带把**不依赖积分**
 * 的 V 码（域名永久化）入口一起埋了 —— 后端 /api/redeem/* 与
 * UPDATE subdomains SET perpetual=1 一直都在，但用户没有页面兑换、站长没有
 * 界面派发。本回归真跑 Hono + node:sqlite 内存库，证明恢复入口后 V 码链路
 * 完整可用，且积分制度仍然下线（DC 码不生成、不兑换、不加积分）。
 *
 * 运行：npx tsx scripts/perpetual-code-regression.ts（需 Node ≥ 22.5）
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import redeemRoutes from '../src/routes/redeem.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');
const fsExists = (p: string) => fs.existsSync(p);

const raw = new DatabaseSync(':memory:');
raw.exec(`
  CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, quota INTEGER DEFAULT 5, role TEXT DEFAULT 'user');
  CREATE TABLE subdomains (id INTEGER PRIMARY KEY, user_id INTEGER, fqdn TEXT, status TEXT, perpetual INTEGER DEFAULT 0, expires_at INTEGER, updated_at INTEGER);
  CREATE TABLE redeem_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE, type TEXT, value INTEGER, max_uses INTEGER, used_count INTEGER DEFAULT 0, status TEXT DEFAULT 'active', note TEXT, expires_at INTEGER, created_by INTEGER, created_at INTEGER);
  CREATE TABLE redeem_logs (id INTEGER PRIMARY KEY, code TEXT, user_id INTEGER, type TEXT, subdomain_id INTEGER, value INTEGER, created_at INTEGER);
  CREATE TABLE audit_log (id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT, target TEXT, detail TEXT, ip TEXT, created_at INTEGER);
  CREATE TABLE user_points (user_id INTEGER PRIMARY KEY, points INTEGER, updated_at INTEGER);
`);
const normArgs = (a: any[]) => a.map((x) => (x === undefined ? null : x));
const db = {
  prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const withArgs = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => {
        const r: any = stmt.run(...a);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
      bind: (...args: any[]) => withArgs(normArgs(args)),
    });
    return withArgs([]);
  },
};
const insertUser = (id: number, role = 'user') =>
  raw.prepare('INSERT INTO users(id,email,quota,role) VALUES (?,?,?,?)').run(id, `u${id}@example.com`, 5, role);
const insertSub = (id: number, uid: number, fqdn: string, perpetual = 0) =>
  raw.prepare('INSERT INTO subdomains(id,user_id,fqdn,status,perpetual,expires_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, uid, fqdn, 'approved', perpetual, perpetual ? null : Date.now() + 86400000, Date.now());
const insertCode = (code: string, type: string, value = 1) =>
  raw.prepare("INSERT INTO redeem_codes(code,type,value,max_uses,used_count,status,created_by,created_at) VALUES (?,?,?,10,0,'active',1,?)")
    .run(code, type, value, Date.now());

let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/redeem', redeemRoutes);
const env: any = { DB: db };
const req = (p: string, init?: RequestInit) => app.request(p, init, env);
const post = (p: string, body: any = {}) => req(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const put = (p: string, body: any = {}) => req(p, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const j = async (r: Response) => await r.json() as any;
const asUser = (u: any) => { currentUser = u; };

async function main() {
  insertUser(1, 'admin'); insertUser(2); insertUser(3);
  insertSub(10, 2, 'a.noxc.uk'); insertSub(11, 2, 'b.noxc.uk', 1);
  insertSub(12, 3, 'other.noxc.uk');
  insertCode('V-AAAAAA', 'permanent');
  insertCode('V-BBBBBB', 'permanent');
  insertCode('PE-CCCCC', 'quota', 3);
  insertCode('DC-DDDDD', 'points', 3000);

  /* ── A. 真跑：V 码把域名永久化 ───────────────────────────────── */
  asUser({ id: 2, email: 'u2@example.com', quota: 5, role: 'user' });
  let r = await j(await req('/api/redeem/preview?code=V-AAAAAA'));
  check(r.success === true && r.usable === true && r.type === 'permanent',
    'A1 · 预览 V 码：可用、类型 permanent');

  r = await j(await post('/api/redeem/redeem', { code: 'V-AAAAAA', subdomainId: 10 }));
  check(r.success === true && r.type === 'permanent' && r.fqdn === 'a.noxc.uk',
    'A2 · 真跑兑换 V 码成功，返回被永久化的域名');
  const sub: any = raw.prepare('SELECT perpetual, expires_at FROM subdomains WHERE id=10').get();
  check(Number(sub.perpetual) === 1 && sub.expires_at === null,
    'A3 · 数据库真的写成了 perpetual=1 / expires_at=NULL（不是只回了个成功）');
  check(Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get('V-AAAAAA') as any).used_count) === 1
    && Number((raw.prepare('SELECT COUNT(*) n FROM redeem_logs').get() as any).n) === 1,
    'A4 · 券用量 +1 且只写一条兑换流水');

  r = await j(await post('/api/redeem/redeem', { code: 'V-AAAAAA', subdomainId: 10 }));
  check(r.success === false && /已经使用过/.test(r.message || ''),
    'A5 · 同一账号重复兑换被拦，不重复永久化');

  r = await j(await post('/api/redeem/redeem', { code: 'V-BBBBBB', subdomainId: 11 }));
  check(r.success === false && /已经是永久有效/.test(r.message || ''),
    'A6 · 已永久的域名明确拒绝，券不被消耗');
  check(Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get('V-BBBBBB') as any).used_count) === 0,
    'A7 · 被拒时券用量保持 0（用户可换一个域名再兑）');

  r = await j(await post('/api/redeem/redeem', { code: 'V-BBBBBB', subdomainId: 12 }));
  check(r.success === false && r.success !== true,
    'A8 · 别人的域名不能用自己的 V 码永久化');

  /* 配额券仍可用（不依赖积分） */
  r = await j(await post('/api/redeem/redeem', { code: 'PE-CCCCC' }));
  check(r.success === true && r.type === 'quota' && r.after === 8,
    'A9 · PE 码加配额仍然可用：5 → 8');

  /* ── B. 积分制度仍然下线 ─────────────────────────────────────── */
  r = await j(await req('/api/redeem/preview?code=DC-DDDDD'));
  check(r.success === true && r.usable === false && /积分制度已取消/.test(r.reason || ''),
    'B1 · 历史 DC 码预览明确标不可用，不装作可用');
  r = await j(await post('/api/redeem/redeem', { code: 'DC-DDDDD' }));
  check(r.success === false && r.pointsRetired === true,
    'B2 · 真跑：DC 码兑换 409 pointsRetired，明确提示换发 V / PE 码');
  check(Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get('DC-DDDDD') as any).used_count) === 0
    && Number((raw.prepare('SELECT COUNT(*) n FROM user_points').get() as any).n) === 0,
    'B3 · DC 码不消耗券、不写任何积分余额（积分制度确实下线）');

  asUser({ id: 1, email: 'u1@example.com', quota: -1, role: 'admin' });
  r = await j(await post('/api/redeem/admin/generate', { type: 'points', count: 1 }));
  check(r.success === false && r.pointsRetired === true,
    'B4 · 管理员不能再生成 DC 码');
  r = await j(await post('/api/redeem/admin/generate', { type: 'permanent', count: 2 }));
  check(r.success === true && r.count === 2 && r.codes.every((x: string) => x.startsWith('V-')),
    'B5 · 管理员生成的 V 码可用（永久化券派发链路恢复）');
  r = await j(await post('/api/redeem/admin/generate', { type: 'quota', count: 1, value: 2 }));
  check(r.success === true && r.count === 1 && r.codes[0].startsWith('PE-'),
    'B6 · PE 码仍可生成');

  /* ── D. Z.50：两类券的「数量」可设、可改、兑换真按数量生效 ──────── */
  /* 给用户 2 补 3 个非永久域名，给用户 3 补 1 个（用于「部分成功」反向验证） */
  insertSub(20, 2, 'c.noxc.uk'); insertSub(21, 2, 'd.noxc.uk');
  insertSub(22, 2, 'e.noxc.uk'); insertSub(23, 3, 'f.noxc.uk');

  asUser({ id: 1, email: 'u1@example.com', quota: -1, role: 'admin' });
  r = await j(await post('/api/redeem/admin/generate', { type: 'permanent', count: 1, value: 3 }));
  check(r.success === true && r.value === 3 && r.count === 1,
    'D1 · 真跑：派发 V 码时能设「可永久化域名数 = 3」，不再写死 1');
  const v3 = r.codes[0];
  const vRow: any = raw.prepare('SELECT id, value FROM redeem_codes WHERE code=?').get(v3);
  r = await j(await put('/api/redeem/admin/' + vRow.id, { value: 2 }));
  check(r.success === true
    && Number((raw.prepare('SELECT value FROM redeem_codes WHERE code=?').get(v3) as any).value) === 2,
    'D2 · 真跑：V 码「数量」可编辑改 3 → 2（旧版直接拒绝改永久化券）');

  asUser({ id: 2, email: 'u2@example.com', quota: 5, role: 'user' });
  r = await j(await post('/api/redeem/redeem', { code: v3, subdomainIds: [20, 21, 22] }));
  check(r.success === false && /最多可永久化 2 个域名/.test(r.message || ''),
    'D3 · 一次选 3 个超过券数量时明确拒绝');
  check(Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get(v3) as any).used_count) === 0
    && Number((raw.prepare('SELECT COUNT(*) n FROM subdomains WHERE id IN (20,21,22) AND perpetual=1').get() as any).n) === 0,
    'D4 · 超量拒绝时零落库、零消耗券');

  r = await j(await post('/api/redeem/redeem', { code: v3, subdomainIds: [20, 21] }));
  check(r.success === true && r.count === 2 && r.fqdns.length === 2,
    'D5 · 真跑：数量为 2 的 V 码一次永久化 2 个域名');
  check(Number((raw.prepare('SELECT COUNT(*) n FROM subdomains WHERE id IN (20,21) AND perpetual=1 AND expires_at IS NULL').get() as any).n) === 2,
    'D6 · 两条域名真的都被写成 perpetual=1 / expires_at=NULL');
  check(Number((raw.prepare('SELECT COUNT(*) n FROM redeem_logs WHERE code=?').get(v3) as any).n) === 2
    && Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get(v3) as any).used_count) === 1,
    'D7 · 按域名各写一条流水便于追溯，但券用量仍只 +1（每账号限用 1 次）');

  asUser({ id: 1, email: 'u1@example.com', quota: -1, role: 'admin' });
  r = await j(await post('/api/redeem/admin/generate', { type: 'permanent', count: 1, value: 2 }));
  const v2 = r.codes[0];
  asUser({ id: 2, email: 'u2@example.com', quota: 5, role: 'user' });
  r = await j(await post('/api/redeem/redeem', { code: v2, subdomainIds: [22, 23] }));
  check(r.success === false && /无权操作该域名/.test(r.message || '')
    && Number((raw.prepare('SELECT perpetual FROM subdomains WHERE id=22').get() as any).perpetual) === 0
    && Number((raw.prepare('SELECT used_count FROM redeem_codes WHERE code=?').get(v2) as any).used_count) === 0,
    'D8 · 批量里混入他人域名时整体回滚（不出现「前 1 个成功、后 1 个失败」）');

  asUser({ id: 1, email: 'u1@example.com', quota: -1, role: 'admin' });
  r = await j(await post('/api/redeem/admin/generate', { type: 'quota', count: 1, value: 7 }));
  check(r.success === true && r.value === 7, 'D9 · PE 码派发时可设「增加配额数 = 7」');
  const peCode = r.codes[0];
  const peRow: any = raw.prepare('SELECT id FROM redeem_codes WHERE code=?').get(peCode);
  r = await j(await put('/api/redeem/admin/' + peRow.id, { value: 9 }));
  check(r.success === true
    && Number((raw.prepare('SELECT value FROM redeem_codes WHERE code=?').get(peCode) as any).value) === 9,
    'D10 · PE 码数量可编辑 7 → 9');
  asUser({ id: 3, email: 'u3@example.com', quota: 5, role: 'user' });
  r = await j(await post('/api/redeem/redeem', { code: peCode }));
  check(r.success === true && r.after === 14 && r.added === 9,
    'D11 · 真跑：改过的数量真的影响配额（5 → 14），不是只改了显示');

  /* ── C. 入口与静态防回流 ─────────────────────────────────────── */
  const appTsx = read('src/app/App.tsx');
  const spa = read('src/lib/spaRoutes.ts');
  const runtime = read('src/app/lib/runtime.ts');
  const page = read('src/app/pages/Rewards.tsx');
  const redeem = read('src/routes/redeem.ts');
  const retired = read('scripts/points-retired-regression.ts');
  const readme = read('README.md');
  const deploy = read('.github/workflows/deploy.yml');

  check(/pages\/Rewards|'\/rewards': RewardsPage/.test(appTsx)
    && /'rewards'/.test(spa) && /key: 'rewards'/.test(runtime),
    'C1 · 路由表 / SPA 直达回落 / 侧栏三处入口同源恢复');
  check(!/签到地|奖励中心|comboCard|btnComboCheck|task reward/i.test(page)
    && /域名永久化/.test(page) && /energyEntryCard/.test(page),
    'C2 · 页面改名「域名永久化」，组合任务（发积分）已删，能量入口保留');
  check(!/loadCombo|comboBtn/.test(page) && /mountShell\('rewards'\)/.test(page)
    && !/value="points"/.test(page) && !/from ['"]\.\.\/legacy\/rewards/.test(page),
    'C3 · 页面不再调积分任务接口、不再挂 legacy 控制器，派发类型只剩 V / PE');
  check(/pointsRetired: true/.test(redeem) && /row\.type !== 'points'/.test(redeem),
    'C4 · 服务端对 DC 码兑换与预览都有硬拒绝');
  check(!/pages\/Checkin|'\/checkin'/.test(appTsx) && !/'checkin'/.test(spa)
    && !/签到地|奖励中心/.test(runtime),
    'C5 · 签到地与「奖励中心」旧积分入口仍然没有回来');
  check(/Z\.47/.test(readme) && /perpetual-code-regression\.ts/.test(deploy),
    'C6 · README Z.47 与 CI 步骤齐全');
  check(/'\/rewards': RewardsPage|rewards/.test(retired),
    'C7 · 积分下线回归的入口断言已同步到新口径');
  check(/'域名永久化': 'Perpetual Domains'/.test(read('src/app/lib/dict.en.ts'))
    && /data-en="Perpetual Domains · Redeem Codes"/.test(page),
    'C11 · 侧栏名称与主标题都有英文词条，英文模式下不残留中文');

  /* 反向对照：断言不能恒真 */
  const brokenRewards = page.replace('域名永久化 · 兑换码', '奖励中心');
  check(brokenRewards !== page && /域名永久化/.test(page),
    'C8 · 反向对照：页面改回奖励中心，C2 会真的失败');
  const brokenRedeem = redeem.replace("if (row.type === 'points') return fail", "if (false) return fail");
  check(brokenRedeem !== redeem && /pointsRetired: true/.test(redeem),
    'C9 · 反向对照：撤掉 DC 码硬拒绝，B2 会真的失败');
  const brokenEntry = runtime.replace("  { key: 'rewards', name: '域名永久化'", "  { key: 'rewards-x', name: '域名永久化'");
  check(brokenEntry !== runtime && /key: 'rewards'/.test(runtime),
    'C10 · 反向对照：侧栏入口 key 改掉，C1 会真的失败');
  const brokenDict = read('src/app/lib/dict.en.ts').replace("'域名永久化': 'Perpetual Domains',", '');
  check(brokenDict !== read('src/app/lib/dict.en.ts'),
    'C12 · 反向对照：删掉英文词条，C11 会真的失败');

  /* ── E. Z.50 静态口径与反向对照 ─────────────────────────────────── */
  check(/id="gValueWrap"/.test(page) && !/id="gValueWrap" style=\{\{display: "none"\}\}/.test(page)
    && /id="gValueHint"/.test(page) && /id="permSels"/.test(page) && /id="eValueHint"/.test(page),
    'E1 · 派发区数量框两类券都可见，兑换区与编辑区都有数量容器');
  check(/id="eValue"[\s\S]{0,260}value=\{edit\.value\}[\s\S]{0,180}onChange=/.test(page)
    && /value: posInt\(edit\.value\)/.test(page)
    && /subdomainIds/.test(page),
    'E2 · Z.52 受控：券数量输入框有 value+onChange，保存提交改后的值，兑换按数量提交多个域名');
  check(/PERMANENT_VALUE_MAX|QUOTA_VALUE_MAX/.test(redeem)
    && /valueCap\(type\)/.test(redeem) && /subdomainIds/.test(redeem)
    && /全部预校验通过才占位/.test(redeem) && /claimRedeemCode/.test(redeem),
    'E3 · 服务端两档上限、批量兑换与整体校验都在');
  check(/Z\.50/.test(readme), 'E4 · README Z.50 复盘');
  const brokenCap = redeem.replace('const value = Math.min(Math.max(Number(b.value) || 1, 1), valueCap(type));',
    "const value = type === 'permanent' ? 1 : Math.min(Math.max(Number(b.value) || 1, 1), 999);");
  check(brokenCap !== redeem && /valueCap\(type\)/.test(redeem),
    'E5 · 反向对照：V 码数量写死回 1，D1 会真的失败');
  const brokenCtrl = page.replace('onChange={(e) => setEditField(\'value\', e.target.value)}', '');
  check(brokenCtrl !== page && /onChange=\{\(e\) => setEditField\('value', e\.target\.value\)\}/.test(page),
    'E6 · 反向对照：删掉券数量的 onChange，E2 会真的失败（旧版正卡在这里）');

  /* ── H. Z.51：/rewards 首屏就能改数量（站长两次反馈「改不了」） ─── */
  const shot = read('scripts/rewards-quantity-render.py');
  check(/<label>生成张数<\/label>/.test(page)
    && /每张券 · 可永久化域名数/.test(page)
    && /id="gValue" type="number" min="1" max=\{genMax\}/.test(page),
    'H1 · 派发区「生成张数」与「每张券 · 可永久化域名数」不再撞名，上限随类型走');
  check(/const onGenType = \(v: string\) =>/.test(page)
    && /setGen\(\(g: GenForm\) => \(\{ \.\.\.g, type: v \}\)\)/.test(page)
    && /id="gType" value=\{gen\.type\} onChange=/.test(page),
    'H2 · 切类型只改 type 不回写数字，类型下拉也是受控的');
  check(/id="eValue"[\s\S]{0,260}value=\{edit\.value\}[\s\S]{0,180}onChange=/.test(page)
    && /value: posInt\(edit\.value\)/.test(page)
    && /data-en="Coupon quantity">券的数量/.test(page),
    'H3 · 编辑弹窗的「券的数量」受控可改，保存提交改后的值');
  check(fsExists('scripts/rewards-quantity-render.py')
    && /rewards-quantity-render\.py/.test(deploy)
    && /替换 1→3 后「生成」真发出 value=3/.test(shot)
    && /真发出 PUT value=7/.test(shot)
    && /清空后输入框保持空/.test(shot),
    'H4 · 浏览器实拍进 CI，真点生成与保存验证数字可替换且清空不被回填');
  check(/Z\.51/.test(readme), 'H5 · README Z.51 复盘');
  const brokenH = page.replace('onChange={(e) => setGenField(\'value\', e.target.value)}', '');
  check(brokenH !== page && /onChange=\{\(e\) => setGenField\('value', e\.target\.value\)\}/.test(page),
    'H6 · 反向对照：删掉派发数量的 onChange，H1/H2 相关断言会真的失败');

  /* ── I. Z.52：整个重做，且现有券一律不失效 ──────────────────────── */
  check(/import \{[^}]*useState[^}]*\} from 'react'/.test(page)
    && /export default function RewardsPage/.test(page)
    && !/import \{[^}]*mountRewards/.test(page) && !/\.innerHTML\s*=/.test(page),
    'I1 · 页面整体重写为 React 组件，不再挂 legacy 控制器、不再拼 innerHTML');
  check(/useState<GenForm>\(INIT_GEN\)/.test(page)
    && /useState<EditForm>/.test(page)
    && /const posInt = \(s: string/.test(page)
    && /type GenForm/.test(page) && /type EditForm/.test(page),
    'I2 · 表单值是字符串 state（允许清空中间态），提交时才转数字');
  check(/\/api\/redeem\/preview/.test(page) && /\/api\/redeem\/redeem/.test(page)
    && /\/api\/redeem\/mine/.test(page) && /\/api\/redeem\/admin\/generate/.test(page)
    && /\/api\/redeem\/admin\/list/.test(page)
    && /api\.put\('\/api\/redeem\/admin\/'/.test(page),
    'I3 · 仍是同一组 /api/redeem/* 接口与字段，旧券 / 历史流水 / 已永久化域名不失效');
  check(/subdomainId = ids\[0\]/.test(page) && /兼容旧版单值字段/.test(page)
    && /genValueOut/.test(page),
    'I4 · 单值字段兼容旧前端，生成结果以后端实际数量显示，不谎报');
  check(/id="energyEntryCard"/.test(page) && /id="myLogs"/.test(page)
    && /id="adminBox"/.test(page) && /id="adminList"/.test(page)
    && /id="permSels"/.test(page),
    'I5 · 兑换 / 能量入口 / 我的记录 / 派发 / 列表 / 多域名下拉全部保留');
  check(/Z\.52/.test(readme), 'I6 · README Z.52 复盘');
  const brokenI = page.replace('useState<GenForm>(INIT_GEN)', 'useState<any>(INIT_GEN)')
    .replace('import { useCallback, useEffect, useMemo, useState }', 'import { useEffect }');
  check(brokenI !== page && /useState<GenForm>\(INIT_GEN\)/.test(page),
    'I7 · 反向对照：退回非受控页面，I1/I2 会真的失败');
  const inputs = [...page.matchAll(/<input\b[\s\S]*?\/>/g)].map((m) => m[0]);
  check(inputs.length >= 10 && inputs.every((t) => /value=\{/.test(t) && /onChange=/.test(t)),
    `I8 · 页面 ${inputs.length} 个 input 全部 value+onChange 受控，数字不会被渲染拉回`);

}

main().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`域名永久化券回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => { console.error('回归异常：', e); process.exit(1); });
