/**
 * 液态分段控件：选中指示器是一颗玻璃“水滴”，压在文字上方折射它；
 * 切换时带弹簧滑动，移动过程中横向拉长、纵向压扁，落位后回弹。
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Glass } from './Glass';

interface Option<T extends string> {
  value: T;
  label: ReactNode;
}

export function Segmented<T extends string>({ options, value, onChange, ariaLabel, className = '' }: { options: Option<T>[]; value: T; onChange(v: T): void; ariaLabel?: string; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ x: number; w: number }>();
  const [moving, setMoving] = useState(false);
  const first = useRef(true);
  const root = useRef<HTMLElement>(null);

  const measure = useCallback(() => {
    const i = options.findIndex((o) => o.value === value);
    const el = refs.current[i];
    if (el) setPos((p) => (p && p.x === el.offsetLeft && p.w === el.offsetWidth ? p : { x: el.offsetLeft, w: el.offsetWidth }));
  }, [options, value]);

  // 容器尺寸变化（转屏、窗口缩放、字体加载完成）时重新对齐水滴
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

  return (
    <Glass ref={root} className={`seg ${className}`} radius="pill" variant="clear" role="tablist" aria-label={ariaLabel}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          aria-selected={o.value === value}
          className="seg-btn"
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
      {pos && (
        <Glass
          className={`seg-drop${moving ? ' moving' : ''}`}
          radius="pill"
          variant="clear"
          blurScale={0}
          bezel={11}
          strength={16}
          aria-hidden
          style={{ width: pos.w, transform: `translateX(${pos.x}px)` }}
        />
      )}
    </Glass>
  );
}
