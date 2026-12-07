/**
 * 重复规则展开：CalendarEvent（可能带 recurrence）→ 时间窗内的 Occurrence[]。
 *
 * 约定：
 * - 时间窗是右开区间 [start, end)；返回所有与窗口有交集的发生（含跨午夜从前一天延续进来的）。
 * - 零时长事件（start == end，如 Canvas 的“时间点”）视为一个点，落在窗口内即返回。
 * - teachingWeek 规则受校历影响：停课日跳过；调休补课日按 followsDate 的“周次+星期”判断。
 *   注意：补课日不会自动让 followsDate 停课，校历里应同时把 followsDate 标为 holiday（中国调休通常本就如此）。
 * - daily / weekly 规则不受校历影响（作息、健身等）。
 * - exceptions 以“原始日期”为 key：可取消某一次，或改时间/地点；改到窗口外的会被正确过滤，
 *   从窗口外改进窗口内的也会被找回。
 */
import type {
  CalendarEvent,
  Id,
  LocalDate,
  LocalDateTime,
  Occurrence,
  Recurrence,
  Semester,
} from '../model/types';
import { weekMatches, toTeachingWeek } from './teachingWeek';
import { addDays, combine, dateOf, diffDays, eachDay, localToMinutes, minutesToLocal, mondayOf, timeOf, weekdayOf } from './tz';

export interface TimeWindow {
  start: LocalDateTime;
  end: LocalDateTime;
}

export type SemesterLookup = (id: Id) => Semester | undefined;

export function semesterLookup(semesters: Semester[]): SemesterLookup {
  const m = new Map(semesters.map((s) => [s.id, s]));
  return (id) => m.get(id);
}

/** 防御：异常数据（比如 until 写成 2099 年又不加窗口）时的上限 */
const MAX_PER_EVENT = 2000;

export function expandEvent(ev: CalendarEvent, win: TimeWindow, getSemester: SemesterLookup): Occurrence[] {
  if (ev.deletedAt) return [];

  const duration = Math.max(0, localToMinutes(ev.end) - localToMinutes(ev.start));
  const startTime = timeOf(ev.start);
  const baseDate = dateOf(ev.start);
  const winS = localToMinutes(win.start);
  const winE = localToMinutes(win.end);
  const rule = ev.recurrence;

  // 1. 候选原始日期：窗口覆盖的日期，向前多看“事件跨越的天数”，以捕获跨午夜延续进来的
  const candidates = new Set<LocalDate>();
  if (!rule) {
    candidates.add(baseDate);
  } else {
    const spanDays = Math.ceil(duration / 1440);
    const from = addDays(dateOf(win.start), -spanDays);
    const to = dateOf(win.end);
    for (const d of eachDay(from, to)) candidates.add(d);
    // 被例外挪进窗口的那几次
    for (const [d, exc] of Object.entries(ev.exceptions ?? {})) {
      if (!exc.cancelled && (exc.start || exc.end)) candidates.add(d as LocalDate);
    }
  }

  const matcher: (d: LocalDate) => MatchResult = rule ? makeMatcher(rule, baseDate, getSemester) : () => ({ ok: true });
  const out: Occurrence[] = [];

  for (const d of [...candidates].sort()) {
    const m = matcher(d);
    if (!m.ok) continue;

    const exc = ev.exceptions?.[d];
    if (exc?.cancelled) continue;

    // 只改了开始时间的例外，保持原时长平移
    const start: LocalDateTime = exc?.start ?? (rule ? combine(d, startTime) : ev.start);
    const end: LocalDateTime = exc?.end ?? minutesToLocal(localToMinutes(start) + duration);

    const s = localToMinutes(start);
    const e = localToMinutes(end);
    const hit = e > s ? s < winE && e > winS : s >= winS && s < winE;
    if (!hit) continue;

    out.push({
      eventId: ev.id,
      originDate: d,
      start,
      end,
      allDay: ev.allDay,
      title: ev.title,
      tag: ev.tag,
      subtype: ev.subtype,
      location: exc?.location ?? ev.location,
      week: m.week,
      modified: exc ? true : undefined,
    });
    if (out.length >= MAX_PER_EVENT) break;
  }
  return out;
}

/** 展开多个事件，按开始时间排序（同开始按结束时间） */
export function expandAll(events: CalendarEvent[], win: TimeWindow, getSemester: SemesterLookup): Occurrence[] {
  const from = dateOf(win.start);
  const to = dateOf(win.end);
  const out: Occurrence[] = [];
  for (const ev of events) {
    // 用冗余索引字段粗筛（数据库层用同样条件查询；computeRange 已把例外改期的日期算进范围）
    if (ev.rangeEnd < addDays(from, -1) || ev.rangeStart > to) continue;
    out.push(...expandEvent(ev, win, getSemester));
  }
  return out.sort(compareOccurrence);
}

export function compareOccurrence(a: Occurrence, b: Occurrence): number {
  return a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0;
}

/**
 * 计算系列的 rangeStart / rangeEnd（写库时调用）。
 * 无法确定结束的（daily/weekly 且无 until/count）用 '9999-12-31'。
 */
export function computeRange(
  ev: Pick<CalendarEvent, 'start' | 'end' | 'recurrence' | 'exceptions'>,
  getSemester: SemesterLookup,
): { rangeStart: LocalDate; rangeEnd: LocalDate } {
  let { rangeStart, rangeEnd } = baseRange(ev, getSemester);
  // 被例外改期到范围外的那几次，也要能被数据库的范围查询找到
  for (const exc of Object.values(ev.exceptions ?? {})) {
    if (exc.cancelled) continue;
    for (const dt of [exc.start, exc.end]) {
      if (!dt) continue;
      const d = dateOf(dt);
      if (d < rangeStart) rangeStart = d;
      if (d > rangeEnd) rangeEnd = d;
    }
  }
  return { rangeStart, rangeEnd };
}

function baseRange(ev: Pick<CalendarEvent, 'start' | 'end' | 'recurrence'>, getSemester: SemesterLookup): {
  rangeStart: LocalDate;
  rangeEnd: LocalDate;
} {
  const r = ev.recurrence;
  // 单次发生跨越的日历天数（08:00–09:40 为 0；23:30–次日 07:30 为 1）
  const durDays = Math.max(0, diffDays(dateOf(ev.end), dateOf(ev.start)));
  if (!r) return { rangeStart: dateOf(ev.start), rangeEnd: dateOf(ev.end) };

  if (r.kind === 'teachingWeek') {
    const sem = getSemester(r.semesterId);
    if (!sem) return { rangeStart: dateOf(ev.start), rangeEnd: dateOf(ev.start) };
    const weeks = [r.weeks.from, r.weeks.to, ...(r.weeks.include ?? [])];
    const minW = Math.min(...weeks);
    const maxW = Math.max(...weeks);
    let rangeStart = addDays(sem.week1Monday, (minW - 1) * 7);
    let rangeEnd = addDays(sem.week1Monday, maxW * 7 - 1 + durDays);
    // 调休补课日可能落在范围外（极少见），一并纳入
    for (const o of sem.overrides) {
      if (o.kind !== 'makeup') continue;
      if (o.date < rangeStart) rangeStart = o.date;
      if (o.date > rangeEnd) rangeEnd = o.date;
    }
    return { rangeStart, rangeEnd };
  }

  const rangeStart = dateOf(ev.start);
  if (r.until) return { rangeStart, rangeEnd: addDays(r.until, durDays) };
  if (r.count) {
    const days = r.kind === 'daily' ? (r.count - 1) * r.interval : Math.ceil(r.count / (r.byWeekday?.length || 1)) * 7 * r.interval;
    return { rangeStart, rangeEnd: addDays(rangeStart, days + durDays) };
  }
  return { rangeStart, rangeEnd: '9999-12-31' as LocalDate };
}

/* ============================================================
 * 规则匹配
 * ============================================================ */

type MatchResult = { ok: false } | { ok: true; week?: number };

function makeMatcher(rule: Recurrence, baseDate: LocalDate, getSemester: SemesterLookup): (d: LocalDate) => MatchResult {
  if (rule.kind === 'teachingWeek') {
    const sem = getSemester(rule.semesterId);
    if (!sem) return () => ({ ok: false });
    return (d) => {
      const pos = toTeachingWeek(d, sem);
      if (pos.isHoliday) return { ok: false };
      const eff = pos.effective ?? { week: pos.week, weekday: pos.weekday };
      if (eff.weekday !== rule.weekday || !weekMatches(eff.week, rule.weeks)) return { ok: false };
      return { ok: true, week: pos.week };
    };
  }

  const interval = Math.max(1, rule.interval);

  if (rule.kind === 'daily') {
    return (d) => {
      const diff = diffDays(d, baseDate);
      if (diff < 0 || diff % interval !== 0) return { ok: false };
      if (rule.until && d > rule.until) return { ok: false };
      if (rule.count && diff / interval >= rule.count) return { ok: false };
      return { ok: true };
    };
  }

  // weekly
  const days = [...new Set(rule.byWeekday?.length ? rule.byWeekday : [weekdayOf(baseDate)])].sort((a, b) => a - b);
  const baseMonday = mondayOf(baseDate);
  const baseWd = weekdayOf(baseDate);
  const skippedInBaseWeek = days.filter((w) => w < baseWd).length;
  return (d) => {
    if (d < baseDate) return { ok: false };
    const wd = weekdayOf(d);
    if (!days.includes(wd)) return { ok: false };
    const weekIdx = diffDays(mondayOf(d), baseMonday) / 7;
    if (weekIdx % interval !== 0) return { ok: false };
    if (rule.until && d > rule.until) return { ok: false };
    if (rule.count) {
      // 该次是第几次（从 0 起）
      const ordinal = (weekIdx / interval) * days.length - skippedInBaseWeek + days.filter((w) => w < wd).length;
      if (ordinal >= rule.count) return { ok: false };
    }
    return { ok: true };
  };
}
