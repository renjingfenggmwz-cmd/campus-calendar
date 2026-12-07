/**
 * 领域输入的本地校验：AI 草稿、手动新建、备份导入共用同一套规则。
 * errors 阻止写入；warnings 只提示。
 */
import { isLocalDateTime, localToMinutes } from '../time/tz';
import type { EventInput, TaskInput } from './types';

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

export class ValidationError extends Error {
  constructor(public result: ValidationResult) {
    super(result.errors.join('；'));
  }
}

export function validateInput(input: EventInput | TaskInput): ValidationResult {
  return input.type === 'event' ? validateEvent(input) : validateTask(input);
}

function validateEvent(ev: EventInput): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!ev.title.trim()) errors.push('标题不能为空');
  const okStart = isLocalDateTime(ev.start);
  const okEnd = isLocalDateTime(ev.end);
  if (!okStart) errors.push('缺少有效的开始时间');
  if (!okEnd) errors.push('缺少有效的结束时间');
  if (okStart && okEnd) {
    const dur = localToMinutes(ev.end) - localToMinutes(ev.start);
    if (dur < 0) errors.push('结束时间早于开始时间');
    else if (dur > 7 * 24 * 60 && !ev.allDay) warnings.push('持续超过 7 天，确认不是全天事件吗？');
  }
  if (ev.allDay && okStart && !ev.start.endsWith('T00:00')) warnings.push('全天事件的开始时间应为 00:00');
  if (ev.recurrence?.kind === 'teachingWeek') {
    const w = ev.recurrence.weeks;
    if (w.from > w.to) errors.push('起始周不能晚于结束周');
  }
  if (ev.subtype === 'exam' && !ev.location && !ev.exam?.room) warnings.push('考试还没有考场信息');
  return { errors, warnings };
}

function validateTask(t: TaskInput): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!t.title.trim()) errors.push('标题不能为空');
  if (t.due !== undefined && !isLocalDateTime(t.due)) errors.push('截止时间格式错误');
  if (t.due === undefined) warnings.push('没有截止时间');
  for (const s of t.subtasks) {
    if (s.due !== undefined && !isLocalDateTime(s.due)) errors.push(`子任务“${s.title}”的时间格式错误`);
    else if (s.due && t.due && isLocalDateTime(t.due) && localToMinutes(s.due) > localToMinutes(t.due)) {
      warnings.push(`子任务“${s.title}”晚于总截止时间`);
    }
  }
  return { errors, warnings };
}
