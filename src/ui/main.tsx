import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

/**
 * iOS 26 的主屏幕版（独立窗口）有时把视口高度算短，底部空出一条、固定在底部的底栏也被抬高。
 * 量出差多少，写进 --vh-gap，让底栏和背景往下补回去。浏览器里打开时不处理。
 */
function fixStandaloneGap() {
  const nav = navigator as Navigator & { standalone?: boolean };
  const standalone = nav.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let gap = 0;
  if (standalone) {
    const portrait = window.innerHeight >= window.innerWidth;
    const screenH = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    const g = Math.round(screenH - window.innerHeight);
    if (g > 0 && g < 160) gap = g;
  }
  document.documentElement.style.setProperty('--vh-gap', `${gap}px`);
}
fixStandaloneGap();
for (const e of ['resize', 'orientationchange', 'pageshow']) window.addEventListener(e, () => requestAnimationFrame(fixStandaloneGap));
document.addEventListener('visibilitychange', () => requestAnimationFrame(fixStandaloneGap));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 正式部署时注册离线缓存（开发时不注册，免得缓存干扰热更新）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
