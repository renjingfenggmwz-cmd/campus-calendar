import { Glass } from '../glass/Glass';
import type { DayAgenda, Id, LocalDateTime, Occurrence, Task } from '../../core/model/types';
import { dueLabel, minuteLabel, tagColor, TAG_LABEL } from '../format';
import { segKey } from './DayRing';

export function Timeline({ agenda, selected, onSelect, onEdit }: { agenda: DayAgenda; selected?: string; onSelect(k?: string): void; onEdit?(o: Occurrence): void }) {
  const segs = [...agenda.segments].sort((a, b) => a.startMinute - b.startMinute || a.lane - b.lane);
  return (
    <Glass className="card rise">
      <h2>
        <span>当日安排</span>
        <span>{segs.filter((s) => s.occurrence.subtype !== 'routine').length} 项</span>
      </h2>

      {agenda.conflicts.length > 0 && (
        <div className="warn">
          <span>⚠︎</span>
          <span>
            {agenda.conflicts.map((c, i) => (
              <span key={i}>
                「{c.a.title}」与「{c.b.title}」重叠 {c.overlapMinutes} 分钟
                {i < agenda.conflicts.length - 1 ? '；' : ''}
              </span>
            ))}
          </span>
        </div>
      )}

      {agenda.allDay.map((o) => (
        <div key={o.eventId} className="tl-item" onClick={() => onEdit?.(o)}>
          <div className="tl-time">全天</div>
          <div className="tl-bar" style={{ background: tagColor(o.tag) }} />
          <div>
            <div className="tl-title">{o.title}</div>
          </div>
        </div>
      ))}

      <div className="timeline">
        {segs.length === 0 && <div className="empty">这一天还没有安排</div>}
        {segs.map((s) => {
          const o = s.occurrence;
          const key = segKey(s);
          const routine = o.subtype === 'routine';
          return (
            <div
              key={key}
              className={`tl-item${routine ? ' routine' : ''}${selected === key ? ' active' : ''}`}
              onPointerEnter={(e) => e.pointerType === 'mouse' && onSelect(key)}
              onPointerLeave={(e) => e.pointerType === 'mouse' && onSelect(undefined)}
              // 点一下打开编辑（圆环上会同时高亮这一段）
              onClick={() => (onEdit ? onEdit(o) : onSelect(selected === key ? undefined : key))}
            >
              <div className="tl-time">
                {minuteLabel(s.startMinute)}
                <br />
                <span style={{ color: 'var(--text-3)' }}>{minuteLabel(s.endMinute)}</span>
              </div>
              <div className="tl-bar" style={{ background: tagColor(o.tag), opacity: routine ? 0.35 : 1 }} />
              <div>
                <div className="tl-title">{o.title}</div>
                <div className="tl-meta">
                  {[o.location, o.week ? `第 ${o.week} 周` : '', s.continuesFromPrevDay ? '前一天开始' : '', s.continuesToNextDay ? '持续到次日' : '', o.modified ? '本次有调整' : '']
                    .filter(Boolean)
                    .join(' · ') || TAG_LABEL[o.tag]}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Glass>
  );
}

interface TaskListProps {
  tasks: Task[];
  now: LocalDateTime;
  title: string;
  onToggle(id: Id): void;
  onToggleSub(id: Id, sub: Id): void;
  onEdit?(t: Task): void;
}

export function TaskList({ tasks, now, title, onToggle, onToggleSub, onEdit }: TaskListProps) {
  return (
    <Glass className="card rise">
      <h2>
        <span>{title}</span>
        <span>{tasks.filter((t) => t.status !== 'done').length} 项</span>
      </h2>
      {tasks.length === 0 && <div className="empty">都完成了 🎉</div>}
      {tasks.map((t) => {
        const done = t.status === 'done';
        const due = t.due ? dueLabel(t.due, now, t.dueAllDay) : undefined;
        const doneSubs = t.subtasks.filter((s) => s.done).length;
        return (
          <div key={t.id} className="task">
            <div className="task-row">
              <button className={`check${done ? ' on' : ''}`} onClick={() => onToggle(t.id)} aria-label={done ? '标为未完成' : '标为完成'}>
                {done && <Tick />}
              </button>
              <div style={{ flex: 1, minWidth: 0, cursor: onEdit ? 'pointer' : undefined }} onClick={() => onEdit?.(t)}>
                <div className="task-title" style={done ? { color: 'var(--text-3)', textDecoration: 'line-through' } : undefined}>
                  {t.title}
                </div>
                <div className="task-meta">
                  <span className="dot" style={{ background: tagColor(t.tag) }} />
                  {due && <span className={due.urgent && !done ? 'urgent' : ''}>{due.text}</span>}
                  {!due && <span>无截止时间</span>}
                  {t.status === 'doing' && <span className="chip">进行中</span>}
                  {t.source.kind === 'canvas' && <span className="chip">Canvas</span>}
                  {t.subtasks.length > 0 && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="progress"><i style={{ width: `${(doneSubs / t.subtasks.length) * 100}%` }} /></span>
                      {doneSubs}/{t.subtasks.length}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {t.subtasks.length > 0 && !done && (
              <div className="subtasks">
                {t.subtasks.map((s) => (
                  <div key={s.id} className={`subtask${s.done ? ' done' : ''}`}>
                    <button className={`check small${s.done ? ' on' : ''}`} onClick={() => onToggleSub(t.id, s.id)} aria-label={s.title}>
                      {s.done && <Tick size={10} />}
                    </button>
                    <span className="t">{s.title}</span>
                    {s.due && !s.done && <span className="when">{dueLabel(s.due, now).text}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </Glass>
  );
}

export const Tick = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden>
    <path d="M2.5 6.2 5 8.6 9.5 3.6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
