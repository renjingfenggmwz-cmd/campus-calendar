/**
 * 周条：本周 7 天，点一下切换日期；左右轻扫换周。
 * 选中的那天用一颗玻璃水滴标出（与分段控件同一套弹簧动效）。
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LocalDate, Tag } from '../../core/model/types';
import { tagColor, WEEKDAY } from '../format';
import { Glass } from '../glass/Glass';
import { useSwipe } from '../hooks';

export interface WeekDay {
  date: LocalDate;
  tags: Tag[];
}

interface Props {
  days: WeekDay[];
  selected: LocalDate;
  today: LocalDate;
  weekLabel?: string;
  onPick(d: LocalDate): void;
  onShiftWeek(dir: -1 | 1): void;
}

export function WeekStrip({ days, selected, today, weekLabel, onPick, onShiftWeek }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ x: number; w: number }>();
  const swipe = useSwipe<HTMLDivElement>(onShiftWeek);

  const box = useRef<HTMLDivElement | null>(null);
  // 固定的回调 ref：避免每次渲染都重新挂载手势监听（拖到一半被打断）
  const setBox = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el;
      swipe(el);
    },
    [swipe],
  );

  const measure = useCallback(() => {
    const i = days.findIndex((d) => d.date === selected);
    const el = refs.current[i];
    setPos((p) => (!el ? undefined : p && p.x === el.offsetLeft && p.w === el.offsetWidth ? p : { x: el.offsetLeft, w: el.offsetWidth }));
  }, [days, selected]);

  useLayoutEffect(measure, [measure]);

  // 尺寸变化时重新对齐
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <Glass className="week-strip" radius={26} variant="clear">
      <div className="week-head">
        <span>{weekLabel}</span>
      </div>
      <div className="week-days" ref={setBox}>
        {days.map((d, i) => {
          const wd = Number(new Date(`${d.date}T00:00Z`).getUTCDay()) || 7;
          return (
            <button
              key={d.date}
              ref={(el) => {
                refs.current[i] = el;
              }}
              className={`wd${d.date === selected ? ' on' : ''}${d.date === today ? ' today' : ''}`}
              onClick={() => onPick(d.date)}
            >
              <span className="wd-name">{WEEKDAY[wd].slice(1)}</span>
              <span className="wd-num">{Number(d.date.slice(8))}</span>
              <span className="wd-dots">
                {d.tags.slice(0, 4).map((t) => (
                  <i key={t} style={{ background: tagColor(t) }} />
                ))}
              </span>
            </button>
          );
        })}
        {pos && <span className="wd-drop" style={{ width: pos.w, transform: `translateX(${pos.x}px)` }} aria-hidden />}
      </div>
    </Glass>
  );
}
