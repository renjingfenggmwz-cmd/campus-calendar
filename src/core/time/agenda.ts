/**
 * 视图数据选择器：UI 只拿这里的结果去画，不自己算时间。
 * - getDayAgenda：24h 圆环
 * - getMonthMatrix：月表格
 */
import type {
  CalendarEvent,
  DayAgenda,
  DaySegment,
  Id,
  LocalDate,
  LocalDateTime,
  LocalTime,
  MonthDay,
  MonthMatrix,
  MonthWeekRow,
  Semester,
  Tag,
  Task,
} from '../model/types';
import { findOverlaps } from './conflicts';
import { expandAll, semesterLookup } from './expand';
import { toTeachingWeek } from './teachingWeek';
import { addDays, combine, dateOf, eachDay, localToMinutes, weekdayOf } from './tz';

export interface AgendaSource {
  events: CalendarEvent[];
  tasks: Task[];
  semesters: Semester[];
  activeSemesterId?: Id;
}

const MIDNIGHT = '00:00' as LocalTime;

/* ============================================================
 * 日视图（24h 圆环）
 * ============================================================ */
export function getDayAgenda(date: LocalDate, src: AgendaSource): DayAgenda {
  const dayStartDT = combine(date, MIDNIGHT);
  const dayEndDT = combine(addDays(date, 1), MIDNIGHT);
  const dayStart = localToMinutes(dayStartDT);
  const occs = expandAll(src.events, { start: dayStartDT, end: dayEndDT }, semesterLookup(src.semesters));

  const allDay = occs.filter((o) => o.allDay);
  const timedOccs = occs.filter((o) => !o.allDay);

  const raw = timedOccs.map((o) => {
    const s = localToMinutes(o.start) - dayStart;
    const e = localToMinutes(o.end) - dayStart;
    return {
      occurrence: o,
      startMinute: Math.max(0, s),
      endMinute: Math.min(1440, Math.max(e, s)), // 零时长的点事件 start == end
      continuesFromPrevDay: s < 0,
      continuesToNextDay: e > 1440,
    };
  });
  const { segments, laneCount } = assignLanes(raw);
  const sem = activeSemester(src);

  return {
    date,
    position: sem ? toTeachingWeek(date, sem) : undefined,
    segments,
    laneCount,
    dueTasks: tasksDueOn(src.tasks, date),
    allDay,
    conflicts: findOverlaps(timedOccs),
  };
}

/**
 * 区间划分（贪心）：按开始时间排，每段放进第一条“已空出来”的轨道。
 * 得到的轨道数等于最大同时重叠数，是最少的。
 */
function assignLanes(raw: Omit<DaySegment, 'lane'>[]): { segments: DaySegment[]; laneCount: number } {
  const sorted = [...raw].sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  const laneEnds: number[] = [];
  const segments = sorted.map((seg) => {
    // 点事件占 1 分钟宽度，避免与同一时刻的其它点重叠在同一轨道
    const end = Math.max(seg.endMinute, seg.startMinute + 1);
    let lane = laneEnds.findIndex((e) => e <= seg.startMinute);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    return { ...seg, lane };
  });
  return { segments, laneCount: Math.max(1, laneEnds.length) };
}

/* ============================================================
 * 月视图（表格）
 * ============================================================ */
export function getMonthMatrix(
  year: number,
  month: number,
  src: AgendaSource,
  weekStartsOn: 1 | 7 = 1,
): MonthMatrix {
  const first = `${year}-${String(month).padStart(2, '0')}-01` as LocalDate;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` as LocalDate;

  // 补齐到整周
  const lead = (weekdayOf(first) - weekStartsOn + 7) % 7;
  const gridStart = addDays(first, -lead);
  const tail = (weekStartsOn + 6 - weekdayOf(last) + 7) % 7;
  const gridEnd = addDays(last, tail);

  // 整个网格一次展开，再分桶
  const occs = expandAll(
    src.events,
    { start: combine(gridStart, MIDNIGHT), end: combine(addDays(gridEnd, 1), MIDNIGHT) },
    semesterLookup(src.semesters),
  );
  const byDate = new Map<LocalDate, MonthDay['occurrences']>();
  for (const o of occs) {
    // 跨天事件放进每一个有交集的日期；右开区间：恰好 00:00 结束的不算进当天
    const lastCovered = o.end > o.start ? dateOf(endInclusive(o.end)) : dateOf(o.start);
    for (const d of eachDay(dateOf(o.start) < gridStart ? gridStart : dateOf(o.start), lastCovered > gridEnd ? gridEnd : lastCovered)) {
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d)!.push(o);
    }
  }

  const sem = activeSemester(src);
  const rows: MonthWeekRow[] = [];
  let row: MonthDay[] = [];
  for (const d of eachDay(gridStart, gridEnd)) {
    const dayOccs = byDate.get(d) ?? [];
    const dueTasks = tasksDueOn(src.tasks, d);
    row.push({
      date: d,
      weekday: weekdayOf(d),
      inMonth: d >= first && d <= last,
      position: sem && toTeachingWeek(d, sem),
      occurrences: dayOccs,
      dueTasks,
      tagCounts: countTags(dayOccs.map((o) => o.tag).concat(dueTasks.map((t) => t.tag))),
    });
    if (row.length === 7) {
      const inTerm = row.find((x) => x.position && x.position.week >= 1 && x.position.week <= sem!.totalWeeks);
      rows.push({ teachingWeek: inTerm?.position?.week, days: row });
      row = [];
    }
  }
  return { year, month, weekStartsOn, rows };
}

/* ============================================================
 * 工具
 * ============================================================ */
function activeSemester(src: AgendaSource): Semester | undefined {
  return src.semesters.find((s) => s.id === src.activeSemesterId);
}

function tasksDueOn(tasks: Task[], date: LocalDate): Task[] {
  return tasks
    .filter((t) => !t.deletedAt && t.status !== 'cancelled' && t.due && dateOf(t.due) === date)
    .sort((a, b) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : b.priority - a.priority));
}

function countTags(tags: Tag[]): Record<Tag, number> {
  const c: Record<Tag, number> = { academic: 0, deadline: 0, monitor: 0, life: 0 };
  for (const t of tags) c[t]++;
  return c;
}

/** 右开区间的最后一分钟（'…T00:00' 结束 → 前一天 23:59） */
function endInclusive(end: LocalDateTime): LocalDateTime {
  return end.endsWith('T00:00') ? (`${addDays(dateOf(end), -1)}T23:59` as LocalDateTime) : end;
}
