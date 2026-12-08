/**
 * 手机月历：紧凑的 7 列网格，每天只显示日期和色点；
 * 选中某天后，下方列出当天的安排。左右轻扫换月。
 */
import type { LocalDate, MonthMatrix, Occurrence, Tag, Task } from '../../core/model/types';
import { hm, tagColor } from '../format';
import { Glass } from '../glass/Glass';
import { useSwipe } from '../hooks';

const ORDER: Tag[] = ['academic', 'deadline', 'monitor', 'life'];

interface Props {
  matrix: MonthMatrix;
  today: LocalDate;
  selected: LocalDate;
  onPick(d: LocalDate): void;
  onShiftMonth(dir: -1 | 1): void;
  onEditOccurrence?(o: Occurrence): void;
  onEditTask?(t: Task): void;
}

export function MonthGrid({ matrix, today, selected, onPick, onShiftMonth, onEditOccurrence, onEditTask }: Props) {
  const swipe = useSwipe<HTMLDivElement>(onShiftMonth);
  const heads = matrix.weekStartsOn === 1 ? ['一', '二', '三', '四', '五', '六', '日'] : ['日', '一', '二', '三', '四', '五', '六'];
  const day = matrix.rows.flatMap((r) => r.days).find((d) => d.date === selected);
  const items = day
    ? [
        ...day.occurrences.filter((o) => o.subtype !== 'routine').map((o) => ({
          key: `${o.eventId}-${o.originDate}`,
          time: o.allDay ? '全天' : hm(o.start),
          title: o.title,
          sub: o.location,
          tag: o.tag,
          onClick: onEditOccurrence ? () => onEditOccurrence(o) : undefined,
        })),
        ...day.dueTasks.map((t) => ({
          key: t.id,
          time: t.dueAllDay ? '全天' : hm(t.due!),
          title: t.title,
          sub: 'DDL',
          tag: t.tag,
          onClick: onEditTask ? () => onEditTask(t) : undefined,
        })),
      ]
    : [];

  return (
    <div className="stack">
      <Glass className="mgrid rise" radius={28}>
        <div className="mgrid-head">
          <span />
          {heads.map((h) => <span key={h}>{h}</span>)}
        </div>
        <div ref={swipe} className="mgrid-body">
          {matrix.rows.map((row, i) => (
            <div className="mgrid-row" key={i}>
              <span className="mgrid-wk">{row.teachingWeek ?? ''}</span>
              {row.days.map((d) => {
                const tags = ORDER.filter((t) => d.occurrences.some((o) => o.tag === t && o.subtype !== 'routine') || d.dueTasks.some((x) => x.tag === t));
                return (
                  <button
                    key={d.date}
                    className={`mcell${d.inMonth ? '' : ' out'}${d.date === today ? ' today' : ''}${d.date === selected ? ' on' : ''}`}
                    onClick={() => onPick(d.date)}
                  >
                    <span className="mnum">{Number(d.date.slice(8))}</span>
                    <span className="mdots">
                      {d.position?.isHoliday ? <em>休</em> : tags.map((t) => <i key={t} style={{ background: tagColor(t) }} />)}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </Glass>

      <Glass className="card rise" key={selected}>
        <h2>
          <span>{Number(selected.slice(5, 7))}月{Number(selected.slice(8))}日{day?.position && day.position.week >= 1 ? ` · 第 ${day.position.week} 周` : ''}</span>
          <span>{items.length} 项</span>
        </h2>
        {items.length === 0 && <div className="empty">这一天没有安排</div>}
        <div className="timeline">
          {items.map((it) => (
            <div key={it.key} className="tl-item" onClick={it.onClick}>
              <div className="tl-time">{it.time}</div>
              <div className="tl-bar" style={{ background: tagColor(it.tag) }} />
              <div>
                <div className="tl-title">{it.title}</div>
                {it.sub && <div className="tl-meta">{it.sub}</div>}
              </div>
            </div>
          ))}
        </div>
      </Glass>
    </div>
  );
}
