/**
 * AI 输出的 JSON 结构（对 AI 友好的“扁平版”），由 normalize.ts 映射成领域模型。
 * 刻意不让 AI 直接输出完整的 CalendarEvent/Task：
 *   - 字段越少，模型越稳；
 *   - id、时间戳、rangeStart 这些由本地生成，AI 没必要也不该碰。
 */
import { z } from 'zod';

const localDT = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, '格式须为 YYYY-MM-DDTHH:mm');
const localD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const tag = z.enum(['academic', 'deadline', 'monitor', 'life']);

const recurrence = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('teachingWeek'),
      weekday: z.number().int().min(1).max(7),
      weeksFrom: z.number().int().min(1),
      weeksTo: z.number().int().min(1),
      parity: z.enum(['all', 'odd', 'even']).default('all'),
      exclude: z.array(z.number().int()).default([]),
    }),
    z.object({
      kind: z.enum(['daily', 'weekly']),
      interval: z.number().int().min(1).default(1),
      byWeekday: z.array(z.number().int().min(1).max(7)).optional(),
      until: localD.nullish(),
    }),
  ])
  .nullish();

export const aiItemSchema = z.object({
  kind: z.enum(['event', 'task']),
  tag,
  subtype: z.enum([
    'class', 'exam', 'meeting', 'social', 'routine', 'other', // event
    'assignment', 'quiz', 'monitorDuty', 'personal', // task
  ]),
  title: z.string().min(1).max(60),
  notes: z.string().nullish(),
  // event
  start: localDT.nullish(),
  end: localDT.nullish(),
  allDay: z.boolean().default(false),
  location: z.string().nullish(),
  recurrence,
  exam: z
    .object({
      examType: z.enum(['final', 'midterm', 'quiz', 'makeup', 'other']).default('other'),
      room: z.string().nullish(),
      seat: z.string().nullish(),
      bring: z.array(z.string()).default([]),
      openBook: z.boolean().nullish(),
    })
    .nullish(),
  // task
  due: localDT.nullish(),
  dueAllDay: z.boolean().default(false),
  priority: z.number().int().min(0).max(3).default(1),
  subtasks: z
    .array(z.object({ title: z.string().min(1), due: localDT.nullish() }))
    .max(12)
    .default([]),
  // 元信息
  confidence: z.number().min(0).max(1),
  evidence: z.string().max(300).nullish(),
  assumptions: z.array(z.string()).default([]),
  alternatives: z
    .array(z.object({ start: localDT, end: localDT, reason: z.string() }))
    .max(3)
    .default([]),
});

export const aiResponseSchema = z.object({
  items: z.array(aiItemSchema).max(20),
  questions: z.array(z.string()).max(5).default([]),
  summary: z.string().max(200).default(''),
});

export type AiItem = z.infer<typeof aiItemSchema>;
export type AiResponse = z.infer<typeof aiResponseSchema>;
