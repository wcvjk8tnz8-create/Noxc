/**
 * Z.154 · @nodeloc.com 受保护，不被封禁、不被强制换邮箱
 *
 * 站长口径：「不要把 @nodeloc.com 封了」。
 * 真跑纯函数 + mock 站点策略环境，覆盖：封禁判定、误加封禁名单的反向对照、
 * 四种邮箱规则、OAuth 允许清单（含后台改过清单的场景）、换邮箱宽限期与写操作闸门。
 * 运行：npx tsx scripts/z154-nodeloc-not-blocked-regression.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  blockedEmailDomain, emailAllowed, signupEmailOk, isProtectedEmailDomain,
  DEFAULT_ALLOWED_DOMAINS, BLOCKED_EMAIL_DOMAINS, PROTECTED_EMAIL_DOMAINS,
} from '../src/lib/emailRule.ts';
import {
  POLICY_DEFAULTS, POLICY_KEYS, policyFromMap, oauthEmailAllowed, withProtectedDomains,
} from '../src/lib/sitePolicy.ts';
import { emailChangeState, emailChangeBlock } from '../src/lib/emailChange.ts';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

/* ── A 封禁判定 ── */
for (const mail of ['x@nodeloc.com', 'admin@nodeloc.com', 'a@mail.nodeloc.com', 'x@sub.mail.nodeloc.com']) {
  check(blockedEmailDomain(mail) === null, `A1 ${mail} 不被封禁`);
}
check(isProtectedEmailDomain('nodeloc.com') && isProtectedEmailDomain('mail.nodeloc.com')
  && !isProtectedEmailDomain('notnodeloc.com') && !isProtectedEmailDomain('nodeloc.com.evil.org'),
  'A2 受保护域名判定含子域、不吃相似串');
check(!BLOCKED_EMAIL_DOMAINS.includes('nodeloc.com')
  && PROTECTED_EMAIL_DOMAINS.includes('nodeloc.com')
  && DEFAULT_ALLOWED_DOMAINS.includes('nodeloc.com'),
  'A3 不在封禁名单，且在受保护名单与邮箱白名单里');

/* 反向对照：就算以后有人误把它加进封禁名单，也不能生效 */
BLOCKED_EMAIL_DOMAINS.push('nodeloc.com');
check(blockedEmailDomain('x@nodeloc.com') === null, 'A4 误加进封禁名单也仍放行（受保护优先）');
BLOCKED_EMAIL_DOMAINS.pop();
check(blockedEmailDomain('x@mailinator.com') === 'mailinator.com', 'A5 真一次性邮箱仍封（保护没把封禁整体关掉）');
check(blockedEmailDomain('x@foo.test') === 'test', 'A6 保留 TLD 仍封');

/* ── B 四种邮箱规则 ── */
for (const rule of ['whitelist', 'whitelist_edu', 'edu_only', 'any'] as const) {
  check(emailAllowed('x@nodeloc.com', rule, []), `B1 ${rule} 模式放行 @nodeloc.com`);
}
check(!emailAllowed('x@random.org', 'whitelist', DEFAULT_ALLOWED_DOMAINS),
  'B2 其它域名仍按规则判定，保护没变成全放开');

function mockEnv(overrides: Record<string, string> = {}, user: any = null, deadline = 0) {
  const settings = new Map<string, string>(Object.entries(overrides));
  const db = {
    prepare(sql: string) {
      const holder = (args: any[]) => ({
        first: async () => {
          if (sql.includes('FROM users')) return user;
          if (sql.includes('oauth_email_deadlines')) return deadline ? { deadline } : null;
          if (sql.includes('email_allowlist')) return null;
          return null;
        },
        all: async () => ({ results: [...settings].map(([key, value]) => ({ key, value })) }),
        run: async () => ({ meta: { changes: 0 } }),
        bind: (...a: any[]) => holder(a),
      });
      return holder([]);
    },
  };
  return { DB: db } as any;
}

const signup = await signupEmailOk(mockEnv(), 'x@nodeloc.com');
check(signup.ok === true && !signup.blocked, 'B3 注册邮箱校验放行 @nodeloc.com');

/* ── C 站点策略：OAuth 允许清单 ── */
check(POLICY_DEFAULTS.oauthEmailDomains.includes('nodeloc.com'), 'C1 默认清单含 nodeloc.com');
check(withProtectedDomains(['gmail.com']).includes('nodeloc.com')
  && withProtectedDomains(['gmail.com']).filter((x) => x === 'nodeloc.com').length === 1,
  'C2 保护域名并入且不重复');
const pCustom = policyFromMap({ oauth_email_domains: 'gmail.com,qq.com' });
check(pCustom.oauthEmailDomains.includes('nodeloc.com'),
  'C3 后台把清单改成别的，nodeloc.com 仍强制保留');
check(oauthEmailAllowed('x@nodeloc.com', pCustom.oauthEmailDomains)
  && oauthEmailAllowed('a@mail.nodeloc.com', POLICY_DEFAULTS.oauthEmailDomains),
  'C4 域名及子域邮箱都命中允许清单');
check(POLICY_KEYS.includes('oauth_email_domains'), 'C5 清单仍是后台可调项');

/* ── D 换邮箱宽限期与写操作闸门（真跑 emailChangeState） ── */
const user = { id: 88, email: 'staff@nodeloc.com', role: 'user', quota: 5, created_at: Date.now() };
const envNodeloc = mockEnv({ oauth_email_domains: 'gmail.com,qq.com' }, user, Date.now() + 3 * 86400_000);
const state = await emailChangeState(envNodeloc, 88, 'staff@nodeloc.com');
check(state.required === false && state.expired === false,
  'D1 @nodeloc.com 即便已有旧的宽限期标记，也不再要求换邮箱');
check((await emailChangeBlock(envNodeloc, 88, 'staff@nodeloc.com')) === null,
  'D2 @nodeloc.com 注册/兑换等写操作不被拦');
const envOther = mockEnv({ oauth_email_domains: 'gmail.com,qq.com' },
  { id: 89, email: 'x@random.org', role: 'user', quota: 5, created_at: Date.now() }, Date.now() + 3 * 86400_000);
const stateOther = await emailChangeState(envOther, 89, 'x@random.org');
check(stateOther.required === true, 'D3 反向对照：非保护域名仍按 14 天宽限期执行（断言不是恒真）');

/* ── E 静态同源 ── */
const rule = read('src/lib/emailRule.ts');
const pol = read('src/lib/sitePolicy.ts');
const admin = read('src/routes/admin.ts');
const card = read('src/app/legacy/admin.ts');
const ci = read('.github/workflows/deploy.yml');
check(rule.includes('PROTECTED_EMAIL_DOMAINS') && pol.includes('PROTECTED_OAUTH_EMAIL_DOMAINS'),
  'E1 两处保护常量都在');
check(admin.includes('withProtectedDomains') && card.includes('nodeloc.com 为受保护域名'),
  'E2 后台保存与卡片说明同源，不会出现界面显示与生效不一致');
check(ci.includes('z154-nodeloc-not-blocked-regression.ts'), 'E3 本回归挂进 CI');

for (const m of bad) console.error('  ✗ ' + m);
console.log(`Z.154 @nodeloc.com 受保护回归：${ok.length} 通过，${bad.length} 失败`);
if (bad.length) process.exit(1);
