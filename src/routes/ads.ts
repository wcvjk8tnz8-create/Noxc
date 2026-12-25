/**
 * Z.104 · 广告推广位路由
 *
 * 用户端 /api/ads/*：公开推广位 / logo 读取 + 登录后的购买、编辑、续期、下架。
 * 管理端 /api/admin/ads/*：全部广告列表、下架、删除、价格与开关（requireAdmin）。
 *
 * 计费：NL 钱包，AD_PRICE_NL = 500 NL / 30 天（站长可在后台改价）。
 * 到期：expires_at 到点即不再出现在 /active；sweep 把状态落为 expired 并
 * 立 decision_pending=1，由服务端闸门强制弹「续期 / 不续期」二选一。
 */
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';
import { invalidateSettings } from '../lib/settingsCache.js';
import {
  ensureAdTables, sweepExpiredAds, pendingRenewals, publicAd, myAd,
  adPrice, adsEnabled, adPrice as priceOf, AD_PERIOD_MS, AD_PERIOD_DAYS,
  AD_SETTING_PRICE, AD_SETTING_ENABLED, parseDraft, walletBalanceOf,
  walletCharge, logRenewal, clearAdRenewalCache, setAdRenewalGate,
  type AdRow,
} from '../lib/ads.js';

export const adsRoutes = new Hono();
export const adsAdminRoutes = new Hono();

const uid = (c: any): number => Number(c.get('user')?.id || 0);
const needLogin = (c: any) => c.get('user') ? null : fail(c, '请先登录', 401, { needLogin: true });

/* 只放行本功能自己上传的 logo key，防止用 /api/ads/logo/:key 读别人的头像/工单图 */
const LOGO_KEY_RE = /^ad-(\d+)-[a-z0-9]+-([a-f0-9]{12})\.(png|jpg|gif|webp)$/i;

/** 取自己名下的一条广告；不存在 / 不属于自己 → null。 */
async function ownAd(c: any, id: number): Promise<AdRow | null> {
  await ensureAdTables(c.env);
  const r: any = await c.env.DB.prepare('SELECT * FROM ads WHERE id = ? AND user_id = ?')
    .bind(id, uid(c)).first();
  return (r || null) as AdRow | null;
}

/** 扣 500 NL 并落广告账；不足返回失败文案（带余额与所需，前端引导去充值）。 */
async function charge(c: any, adId: number, kind: 'create' | 'renew') {
  const price = await priceOf(c.env);
  const orderId = `AD-${kind === 'create' ? 'NEW' : 'REN'}-${adId}-${Date.now().toString(36)}`;
  const bal0 = await walletBalanceOf(c.env, uid(c));
  if (bal0 < price) {
    return { ok: false as const, message: `余额不足：需要 ${price} NL，当前 ${bal0} NL，请先到「余额」页充值`, bal0, price };
  }
  const w = await walletCharge(c.env, uid(c), -price,
    `${kind === 'create' ? '开通' : '续期'}广告推广位 #${adId}`, orderId);
  if (!w.ok) return { ok: false as const, message: '余额不足，请先充值', bal0: w.balance, price };
  await logRenewal(c.env, adId, uid(c), kind, price, orderId);
  return { ok: true as const, balance: w.balance, price, orderId };
}

/* ───────────────── 公开：推广位 ───────────────── */

/** GET /api/ads/active —— 首页 / /ads 页的推广位列表，永不过期外泄。 */
adsRoutes.get('/active', async (c) => {
  await ensureAdTables(c.env);
  await sweepExpiredAds(c.env);
  const enabled = await adsEnabled(c.env);
  if (!enabled) return ok(c, { items: [], priceNL: await adPrice(c.env), periodDays: AD_PERIOD_DAYS, enabled: false });
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM ads WHERE status = 'active' AND expires_at > ? AND decision_pending = 0
     ORDER BY created_at DESC LIMIT 100`
  ).bind(now()).all();
  return ok(c, {
    items: (results || []).map((r: any) => publicAd(r as AdRow)),
    priceNL: await adPrice(c.env),
    periodDays: AD_PERIOD_DAYS,
    enabled: true,
  });
});

/** GET /api/ads/logo/:key —— 公开读广告 logo（R2 未绑定时给 404，不报错）。 */
adsRoutes.get('/logo/:key', async (c) => {
  const key = String(c.req.param('key') || '');
  if (!LOGO_KEY_RE.test(key)) return fail(c, '图片标识不合法', 400);
  const bucket: any = c.env.AVATARS;
  const obj: any = bucket?.get ? await bucket.get(key) : null;
  if (!obj?.body) return fail(c, '图片已失效', 404);
  const ct = String(obj.httpMetadata?.contentType || 'application/octet-stream');
  return new Response(obj.body, {
    status: 200,
    headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400' },
  });
});

/* ───────────────── 登录后：logo 上传 ───────────────── */

/** POST /api/ads/logo —— 上传 logo（R2，与头像同桶，独立 key 前缀）。 */
adsRoutes.post('/logo', async (c) => {
  const no = needLogin(c); if (no) return no;
  const bucket: any = c.env.AVATARS;
  if (!bucket?.put) return fail(c, '当前站点未开启图片上传（R2 未绑定），可改用图片地址', 501);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return fail(c, '上传格式不正确'); }
  const file: any = form.get('file');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') return fail(c, '请选择图片文件');
  const maxKb = 512;
  if (file.size > maxKb * 1024) return fail(c, `Logo 不能超过 ${maxKb} KB`);
  if (file.size < 16) return fail(c, '图片文件无效');
  const extMap: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg',
    'image/gif': 'gif', 'image/webp': 'webp',
  };
  const ext = extMap[String(file.type || '').toLowerCase()];
  if (!ext) return fail(c, '仅支持 PNG / JPG / GIF / WebP（不支持 SVG）');
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const magicOk =
    (ext === 'png' && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) ||
    (ext === 'jpg' && head[0] === 0xff && head[1] === 0xd8) ||
    (ext === 'gif' && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) ||
    (ext === 'webp' && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 &&
      head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50);
  if (!magicOk) return fail(c, '文件内容与声明的类型不符，请上传真实图片');
  const rand = new Uint8Array(6);
  crypto.getRandomValues(rand);
  const hex = Array.from(rand).map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = `ad-${uid(c)}-${Date.now().toString(36)}-${hex}.${ext}`;
  await bucket.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` },
  });
  await audit(c, uid(c), 'ads.logo.upload', key, `广告 Logo ${Math.ceil(file.size / 1024)} KB`);
  /* 公网地址优先（与头像同口径），未配置则走本功能的公开代理 */
  const row: any = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'r2_public_url'").first().catch(() => null);
  const base = (String(row?.value || '').trim() || String(c.env.R2_PUBLIC_URL || '').trim()).replace(/\/$/, '');
  return ok(c, { key, url: base ? `${base}/${key}` : `/api/ads/logo/${key}`, size: Number(file.size) });
});

/* ───────────────── 登录后：我的广告 ───────────────── */

/** GET /api/ads/mine —— 我的全部广告（含到期状态），/ads 页管理面板。 */
adsRoutes.get('/mine', async (c) => {
  const no = needLogin(c); if (no) return no;
  await ensureAdTables(c.env);
  await sweepExpiredAds(c.env);
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM ads WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
  ).bind(uid(c)).all();
  return ok(c, {
    items: (results || []).map((r: any) => myAd(r as AdRow)),
    priceNL: await adPrice(c.env),
    periodDays: AD_PERIOD_DAYS,
    balance: await walletBalanceOf(c.env, uid(c)),
    enabled: await adsEnabled(c.env),
  });
});

/** GET /api/ads/renewal-gate —— 全站强制弹窗的唯一数据源。 */
adsRoutes.get('/renewal-gate', async (c) => {
  const no = needLogin(c); if (no) return no;
  const ads = await pendingRenewals(c.env, uid(c));
  return ok(c, {
    blocked: ads.length > 0,
    ads: ads.map((r) => myAd(r)),
    priceNL: await adPrice(c.env),
    periodDays: AD_PERIOD_DAYS,
    balance: await walletBalanceOf(c.env, uid(c)),
  });
});

/** POST /api/ads —— 开通推广位：校验素材 → 扣 500 NL → 30 天有效。 */
adsRoutes.post('/', async (c) => {
  const no = needLogin(c); if (no) return no;
  if (!(await adsEnabled(c.env))) return fail(c, '广告推广位暂未开放', 403);
  const body: any = await c.req.json().catch(() => ({}));
  const parsed = parseDraft(body);
  if (!parsed.ok) return fail(c, parsed.message);
  await ensureAdTables(c.env);
  const mine: any = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM ads WHERE user_id = ? AND status IN ('active','expired')"
  ).bind(uid(c)).first();
  if (Number(mine?.n || 0) >= 5) return fail(c, '每个账号最多同时投放 5 条广告');
  const price = await priceOf(c.env);
  const bal = await walletBalanceOf(c.env, uid(c));
  if (bal < price) return fail(c, `余额不足：需要 ${price} NL，当前 ${bal} NL，请先到「余额」页充值`, 400,
    { balance: bal, need: price });

  const ts = now();
  const ins: any = await c.env.DB.prepare(
    `INSERT INTO ads (user_id, logo_url, title, copy, link, status, decision_pending,
       started_at, expires_at, created_at, updated_at)
     VALUES (?,?,?,?,?,'active',0,?,?,?,?)`
  ).bind(uid(c), parsed.draft.logoUrl, parsed.draft.title, parsed.draft.copy, parsed.draft.link,
    ts, ts + AD_PERIOD_MS, ts, ts).run();
  const adId = Number(ins?.meta?.last_row_id || 0);
  if (!adId) return fail(c, '创建失败，请稍后重试');
  const paid = await charge(c, adId, 'create');
  if (!paid.ok) {
    await c.env.DB.prepare("UPDATE ads SET status = 'off', updated_at = ? WHERE id = ?").bind(ts, adId).run();
    return fail(c, paid.message, 400, { balance: paid.bal0, need: paid.price });
  }
  await audit(c, uid(c), 'ads.create', String(adId), `开通广告推广位 ${price} NL / ${AD_PERIOD_DAYS} 天`);
  clearAdRenewalCache(uid(c));
  setAdRenewalGate(c.env, uid(c), false);
  return ok(c, { id: adId, priceNL: paid.price, balance: paid.balance, expiresAt: ts + AD_PERIOD_MS });
});

/** PATCH /api/ads/:id —— 改 logo / 标题 / 文案 / 链接，不延长有效期。 */
adsRoutes.patch('/:id', async (c: any) => {
  const no = needLogin(c); if (no) return no;
  const ad = await ownAd(c, Number(c.req.param('id')));
  if (!ad) return fail(c, '广告不存在或无权修改', 404);
  if (ad.status === 'off') return fail(c, '已下架的广告不能修改，请重新开通');
  const body: any = await c.req.json().catch(() => ({}));
  const parsed = parseDraft({ ...body, logoUrl: body?.logoUrl ?? ad.logo_url,
    title: body?.title ?? ad.title, copy: body?.copy ?? ad.copy, link: body?.link ?? ad.link });
  if (!parsed.ok) return fail(c, parsed.message);
  const upd: any = await c.env.DB.prepare(
    "UPDATE ads SET logo_url = ?, title = ?, copy = ?, link = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status <> 'off'"
  ).bind(parsed.draft.logoUrl, parsed.draft.title, parsed.draft.copy, parsed.draft.link, now(), ad.id, uid(c)).run();
  if (Number(upd?.meta?.changes || 0) !== 1) return fail(c, '广告状态已变化，请刷新后重试', 409);
  await audit(c, uid(c), 'ads.update', String(ad.id), '修改广告素材');
  return ok(c, {});
});

/** POST /api/ads/:id/renew —— 续期（弹窗的主按钮，也可提前续）。扣 500 NL。 */
adsRoutes.post('/:id/renew', async (c: any) => {
  const no = needLogin(c); if (no) return no;
  await ensureAdTables(c.env);
  await sweepExpiredAds(c.env);
  const ad = await ownAd(c, Number(c.req.param('id')));
  if (!ad) return fail(c, '广告不存在或无权操作', 404);
  if (ad.status === 'off') return fail(c, '广告已下架，请重新开通');
  const ts = now();
  /* 提前续期从原到期日顺延，过期续期从当下重新起算 30 天 */
  const base = Number(ad.expires_at) > ts ? Number(ad.expires_at) : ts;
  const expiresAt = base + AD_PERIOD_MS;
  /* CAS 抢占 expires_at（旧值 + 未下架）：并发双续期只有一个赢家扣款，
     输家 409 不扣；与 decline/off 并发时也只有一个能改状态。
     旧版先扣款后无条件 UPDATE，双击会双扣只延一期。 */
  const prev = {
    status: ad.status, decision: Number(ad.decision_pending),
    expires: Number(ad.expires_at), renewed: ad.renewed_at ?? null,
  };
  const claim: any = await c.env.DB.prepare(
    `UPDATE ads SET status = 'active', decision_pending = 0, expires_at = ?, renewed_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND status <> 'off' AND expires_at = ?`
  ).bind(expiresAt, ts, ts, ad.id, uid(c), Number(ad.expires_at)).run();
  if (Number(claim?.meta?.changes || 0) !== 1) {
    return fail(c, '广告状态已变化（可能已续期或下架），请刷新后重试', 409);
  }
  const paid = await charge(c, ad.id, 'renew');
  if (!paid.ok) {
    /* 扣款失败 CAS 回滚到抢占前状态（仍以新 expires_at 为守卫，
       期间被别人改过就不覆盖） */
    await c.env.DB.prepare(
      `UPDATE ads SET status = ?, decision_pending = ?, expires_at = ?, renewed_at = ?, updated_at = ?
       WHERE id = ? AND expires_at = ?`
    ).bind(prev.status, prev.decision, prev.expires,
      prev.renewed, now(), ad.id, expiresAt).run().catch(() => null);
    return fail(c, paid.message, 400, { balance: paid.bal0, need: paid.price });
  }
  await audit(c, uid(c), 'ads.renew', String(ad.id), `续期 ${paid.price} NL，到期 ${expiresAt}`);
  clearAdRenewalCache(uid(c));
  setAdRenewalGate(c.env, uid(c), false);
  return ok(c, { expiresAt, priceNL: paid.price, balance: paid.balance });
});

/** POST /api/ads/:id/decline —— 弹窗「不续期」：立即下架，解除闸门。 */
adsRoutes.post('/:id/decline', async (c: any) => {
  const no = needLogin(c); if (no) return no;
  const ad = await ownAd(c, Number(c.req.param('id')));
  if (!ad) return fail(c, '广告不存在或无权操作', 404);
  if (ad.status !== 'expired' || Number(ad.decision_pending) !== 1) {
    return fail(c, '这条广告当前不需要续期决策');
  }
  /* 守卫 status/decision/expires：与续期并发时输家不下架已付费广告 */
  const upd: any = await c.env.DB.prepare(
    `UPDATE ads SET status = 'off', decision_pending = 0, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'expired' AND decision_pending = 1 AND expires_at = ?`
  ).bind(now(), ad.id, uid(c), Number(ad.expires_at)).run();
  if (Number(upd?.meta?.changes || 0) !== 1) {
    return fail(c, '广告状态已变化（可能已续期），请刷新后重试', 409);
  }
  await logRenewal(c.env, ad.id, uid(c), 'decline', 0);
  await audit(c, uid(c), 'ads.decline', String(ad.id), '到期选择不续期，广告已下架');
  /* 还有其他到期广告时闸门仍会挡，重新算一次真实状态 */
  clearAdRenewalCache(uid(c));
  const rest = await pendingRenewals(c.env, uid(c));
  setAdRenewalGate(c.env, uid(c), rest.length > 0);
  return ok(c, { blocked: rest.length > 0 });
});

/** POST /api/ads/:id/off —— 主动下架（非到期决策）。 */
adsRoutes.post('/:id/off', async (c: any) => {
  const no = needLogin(c); if (no) return no;
  const ad = await ownAd(c, Number(c.req.param('id')));
  if (!ad) return fail(c, '广告不存在或无权操作', 404);
  if (ad.status === 'off') return ok(c, {});
  /* 到期未决策的广告必须走弹窗二选一，不能从这里偷偷下架绕过 */
  if (ad.status === 'expired' && Number(ad.decision_pending) === 1) {
    return fail(c, '请先完成到期续期决策', 403, { code: 'ADS_RENEWAL_REQUIRED' });
  }
  /* 守卫读到的 status/expires：续期刚抢占成功（expires 已变）时不下架已付费广告 */
  const upd: any = await c.env.DB.prepare(
    `UPDATE ads SET status = 'off', decision_pending = 0, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = ? AND expires_at = ?`
  ).bind(now(), ad.id, uid(c), ad.status, Number(ad.expires_at)).run();
  if (Number(upd?.meta?.changes || 0) !== 1) {
    const fresh = await ownAd(c, ad.id);
    if (fresh?.status === 'off') return ok(c, {});
    return fail(c, '广告状态已变化（可能已续期），请刷新后重试', 409);
  }
  await audit(c, uid(c), 'ads.off', String(ad.id), '主动下架广告');
  return ok(c, {});
});

/* ───────────────── 管理端 ───────────────── */

/** GET /api/admin/ads —— 全部广告（含归属邮箱），带分页口径与 5000 兜底。 */
adsAdminRoutes.get('/', async (c) => {
  await ensureAdTables(c.env);
  await sweepExpiredAds(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, u.email AS owner_email FROM ads a LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at DESC LIMIT 5000`
  ).all();
  return ok(c, {
    items: (results || []).map((r: any) => ({
      ...myAd(r as AdRow), ownerEmail: r.owner_email || '',
    })),
    priceNL: await adPrice(c.env),
    enabled: await adsEnabled(c.env),
    periodDays: AD_PERIOD_DAYS,
  });
});

/** GET /api/admin/ads/settings —— 当前定价与开关。 */
adsAdminRoutes.get('/settings', async (c) => ok(c, {
  priceNL: await adPrice(c.env), enabled: await adsEnabled(c.env),
}));

/** POST /api/admin/ads/settings —— 改价（1..100000 NL）/ 开关。 */
adsAdminRoutes.post('/settings', async (c) => {
  const body: any = await c.req.json().catch(() => ({}));
  if (body?.priceNL !== undefined) {
    const n = Number(body.priceNL);
    if (!Number.isFinite(n) || n < 1 || n > 100000) return fail(c, '每月能量需在 1 ~ 100000 NL 之间');
    await c.env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(AD_SETTING_PRICE, String(Math.floor(n))).run();
  }
  if (body?.enabled !== undefined) {
    await c.env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(AD_SETTING_ENABLED, body.enabled ? '1' : '0').run();
  }
  invalidateSettings();
  await audit(c, uid(c), 'ads.settings', 'ads', `价格 ${await adPrice(c.env)} NL / 开关 ${await adsEnabled(c.env)}`);
  return ok(c, { priceNL: await adPrice(c.env), enabled: await adsEnabled(c.env) });
});

/** POST /api/admin/ads/:id/off —— 管理员强制下架（违规内容）。 */
adsAdminRoutes.post('/:id/off', async (c) => {
  await ensureAdTables(c.env);
  const id = Number(c.req.param('id'));
  const r: any = await c.env.DB.prepare(
    "UPDATE ads SET status = 'off', decision_pending = 0, updated_at = ? WHERE id = ?"
  ).bind(now(), id).run();
  if (!Number(r?.meta?.changes)) return fail(c, '广告不存在', 404);
  clearAdRenewalCache();
  await audit(c, uid(c), 'ads.admin.off', String(id), '管理员强制下架');
  return ok(c, {});
});

/** DELETE /api/admin/ads/:id —— 删除广告与其账本。 */
adsAdminRoutes.delete('/:id', async (c) => {
  await ensureAdTables(c.env);
  const id = Number(c.req.param('id'));
  const r: any = await c.env.DB.prepare('DELETE FROM ads WHERE id = ?').bind(id).run();
  if (!Number(r?.meta?.changes)) return fail(c, '广告不存在', 404);
  await c.env.DB.prepare('DELETE FROM ad_renewals WHERE ad_id = ?').bind(id).run().catch(() => {});
  clearAdRenewalCache();
  await audit(c, uid(c), 'ads.admin.delete', String(id), '管理员删除广告');
  return ok(c, {});
});

export default adsRoutes;
