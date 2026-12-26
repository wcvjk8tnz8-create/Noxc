import { useEffect, useState } from 'react';
import { api, refreshRuntime } from '../lib/runtime';
import { Frame } from './WorkspacePages';

/**
 * Z.65 · 公告页（站长问「你的公告页面在哪？」）
 *
 * 之前导航「公告」被接到 /dashboard，点了根本不是公告页。这轮做成独立
 * 直达页 /announcements，内容只读**本站真实数据源**：/api/config 的
 * announcement，与全站每页顶部那条 .site-announcement 完全同源
 * （管理员在「站点设置 → 站点公告」里填，改完不用刷新整页）。
 *
 * 本站没有公告表 / 发布时间字段，所以不编造公告列表、日期、作者，
 * 只展示当前生效的公告全文；没配公告就老实显示「暂无公告」。
 * 公告是管理员自填纯文本，React 默认转义，绝不 innerHTML。
 */
export default function AnnouncementsPage() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get('/api/config')
      .then((d: any) => {
        if (!alive) return;
        setText(typeof d?.announcement === 'string' ? d.announcement.trim() : '');
        try { refreshRuntime(); } catch {}
      })
      .catch(() => { if (alive) { setText(''); try { refreshRuntime(); } catch {} } });
    return () => { alive = false; };
  }, []);
  return <Frame crumb="公告" kicker="站点" title="公告"
    sub="站点公告由站长在后台设置，全站每个页面顶部同步显示。"
    action={<><a className="ws-ghost" href="/dashboard">控制台</a><a className="ws-primary" href="https://docs.noxc.uk">阅读文档</a></>}>
    <div className="card">
      <div className="td-cardhead"><h2>当前公告</h2><span className="td-cardhint">SITE ANNOUNCEMENT</span></div>
      {text === null ? <div className="empty">加载中…</div>
        : text === '' ? <div className="empty">暂无公告。站长在后台设置后会显示在这里。</div>
          : <div className="announce-body" data-no-i18n>{text}</div>}
    </div>
    <div className="card">
      <div className="td-cardhead"><h2>公告会显示在哪</h2><span className="td-cardhint">SAME SOURCE</span></div>
      <div className="hint">此页内容与每页顶部的公告横幅来自同一处（/api/config 的 announcement），
        不会出现「页面里一条、横幅里另一条」。管理员在「站点设置 → 站点公告」修改后，
        当前已打开的页面会立即更新，无需刷新。</div>
    </div>
  </Frame>;
}
