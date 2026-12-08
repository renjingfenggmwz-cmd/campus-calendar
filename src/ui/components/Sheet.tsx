/**
 * 弹层：桌面端从右侧滑入；手机端从底部升起，按住顶部把手往下拖可关闭。
 */
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { Glass } from '../glass/Glass';
import { CloseIcon } from '../icons';
import { releaseKeyboard } from '../keyboard';

export function Sheet({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ y0: number; dy: number } | null>(null);

  useEffect(() => () => releaseKeyboard(), []);

  const onDown = (e: PointerEvent) => {
    drag.current = { y0: e.clientY, dy: 0 };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el) return;
    d.dy = Math.max(0, e.clientY - d.y0);
    el.style.transition = 'none';
    el.style.transform = `translateY(${d.dy}px)`;
  };
  const onUp = () => {
    const d = drag.current;
    const el = ref.current;
    drag.current = null;
    if (!d || !el) return;
    if (d.dy > 110) {
      el.style.transition = 'transform 0.5s var(--spring)';
      el.style.transform = 'translateY(110%)';
      setTimeout(onClose, 220);
    } else {
      el.style.transition = '';
      el.style.transform = '';
    }
  };

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <Glass as="aside" className="sheet" aria-label={label} ref={ref}>
        <div className="sheet-handle" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <i />
        </div>
        <Glass as="button" className="close" radius="pill" variant="clear" interactive onClick={onClose} aria-label="关闭">
          <CloseIcon />
        </Glass>
        {children}
      </Glass>
    </>
  );
}
