import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** 手机布局断点 */
export function useIsMobile(): boolean {
  const q = '(max-width: 720px)';
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const fn = () => setM(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return m;
}

/**
 * 视图过渡：支持 View Transitions API 的浏览器（Chrome、Safari 18+）里，
 * 新旧画面按方向滑动交叉淡入；不支持时直接切换。
 * 调用前应先把新数据准备好，回调里一次性更新，画面才不会“先空后满”。
 */
export function withTransition(update: () => void, dir: 'left' | 'right' | 'fade' = 'fade'): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  document.documentElement.dataset.vt = dir;
  doc.startViewTransition(() => flushSync(update));
}

/**
 * 横向轻扫：手指拖动时内容跟手（带阻尼），松手超过阈值触发 onSwipe，否则弹回。
 * 只接管横向手势（touch-action: pan-y），竖向滚动仍交给浏览器。
 */
export function useSwipe<T extends HTMLElement>(onSwipe: (dir: -1 | 1) => void): (el: T | null) => void {
  const cb = useRef(onSwipe);
  cb.current = onSwipe;
  const cleanup = useRef<(() => void) | undefined>(undefined);

  // 回调 ref：元素出现/消失（比如切换视图）时自动挂载/卸载监听
  return useCallback((el: T | null) => {
    cleanup.current?.();
    cleanup.current = el ? attach(el, (d) => cb.current(d)) : undefined;
  }, []);
}

function attach(el: HTMLElement, onSwipe: (dir: -1 | 1) => void): () => void {
  let x0 = 0;
  let y0 = 0;
  let dx = 0;
  let t0 = 0;
  let active = false;
  let axis: 'x' | 'y' | null = null;

  const reset = () => {
    active = false;
    el.style.transition = 'transform 0.55s var(--spring), opacity 0.4s ease';
    el.style.transform = '';
    el.style.opacity = '';
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    active = true;
    axis = null;
    x0 = e.clientX;
    y0 = e.clientY;
    dx = 0;
    t0 = performance.now();
  };
  const move = (e: PointerEvent) => {
    if (!active) return;
    const ddx = e.clientX - x0;
    const ddy = e.clientY - y0;
    if (!axis) {
      if (Math.abs(ddx) > 10 && Math.abs(ddx) > Math.abs(ddy) * 1.2) axis = 'x';
      else if (Math.abs(ddy) > 10) axis = 'y';
    }
    if (axis !== 'x') return;
    dx = ddx;
    // 橡皮筋阻尼：拖得越远越“沉”
    const a = Math.abs(dx);
    const damped = Math.sign(dx) * (a < 60 ? a : 60 + Math.sqrt(a - 60) * 6);
    el.style.transition = 'none';
    el.style.transform = `translateX(${damped}px)`;
    el.style.opacity = String(1 - Math.min(a / 600, 0.25));
  };
  const up = () => {
    if (!active) return;
    active = false;
    const fast = Math.abs(dx) / Math.max(1, performance.now() - t0) > 0.5;
    if (axis === 'x' && (Math.abs(dx) > 70 || (fast && Math.abs(dx) > 30))) {
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
      onSwipe(dx < 0 ? 1 : -1);
    } else reset();
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', reset);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', reset);
  };
}
