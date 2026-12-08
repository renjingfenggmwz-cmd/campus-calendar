/**
 * 液态分段控件：选中指示器是一颗玻璃“水滴”，压在文字上方折射它；
 * 切换时带弹簧滑动，移动过程中横向拉长、纵向压扁，落位后回弹。
 *
 * draggable：按下就变大一圈浮起（水滴下的那一项也跟着放大），左右拖时跟着手指走，
 * 松手吸附到最近的一项（和 iOS 底栏一样）。水滴是一块真正的玻璃（Glasswork 材质 + 边缘折射），
 * 垫在图标和文字下面，不复制任何内容，所以不会有重影。
 *
 * 为了跟手：水滴先动（本地状态），下一帧再通知外部切换页面，
 * 页面渲染不会拖慢水滴的动画。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Glass } from './Glass';

interface Option<T extends string> {
  value: T;
  label: ReactNode;
}

interface Props<T extends string> {
  options: Option<T>[];
  value: T;
  onChange(v: T): void;
  ariaLabel?: string;
  className?: string;
  draggable?: boolean;
}

export function Segmented<T extends string>({ options, value, onChange, ariaLabel, className = '', draggable = false }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const root = useRef<HTMLElement>(null);
  const drop = useRef<HTMLElement | null>(null);
  const [active, setActive] = useState(value);
  const [pos, setPos] = useState<{ x: number; w: number }>();
  const [moving, setMoving] = useState(false);
  const first = useRef(true);
  const drag = useRef<{ x0: number; left: number; moved: boolean; near: number } | null>(null);
  const suppressClick = useRef(false);

  // 外部改了值（比如别处切换了页面）时同步
  useEffect(() => setActive(value), [value]);

  const measure = useCallback(() => {
    const i = options.findIndex((o) => o.value === active);
    const el = refs.current[i];
    if (el) setPos((p) => (p && p.x === el.offsetLeft && p.w === el.offsetWidth ? p : { x: el.offsetLeft, w: el.offsetWidth }));
  }, [options, active]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  useLayoutEffect(() => {
    measure();
    if (first.current) {
      first.current = false;
      return;
    }
    setMoving(true);
    const t = setTimeout(() => setMoving(false), 420);
    return () => clearTimeout(t);
  }, [measure]);

  const select = (v: T) => {
    if (v === active) return;
    setActive(v);
    // 先让水滴开始动，再切页面
    requestAnimationFrame(() => requestAnimationFrame(() => onChange(v)));
  };

  /* ---------- 拖动 ---------- */

  const nearestIndex = (x: number) => {
    let best = 0;
    let dist = Infinity;
    refs.current.forEach((b, i) => {
      if (!b) return;
      const d = Math.abs(b.offsetLeft + b.offsetWidth / 2 - x);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return best;
  };

  const markNear = (i: number) => refs.current.forEach((b, j) => b?.classList.toggle('near', i === j));

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    suppressClick.current = false;
    if (!draggable || (e.pointerType === 'mouse' && e.button !== 0) || !root.current) return;
    drag.current = { x0: e.clientX, left: root.current.getBoundingClientRect().left, moved: false, near: -1 };
    // 按下就变大一圈（和 iOS / Telegram 一样），水滴下的那一项也跟着放大
    drop.current?.classList.remove('moving');
    drop.current?.classList.add('lifted');
    root.current.classList.add('is-pressing');
    markNear(options.findIndex((o) => o.value === active));
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    const el = drop.current;
    const box = root.current;
    if (!d || !el || !box) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x0) < 6) return;
      d.moved = true;
      try {
        box.setPointerCapture(e.pointerId); // 手指滑出底栏也继续跟手
      } catch {
        /* 个别浏览器对已结束的指针会抛错，忽略 */
      }
      box.classList.add('is-dragging');
    }
    const btns = refs.current.filter(Boolean) as HTMLButtonElement[];
    const w = el.offsetWidth;
    const min = btns[0].offsetLeft;
    const max = btns[btns.length - 1].offsetLeft + btns[btns.length - 1].offsetWidth - w;
    // 手指在水滴正中；超出两端时带橡皮筋阻尼
    let x = e.clientX - d.left - w / 2;
    if (x < min) x = min - Math.sqrt(min - x) * 2.2;
    if (x > max) x = max + Math.sqrt(x - max) * 2.2;
    el.style.translate = `${x}px 0`;
    const near = nearestIndex(x + w / 2);
    if (near !== d.near) {
      d.near = near;
      markNear(near);
      if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(4); // 安卓上轻震一下（iOS 网页不支持）
    }
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    root.current?.classList.remove('is-pressing');
    if (!d.moved) {
      // 只是点了一下：松手缩回，点击照常切换
      drop.current?.classList.remove('lifted');
      markNear(-1);
      return;
    }
    suppressClick.current = true;
    root.current?.classList.remove('is-dragging');
    markNear(-1);
    const el = drop.current;
    const idx = commit ? d.near : options.findIndex((o) => o.value === active);
    const target = refs.current[idx];
    if (el && target) {
      el.classList.remove('lifted');
      // 直接写到目标位置：即使选中项没变（拖了一圈又回来），也能弹回原位
      el.style.translate = `${target.offsetLeft}px 0`;
      el.style.width = `${target.offsetWidth}px`;
    }
    if (commit && options[idx]) select(options[idx].value);
  };

  return (
    <Glass
      ref={root}
      className={`seg ${draggable ? 'seg-draggable ' : ''}${className}`}
      radius="pill"
      variant="clear"
      role="tablist"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => endDrag(true)}
      onPointerCancel={() => endDrag(false)}
      onClickCapture={(e: MouseEvent<HTMLElement>) => {
        // 拖动结束时浏览器还会补发一次 click，忽略它
        if (suppressClick.current) {
          suppressClick.current = false;
          e.stopPropagation();
        }
      }}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          aria-selected={o.value === active}
          className="seg-btn"
          onClick={() => select(o.value)}
        >
          {o.label}
        </button>
      ))}
      {pos && (
        <Glass
          ref={drop}
          className={`seg-drop${moving ? ' moving' : ''}`}
          radius="pill"
          variant="clear"
          rim={14}
          aria-hidden
          // 位移用 translate 属性：浮起时的 scale 不会把位移一起放大，水滴始终在手指正下方
          style={{ width: pos.w, translate: `${pos.x}px 0` }}
        />
      )}
    </Glass>
  );
}

