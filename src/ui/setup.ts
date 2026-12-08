/**
 * 首次打开 / 每次启动时的准备工作。
 *
 * - 早期版本会写入一份演示日程。现在一次性清掉它们（只删非 Canvas 的内容），之后不再写入演示数据。
 * - 还没有学期时，写入默认学期（2026-2027 学年秋季学期，第 1 周周一为 2026-09-07），
 *   用来换算“第几周”。以后在设置里可以改。
 */
import type { Id, LocalDate, LocalTime, Semester } from '../core/model/types';
import type { Services } from '../services';

const DEMO_CLEARED = 'cp-demo-cleared-v1';
const T = (s: string) => s as LocalTime;

export async function prepare(app: Services): Promise<void> {
  try {
    if (!localStorage.getItem(DEMO_CLEARED)) {
      await app.backup.clearSchedules();
      localStorage.setItem(DEMO_CLEARED, '1');
    }
  } catch {
    /* 隐私模式下 localStorage 可能不可用：不影响使用 */
  }

  if ((await app.semesters.list()).length > 0) return;
  const sem: Semester = {
    id: 'default-semester' as Id,
    name: '2026-2027 学年 秋季学期',
    week1Monday: '2026-09-07' as LocalDate,
    totalWeeks: 18,
    periods: [
      ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
      ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
      ['18:30', '19:15'], ['19:25', '20:10'],
    ].map(([a, b], i) => ({ period: i + 1, start: T(a), end: T(b) })),
    overrides: [{ kind: 'holiday', date: '2027-01-01' as LocalDate, label: '元旦' }],
  };
  await app.semesters.save(sem, { makeActive: true });
}
