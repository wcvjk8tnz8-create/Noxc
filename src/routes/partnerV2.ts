/**
 * 方向 B · 乐子Domain（feok.uk）合作方 API v2 · 管理端代理路由
 *
 * 具名导入挂 /api/admin（requireAdmin 之后），与 routes/partner.ts 同款分层，
 * 不进 App 契约扫描。全部只读/写操作都经 lib/partnerV2.ts 的唯一出网点；
 * key 只从 Worker 环境变量取，管理端响应里只有掩码，没有明文、没有 /api/config 下发。
 *
 * 文档未提供：域名删除、转移、续费、WHOIS 隐私、DNS 记录读写 —— 本路由**不开**这些端点。
 */
import { Hono } from 'hono';
import { ok, fail, audit } from '../lib/util.js';
import {
  loadPartnerV2Config, partnerV2Status, partnerV2Api, partnerV2Test,
  partnerV2ErrorMessage, cleanPartnerV2Nameservers, PARTNER_V2_PARTNER_ID,
} from '../lib/partnerV2.js';

export const partnerV2AdminRoutes = new Hono();

/** 统一结果：失败透出文档的布尔标志，不包装成「合作方失败」 */
function reply(c: any, r: any, payload: Record<string, unknown> = {}) {
  if (!r.ok) {
    return fail(c, partnerV2ErrorMessage(r), r.status >= 400 && r.status < 600 ? r.status : 502,
      { ...Object.fromEntries(r.flags.map((f: string) => [f, true])), ...payload });
  }
  return ok(c, { ...payload, ...(r.data || {}) });
}

/** 配置状态：掩码 + 接口地图 + 差异口径，绝不回明文 key */
partnerV2AdminRoutes.get('/partner-v2', async (c) => {
  const cfg = loadPartnerV2Config(c.env);
  return ok(c, {
    status: partnerV2Status(cfg),
    partnerId: PARTNER_V2_PARTNER_ID,
    doc: 'https://docs.noxc.uk',
    notes: [
      '方向 B：本站以专用服务账号 key 调 feok.uk 的 /api/partner/v1；与方向 A（nic.fj.kg / /api/noxc/*）密钥互不通用',
      '对方口径：无积分池（points 带 unlimited）、注册即 approved、有效期 1 年、不支持优惠码',
      'NS 委派为整体替换（2–10 台），上游失败旧委派保留；委派后解析由合作方管理',
      '未提供：域名删除、转移、续费、WHOIS 隐私、DNS 记录读写',
      '超时先 GET /domains 对账再重试；同名重复注册返回 409，不会重复占用配额',
    ],
  });
});

/** 联调：只发只读 GET /roots，不建号、不扣款 */
partnerV2AdminRoutes.post('/partner-v2/test', async (c) => {
  const u = c.get('user');
  const r = await partnerV2Test(loadPartnerV2Config(c.env));
  await audit(c, u.id, 'partner.v2.test', PARTNER_V2_PARTNER_ID,
    `${r.ok ? '联调通过' : '联调失败'} · ${r.message}`.slice(0, 300));
  return r.ok ? ok(c, { ...r }) : fail(c, r.message, 502);
});

partnerV2AdminRoutes.get('/partner-v2/roots', async (c) => {
  return reply(c, await partnerV2Api.roots(loadPartnerV2Config(c.env)));
});

partnerV2AdminRoutes.get('/partner-v2/check', async (c) => {
  const label = String(c.req.query('label') || '').trim();
  const root = String(c.req.query('root') || '').trim();
  if (!label) return fail(c, 'label 必填', 400);
  return reply(c, await partnerV2Api.check(loadPartnerV2Config(c.env), label, root));
});

partnerV2AdminRoutes.get('/partner-v2/domains', async (c) => {
  return reply(c, await partnerV2Api.listDomains(loadPartnerV2Config(c.env)));
});

/** 注册：按协议 v2 的 { label, root, note }；不传优惠码（对方明确不支持） */
partnerV2AdminRoutes.post('/partner-v2/domains', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const label = String(b.label || '').trim().toLowerCase();
  const root = String(b.root || '').trim().toLowerCase();
  if (!label) return fail(c, 'label 必填', 400);
  const body: { label: string; root?: string; note?: string } = { label };
  if (root) body.root = root;
  if (b.note !== undefined) body.note = String(b.note).slice(0, 200);
  const r = await partnerV2Api.createDomain(loadPartnerV2Config(c.env), body);
  await audit(c, u.id, 'partner.v2.create', label + (root ? '.' + root : ''),
    `${r.ok ? '注册成功' : '注册失败'} · ${partnerV2ErrorMessage(r)}`.slice(0, 300));
  return reply(c, r);
});

partnerV2AdminRoutes.get('/partner-v2/nameservers', async (c) => {
  const fqdn = String(c.req.query('fqdn') || '').trim().toLowerCase();
  if (!fqdn) return fail(c, 'fqdn 必填', 400);
  return reply(c, await partnerV2Api.getNameservers(loadPartnerV2Config(c.env), fqdn));
});

/** 改 NS：本地先按 2–10 台校验，非法不发出请求（文档 nsInvalid 口径） */
partnerV2AdminRoutes.post('/partner-v2/nameservers', async (c) => {
  const u = c.get('user');
  const b: any = await c.req.json().catch(() => ({}));
  const fqdn = String(b.fqdn || '').trim().toLowerCase();
  const ns = cleanPartnerV2Nameservers(b.nameservers);
  if (!fqdn) return fail(c, 'fqdn 必填', 400);
  if (ns.length < 2 || ns.length > 10) {
    return fail(c, 'nameservers 需要 2–10 台合法主机名', 400, { nsInvalid: true });
  }
  const r = await partnerV2Api.setNameservers(loadPartnerV2Config(c.env), fqdn, ns);
  await audit(c, u.id, 'partner.v2.nameservers', fqdn,
    `${r.ok ? '委派成功' : '委派失败'} · ${ns.join(', ')}`.slice(0, 300));
  return reply(c, r);
});
