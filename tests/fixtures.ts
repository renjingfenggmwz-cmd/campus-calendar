import type {
  CalendarEvent,
  Id,
  Instant,
  LocalDate,
  LocalDateTime,
  Semester,
  Task,
} from '../src/core/model/types';
import { computeRange, semesterLookup } from '../src/core/time/expand';

export const D = (s: string) => s as LocalDate;
export const DT = (s: string) => s as LocalDateTime;
export const NOW = '2026-12-07T06:00:00.000Z' as Instant;

/**
 * 2026 秋季学期：9/7 为第 1 周周一，共 18 周。
 * 国庆 10/1–10/8 停课，10/10（周六）补 10/8（第 5 周周四）的课。
 */
export const SEM: Semester = {
  id: 'sem1' as Id,
  name: '2026-2027 秋季学期',
  week1Monday: D('2026-09-07'),
  totalWeeks: 18,
  periods: [
    { period: 1, start: '08:00' as never, end: '08:45' as never },
    { period: 2, start: '08:55' as never, end: '09:40' as never },
  ],
  overrides: [
    ...['01', '02', '03', '04', '05', '06', '07', '08'].map((d) => ({
      kind: 'holiday' as const,
      date: D(`2026-10-${d}`),
      label: '国庆',
    })),
    { kind: 'makeup', date: D('2026-10-10'), followsDate: D('2026-10-08') },
  ],
};
export const lookup = semesterLookup([SEM]);

let seq = 0;
export function ev(p: Partial<CalendarEvent> & Pick<CalendarEvent, 'start' | 'end'>): CalendarEvent {
  const base: CalendarEvent = {
    id: `ev${++seq}` as Id,
    type: 'event',
    subtype: 'other',
    title: p.title ?? `事件${seq}`,
    tag: 'life',
    allDay: false,
    source: { kind: 'manual' },
    reminders: [],
    createdAt: NOW,
    updatedAt: NOW,
    rangeStart: D('1970-01-01'),
    rangeEnd: D('1970-01-01'),
    ...p,
  };
  return { ...base, ...computeRange(base, lookup) };
}

export function task(p: Partial<Task>): Task {
  return {
    id: `t${++seq}` as Id,
    type: 'task',
    subtype: 'assignment',
    title: `任务${seq}`,
    tag: 'deadline',
    status: 'todo',
    priority: 1,
    subtasks: [],
    source: { kind: 'manual' },
    reminders: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...p,
  };
}

/** 周四 1–2 节的课，第 1–16 周 */
export const thursdayClass = () =>
  ev({
    title: '高等数学',
    subtype: 'class',
    tag: 'academic',
    start: DT('2026-09-10T08:00'),
    end: DT('2026-09-10T09:40'),
    recurrence: {
      kind: 'teachingWeek',
      semesterId: SEM.id,
      weekday: 4,
      weeks: { from: 1, to: 16, parity: 'all' },
    },
  });
