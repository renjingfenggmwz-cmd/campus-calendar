import 'fake-indexeddb/auto';
import ICAL from 'ical.js';
import { describe, expect, it } from 'vitest';
import type { CalendarEvent, Id, Instant, Task } from '../src/core/model/types';
import { localToInstant } from '../src/core/time/tz';
import { AppDB } from '../src/data/db';
import { createSecretStore } from '../src/data/secrets';
import { buildIcs, escapeText, fold, icsDuration, type IcsOptions } from '../src/integrations/ics/export';
import { createServices } from '../src/services';
import { D, DT, NOW, SEM, ev, task, thursdayClass } from './fixtures';

/* ---------- 用独立的 ICS 解析器（Mozilla ical.js）读回我们的输出 ---------- */
function parse(text: string) {
  const comp = new ICAL.Component(ICAL.parse(text));
  return comp.getAllSubcomponents('vevent').map((c) => {
    const e = new ICAL.Event(c);
    return {
      uid: e.uid,
      summary: e.summary,
      location: e.location,
      description: e.description,
      allDay: e.startDate.isDate,
      start: e.startDate.isDate ? e.startDate.toString() : e.startDate.toJSDate().toISOString(),
      end: e.endDate.isDate ? e.endDate.toString() : e.endDate.toJSDate().toISOString(),
      triggers: c.getAllSubcomponents('valarm').map((a) => String(a.getFirstPropertyValue('trigger'))),
    };
  });
}

const OPTS: IcsOptions = { from: D('2026-10-01'), to: D('2026-12-31'), timeZone: 'Asia/Shanghai', now: NOW };
const run = (input: { events?: CalendarEvent[]; tasks?: Task[] }, opts: Partial<IcsOptions> = {}) => {
  const r = buildIcs({ events: input.events ?? [], tasks: input.tasks ?? [], semesters: [SEM] }, { ...OPTS, ...opts });
  return { ...r, parsed: parse(r.content) };
};

describe('本地时间 → UTC', () => {
  it('北京时间固定 +8', () => {
    expect(localToInstant(DT('2026-12-10T08:00'), 'Asia/Shanghai')).toBe('2026-12-10T00:00:00.000Z');
    expect(localToInstant(DT('2026-12-10T03:00'), 'Asia/Shanghai')).toBe('2026-12-09T19:00:00.000Z');
  });
  it('有夏令时的时区（留学/交换生）', () => {
    expect(localToInstant(DT('2026-07-01T09:00'), 'America/New_York')).toBe('2026-07-01T13:00:00.000Z');
    expect(localToInstant(DT('2026-12-01T09:00'), 'America/New_York')).toBe('2026-12-01T14:00:00.000Z');
  });
});

describe('RFC 5545 基础', () => {
  it('转义', () => {
    expect(escapeText('a,b;c\\d\n第二行')).toBe('a\\,b\\;c\\\\d\\n第二行');
  });

  it('折行按字节计、不拆汉字和 emoji，展开后与原文一致', () => {
    const line = `DESCRIPTION:${'期末考试请携带学生证和2B铅笔📝'.repeat(6)}`;
    const folded = fold(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(folded).not.toContain('�');
  });

  it('时长格式', () => {
    expect([icsDuration(-1440), icsDuration(-120), icsDuration(-15), icsDuration(1319), icsDuration(0)]).toEqual([
      '-P1D', '-PT2H', '-PT15M', 'PT1319M', 'PT0M',
    ]);
  });
});

describe('日程导出', () => {
  it('课表逐次展开：停课跳过、补课日在内；时间是正确的 UTC；整份文件能被解析', () => {
    const { content, parsed, stats } = run({ events: [thursdayClass()] }, { to: D('2026-10-31') });
    expect(content.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(content.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(content.split('\r\n').every((l) => !l.includes('\n'))).toBe(true);
    expect(parsed.map((e) => e.start)).toEqual([
      '2026-10-10T00:00:00.000Z', // 调休补课（周六）
      '2026-10-15T00:00:00.000Z',
      '2026-10-22T00:00:00.000Z',
      '2026-10-29T00:00:00.000Z',
    ]);
    expect(parsed[0].end).toBe('2026-10-10T01:40:00.000Z');
    expect(parsed[0].description).toContain('第 5 周');
    expect(stats.events).toBe(4);
  });

  it('UID 稳定：重新导出同一次课 UID 不变，且全部唯一', () => {
    const cls = thursdayClass();
    const a = run({ events: [cls] }).parsed.map((e) => e.uid);
    const b = run({ events: [cls] }, { now: '2026-12-20T00:00:00.000Z' as Instant }).parsed.map((e) => e.uid);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
    expect(a[0]).toBe(`${cls.id}-2026-10-10@campus-planner`);
  });

  it('单次改期：UID 仍用原始日期，时间用改后的', () => {
    const cls = { ...thursdayClass(), exceptions: { '2026-10-15': { start: DT('2026-10-16T19:00'), location: '线上' } } };
    const p = run({ events: [cls] }, { to: D('2026-10-20') }).parsed;
    const moved = p.find((e) => e.uid.includes('2026-10-15'))!;
    expect(moved).toMatchObject({ start: '2026-10-16T11:00:00.000Z', location: '线上' });
    expect(moved.description).toContain('本次有调整');
  });

  it('考试：描述里有考场、座位号、携带物品；逗号分号被正确转义并还原', () => {
    const exam = ev({
      title: '高等数学期末考试', subtype: 'exam', tag: 'deadline',
      start: DT('2026-12-28T09:00'), end: DT('2026-12-28T11:00'), location: '东上院 301',
      exam: { examType: 'final', room: '东上院 301', seat: '27', bring: ['学生证', '2B铅笔'], openBook: false },
      notes: '注意：带计算器, 不能带手机;',
      reminders: [{ minutesBefore: 1440, channel: 'ics' }, { minutesBefore: 60, channel: 'ics' }],
    });
    const [e] = run({ events: [exam] }).parsed;
    expect(e.description).toBe('类型：期末（闭卷）\n考场：东上院 301\n座位号：27\n携带：学生证、2B铅笔\n\n注意：带计算器, 不能带手机;');
    expect(e.triggers).toEqual(['-P1D', '-PT1H']);
  });

  it('全天跨天事件：VALUE=DATE，结束日为右开', () => {
    const trip = ev({ title: '团建', start: DT('2026-12-24T00:00'), end: DT('2026-12-26T00:00'), allDay: true });
    const [e] = run({ events: [trip] }).parsed;
    expect(e).toMatchObject({ allDay: true, start: '2026-12-24', end: '2026-12-26' });
  });

  it('作息默认不导出；软删除不导出；按身份过滤', () => {
    const sleep = ev({ subtype: 'routine', start: DT('2026-12-01T23:30'), end: DT('2026-12-02T07:30'), recurrence: { kind: 'daily', interval: 1 } });
    const gone = { ...ev({ start: DT('2026-12-08T10:00'), end: DT('2026-12-08T11:00') }), deletedAt: NOW };
    expect(run({ events: [sleep, gone] }).stats.events).toBe(0);
    // 作息从 12/1 开始，12/1–12/3 内开始的 3 晚
    expect(run({ events: [sleep] }, { includeRoutines: true, from: D('2026-12-01'), to: D('2026-12-03') }).stats.events).toBe(3);
    expect(run({ events: [thursdayClass()] }, { tags: ['monitor'] }).stats.events).toBe(0);
  });
});

describe('待办导出', () => {
  const reminders = [
    { minutesBefore: 1440, channel: 'ics' as const },
    { minutesBefore: 120, channel: 'ics' as const },
    { minutesBefore: 10, channel: 'local' as const },
  ];

  it('有具体时刻的 DDL：零时长事件，提醒只导出 ics 渠道，且不占忙闲', () => {
    const t = task({ title: '实验报告', due: DT('2026-12-09T23:59'), reminders });
    const { parsed, content } = run({ tasks: [t] });
    expect(parsed[0]).toMatchObject({
      summary: 'DDL · 实验报告',
      start: '2026-12-09T15:59:00.000Z',
      end: '2026-12-09T15:59:00.000Z',
      triggers: ['-P1D', '-PT2H'],
    });
    expect(content).toContain('TRANSP:TRANSPARENT');
    expect(run({ tasks: [t] }, { alarms: 'all' }).parsed[0].triggers).toEqual(['-P1D', '-PT2H', '-PT10M']);
    expect(run({ tasks: [t] }, { alarms: 'none' }).parsed[0].triggers).toEqual([]);
  });

  it('只有日期的 DDL：全天事件，提醒仍锚定在 23:59', () => {
    const t = task({ title: '读书笔记', due: DT('2026-12-09T23:59'), dueAllDay: true, reminders });
    const [e] = run({ tasks: [t] }).parsed;
    expect(e).toMatchObject({ allDay: true, start: '2026-12-09', end: '2026-12-10' });
    // 提前 1 天 = 前一天 23:59 = 相对 00:00 的 -1 分钟；提前 2 小时 = 当天 21:59 = +1319 分钟
    expect(e.triggers).toEqual(['-PT1M', 'PT1319M']);
  });

  it('班务子任务单独成条，已完成的步骤和已完成的任务默认不导出', () => {
    const duty = task({
      tag: 'monitor', subtype: 'monitorDuty', title: '统计离校名单', due: DT('2026-12-11T17:00'), reminders,
      subtasks: [
        { id: 's1' as Id, title: '发通知', done: true, due: DT('2026-12-08T12:00'), order: 0 },
        { id: 's2' as Id, title: '催交', done: false, due: DT('2026-12-10T20:00'), order: 1 },
        { id: 's3' as Id, title: '汇总', done: false, order: 2 },
      ],
    });
    const { parsed, stats } = run({ tasks: [duty] });
    expect(parsed.map((e) => e.summary)).toEqual(['DDL · 统计离校名单', '班务 · 催交（统计离校名单）']);
    expect(parsed[1].triggers).toEqual(['-P1D']); // 子任务只带一个提醒
    expect(parsed[0].description).toContain('☑ 发通知');
    expect(stats).toMatchObject({ tasks: 1, subtasks: 1 });

    const done = { ...duty, status: 'done' as const };
    expect(run({ tasks: [done] }).stats.tasks).toBe(0);
    expect(run({ tasks: [done] }, { includeCompleted: true }).parsed.map((e) => e.summary)).toEqual(['✓ DDL · 统计离校名单']);
  });

  it('范围外和已取消的不导出', () => {
    const later = task({ due: DT('2027-03-01T12:00') });
    const cancelled = task({ due: DT('2026-12-09T12:00'), status: 'cancelled' });
    expect(run({ tasks: [later, cancelled] }).stats.tasks).toBe(0);
  });
});

describe('导出服务', () => {
  it('默认范围：一周前 → 本学期结束；文件名带日期；内容来自数据库', async () => {
    const tag = Math.random().toString(36).slice(2);
    let n = 0;
    const app = createServices({
      db: new AppDB(`ics-${tag}`),
      secrets: createSecretStore(`ics-s-${tag}`),
      clock: { now: () => NOW },
      newId: () => `id-${++n}` as Id,
    });
    await app.semesters.save(SEM, { makeActive: true });
    await app.events.create({
      type: 'event', subtype: 'class', tag: 'academic', title: '高等数学', allDay: false,
      start: DT('2026-09-10T08:00'), end: DT('2026-09-10T09:40'), reminders: [],
      recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 4, weeks: { from: 1, to: 16, parity: 'all' } },
    });
    await app.tasks.create({
      type: 'task', subtype: 'assignment', tag: 'deadline', title: '作业', status: 'todo',
      due: DT('2026-12-09T23:59'), priority: 1, subtasks: [], reminders: [],
    });

    const r = await app.exporter.ics();
    expect([r.from, r.to]).toEqual(['2026-11-30', '2027-01-10']);
    expect(r.filename).toBe('校园日历_20261130-20270110.ics');
    // 11/30 之后的周四：12/3、12/10、12/17、12/24（第 16 周止）
    expect(r.stats).toMatchObject({ events: 4, tasks: 1 });
    expect(parse(r.content)).toHaveLength(5);

    await expect(app.exporter.ics({ from: D('2026-12-10'), to: D('2026-12-01') })).rejects.toThrow('不能早于');
  });
});
