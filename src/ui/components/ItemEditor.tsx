/**
 * 新建 / 编辑 日程或待办。
 *
 * 日程：标题、类别、全天、日期和起止时间（结束早于开始 = 到次日）、地点、重复（每天 / 每周 / 按教学周）、提醒、备注。
 * 待办：标题、类别、截止日期（时间可不填 = 当天结束前）、提醒、子任务、备注。
 * 重复日程在列表里点开的是“某一次”：修改作用于整个系列；删除可以只删这一次。
 * 提醒写进导出的 .ics（系统日历负责按时提醒）。
 */
import { useMemo, useState } from 'react';
import type { CalendarEvent, EventInput, EventSubtype, Id, LocalDate, LocalDateTime, Recurrence, Reminder, Settings, Subtask, Tag, Task, TaskInput, TaskSubtype } from '../../core/model/types';
import { ValidationError } from '../../core/model/validate';
import { addDays, dateOf, timeOf, weekdayOf } from '../../core/time/tz';
import type { Services } from '../../services';
import { Segmented } from '../glass/Segmented';
import { TAG_LABEL, tagColor, WEEKDAY } from '../format';
import { Sheet } from './Sheet';

export type EditorTarget =
  | { mode: 'new'; type: 'event' | 'task'; date: LocalDate }
  | { mode: 'event'; event: CalendarEvent; originDate?: LocalDate }
  | { mode: 'task'; task: Task };

interface Props {
  app: Services;
  settings: Settings;
  target: EditorTarget;
  /** 编辑没有截止时间的待办时，日期默认用它 */
  today: LocalDate;
  onDone(msg: string, date?: LocalDate): void;
  onClose(): void;
}

const TAGS: Tag[] = ['academic', 'deadline', 'monitor', 'life'];
const EVENT_SUBTYPE: Record<Tag, EventSubtype> = { academic: 'class', deadline: 'exam', monitor: 'meeting', life: 'other' };
const TASK_SUBTYPE: Record<Tag, TaskSubtype> = { academic: 'assignment', deadline: 'assignment', monitor: 'monitorDuty', life: 'personal' };
const REMIND = [
  { v: -1, label: '不提醒' },
  { v: 0, label: '准时' },
  { v: 5, label: '提前 5 分钟' },
  { v: 15, label: '提前 15 分钟' },
  { v: 30, label: '提前 30 分钟' },
  { v: 60, label: '提前 1 小时' },
  { v: 1440, label: '提前 1 天' },
];
type Repeat = 'none' | 'daily' | 'weekly' | 'teachingWeek';

const at = (d: string, t: string) => `${d}T${t}` as LocalDateTime;
const remindOf = (rs: Reminder[]) => (rs.length ? rs[0].minutesBefore : -1);
const remindersFrom = (v: number): Reminder[] => (v < 0 ? [] : [{ minutesBefore: v, channel: 'ics' }]);

export function ItemEditor({ app, settings, target, today, onDone, onClose }: Props) {
  const editing = target.mode !== 'new';
  const [type, setType] = useState<'event' | 'task'>(target.mode === 'new' ? target.type : target.mode);
  const ev = target.mode === 'event' ? target.event : undefined;
  const task = target.mode === 'task' ? target.task : undefined;
  const baseDate = target.mode === 'new' ? target.date : ev ? dateOf(ev.start) : task?.due ? dateOf(task.due) : today;

  // 公共
  const [title, setTitle] = useState(ev?.title ?? task?.title ?? '');
  const [tag, setTag] = useState<Tag>(ev?.tag ?? task?.tag ?? (type === 'task' ? 'deadline' : 'academic'));
  const [notes, setNotes] = useState(ev?.notes ?? task?.notes ?? '');
  const [remind, setRemind] = useState<number>(remindOf(ev?.reminders ?? task?.reminders ?? []));

  // 日程
  const [date, setDate] = useState<string>(baseDate);
  const [allDay, setAllDay] = useState(ev?.allDay ?? false);
  const [start, setStart] = useState<string>(ev && !ev.allDay ? timeOf(ev.start) : '09:00');
  const [end, setEnd] = useState<string>(ev && !ev.allDay ? timeOf(ev.end) : '10:00');
  const [location, setLocation] = useState(ev?.location ?? '');
  const rec = ev?.recurrence;
  const [repeat, setRepeat] = useState<Repeat>(rec ? (rec.kind === 'teachingWeek' ? 'teachingWeek' : rec.kind) : 'none');
  const [until, setUntil] = useState<string>(rec && rec.kind !== 'teachingWeek' ? (rec.until ?? '') : '');
  const [wFrom, setWFrom] = useState(rec?.kind === 'teachingWeek' ? rec.weeks.from : 1);
  const [wTo, setWTo] = useState(rec?.kind === 'teachingWeek' ? rec.weeks.to : 16);
  const [parity, setParity] = useState<'all' | 'odd' | 'even'>(rec?.kind === 'teachingWeek' ? rec.weeks.parity : 'all');

  // 待办
  const [hasDue, setHasDue] = useState(task ? !!task.due : true);
  const [dueTime, setDueTime] = useState<string>(task?.due && !task.dueAllDay ? timeOf(task.due) : '');
  const [subs, setSubs] = useState<Subtask[]>(task?.subtasks ?? []);
  const [newSub, setNewSub] = useState('');

  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<'one' | 'all'>();

  const semesterId = settings.activeSemesterId;
  const overnight = !allDay && end <= start;
  const weekday = weekdayOf(date as LocalDate);

  const recurrence = useMemo((): Recurrence | undefined => {
    if (repeat === 'none') return undefined;
    if (repeat === 'teachingWeek') {
      if (!semesterId) return undefined;
      return { kind: 'teachingWeek', semesterId, weekday, weeks: { from: wFrom, to: wTo, parity } };
    }
    return { kind: repeat, interval: 1, ...(repeat === 'weekly' ? { byWeekday: [weekday] } : {}), ...(until ? { until: until as LocalDate } : {}) };
  }, [repeat, semesterId, weekday, wFrom, wTo, parity, until]);

  const save = async () => {
    setError(undefined);
    if (!title.trim()) return setError('先写个标题');
    setBusy(true);
    try {
      if (type === 'event') {
        const s = allDay ? at(date, '00:00') : at(date, start);
        const e = allDay ? at(addDays(date as LocalDate, 1), '00:00') : at(overnight ? addDays(date as LocalDate, 1) : date, end);
        const fields = {
          title: title.trim(),
          tag,
          allDay,
          start: s,
          end: e,
          location: location.trim() || undefined,
          recurrence,
          reminders: remindersFrom(remind),
          notes: notes.trim() || undefined,
        };
        if (ev) {
          const subtype = tag === ev.tag ? ev.subtype : EVENT_SUBTYPE[tag];
          await app.events.update(ev.id, { ...fields, subtype });
          onDone('已保存', date as LocalDate);
        } else {
          const input: EventInput = { type: 'event', subtype: EVENT_SUBTYPE[tag], ...fields };
          await app.events.create(input);
          onDone(`已添加到 ${label(date)}`, date as LocalDate);
        }
      } else {
        const due = hasDue ? at(date, dueTime || '23:59') : undefined;
        const fields = {
          title: title.trim(),
          tag,
          due,
          dueAllDay: hasDue ? !dueTime : undefined,
          reminders: remindersFrom(hasDue ? remind : -1),
          subtasks: subs.map((x, i) => ({ ...x, order: i })),
          notes: notes.trim() || undefined,
        };
        if (task) {
          const subtype = tag === task.tag ? task.subtype : TASK_SUBTYPE[tag];
          await app.tasks.update(task.id, { ...fields, subtype });
          onDone('已保存', hasDue ? (date as LocalDate) : undefined);
        } else {
          const input: TaskInput = { type: 'task', subtype: TASK_SUBTYPE[tag], status: 'todo', priority: 1, ...fields };
          await app.tasks.create(input);
          onDone(hasDue ? `已添加待办，截止 ${label(date)}` : '已添加待办', hasDue ? (date as LocalDate) : undefined);
        }
      }
    } catch (e) {
      setError(e instanceof ValidationError ? e.result.errors.join('；') : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (which: 'one' | 'all') => {
    if (confirmDel !== which) return setConfirmDel(which);
    setBusy(true);
    try {
      if (ev && which === 'one' && target.mode === 'event' && target.originDate) {
        await app.events.setOccurrenceException(ev.id, target.originDate, { cancelled: true });
        onDone(`已删除 ${label(target.originDate)} 这一次`);
      } else if (ev) {
        await app.events.remove(ev.id);
        onDone(ev.recurrence ? '已删除整个重复日程' : '已删除');
      } else if (task) {
        await app.tasks.remove(task.id);
        onDone('已删除待办');
      }
    } finally {
      setBusy(false);
    }
  };

  const addSub = () => {
    const t = newSub.trim();
    if (!t) return;
    setSubs((s) => [...s, { id: app.deps.newId() as Id, title: t, done: false, order: s.length }]);
    setNewSub('');
  };

  const heading = editing ? (type === 'event' ? '编辑日程' : '编辑待办') : '新建';
  const fromCanvas = (ev ?? task)?.source.kind === 'canvas';

  return (
    <Sheet label={heading} onClose={onClose}>
      <h3>{heading}</h3>
      <div className="sheet-sub">
        {fromCanvas ? '来自 Canvas：你改过的标题和时间，之后同步不会被覆盖' : editing && ev?.recurrence && target.mode === 'event' && target.originDate ? `这是重复日程中 ${label(target.originDate)} 的一次；修改会作用于整个系列` : '提醒会写进导出的系统日历'}
      </div>

      {!editing && (
        <section>
          <Segmented<'event' | 'task'>
            ariaLabel="类型"
            value={type}
            onChange={(v) => {
              setType(v);
              if (v === 'task' && tag === 'academic') setTag('deadline');
            }}
            options={[
              { value: 'event', label: '日程' },
              { value: 'task', label: '待办' },
            ]}
          />
        </section>
      )}

      <section>
        <input className="input field" placeholder={type === 'event' ? '比如：班会、高数课、社团活动' : '比如：交实验报告、收体测表'} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!editing} />
        <div className="chips">
          {TAGS.map((t) => (
            <button key={t} className={`chip-btn${tag === t ? ' on' : ''}`} style={{ ['--c' as string]: tagColor(t) }} onClick={() => setTag(t)}>
              <i />
              {TAG_LABEL[t]}
            </button>
          ))}
        </div>
      </section>

      {type === 'event' ? (
        <>
          <section>
            <label className="row">
              全天
              <input type="checkbox" className="switch" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
            </label>
            <label className="field-label">
              <span>{repeat !== 'none' ? '从哪天开始' : '日期'}</span>
              <input className="input field" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </label>
            {!allDay && (
              <div className="field-grid two" style={{ marginTop: 10 }}>
                <>
                  <label className="field-label">
                    <span>开始</span>
                    <input className="input field" type="time" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} />
                  </label>
                  <label className="field-label">
                    <span>结束{overnight ? '（次日）' : ''}</span>
                    <input className="input field" type="time" value={end} onChange={(e) => e.target.value && setEnd(e.target.value)} />
                  </label>
                </>
              </div>
            )}
            <input className="input field" style={{ marginTop: 10 }} placeholder="地点（可不填）" value={location} onChange={(e) => setLocation(e.target.value)} />
          </section>

          <section>
            <div className="section-title">重复</div>
            <select className="input field" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
              <option value="none">不重复</option>
              <option value="daily">每天</option>
              <option value="weekly">每周{WEEKDAY[weekday]}</option>
              {semesterId && <option value="teachingWeek">按教学周（课表）· 每{WEEKDAY[weekday]}</option>}
            </select>
            {(repeat === 'daily' || repeat === 'weekly') && (
              <label className="field-label" style={{ marginTop: 10 }}>
                <span>重复到（可不填 = 一直重复）</span>
                <input className="input field" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              </label>
            )}
            {repeat === 'teachingWeek' && (
              <div className="field-grid" style={{ marginTop: 10 }}>
                <label className="field-label">
                  <span>从第几周</span>
                  <input className="input field" type="number" inputMode="numeric" min={1} max={30} value={wFrom} onChange={(e) => setWFrom(Number(e.target.value) || 1)} />
                </label>
                <label className="field-label">
                  <span>到第几周</span>
                  <input className="input field" type="number" inputMode="numeric" min={1} max={30} value={wTo} onChange={(e) => setWTo(Number(e.target.value) || 1)} />
                </label>
                <label className="field-label">
                  <span>单双周</span>
                  <select className="input field" value={parity} onChange={(e) => setParity(e.target.value as 'all' | 'odd' | 'even')}>
                    <option value="all">每周</option>
                    <option value="odd">单周</option>
                    <option value="even">双周</option>
                  </select>
                </label>
              </div>
            )}
          </section>
        </>
      ) : (
        <section>
          <label className="row">
            有截止时间
            <input type="checkbox" className="switch" checked={hasDue} onChange={(e) => setHasDue(e.target.checked)} />
          </label>
          {hasDue && (
            <div className="field-grid two">
              <label className="field-label">
                <span>截止日期</span>
                <input className="input field" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
              </label>
              <label className="field-label">
                <span>时间（可不填）</span>
                <input className="input field" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </label>
            </div>
          )}
          <div className="section-title" style={{ marginTop: 16 }}>子任务</div>
          {subs.map((s) => (
            <div key={s.id} className="sub-edit">
              <span className={s.done ? 'done' : ''}>{s.title}</span>
              <button className="btn ghost" onClick={() => setSubs((x) => x.filter((y) => y.id !== s.id))} aria-label={`删除子任务 ${s.title}`}>
                删除
              </button>
            </div>
          ))}
          <div className="sub-add">
            <input className="input field" placeholder="加一步，比如：在群里发通知" value={newSub} onChange={(e) => setNewSub(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addSub()} />
            <button className="btn" onClick={addSub} disabled={!newSub.trim()}>添加</button>
          </div>
        </section>
      )}

      {(type === 'event' || hasDue) && (
        <section>
          <div className="section-title">提醒</div>
          <select className="input field" value={remind} onChange={(e) => setRemind(Number(e.target.value))}>
            {REMIND.map((r) => (
              <option key={r.v} value={r.v}>{r.label}</option>
            ))}
          </select>
        </section>
      )}

      <section>
        <textarea className="input" rows={2} placeholder="备注（可不填）" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </section>

      {error && <div className="status err">{error}</div>}

      <div className="actions">
        <button className="btn primary" disabled={busy} onClick={save}>{editing ? '保存' : '添加'}</button>
        {editing && ev?.recurrence && target.mode === 'event' && target.originDate && (
          <button className={`btn ghost danger${confirmDel === 'one' ? ' confirm' : ''}`} disabled={busy} onClick={() => remove('one')}>
            {confirmDel === 'one' ? '确认只删这一次' : '只删这一次'}
          </button>
        )}
        {editing && (
          <button className={`btn ghost danger${confirmDel === 'all' ? ' confirm' : ''}`} disabled={busy} onClick={() => remove('all')}>
            {confirmDel === 'all' ? '再点一次确认删除' : ev?.recurrence ? '删除整个系列' : '删除'}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function label(d: string): string {
  return `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
}
