/**
 * 请求引导 · 把原来散在 index.ts 的 4 个 app.use('*') 收成一处
 *
 * 为什么要收：那 4 个中间件对**所有**请求生效，包括 /assets/*.js、/img/*、
 * /docs/*。一个页面加载十几个静态资源，每个都跑 mergeRootEnv 的 4 次
 * settings 查询 + 带 cookie 时一次 sessions JOIN —— 请求量最大的那一类
 * 反而最费 D1，正是 1.52M/5M 的主要来源。
 *
 * 分层规则（唯一来源，别再各写各的）：
 *   静态资源        → 整段跳过，0 次 D1
 *   /api/*、/oauth/* → 需要登录态，跑 loadUser
 *   其余 HTML 页面   → 不查登录态（React 壳自己调 /api 拿），只合并根域名配置
 *
 * 配置读取统一走 settingsCache（isolate 缓存 + 写失效），所以非静态请求
 * 的 mergeRootEnv 在缓存命中时也是 0 次 D1。
 */
import { mergeRootEnv } from '../lib/rootStore.js';
import { ensureMigrations } from '../lib/runtimeMigrations.js';
import { invalidateSettings } from '../lib/settingsCache.js';
import { applyQuotaGift } from '../lib/quotaGift.js';
import { sweepRejected } from '../lib/rejectedRelease.js';
import { ensureOAuthIndexes } from '../lib/oauthIndexes.js';
import { maybeAutoFailover } from '../lib/dataStore.js';
import { spaFallbackPaths } from '../lib/spaRoutes.js';
import { loadUser, clearSessionCache } from './auth.js';

/** 静态资源路径：Worker 只需把它交给 ASSETS，不需要任何数据库上下文 */
/* html 也算静态文件：/store.html、/whois.html 这类独立页是构建时生成的
   ASSETS 文件，Worker 不需要任何数据库上下文。旧版漏了 html，导致
   /store.html 每个请求都跑 ensureMigrations + mergeRootEnv（冷 isolate 1 次
   settings 全表读），D1 95% 时这笔不该花。 */
const ASSET_EXT = /\.(?:css|js|mjs|map|json|txt|xml|html?|png|jpe?g|webp|gif|ico|svg|woff2?|ttf|otf|eot|mp4|webmanifest)$/i;
const ASSET_PREFIX = /^\/(?:assets|img|css|js|fonts|static|docs)\//i;
const ASSET_FILE = /^\/(?:favicon\.ico|robots\.txt|sitemap\.xml|manifest\.webmanifest|apple-touch-icon\.png)$/i;

export function isStaticAsset(path: string): boolean {
  return ASSET_EXT.test(path) || ASSET_PREFIX.test(path) || ASSET_FILE.test(path);
}

/* SPA 直达页（/、/dashboard、/energy …）只是空的 React 壳，真正的数据由
   /api/* 自己取。旧版它们不算 isStaticAsset，于是**每个页面直达 / 刷新**
   都要跑 ensureMigrations + mergeRootEnv —— 冷 isolate 首个请求固定 1 次
   settings 全表读。D1 95% 时这是最不该花的一笔：整段跳过，零 D1。
   白名单来自 spaRoutes.ts（唯一来源），不会误伤 /energy/callback、
   /energy/notify 这些真正要查库的服务端回调。 */
const SPA_SHELLS = new Set(spaFallbackPaths());
export function isSpaShell(path: string): boolean {
  return SPA_SHELLS.has(path) || (path.length > 1 && SPA_SHELLS.has(path.replace(/\/+$/, '')));
}

/** 纯公开接口：不读登录态，连一次 sessions JOIN 都省掉。
 *  只列确定不依赖 c.get('user') 的探针 / 配置 / 头像；
 *  /api/abuse/mine、/api/subdomains 等受 requireAuth 保护的路径一律不进这张表。 */
const PUBLIC_API_EXACT = new Set(['/api/health', '/api/config', '/api/stats']);
const PUBLIC_API_PREFIX = /^\/api\/avatar\//;

/** 需要服务端登录态的路径 */
export function needsUser(path: string): boolean {
  if (PUBLIC_API_EXACT.has(path) || PUBLIC_API_PREFIX.test(path)) return false;
  return path.startsWith('/api/') || path.startsWith('/oauth/');
}

export async function bootstrap(c: any, next: () => Promise<void>): Promise<any> {
  let path = '/';
  let fresh = false;
  try {
    const u = new URL(c.req.url);
    path = u.pathname;
    fresh = u.searchParams.has('_');
  } catch { /* 畸形 URL：按非静态处理，后续路由自己报错 */ }

  // 静态资源 + SPA 空壳：连 c.set 都不做，彻底零 D1
  if (isStaticAsset(path) || isSpaShell(path)) return next();

  // 后台保存配置后前端带 ?_= 刷新：强制绕过本地配置缓存，保证「保存即生效」；
  // 登录态缓存也一起清，避免刚改完角色 / 封禁却还读 15 秒前的旧 user。
  if (fresh) { invalidateSettings(); clearSessionCache(); }

  await ensureMigrations(c.env);
  /* Z.134 · OAuth 热查询补索引：marker 命中后 0 次额外 D1；老库首次升级
     只跑 3 条 CREATE INDEX IF NOT EXISTS + 1 次 marker 写。 */
  try { await ensureOAuthIndexes(c.env); } catch { /* 补索引失败不阻断请求 */ }

  /* Z.135 · D1 坏了就切到 Supabase：仅在后台开启自动切换且备用源健康时触发。
     探测 30 秒节流，配置从 settingsCache（同 isolate 内存）读，稳态零额外 D1。 */
  try {
    const f = await maybeAutoFailover(c.env);
    if (f?.switched) {
      try {
        await c.env.DB.prepare(
          'INSERT INTO audit_log (user_id, action, target, detail, ip, created_at) VALUES (?,?,?,?,?,?)'
        ).bind(null, 'datastore.auto-failover', f.to, f.reason.slice(0, 1000), '', Date.now()).run();
      } catch { /* D1 故障时审计写不进去，切换本身已完成 */ }
    }
  } catch { /* 自动切换失败不阻断请求 */ }

  /* Z.105 · 一次性配额空投（现有账号 +50）：首页首屏的 /api/config 就会
     触发，所以是「即时生效」。marker 命中后走 settingsCache 零额外 D1。
     发放成功立刻清登录态缓存，避免 5 分钟 session 缓存里的旧 quota 拖住生效。 */
  try {
    const gift = await applyQuotaGift(c.env);
    if (gift.granted) clearSessionCache();
  } catch { /* 空投失败不阻断任何请求，下个请求会重试 */ }

  /* Z.127 · 一次性释放历史 rejected 行（含 DNS 镜像）：marker 命中后
     走 settingsCache 零额外 D1；失败撤锁由下个请求重试。 */
  try { await sweepRejected(c.env); } catch { /* 清理失败不阻断任何请求 */ }

  if (needsUser(path)) await loadUser(c);
  else c.set('user', null);

  // 动态根域名合并（后台导入 / 移除）。loadExtra 现在走 settingsCache，命中 0 次 D1。
  try {
    const merged = await mergeRootEnv(c.env);
    if (merged) {
      Object.assign(c.env, {
        ROOT_DOMAINS: merged.ROOT_DOMAINS,
        ROOT_DOMAIN: merged.ROOT_DOMAIN,
        CF_ZONE_ID: merged.CF_ZONE_ID,
        CF_ZONE_IDS: merged.CF_ZONE_IDS,
      });
      try { c.env = merged; } catch { /* 受控属性：Object.assign 已兜底 */ }
    }
  } catch { /* settings 表尚未建立等异常：降级走原环境变量 */ }

  return next();
}
