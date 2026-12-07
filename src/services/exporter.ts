/** 导出到系统日历：从库里取数据 → 生成 .ics 文本（下载/分享由 platform/download.ts 负责） */
import type { LocalDate } from '../core/model/types';
import { addDays, dateOf, diffDays, instantToLocal } from '../core/time/tz';
import { buildIcs, type IcsOptions, type IcsResult } from '../integrations/ics/export';
import { eventsTouching } from '../data/queries';
import type { ServiceDeps } from './deps';
import type { SettingsService } from './settings';

export type IcsExportOptions = Partial<Omit<IcsOptions, 'timeZone' | 'now'>>;

export interface IcsExport extends IcsResult {
  filename: string;
  from: LocalDate;
  to: LocalDate;
}

/** 单次导出最多覆盖的天数，防止误操作导出几年的作息 */
const MAX_DAYS = 400;

export function createExportService(deps: ServiceDeps, settings: SettingsService) {
  const { db, clock } = deps;

  /** 默认范围：一周前 → 本学期结束（没有学期或学期已结束则到 120 天后） */
  async function defaultRange(): Promise<{ from: LocalDate; to: LocalDate }> {
    const s = await settings.get();
    const today = dateOf(instantToLocal(clock.now(), s.timezone));
    const sem = s.activeSemesterId ? await db.semesters.get(s.activeSemesterId) : undefined;
    const semEnd = sem ? addDays(sem.week1Monday, sem.totalWeeks * 7 - 1) : undefined;
    return { from: addDays(today, -7), to: semEnd && semEnd > today ? semEnd : addDays(today, 120) };
  }

  async function ics(opts: IcsExportOptions = {}): Promise<IcsExport> {
    const s = await settings.get();
    const range = await defaultRange();
    const from = opts.from ?? range.from;
    let to = opts.to ?? range.to;
    if (to < from) throw new Error('结束日期不能早于开始日期');
    if (diffDays(to, from) > MAX_DAYS) to = addDays(from, MAX_DAYS);

    const [events, tasks, semesters, courses] = await Promise.all([
      eventsTouching(db, from, to),
      db.tasks.filter((t) => !t.deletedAt).toArray(), // 子任务的日期可能与主任务不同，这里不按 due 粗筛
      db.semesters.toArray(),
      db.courses.toArray(),
    ]);
    const result = buildIcs(
      { events, tasks, semesters, courses },
      { ...opts, from, to, timeZone: s.timezone, now: clock.now() },
    );
    return { ...result, from, to, filename: `校园日历_${from.replaceAll('-', '')}-${to.replaceAll('-', '')}.ics` };
  }

  return { ics, defaultRange };
}

export type ExportService = ReturnType<typeof createExportService>;
