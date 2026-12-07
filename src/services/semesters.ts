/**
 * 学期服务。修改节次表或周数时，自动重算所有“按节次排的课”的时间和索引范围。
 */
import type { Id, Semester } from '../core/model/types';
import { computeRange, semesterLookup } from '../core/time/expand';
import { toTeachingWeek } from '../core/time/teachingWeek';
import type { LocalDate } from '../core/model/types';
import { applyPeriods } from './events';
import type { ServiceDeps } from './deps';
import type { SettingsService } from './settings';

export function createSemesterService(deps: ServiceDeps, settings: SettingsService) {
  const { db, clock } = deps;

  async function save(sem: Semester, opts: { makeActive?: boolean } = {}): Promise<{ recomputed: number }> {
    validateSemester(sem);
    return db.transaction('rw', [db.semesters, db.events, db.settings], async () => {
      await db.semesters.put(sem);
      if (opts.makeActive) await settings.update({ activeSemesterId: sem.id });

      // 重算引用了该学期的课
      const all = await db.semesters.toArray();
      const lookup = semesterLookup(all);
      const affected = await db.events
        .filter((e) => !e.deletedAt && e.recurrence?.kind === 'teachingWeek' && e.recurrence.semesterId === sem.id)
        .toArray();
      const now = clock.now();
      const updated = affected.map((e) => {
        const fixed = { ...e, ...applyPeriods(e, all, sem.id) };
        return { ...fixed, ...computeRange(fixed, lookup), updatedAt: now };
      });
      if (updated.length) await db.events.bulkPut(updated);
      return { recomputed: updated.length };
    });
  }

  async function position(date: LocalDate) {
    const s = await settings.get();
    const sem = s.activeSemesterId ? await db.semesters.get(s.activeSemesterId) : undefined;
    return sem ? toTeachingWeek(date, sem) : undefined;
  }

  return {
    save,
    list: () => db.semesters.toArray(),
    get: (id: Id) => db.semesters.get(id),
    setActive: (id: Id) => settings.update({ activeSemesterId: id }),
    position,
  };
}

export type SemesterService = ReturnType<typeof createSemesterService>;

export function validateSemester(sem: Semester): void {
  const errs: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sem.week1Monday)) errs.push('开学日期格式错误');
  else if (new Date(`${sem.week1Monday}T00:00Z`).getUTCDay() !== 1) errs.push('第 1 周的起始日必须是周一');
  if (!(sem.totalWeeks >= 1 && sem.totalWeeks <= 30)) errs.push('学期周数应在 1–30 之间');
  const seen = new Set<number>();
  for (const p of sem.periods) {
    if (seen.has(p.period)) errs.push(`第 ${p.period} 节重复`);
    seen.add(p.period);
    if (!(p.start < p.end)) errs.push(`第 ${p.period} 节的结束时间早于开始时间`);
  }
  for (const o of sem.overrides) {
    if (o.kind === 'makeup' && o.followsDate === o.date) errs.push(`${o.date} 不能补自己的课`);
  }
  if (errs.length) throw new Error(errs.join('；'));
}
