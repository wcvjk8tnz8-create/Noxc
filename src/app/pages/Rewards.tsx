import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api, fmtTime, toast, copyText, mountShell, refreshRuntime, cleanupPage,
} from '../lib/runtime';

/**
 * 兑换码 / 域名永久化 · 全新实现（Z.52）
 *
 * 站长连续三次反馈「数量改不了 / 仍是无法替换数字」。根因是这一页一直由
 * legacy/rewards.ts 用 innerHTML 拼装、靠 document.getElementById().value
 * 读数字：输入框不受任何状态管理，异步列表重绘、i18n 观察器、类型切换
 * 任一处回写都会把刚敲进去的数字冲掉，看起来就是「替换不了」。
 *
 * 这一版整个重来：全部输入改成 React 受控 state（字符串态，允许清空中间态，
 * 提交时才转数字），不再 import legacy 控制器、不再手工拼 innerHTML。
 * 后端 /api/redeem/* 一行未动，接口字段与旧券 value 完全兼容 ——
 * 已发出的 V / PE 码、历史兑换流水、已永久化域名一律不失效。
 *
 * 数据语义沿用 Z.50：redeem_codes.value = 数量
 *   permanent → 这张券可永久化的域名数（1–50）
 *   quota     → 兑换后增加的注册配额数（1–999）
 * 「生成张数」（一次发几张券）与「每张券的数量」是两个独立字段。
 */
type Row = Record<string, any>;

const GEN_VALUE_MAX: Record<string, number> = { permanent: 50, quota: 999 };
const posInt = (s: string, def = 1): number => {
  const n = Number(s);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : def;
};
const clamp = (n: number, max: number) => Math.min(Math.max(n, 1), max);
const toLocalInput = (ms: any): string => {
  const n = Number(ms);
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = (s: string): number | null => {
  if (!s) return null;
  const n = new Date(s).getTime();
  return Number.isFinite(n) && n > 0 ? n : null;
};

type GenForm = { type: string; count: string; value: string; maxUses: string; days: string; note: string };
type EditForm = { value: string; maxUses: string; usedCount: string; expiresAt: string; note: string };

const INIT_GEN: GenForm = { type: 'permanent', count: '1', value: '1', maxUses: '10000', days: '', note: '' };

export default function RewardsPage() {
  const [me, setMe] = useState<Row | null>(null);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<Row | null>(null);
  const [myLogs, setMyLogs] = useState<Row[]>([]);
  const [domains, setDomains] = useState<Row[]>([]);
  const [permIds, setPermIds] = useState<string[]>(['']);
  const [gen, setGen] = useState<GenForm>(INIT_GEN);
  const [genOut, setGenOut] = useState<string[] | null>(null);
  const [genValueOut, setGenValueOut] = useState<number>(1);
  const [items, setItems] = useState<Row[]>([]);
  const [editing, setEditing] = useState<Row | null>(null);
  const [edit, setEdit] = useState<EditForm>({ value: '1', maxUses: '10000', usedCount: '0', expiresAt: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const isAdmin = !!me && me.role === 'admin';
  const genMax = GEN_VALUE_MAX[gen.type] || 50;
  const permOptions = useMemo(
    () => (domains || []).filter((s: Row) => s.status === 'approved' && !(s.expiry && s.expiry.perpetual)),
    [domains],
  );

  const loadMine = useCallback(async () => {
    try { const d = await api.get('/api/redeem/mine'); setMyLogs(d.items || []); }
    catch (e: any) { setErr(e?.message || '兑换记录加载失败'); }
  }, []);

  const loadDomains = useCallback(async () => {
    try { const d = await api.get('/api/subdomains'); setDomains(d.items || []); }
    catch { /* 非关键：兑换时后端仍会校验域名归属 */ }
  }, []);

  const loadList = useCallback(async () => {
    try { const d = await api.get('/api/redeem/admin/list'); setItems(d.items || []); }
    catch (e: any) { setErr(e?.message || '兑换码列表加载失败'); }
  }, []);

  useEffect(() => {
    document.body.className = '';
    document.documentElement.setAttribute('data-skin', 'doc');
    (window as any).MEOY_PUBLIC_PAGE = false;
    let alive = true;
    (async () => {
      try {
        const m: any = await mountShell('rewards');
        if (alive) setMe(m || null);
      } catch (e: any) { if (alive) setErr(e?.message || '页面初始化失败'); }
      if (alive) refreshRuntime();
      loadMine();
      loadDomains();
    })();
    return () => { alive = false; cleanupPage(); };
  }, [loadMine, loadDomains]);

  useEffect(() => { if (isAdmin) loadList(); }, [isAdmin, loadList]);

  /* ── 用户区：识别 → 按券数量选 N 个域名 → 兑换 ───────────────── */
  const previewSeq = useRef(0);
  const doPreview = async () => {
    const c = code.trim();
    const seq = ++previewSeq.current;
    setPreview(null);
    setErr('');
    if (!c) { setErr('请输入兑换码'); return; }
    try {
      const r = await api.get('/api/redeem/preview?code=' + encodeURIComponent(c));
      if (seq !== previewSeq.current) return;   // 旧码的预览不许覆盖新码
      setPreview({ ...r, __code: c });
      if (r.usable && r.type === 'permanent') {
        const n = clamp(Number(r.value) || 1, 50);
        /* 默认依次选不同域名，避免 N 个下拉停在同一条造成重复 */
        setPermIds(Array.from({ length: n }, (_: unknown, i: number) =>
          permOptions[i] ? String(permOptions[i].id) : ''));
      }
    } catch (e: any) { setErr(e?.message || '识别失败'); }
  };

  const doRedeem = async () => {
    const c = code.trim();
    if (!c) return toast('请输入兑换码', 'err');
    setBusy(true);
    try {
      const body: Row = { code: c };
      if (preview && preview.__code !== c) { setBusy(false); return toast('兑换码已修改，请重新识别', 'err'); }
      if (preview?.type === 'permanent') {
        const ids = [...new Set(permIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))];
        const need = Math.min(Number(preview.value) || 1, 50);
        if (ids.length < need) { setBusy(false); return toast(`请选择 ${need} 个不同的域名`, 'err'); }
        body.subdomainIds = ids;
        body.subdomainId = ids[0];   // 兼容旧版单值字段
      }
      const r = await api.post('/api/redeem/redeem', body);
      toast(r.type === 'permanent'
        ? `已永久化 ${r.count || 1} 个域名：${(r.fqdns || [r.fqdn]).join('、')}`
        : `配额 +${r.added}，当前 ${r.after < 0 ? '♾️' : r.after}`);
      setCode(''); setPreview(null); setErr('');
      loadMine(); loadDomains();
    } catch (e: any) { toast(e?.message || '兑换失败', 'err'); }
    setBusy(false);
  };

  /* ── 管理员区：派发（生成张数 ≠ 每张券的数量） ────────────────── */
  const setGenField = (k: keyof GenForm, v: string) => setGen((g: GenForm) => ({ ...g, [k]: v }));
  const onGenType = (v: string) => {
    /* 切类型只改上限与提示，绝不回写已敲进去的数字（Z.52：数字只能由人改） */
    setGen((g: GenForm) => ({ ...g, type: v }));
  };

  const doGenerate = async () => {
    setBusy(true);
    try {
      const r = await api.post('/api/redeem/admin/generate', {
        type: gen.type,
        count: posInt(gen.count),
        value: posInt(gen.value),
        maxUses: posInt(gen.maxUses, 10000),
        days: Number(gen.days) || 0,
        note: gen.note.trim(),
      });
      setGenOut(r.codes || []);
      setGenValueOut(r.value ?? posInt(gen.value));   // 以后端实际落库数量为准
      setErr('');
      loadList();
    } catch (e: any) { toast(e?.message || '生成失败', 'err'); }
    setBusy(false);
  };

  /* ── 管理员区：列表编辑 / 停用 / 删除 / 清空 ───────────────────── */
  const openEdit = (r: Row) => {
    setEditing(r);
    setEdit({
      value: String(r.value),
      maxUses: String(r.max_uses),
      usedCount: String(r.used_count),
      expiresAt: toLocalInput(r.expires_at),
      note: String(r.note || ''),
    });
  };
  const setEditField = (k: keyof EditForm, v: string) => setEdit((f: EditForm) => ({ ...f, [k]: v }));
  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      const body: Row = {
        value: posInt(edit.value),
        maxUses: posInt(edit.maxUses),
        expiresAt: fromLocalInput(edit.expiresAt),
        note: edit.note.trim(),
      };
      const usedN = Math.max(0, Math.floor(Number(edit.usedCount) || 0));
      if (usedN !== Number(editing.used_count)) body.usedCount = usedN;
      const r = await api.put('/api/redeem/admin/' + editing.id, body);
      toast(r.unchanged ? '没有需要保存的修改' : '兑换码已更新');
      setEditing(null);
      loadList();
    } catch (e: any) { toast(e?.message || '保存失败', 'err'); }
    setBusy(false);
  };
  const toggle = async (r: Row) => {
    try { await api.post('/api/redeem/admin/' + r.id + '/toggle', {}); loadList(); }
    catch (e: any) { toast(e?.message || '操作失败', 'err'); }
  };
  const remove = async (r: Row) => {
    if (!confirm('确定删除该兑换码？')) return;
    try {
      await api.del('/api/redeem/admin/' + r.id);
      if (editing && String(editing.id) === String(r.id)) setEditing(null);
      toast('已删除'); loadList();
    } catch (e: any) { toast(e?.message || '删除失败', 'err'); }
  };
  const purge = async () => {
    if (!confirm('确定清空全部券？此操作不可恢复。\n\n兑换记录会保留（便于追溯谁用过）。')) return;
    if (!confirm('再次确认：真的要删除所有券吗？')) return;
    try {
      const r = await api.del('/api/redeem/admin/all?confirm=1');
      toast(`已清空 ${r.deleted} 张券`);
      setEditing(null); loadList();
    } catch (e: any) { toast(e?.message || '清空失败', 'err'); }
  };

  const previewUsable = !!preview && preview.usable === true;
  const permN = previewUsable && preview.type === 'permanent' ? clamp(Number(preview.value) || 1, 50) : 0;

  return (
    <div className="page-root">
      <div id="bg"></div>
      <header className="topbar" id="topbar"></header>
      <aside className="sidebar" id="sidebar"></aside>
      <main className="main"><div className="main-in">

        <div className="page-head">
          <h1 className="page-title" data-en="Perpetual Domains · Redeem Codes">域名永久化 · 兑换码</h1>
          <p className="page-sub" data-en="Redeem V codes to make a domain perpetual, or PE codes for extra quota">用 V 码把域名永久化，或用 PE 码增加注册配额</p>
        </div>

        <div className="card">
          <h2>兑换</h2>
          <div className="hint" data-en="Enter a code and tap Identify to see what it does first.">
            输入兑换码后点「识别」，可先确认它是什么类型。
          </div>
          <div className="row" style={{gap: "8px", flexWrap: "wrap", marginTop: "10px"}}>
            <input id="code" value={code} onChange={(e) => { setCode(e.target.value); setPreview(null); }}
                   placeholder="例如：V-XXXXXX / PE-XXXXXX" autoComplete="off" />
            <button className="btn sm" id="btnPreview" onClick={doPreview} data-en="Identify">识别</button>
            <button className="btn primary" id="btnRedeem" onClick={doRedeem} disabled={busy} data-en="Redeem">兑换</button>
          </div>
          <div className="hint" id="previewTip" style={{marginTop: "8px"}}>
            {err ? <span style={{color: 'var(--danger)'}}>{err}</span>
              : preview ? (previewUsable
                  ? <span style={{color: 'var(--ok)'}}>可用：{preview.typeText} × {preview.value}</span>
                  : <span style={{color: 'var(--danger)'}}>不可用：{preview.reason}</span>)
                : '输入兑换码后点「识别」，可先确认它是什么类型。'}
          </div>
          {permN > 0 && (
            <div id="permRow" style={{marginTop: "12px"}}>
              <label>要永久化的域名（数量由券决定）</label>
              <div id="permSels">
                {Array.from({ length: permN }, (_: unknown, i: number) => (
                  <div className="field" key={i} style={{marginBottom: "6px"}}>
                    <label style={{fontSize: "12px", color: "var(--muted)"}}>域名 {i + 1} / {permN}</label>
                    <select className="perm-sel" id={i === 0 ? 'permSel' : undefined}
                            value={permIds[i] || ''}
                            onChange={(e) => setPermIds((a: string[]) => {
                              const b = a.slice(); b[i] = e.target.value; return b;
                            })}>
                      <option value="">（请选择域名）</option>
                      {permOptions.map((s: Row) => (
                        <option key={s.id} value={s.id}>{s.fqdn}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <div className="hint" id="permHint">
                这张 V 码可永久化 <b>{permN}</b> 个域名，请每个下拉选一个；兑换后它们变为<b>永久有效</b>，不再有到期时间。
              </div>
            </div>
          )}
        </div>

        {/* NodeLoc 能量兑换入口：独立页 /energy，和文档一样可直接打开 */}
        <div className="card" id="energyEntryCard">
          <div className="head-row">
            <h2 data-en="NodeLoc energy exchange">NodeLoc 能量兑换</h2>
            <a className="btn sm ghost" href="/energy" data-en="Open standalone page">打开独立页面 →</a>
          </div>
          <p className="hint" style={{margin: "-4px 0 0"}}
             data-en="Register a domain with NodeLoc energy (NL). Payment runs on NodeLoc's official checkout; the site opens the domain only after server-side verification.">
            域名注册使用 NodeLoc 能量（NL）支付。付款走 NodeLoc 官方收银台，服务端验签并主动查单确认后才开通域名；<b>不需要填你的 NodeLoc 密码或令牌</b>。
          </p>
        </div>

        <div className="card">
          <h2 data-en="My redemption history">我的兑换记录</h2>
          <div className="tablewrap" id="myLogs">
            {!myLogs.length ? <div className="empty">还没有兑换记录</div> : (
              <table>
                <thead><tr><th>兑换码</th><th>类型</th><th>域名</th><th>时间</th></tr></thead>
                <tbody>{myLogs.map((l: Row, i: number) => (
                  <tr key={i}>
                    <td className="mono">{l.code}</td>
                    <td>{l.type === 'permanent' ? <span className="badge inf">永久化</span>
                      : l.type === 'points' ? <span className="badge inf">积分 +{l.value}</span>
                      : <span className="badge ok">配额 +{l.value}</span>}</td>
                    <td>{l.fqdn ? <span className="fqdn">{l.fqdn}</span> : '—'}</td>
                    <td className="nowrap" style={{color: "var(--muted)"}}>{fmtTime(l.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </div>

        {isAdmin && (
          <div className="card" id="adminBox">
            <h2>管理员 · 派发券</h2>
            <div className="hint" style={{margin: "-4px 0 12px"}}>
              一张券 = 一个码，所有人都能领，<b>每个账号限用 1 次</b>，券本身有总使用量（默认 10000）。
              <b>V 码</b>把指定数量的域名变为<b>永久有效</b>；<b>PE 码</b>增加指定数量的注册配额。积分制度已取消，不再派发 DC 码。
            </div>
            <div className="grid2">
              <div>
                <label>类型</label>
                <select id="gType" value={gen.type} onChange={(e) => onGenType(e.target.value)}>
                  <option value="permanent">V 码 · 域名永久化</option>
                  <option value="quota">PE 码 · 配额</option>
                </select>
              </div>
              <div>
                <label>生成张数</label>
                <input id="gCount" type="number" min="1" max="200" value={gen.count}
                       onChange={(e) => setGenField('count', e.target.value)} />
                <div className="hint">一次生成几张券，跟下面「每张券的数量」是两回事。</div>
              </div>
              <div id="gValueWrap">
                <label id="gValueLabel">{gen.type === 'permanent' ? '每张券 · 可永久化域名数' : '每张券 · 增加配额数'}</label>
                <input id="gValue" type="number" min="1" max={genMax} value={gen.value}
                       onChange={(e) => setGenField('value', e.target.value)} />
                <div className="hint" id="gValueHint">
                  {gen.type === 'permanent'
                    ? 'V 码填这张券可永久化几个域名（1–50）。改这里才会改到券的数量。'
                    : 'PE 码填兑换后增加多少注册配额（1–999）。改这里才会改到券的数量。'}
                </div>
              </div>
              <div>
                <label>券总使用量</label>
                <input id="gMax" type="number" min="1" value={gen.maxUses}
                       onChange={(e) => setGenField('maxUses', e.target.value)} />
                <div className="hint">这张券总共可以被兑换多少次。每个账号限用 1 次。</div>
              </div>
              <div>
                <label>有效期（天，留空长期）</label>
                <input id="gDays" type="number" min="0" placeholder="留空=长期" value={gen.days}
                       onChange={(e) => setGenField('days', e.target.value)} />
              </div>
              <div>
                <label>备注（派发给谁）</label>
                <input id="gNote" placeholder="例如：活动奖励" value={gen.note}
                       onChange={(e) => setGenField('note', e.target.value)} />
              </div>
            </div>
            <div className="row end" style={{marginTop: "12px"}}>
              <button className="btn danger" id="btnPurge" onClick={purge}>清空全部券</button>
              <button className="btn primary" id="btnGen" onClick={doGenerate} disabled={busy}>生成</button>
            </div>
            {genOut && genOut.length > 0 && (
              <div id="genOut" style={{marginTop: "12px"}}>
                <div className="alert ok" style={{margin: 0}}>
                  已生成 {genOut.length} 张 {gen.type === 'permanent' ? 'V' : 'PE'} 码（每张券数量 {genValueOut}）：
                  <div className="mono" style={{marginTop: "7px", fontSize: "12px", lineHeight: 2, wordBreak: "break-all"}}>
                    {genOut.join(' ')}
                  </div>
                  <button className="btn sm" id="btnCopyAll" style={{marginTop: "9px"}}
                          onClick={() => copyText(genOut.join('\n'))}>复制全部</button>
                </div>
              </div>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="card" id="adminList">
            <h2>管理员 · 兑换码列表</h2>
            <div className="hint" style={{margin: "-4px 0 12px"}}>
              点「编辑」可直接改<b>券的数量</b>（V 码 = 可永久化域名数、PE 码 = 增加配额数）、总使用量、已用量、有效期与备注，不用删了重发。
            </div>
            <div className="tablewrap" id="listWrap">
              {!items.length ? <div className="empty">还没有兑换码</div> : (
                <table>
                  <thead><tr><th>兑换码</th><th>类型</th><th>用量 / 总量</th><th>状态</th><th>备注</th><th className="right">操作</th></tr></thead>
                  <tbody>{items.map((r: Row) => (
                    <tr key={r.id} style={r.status !== 'active' || (r.expires_at && r.expires_at < Date.now()) ? {opacity: .6} : undefined}>
                      <td className="mono">{r.code}</td>
                      <td>{r.type === 'permanent' ? <span className="badge inf">永久化 ×{r.value}</span>
                        : r.type === 'points' ? <span className="badge inf">积分 {r.value}</span>
                        : <span className="badge ok">配额 +{r.value}</span>}</td>
                      <td>{r.used_count} / {r.max_uses}</td>
                      <td>{r.status === 'active' ? <span className="badge ok">启用</span> : <span className="badge warn">停用</span>}</td>
                      <td style={{color: "var(--muted)"}} data-no-i18n>
                        {r.note || '—'}
                        {r.expires_at ? <div className="hint">到期 {fmtTime(r.expires_at)}</div> : null}
                      </td>
                      <td className="right nowrap">
                        <button className="btn sm" onClick={() => openEdit(r)}>编辑</button>
                        <button className="btn sm" onClick={() => toggle(r)}>{r.status === 'active' ? '停用' : '启用'}</button>
                        <button className="btn sm danger" onClick={() => remove(r)}>删除</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>

            {editing && (
              <div className="card" id="editBox" style={{marginTop: "14px"}}>
                <h2 id="editTitle">编辑兑换码</h2>
                <div className="hint" id="editMeta" style={{margin: "-4px 0 12px"}}>
                  {editing.type === 'permanent' ? 'V 码 · 域名永久化' : editing.type === 'points' ? 'DC 码 · 积分' : 'PE 码 · 配额'}
                  {' · 数量 '}{editing.value}{' · 当前已用 '}{editing.used_count}{' / '}{editing.max_uses}
                </div>
                <div className="grid2">
                  <div>
                    <label data-en="Coupon quantity">券的数量</label>
                    <input id="eValue" type="number" min="1"
                           max={editing.type === 'permanent' ? 50 : 999}
                           value={edit.value}
                           onChange={(e) => setEditField('value', e.target.value)} />
                    <div className="hint" id="eValueHint">
                      {editing.type === 'permanent' ? 'V 码 = 这张券可永久化的域名数（1–50），可改。'
                        : editing.type === 'quota' ? 'PE 码 = 增加的配额数（1–999），可改。' : '历史 DC 码仅作记录展示。'}
                    </div>
                  </div>
                  <div>
                    <label data-en="Total uses">券总使用量</label>
                    <input id="eMax" type="number" min="1" value={edit.maxUses}
                           onChange={(e) => setEditField('maxUses', e.target.value)} />
                    <div className="hint">不能低于已用量。</div>
                  </div>
                  <div>
                    <label data-en="Used count (admin correction)">已用量（管理员修正）</label>
                    <input id="eUsed" type="number" min="0" value={edit.usedCount}
                           onChange={(e) => setEditField('usedCount', e.target.value)} />
                    <div className="hint">仅用于修正计数偏差，修改会写审计日志。</div>
                  </div>
                  <div>
                    <label data-en="Expires at (blank = never)">到期时间（留空 = 长期有效）</label>
                    <input id="eExpiry" type="datetime-local" value={edit.expiresAt}
                           onChange={(e) => setEditField('expiresAt', e.target.value)} />
                  </div>
                  <div>
                    <label data-en="Note">备注</label>
                    <input id="eNote" placeholder="例如：活动奖励" value={edit.note}
                           onChange={(e) => setEditField('note', e.target.value)} />
                  </div>
                </div>
                <div className="row end" style={{marginTop: "12px"}}>
                  <button className="btn" id="btnEditCancel" onClick={() => setEditing(null)}>取消</button>
                  <button className="btn primary" id="btnEditSave" onClick={saveEdit} disabled={busy}>保存修改</button>
                </div>
              </div>
            )}
          </div>
        )}

      </div></main>
      <div id="toast"></div>
    </div>
  );
}
