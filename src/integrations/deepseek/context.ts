/**
 * 组装每次发给 DeepSeek 的动态上下文（PromptContext）。
 * 所有时间计算都在这里用 core/time 完成，AI 只读结果。
 */
import type { CalendarEvent, Course, Id, LocalDate, LocalDateTime, LocalTime, Semester, Settings } from '../../core/model/types';
import { freeSlots } from '../../core/time/conflicts';
import { expandAll, semesterLookup } from '../../core/time/expand';
import { toTeachingWeek } from '../../core/time/teachingWeek';
import { addDays, combine, dateOf, weekdayOf } from '../../core/time/tz';
import type { PromptContext } from './prompt';

const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日'];
const DATE_TABLE_DAYS = 14;
const MAX_BUSY = 60;
const MAX_FREE = 40;

export interface BuildContextArgs {
  now: LocalDateTime;
  settings: Pick<Settings, 'timezone' | 'ai'>;
  semesters: Semester[];
  activeSemesterId?: Id;
  events: CalendarEvent[];
  courses: Course[];
}

export function buildPromptContext(a: BuildContextArgs): PromptContext {
  const today = dateOf(a.now);
  const sem = a.semesters.find((s) => s.id === a.activeSemesterId);
  const days = Math.max(1, a.settings.ai.contextDays);

  // 1. 日期速查表：解决“下周三是几号”这类 LLM 最容易算错的问题
  const dateTable: string[] = [];
  for (let i = 0; i < DATE_TABLE_DAYS; i++) {
    const d = addDays(today, i);
    dateTable.push(describeDate(d, sem, i));
  }

  // 2. 未来 N 天已占用 + 空档
  const occs = expandAll(
    a.events,
    { start: a.now, end: combine(addDays(today, days), '00:00' as LocalTime) },
    semesterLookup(a.semesters),
  );
  const timed = occs.filter((o) => !o.allDay);
  const free = freeSlots(timed, today, addDays(today, days - 1), { notBefore: a.now, minMinutes: 30 });

  return {
    nowLocal: a.now,
    timeZone: a.settings.timezone,
    dateTable,
    currentWeekLabel: sem ? toTeachingWeek(today, sem).label : `周${WEEKDAY_CN[weekdayOf(today)]}`,
    semester: sem && { name: sem.name, totalWeeks: sem.totalWeeks },
    periods: sem?.periods,
    // 隐私开关：关闭时不发日程标题，只发空档
    busy: a.settings.ai.shareScheduleContext ? timed.slice(0, MAX_BUSY) : [],
    freeSlots: free.slice(0, MAX_FREE).map(({ start, end }) => ({ start, end })),
    courseNames: a.courses.filter((c) => !c.archived).map((c) => c.name),
  };
}

function describeDate(d: LocalDate, sem: Semester | undefined, offset: number): string {
  const rel = offset === 0 ? '（今天）' : offset === 1 ? '（明天）' : offset === 2 ? '（后天）' : '';
  const base = `${d} 周${WEEKDAY_CN[weekdayOf(d)]}${rel}`;
  if (!sem) return base;
  const pos = toTeachingWeek(d, sem);
  if (pos.week < 1 || pos.week > sem.totalWeeks) return `${base} · ${pos.label}`;
  let s = `${base} · 第${pos.week}周`;
  if (pos.isHoliday) s += ' · 停课';
  if (pos.effective) s += ` · 补第${pos.effective.week}周周${WEEKDAY_CN[pos.effective.weekday]}的课`;
  return s;
}
