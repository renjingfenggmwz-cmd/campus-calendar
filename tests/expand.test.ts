import { describe, expect, it } from 'vitest';
import { computeRange, expandAll, expandEvent } from '../src/core/time/expand';
import { toTeachingWeek } from '../src/core/time/teachingWeek';
import { D, DT, SEM, ev, lookup, thursdayClass } from './fixtures';

const win = (a: string, b: string) => ({ start: DT(`${a}T00:00`), end: DT(`${b}T00:00`) });
const dates = (occs: { start: string }[]) => occs.map((o) => o.start.slice(0, 10));

describe('教学周换算', () => {
  it('普通日期、停课、调休补课、学期外', () => {
    expect(toTeachingWeek(D('2026-12-07'), SEM).label).toBe('第 14 周 · 周一');
    expect(toTeachingWeek(D('2026-10-01'), SEM).isHoliday).toBe(true);
    const makeup = toTeachingWeek(D('2026-10-10'), SEM);
    expect(makeup.effective).toEqual({ week: 5, weekday: 4 });
    expect(toTeachingWeek(D('2026-09-06'), SEM).label).toBe('开学前');
    expect(toTeachingWeek(D('2027-01-11'), SEM).label).toBe('学期结束');
  });
});

describe('teachingWeek 重复', () => {
  it('国庆停课跳过，调休补课日按被补日期的课表上', () => {
    const occs = expandEvent(thursdayClass(), win('2026-10-01', '2026-11-01'), lookup);
    expect(dates(occs)).toEqual(['2026-10-10', '2026-10-15', '2026-10-22', '2026-10-29']);
    expect(occs[0].start).toBe('2026-10-10T08:00');
    expect(occs[0].week).toBe(5);
  });

  it('单周 + 跳过第 9 周（第 5 周周一 10/5 是国庆，也跳过）', () => {
    const e = ev({
      start: DT('2026-09-07T14:00'),
      end: DT('2026-09-07T15:40'),
      recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 1, weeks: { from: 1, to: 16, parity: 'odd', exclude: [9] } },
    });
    const occs = expandEvent(e, win('2026-09-01', '2027-02-01'), lookup);
    expect(occs.map((o) => o.week)).toEqual([1, 3, 7, 11, 13, 15]);
  });

  it('include 额外加周（第 18 周补一次）', () => {
    const e = ev({
      start: DT('2026-09-07T14:00'),
      end: DT('2026-09-07T15:40'),
      recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 1, weeks: { from: 1, to: 2, parity: 'all', include: [18] } },
    });
    expect(expandEvent(e, win('2026-09-01', '2027-02-01'), lookup).map((o) => o.week)).toEqual([1, 2, 18]);
  });

  it('找不到学期时不展开', () => {
    const e = { ...thursdayClass(), recurrence: { ...thursdayClass().recurrence!, semesterId: 'nope' as never } };
    expect(expandEvent(e, win('2026-09-01', '2027-02-01'), lookup)).toEqual([]);
  });
});

describe('单次例外', () => {
  it('取消一次、改一次教室、挪一次时间', () => {
    const e = {
      ...thursdayClass(),
      exceptions: {
        '2026-09-24': { cancelled: true },
        '2026-10-15': { location: '东上院 101' },
        '2026-10-22': { start: DT('2026-10-23T19:00') }, // 只改开始，时长保持 100 分钟
      },
    };
    const occs = expandEvent(e, win('2026-09-21', '2026-10-26'), lookup);
    expect(dates(occs)).toEqual(['2026-10-10', '2026-10-15', '2026-10-23']);
    expect(occs[1].location).toBe('东上院 101');
    expect(occs[2]).toMatchObject({ start: '2026-10-23T19:00', end: '2026-10-23T20:40', originDate: '2026-10-22', modified: true });
  });

  it('从窗口外挪进窗口的那一次能被找回，挪出去的不出现', () => {
    const e = {
      ...thursdayClass(),
      exceptions: {
        '2026-11-05': { start: DT('2026-11-14T10:00') }, // 第 9 周周四 → 挪到周六
      },
    };
    const sat = expandEvent(e, win('2026-11-14', '2026-11-15'), lookup);
    expect(sat).toHaveLength(1);
    expect(sat[0].originDate).toBe('2026-11-05');
    expect(expandEvent(e, win('2026-11-05', '2026-11-06'), lookup)).toHaveLength(0);
  });
});

describe('daily / weekly 重复', () => {
  it('跨午夜的作息：前一天 23:30 开始的睡眠会出现在今天的窗口里', () => {
    const sleep = ev({
      subtype: 'routine',
      start: DT('2026-12-01T23:30'),
      end: DT('2026-12-02T07:30'),
      recurrence: { kind: 'daily', interval: 1 },
    });
    const occs = expandEvent(sleep, win('2026-12-08', '2026-12-09'), lookup);
    expect(occs.map((o) => [o.start, o.end])).toEqual([
      ['2026-12-07T23:30', '2026-12-08T07:30'],
      ['2026-12-08T23:30', '2026-12-09T07:30'],
    ]);
  });

  it('weekly 一三五，count = 5', () => {
    const e = ev({
      start: DT('2026-12-09T18:00'), // 周三
      end: DT('2026-12-09T19:00'),
      recurrence: { kind: 'weekly', interval: 1, byWeekday: [1, 3, 5], count: 5 },
    });
    expect(dates(expandEvent(e, win('2026-12-01', '2027-01-01'), lookup))).toEqual([
      '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18',
    ]);
  });

  it('weekly 隔周 + until', () => {
    const e = ev({
      start: DT('2026-12-07T20:00'),
      end: DT('2026-12-07T21:00'),
      recurrence: { kind: 'weekly', interval: 2, until: D('2027-01-04') },
    });
    expect(dates(expandEvent(e, win('2026-12-01', '2027-02-01'), lookup))).toEqual(['2026-12-07', '2026-12-21', '2027-01-04']);
  });

  it('daily 每 3 天', () => {
    const e = ev({
      start: DT('2026-12-01T07:00'),
      end: DT('2026-12-01T07:30'),
      recurrence: { kind: 'daily', interval: 3, count: 4 },
    });
    expect(dates(expandEvent(e, win('2026-11-01', '2027-01-01'), lookup))).toEqual([
      '2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10',
    ]);
  });
});

describe('非重复与边界', () => {
  it('右开区间：恰好在窗口结束时开始的不算', () => {
    const e = ev({ start: DT('2026-12-08T00:00'), end: DT('2026-12-08T01:00') });
    expect(expandEvent(e, win('2026-12-07', '2026-12-08'), lookup)).toHaveLength(0);
  });

  it('零时长的点事件落在窗口内就返回', () => {
    const e = ev({ start: DT('2026-12-07T23:59'), end: DT('2026-12-07T23:59') });
    expect(expandEvent(e, win('2026-12-07', '2026-12-08'), lookup)).toHaveLength(1);
  });

  it('软删除的事件不展开', () => {
    const e = { ...ev({ start: DT('2026-12-07T10:00'), end: DT('2026-12-07T11:00') }), deletedAt: '2026-12-07T00:00:00Z' as never };
    expect(expandEvent(e, win('2026-12-07', '2026-12-08'), lookup)).toHaveLength(0);
  });

  it('expandAll 按开始时间排序', () => {
    const a = ev({ start: DT('2026-12-07T15:00'), end: DT('2026-12-07T16:00') });
    const b = ev({ start: DT('2026-12-07T09:00'), end: DT('2026-12-07T10:00') });
    expect(expandAll([a, b], win('2026-12-07', '2026-12-08'), lookup).map((o) => o.eventId)).toEqual([b.id, a.id]);
  });
});

describe('computeRange', () => {
  it('teachingWeek：覆盖第 1 周周一到第 16 周周日', () => {
    expect(computeRange(thursdayClass(), lookup)).toEqual({ rangeStart: '2026-09-07', rangeEnd: '2026-12-27' });
  });
  it('无限重复的 daily 用 9999-12-31', () => {
    const r = computeRange({ start: DT('2026-12-01T23:30'), end: DT('2026-12-02T07:30'), recurrence: { kind: 'daily', interval: 1 } }, lookup);
    expect(r).toEqual({ rangeStart: '2026-12-01', rangeEnd: '9999-12-31' });
  });
});
