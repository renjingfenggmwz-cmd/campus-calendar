import { describe, expect, it } from 'vitest';
import type { Occurrence } from '../src/core/model/types';
import { getDayAgenda, getMonthMatrix } from '../src/core/time/agenda';
import { conflictsWith, findOverlaps, freeSlots } from '../src/core/time/conflicts';
import { expandAll } from '../src/core/time/expand';
import { D, DT, SEM, ev, lookup, task, thursdayClass } from './fixtures';

const at = (date: string, s: string, e: string, extra: Partial<Parameters<typeof ev>[0]> = {}) =>
  ev({ start: DT(`${date}T${s}`), end: DT(`${date}T${e}`), ...extra });

const occsOf = (...events: ReturnType<typeof ev>[]): Occurrence[] =>
  expandAll(events, { start: DT('2026-12-01T00:00'), end: DT('2027-01-01T00:00') }, lookup);

describe('冲突检测', () => {
  it('8–10、9–11、10–12：只有相邻两对冲突（首尾相接不算）', () => {
    const a = at('2026-12-08', '08:00', '10:00');
    const b = at('2026-12-08', '09:00', '11:00');
    const c = at('2026-12-08', '10:00', '12:00');
    const hits = findOverlaps(occsOf(a, b, c));
    expect(hits.map((h) => [h.a.eventId, h.b.eventId, h.overlapMinutes])).toEqual([
      [a.id, b.id, 60],
      [b.id, c.id, 60],
    ]);
  });

  it('全天事件不参与冲突；ignore 可排除作息块', () => {
    const allDay = ev({ start: DT('2026-12-08T00:00'), end: DT('2026-12-09T00:00'), allDay: true });
    const routine = at('2026-12-08', '08:00', '12:00', { subtype: 'routine' });
    const meeting = at('2026-12-08', '09:00', '10:00');
    const occs = occsOf(allDay, routine, meeting);
    expect(findOverlaps(occs)).toHaveLength(1);
    expect(findOverlaps(occs, { ignore: (o) => o.subtype === 'routine' })).toHaveLength(0);
  });

  it('conflictsWith：候选时段与课表冲突', () => {
    const cls = occsOf(thursdayClass()); // 12/10 周四 08:00–09:40
    const candidate = { ...occsOf(at('2026-12-10', '09:00', '10:00'))[0] };
    const hits = conflictsWith(candidate, cls);
    expect(hits).toHaveLength(1);
    expect(hits[0].overlapMinutes).toBe(40);
  });
});

describe('空档计算', () => {
  const busy = () => occsOf(at('2026-12-08', '08:00', '09:40'), at('2026-12-08', '10:00', '11:40'), at('2026-12-08', '14:00', '15:40'));

  it('短于 30 分钟的缝隙（09:40–10:00）不算空档', () => {
    const slots = freeSlots(busy(), D('2026-12-08'), D('2026-12-08'));
    expect(slots.map((s) => [s.start.slice(11), s.end.slice(11)])).toEqual([
      ['11:40', '14:00'],
      ['15:40', '22:30'],
    ]);
  });

  it('notBefore 向上取整到 10 分钟；buffer 给换教室留时间', () => {
    const slots = freeSlots(busy(), D('2026-12-08'), D('2026-12-08'), { notBefore: DT('2026-12-08T12:03'), buffer: 10 });
    expect(slots.map((s) => [s.start.slice(11), s.end.slice(11)])).toEqual([
      ['12:10', '13:50'],
      ['15:50', '22:30'],
    ]);
  });

  it('跨多天，且“现在”已过当天可安排时间时当天没有空档', () => {
    const slots = freeSlots([], D('2026-12-08'), D('2026-12-09'), { notBefore: DT('2026-12-08T23:00') });
    expect(slots).toEqual([{ start: '2026-12-09T08:00', end: '2026-12-09T22:30', minutes: 870 }]);
  });
});

describe('getDayAgenda（24h 圆环）', () => {
  const sleep = ev({
    title: '睡觉',
    subtype: 'routine',
    start: DT('2026-12-01T23:30'),
    end: DT('2026-12-02T07:30'),
    recurrence: { kind: 'daily', interval: 1 },
  });

  it('跨午夜的段被裁成两截并标记延续', () => {
    const ag = getDayAgenda(D('2026-12-08'), { events: [sleep], tasks: [], semesters: [SEM], activeSemesterId: SEM.id });
    expect(ag.segments.map((s) => [s.startMinute, s.endMinute, s.continuesFromPrevDay, s.continuesToNextDay])).toEqual([
      [0, 450, true, false],
      [1410, 1440, false, true],
    ]);
    expect(ag.position?.label).toBe('第 14 周 · 周二');
  });

  it('重叠的段分到不同轨道，轨道数 = 最大同时重叠数', () => {
    const a = at('2026-12-08', '08:00', '10:00');
    const b = at('2026-12-08', '09:00', '11:00');
    const c = at('2026-12-08', '10:00', '12:00');
    const ag = getDayAgenda(D('2026-12-08'), { events: [a, b, c], tasks: [], semesters: [] });
    const lanes = Object.fromEntries(ag.segments.map((s) => [s.occurrence.eventId, s.lane]));
    expect(lanes).toEqual({ [a.id]: 0, [b.id]: 1, [c.id]: 0 });
    expect(ag.laneCount).toBe(2);
    expect(ag.conflicts).toHaveLength(2);
  });

  it('当天到期的待办按时间排序，排除已取消和已删除', () => {
    const t1 = task({ title: '晚交', due: DT('2026-12-08T23:59') });
    const t2 = task({ title: '早交', due: DT('2026-12-08T12:00') });
    const t3 = task({ title: '取消', due: DT('2026-12-08T10:00'), status: 'cancelled' });
    const t4 = task({ title: '删了', due: DT('2026-12-08T10:00'), deletedAt: '2026-12-01T00:00:00Z' as never });
    const t5 = task({ title: '明天', due: DT('2026-12-09T10:00') });
    const ag = getDayAgenda(D('2026-12-08'), { events: [], tasks: [t1, t2, t3, t4, t5], semesters: [] });
    expect(ag.dueTasks.map((t) => t.title)).toEqual(['早交', '晚交']);
  });

  it('全天事件单独放在 allDay，不进圆环', () => {
    const trip = ev({ start: DT('2026-12-08T00:00'), end: DT('2026-12-10T00:00'), allDay: true });
    const ag = getDayAgenda(D('2026-12-09'), { events: [trip], tasks: [], semesters: [] });
    expect(ag.allDay).toHaveLength(1);
    expect(ag.segments).toHaveLength(0);
  });
});

describe('getMonthMatrix（月表格）', () => {
  it('2026 年 12 月，周一开头：补齐到整周，行首标教学周', () => {
    const m = getMonthMatrix(2026, 12, { events: [], tasks: [], semesters: [SEM], activeSemesterId: SEM.id });
    expect(m.rows).toHaveLength(5);
    expect(m.rows[0].days[0].date).toBe('2026-11-30');
    expect(m.rows[0].days[0].inMonth).toBe(false);
    expect(m.rows[4].days[6].date).toBe('2027-01-03');
    expect(m.rows.map((r) => r.teachingWeek)).toEqual([13, 14, 15, 16, 17]);
  });

  it('周日开头', () => {
    const m = getMonthMatrix(2026, 12, { events: [], tasks: [], semesters: [] }, 7);
    expect(m.rows[0].days[0].date).toBe('2026-11-29');
    expect(m.rows[0].days[0].weekday).toBe(7);
  });

  it('跨天全天事件出现在每一天（右开区间，不含结束那天）；tagCounts 计入待办', () => {
    const trip = ev({ title: '团建', tag: 'life', start: DT('2026-12-24T00:00'), end: DT('2026-12-26T00:00'), allDay: true });
    const hw = task({ due: DT('2026-12-24T23:59') });
    const m = getMonthMatrix(2026, 12, { events: [trip, thursdayClass()], tasks: [hw], semesters: [SEM] });
    const day = (d: string) => m.rows.flatMap((r) => r.days).find((x) => x.date === d)!;
    expect(day('2026-12-24').occurrences.map((o) => o.title)).toEqual(['团建', '高等数学']);
    expect(day('2026-12-25').occurrences.map((o) => o.title)).toEqual(['团建']);
    expect(day('2026-12-26').occurrences).toHaveLength(0);
    expect(day('2026-12-24').tagCounts).toEqual({ academic: 1, deadline: 1, monitor: 0, life: 1 });
    // 第 16 周之后不再有高数
    expect(day('2026-12-31').occurrences).toHaveLength(0);
  });
});
