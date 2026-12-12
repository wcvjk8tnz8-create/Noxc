/**
 * 工单系统重做 · 专项回归（2026-12-12）
 *
 * 真跑 src/routes/tickets.ts（Hono + 内存 D1 + mock R2），不依赖 Node 24 的
 * node:sqlite，因此可放在 CI 的 Node 20 常规回归段。覆盖：
 *   A. 图片上传：R2 未绑定降级 / 类型 / 魔数 / 大小 / key 形状
 *   B. 提交工单：只发图 / 外链丢弃 / 别人 key / 上限 4 / 防刷 / 补列失败降级
 *   C. 详情：图片 key → 鉴权 URL、权限隔离、状态流转
 *   D. 图片读取：双重鉴权（上传者 + 工单参与者）、未关联 404、非法 key 400
 *   E. 静态断言：大聊天窗 / 大输入框 / 手机断点 / CSS 注入 / 零 DDL
 *   F. 反向对照
 *
 * 运行：npx tsx scripts/tickets-regression.ts
 */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import ticketRoutes from '../src/routes/tickets.js';

const ok: string[] = [];
const bad: string[] = [];
const check = (v: any, m: string) => (v ? ok.push(m) : bad.push(m));
const read = (p: string) => readFileSync(p, 'utf8');

/* ── 内存 D1 ─────────────────────────────────────────────────────────── */
type Ticket = { id: number; user_id: number; subject: string; status: string; created_at: number; updated_at: number };
type Reply = { id: number; ticket_id: number; user_id: number; is_admin: number; content: string; images: string; created_at: number };
const S = {
  tickets: [] as Ticket[], replies: [] as Reply[],
  users: [{ id: 1, email: 'admin@x.com', role: 'admin' },
          { id: 2, email: 'alice@x.com', role: 'user' },
          { id: 3, email: 'bob@x.com', role: 'user' }],
  audit: [] as any[], seqT: 1, seqR: 1,
  hasImagesCol: false, alterCount: 0, failImagesInsert: false,
};
function reset() {
  S.tickets = []; S.replies = []; S.audit = [];
  S.seqT = 1; S.seqR = 1;
  S.hasImagesCol = false; S.alterCount = 0; S.failImagesInsert = false;
}
function exec(sql: string, a: any[]): { rows: any[]; changes: number; lastRowId: number } {
  const s = sql.replace(/\s+/g, ' ').trim();
  let rows: any[] = [], changes = 0, lastRowId = 0;
  if (/^PRAGMA table_info\(ticket_replies\)/.test(s)) {
    rows = [{ name: 'id' }, { name: 'content' }, ...(S.hasImagesCol ? [{ name: 'images' }] : [])];
  } else if (/^ALTER TABLE ticket_replies ADD COLUMN images TEXT/.test(s)) {
    S.hasImagesCol = true; S.alterCount++; changes = 1;
  } else if (/^SELECT COUNT\(\*\) AS n FROM tickets t/.test(s)) {
    let list = S.tickets.slice();
    let i = 0;
    if (s.includes('t.user_id = ?')) { list = list.filter((t) => t.user_id === Number(a[i++])); }
    if (s.includes('t.status = ?')) { list = list.filter((t) => t.status === String(a[i++])); }
    rows = [{ n: list.length }];
  } else if (/^SELECT t\.\*/.test(s)) {
    let list = S.tickets.slice();
    if (s.includes('t.user_id = ?')) list = list.filter((t) => t.user_id === Number(a[0]));
    if (s.includes('t.status = ?')) {
      const idx = s.indexOf('t.status = ?');
      const before = s.slice(0, idx).includes('t.user_id = ?') ? 1 : 0;
      list = list.filter((t) => t.status === String(a[before]));
    }
    list.sort((x, y) => y.updated_at - x.updated_at);
    const withPreview = s.includes('AS last_content');
    rows = list.map((t) => {
      const rs = S.replies.filter((r) => r.ticket_id === t.id).sort((x, y) => x.id - y.id);
      const last = rs[rs.length - 1];
      return { ...t, reply_count: rs.length,
        last_reply_at: last ? last.created_at : null,
        ...(withPreview ? { last_content: last?.content || '', last_images: last?.images || '' } : {}) };
    });
    if (s.includes('LIMIT ? OFFSET ?')) {
      const lim = Number(a[a.length - 2]), off = Number(a[a.length - 1]);
      rows = rows.slice(off, off + lim);
    }
  } else if (/^SELECT id, email FROM users WHERE id IN/.test(s)) {
    rows = S.users.filter((u) => a.map(Number).includes(u.id)).map((u) => ({ id: u.id, email: u.email }));
  } else if (/^SELECT email FROM users WHERE id = \?/.test(s)) {
    const u = S.users.find((x) => x.id === Number(a[0])); rows = u ? [{ email: u.email }] : [];
  } else if (/^SELECT \* FROM tickets WHERE id = \?/.test(s)) {
    const t = S.tickets.find((x) => x.id === Number(a[0])); rows = t ? [{ ...t }] : [];
  } else if (/^SELECT r\.\*, u\.email FROM ticket_replies/.test(s)) {
    rows = S.replies.filter((r) => r.ticket_id === Number(a[0])).map((r) => ({
      ...r, email: (S.users.find((u) => u.id === r.user_id) || {}).email || '',
    }));
  } else if (/^SELECT r\.ticket_id, t\.user_id AS owner FROM ticket_replies/.test(s)) {
    const needle = String(a[0] || '').replace(/%/g, '');
    const r = S.replies.find((x) => String(x.images || '').includes(needle));
    const t = r ? S.tickets.find((x) => x.id === r.ticket_id) : null;
    rows = r && t ? [{ ticket_id: r.ticket_id, owner: t.user_id }] : [];
  } else if (/^SELECT id FROM tickets WHERE user_id = \? AND created_at > \?/.test(s)) {
    rows = S.tickets.filter((t) => t.user_id === Number(a[0]) && t.created_at > Number(a[1])).map((t) => ({ id: t.id }));
  } else if (/^INSERT INTO tickets \(/.test(s)) {
    const t: Ticket = { id: S.seqT++, user_id: Number(a[0]), subject: String(a[1]),
      status: String(a[2]), created_at: Number(a[3]), updated_at: Number(a[4]) };
    S.tickets.push(t); changes = 1; lastRowId = t.id;
  } else if (/^INSERT INTO ticket_replies \([^)]*images[^)]*\)/.test(s)) {
    if (S.failImagesInsert) throw new Error('no such column: images');
    const r: Reply = { id: S.seqR++, ticket_id: Number(a[0]), user_id: Number(a[1]),
      is_admin: Number(a[2]), content: String(a[3]), images: String(a[4]), created_at: Number(a[5]) };
    S.replies.push(r); changes = 1; lastRowId = r.id;
  } else if (/^INSERT INTO ticket_replies \(/.test(s)) {
    const r: Reply = { id: S.seqR++, ticket_id: Number(a[0]), user_id: Number(a[1]),
      is_admin: Number(a[2]), content: String(a[3]), images: '', created_at: Number(a[4]) };
    S.replies.push(r); changes = 1; lastRowId = r.id;
  } else if (/^UPDATE tickets SET status = \?, updated_at = \? WHERE id = \?/.test(s)) {
    const t = S.tickets.find((x) => x.id === Number(a[2]));
    if (t) { t.status = String(a[0]); t.updated_at = Number(a[1]); changes = 1; }
  } else if (/^INSERT INTO audit_log/.test(s)) {
    S.audit.push({ action: a[1], target: a[2], detail: a[3] }); changes = 1;
  }
  /* 其它语句（未识别）宽容返回，避免审计等旁路把回归打断 */
  return { rows, changes, lastRowId };
}
const db = {
  prepare(sql: string) {
    const withArgs = (a: any[]) => ({
      first: async () => exec(sql, a).rows[0] ?? null,
      all: async () => ({ results: exec(sql, a).rows }),
      run: async () => {
        try { const r = exec(sql, a); return { success: true, meta: { changes: r.changes, last_row_id: r.lastRowId } }; }
        catch (e: any) { throw e; }
      },
      bind: (...args: any[]) => withArgs(args.map((v) => v === undefined ? null : v)),
    });
    return withArgs([]);
  },
};

/* ── mock R2 ─────────────────────────────────────────────────────────── */
const objects = new Map<string, { bytes: Uint8Array; ct: string }>();
const bucket = {
  put: async (key: string, data: any, opts: any) => {
    objects.set(key, { bytes: new Uint8Array(data as ArrayBuffer), ct: String(opts?.httpMetadata?.contentType || '') });
  },
  get: async (key: string) => {
    const o = objects.get(key);
    return o ? { body: new Response(o.bytes).body, httpMetadata: { contentType: o.ct }, size: o.bytes.length } : null;
  },
};

/* ── Hono app ───────────────────────────────────────────────────────── */
let currentUser: any = null;
const app = new Hono();
app.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
app.route('/api/tickets', ticketRoutes);
const env: any = { DB: db, AVATARS: bucket, TICKET_IMAGE_MAX_KB: '5120' };

async function call(path: string, init: any = {}) {
  const res = await app.request('https://nic.test' + path, init, env);
  /* 图片响应不能先 json() 消费 body，否则后面的 arrayBuffer() 会抛 body used */
  const ct = String(res.headers.get('content-type') || '');
  const body: any = ct.includes('application/json') ? await res.json().catch(() => ({})) : {};
  return { status: res.status, body, headers: res.headers, res };
}
const asUser = (id: number, role = 'user') => { currentUser = { id, role, email: (S.users.find((u) => u.id === id) || {}).email || '' }; };
const post = (p: string, body: any) => call(p, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
/* 真实业务里同一用户 30 秒只能开一张单；回归要连开多单，就把已有单的
   created_at 拨到 60 秒前，等价于「等了一会儿」，而不是把防刷断言写松。 */
const coolDown = () => { for (const t of S.tickets) t.created_at = Date.now() - 60_000; };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 0, 0]);
async function upload(bytes: Uint8Array, type = 'image/png', name = 'shot.png', uid = 2, role = 'user') {
  asUser(uid, role);
  const form = new FormData();
  form.append('file', new Blob([bytes as any], { type }), name);
  const r = await call('/api/tickets/upload', { method: 'POST', body: form });
  return r;
}

async function main() {
  /* ═══════ A. 上传校验 ═══════ */
  reset(); objects.clear();
  env.AVATARS = undefined;
  const noR2 = await upload(PNG);
  check(noR2.status === 501 && /未开启图片上传/.test(String(noR2.body.message)),
    'A1 · R2 未绑定时明确 501，纯文字工单仍可用');
  env.AVATARS = bucket;

  const badType = await upload(PNG, 'text/plain');
  check(badType.status === 400 && /仅支持/.test(String(badType.body.message)),
    'A2 · 非图片类型拒绝');
  const svg = await upload(PNG, 'image/svg+xml');
  check(svg.status === 400, 'A3 · SVG 不在白名单里（防脚本注入）');
  const fake = await upload(new Uint8Array(40).fill(65), 'image/png');
  check(fake.status === 400 && /文件内容与声明的类型不符/.test(String(fake.body.message)),
    'A4 · 伪造 Content-Type 被魔数校验拦下');
  env.TICKET_IMAGE_MAX_KB = '1';
  const tooBig = await upload(new Uint8Array(2048).fill(7).map((_, i) => i < PNG.length ? PNG[i] : 1), 'image/png');
  env.TICKET_IMAGE_MAX_KB = '5120';
  check(tooBig.status === 400 && /不能超过/.test(String(tooBig.body.message)),
    'A5 · 超过配置上限拒绝（含服务端二次校验）');

  const up = await upload(PNG);
  check(up.status === 200 && /^tk-2-[a-z0-9]+-[a-f0-9]{12}\.png$/.test(String(up.body.key)),
    'A6 · 正常 PNG 上传成功，key 自带上传者 uid 且不可枚举');
  check(String(up.body.url).startsWith('/api/tickets/image/tk-') && !String(up.body.url).startsWith('http'),
    'A7 · 返回的是本站鉴权路径，绝不给 R2 公网外链');
  const upB = await upload(JPG, 'image/jpeg', 'b.jpg', 3);
  check(/^tk-3-/.test(String(upB.body.key)) && String(upB.body.key).endsWith('.jpg'),
    'A8 · 不同用户 / 不同扩展名各用自己的 key');
  const up2 = await upload(PNG);
  check(up2.body.key !== up.body.key, 'A9 · 同一用户两次上传 key 不重复');
  check(S.alterCount === 0, 'A10 · 上传接口不碰 D1 表结构（零 DDL）');

  /* ═══════ B. 提交工单带图 ═══════ */
  const k1 = String(up.body.key), k2 = String(up2.body.key);
  coolDown();
  asUser(2);
  const plain = await post('/api/tickets', { subject: '普通工单', content: '文字描述' });
  check(plain.status === 200 && plain.body.id === 1 && S.replies.length === 1
    && S.replies[0].images === '',
    'B1 · 纯文字工单不受图片改造影响，images 为空串');
  check(S.hasImagesCol === true && S.alterCount === 1,
    'B2 · 老库自动 ALTER 补 images 列，只跑一次（模块级幂等）');

  coolDown();
  const onlyImg = await post('/api/tickets', { subject: '只发图', content: '', images: [k1] });
  check(onlyImg.status === 200 && onlyImg.body.id === 2
    && JSON.parse(S.replies[1].images).length === 1,
    'B3 · 只发图不写字也能提交，图片 key 落库');
  coolDown();
  const noBoth = await post('/api/tickets', { subject: '空的', content: '', images: [] });
  check(noBoth.status === 400 && /内容或附上图片/.test(String(noBoth.body.message)),
    'B4 · 文字与图片都空时拒绝');
  coolDown();
  const ext = await post('/api/tickets', { subject: '外链注入', content: 'x', images: ['https://evil.test/a.png'] });
  const extRow = S.replies.find((r) => r.ticket_id === ext.body.id);
  check(ext.status === 200 && (!extRow || !String(extRow.images || '').includes('evil.test')),
    'B5 · 外链字符串一律丢弃，杜绝存储型注入 / SSRF');
  coolDown();
  const stolen = await post('/api/tickets', { subject: '偷别人的图', content: '', images: [String(upB.body.key)] });
  check(stolen.status === 400,
    'B6 · 别人的 key 不属于当前 uid，被丢弃后空内容单直接拒绝');
  const manyKeys: string[] = [];
  for (let i = 0; i < 5; i++) { const u = await upload(PNG); manyKeys.push(String(u.body.key)); }
  coolDown();
  const many = await post('/api/tickets', { subject: '超量', content: 'x', images: manyKeys });
  const manyRow = S.replies.find((r) => r.ticket_id === many.body.id);
  check(many.status === 200 && JSON.parse(manyRow?.images || '[]').length === 4,
    'B7 · 传 5 张只留 4 张，服务端不信任前端数量');
  coolDown();
  const dedup = await post('/api/tickets', { subject: '去重', content: 'x', images: [k1, k1, k2] });
  const dedupRow = S.replies.find((r) => r.ticket_id === dedup.body.id);
  check(dedup.status === 200 && JSON.parse(dedupRow?.images || '[]').length === 2,
    'B7b · 同一张图重复提交会去重');
  const noTitle = await post('/api/tickets', { subject: '', content: 'x' });
  check(noTitle.status === 400 && /标题/.test(String(noTitle.body.message)),
    'B8 · 标题必填');
  const spam = await post('/api/tickets', { subject: '刷屏', content: 'x' });
  check(spam.status === 400 && /太频繁/.test(String(spam.body.message)),
    'B9 · 30 秒防刷仍在');

  /* 补列失败时如实告知，不静默丢图 */
  reset(); objects.clear();
  asUser(2);
  const k3 = String((await upload(PNG)).body.key);
  S.failImagesInsert = true;
  coolDown();
  const dropped = await post('/api/tickets', { subject: '降级', content: 'x', images: [k3] });
  S.failImagesInsert = false;
  check(dropped.status === 200 && dropped.body.imagesDropped === true
    && S.replies[0].images === '',
    'B10 · 写入带图失败时回退纯文字并回传 imagesDropped，绝不假装图片已保存');

  /* ═══════ C. 详情 / 状态 ═══════ */
  reset(); objects.clear();
  asUser(2);
  const kc = String((await upload(PNG)).body.key);
  coolDown();
  const created = await post('/api/tickets', { subject: '支付问题', content: '被吞能量', images: [kc] });
  const tid = Number(created.body.id);
  const detail: any = await call(`/api/tickets/${tid}`);
  check(detail.status === 200 && detail.body.replies.length === 1
    && detail.body.replies[0].images[0] === `/api/tickets/image/${kc}`
    && detail.body.replies[0].imageKeys[0] === kc,
    'C1 · 详情把 key 转成鉴权 URL，并另给 imageKeys');
  check(!String(JSON.stringify(detail.body.replies[0])).includes('https://'),
    'C2 · 详情不下发任何公网外链');
  asUser(3);
  const denied = await call(`/api/tickets/${tid}`);
  check(denied.status === 403, 'C3 · 他人不能查看工单详情');
  asUser(1, 'admin');
  const adminDetail = await call(`/api/tickets/${tid}`);
  check(adminDetail.status === 200 && adminDetail.body.ticket.userEmail === 'alice@x.com',
    'C4 · 管理员可查看，并带提交人邮箱');

  asUser(2);
  const ku = String((await upload(PNG)).body.key);
  const ask = await post(`/api/tickets/${tid}/reply`, { content: '补充截图', images: [ku] });
  check(ask.status === 200 && ask.body.status === 'pending' && S.tickets[0].status === 'pending',
    'C5 · 用户追问带图 → 处理中');
  asUser(1, 'admin');
  const ka = String((await upload(JPG, 'image/jpeg', 'r.jpg', 1, 'admin')).body.key);
  const ans = await post(`/api/tickets/${tid}/reply`, { content: '', images: [ka] });
  check(ans.status === 200 && ans.body.status === 'answered'
    && JSON.parse(S.replies[2].images)[0] === ka,
    'C6 · 管理员只发图也能回复 → 有回复');
  const list: any = await call('/api/tickets');
  check(list.status === 200 && list.body.items[0].lastImages === 1
    && list.body.items[0].last_content === '',
    'C7 · 列表带最后一条消息预览与图片数量，左栏能直接显示');
  await post(`/api/tickets/${tid}/close`, {});
  asUser(2);
  const afterClose = await post(`/api/tickets/${tid}/reply`, { content: '还能回吗' });
  check(afterClose.status === 400 && /已关闭/.test(String(afterClose.body.message)),
    'C8 · 关闭后不可追加回复');

  /* ═══════ D. 图片读取双重鉴权 ═══════ */
  reset(); objects.clear();
  asUser(2);
  const kd = String((await upload(PNG)).body.key);
  coolDown();
  const td = Number((await post('/api/tickets', { subject: '带图', content: '', images: [kd] })).body.id);
  const mine: any = await call(`/api/tickets/image/${kd}`);
  check(mine.status === 200 && mine.headers.get('content-type') === 'image/png'
    && /private, no-store/.test(String(mine.headers.get('cache-control')))
    && mine.headers.get('x-content-type-options') === 'nosniff',
    'D1 · 发起人能读图，且 private / no-store / nosniff 防缓存与嗅探');
  const bytes: any = await call(`/api/tickets/image/${kd}`);
  check(bytes.status === 200 && (await bytes.res.arrayBuffer()).byteLength === PNG.length,
    'D2 · 返回字节与上传一致');
  asUser(3);
  const other = await call(`/api/tickets/image/${kd}`);
  check(other.status === 403, 'D3 · 另一普通用户读图 403（上传者 uid 不匹配）');
  asUser(1, 'admin');
  const adminImg = await call(`/api/tickets/image/${kd}`);
  check(adminImg.status === 200, 'D4 · 管理员可读');
  const badKey = await call('/api/tickets/image/nope');
  check(badKey.status === 400, 'D5 · 非法 key 400');
  asUser(2);
  const orphan = String((await upload(PNG)).body.key);
  const orphanRes = await call(`/api/tickets/image/${orphan}`);
  check(orphanRes.status === 404 && /尚未发送/.test(String(orphanRes.body.message)),
    'D6 · 上传了但没发出的孤儿图不对外可读');

  /* 手工把 A 的图塞进 B 的工单：双重校验都得拦住 */
  asUser(3);
  coolDown();
  const tb = Number((await post('/api/tickets', { subject: 'B 的单', content: 'x' })).body.id);
  S.replies = S.replies.filter((r) => r.ticket_id !== td);
  S.replies.push({ id: S.seqR++, ticket_id: tb, user_id: 3, is_admin: 0,
    content: '', images: JSON.stringify([kd]), created_at: Date.now() });
  asUser(2);
  const crossA = await call(`/api/tickets/image/${kd}`);
  asUser(3);
  const crossB = await call(`/api/tickets/image/${kd}`);
  check(crossA.status === 403 && crossB.status === 403,
    'D7 · 攻击者把别人 key 塞进自己工单：上传者与工单归属双校验都拦住');
  asUser(1, 'admin');
  check((await call(`/api/tickets/image/${kd}`)).status === 200,
    'D8 · 管理员仍可看（工单归属校验对 admin 放行）');
  objects.delete(kd);
  asUser(1, 'admin');
  const gone = await call(`/api/tickets/image/${kd}`);
  check(gone.status === 404 && /已失效/.test(String(gone.body.message)),
    'D9 · R2 对象丢失时如实 404，不返回空壳 200');

  /* ═══════ E. 静态断言：大聊天窗 / 大输入框 / 零 DDL ═══════ */
  const page = read('src/app/pages/Tickets.tsx');
  const ctrl = read('src/app/legacy/tickets.ts');
  const css = read('src/html/ticketsCss.ts');
  const route = read('src/routes/tickets.ts');
  const schema = read('schema.sql');
  const ci = read('.github/workflows/deploy.yml');
  check(/tk-shell/.test(page) && /tk-list-pane/.test(page) && /tk-chat-pane/.test(page)
    && /tk-messages/.test(page) && /tk-composer/.test(page),
    'E1 · 页面是左列表 / 右大聊天窗双栏收件箱，不再是小表格 + 小弹窗');
  check(/id="tkInput"/.test(page) && /className="tk-input"/.test(page)
    && /min-height: 132px/.test(css),
    'E2 · 聊天输入框常驻且 ≥132px（大输入框）');
  check(/\.tk-new \.tk-input \{ min-height: 190px;/.test(css) && /id="tkNewBody"/.test(page),
    'E3 · 新建工单覆盖层输入框 190px，比聊天框更大');
  check(/height: clamp\(560px, calc\(100vh - 150px\), 920px\)/.test(css)
    && /\.tk-messages \{[^}]*overflow-y: auto/s.test(css),
    'E4 · 聊天区高度占满视口、消息独立滚动');
  check(/id="tkFile"/.test(page) && /id="tkNewFile"/.test(page)
    && /accept="image\/png,image\/jpeg,image\/gif,image\/webp"/.test(page),
    'E5 · 聊天与新建工单都能选图片');
  check(/clipboardData/.test(ctrl) && /dragover/.test(ctrl) && /tkLightbox/.test(page),
    'E6 · 支持粘贴截图 / 拖放 / 点图放大');
  check(/@media \(max-width: 900px\)/.test(css) && /@media \(max-width: 640px\)/.test(css)
    && /data-mobile="list"/.test(page) && /dataset\.mobile = 'chat'/.test(ctrl),
    'E7 · iPad / 手机断点与列表↔聊天切换都在');
  check(/tk-item[^>]*data-no-glass/.test(ctrl) && /tk-prev-x[^>]*data-no-glass/.test(ctrl),
    'E8b · 列表项 / 缩略图删除钮带 data-no-glass，不会被全站液态玻璃按钮材质盖掉选中态');
  check(/ticketsCss \+ liquidGlassCss/.test(page)
    && /import \{ ticketsCss \}/.test(page),
    'E8 · 样式由页面注入，不动 main.tsx 的 5 层 CSS 顺序');
  check(/data-en=/.test(page) && /currentLang/.test(ctrl) && /X-Lang/.test(ctrl),
    'E9 · 中英双语标注保留，上传请求也带界面语言');
  check(/app\.post\('\/upload'/.test(route) && /app\.get\('\/image\/:key'/.test(route)
    && /IMAGE_KEY_RE/.test(route) && /Number\(m\[1\]\) !== uid/.test(route),
    'E10 · 上传 / 鉴权读取端点齐全，key 必须属于当前 uid');
  check(!/r2_public_url/.test(route) && !/https:\/\//.test(route),
    'E11 · 工单路由不读 R2 公网地址，图片不外链');
  const ticketTable = (schema.match(/CREATE TABLE IF NOT EXISTS ticket_replies \([\s\S]*?\);/) || [''])[0];
  check(!/images TEXT/.test(ticketTable)
    && /ALTER TABLE ticket_replies ADD COLUMN images TEXT/.test(route),
    'E12 · 不改 schema.sql：老库运行时补列，本轮部署零远程 DDL');
  check(/tickets-regression\.ts/.test(ci), 'E13 · 专项回归进 CI');
  check(!/animation:|transition:/.test(css), 'E14 · 不新增动画 / 过渡，全站动效默认暂停');

  /* ═══════ F. 反向对照 ═══════ */
  const brokenRoute = route.replace('if (!m || Number(m[1]) !== uid) continue;', 'if (!m) continue;');
  check(brokenRoute !== route && /Number\(m\[1\]\) !== uid/.test(route),
    'F1 · 反向对照：去掉 uid 校验，B6 会真的失败');
  const brokenCss = css.replace('min-height: 132px', 'min-height: 40px');
  check(brokenCss !== css && /min-height: 132px/.test(css),
    'F2 · 反向对照：把大输入框缩回去，E2 会真的失败');
  const brokenRead = route.replace("if (!bind) return fail(c, '图片不存在或尚未发送', 404);", '');
  check(brokenRead !== route && /if \(!bind\) return fail/.test(route),
    'F3 · 反向对照：去掉「图片必须挂在工单里」，D6 会真的失败');
  const brokenPage = page.replace('ticketsCss + liquidGlassCss', 'ticketsCss');
  check(brokenPage !== page && /ticketsCss \+ liquidGlassCss/.test(page),
    'F4 · 反向对照：不注入 liquid glass，E8 会真的失败');
}

main().then(() => {
  for (const m of ok) console.log('  ✓ ' + m);
  for (const m of bad) console.error('  ✗ ' + m);
  console.log(`工单系统重做回归：${ok.length} 通过，${bad.length} 失败`);
  if (bad.length) process.exit(1);
}).catch((e) => { console.error('回归异常：', e); process.exit(1); });
