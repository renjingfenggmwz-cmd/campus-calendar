/** 生成一份示例 .ics，用于在真机日历上检验显示和提醒效果：npx tsx scripts/make-sample-ics.ts */
import { writeFileSync } from 'node:fs';
import type { CalendarEvent, Id, Instant, Task } from '../src/core/model/types';
import { computeRange, semesterLookup } from '../src/core/time/expand';
import { buildIcs } from '../src/integrations/ics/export';
import { SEM } from '../tests/fixtures';

const NOW = '2026-12-07T06:00:00.000Z' as Instant;
const lookup = semesterLookup([SEM]);
const base = { source: { kind: 'manual' as const }, createdAt: NOW, updatedAt: NOW };
const mkEv = (e: Omit<CalendarEvent, 'rangeStart' | 'rangeEnd' | 'createdAt' | 'updatedAt' | 'source' | 'type'>): CalendarEvent => {
  const full = { ...base, type: 'event' as const, ...e, rangeStart: '' as never, rangeEnd: '' as never };
  return { ...full, ...computeRange(full, lookup) };
};

const events: CalendarEvent[] = [
  mkEv({ id: 'demo-math' as Id, subtype: 'class', tag: 'academic', title: '高等数学', allDay: false,
    start: '2026-09-10T08:00' as never, end: '2026-09-10T09:40' as never, location: '东中院 3-105',
    course: { teacher: '王老师', periods: [1, 2] }, reminders: [{ minutesBefore: 15, channel: 'ics' }],
    recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 4, weeks: { from: 1, to: 16, parity: 'all' } } }),
  mkEv({ id: 'demo-phys' as Id, subtype: 'class', tag: 'academic', title: '大学物理（单周）', allDay: false,
    start: '2026-09-07T14:00' as never, end: '2026-09-07T15:40' as never, location: '下院 211',
    reminders: [{ minutesBefore: 15, channel: 'ics' }],
    recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 1, weeks: { from: 1, to: 17, parity: 'odd' } } }),
  mkEv({ id: 'demo-meeting' as Id, subtype: 'meeting', tag: 'monitor', title: '班委会', allDay: false,
    start: '2026-12-10T19:00' as never, end: '2026-12-10T20:00' as never, location: '学生活动中心 203',
    reminders: [{ minutesBefore: 60, channel: 'ics' }] }),
  mkEv({ id: 'demo-exam' as Id, subtype: 'exam', tag: 'deadline', title: '高等数学期末考试', allDay: false,
    start: '2026-12-28T09:00' as never, end: '2026-12-28T11:00' as never, location: '东上院 301',
    exam: { examType: 'final', room: '东上院 301', seat: '27', bring: ['学生证', '2B铅笔', '计算器'], openBook: false },
    reminders: [{ minutesBefore: 1440, channel: 'ics' }, { minutesBefore: 60, channel: 'ics' }] }),
  mkEv({ id: 'demo-trip' as Id, subtype: 'social', tag: 'life', title: '班级团建', allDay: true,
    start: '2026-12-19T00:00' as never, end: '2026-12-21T00:00' as never, notes: '周六出发，周日回', reminders: [] }),
];

const tasks: Task[] = [
  { ...base, id: 'demo-report' as Id, type: 'task', subtype: 'assignment', tag: 'deadline', title: '物理实验报告 3',
    status: 'todo', due: '2026-12-11T23:59' as never, priority: 2, subtasks: [],
    reminders: [{ minutesBefore: 1440, channel: 'ics' }, { minutesBefore: 120, channel: 'ics' }] },
  { ...base, id: 'demo-duty' as Id, type: 'task', subtype: 'monitorDuty', tag: 'monitor', title: '统计寒假离校名单',
    status: 'todo', due: '2026-12-11T17:00' as never, priority: 2,
    subtasks: [
      { id: 'a' as Id, title: '在班群发布填表通知', done: false, due: '2026-12-08T12:00' as never, order: 0 },
      { id: 'b' as Id, title: '提醒未填同学', done: false, due: '2026-12-09T20:00' as never, order: 1 },
      { id: 'c' as Id, title: '汇总核对名单', done: false, due: '2026-12-11T12:00' as never, order: 2 },
      { id: 'd' as Id, title: '提交给辅导员', done: false, due: '2026-12-11T17:00' as never, order: 3 },
    ],
    reminders: [{ minutesBefore: 60, channel: 'ics' }] },
  { ...base, id: 'demo-notes' as Id, type: 'task', subtype: 'assignment', tag: 'deadline', title: '读书笔记（只有日期）',
    status: 'todo', due: '2026-12-14T23:59' as never, dueAllDay: true, priority: 1, subtasks: [],
    reminders: [{ minutesBefore: 1440, channel: 'ics' }] },
];

const r = buildIcs({ events, tasks, semesters: [SEM] }, {
  from: '2026-12-07' as never, to: '2026-12-31' as never, timeZone: 'Asia/Shanghai', now: NOW, calendarName: '校园日历（示例）',
});
writeFileSync('samples/示例-校园日历.ics', r.content);
console.log(r.stats);
