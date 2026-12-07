import type { Instant, LocalDate, LocalDateTime, LocalTime, Weekday } from '../model/types';

/** 把外部系统的 UTC 时间（Canvas due_at 等）转成用户时区下的墙上时间 */
export function instantToLocal(iso: string, timeZone: string): LocalDateTime {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}` as LocalDateTime;
}

/**
 * 墙上时间 → 绝对时间（instantToLocal 的逆运算）。
 * 先按 UTC 猜，再用该时区在那一刻的偏移修正；迭代两次可处理夏令时边界。
 * 对夏令时“跳过的那一小时”（不存在的时刻），结果落在跳变之后，与主流日历一致。
 */
export function localToInstant(dt: LocalDateTime, timeZone: string): Instant {
  const asUtc = Date.parse(`${dt}:00Z`);
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const wall = Date.parse(`${instantToLocal(new Date(guess).toISOString(), timeZone)}:00Z`);
    guess = asUtc - (wall - guess);
  }
  return new Date(guess).toISOString() as Instant;
}

export function nowInstant(): Instant {
  return new Date().toISOString() as Instant;
}

/** 纯日期运算用 UTC 午夜，避开夏令时与本地时区干扰 */
function toUtcDate(d: LocalDate): Date {
  return new Date(`${d}T00:00:00Z`);
}

export function addDays(d: LocalDate, n: number): LocalDate {
  const t = toUtcDate(d);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10) as LocalDate;
}

export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((toUtcDate(a).getTime() - toUtcDate(b).getTime()) / 86_400_000);
}

export function weekdayOf(d: LocalDate): Weekday {
  const w = toUtcDate(d).getUTCDay(); // 0 = Sunday
  return (w === 0 ? 7 : w) as Weekday;
}

export function dateOf(dt: LocalDateTime): LocalDate {
  return dt.slice(0, 10) as LocalDate;
}

/** 'YYYY-MM-DDTHH:mm' 的时刻部分 */
export function timeOf(dt: LocalDateTime): LocalTime {
  return dt.slice(11, 16) as LocalTime;
}

export function combine(d: LocalDate, t: LocalTime): LocalDateTime {
  return `${d}T${t}` as LocalDateTime;
}

export function addMinutes(dt: LocalDateTime, n: number): LocalDateTime {
  return minutesToLocal(localToMinutes(dt) + n);
}

/** 所在周的周一 */
export function mondayOf(d: LocalDate): LocalDate {
  return addDays(d, 1 - weekdayOf(d));
}

/** [from, to] 闭区间内的每一天 */
export function* eachDay(from: LocalDate, to: LocalDate): Generator<LocalDate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

/** 墙上时间 → 自 1970 起的分钟数（只用于比较先后和算重叠，不代表真实 UTC） */
export function localToMinutes(dt: LocalDateTime): number {
  return Date.parse(`${dt}:00Z`) / 60_000;
}

export function minutesToLocal(m: number): LocalDateTime {
  return new Date(m * 60_000).toISOString().slice(0, 16) as LocalDateTime;
}

const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
export function isLocalDateTime(s: unknown): s is LocalDateTime {
  return typeof s === 'string' && LOCAL_DT.test(s) && !Number.isNaN(Date.parse(`${s}:00Z`));
}
