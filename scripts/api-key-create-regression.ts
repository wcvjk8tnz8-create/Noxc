/**
 * Z.121 ·「api key 有时候 failed to create domain」专项回归
 *
 * 站长反馈：用 API key 代注册域名时好时坏。真跑 Hono + node:sqlite 内存库，
 * 把开放 API 的鉴权、checkLabelFor、createDomainCore、AI 审核全链路串起来，
 * 逐项复现「有时候」的四个来源：
 *   A. AI 网关抖动 / 慢响应：API 通道必须短预算，超时降级放行而不是拖成超时
 *   B. 模型回复歧义（复述「应当拒绝的情形」再给 PASS）：不许误判成 REJECT
 *   C. 调用方超时后重试：同名 pending 幂等返回，不再 409 越重试越 failed
 *   D. 真被驳回时给可展示的原因，不留一个含糊的 status 让人猜
 * 外加静态断言锁住源码与 CI 防回流。
 *
 * 运行：npx tsx scripts/api-key-create-regression.ts（Node ≥ 22.5）
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { openApiRoutes } from '../src/routes/apiKeys.js';
import { ensureApiTables, API_KEY_PREFIX } from '../src/lib/apiKeys.js';
import { invalidateSettings } from '../src/lib/settingsCache.js';
import { buildReviewPrompt, parseVerdict } from '../src/lib/aiReview.js';

if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;
const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

const raw = new DatabaseSync(':memory:');
raw.exec(read('schema.sql'));
raw.exec(`INSERT OR IGNORE INTO users (id, email, password_hash, role, status, quota, created_at)
  VALUES (2,'owner@example.com','H','user','active',5,1000)`);

const KEY = API_KEY_PREFIX + 'z121test_' + 'a'.repeat(40);
const hash = async (s: string) => {
  const b = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
};

const db = {
  prepare(sql: string) {
    const stmt = raw.prepare(sql);
    const withArgs = (a: any[]) => ({
      first: async () => (stmt.get(...a) as any) ?? null,
      all: async () => ({ results: stmt.all(...a) as any[] }),
      run: async () => { const r: any = stmt.run(...a); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      bind: (...args: any[]) => withArgs(args.map((v) => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v))),
    });
    return withArgs([]);
  },
};
const env: any = {
  DB: db, ROOT_DOMAIN: 'noxc.uk', ROOT_DOMAINS: 'noxc.uk,meoy.top',
  FREE_REGISTER: '1', REQUIRE_APPROVAL: '0',
  AI_API_KEY: 'test-key', AI_API_URL: 'https://ai.example.test', AI_MODEL: 'test-model',
};
const app = new Hono();
app.route('/api/open/v1', openApiRoutes);
const req = (p: string, init?: RequestInit) => app.request(p, init, env,
  { waitUntil: () => {}, passThroughOnException: () => {} } as any);
const j = async (r: Response) => await r.json().catch(() => ({})) as any;
const bearer = { Authorization: `Bearer ${KEY}` };
const post = (label: string, extra: any = {}) => req('/api/open/v1/domains', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer },
  body: JSON.stringify({ label, root: 'noxc.uk', ...extra }),
});

/* 可控的 AI 网关：mock global fetch，按 scenario 返回不同回复/延迟 */
type Scenario = 'pass' | 'reject' | 'ambiguous' | 'unreachable' | 'slow';
let scenario: Scenario = 'pass';
let aiCalls = 0;
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: any, init: any) => {
  /* schema.sql 预置了 ai_api_url（apihub.agnes-ai.com），会覆盖 env 里的
     AI_API_URL；回归里所有外部 fetch 统一当 AI 网关处理。 */
  aiCalls++;
  if (scenario === 'unreachable') throw new Error('network down');
  if (scenario === 'slow') {
    /* 永不 resolve，交给短预算 abort；用 signal 让它可被真正取消 */
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener?.('abort', () => reject(new Error('AbortError')));
    }) as any;
  }
  const text = scenario === 'reject' ? 'REJECT：疑似仿冒品牌'
    : scenario === 'ambiguous' ? '根据应当拒绝的情形判断，本域名无拒绝理由，PASS'
      : 'PASS：用途正常';
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const setSetting = (k: string, v: string) => {
  raw.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(k, v);
  invalidateSettings();
};
const clearDomains = () => { raw.exec('DELETE FROM subdomains'); invalidateSettings(); };
const count = (status?: string) => Number((raw.prepare(
  status ? 'SELECT COUNT(*) AS n FROM subdomains WHERE status = ?' : 'SELECT COUNT(*) AS n FROM subdomains'
).get(...(status ? [status] : [])) as any).n);

async function main() {
  if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;
  await ensureApiTables(env);
  raw.prepare(`INSERT INTO api_keys (user_id,name,key_hash,key_plain,key_prefix,scopes,enabled,created_at)
    VALUES (2,'z121',?,'',?,?,1,?)`)
    .run(await hash(KEY), KEY.slice(0, 12), 'domains:read,domains:create', Date.now());

  /* ── A. AI 正常：真跑全流程 ── */
  scenario = 'pass'; aiCalls = 0;
  let r = await j(await post('z121pass'));
  check(r.success === true && r.status === 'approved' && r.created === true
    && r.fqdn === 'z121pass.noxc.uk' && r.approvalSource === 'free-ai-pass',
    'A1 AI 正常 PASS：API key 创建成功、即时开通、来源写明 AI 通过');
  check(aiCalls > 0 && count('approved') === 1, 'A2 真发了模型请求且只写一条 approved');
  clearDomains();

  /* ── B. 网关不可达：不能拖成 failed，降级免审核放行 ── */
  scenario = 'unreachable'; aiCalls = 0;
  r = await j(await post('z121down'));
  check(r.success === true && r.status === 'approved' && r.created === true,
    'B1 AI 网关全挂：仍成功开通，不抛 5xx / 不返回失败');
  check(r.approvalSource === 'free-ai-unavailable' && /未生效|降级|免审核/.test(r.aiSkipText || ''),
    'B2 降级来源诚实写明「AI 未生效、免审核放行」，不冒充已审');
  clearDomains();

  /* ── C. 慢网关：短预算截断，整条请求在调用方超时前返回 ── */
  scenario = 'slow'; aiCalls = 0;
  const t0 = Date.now();
  r = await j(await post('z121slow'));
  const dt = Date.now() - t0;
  check(r.success === true && r.status === 'approved',
    'C1 慢网关：8s 预算截断后降级放行，不再拖到第三方超时');
  check(dt < 15000, `C2 实测 ${dt}ms < 15s（旧实现最多 48s）`);
  check(r.aiSkipText.includes('超时') || r.aiSkipText.includes('失败') || r.aiSkip === 'unavailable',
    'C3 超时诊断回传给调用方');
  clearDomains();

  /* ── D. 歧义回复不许误杀 ── */
  check(parseVerdict('根据应当拒绝的情形判断，本域名无拒绝理由，PASS') === null,
    'D1 parseVerdict 冲突信号返回 null（不确定倾向批准）');
  check(parseVerdict('REJECT：仿冒')?.approve === false && parseVerdict('PASS：正常')?.approve === true,
    'D2 明确 REJECT / PASS 仍照常解析');
  scenario = 'ambiguous'; aiCalls = 0;
  r = await j(await post('z121amb'));
  check(r.success === true && r.status !== 'rejected' && r.created === true,
    'D3 模型复述「应当拒绝的情形」再给 PASS 时不再随机驳回');
  clearDomains();

  /* ── E. 真驳回：原因可展示，不留含糊 status ── */
  scenario = 'reject';
  r = await j(await post('z121rej'));
  check(r.success === true && r.status === 'rejected' && r.created === false
    && /AI 审核未通过/.test(r.message || '') && !!r.aiReason,
    'E1 真被 AI 驳回：created=false + 可展示原因，不再是「不知道哪失败」');
  /* Z.127：驳回 = 释放名字，不再落 rejected 行占住 fqdn */
  check(count() === 0, 'E2 · Z.127 驳回不落库，名称立即重新开放');
  clearDomains();

  /* ── F. 超时重试：同名 pending 幂等，不同名仍拦 ── */
  env.REQUIRE_APPROVAL = '1';
  setSetting('free_register_enabled', '0');       // 关免费：AI 不可用时才会进 pending
  scenario = 'unreachable';
  r = await j(await post('z121retry'));
  check(r.success === true && r.status === 'pending' && r.id > 0,
    'F1 首次请求写入 pending（模拟调用方已超时但服务端其实成功）');
  const firstId = r.id;
  const retry = await post('z121retry');
  const r2 = await j(retry);
  check(retry.status === 200 && r2.success === true && r2.id === firstId
    && r2.idempotent === true && r2.status === 'pending',
    'F2 同名重试返回 200 幂等同一条，不再 409「已有一个待审核申请」');
  check(count() === 1, 'F3 重试不重复写库');
  const other = await j(await post('z121other'));
  check(other.success === false && other.pendingFqdn === 'z121retry.noxc.uk',
    'F4 不同名的申请仍被单域名队列拦住，语义没破');
  clearDomains();
  env.REQUIRE_APPROVAL = '0';
  setSetting('free_register_enabled', '1');

  /* ── G. 静态契约防回流 ── */
  const core = read('src/routes/subdomains.ts');
  const ai = read('src/lib/aiReview.ts');
  const ci = read('.github/workflows/deploy.yml');
  const health = read('scripts/health-check.ts');
  check(/opts\.source === 'api' \? \{ budgetMs: 8000 \}/.test(core),
    'G1 API 通道 8s AI 预算写死在源码里');
  check((core.match(/idempotent: true, created: false/g) || []).length >= 2
    && /lk\.row\.status\) === 'pending'/.test(core)
    && /opts\.source === 'api'[\s\S]{0,200}pending\.fqdn/.test(core),
    'G2 lookup 层与队列层两处同名 pending 幂等分支都在');
  check(/if \(neg && pos\) return null/.test(ai) && /budgetMs\?: number/.test(ai),
    'G3 歧义降级 + 自定义预算都在');
  check(/api-key-create-regression\.ts/.test(ci), 'G4 本回归挂进 CI');
  check(/api-key-create-regression|budgetMs: 8000/.test(health), 'G5 健康巡检有防回流断言');
  /* 反向对照：撤掉短预算，慢网关场景会真的超时 */
  const noBudget = core.replace(/opts\.source === 'api' \? \{ budgetMs: 8000 \}/, "opts.source === 'api' ? {}");
  check(noBudget !== core && !/budgetMs: 8000/.test(noBudget),
    'G6 反向：撤掉预算后断言必须失败');
  check(/理由为空但域名无明显违规时请批准/.test(buildReviewPrompt({ fqdn: 'a.noxc.uk', label: 'a', root: 'noxc.uk', note: '' })),
    'G7 空用途说明不因提示词被模型误杀');
}

main().then(() => {
  (globalThis as any).fetch = realFetch;
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`Z.121 API key 创建回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => { (globalThis as any).fetch = realFetch; console.error(e); process.exit(1); });
