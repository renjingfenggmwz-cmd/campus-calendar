import { Glass } from '../glass/Glass';
import type { LocalDate, MonthMatrix, Tag } from '../../core/model/types';
import { hm, tagColor, WEEKDAY } from '../format';

const MAX_LINES = 3;

export function MonthTable({ matrix, today, onPick }: { matrix: MonthMatrix; today: LocalDate; onPick(d: LocalDate): void }) {
  const headers = matrix.weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 7] : [7, 1, 2, 3, 4, 5, 6];
  return (
    <Glass className="month rise">
      <table>
        <thead>
          <tr>
            <th className="wk">教学周</th>
            {headers.map((w) => <th key={w}>{WEEKDAY[w]}</th>)}
          </tr>
        </thead>
        <tbody>
          {matrix.rows.map((row, i) => (
            <tr key={i}>
              <td className="wk">
                {row.teachingWeek ? <><b>{row.teachingWeek}</b>周</> : <span>假期</span>}
              </td>
              {row.days.map((d) => {
                // 月视图不显示作息（否则每格都是“睡眠”）
                const occs = d.occurrences.filter((o) => o.subtype !== 'routine');
                const lines = [
                  ...occs.map((o) => ({ key: `${o.eventId}-${o.originDate}`, text: o.title, time: o.allDay ? '' : hm(o.start), tag: o.tag, ddl: false })),
                  ...d.dueTasks.map((t) => ({ key: t.id, text: t.title, time: 'DDL', tag: t.tag, ddl: true })),
                ];
                const order: Tag[] = ['academic', 'deadline', 'monitor', 'life'];
                const tags = order.filter((t) => lines.some((l) => l.tag === t));
                return (
                  <td
                    key={d.date}
                    className={`cell${d.inMonth ? '' : ' out'}${d.date === today ? ' today' : ''}`}
                    onClick={() => onPick(d.date)}
                  >
                    <div className="date-row">
                      <span className="num">{Number(d.date.slice(8))}</span>
                      {d.position?.isHoliday && <span className="holiday-tag">停课</span>}
                      {d.position?.effective && <span className="holiday-tag">调课</span>}
                      <span className="dots">{tags.map((t) => <i key={t} className="dot" style={{ background: tagColor(t) }} />)}</span>
                    </div>
                    {lines.slice(0, MAX_LINES).map((l) => (
                      <div key={l.key} className={`mchip${l.ddl ? ' ddl' : ''}`} style={{ borderLeftColor: tagColor(l.tag) }}>
                        {l.text}
                        {l.time && <span className="t">{l.time}</span>}
                      </div>
                    ))}
                    {lines.length > MAX_LINES && <div className="more">还有 {lines.length - MAX_LINES} 项</div>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Glass>
  );
}
