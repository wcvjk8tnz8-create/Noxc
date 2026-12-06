import { useEffect, useRef } from 'react';
import { mountRewards } from '../legacy/rewards';
import { refreshRuntime, cleanupPage, navigate } from '../lib/runtime';

/** Rewards —— 由 rewards.html 迁移，页面结构与交互逻辑 100% 保留 */
export default function RewardsPage() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.body.className = "";
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = false;
    let alive = true;
    (async () => {
      try { await mountRewards(ref.current); } catch (e) { console.error('[rewards] 页面初始化失败', e); }
      if (alive) refreshRuntime();
    })();
    return () => { alive = false; cleanupPage(); };
  }, []);
  return (
    <div className="page-root" ref={ref}>
      <div id="bg"></div>
      <header className="topbar" id="topbar"></header>
      <aside className="sidebar" id="sidebar"></aside>
      <main className="main"><div className="main-in">
      
        <div className="page-head">
          <h1 className="page-title">奖励中心</h1>
          <p className="page-sub" data-en="Complete tasks and redeem codes for domains, quota and points">完成任务、用兑换码兑换域名永久化、配额与积分</p>
        </div>
      
        {/* 组合任务：绑定 NodeLoc + Star 项目，两项都完成才发 3000 积分 */}
        <div className="card" id="comboCard">
          <h2 data-en="Task reward · 3000 points">任务奖励 · 3000 积分</h2>
          <div className="hint" style={{margin: "-4px 0 12px"}}
               data-en="Complete BOTH tasks below to receive 3000 points once per account.">
            完成以下<b>两项</b>任务，即可一次性获得 3000 积分；只完成一项不发，每个账号仅一次。
          </div>
          <div id="comboStatus" className="tablewrap"><div className="empty">加载中…</div></div>
          <div className="row end" style={{marginTop: "12px"}}>
            <button className="btn primary" id="btnComboCheck" data-en="Check & claim">检查并领取</button>
          </div>
        </div>

        <div className="card">
          <h2>兑换</h2>
          <div className="row" style={{alignItems: "flex-end", gap: "9px"}}>
            <div style={{flex: "1", minWidth: "200px"}}>
              <label>兑换码</label>
              <input id="code" placeholder="V-A1B2C3 / PE-XXXXXXX / DC-XXXXXX" autocomplete="off" style={{textTransform: "uppercase"}} />
            </div>
            <button className="btn" id="btnPreview" style={{flex: "0 0 auto"}}>识别</button>
          </div>
          <div className="hint" id="previewTip" data-en="Enter a code and tap Identify. DC codes are meant to be filled in on the register page to offset points.">输入兑换码后点「识别」，可先确认它是什么类型。DC 码也可以留到注册域名时填写抵扣。</div>
      
          <div id="permRow" style={{display: "none", marginTop: "12px"}}>
            <label>要永久化的域名（V 码需要）</label>
            <select id="permSel"></select>
            <div className="hint">兑换后该域名变为<b>永久有效</b>，不再有到期时间。</div>
          </div>
      
          <div className="row end" style={{marginTop: "14px"}}>
            <button className="btn primary" id="btnRedeem">立即兑换</button>
          </div>
        </div>
      
        {/* NodeLoc 能量兑换入口：独立页 /energy，和文档一样可直接打开 */}
        <div className="card" id="energyEntryCard">
          <div className="head-row">
            <h2 data-en="NodeLoc energy exchange">NodeLoc 能量兑换</h2>
            <a className="btn sm ghost" href="/energy" data-en="Open standalone page">打开独立页面 →</a>
          </div>
          <p className="hint" style={{margin: "-4px 0 0"}}
             data-en="Exchange NodeLoc community energy for site points, or spend points to receive energy. Payment runs on NodeLoc's official checkout; the site credits points only after server-side verification.">
            用 NodeLoc 社区能量兑换本站积分，或用积分换回能量。付款走 NodeLoc 官方收银台，服务端验签并主动查单确认后才入账；<b>不需要填你的 NodeLoc 密码或令牌</b>。
          </p>
        </div>

        <div className="card">
          <h2>我的兑换记录</h2>
          <div id="myLogs" className="tablewrap"><div className="empty">加载中…</div></div>
        </div>
      
        <div className="card" id="adminBox" style={{display: "none"}}>
          <h2>管理员 · 派发券</h2>
          <div className="hint" style={{margin: "-4px 0 12px"}}
               data-en="One code per coupon, usable once per account, with a total use limit (default 10000). DC codes offset points when registering a domain; they can also be redeemed here for points balance.">
            一张券 = 一个码，所有人都能领，<b>每个账号限用 1 次</b>，券本身有总使用量（默认 10000）。
            <b>DC 码</b>主要用于<b>注册正常域名时抵扣普通积分</b>，也可在本页直接兑换成等额普通积分余额；<b>单字域名使用独立的单字积分，DC 码不适用</b>。
          </div>
          <div className="grid2">
            <div>
              <label>类型</label>
              <select id="gType">
                <option value="permanent">V 码 · 域名永久化</option>
                <option value="quota">PE 码 · 配额</option>
                <option value="points">DC 码 · 积分</option>
              </select>
            </div>
            <div>
              <label>数量</label>
              <input id="gCount" type="number" min="1" max="200" value="1" />
            </div>
            <div id="gValueWrap" style={{display: "none"}}>
              <label id="gValueLabel">配额数量</label>
              <input id="gValue" type="number" min="1" max="100000" value="1" />
              <div className="hint" id="gValueHint" data-en="PE = quota amount; DC = points to offset at registration (max 100000).">配额码填增加的数量；积分码（DC）填注册域名时可抵扣的积分数（最多 100000）。</div>
            </div>
            <div>
              <label>券总使用量</label>
              <input id="gMax" type="number" min="1" value="10000" />
              <div className="hint">这张券总共可以被兑换多少次。每个账号限用 1 次。</div>
            </div>
            <div>
              <label>有效期（天，留空长期）</label>
              <input id="gDays" type="number" min="0" placeholder="留空=长期" />
            </div>
            <div>
              <label>备注（派发给谁）</label>
              <input id="gNote" placeholder="例如：活动奖励" />
            </div>
          </div>
          <div className="row end" style={{marginTop: "12px"}}>
            <button className="btn danger" id="btnPurge">清空全部券</button>
            <button className="btn primary" id="btnGen">生成</button>
          </div>
          <div id="genOut" style={{marginTop: "12px"}}></div>
        </div>
      
        <div className="card" id="adminList" style={{display: "none"}}>
          <h2>管理员 · 兑换码列表</h2>
          <div className="hint" style={{margin: "-4px 0 12px"}}
               data-en="Click Edit to change a coupon's value, total uses, used count, expiry and note.">
            点「编辑」可修改券的面值、总使用量、已用量、有效期与备注，不用删了重发。
          </div>
          <div id="listWrap" className="tablewrap"><div className="empty">加载中…</div></div>

          {/* 编辑已生成的券：行内表单，不新增页面 / 弹窗组件 */}
          <div className="card" id="editBox" style={{display: "none", marginTop: "14px"}}>
            <h2 id="editTitle" data-en="Edit coupon">编辑兑换码</h2>
            <div className="hint" id="editMeta" style={{margin: "-4px 0 12px"}}></div>
            <div className="grid2">
              <div>
                <label data-en="Value (quota / points)">面值（配额 / 积分）</label>
                <input id="eValue" type="number" min="1" />
                <div className="hint" data-en="Permanent (V) codes have no value.">永久化券（V 码）没有面值。</div>
              </div>
              <div>
                <label data-en="Total uses">券总使用量</label>
                <input id="eMax" type="number" min="1" />
                <div className="hint" data-en="Cannot be lower than the used count.">不能低于已用量。</div>
              </div>
              <div>
                <label data-en="Used count (admin correction)">已用量（管理员修正）</label>
                <input id="eUsed" type="number" min="0" />
                <div className="hint" data-en="Use this only to fix accounting errors; it is written to the audit log.">仅用于修正计数偏差，修改会写审计日志。</div>
              </div>
              <div>
                <label data-en="Expires at (blank = never)">到期时间（留空 = 长期有效）</label>
                <input id="eExpiry" type="datetime-local" />
              </div>
              <div>
                <label data-en="Note">备注</label>
                <input id="eNote" placeholder="例如：活动奖励" />
              </div>
            </div>
            <div className="row end" style={{marginTop: "12px"}}>
              <button className="btn" id="btnEditCancel" data-en="Cancel">取消</button>
              <button className="btn primary" id="btnEditSave" data-en="Save changes">保存修改</button>
            </div>
          </div>
        </div>
      
      </div></main>
      
      <div id="toast"></div>
    </div>
  );
}
