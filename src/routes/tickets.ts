/**
 * 工单系统：用户提交、追问、发图；管理员回复、关闭；双边都能发图片。
 * 状态：open 待处理 / pending 处理中 / answered 有回复 / closed 已关闭
 *
 * 2026-12-12 重做：站长要求「工单支持输入图片」+「比较大的聊天和输入框」。
 * 图片走与头像同一个 R2 桶（AVATARS），但：
 *   · 绝不用 R2 公网地址外链，统一走 /api/tickets/image/<key> 鉴权读取；
 *     工单截图常含邮箱 / 订单号，知道链接就能看是不可接受的。
 *   · key 自带上传者 uid（tk-<uid>-<ts>-<rand>.<ext>），读取时双重校验：
 *     上传者本人或管理员 + 该图确实挂在一条当前用户有权看的工单回复里。
 *   · 数据库只存 key 数组（ticket_replies.images，JSON TEXT），不存 URL，
 *     后台改 R2 设置后旧图照常能开；外链字符串一律拒绝，杜绝存储型注入。
 *   · 老库没有 images 列：运行时 PRAGMA + ALTER 幂等补齐，不改 schema.sql，
 *     本轮部署零远程 DDL。R2 绑定缺失时明确 501，纯文字工单照常可用。
 */
import { Hono } from 'hono';
import { ok, fail, now, audit } from '../lib/util.js';

const app = new Hono();

const STATUSES = ['open', 'pending', 'answered', 'closed'];
const STATUS_CN: Record<string, string> = {
  open: '待处理',
  pending: '处理中',
  answered: '有回复',
  closed: '已关闭',
};
const MAX_IMAGES = 4;
const IMAGE_KEY_RE = /^tk-(\d+)-[a-z0-9]+-[a-f0-9]{12}\.(png|jpg|gif|webp)$/;
const SAFE_KEY_RE = /^tk-\d+-[a-z0-9]+-[a-f0-9]{12}\.(png|jpg|gif|webp)$/;

/* ── 老库补列（幂等；每个 isolate 只跑一次 PRAGMA） ─────────────────── */
let imageColReady = false;
async function ensureImageColumn(env: any): Promise<boolean> {
  if (imageColReady) return true;
  const db = env?.DB;
  if (!db) return false;
  try {
    const info: any = await db.prepare('PRAGMA table_info(ticket_replies)').all();
    const have = new Set((info?.results || []).map((r: any) => String(r.name)));
    if (!have.has('images')) {
      await db.prepare('ALTER TABLE ticket_replies ADD COLUMN images TEXT').run();
    }
    imageColReady = true;
    return true;
  } catch {
    /* 表不存在 / DDL 抖动：本次降级为纯文字工单，绝不静默丢图 */
    return false;
  }
}

/** 只接受本站上传接口产出的 key，且必须属于当前登录用户（管理员也只用自己的图）。 */
function normalizeImages(raw: any, uid: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const key = String(v || '').trim();
    const m = IMAGE_KEY_RE.exec(key);
    if (!m || Number(m[1]) !== uid) continue;   // 别人的 key / 外链 / 伪造一律丢弃
    if (!out.includes(key)) out.push(key);
    if (out.length >= MAX_IMAGES) break;
  }
  return out;
}
function parseImages(raw: any): string[] {
  try {
    const a = JSON.parse(String(raw || '[]'));
    return Array.isArray(a) ? a.filter((k: any) => SAFE_KEY_RE.test(String(k))).slice(0, MAX_IMAGES) : [];
  } catch { return []; }
}
const imageUrl = (key: string) => `/api/tickets/image/${encodeURIComponent(key)}`;

/** 写一条回复；images 列补不上时回退纯文字并如实告知前端。 */
async function insertReply(c: any, ticketId: number, uid: number, isAdmin: number,
                           content: string, images: string[], ts: number): Promise<boolean> {
  const db = c.env.DB;
  const col = await ensureImageColumn(c.env);
  if (col && images.length) {
    try {
      await db.prepare(
        'INSERT INTO ticket_replies (ticket_id, user_id, is_admin, content, images, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(ticketId, uid, isAdmin, content, JSON.stringify(images), ts).run();
      return true;
    } catch { /* 落到下面的纯文字分支 */ }
  }
  await db.prepare(
    'INSERT INTO ticket_replies (ticket_id, user_id, is_admin, content, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(ticketId, uid, isAdmin, content, ts).run();
  return false;   // imagesDropped
}

/* ── 图片上传（必须早于 /:id 系列路由注册） ─────────────────────────── */
/** POST /api/tickets/upload —— multipart/form-data，单张，返回 key 与鉴权 URL。 */
app.post('/upload', async (c) => {
  const u = c.get('user');
  if (!u) return fail(c, '请先登录', 401, { needLogin: true });
  const bucket: any = c.env.AVATARS;
  if (!bucket?.put) {
    return fail(c, '当前站点未开启图片上传（R2 存储未绑定），可先用文字描述问题', 501);
  }

  let form: FormData;
  try { form = await c.req.formData(); } catch { return fail(c, '上传格式不正确'); }
  const file: any = form.get('file');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    return fail(c, '请选择图片文件');
  }

  const maxKb = Math.max(1, Math.min(10240, Number(c.env.TICKET_IMAGE_MAX_KB || 5120)));
  if (file.size > maxKb * 1024) return fail(c, `图片不能超过 ${maxKb} KB`);
  if (file.size < 16) return fail(c, '图片文件无效');

  const type = String(file.type || '').toLowerCase();
  const extMap: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg',
    'image/gif': 'gif', 'image/webp': 'webp',
  };
  const ext = extMap[type];
  if (!ext) return fail(c, '仅支持 PNG / JPG / GIF / WebP 图片');

  /* 魔数校验：Content-Type 可以伪造，前 12 字节不行 */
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
  const key = `tk-${Number(u.id)}-${Date.now().toString(36)}-${hex}.${ext}`;
  await bucket.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` },
  });
  await audit(c, u.id, 'ticket.image.upload', key, `工单图片 ${Math.ceil(file.size / 1024)} KB`);
  return ok(c, { key, url: imageUrl(key), size: Number(file.size) });
});

/** GET /api/tickets/image/:key —— 只有工单参与者 / 管理员能读，绝不公开外链。 */
app.get('/image/:key', async (c) => {
  const u = c.get('user');
  if (!u) return fail(c, '请先登录', 401, { needLogin: true });
  const key = String(c.req.param('key') || '').trim();
  const m = IMAGE_KEY_RE.exec(key);
  if (!m) return fail(c, '图片标识不合法', 400);
  const uploader = Number(m[1]);
  const isAdmin = u.role === 'admin';
  if (!isAdmin && uploader !== Number(u.id)) return fail(c, '无权查看该图片', 403);

  await ensureImageColumn(c.env);
  const bind: any = await c.env.DB.prepare(
    `SELECT r.ticket_id, t.user_id AS owner FROM ticket_replies r
     JOIN tickets t ON t.id = r.ticket_id
     WHERE r.images LIKE ? LIMIT 1`
  ).bind(`%${key}%`).first().catch(() => null);
  if (!bind) return fail(c, '图片不存在或尚未发送', 404);
  if (!isAdmin && Number(bind.owner) !== Number(u.id)) return fail(c, '无权查看该图片', 403);

  const bucket: any = c.env.AVATARS;
  const obj: any = bucket?.get ? await bucket.get(key) : null;
  if (!obj?.body) return fail(c, '图片已失效', 404);
  const ct = String(obj.httpMetadata?.contentType || 'application/octet-stream');
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': ct,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    },
  });
});

/** 列表：管理员看全部，普通用户只看自己的 */
app.get('/', async (c) => {
  const u = c.get('user');
  const status = String(c.req.query('status') || '').trim();
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const size = 10;

  const where: string[] = [];
  const binds: any[] = [];
  if (u.role !== 'admin') { where.push('t.user_id = ?'); binds.push(u.id); }
  if (status && STATUSES.includes(status)) { where.push('t.status = ?'); binds.push(status); }
  const wSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const total: any = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM tickets t ${wSql}`)
    .bind(...binds).first();

  const colOk = await ensureImageColumn(c.env);
  const previews = colOk
    ? `,
            (SELECT r.content FROM ticket_replies r WHERE r.ticket_id = t.id ORDER BY r.id DESC LIMIT 1) AS last_content,
            (SELECT r.images FROM ticket_replies r WHERE r.ticket_id = t.id
              ORDER BY r.id DESC LIMIT 1) AS last_images` : '';
  let rows: any[] = [];
  try {
    const { results }: any = await c.env.DB.prepare(
      `SELECT t.*,
              (SELECT COUNT(*) FROM ticket_replies r WHERE r.ticket_id = t.id) AS reply_count,
              (SELECT MAX(r.created_at) FROM ticket_replies r WHERE r.ticket_id = t.id) AS last_reply_at
              ${previews}
       FROM tickets t ${wSql}
       ORDER BY t.updated_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(...binds, size, (page - 1) * size)
      .all();
    rows = results || [];
  } catch {
    /* 老库补列彻底失败时也不能让工单列表打不开：退回最基础的列表查询。 */
    const { results }: any = await c.env.DB.prepare(
      `SELECT t.* FROM tickets t ${wSql} ORDER BY t.updated_at DESC LIMIT ? OFFSET ?`
    ).bind(...binds, size, (page - 1) * size).all();
    rows = results || [];
  }

  // 附邮箱，便于管理员识别
  const ids = rows.map((r: any) => r.user_id);
  let emails: Record<string, string> = {};
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const { results: us }: any = await c.env.DB.prepare(
      `SELECT id, email FROM users WHERE id IN (${ph})`
    ).bind(...ids).all();
    emails = Object.fromEntries((us || []).map((x: any) => [x.id, x.email]));
  }

  return ok(c, {
    items: rows.map((t: any) => ({
      ...t,
      lastImages: parseImages(t.last_images).length,
      statusCn: STATUS_CN[t.status] || t.status,
      userEmail: emails[t.user_id] || '',
    })),
    total: Number(total?.n || 0),
    page,
    size,
    pages: Math.max(1, Math.ceil(Number(total?.n || 0) / size)),
    statusCn: STATUS_CN,
    isAdmin: u.role === 'admin',
  });
});

/** 详情含回复（图片 key → 鉴权 URL） */
app.get('/:id', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const t: any = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
  if (!t) return fail(c, '工单不存在', 404);
  if (u.role !== 'admin' && Number(t.user_id) !== Number(u.id)) return fail(c, '无权查看', 403);

  await ensureImageColumn(c.env);
  const { results }: any = await c.env.DB.prepare(
    `SELECT r.*, u.email FROM ticket_replies r
     JOIN users u ON u.id = r.user_id
     WHERE r.ticket_id = ? ORDER BY r.id ASC`
  ).bind(id).all();

  const owner: any = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?')
    .bind(t.user_id).first().catch(() => null);
  return ok(c, {
    ticket: { ...t, statusCn: STATUS_CN[t.status] || t.status, userEmail: String(owner?.email || '') },
    replies: (results || []).map((r: any) => {
      const keys = parseImages(r.images);
      const rest: any = { ...r };
      delete rest.images;   // 原始 JSON 字符串不下发，避免与 images URL 数组混淆
      return { ...rest, imageKeys: keys, images: keys.map(imageUrl) };
    }),
    isAdmin: u.role === 'admin',
  });
});

/** 提交工单（可只发图不写字） */
app.post('/', async (c) => {
  const u = c.get('user');
  const body: any = await c.req.json().catch(() => ({}));
  const subject = String(body.subject ?? '').trim().slice(0, 120);
  const content = String(body.content ?? '').trim().slice(0, 4000);
  const images = normalizeImages(body.images, Number(u.id));
  if (!subject) return fail(c, '请填写工单标题');
  if (!content && !images.length) return fail(c, '请填写工单内容或附上图片');

  // 简单防刷：30 秒内只能提交 1 个
  const recent = await c.env.DB.prepare(
    'SELECT id FROM tickets WHERE user_id = ? AND created_at > ?'
  ).bind(u.id, now() - 30_000).first();
  if (recent) return fail(c, '提交太频繁，请稍后再试');

  const ts = now();
  const ins: any = await c.env.DB.prepare(
    'INSERT INTO tickets (user_id, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(u.id, subject, 'open', ts, ts).run();

  const tid = Number(ins.meta?.last_row_id);
  const saved = await insertReply(c, tid, Number(u.id), 0, content, images, ts);
  await audit(c, u.id, 'ticket.create', '#' + tid, subject + (images.length ? `（${images.length} 图）` : ''));
  return ok(c, { id: tid, imagesDropped: images.length > 0 && !saved });
});

/** 回复 / 追加追问（可只发图） */
app.post('/:id/reply', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const body: any = await c.req.json().catch(() => ({}));
  const content = String(body.content ?? '').trim().slice(0, 4000);
  const images = normalizeImages(body.images, Number(u.id));
  if (!content && !images.length) return fail(c, '请输入内容或添加图片');

  const t: any = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
  if (!t) return fail(c, '工单不存在', 404);
  if (u.role !== 'admin' && Number(t.user_id) !== Number(u.id)) return fail(c, '无权回复', 403);
  if (t.status === 'closed') return fail(c, '工单已关闭，无法追加回复');

  const isAdmin = u.role === 'admin' ? 1 : 0;
  const ts = now();
  const saved = await insertReply(c, id, Number(u.id), isAdmin, content, images, ts);

  // 管理员回复 → 有回复；用户追问 → 处理中
  const next = isAdmin ? 'answered' : 'pending';
  await c.env.DB.prepare('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?')
    .bind(next, ts, id).run();

  await audit(c, u.id, 'ticket.reply', '#' + id,
    (isAdmin ? '管理员回复 · ' : '用户追问 · ') + (content.slice(0, 40) || `${images.length} 张图片`));
  return ok(c, { status: next, imagesDropped: images.length > 0 && !saved });
});

/** 关闭工单（发起者或管理员） */
app.post('/:id/close', async (c) => {
  const u = c.get('user');
  const id = Number(c.req.param('id'));
  const t: any = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
  if (!t) return fail(c, '工单不存在', 404);
  if (u.role !== 'admin' && Number(t.user_id) !== Number(u.id)) return fail(c, '无权关闭', 403);

  await c.env.DB.prepare('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?')
    .bind('closed', now(), id).run();
  await audit(c, u.id, 'ticket.close', '#' + id);
  return ok(c, {});
});

export default app;
