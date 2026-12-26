/**
 * Z.131 · 服务条款「DNS 托管与后端说明」真跑自测
 *
 * 站长口径：「再更新一下服务条款；nloc.im / noxc.uk / v-1.top / noxc.cc 都在
 * Spaceship，meoy.top 在 AnyNS」。真跑 GET /terms 的中英两版，核对版本号、
 * 新增章节、五后缀与两家服务商映射、免责声明上游口径，外加静态防回流。
 */
import fs from 'node:fs';
import termsRoutes from '../src/routes/terms.js';

const ok: string[] = []; const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => fs.readFileSync(p, 'utf8');
const SP = ['nloc.im', 'noxc.uk', 'v-1.top', 'noxc.cc'];

async function getTerms(lang: 'zh' | 'en') {
  const res = await termsRoutes.request('/terms', { headers: { 'x-lang': lang } });
  return { status: res.status, body: await res.json() as any };
}

async function main() {
  const zh = await getTerms('zh'); const en = await getTerms('en');
  check(zh.status === 200 && en.status === 200, 'A1 /terms 中英两版都返回 200');
  check(zh.body.version === '2026-12-26' && en.body.version === zh.body.version,
    'A2 版本号更新到 2026-12-26 且两版一致');
  check(zh.body.sections.length === 7 && en.body.sections.length === 7,
    'A3 中英各 7 节，结构一一对应');
  const zHost = zh.body.sections.find((s: any) => s.id === 'hosting');
  const eHost = en.body.sections.find((s: any) => s.id === 'hosting');
  check(!!zHost && /五、DNS 托管与后端说明/.test(zHost.title)
    && !!eHost && /5\. DNS hosting & providers/.test(eHost.title),
    'A4 新增「DNS 托管与后端说明」章节且编号顺延（中英一致）');
  const zList = String(zHost?.list?.join(' ') || '');
  const eList = String(eHost?.list?.join(' ') || '');
  check(SP.every((d) => zList.includes(d) && eList.includes(d))
    && /Spaceship/.test(zList) && /Spaceship/.test(eList),
    `A5 Spaceship 四个后缀（${SP.join('、')}）中英两版齐全`);
  check(/meoy\.top/.test(zList) && /meoy\.top/.test(eList)
    && /AnyNS/.test(zList) && /AnyNS/.test(eList),
    'A6 meoy.top 明确归 AnyNS（anyns.io 管理 API）');
  check(/本站自身不运营权威 DNS 服务器/.test(String(zHost?.blocks?.join(' ') || ''))
    && /同步删除/.test(String(zHost?.blocks?.join(' ') || ''))
    && /do not operate authoritative DNS servers/.test(String(eHost?.blocks?.join(' ') || '')),
    'A7 声明权威 DNS 由第三方托管，且处置时同步删记录');
  const zDisc = zh.body.sections.find((s: any) => s.id === 'disclaimer');
  const eDisc = en.body.sections.find((s: any) => s.id === 'disclaimer');
  check(/Cloudflare、Spaceship、AnyNS/.test(String(zDisc?.blocks?.join(' ') || ''))
    && /Cloudflare, Spaceship, AnyNS/.test(String(eDisc?.blocks?.join(' ') || '')),
    'A8 免责声明上游服务商口径同步为 Cloudflare / Spaceship / AnyNS');
  check(/noxc\.cc/.test(zh.body.html) && /DNS hosting & providers|DNS 托管与后端说明/.test(zh.body.html),
    'A9 HTML fallback 同步渲染新章节');
  check(zh.body.sections.find((s: any) => s.id === 'privacy')?.title.startsWith('六')
    && zh.body.sections.find((s: any) => s.id === 'changes')?.title.startsWith('七')
    && en.body.sections.find((s: any) => s.id === 'changes')?.title.startsWith('7'),
    'A10 后续章节编号顺延，无重号');

  const src = read('src/routes/terms.ts');
  const hc = read('scripts/health-check.ts');
  const ci = read('.github/workflows/deploy.yml');
  const doc = read('docs-src/index.md');
  check(/Z\.131/.test(hc) && /z131-terms-hosting-regression\.ts/.test(ci),
    'B1 health 防回流与 CI 挂载齐备');
  check(/Spaceship|AnyNS/.test(doc), 'B2 文档首页技术构成同步写明托管后端');
  check(src.includes('2026-12-26') && /id: 'hosting'/.test(src)
    && src.split("id: 'hosting'").length - 1 === 2,
    'B3 反向对照：撤掉任一版新章节或版本号，A2/A3/A4 必失败');
}
main().then(() => {
  for (const m of bad) console.log('  ✗ ' + m);
  console.log(`Z.131 服务条款托管说明回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
});
