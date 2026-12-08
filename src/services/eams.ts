/**
 * 树维教务（EAMS）导入服务：
 * 解析课表与考试安排 → 可选更新当前学期的开学周一与作息节次表 → 幂等写入日程（自动跳过已存在条目）。
 */
import type { EventInput, Id, LocalDate, LocalDateTime, PeriodSlot, Semester } from '../core/model/types';
import { addDays } from '../core/time/tz';
import { parseEamsInput, SUFE_PERIODS, type EamsParseResult } from '../integrations/eams/parse';
import type { ServiceDeps } from './deps';
import type { EventService } from './events';
import type { SemesterService } from './semesters';
import type { SettingsService } from './settings';

export interface EamsImportOptions {
  semesterId?: Id;
  /** 若解析出开学周一，是否同步更新当前学期（默认 true） */
  updateWeek1Monday?: boolean;
  /** 若解析出作息节次表（或使用上财 14 节），是否同步更新当前学期（默认 true） */
  updatePeriods?: boolean;
  /** 新建或更新学期时的名称（可选） */
  semesterName?: string;
  /** 显式覆盖第 1 周周一（若用户未导入考试页无法自动推算时可用） */
  week1Monday?: LocalDate;
}

export interface EamsImportReport {
  coursesCreated: number;
  examsCreated: number;
  skippedDuplicate: number;
  semesterUpdated: boolean;
  semesterName?: string;
}

export function createEamsService(deps: ServiceDeps, settings: SettingsService, semesters: SemesterService, events: EventService) {
  const { db } = deps;

  function preview(raw: string): EamsParseResult {
    return parseEamsInput(raw);
  }

  async function importParsed(parsed: EamsParseResult, opts: EamsImportOptions = {}): Promise<EamsImportReport> {
    if (parsed.activities.length === 0 && parsed.exams.length === 0) {
      throw new Error('没有识别到课表或考试安排，请确认粘贴了「个人课表」或「考试安排」表格内容');
    }

    const s = await settings.get();
    const semId = opts.semesterId ?? s.activeSemesterId;
    let sem: Semester | undefined = semId ? await semesters.get(semId) : undefined;
    let semesterUpdated = false;

    const targetWeek1 = opts.week1Monday ?? (opts.updateWeek1Monday !== false ? parsed.inferredWeek1Monday : undefined);
    const targetPeriods: PeriodSlot[] | undefined =
      opts.updatePeriods !== false ? (parsed.periods ?? (parsed.activities.length > 0 ? SUFE_PERIODS : undefined)) : undefined;
    const minTotalWeeks = Math.max(sem?.totalWeeks ?? 18, parsed.maxWeek || 18);

    if (!sem) {
      sem = {
        id: deps.newId(),
        name: opts.semesterName ?? '当前学期',
        week1Monday: targetWeek1 ?? ('2026-08-31' as LocalDate),
        totalWeeks: minTotalWeeks,
        periods: targetPeriods ?? SUFE_PERIODS,
        overrides: [],
      };
      await semesters.save(sem, { makeActive: true });
      semesterUpdated = true;
    } else if (
      (targetWeek1 && targetWeek1 !== sem.week1Monday) ||
      (targetPeriods && JSON.stringify(targetPeriods) !== JSON.stringify(sem.periods)) ||
      minTotalWeeks > sem.totalWeeks ||
      (opts.semesterName && opts.semesterName !== sem.name)
    ) {
      sem = {
        ...sem,
        name: opts.semesterName ?? sem.name,
        week1Monday: targetWeek1 ?? sem.week1Monday,
        totalWeeks: minTotalWeeks,
        periods: targetPeriods ?? sem.periods,
      };
      await semesters.save(sem, { makeActive: true });
      semesterUpdated = true;
    }

    // 读取现有未删除日程用于幂等去重
    const existing = await db.events.filter((e) => !e.deletedAt).toArray();
    const existingKeys = new Set(existing.map(eventFingerprint));

    let coursesCreated = 0;
    let examsCreated = 0;
    let skippedDuplicate = 0;

    // 1. 写入课程（按教学周重复）
    for (const a of parsed.activities) {
      const matchedPeriods = matchPeriods(a.startTime, a.endTime, sem.periods);
      const firstDate = addDays(sem.week1Monday, (a.weekSpec.from - 1) * 7 + (a.weekday - 1));
      const input: EventInput = {
        type: 'event',
        subtype: 'class',
        tag: 'academic',
        title: a.courseName,
        allDay: false,
        start: `${firstDate}T${a.startTime}` as LocalDateTime,
        end: `${firstDate}T${a.endTime}` as LocalDateTime,
        location: a.room,
        recurrence: {
          kind: 'teachingWeek',
          semesterId: sem.id,
          weekday: a.weekday,
          weeks: a.weekSpec,
        },
        course: {
          teacher: a.teacher,
          periods: matchedPeriods,
        },
        notes: [a.teacher && `教师：${a.teacher}`, a.campus, a.courseCode && `课程代码：${a.courseCode}`].filter(Boolean).join(' · ') || undefined,
        reminders: [{ minutesBefore: 15, channel: 'ics' }],
      };
      const fp = inputFingerprint(input);
      if (existingKeys.has(fp)) {
        skippedDuplicate++;
        continue;
      }
      await events.create(input);
      existingKeys.add(fp);
      coursesCreated++;
    }

    // 2. 写入考试（红色 deadline + exam 字段）
    for (const ex of parsed.exams) {
      const input: EventInput = {
        type: 'event',
        subtype: 'exam',
        tag: 'deadline',
        title: `${ex.courseName} 考试`,
        allDay: false,
        start: `${ex.date}T${ex.startTime}` as LocalDateTime,
        end: `${ex.date}T${ex.endTime}` as LocalDateTime,
        location: ex.room,
        exam: {
          examType: 'final',
          room: ex.room,
          seat: ex.seat,
        },
        notes: [ex.examGroup, ex.lessonNo && `课程序号：${ex.lessonNo}`].filter(Boolean).join(' · ') || undefined,
        reminders: [
          { minutesBefore: 60, channel: 'ics' },
          { minutesBefore: 1440, channel: 'ics' },
        ],
      };
      const fp = inputFingerprint(input);
      if (existingKeys.has(fp)) {
        skippedDuplicate++;
        continue;
      }
      await events.create(input);
      existingKeys.add(fp);
      examsCreated++;
    }

    return {
      coursesCreated,
      examsCreated,
      skippedDuplicate,
      semesterUpdated,
      semesterName: sem.name,
    };
  }

  return { preview, importParsed };
}

export type EamsService = ReturnType<typeof createEamsService>;

/** 若课程起止时间刚好对应节次表中的连续节次，返回节次数组 */
function matchPeriods(start: string, end: string, periods: PeriodSlot[]): number[] | undefined {
  const s = periods.find((p) => p.start === start);
  const e = periods.find((p) => p.end === end);
  if (!s || !e || e.period < s.period) return undefined;
  return Array.from({ length: e.period - s.period + 1 }, (_, i) => s.period + i);
}

function eventFingerprint(e: {
  subtype: string;
  title: string;
  start: string;
  end: string;
  location?: string;
  recurrence?: EventInput['recurrence'];
}): string {
  if (e.recurrence?.kind === 'teachingWeek') {
    const r = e.recurrence;
    return [
      'tw',
      e.title,
      r.weekday,
      e.start.slice(11, 16),
      e.end.slice(11, 16),
      r.weeks.from,
      r.weeks.to,
      r.weeks.parity,
      (r.weeks.exclude ?? []).join(','),
      e.location ?? '',
    ].join('|');
  }
  return ['one', e.subtype, e.title, e.start, e.end, e.location ?? ''].join('|');
}

const inputFingerprint = eventFingerprint;
