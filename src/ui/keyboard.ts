/**
 * 软键盘：键盘只“盖住”界面，不挤压界面。
 *
 * iOS 弹键盘有两种做法：只缩小可视区域（visualViewport），或者连整个页面一起缩矮
 * （固定在底部的面板、底栏会被一起顶上去、压扁）。两种都要处理，所以不靠某一种行为：
 *
 * 1. 在面板里点输入框的那一刻（键盘还没升起），记下面板在屏幕上的位置和高度（--freeze-top / --freeze-h）。
 * 2. 键盘升起后（键盘高度 = 没在打字时的页面高度 - 现在的可视高度），给 <html> 加 kb-open：
 *    面板按记下的位置和高度定住，键盘直接压在它下半截上；面板底部垫出键盘那么高的空白，
 *    下面的输入框也能滚到键盘上方。底栏、AI 按钮、右上角按钮先藏起来。
 * 3. 正在输入的框滚到“面板顶部到键盘上沿”这段可见区域的中间。
 */
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="date"]):not([type="time"]), textarea';

export function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  let baseline = Math.max(window.innerHeight, vv.height);
  let frame = 0;

  const typing = () => {
    const a = document.activeElement;
    return !!a && a.matches(TYPING) && !!a.closest('.sheet');
  };

  const update = () => {
    frame = 0;
    // 没在打字时，页面高度就是基准（转屏、地址栏伸缩都会刷新它）
    if (!typing()) baseline = Math.max(window.innerHeight, vv.height);
    const kbh = Math.max(0, Math.round(baseline - vv.height));
    const open = typing() && kbh > 120;
    root.style.setProperty('--kbh', `${open ? kbh : 0}px`);
    root.style.setProperty('--vv-top', `${open ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`);
    root.classList.toggle('kb-open', open);
    if (open) revealFocused();
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  /** 把正在输入的框滚到“面板顶部到键盘上沿”之间的中间 */
  let lastReveal = 0;
  const revealFocused = () => {
    const el = document.activeElement as HTMLElement | null;
    const sheet = el?.closest('.sheet') as HTMLElement | null;
    if (!el || !sheet || performance.now() - lastReveal < 250) return;
    lastReveal = performance.now();
    const box = sheet.getBoundingClientRect();
    const visibleBottom = Math.min(box.bottom, vv.offsetTop + vv.height) - 12;
    const r = el.getBoundingClientRect();
    const mid = (box.top + visibleBottom) / 2;
    const delta = r.top + r.height / 2 - mid;
    if (Math.abs(delta) > 8) sheet.scrollBy({ top: delta, behavior: 'smooth' });
  };

  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);

  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement | null;
    const sheet = el?.closest?.('.sheet') as HTMLElement | null;
    if (!el || !sheet || !el.matches(TYPING)) return;
    // 键盘升起前定住面板：在几个输入框之间切换时不重新记
    if (!root.classList.contains('kb-open')) {
      const r = sheet.getBoundingClientRect();
      root.style.setProperty('--freeze-top', `${Math.round(r.top - vv.offsetTop)}px`);
      root.style.setProperty('--freeze-h', `${Math.round(r.height)}px`);
    }
    schedule();
    // 键盘动画结束后再对齐一次
    setTimeout(() => {
      lastReveal = 0;
      if (root.classList.contains('kb-open')) revealFocused();
    }, 350);
  });
  document.addEventListener('focusout', () => setTimeout(schedule, 60));
}
