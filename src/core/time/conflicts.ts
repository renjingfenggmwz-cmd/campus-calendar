/**
 * 冲突检测与空档计算。全部是确定性纯函数，AI 只“挑”结果，不“算”结果。
 * 全天事件不参与（“运动会”“考试周”这类全天标记不应该挡住具体时段）。
 */
import type { ConflictHit, LocalDate, LocalDateTime, LocalTime, Occurrence } from '../model/types';
import { combine, eachDay, localToMinutes, minutesToLocal } from './tz';

export interface ConflictOptions {
  /** 返回 true 的发生不参与检测，例如忽略 routine（作息块） */
  ignore?: (o: Occurrence) => boolean;
}

const timed = (o: Occurrence) => !o.allDay && localToMinutes(o.end) > localToMinutes(o.start);

/** 一组发生内部两两重叠的情况（扫描线，O(n log n + k)） */
export function findOverlaps(occs: Occurrence[], opts: ConflictOptions = {}): ConflictHit[] {
  const list = occs
    .filter((o) => timed(o) && !opts.ignore?.(o))
    .map((o) => ({ o, s: localToMinutes(o.start), e: localToMinutes(o.end) }))
    .sort((x, y) => x.s - y.s || x.e - y.e);

  const hits: ConflictHit[] = [];
  const active: typeof list = [];
  for (const cur of list) {
    // 移除已经结束的
    for (let i = active.length - 1; i >= 0; i--) if (active[i].e <= cur.s) active.splice(i, 1);
    for (const a of active) {
      hits.push({ a: a.o, b: cur.o, overlapMinutes: Math.min(a.e, cur.e) - cur.s });
    }
    active.push(cur);
  }
  return hits;
}

/** 候选时段与已有发生的冲突（AI 草稿、用户新建时用） */
export function conflictsWith(candidate: Occurrence, occs: Occurrence[], opts: ConflictOptions = {}): ConflictHit[] {
  if (!timed(candidate)) return [];
  const s = localToMinutes(candidate.start);
  const e = localToMinutes(candidate.end);
  const hits: ConflictHit[] = [];
  for (const o of occs) {
    if (!timed(o) || opts.ignore?.(o)) continue;
    if (o.eventId === candidate.eventId && o.originDate === candidate.originDate) continue; // 自己
    const overlap = Math.min(e, localToMinutes(o.end)) - Math.max(s, localToMinutes(o.start));
    if (overlap > 0) hits.push({ a: candidate, b: o, overlapMinutes: overlap });
  }
  return hits;
}

export interface FreeSlotOptions {
  /** 每天可安排的时间范围，默认 08:00–22:30 */
  dayStart?: LocalTime;
  dayEnd?: LocalTime;
  /** 最短空档（分钟），默认 30 */
  minMinutes?: number;
  /** 不早于此刻（一般传“现在”），会向上取整到 10 分钟 */
  notBefore?: LocalDateTime;
  /** 前后留出的缓冲（分钟），比如换教室的路程，默认 0 */
  buffer?: number;
  ignore?: (o: Occurrence) => boolean;
}

export interface FreeSlot {
  start: LocalDateTime;
  end: LocalDateTime;
  minutes: number;
}

/** [from, to] 每天的可用空档 */
export function freeSlots(occs: Occurrence[], from: LocalDate, to: LocalDate, opts: FreeSlotOptions = {}): FreeSlot[] {
  const dayStart = opts.dayStart ?? ('08:00' as LocalTime);
  const dayEnd = opts.dayEnd ?? ('22:30' as LocalTime);
  const min = opts.minMinutes ?? 30;
  const buffer = opts.buffer ?? 0;
  const floor = opts.notBefore ? Math.ceil(localToMinutes(opts.notBefore) / 10) * 10 : -Infinity;

  // 合并所有忙碌区间（带缓冲）
  const busy = occs
    .filter((o) => timed(o) && !opts.ignore?.(o))
    .map((o) => [localToMinutes(o.start) - buffer, localToMinutes(o.end) + buffer] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const iv of busy) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else merged.push([...iv]);
  }

  const out: FreeSlot[] = [];
  for (const d of eachDay(from, to)) {
    let cursor = Math.max(localToMinutes(combine(d, dayStart)), floor);
    const stop = localToMinutes(combine(d, dayEnd));
    for (const [bs, be] of merged) {
      if (be <= cursor) continue;
      if (bs >= stop) break;
      if (bs - cursor >= min) out.push(slot(cursor, bs));
      cursor = Math.max(cursor, be);
    }
    if (stop - cursor >= min) out.push(slot(cursor, stop));
  }
  return out;
}

function slot(s: number, e: number): FreeSlot {
  return { start: minutesToLocal(s), end: minutesToLocal(e), minutes: e - s };
}
