/**
 * .ics 导出（RFC 5545），用于导入手机系统日历，借系统日历实现“强提醒”。
 *
 * 设计取舍：
 * - 重复日程逐次展开成独立 VEVENT，而不是写 RRULE：
 *   教学周、单双周、停课、调休补课、单次改期，RRULE 表达不了或各家日历解析不一致；
 *   展开后在任何日历里都一模一样。
 * - 时间一律写 UTC（…Z），省去 VTIMEZONE；全天事件写 VALUE=DATE（浮动日期，不受时区影响）。
 * - 待办导出为 VEVENT 而不是 VTODO：iOS / 安卓系统日历基本不显示 VTODO。
 *   有具体时刻的 DDL 是“零时长”事件（DTSTART = DTEND = 截止时刻）；只有日期的 DDL 是全天事件。
 * - UID 稳定：同一节课的同一次永远是同一个 UID（用原始日期，不受改期影响），
 *   重新导入时支持按 UID 更新的日历（如 Google 日历）会更新而不是重复。
 * - 只导出 channel = 'ics' 的提醒（可选全部），转成 VALARM。
 *
 * 本模块是纯函数：输入数据，输出字符串；不碰数据库、不碰 DOM。
 */
import type {
  CalendarEvent,
  Course,
  Instant,
  LocalDate,
  LocalDateTime,
  LocalTime,
  Occurrence,
  Reminder,
  Semester,
  Tag,
  Task,
} from '../../core/model/types';
import { expandAll, semesterLookup } from '../../core/time/expand';
import { addDays, combine, dateOf, localToInstant, localToMinutes } from '../../core/time/tz';

export interface IcsOptions {
  /** 导出范围（含首尾日期） */
  from: LocalDate;
  to: LocalDate;
  timeZone: string;
  now: Instant;
  calendarName?: string;
  /** 只导出这些身份；默认全部 */
  tags?: Tag[];
  includeTasks?: boolean; // 默认 true
  /** 带截止时间、未完成的子任务单独成条（班务拆解后的每一步都能提醒）；默认 true */
  includeSubtasks?: boolean;
  includeCompleted?: boolean; // 默认 false
  /** 作息类（睡觉、健身）默认不导出，避免把系统日历塞满 */
  includeRoutines?: boolean;
  /** 'ics' = 只导出标记为系统提醒的；'all' = 全部提醒；'none' = 不带提醒 */
  alarms?: 'ics' | 'all' | 'none';
}

export interface IcsInput {
  events: CalendarEvent[];
  tasks: Task[];
  semesters: Semester[];
  courses?: Course[];
}

export interface IcsResult {
  content: string;
  stats: { events: number; tasks: number; subtasks: number; alarms: number };
}

const PRODID = '-//Campus Planner//CN';
const MIDNIGHT = '00:00' as LocalTime;
const UID_DOMAIN = 'campus-planner';
const TAG_CN: Record<Tag, string> = { academic: '课程', deadline: '考试与截止', monitor: '班务', life: '生活' };
const EXAM_CN = { final: '期末', midterm: '期中', quiz: '小测', makeup: '补考', other: '考试' } as const;

export function buildIcs(input: IcsInput, opts: IcsOptions): IcsResult {
  const o = {
    includeTasks: true,
    includeSubtasks: true,
    includeCompleted: false,
    includeRoutines: false,
    alarms: 'ics' as const,
    ...opts,
  };
  const tagOk = (t: Tag) => !o.tags || o.tags.includes(t);
  const stamp = toIcsUtc(o.now);
  const stats = { events: 0, tasks: 0, subtasks: 0, alarms: 0 };
  const courseName = new Map((input.courses ?? []).map((c) => [c.id, c.name]));
  const blocks: string[][] = [];

  /* ---------------- 日程 ---------------- */
  const eventById = new Map(input.events.map((e) => [e.id, e]));
  const occs = expandAll(
    input.events.filter((e) => tagOk(e.tag) && (o.includeRoutines || e.subtype !== 'routine')),
    { start: combine(o.from, MIDNIGHT), end: combine(addDays(o.to, 1), MIDNIGHT) },
    semesterLookup(input.semesters),
  );
  for (const occ of occs) {
    const ev = eventById.get(occ.eventId)!;
    const alarms = pickAlarms(ev.reminders, o.alarms);
    stats.events++;
    stats.alarms += alarms.length;
    blocks.push([
      'BEGIN:VEVENT',
      `UID:${ev.recurrence ? `${ev.id}-${occ.originDate}` : ev.id}@${UID_DOMAIN}`,
      `DTSTAMP:${stamp}`,
      ...timeLines(occ.start, occ.end, occ.allDay, o.timeZone),
      prop('SUMMARY', occ.title),
      ...(occ.location ? [prop('LOCATION', occ.location)] : []),
      ...descLines(describeEvent(ev, occ, courseName)),
      prop('CATEGORIES', TAG_CN[ev.tag]),
      ...(ev.source.kind === 'canvas' && ev.source.htmlUrl ? [`URL:${ev.source.htmlUrl}`] : []),
      `SEQUENCE:${sequenceOf(ev.updatedAt)}`,
      ...alarmBlocks(alarms, 0, occ.title),
      'END:VEVENT',
    ]);
  }

  /* ---------------- 待办 / DDL ---------------- */
  if (o.includeTasks) {
    const inRange = (dt: LocalDateTime) => dateOf(dt) >= o.from && dateOf(dt) <= o.to;
    for (const t of input.tasks) {
      if (t.deletedAt || t.status === 'cancelled' || !tagOk(t.tag)) continue;
      const finished = t.status === 'done';
      if (finished && !o.includeCompleted) continue;

      if (t.due && inRange(t.due)) {
        const alarms = pickAlarms(t.reminders, o.alarms);
        stats.tasks++;
        stats.alarms += alarms.length;
        blocks.push(deadlineBlock({
          uid: `task-${t.id}`,
          summary: `${finished ? '✓ ' : ''}DDL · ${t.title}`,
          due: t.due,
          allDay: !!t.dueAllDay,
          description: describeTask(t, courseName),
          category: TAG_CN[t.tag],
          url: t.source.kind === 'canvas' ? t.source.htmlUrl : undefined,
          sequence: sequenceOf(t.updatedAt),
          alarms,
          stamp,
          timeZone: o.timeZone,
        }));
      }

      if (o.includeSubtasks && !finished) {
        for (const s of t.subtasks) {
          if (s.done || !s.due || !inRange(s.due)) continue;
          // 子任务用主任务的第一个提醒（避免每一步都响好几次）
          const alarms = pickAlarms(t.reminders, o.alarms).slice(0, 1);
          stats.subtasks++;
          stats.alarms += alarms.length;
          blocks.push(deadlineBlock({
            uid: `task-${t.id}-${s.id}`,
            summary: `${t.tag === 'monitor' ? '班务' : '子任务'} · ${s.title}（${t.title}）`,
            due: s.due,
            allDay: false,
            description: `所属任务：${t.title}${t.due ? `\n总截止：${t.due.replace('T', ' ')}` : ''}`,
            category: TAG_CN[t.tag],
            sequence: sequenceOf(t.updatedAt),
            alarms,
            stamp,
            timeZone: o.timeZone,
          }));
        }
      }
    }
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    prop('X-WR-CALNAME', o.calendarName ?? '校园日历'),
    `X-WR-TIMEZONE:${o.timeZone}`,
    ...blocks.flat(),
    'END:VCALENDAR',
  ];
  return { content: lines.map(fold).join('\r\n') + '\r\n', stats };
}

/* ============================================================
 * 片段
 * ============================================================ */

function deadlineBlock(a: {
  uid: string;
  summary: string;
  due: LocalDateTime;
  allDay: boolean;
  description?: string;
  category: string;
  url?: string;
  sequence: number;
  alarms: Reminder[];
  stamp: string;
  timeZone: string;
}): string[] {
  // 只有日期的 DDL：全天事件，提醒相对 00:00 计算，但语义上锚定在截止时刻（如 23:59）
  const anchorOffset = a.allDay ? localToMinutes(a.due) - localToMinutes(combine(dateOf(a.due), MIDNIGHT)) : 0;
  return [
    'BEGIN:VEVENT',
    `UID:${a.uid}@${UID_DOMAIN}`,
    `DTSTAMP:${a.stamp}`,
    ...(a.allDay
      ? timeLines(combine(dateOf(a.due), MIDNIGHT), combine(addDays(dateOf(a.due), 1), MIDNIGHT), true, a.timeZone)
      : timeLines(a.due, a.due, false, a.timeZone)),
    prop('SUMMARY', a.summary),
    ...descLines(a.description),
    prop('CATEGORIES', a.category),
    ...(a.url ? [`URL:${a.url}`] : []),
    'TRANSP:TRANSPARENT', // DDL 不占用忙闲
    `SEQUENCE:${a.sequence}`,
    ...alarmBlocks(a.alarms, anchorOffset, a.summary),
    'END:VEVENT',
  ];
}

function timeLines(start: LocalDateTime, end: LocalDateTime, allDay: boolean, tz: string): string[] {
  if (allDay) {
    // 全天事件：本应用的约定（end = 末日次日 00:00，右开）与 RFC 5545 的 DTEND 语义一致
    const s = dateOf(start);
    let e = dateOf(end);
    if (e <= s) e = addDays(s, 1);
    return [`DTSTART;VALUE=DATE:${s.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${e.replaceAll('-', '')}`];
  }
  return [`DTSTART:${toIcsUtc(localToInstant(start, tz))}`, `DTEND:${toIcsUtc(localToInstant(end, tz))}`];
}

function pickAlarms(reminders: Reminder[], mode: 'ics' | 'all' | 'none'): Reminder[] {
  if (mode === 'none') return [];
  const seen = new Set<number>();
  return reminders
    .filter((r) => mode === 'all' || r.channel === 'ics')
    .filter((r) => (seen.has(r.minutesBefore) ? false : (seen.add(r.minutesBefore), true)))
    .sort((a, b) => b.minutesBefore - a.minutesBefore);
}

/** anchorOffset：提醒锚点相对 DTSTART 的分钟数（普通事件为 0） */
function alarmBlocks(alarms: Reminder[], anchorOffset: number, summary: string): string[] {
  return alarms.flatMap((r) => [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `TRIGGER:${icsDuration(anchorOffset - r.minutesBefore)}`,
    prop('DESCRIPTION', summary),
    'END:VALARM',
  ]);
}

function describeEvent(ev: CalendarEvent, occ: Occurrence, courseName: Map<string, string>): string {
  const lines: string[] = [];
  if (occ.week) lines.push(`第 ${occ.week} 周`);
  if (ev.courseId && courseName.has(ev.courseId)) lines.push(`课程：${courseName.get(ev.courseId)}`);
  if (ev.course?.teacher) lines.push(`教师：${ev.course.teacher}`);
  if (ev.exam) {
    const x = ev.exam;
    lines.push(`类型：${EXAM_CN[x.examType]}${x.openBook === undefined ? '' : x.openBook ? '（开卷）' : '（闭卷）'}`);
    if (x.room) lines.push(`考场：${x.room}`);
    if (x.seat) lines.push(`座位号：${x.seat}`);
    if (x.bring?.length) lines.push(`携带：${x.bring.join('、')}`);
  }
  if (occ.modified) lines.push('（本次有调整）');
  if (ev.notes) lines.push('', ev.notes);
  return lines.join('\n');
}

function describeTask(t: Task, courseName: Map<string, string>): string {
  const lines: string[] = [];
  if (t.courseId && courseName.has(t.courseId)) lines.push(`课程：${courseName.get(t.courseId)}`);
  if (t.canvas) lines.push(t.canvas.submitted ? 'Canvas：已提交' : 'Canvas：未提交');
  if (t.subtasks.length) {
    lines.push('步骤：');
    for (const s of t.subtasks) lines.push(`${s.done ? '☑' : '☐'} ${s.title}${s.due ? `（${s.due.slice(5).replace('T', ' ')}）` : ''}`);
  }
  if (t.notes) lines.push('', t.notes);
  return lines.join('\n');
}

/* ============================================================
 * RFC 5545 基础工具
 * ============================================================ */

/** TEXT 转义：反斜杠、分号、逗号、换行 */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

function prop(name: string, value: string): string {
  return `${name}:${escapeText(value)}`;
}

function descLines(text?: string): string[] {
  return text ? [prop('DESCRIPTION', text)] : [];
}

/**
 * 折行：每行不超过 75 个字节（UTF-8），续行以一个空格开头。
 * 按“字符”切分，绝不把一个汉字（3 字节）或 emoji（4 字节）拆到两行。
 */
export function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // 续行开头的空格占 1 字节
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** '2026-12-10T00:00:00.000Z' → '20261210T000000Z' */
function toIcsUtc(iso: string): string {
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** 分钟数 → RFC 5545 时长：-1440 → '-P1D'，-120 → '-PT2H'，1319 → 'PT1319M'，0 → 'PT0M' */
export function icsDuration(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const m = Math.abs(minutes);
  if (m === 0) return 'PT0M';
  if (m % 1440 === 0) return `${sign}P${m / 1440}D`;
  if (m % 60 === 0) return `${sign}PT${m / 60}H`;
  return `${sign}PT${m}M`;
}

/** 由 updatedAt 推出单调递增的 SEQUENCE（相对 2023-11 的秒数，远小于 32 位整数上限） */
function sequenceOf(updatedAt: Instant): number {
  return Math.max(0, Math.floor(Date.parse(updatedAt) / 1000) - 1_700_000_000);
}
