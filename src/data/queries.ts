/** 常用只读查询：都排除软删除，都走索引 */
import type { CalendarEvent, LocalDate, LocalDateTime, Task } from '../core/model/types';
import { addDays } from '../core/time/tz';
import type { AppDB } from './db';

/** 与 [from, to] 日期范围有交集的日程（含重复系列）。向前多取 1 天，覆盖跨午夜的发生 */
export function eventsTouching(db: AppDB, from: LocalDate, to: LocalDate): Promise<CalendarEvent[]> {
  const lo = addDays(from, -1);
  return db.events
    .where('rangeStart')
    .belowOrEqual(to)
    .filter((e) => !e.deletedAt && e.rangeEnd >= lo)
    .toArray();
}

/** 截止时间落在 [from, to] 日期内的待办 */
export function tasksDueBetween(db: AppDB, from: LocalDate, to: LocalDate): Promise<Task[]> {
  return db.tasks
    .where('due')
    .between(`${from}T00:00` as LocalDateTime, `${to}T23:59` as LocalDateTime, true, true)
    .filter((t) => !t.deletedAt)
    .toArray();
}

/** 未完成、且没有截止时间或已逾期的待办（“收件箱”用） */
export async function openTasks(db: AppDB): Promise<Task[]> {
  return db.tasks.filter((t) => !t.deletedAt && (t.status === 'todo' || t.status === 'doing')).toArray();
}
