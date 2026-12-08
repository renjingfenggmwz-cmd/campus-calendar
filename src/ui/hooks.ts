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
export function useSwipe<T extends HTMLElement>(
  onSwipe: (dir: -1 | 1) => unknown,
  opts: { carry?: boolean } = {},
): (el: T | null) => void {
  const cb = useRef(onSwipe);
  cb.current = onSwipe;
  const carry = !!opts.carry;
  const cleanup = useRef<(() => void) | undefined>(undefined);

  // 回调 ref：元素出现/消失（比如切换视图）时自动挂载/卸载监听
  return useCallback(
    (el: T | null) => {
      cleanup.current?.();
      cleanup.current = el ? attach(el, (d) => cb.current(d), carry) : undefined;
    },
    [carry],
  );
}

/**
 * carry：松手后内容顺着手势方向滑出去，换好新内容后再从另一边滑进来（像翻页），
 * 中间不回弹、不停顿。新内容一般已经预加载好，所以几乎没有等待。
 */
function attach(el: HTMLElement, onSwipe: (dir: -1 | 1) => unknown, carry = false): () => void {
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
  let busy = false; // 正在翻页的动画中：先不接新的手势
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || busy) return;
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
    const damped = Math.sign(dx) * (a < 90 ? a : 90 + Math.sqrt(a - 90) * 7);
    el.style.transition = 'none';
    el.style.transform = `translateX(${damped}px)`;
    el.style.opacity = String(1 - Math.min(a / 600, 0.25));
  };
  const up = () => {
    if (!active) return;
    active = false;
    const fast = Math.abs(dx) / Math.max(1, performance.now() - t0) > 0.5;
    if (axis === 'x' && (Math.abs(dx) > 70 || (fast && Math.abs(dx) > 30))) {
      const dir: -1 | 1 = dx < 0 ? 1 : -1;
      if (!carry) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
        onSwipe(dir);
        return;
      }
      busy = true;
      slideSwap(el, dir, () => onSwipe(dir)).then(() => {
        busy = false;
      });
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

/**
 * 翻页：el 先朝 dir 的反方向滑出（快、减速收尾），换上新内容后从另一边滑进来（弹簧收尾）。
 * 轻扫换天和点日期都用它，手感一致。dir = 1 表示往后翻（内容向左走）。
 */
export function slideSwap(el: HTMLElement, dir: -1 | 1, swap: () => unknown, outMs = 150): Promise<void> {
  if (el.dataset.sliding) {
    // 上一次还没翻完：直接换，不叠动画
    return Promise.resolve(swap()).then(() => undefined);
  }
  el.dataset.sliding = '1';
  const out = -dir * el.offsetWidth * 0.5;
  // 从当前位置（可能是手指拖到一半）接着滑出
  el.style.transition = `transform ${outMs}ms cubic-bezier(0.3, 0.6, 0.6, 1), opacity ${outMs}ms ease`;
  el.style.transform = `translateX(${out}px)`;
  el.style.opacity = '0';
  return new Promise((resolve) => {
    setTimeout(async () => {
      await swap();
      // 等新内容画上去，再从另一边滑进来
      requestAnimationFrame(() => {
        el.style.transition = 'none';
        el.style.transform = `translateX(${-out * 0.7}px)`;
        el.style.opacity = '0';
        void el.offsetWidth;
        el.style.transition = 'transform 0.5s var(--spring), opacity 0.22s ease';
        el.style.transform = '';
        el.style.opacity = '';
        delete el.dataset.sliding;
        resolve();
      });
    }, outMs);
  });
}
