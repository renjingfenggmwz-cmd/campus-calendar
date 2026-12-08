/**
 * 软键盘：iOS 弹出键盘时不缩小页面布局，只缩小“可视区域”（visualViewport），
 * 固定在底部的面板和底栏会被键盘压住、互相挤。这里量出键盘占了多少，写进 CSS 变量：
 *   --kb       键盘（及其上方工具条）的高度
 *   --vv-top   可视区域顶部被系统推上去了多少
 * 并在 <html> 上加 kb-open，CSS 据此把面板贴到键盘上沿、把底栏和顶部按钮藏起来。
 * 输入框获得焦点后，再把它滚到面板里看得见的位置。
 */
export function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  let frame = 0;

  const update = () => {
    frame = 0;
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const open = kb > 80; // 小于这个多半是地址栏伸缩，不是键盘
    root.style.setProperty('--kb', `${open ? kb : 0}px`);
    root.style.setProperty('--vv-top', `${open ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`);
    root.classList.toggle('kb-open', open);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  update();

  // 面板里的输入框获得焦点：等键盘升起后，把它滚到面板可见区域的中间
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement | null;
    const sheet = el?.closest?.('.sheet') as HTMLElement | null;
    if (!el || !sheet || !el.matches('input, textarea, select')) return;
    setTimeout(() => {
      const box = sheet.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const want = r.top - box.top - (box.height - r.height) / 2;
      sheet.scrollBy({ top: want, behavior: 'smooth' });
    }, 320);
  });
}
