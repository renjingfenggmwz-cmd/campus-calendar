/**
 * 树维教务（EAMS，如上财 eams.sufe.edu.cn）纯本地解析器。
 * - 支持「个人课表」与「考试安排」两类页面；
 * - 同时兼容浏览器全选复制粘贴的纯文本，以及保存下来的 .html 网页文件；
 * - 零 DOM 依赖，可在浏览器与 Node 测试环境下完全一致地运行。
 */
import type { LocalDate, LocalTime, PeriodSlot, Weekday, WeekSpec } from '../../core/model/types';
import { addDays, mondayOf } from '../../core/time/tz';

const T = (s: string) => s as LocalTime;

/** 上财 14 节标准作息表（来自 eams.sufe.edu.cn 个人课表） */
export const SUFE_PERIODS: PeriodSlot[] = [
  ['08:00', '08:45'],
  ['08:55', '09:40'],
  ['10:05', '10:50'],
  ['11:00', '11:45'],
  ['11:55', '12:40'],
  ['13:20', '14:05'],
  ['14:15', '15:00'],
  ['15:25', '16:10'],
  ['16:20', '17:05'],
  ['17:15', '18:00'],
  ['18:00', '18:45'],
  ['18:55', '19:40'],
  ['19:50', '20:35'],
  ['20:45', '21:30'],
].map(([start, end], i) => ({ period: i + 1, start: T(start), end: T(end) }));

export interface EamsActivity {
  courseCode?: string;
  courseName: string;
  lessonNo?: string;
  teacher?: string;
  weekday: Weekday;
  startTime: LocalTime;
  endTime: LocalTime;
  weeks: number[];
  weekSpec: WeekSpec;
  room?: string;
  campus?: string;
}

export interface EamsExam {
  lessonNo?: string;
  courseName: string;
  examGroup?: string;
  date: LocalDate;
  startTime: LocalTime;
  endTime: LocalTime;
  week?: number;
  weekday?: Weekday;
  room?: string;
  seat?: string;
}

export interface EamsParseResult {
  activities: EamsActivity[];
  courseCount: number;
  exams: EamsExam[];
  skippedExams: { courseName: string; reason: string }[];
  periods?: PeriodSlot[];
  inferredWeek1Monday?: LocalDate;
  maxWeek: number;
  /** 提示信息（例如检测到“仅 HTML”保存的空 AJAX 壳页） */
  hint?: string;
}

const WEEKDAY_MAP: Record<string, Weekday> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

const pad2 = (s: string) => s.padStart(2, '0');
const normTime = (s: string): LocalTime => {
  const [h, m] = s.split(':');
  return `${pad2(h)}:${pad2(m)}` as LocalTime;
};

/**
 * 解析树维教务的周次表达式，返回去重升序的周次数组。
 * 支持示例：
 *   "[3-18]"
 *   "[4] 单[7-11] [18]"
 *   "[3] [5-6] 双[8-10] [12-17]"
 *   "3-12 14-18"
 *   "单7-11" / "1-16(单)" / "2-16(双)"
 */
export function parseWeekExpression(raw: string): number[] {
  const out = new Set<number>();
  const re = /(单|双)?\s*\[?\s*(\d{1,2})(?:\s*[-–~]\s*(\d{1,2}))?\s*\]?(?:\s*[（(](单|双)周?[）)])?/g;
  for (const m of raw.matchAll(re)) {
    const parity = m[1] || m[4];
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to > 30 || to < from) continue;
    for (let w = from; w <= to; w++) {
      if (parity === '单' && w % 2 === 0) continue;
      if (parity === '双' && w % 2 === 1) continue;
      out.add(w);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** 将任意非空升序周次数组无损转换为领域模型 WeekSpec */
export function weeksToWeekSpec(weeks: number[]): WeekSpec {
  const sorted = [...new Set(weeks)].filter((w) => w >= 1 && w <= 30).sort((a, b) => a - b);
  if (sorted.length === 0) return { from: 1, to: 16, parity: 'all' };
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  const set = new Set(sorted);

  // 检查是否恰好为纯单周或纯双周（无额外缺口）
  const allOdd = sorted.every((w) => w % 2 === 1);
  if (allOdd && sorted.length > 1) {
    let exact = true;
    for (let w = from; w <= to; w++) if (w % 2 === 1 && !set.has(w)) exact = false;
    if (exact) return { from, to, parity: 'odd' };
  }
  const allEven = sorted.every((w) => w % 2 === 0);
  if (allEven && sorted.length > 1) {
    let exact = true;
    for (let w = from; w <= to; w++) if (w % 2 === 0 && !set.has(w)) exact = false;
    if (exact) return { from, to, parity: 'even' };
  }

  const exclude: number[] = [];
  for (let w = from; w <= to; w++) {
    if (!set.has(w)) exclude.push(w);
  }
  return exclude.length ? { from, to, parity: 'all', exclude } : { from, to, parity: 'all' };
}

/** 同时识别课表与考试安排（兼容 HTML 与复制粘贴纯文本） */
export function parseEamsInput(raw: string): EamsParseResult {
  const isHtml = /<(?:table|tr|td|th|html|body)\b/i.test(raw);
  const activities: EamsActivity[] = [];
  const exams: EamsExam[] = [];
  const skippedExams: { courseName: string; reason: string }[] = [];
  let periods: PeriodSlot[] | undefined;

  if (isHtml) {
    const tables = extractHtmlTables(raw);
    const htmlPeriods = parsePeriodsFromTables(tables);
    if (htmlPeriods.length >= 6) periods = htmlPeriods;
    activities.push(...parseCoursesFromTables(tables));
    // 若摘要表缺失（如只保存了课表网格），兜底从 TD*_0 网格单元格解析
    if (activities.length === 0) {
      activities.push(...parseGridCellsFromTables(tables, periods ?? SUFE_PERIODS));
    }
    const ex = parseExamsFromTables(tables);
    exams.push(...ex.exams);
    skippedExams.push(...ex.skipped);
  }

  // 若是纯文本，或 HTML 里未命中表格（如只截取了片段），回退到文本解析
  const plain = isHtml ? htmlToPlainText(raw) : raw;
  if (!periods) {
    const textPeriods = parsePeriodsFromText(plain);
    if (textPeriods.length >= 6) periods = textPeriods;
  }
  if (activities.length === 0) {
    activities.push(...parseCoursesFromText(plain));
  }
  if (exams.length === 0 && skippedExams.length === 0) {
    const ex = parseExamsFromText(plain);
    exams.push(...ex.exams);
    skippedExams.push(...ex.skipped);
  }

  const dedupedActivities = dedupeActivities(activities);
  const dedupedExams = dedupeExams(exams);
  const courseNames = new Set(dedupedActivities.map((a) => `${a.courseCode ?? ''}|${a.courseName}`));

  // 从考试日期 + 教学周反推第 1 周周一
  const inferredWeek1Monday = inferWeek1Monday(dedupedExams);

  let maxWeek = 0;
  for (const a of dedupedActivities) {
    const last = a.weeks[a.weeks.length - 1] ?? 0;
    if (last > maxWeek) maxWeek = last;
  }
  for (const e of dedupedExams) {
    if (e.week && e.week > maxWeek) maxWeek = e.week;
  }

  const isEmptyAjaxShell =
    isHtml &&
    dedupedActivities.length === 0 &&
    dedupedExams.length === 0 &&
    /id=["'](?:contentDiv|examTableFrame)["'][^>]*class=["'][^"']*ajax_container/i.test(raw);

  return {
    activities: dedupedActivities,
    courseCount: courseNames.size,
    exams: dedupedExams,
    skippedExams,
    periods,
    inferredWeek1Monday,
    maxWeek,
    hint: isEmptyAjaxShell
      ? '这个 HTML 文件是教务系统的空白框架（浏览器选“仅 HTML”保存时不含异步加载的课表）。请改选“网页，全部（Webpage, Complete）”保存，或直接在教务页面 Cmd/Ctrl + A 全选复制粘贴。'
      : undefined,
  };
}

/* ============================================================
 * 上课安排文本片段解析（HTML 与纯文本共用）
 * 示例：
 *   "夏宁宁 星期二 10:05-12:40 [3-18] 国定路梯四 夏宁宁 星期五 10:05-12:40 [3-18] 国定路梯四"
 *   "薛高连 星期二 18:00-19:40 [4] 单[7-11] [18] 国定路梯三 薛高连 星期二 18:00-19:40 [3] [5-6] 双[8-10] [12-17] 在线教学（直播/慕课）"
 * ============================================================ */
const SCHEDULE_ANCHOR = /星期([一二三四五六日天])\s*(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/g;

export function parseScheduleText(
  scheduleText: string,
  meta: { courseCode?: string; courseName: string; lessonNo?: string; teacher?: string; campus?: string },
): EamsActivity[] {
  const text = scheduleText.replace(/\r/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!text) return [];

  const matches = [...text.matchAll(SCHEDULE_ANCHOR)];
  if (matches.length === 0) return [];

  const out: EamsActivity[] = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const next = matches[i + 1];
    const weekday = WEEKDAY_MAP[cur[1]];
    const startTime = normTime(cur[2]);
    const endTime = normTime(cur[3]);
    const afterStart = (cur.index ?? 0) + cur[0].length;

    // 切出当前时段后方的周次与地点，去掉下一段前可能紧跟的教师姓名
    let tail = text.slice(afterStart, next ? next.index : text.length).trim();
    if (next) {
      // 若有换行，下一段前的新行通常是教师名；若是空格拼接，末尾紧跟下一段"星期X"前的词是教师名
      const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1) {
        tail = lines[0];
      } else {
        tail = stripTrailingTeacher(tail, meta.teacher);
      }
    } else {
      tail = tail.split('\n')[0].trim();
    }

    // 尽量从当前段之前的短文本里提取本段教师名
    const beforeStart = i === 0 ? 0 : (matches[i - 1].index ?? 0) + matches[i - 1][0].length;
    const prefix = text.slice(beforeStart, cur.index ?? 0).trim();
    const segTeacher = extractLeadingTeacher(prefix, meta.teacher);

    // 拆出周次部分（如 "[4] 单[7-11] [18]"）和教室部分（如 "国定路梯三"）
    const { weeks, room } = splitWeeksAndRoom(tail);
    if (weeks.length === 0) continue;

    out.push({
      courseCode: meta.courseCode,
      courseName: meta.courseName,
      lessonNo: meta.lessonNo,
      teacher: segTeacher || meta.teacher,
      weekday,
      startTime,
      endTime,
      weeks,
      weekSpec: weeksToWeekSpec(weeks),
      room: room || undefined,
      campus: meta.campus || undefined,
    });
  }
  return out;
}

function stripTrailingTeacher(tail: string, teacher?: string): string {
  const s = tail.trim();
  if (teacher) {
    const full = teacher.trim();
    if (full && s.endsWith(` ${full}`)) return s.slice(0, -full.length).trim();
    for (const t of full.split(/[,，、\s]+/).filter(Boolean)) {
      if (s.endsWith(` ${t}`)) return s.slice(0, -t.length).trim();
    }
  }
  // 常见格式："... 国定路梯四 夏宁宁" -> 最后一个空格后的 2-4 位纯中文/英文人名
  const m = s.match(/^(.+?)\s+([\u4e00-\u9fa5]{2,4}(?:[,，][\u4e00-\u9fa5]{2,4})*)$/);
  if (m && !/(校区|楼|教|梯|室|场|馆|中心|舞台|慕课|直播)/.test(m[2])) {
    return m[1].trim();
  }
  return s;
}

function extractLeadingTeacher(prefix: string, fallback?: string): string | undefined {
  const lastLine = prefix.split('\n').map((s) => s.trim()).filter(Boolean).pop();
  if (!lastLine) return fallback;
  const token = lastLine.split(/\s+/).pop();
  if (token && /^[\u4e00-\u9fa5A-Za-z·]{2,12}$/.test(token) && !/(校区|楼|教|梯|室|场|馆|中心|舞台)/.test(token)) {
    return token;
  }
  return fallback;
}

function splitWeeksAndRoom(tail: string): { weeks: number[]; room: string } {
  // 匹配开头连续的周次 token（例如 "[4] 单[7-11] [18]" 或 "[3-18]" 或 "3-12 14-18"）
  const m = tail.match(/^((?:(?:单|双)?\s*\[\s*\d{1,2}(?:\s*[-–~]\s*\d{1,2})?\s*\]\s*)+)(.*)$/);
  if (m) {
    return { weeks: parseWeekExpression(m[1]), room: m[2].trim() };
  }
  // 兼容不带方括号的周次写法（如 "3-18 国定路梯四" 或 "单7-11 18 二教205"）
  const m2 = tail.match(/^((?:(?:单|双)?\d{1,2}(?:[-–~]\d{1,2})?(?:\s*[（(](?:单|双)周?[）)])?\s+)+)(.*)$/);
  if (m2) {
    return { weeks: parseWeekExpression(m2[1]), room: m2[2].trim() };
  }
  return { weeks: parseWeekExpression(tail), room: '' };
}

/* ============================================================
 * 嵌套感知 HTML 表格解析（栈式状态机，不依赖 DOMParser）
 * 树维教务页面存在外层 <table class="indexpanel"> 包裹内层课表/考试表的情况，
 * 栈式解析保证每个表格只收集自己的直属 <tr> 与 <td>/<th>，绝不会串行或丢表。
 * ============================================================ */

interface HtmlCell {
  text: string;
  id?: string;
  title?: string;
  colspan: number;
}

type HtmlTable = HtmlCell[][];

function extractHtmlTables(rawHtml: string): HtmlTable[] {
  const html = rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const completed: HtmlTable[] = [];
  const stack: {
    rows: HtmlCell[][];
    curRow: HtmlCell[] | null;
    curCell: { attrs: string; start: number } | null;
    nestedDepthInCell: number;
  }[] = [];

  const tokenRe = /<(\/?)(table|tr|td|th)\b([^>]*)>/gi;
  for (const m of html.matchAll(tokenRe)) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? '';
    const idx = m.index ?? 0;
    const end = idx + m[0].length;

    if (tag === 'table') {
      if (!isClose) {
        if (stack.length > 0 && stack[stack.length - 1].curCell) {
          stack[stack.length - 1].nestedDepthInCell++;
        }
        stack.push({ rows: [], curRow: null, curCell: null, nestedDepthInCell: 0 });
      } else if (stack.length > 0) {
        const done = stack.pop()!;
        if (done.curRow?.length) done.rows.push(done.curRow);
        if (done.rows.length) completed.push(done.rows);
        if (stack.length > 0 && stack[stack.length - 1].curCell && stack[stack.length - 1].nestedDepthInCell > 0) {
          stack[stack.length - 1].nestedDepthInCell--;
        }
      }
      continue;
    }

    const top = stack[stack.length - 1];
    if (!top) continue;

    if (tag === 'tr') {
      if (!isClose) {
        if (top.curRow?.length) top.rows.push(top.curRow);
        top.curRow = [];
        top.curCell = null;
      } else {
        if (top.curCell && top.curRow) {
          top.curRow.push(buildCell(top.curCell.attrs, html.slice(top.curCell.start, idx)));
          top.curCell = null;
        }
        if (top.curRow?.length) top.rows.push(top.curRow);
        top.curRow = null;
      }
      continue;
    }

    // td / th
    if (!isClose) {
      if (!top.curRow) top.curRow = [];
      // 容错：未闭合的上一个单元格直接收尾
      if (top.curCell) {
        top.curRow.push(buildCell(top.curCell.attrs, html.slice(top.curCell.start, idx)));
      }
      top.curCell = { attrs, start: end };
    } else if (top.curCell && top.curRow) {
      // 如果单元格内曾嵌套过子 table，把子 table 内容剥离后只留直属文本
      const inner = html.slice(top.curCell.start, idx).replace(/<table\b[\s\S]*?<\/table>/gi, '');
      top.curRow.push(buildCell(top.curCell.attrs, inner));
      top.curCell = null;
    }
  }

  return completed;
}

function attrOf(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return undefined;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function buildCell(attrs: string, innerHtml: string): HtmlCell {
  const cs = Number(attrOf(attrs, 'colspan'));
  return {
    text: cleanCell(innerHtml),
    id: attrOf(attrs, 'id'),
    title: attrOf(attrs, 'title'),
    colspan: Number.isFinite(cs) && cs > 1 ? cs : 1,
  };
}

function cleanCell(html: string): string {
  // HTML 源码里的普通换行是空格，只有 <br>/块级闭合才是真换行
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\u0000')
      .replace(/<\/(?:p|div|li)>/gi, '\u0000')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n\t ]+/g, ' ')
    .split('\u0000')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function htmlToPlainText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:tr|p|div|li)>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, ''),
  ).replace(/\u00a0/g, ' ');
}

const CN_PERIODS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六'];

function parsePeriodNumber(label: string): number | undefined {
  const m = label.match(/(?:第)?(十六|十五|十四|十三|十二|十一|十|一|二|三|四|五|六|七|八|九|\d{1,2})节/);
  if (!m) return undefined;
  const idx = /^\d+$/.test(m[1]) ? Number(m[1]) : CN_PERIODS.indexOf(m[1]) + 1;
  return idx >= 1 && idx <= 20 ? idx : undefined;
}

/** 从树维两行表头网格（第 0 行：第一节..十四节，第 1 行：8:00-8:45..20:45-21:30）或单单元格提取作息表 */
function parsePeriodsFromTables(tables: HtmlTable[]): PeriodSlot[] {
  for (const rows of tables) {
    // 形式 A：两行表头（上财 eams 网格标准形态）
    for (let r = 0; r < Math.min(rows.length - 1, 3); r++) {
      const labels = rows[r].map((c) => parsePeriodNumber(c.text)).filter((n): n is number => n !== undefined);
      const times = rows[r + 1]
        .map((c) => c.text.match(/(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/))
        .filter((m): m is RegExpMatchArray => !!m);
      if (labels.length >= 6 && labels.length === times.length) {
        const slots: PeriodSlot[] = [];
        for (let i = 0; i < labels.length; i++) {
          const start = normTime(times[i][1]);
          const end = normTime(times[i][2]);
          if (start < end) slots.push({ period: labels[i], start, end });
        }
        if (slots.length >= 6) return slots.sort((a, b) => a.period - b.period);
      }
    }
    // 形式 B：节次和时间在同一单元格（部分学校竖排课表）
    const map = new Map<number, PeriodSlot>();
    for (const row of rows) {
      for (const cell of row) {
        const p = parsePeriodNumber(cell.text);
        const tm = cell.text.match(/(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/);
        if (p && tm && !map.has(p)) {
          const start = normTime(tm[1]);
          const end = normTime(tm[2]);
          if (start < end) map.set(p, { period: p, start, end });
        }
      }
    }
    if (map.size >= 6) return [...map.values()].sort((a, b) => a.period - b.period);
  }
  return [];
}

function parsePeriodsFromText(text: string): PeriodSlot[] {
  const map = new Map<number, PeriodSlot>();
  const re = /(?:第)?(十六|十五|十四|十三|十二|十一|十|一|二|三|四|五|六|七|八|九|\d{1,2})节[\s\S]{0,12}?(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/g;
  for (const m of text.matchAll(re)) {
    const idx = /^\d+$/.test(m[1]) ? Number(m[1]) : CN_PERIODS.indexOf(m[1]) + 1;
    if (idx < 1 || idx > 20 || map.has(idx)) continue;
    const start = normTime(m[2]);
    const end = normTime(m[3]);
    if (start < end) map.set(idx, { period: idx, start, end });
  }
  return [...map.values()].sort((a, b) => a.period - b.period);
}

function findHeaderRow(rows: HtmlTable, predicate: (texts: string[]) => boolean): number {
  for (let i = 0; i < Math.min(rows.length, 4); i++) {
    if (predicate(rows[i].map((c) => c.text))) return i;
  }
  return -1;
}

function parseCoursesFromTables(tables: HtmlTable[]): EamsActivity[] {
  const out: EamsActivity[] = [];
  for (const rows of tables) {
    const hdrIdx = findHeaderRow(rows, (h) => h.some((c) => c.includes('课程名称')) && h.some((c) => c.includes('上课安排') || c.includes('排课')));
    if (hdrIdx < 0) continue;

    const header = rows[hdrIdx].map((c) => c.text);
    const nameIdx = header.findIndex((c) => c.includes('课程名称'));
    const schedIdx = header.findIndex((c) => c.includes('上课安排') || c.includes('排课'));
    const codeIdx = header.findIndex((c) => c.includes('课程代码'));
    const lessonIdx = header.findIndex((c) => c.includes('课程序号'));
    const teacherIdx = header.findIndex((c) => c === '教师' || c.includes('任课教师'));
    const campusIdx = header.findIndex((c) => c.includes('校区'));

    for (let i = hdrIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const courseName = r[nameIdx]?.text.trim();
      const scheduleText = r[schedIdx]?.text.trim();
      if (!courseName || !scheduleText) continue;
      out.push(
        ...parseScheduleText(scheduleText, {
          courseCode: codeIdx >= 0 ? r[codeIdx]?.text.trim() : undefined,
          courseName,
          lessonNo: lessonIdx >= 0 ? r[lessonIdx]?.text.trim() : undefined,
          teacher: teacherIdx >= 0 ? r[teacherIdx]?.text.trim() : undefined,
          campus: campusIdx >= 0 ? r[campusIdx]?.text.trim() : undefined,
        }),
      );
    }
  }
  return out;
}

/** 兜底：若页面只包含网格（td[id^="TD"]，title="教师 课程名(课程序号);(周次,教室)"），也能完整解析 */
function parseGridCellsFromTables(tables: HtmlTable[], periods: PeriodSlot[]): EamsActivity[] {
  const perDay = periods.length || 14;
  const out: EamsActivity[] = [];
  for (const rows of tables) {
    for (const row of rows) {
      for (const cell of row) {
        if (!cell.id || !/^TD(\d+)_\d+$/.test(cell.id) || !cell.title) continue;
        const idx = Number(cell.id.match(/^TD(\d+)_/)![1]);
        const weekday = (Math.floor(idx / perDay) + 1) as Weekday;
        const startP = (idx % perDay) + 1;
        const endP = startP + cell.colspan - 1;
        const pStart = periods.find((p) => p.period === startP);
        const pEnd = periods.find((p) => p.period === endP);
        if (weekday < 1 || weekday > 7 || !pStart || !pEnd) continue;

        // 示例 title: "教师B 军事理论(0381);(3 5-6 双8-10 12-17,在线教学（直播/慕课）);(4 单7-11 18,国定路梯三)"
        const parts = cell.title.split(';').map((s) => s.trim()).filter(Boolean);
        let curCourse = '';
        let curTeacher: string | undefined;
        let curLessonNo: string | undefined;

        for (const part of parts) {
          const sched = part.match(/^\(([^,]+),\s*(.*)\)$/);
          if (sched && curCourse) {
            const weeks = parseWeekExpression(sched[1]);
            if (weeks.length > 0) {
              out.push({
                courseName: curCourse,
                lessonNo: curLessonNo,
                teacher: curTeacher,
                weekday,
                startTime: pStart.start,
                endTime: pEnd.end,
                weeks,
                weekSpec: weeksToWeekSpec(weeks),
                room: sched[2].trim() || undefined,
              });
            }
            continue;
          }
          const head = part.match(/^(?:([^\s]+)\s+)?(.+?)\(([^)]+)\)$/);
          if (head) {
            curTeacher = head[1]?.trim() || undefined;
            curCourse = head[2].trim();
            curLessonNo = head[3].trim();
          }
        }
      }
    }
  }
  return out;
}

function parseExamsFromTables(tables: HtmlTable[]): { exams: EamsExam[]; skipped: { courseName: string; reason: string }[] } {
  const exams: EamsExam[] = [];
  const skipped: { courseName: string; reason: string }[] = [];
  for (const rows of tables) {
    const hdrIdx = findHeaderRow(rows, (h) => h.some((c) => c.includes('课程名称')) && h.some((c) => c.includes('考试日期') || c.includes('考试安排')));
    if (hdrIdx < 0) continue;

    const header = rows[hdrIdx].map((c) => c.text);
    const nameIdx = header.findIndex((c) => c.includes('课程名称'));
    const dateIdx = header.findIndex((c) => c.includes('考试日期') || c.includes('考试时间'));
    const arrIdx = header.findIndex((c) => c.includes('考试安排'));
    const lessonIdx = header.findIndex((c) => c.includes('课程序号'));
    const groupIdx = header.findIndex((c) => c.includes('排考组') || c.includes('考试类型'));
    const roomIdx = header.findIndex((c) => c.includes('考试地点') || c.includes('考场'));
    const seatIdx = header.findIndex((c) => c.includes('座位'));

    const hasLeadingEmpty = header[0] === '';
    for (let i = hdrIdx + 1; i < rows.length; i++) {
      // 按 colspan 展开逻辑列，彻底消除 colspan="3" 造成的列偏移
      const expanded: string[] = [];
      for (const cell of rows[i]) {
        expanded.push(cell.text);
        for (let k = 1; k < cell.colspan; k++) expanded.push('');
      }
      const joined = expanded.join(' ');
      if (!joined.trim() || joined.includes('重要通知')) continue;

      const offset = hasLeadingEmpty && /^\d{3,6}$/.test(expanded[0] ?? '') ? -1 : 0;
      const at = (idx: number) => (idx >= 0 ? (expanded[idx + offset]?.trim() ?? '') : '');

      const courseName = at(nameIdx);
      if (!courseName) continue;
      const examGroup = at(groupIdx) || undefined;

      if (joined.includes('尚未发布')) {
        skipped.push({ courseName, reason: examGroup ? `${examGroup}（考试情况尚未发布）` : '考试情况尚未发布' });
        continue;
      }

      const schedStr = [at(dateIdx), at(arrIdx)].filter(Boolean).join(' ');
      const parsed = parseExamTimeLine(schedStr);
      if (!parsed) {
        skipped.push({ courseName, reason: '未识别到具体考试日期与时间' });
        continue;
      }

      exams.push({
        lessonNo: at(lessonIdx) || undefined,
        courseName,
        examGroup,
        ...parsed,
        room: at(roomIdx) || undefined,
        seat: at(seatIdx) || undefined,
      });
    }
  }
  return { exams, skipped };
}

/* ============================================================
 * 纯文本复制粘贴解析（适配树维教务 Chrome / Safari 全选复制格式）
 * ============================================================ */

function parseCoursesFromText(text: string): EamsActivity[] {
  const out: EamsActivity[] = [];
  // 切分成课程块：每门课在复制文本中通常以 "<课程代码 5-8位数字>\t<课程名称>\t..." 开头
  const lines = text.replace(/\r/g, '\n').split('\n');
  let cur: { courseCode?: string; courseName: string; lessonNo?: string; teacher?: string; campus?: string; schedLines: string[] } | null = null;

  const flush = () => {
    if (!cur || !cur.schedLines.length) return;
    out.push(
      ...parseScheduleText(cur.schedLines.join('\n'), {
        courseCode: cur.courseCode,
        courseName: cur.courseName,
        lessonNo: cur.lessonNo,
        teacher: cur.teacher,
        campus: cur.campus,
      }),
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 匹配课程摘要首行：例如 "100693\t数学分析I\t学科共同课\t6\t\t\t\t0412" 或 "1\t100693\t数学分析I\t..."
    const rowStart = rawLine.match(/^\s*(?:\d{1,2}\t+)?([A-Za-z0-9]{5,10})\t+([^\t]+)\t+([^\t]+)\t+(\d+(?:\.\d+)?)(?:\t+([^\t]*))?/);
    if (rowStart && !/^\d{4}-\d{2}-\d{2}/.test(rowStart[1])) {
      flush();
      cur = {
        courseCode: rowStart[1].trim(),
        courseName: rowStart[2].trim(),
        lessonNo: rowStart[5]?.trim() || undefined,
        schedLines: [],
      };
      // 如果同一行已经带了上课安排（整行 Tab 粘贴），也一并收入
      if (SCHEDULE_ANCHOR.test(rawLine)) {
        SCHEDULE_ANCHOR.lastIndex = 0;
        cur.schedLines.push(rawLine);
      }
      continue;
    }

    if (!cur) continue;

    if (SCHEDULE_ANCHOR.test(line)) {
      SCHEDULE_ANCHOR.lastIndex = 0;
      cur.schedLines.push(line);
      continue;
    }
    if (/(?:国定路|武东路|中山北一路|其他)校区/.test(line)) {
      cur.campus = line.replace(/\s+/g, '');
      continue;
    }
    if (!cur.teacher && /^[\u4e00-\u9fa5A-Za-z·,，]{2,16}$/.test(line) && !/^(中文|外语|双语|全英文|混|正常|重修|免修)$/.test(line)) {
      cur.teacher = line;
    }
  }
  flush();
  return out;
}

function parseExamsFromText(text: string): { exams: EamsExam[]; skipped: { courseName: string; reason: string }[] } {
  const exams: EamsExam[] = [];
  const skipped: { courseName: string; reason: string }[] = [];

  const normalized = text.replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((l) => l.trim()).filter(Boolean);

  // 模式 A：单行 Tab 分隔（如从 Excel 或表格直接整行复制）
  // 例如：0468\t高等代数I\t提前考\t2026-12-15\t2026-12-15 15:30-17:30 第16周 星期二\t二教405\t正常\t无
  for (const line of lines) {
    if (line.includes('重要通知')) break;
    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.trim());
      if (cols.some((c) => c.includes('课程名称'))) continue;
      const timeHit = cols.map(parseExamTimeLine).find(Boolean);
      const lessonIdx = cols.findIndex((c) => /^\d{3,6}$/.test(c));
      if (timeHit && lessonIdx >= 0 && cols[lessonIdx + 1]) {
        const courseName = cols[lessonIdx + 1];
        const examGroup = cols[lessonIdx + 2] && !/^\d{4}-\d{2}-\d{2}/.test(cols[lessonIdx + 2]) ? cols[lessonIdx + 2] : undefined;
        const arrIdx = cols.findIndex((c) => /\d{1,2}:\d{2}\s*[-–~]\s*\d{1,2}:\d{2}/.test(c));
        const roomCand = arrIdx >= 0 ? cols[arrIdx + 1] : undefined;
        const room = roomCand && !/^(正常|无|尚未发布|\[)/.test(roomCand) ? roomCand : undefined;
        exams.push({ lessonNo: cols[lessonIdx], courseName, examGroup, ...timeHit, room });
        continue;
      }
      if (line.includes('尚未发布') && lessonIdx >= 0 && cols[lessonIdx + 1]) {
        skipped.push({ courseName: cols[lessonIdx + 1], reason: cols[lessonIdx + 2] ? `${cols[lessonIdx + 2]}（考试情况尚未发布）` : '考试情况尚未发布' });
      }
    }
  }
  if (exams.length > 0 || skipped.length > 0) return { exams, skipped };

  // 模式 B：多行换行粘贴（树维教务 innerText 每单元格可能占一行）
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('重要通知')) break;
    if (!/^\d{3,6}$/.test(line)) continue;
    const lessonNo = line;
    const courseName = lines[i + 1];
    if (!courseName || /^\d{3,6}$/.test(courseName) || courseName.includes('课程')) continue;
    // 向后最多扫描 8 行直到下一个课程序号
    const chunk: string[] = [];
    let j = i + 2;
    while (j < lines.length && j < i + 10 && !/^\d{3,6}$/.test(lines[j]) && !lines[j].includes('重要通知')) {
      chunk.push(lines[j]);
      j++;
    }
    const joined = chunk.join(' ');
    const examGroup = chunk[0] && !/^\d{4}-\d{2}-\d{2}/.test(chunk[0]) && !chunk[0].includes('尚未发布') ? chunk[0] : undefined;
    if (joined.includes('尚未发布')) {
      skipped.push({ courseName, reason: examGroup ? `${examGroup}（考试情况尚未发布）` : '考试情况尚未发布' });
      i = j - 1;
      continue;
    }
    const timeHit = parseExamTimeLine(joined);
    if (timeHit) {
      const timeIdx = chunk.findIndex((c) => /\d{1,2}:\d{2}\s*[-–~]\s*\d{1,2}:\d{2}/.test(c));
      const roomCand = timeIdx >= 0 ? chunk[timeIdx + 1] : undefined;
      const room = roomCand && !/^(正常|无|\[)/.test(roomCand) ? roomCand : undefined;
      exams.push({ lessonNo, courseName, examGroup, ...timeHit, room });
      i = j - 1;
    }
  }

  return { exams, skipped };
}

function parseExamTimeLine(s: string): { date: LocalDate; startTime: LocalTime; endTime: LocalTime; week?: number; weekday?: Weekday } | undefined {
  const m = s.match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})(?:\s*第\s*(\d{1,2})\s*周)?(?:\s*星期([一二三四五六日天]))?/);
  if (!m) return undefined;
  return {
    date: m[1] as LocalDate,
    startTime: normTime(m[2]),
    endTime: normTime(m[3]),
    week: m[4] ? Number(m[4]) : undefined,
    weekday: m[5] ? WEEKDAY_MAP[m[5]] : undefined,
  };
}

function inferWeek1Monday(exams: EamsExam[]): LocalDate | undefined {
  const counts = new Map<string, number>();
  for (const e of exams) {
    if (!e.week || e.week < 1 || e.week > 30) continue;
    const w1 = addDays(mondayOf(e.date), -(e.week - 1) * 7);
    counts.set(w1, (counts.get(w1) ?? 0) + 1);
  }
  let best: LocalDate | undefined;
  let max = 0;
  for (const [d, n] of counts) {
    if (n > max) {
      max = n;
      best = d as LocalDate;
    }
  }
  return best;
}

function dedupeActivities(list: EamsActivity[]): EamsActivity[] {
  const seen = new Set<string>();
  return list.filter((a) => {
    const key = `${a.courseName}|${a.weekday}|${a.startTime}|${a.endTime}|${a.weeks.join(',')}|${a.room ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupeExams(list: EamsExam[]): EamsExam[] {
  const seen = new Set<string>();
  return list.filter((e) => {
    const key = `${e.courseName}|${e.date}|${e.startTime}|${e.endTime}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
