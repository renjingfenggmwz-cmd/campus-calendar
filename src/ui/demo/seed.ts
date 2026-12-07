/**
 * 演示数据：首次打开时写入浏览器本地库，全部通过真实的服务层写入。
 * 日期都相对“今天”计算，任何一天打开都能看到完整效果（今天固定是第 14 周）。
 */
import type { Draft, DraftItem, EventInput, Id, LocalDate, LocalDateTime, LocalTime, Semester, TaskInput } from '../../core/model/types';
import { validateInput } from '../../core/model/validate';
import { findDraftConflicts } from '../../integrations/deepseek/pipeline';
import { addDays, combine, dateOf, instantToLocal, mondayOf } from '../../core/time/tz';
import type { Services } from '../../services';

const T = (s: string) => s as LocalTime;
const at = (d: LocalDate, t: string) => combine(d, T(t));

export async function seedDemo(app: Services): Promise<boolean> {
  if ((await app.semesters.list()).length > 0) return false;

  const s = await app.settings.get();
  const today = dateOf(instantToLocal(app.deps.clock.now(), s.timezone));
  const monday = mondayOf(today);
  const day = (offset: number) => addDays(monday, offset); // 本周一 + offset

  const semId = 'demo-semester' as Id;
  const sem: Semester = {
    id: semId,
    name: '2026-2027 学年 秋季学期',
    week1Monday: addDays(monday, -13 * 7),
    totalWeeks: 18,
    periods: [
      ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
      ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
      ['18:30', '19:15'], ['19:25', '20:10'],
    ].map(([a, b], i) => ({ period: i + 1, start: T(a), end: T(b) })),
    overrides: [{ kind: 'holiday', date: '2027-01-01' as LocalDate, label: '元旦' }],
  };
  await app.semesters.save(sem, { makeActive: true });

  const course = (title: string, weekday: 1 | 2 | 3 | 4 | 5, periods: number[], location: string, teacher: string, parity: 'all' | 'odd' | 'even' = 'all'): EventInput => ({
    type: 'event', subtype: 'class', tag: 'academic', title, allDay: false, location,
    start: at(today, '00:00'), end: at(today, '01:00'),
    recurrence: { kind: 'teachingWeek', semesterId: semId, weekday, weeks: { from: 1, to: 16, parity } },
    course: { teacher, periods }, reminders: [{ minutesBefore: 15, channel: 'local' }],
  });
  for (const c of [
    course('高等数学', 1, [1, 2], '东中院 3-105', '王老师'),
    course('高等数学', 4, [1, 2], '东中院 3-105', '王老师'),
    course('大学物理', 2, [3, 4], '下院 211', '李老师'),
    course('线性代数', 3, [5, 6], '东上院 402', '陈老师'),
    course('大学英语', 5, [1, 2], '外语楼 305', 'Ms. Zhou'),
    course('物理实验', 3, [9, 10], '物理实验中心', '张老师', 'even'),
  ]) await app.events.create(c);

  const ev = (e: Partial<EventInput> & Pick<EventInput, 'title' | 'start' | 'end' | 'tag' | 'subtype'>): EventInput => ({
    type: 'event', allDay: false, reminders: [], ...e,
  });
  // 作息：日计划圆环的“底色”
  await app.events.create(ev({ title: '睡眠', subtype: 'routine', tag: 'life', start: at(day(-7), '23:30'), end: at(day(-6), '07:30'), recurrence: { kind: 'daily', interval: 1 } }));
  await app.events.create(ev({ title: '午休', subtype: 'routine', tag: 'life', start: at(day(-7), '12:30'), end: at(day(-7), '13:30'), recurrence: { kind: 'daily', interval: 1 } }));
  await app.events.create(ev({ title: '健身', subtype: 'routine', tag: 'life', location: '南体', start: at(day(-6), '17:50'), end: at(day(-6), '18:50'), recurrence: { kind: 'weekly', interval: 1, byWeekday: [2, 4] } }));

  // 班务、生活、考试
  await app.events.create(ev({ title: '学院讲座', subtype: 'meeting', tag: 'monitor', location: '图书馆报告厅', start: at(today, '08:30'), end: at(today, '09:30'), notes: '班长需组织签到' }));
  await app.events.create(ev({ title: '班委会', subtype: 'meeting', tag: 'monitor', location: '学生活动中心 203', start: at(day(3), '19:00'), end: at(day(3), '20:00'), reminders: [{ minutesBefore: 60, channel: 'ics' }] }));
  await app.events.create(ev({ title: '宿舍约饭', subtype: 'social', tag: 'life', location: '一餐二楼', start: at(day(5), '18:00'), end: at(day(5), '19:30') }));
  await app.events.create(ev({ title: '班级团建', subtype: 'social', tag: 'life', allDay: true, start: at(day(12), '00:00'), end: at(day(14), '00:00'), notes: '周六出发，周日回' }));
  await app.events.create(ev({
    title: '高等数学期末考试', subtype: 'exam', tag: 'deadline', location: '东上院 301',
    start: at(day(21), '09:00'), end: at(day(21), '11:00'),
    exam: { examType: 'final', room: '东上院 301', seat: '27', bring: ['学生证', '2B铅笔'], openBook: false },
    reminders: [{ minutesBefore: 1440, channel: 'ics' }, { minutesBefore: 60, channel: 'ics' }],
  }));

  const task = (t: Partial<TaskInput> & Pick<TaskInput, 'title' | 'tag' | 'subtype'>): TaskInput => ({
    type: 'task', status: 'todo', priority: 1, subtasks: [], reminders: [{ minutesBefore: 1440, channel: 'ics' }], ...t,
  });
  const report = await app.tasks.create(task({ title: '物理实验报告 3', tag: 'deadline', subtype: 'assignment', due: at(day(2), '23:59'), priority: 2 }));
  await app.tasks.planBlock(report.id, at(today, '19:30'), at(today, '21:30'));
  await app.tasks.create(task({ title: '线性代数习题 6', tag: 'deadline', subtype: 'assignment', due: at(today, '23:59') }));
  await app.tasks.create(task({ title: '大学英语读书笔记', tag: 'deadline', subtype: 'assignment', due: at(day(6), '23:59'), dueAllDay: true }));
  await app.tasks.create(task({
    title: '统计寒假离校名单', tag: 'monitor', subtype: 'monitorDuty', status: 'doing', due: at(day(4), '17:00'), priority: 2,
    subtasks: [
      { id: 'st1' as Id, title: '在班群发布填表通知', done: true, due: at(today, '12:00'), order: 0 },
      { id: 'st2' as Id, title: '提醒未填同学', done: false, due: at(day(2), '20:00'), order: 1 },
      { id: 'st3' as Id, title: '汇总核对名单', done: false, due: at(day(4), '12:00'), order: 2 },
      { id: 'st4' as Id, title: '提交给辅导员', done: false, due: at(day(4), '17:00'), order: 3 },
    ],
  }));
  await app.tasks.create(task({ title: '给爸妈打电话', tag: 'life', subtype: 'personal', reminders: [] }));

  await seedDraft(app, day);
  return true;
}

/** 一份“AI 已解析、等你确认”的草稿：演示待确认区（不调用真实 AI） */
async function seedDraft(app: Services, day: (n: number) => LocalDate) {
  const newId = app.deps.newId;
  const meeting: EventInput = {
    type: 'event', subtype: 'meeting', tag: 'monitor', title: '辅导员约谈班长', allDay: false,
    start: at(day(1), '10:30'), end: at(day(1), '11:30'), location: '辅导员办公室', reminders: [],
  };
  const duty: TaskInput = {
    type: 'task', subtype: 'monitorDuty', tag: 'monitor', title: '收集奖学金申请材料', status: 'todo',
    due: at(day(9), '17:00'), priority: 2, reminders: [{ minutesBefore: 1440, channel: 'ics' }],
    subtasks: [
      { id: newId(), title: '转发申请通知和表格', done: false, due: at(day(1), '20:00'), order: 0 },
      { id: newId(), title: '答疑并提醒截止时间', done: false, due: at(day(6), '20:00'), order: 1 },
      { id: newId(), title: '收齐材料并初审', done: false, due: at(day(8), '22:00'), order: 2 },
      { id: newId(), title: '交到学院学工办', done: false, due: at(day(9), '17:00'), order: 3 },
    ],
  };
  const items: DraftItem[] = [
    {
      id: newId(), proposed: meeting, confidence: 0.86, decision: 'pending',
      evidence: '明天上午十点半来我办公室一趟，聊一下班级评优的事',
      assumptions: ['没说结束时间，按 1 小时估计'], validation: validateInput(meeting),
      conflicts: await findDraftConflicts(meeting, app.events.occurrencesBetween),
      alternatives: [{ start: at(day(1), '14:00') as LocalDateTime, end: at(day(1), '15:00') as LocalDateTime, reason: '避开大学物理课' }],
    },
    {
      id: newId(), proposed: duty, confidence: 0.92, decision: 'pending',
      evidence: '请各班班长于下周三下午五点前收齐奖学金申请材料交学工办',
      assumptions: [], validation: validateInput(duty), conflicts: [],
    },
  ];
  const draft: Draft = {
    id: newId(), createdAt: app.deps.clock.now(),
    input: { kind: 'wechat', raw: '【辅导员】明天上午十点半来我办公室一趟，聊一下班级评优的事。另：请各班班长于下周三下午五点前收齐奖学金申请材料交学工办。' },
    status: 'pending', items, questions: ['约谈地点是辅导员办公室吗？'], summary: '识别到 1 个约谈和 1 项班务',
    meta: { model: 'deepseek-chat（演示）', promptVersion: 1, latencyMs: 0 },
  };
  await app.deps.db.drafts.put(draft);
}
