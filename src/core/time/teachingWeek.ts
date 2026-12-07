import type { LocalDate, Semester, TeachingWeekPosition, WeekSpec } from '../model/types';
import { diffDays, weekdayOf } from './tz';

const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日'];

/** 公历日期 → “第 X 周 · 周 X”，并处理停课与调休补课 */
export function toTeachingWeek(date: LocalDate, sem: Semester): TeachingWeekPosition {
  const base = rawPosition(date, sem);
  const ov = sem.overrides.find((o) => o.date === date);

  if (ov?.kind === 'holiday') {
    return { ...base, isHoliday: true, label: `${base.label} · ${ov.label ?? '停课'}` };
  }
  if (ov?.kind === 'makeup') {
    const eff = rawPosition(ov.followsDate, sem);
    return {
      ...base,
      effective: { week: eff.week, weekday: eff.weekday },
      label: `${base.label} · 补第${eff.week}周周${WEEKDAY_CN[eff.weekday]}的课`,
    };
  }
  return base;
}

function rawPosition(date: LocalDate, sem: Semester): TeachingWeekPosition {
  const days = diffDays(date, sem.week1Monday);
  const week = Math.floor(days / 7) + 1;
  const weekday = weekdayOf(date);
  const label =
    week < 1 ? '开学前' : week > sem.totalWeeks ? '学期结束' : `第 ${week} 周 · 周${WEEKDAY_CN[weekday]}`;
  return { semesterId: sem.id, week, weekday, isHoliday: false, label };
}

export function weekMatches(week: number, spec: WeekSpec): boolean {
  if (spec.include?.includes(week)) return true;
  if (spec.exclude?.includes(week)) return false;
  if (week < spec.from || week > spec.to) return false;
  if (spec.parity === 'odd') return week % 2 === 1;
  if (spec.parity === 'even') return week % 2 === 0;
  return true;
}
