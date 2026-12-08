/**
 * 软键盘：键盘只“盖住”界面，不挤压界面，而且界面和键盘同时动。
 *
 * iOS 弹键盘有两种做法：只缩小可视区域（visualViewport），或者连整个页面一起缩矮。
 * 两种都要处理，所以不靠某一种行为：
 *
 * 1. 手指点到输入框、键盘还没升起的那一刻，就把一切准备好，不等键盘出来再补救：
 *    · 记下面板此刻的位置和高度（--freeze-top / --freeze-h，用不受动画影响的 offsetTop），面板按它定住；
 *    · 按“上次量到的键盘高度”先给面板底部垫出空白、藏起底栏（kb-open）；
 *    · 立刻开始把输入框平滑滚到“面板顶部到键盘上沿”的中间——和键盘升起同时进行；
 *    · 用 focus({preventScroll}) 接管聚焦，iOS 就不会再自己把整页往上推一下。
 * 2. 键盘真正出来后（键盘高度 = 没在打字时的页面高度 - 现在的可视高度）用实测值校正，并记住下次用。
 */
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="date"]):not([type="time"]), textarea';
const KBH_KEY = 'campus-calendar:kbh';

export function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const touch = matchMedia('(pointer: coarse)').matches;
  let baseline = Math.max(window.innerHeight, vv.height);
  let frame = 0;
  /** 刚点了输入框、键盘还在升起：这段时间先用预估高度，不因为“还量不到键盘”就撤掉 */
  let pendingUntil = 0;
  let guess = Number(localStorage.getItem(KBH_KEY)) || Math.round(screen.height * 0.42);

  const typingEl = (): HTMLElement | null => {
    const a = document.activeElement as HTMLElement | null;
    return a && a.matches(TYPING) && a.closest('.sheet') ? a : null;
  };

  const apply = (open: boolean, kbh: number) => {
    root.style.setProperty('--kbh', `${open ? kbh : 0}px`);
    root.style.setProperty('--vv-top', `${open ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`);
    root.classList.toggle('kb-open', open);
  };

  /** 面板现在的位置和高度（offsetTop 不含升起动画、拖拽的 transform） */
  const freeze = (sheet: HTMLElement) => {
    root.style.setProperty('--freeze-top', `${sheet.offsetTop}px`);
    root.style.setProperty('--freeze-h', `${sheet.offsetHeight}px`);
  };

  /**
   * 逐帧滚动，时长和曲线贴近 iOS 键盘升起（约 0.4 秒，先快后慢）。
   * 不用 scrollBy({behavior:'smooth'})：面板刚切到键盘模式、尺寸正在变的那一帧发出的平滑滚动会被浏览器丢掉。
   */
  let anim = 0;
  const glide = (sheet: HTMLElement, delta: number) => {
    cancelAnimationFrame(anim);
    const from = sheet.scrollTop;
    const to = Math.max(0, Math.min(from + delta, sheet.scrollHeight - sheet.clientHeight));
    if (Math.abs(to - from) < 2) return;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 400);
      sheet.scrollTop = from + (to - from) * (1 - Math.pow(1 - p, 3));
      if (p < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  // 手指一碰面板就停下，交还给手指
  document.addEventListener('touchstart', () => cancelAnimationFrame(anim), { passive: true, capture: true });

  /** 把输入框滚到“面板顶部到键盘上沿”这段的中间；kbh 用实测或预估的键盘高度 */
  const reveal = (el: HTMLElement, kbh: number) => {
    const sheet = el.closest('.sheet') as HTMLElement | null;
    if (!sheet) return;
    const box = sheet.getBoundingClientRect();
    const keyboardTop = baseline - kbh;
    const visibleBottom = Math.min(box.bottom, keyboardTop) - 12;
    const r = el.getBoundingClientRect();
    const delta = r.top + r.height / 2 - (box.top + visibleBottom) / 2;
    if (Math.abs(delta) > 8) glide(sheet, delta);
  };

  const update = () => {
    frame = 0;
    const el = typingEl();
    if (!el) baseline = Math.max(window.innerHeight, vv.height);
    const measured = Math.max(0, Math.round(baseline - vv.height));
    if (el && measured > 120) {
      pendingUntil = 0;
      const changed = Math.abs(measured - guess) > 24 || !root.classList.contains('kb-open');
      guess = measured;
      localStorage.setItem(KBH_KEY, String(measured));
      apply(true, measured);
      // 预估得不准（或预估期已过）才再挪一次；准的话界面已经在位，不再动
      if (changed) reveal(el, measured);
    } else if (el && performance.now() < pendingUntil) {
      apply(true, guess);
    } else {
      pendingUntil = 0;
      apply(false, 0);
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  /** 键盘还没出来就把界面摆好 */
  const prepare = (el: HTMLElement) => {
    const sheet = el.closest('.sheet') as HTMLElement | null;
    if (!sheet) return;
    const wasOpen = root.classList.contains('kb-open');
    if (!wasOpen) {
      freeze(sheet);
      if (touch) {
        pendingUntil = performance.now() + 1500; // 第一次弹键盘可能要近 1 秒
        apply(true, guess);
      }
    }
    if (touch) reveal(el, wasOpen ? parseFloat(root.style.getPropertyValue('--kbh')) || guess : guess);
    // 键盘一直没出来（外接键盘等）就在预估期过后撤掉
    setTimeout(schedule, 1550);
  };

  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);

  // 手指点输入框：自己接管聚焦，界面和键盘一起动，iOS 也不会额外把整页推上去
  let start: { x: number; y: number; t: number } | null = null;
  document.addEventListener(
    'touchstart',
    (e) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, t: performance.now() } : null;
    },
    { passive: true },
  );
  document.addEventListener('touchend', (e) => {
    const el = e.target as HTMLElement | null;
    const t = e.changedTouches[0];
    const s = start;
    start = null;
    if (!el || !t || !s || !el.matches?.(TYPING) || !el.closest('.sheet') || document.activeElement === el) return;
    // 是滑动不是点按，交给浏览器
    if (Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10 || performance.now() - s.t > 600) return;
    e.preventDefault();
    prepare(el);
    el.focus({ preventScroll: true });
  });

  // 其它方式聚焦（键盘上的“下一项”、程序聚焦）
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement | null;
    if (!el?.matches?.(TYPING) || !el.closest('.sheet')) return;
    if (performance.now() < pendingUntil) return; // touchend 已经准备好了
    prepare(el);
  });
  document.addEventListener('focusout', () => setTimeout(schedule, 60));
}
