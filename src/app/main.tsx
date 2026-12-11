import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { mountEnergyDebtGate } from './lib/runtime';

/* ── 样式架构：4 层 ──────────────────────────────────────────────────────
   shell.css          唯一结构层：原 8 个样式文件按既有加载顺序合并，
                      颜色全部令牌化，渐变 / 毛玻璃 / 投影在源头删除。
   captcha.css        滑块验证（tdcap- 前缀，独立组件）
   oauth.css          NodeLoc 登录（td-oauth- 前缀，独立组件）
   design-system.css  唯一视觉源：令牌 + Zerexa 排版骨架
   nodeloc-skin.css   Material 3 形态层：全圆角 / M3 组件材质 / 动效开关，最后加载
                      （不定义色值；蓝黑双主题由 design-system.css 独占）
   ────────────────────────────────────────────────────────────────────── */
import './styles/shell.css';
import './styles/captcha.css';
import './styles/oauth.css';
import './styles/design-system.css';
import './styles/nodeloc-skin.css';
import { liquidGlassCss } from '../html/liquidGlassCss';

/* Liquid Glass 按钮材质：在渲染前用同源字符串注入 <style>。
   刻意不新增 CSS import —— main.tsx 的 5 层加载顺序与「形态层最后」
   是既有契约；这一层只换按钮材质（半透明玻璃 / 背景折射 / 高光内阴影），
   不动尺寸、间距、圆角与布局。删掉这一段即可整体回滚。 */
try {
  const glassStyle = document.createElement('style');
  glassStyle.id = 'noxc-lg-buttons';
  glassStyle.textContent = liquidGlassCss;
  document.head.appendChild(glassStyle);
} catch { /* 注入失败时按钮保持原材质，页面功能不受影响 */ }

/* ── 动效默认关闭 ───────────────────────────────────────────────────────
   社区反馈「网站太卡、动画效果太多」：上一轮只删了 Miku 切页过渡，历史层
   仍常驻花瓣 / 猫爪 / 柔光呼吸 / 圆点 pulse 与几十条 hover 过渡。这里在入口
   统一把 documentElement 标成 paused，形态层既有降级链路会把它们全停掉，
   控制台 / 直接打开的 SPA 页面同样生效，不必每页各写一份。
   只有用户在首页点「恢复动效」（localStorage 记 0）才放开，选择跨页保留。 */
try {
  if (localStorage.getItem('noxc-motion-paused') !== '0') {
    document.documentElement.dataset.motion = 'paused';
  }
} catch {
  document.documentElement.dataset.motion = 'paused';
}

const host = document.getElementById('root');
if (!host) throw new Error('#root 挂载点缺失');

createRoot(host).render(
  <App />
);

/* 欠能量账号的全屏付回闸门：挂在 React 之外，任何页面（含独立页）都生效。
   服务端同时拦功能 API，删掉这一层也绕不过去。 */
void mountEnergyDebtGate();
