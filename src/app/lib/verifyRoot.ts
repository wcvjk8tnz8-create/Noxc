/**
 * 自助验证「写入位置」的根域名推导（前端 / 回归共用）。
 *
 * 旧版直接拿 /api/config 的全局默认根域名（ROOT_DOMAIN=meoy.top）当标签和
 * 预览基准，于是打开 xxx.noxc.uk 显示「根域名 · meoy.top」，打开合作镜像
 * fujian.fj.kg 更是显示 meoy.top —— 后端却按 sub.root_domain 写到该域名
 * 真正的根，前后不一致，而且合作根 fj.kg 根本不在用户名下。
 *
 * 这里只做纯字符串推导，不碰 DOM、不请求接口，便于真跑回归：
 *   rootForFqdn('a.noxc.uk', ['meoy.top','noxc.uk']) === 'noxc.uk'
 *   rootForFqdn('fujian.fj.kg', ['meoy.top','noxc.uk']) === ''
 *   isExternalFqdn('fujian.fj.kg', [...]) === true
 */

export function rootList(list: any): string[] {
  const arr = Array.isArray(list) ? list : [];
  return arr
    .map((r: any) => String(typeof r === 'string' ? r : (r && r.domain) || ''))
    .map((s: string) => s.trim().toLowerCase().replace(/\.+$/, ''))
    .filter(Boolean);
}

/** 最长后缀匹配：多根域名时 a.b.noxc.uk 要优先命中 b.noxc.uk 而不是 noxc.uk。 */
export function rootForFqdn(fqdn: string, roots: any, fallback = ''): string {
  const host = String(fqdn || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return '';
  const list = rootList(roots).sort((a, b) => b.length - a.length);
  const hit = list.find((r) => host === r || host.endsWith('.' + r));
  return hit || String(fallback || '').trim().toLowerCase().replace(/\.+$/, '');
}

/** 不属于本站任何根 → 合作方 / 外部镜像域名（根域不在用户名下）。 */
export function isExternalFqdn(fqdn: string, roots: any): boolean {
  const host = String(fqdn || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  return rootList(roots).every((r) => host !== r && !host.endsWith('.' + r));
}

/** 预览 / 例子里的完整记录名，避免出现「_vercel.」这种半截或重复点。 */
export function verifyExample(host: string, base: string): string {
  const h = String(host || '').trim().replace(/^\.+|\.+$/g, '');
  const b = String(base || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!b) return h || '@';
  return !h || h === '@' ? b : `${h}.${b}`;
}
