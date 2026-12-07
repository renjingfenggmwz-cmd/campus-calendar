/**
 * 日程服务：写入时完成所有“派生字段”的计算，读取时给 UI 现成的视图数据。
 * - 按节次表把“第 1–2 节”换算成具体时刻
 * - 计算 rangeStart / rangeEnd 索引字段
 * - Canvas 条目被用户手动改时自动 pin 字段
 * - 删除一律软删除
 */
import type {
  CalendarEvent,
  DayAgenda,
  EventInput,
  Id,
  LocalDate,
  LocalDateTime,
  LocalTime,
  MonthMatrix,
  Occurrence,
  OccurrenceException,
  Semester,
  Source,
} from '../core/model/types';
import { ValidationError, validateInput } from '../core/model/validate';
import { getDayAgenda, getMonthMatrix } from '../core/time/agenda';
import { computeRange, expandAll, semesterLookup } from '../core/time/expand';
import { addDays, combine, dateOf, localToMinutes } from '../core/time/tz';
import { eventsTouching, tasksDueBetween } from '../data/queries';
import { NotFoundError, pinChangedFields, type ServiceDeps } from './deps';
import type { SettingsService } from './settings';

export function createEventService(deps: ServiceDeps, settings: SettingsService) {
  const { db, clock, newId } = deps;

  /** 写入前统一处理：节次换算 → 校验 → 计算索引范围 */
  async function derive(input: EventInput): Promise<{ input: EventInput; range: { rangeStart: LocalDate; rangeEnd: LocalDate } }> {
    const semesters = await db.semesters.toArray();
    const s = await settings.get();
    const fixed = applyPeriods(input, semesters, s.activeSemesterId);
    const v = validateInput(fixed);
    if (v.errors.length) throw new ValidationError(v);
    return { input: fixed, range: computeRange(fixed, semesterLookup(semesters)) };
  }

  async function create(input: EventInput, source: Source = { kind: 'manual' }): Promise<CalendarEvent> {
    return db.transaction('rw', [db.events, db.semesters, db.settings], async () => {
      const { input: fixed, range } = await derive(input);
      const now = clock.now();
      const ev: CalendarEvent = {
        ...fixed,
        ...range,
        id: newId(),
        source,
        externalKey: source.kind === 'canvas' ? source.externalKey : undefined,
        createdAt: now,
        updatedAt: now,
      };
      await db.events.add(ev);
      return ev;
    });
  }

  async function update(id: Id, patch: Partial<EventInput>): Promise<CalendarEvent> {
    return db.transaction('rw', [db.events, db.semesters, db.settings], async () => {
      const old = await mustGet(id);
      const { input: fixed, range } = await derive({ ...stripMeta(old), ...patch });
      const next: CalendarEvent = {
        ...old,
        ...fixed,
        ...range,
        pinnedFields: pinChangedFields(old, patch as Partial<CalendarEvent>),
        updatedAt: clock.now(),
      };
      await db.events.put(next);
      return next;
    });
  }

  /** 单次例外：exc = null 表示撤销该次的例外 */
  async function setOccurrenceException(id: Id, originDate: LocalDate, exc: OccurrenceException | null): Promise<CalendarEvent> {
    return db.transaction('rw', [db.events, db.semesters, db.settings], async () => {
      const old = await mustGet(id);
      if (!old.recurrence) throw new Error('非重复日程请直接修改本身');
      const exceptions = { ...old.exceptions };
      if (exc) exceptions[originDate] = exc;
      else delete exceptions[originDate];
      const semesters = await db.semesters.toArray();
      const next = { ...old, exceptions, updatedAt: clock.now() };
      Object.assign(next, computeRange(next, semesterLookup(semesters)));
      await db.events.put(next);
      return next;
    });
  }

  async function remove(id: Id): Promise<void> {
    const old = await mustGet(id);
    await db.events.put({ ...old, deletedAt: clock.now(), updatedAt: clock.now() });
  }

  async function restore(id: Id): Promise<void> {
    const old = await mustGet(id);
    const { deletedAt: _drop, ...rest } = old;
    await db.events.put({ ...rest, updatedAt: clock.now() });
  }

  async function mustGet(id: Id): Promise<CalendarEvent> {
    const ev = await db.events.get(id);
    if (!ev) throw new NotFoundError('日程', id);
    return ev;
  }

  /* ---------------- 读取：视图数据 ---------------- */

  async function occurrencesBetween(from: LocalDateTime, to: LocalDateTime): Promise<Occurrence[]> {
    const [events, semesters] = await Promise.all([eventsTouching(db, dateOf(from), dateOf(to)), db.semesters.toArray()]);
    return expandAll(events, { start: from, end: to }, semesterLookup(semesters));
  }

  async function dayAgenda(date: LocalDate): Promise<DayAgenda> {
    const [events, tasks, semesters, s] = await Promise.all([
      eventsTouching(db, date, date),
      tasksDueBetween(db, date, date),
      db.semesters.toArray(),
      settings.get(),
    ]);
    return getDayAgenda(date, { events, tasks, semesters, activeSemesterId: s.activeSemesterId });
  }

  async function monthMatrix(year: number, month: number): Promise<MonthMatrix> {
    const s = await settings.get();
    // 网格最多从上月 6 天前开始、到下月 6 天后结束
    const first = `${year}-${String(month).padStart(2, '0')}-01` as LocalDate;
    const from = addDays(first, -7);
    const to = addDays(first, 31 + 7);
    const [events, tasks, semesters] = await Promise.all([
      eventsTouching(db, from, to),
      tasksDueBetween(db, from, to),
      db.semesters.toArray(),
    ]);
    return getMonthMatrix(year, month, { events, tasks, semesters, activeSemesterId: s.activeSemesterId }, s.weekStartsOn);
  }

  return { create, update, setOccurrenceException, remove, restore, get: (id: Id) => db.events.get(id), occurrencesBetween, dayAgenda, monthMatrix };
}

export type EventService = ReturnType<typeof createEventService>;

/* ============================================================
 * 纯函数
 * ============================================================ */

/** 去掉实体上的系统字段，得到可再次校验的 EventInput */
function stripMeta(ev: CalendarEvent): EventInput {
  const { id: _i, createdAt: _c, updatedAt: _u, deletedAt: _d, rangeStart: _rs, rangeEnd: _re, source: _s, externalKey: _k, pinnedFields: _p, ...input } = ev;
  return input;
}

/**
 * 节次换算：有 course.periods 时，按节次表重算 start/end。
 * 按教学周重复的课，start 日期对齐到“第 from 周的那个星期几”，保证首个日期就是真实首课。
 */
export function applyPeriods(input: EventInput, semesters: Semester[], activeSemesterId?: Id): EventInput {
  const periods = input.course?.periods;
  if (!periods?.length) return input;
  const r = input.recurrence;
  const sem = semesters.find((s) => s.id === (r?.kind === 'teachingWeek' ? r.semesterId : activeSemesterId));
  if (!sem) return input;

  const slots = sem.periods.filter((p) => periods.includes(p.period));
  if (slots.length !== new Set(periods).size) return input; // 节次表里找不到，保持原样交给校验
  const startTime = slots.reduce((m, p) => (p.start < m ? p.start : m), slots[0].start) as LocalTime;
  const endTime = slots.reduce((m, p) => (p.end > m ? p.end : m), slots[0].end) as LocalTime;

  const baseDate =
    r?.kind === 'teachingWeek' ? addDays(sem.week1Monday, (r.weeks.from - 1) * 7 + r.weekday - 1) : dateOf(input.start);
  const start = combine(baseDate, startTime);
  const end = combine(baseDate, endTime);
  // 防御：节次表写反了（结束早于开始）时不改动
  if (localToMinutes(end) <= localToMinutes(start)) return input;
  return { ...input, start, end };
}
