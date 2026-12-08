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
    const htmlPeriods = parsePeriodsFromHtml(raw);
    if (htmlPeriods.length >= 6) periods = htmlPeriods;
    activities.push(...parseCoursesFromHtml(raw));
    const ex = parseExamsFromHtml(raw);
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

  return {
    activities: dedupedActivities,
    courseCount: courseNames.size,
    exams: dedupedExams,
    skippedExams,
    periods,
    inferredWeek1Monday,
    maxWeek,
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
    for (const t of teacher.split(/[,，、\s]+/).filter(Boolean)) {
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
 * HTML 解析（不依赖 DOMParser）
 * ============================================================ */

function parseTables(html: string): string[][][] {
  const tables: string[][][] = [];
  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  for (const tm of html.matchAll(tableRe)) {
    const rows: string[][] = [];
    for (const rm of tm[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells: string[] = [];
      for (const cm of rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)) {
        cells.push(cleanCell(cm[1]));
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

function cleanCell(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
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
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:tr|p|div|li)>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, ''),
  ).replace(/\u00a0/g, ' ');
}

function parsePeriodsFromHtml(html: string): PeriodSlot[] {
  return parsePeriodsFromText(htmlToPlainText(html));
}

function parsePeriodsFromText(text: string): PeriodSlot[] {
  const cn = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六'];
  const map = new Map<number, PeriodSlot>();
  const re = /(?:第)?(十六|十五|十四|十三|十二|十一|十|一|二|三|四|五|六|七|八|九|\d{1,2})节[\s\S]{0,12}?(\d{1,2}:\d{2})\s*[-–~]\s*(\d{1,2}:\d{2})/g;
  for (const m of text.matchAll(re)) {
    const idx = /^\d+$/.test(m[1]) ? Number(m[1]) : cn.indexOf(m[1]) + 1;
    if (idx < 1 || idx > 20 || map.has(idx)) continue;
    const start = normTime(m[2]);
    const end = normTime(m[3]);
    if (start < end) map.set(idx, { period: idx, start, end });
  }
  return [...map.values()].sort((a, b) => a.period - b.period);
}

function parseCoursesFromHtml(html: string): EamsActivity[] {
  const out: EamsActivity[] = [];
  for (const rows of parseTables(html)) {
    const header = rows[0];
    const nameIdx = header.findIndex((c) => c.includes('课程名称'));
    const schedIdx = header.findIndex((c) => c.includes('上课安排') || c.includes('排课'));
    if (nameIdx < 0 || schedIdx < 0) continue;

    const codeIdx = header.findIndex((c) => c.includes('课程代码'));
    const lessonIdx = header.findIndex((c) => c.includes('课程序号'));
    const teacherIdx = header.findIndex((c) => c === '教师' || c.includes('任课教师'));
    const campusIdx = header.findIndex((c) => c.includes('校区'));

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const courseName = r[nameIdx]?.trim();
      const scheduleText = r[schedIdx]?.trim();
      if (!courseName || !scheduleText) continue;
      out.push(
        ...parseScheduleText(scheduleText, {
          courseCode: codeIdx >= 0 ? r[codeIdx]?.trim() : undefined,
          courseName,
          lessonNo: lessonIdx >= 0 ? r[lessonIdx]?.trim() : undefined,
          teacher: teacherIdx >= 0 ? r[teacherIdx]?.trim() : undefined,
          campus: campusIdx >= 0 ? r[campusIdx]?.trim() : undefined,
        }),
      );
    }
  }
  return out;
}

function parseExamsFromHtml(html: string): { exams: EamsExam[]; skipped: { courseName: string; reason: string }[] } {
  const exams: EamsExam[] = [];
  const skipped: { courseName: string; reason: string }[] = [];
  for (const rows of parseTables(html)) {
    const header = rows[0];
    const nameIdx = header.findIndex((c) => c.includes('课程名称'));
    const dateIdx = header.findIndex((c) => c.includes('考试日期') || c.includes('考试时间'));
    const arrIdx = header.findIndex((c) => c.includes('考试安排'));
    if (nameIdx < 0 || (dateIdx < 0 && arrIdx < 0)) continue;

    const lessonIdx = header.findIndex((c) => c.includes('课程序号'));
    const groupIdx = header.findIndex((c) => c.includes('排考组') || c.includes('考试类型'));
    const roomIdx = header.findIndex((c) => c.includes('考试地点') || c.includes('考场'));
    const seatIdx = header.findIndex((c) => c.includes('座位'));

    // 注意：第一列可能是单选框空列，部分未发布行省略了单选框导致列数偏少
    const hasLeadingEmpty = header[0] === '';
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const joined = r.join(' ');
      if (!joined.trim() || joined.includes('重要通知')) continue;

      const offset = hasLeadingEmpty && /^\d{3,6}$/.test(r[0] ?? '') ? -1 : 0;
      const at = (idx: number) => (idx >= 0 ? r[idx + offset]?.trim() ?? '' : '');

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
