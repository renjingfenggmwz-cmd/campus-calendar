/**
 * AI 解析流水线：调用 → JSON 解析 → Zod 校验（失败可自动修复一次）
 *               → 映射为领域输入 → 本地二次校验 → 本地冲突检测 → 生成 Draft
 *
 * 原则：AI 负责“理解文字”，确定性的事（日期合法性、冲突）全部由本地代码重算。
 * 结果只进 drafts 表，由用户在预览中逐条确认后，DraftService 才写入正式表。
 */
import type {
  ConflictHit,
  Draft,
  DraftInputKind,
  DraftItem,
  EventInput,
  Id,
  Instant,
  LocalDate,
  LocalDateTime,
  Occurrence,
  Recurrence,
  Reminder,
  Tag,
  TaskInput,
  Weekday,
} from '../../core/model/types';
import { conflictsWith } from '../../core/time/conflicts';
import { dateOf, isLocalDateTime } from '../../core/time/tz';
import { validateInput } from '../../core/model/validate';
import { buildUserMessage, PROMPT_VERSION, SYSTEM_PROMPT, type PromptContext } from './prompt';
import { aiResponseSchema, type AiItem, type AiResponse } from './schema';

export interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string; // 'https://api.deepseek.com'
  model: string; // 'deepseek-chat'
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface PipelineDeps {
  newId: () => Id;
  now: () => Instant;
  semesterId?: Id;
  defaultReminders: Partial<Record<Tag, Reminder[]>>;
  /** 查询某时间范围内已展开的日程（由 core 的重复规则展开器提供） */
  occurrencesBetween: (from: LocalDateTime, to: LocalDateTime) => Promise<Occurrence[]>;
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/* ============================================================
 * 入口
 * ============================================================ */
export async function parseToDraft(
  input: { kind: DraftInputKind; text: string; announcementKey?: string },
  promptCtx: PromptContext,
  cfg: DeepSeekConfig,
  deps: PipelineDeps,
): Promise<Draft> {
  const t0 = Date.now();
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserMessage(promptCtx, input) },
  ];
  const draftBase = {
    id: deps.newId(),
    createdAt: deps.now(),
    input: { kind: input.kind, raw: input.text, announcementKey: input.announcementKey },
  };

  let raw = '';
  let usage: Draft['meta']['usage'];
  try {
    let parsed: AiResponse | undefined;
    // 最多 2 次：第 2 次把校验错误回传给模型让它自我修正
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      const r = await chat(messages, cfg);
      raw = r.content;
      usage = r.usage;
      const result = safeParse(raw);
      if (result.ok) {
        parsed = result.value;
      } else {
        messages.push(
          { role: 'assistant', content: raw || '(空)' },
          { role: 'user', content: `上面的 json 不符合要求：${result.error}。请只输出修正后的完整 json。` },
        );
      }
    }
    if (!parsed) throw new Error('AI 输出两次均未通过校验');

    const items: DraftItem[] = [];
    for (const ai of parsed.items) items.push(await toDraftItem(ai, deps));

    return {
      ...draftBase,
      status: 'pending',
      items,
      questions: parsed.questions,
      summary: parsed.summary,
      meta: { model: cfg.model, promptVersion: PROMPT_VERSION, latencyMs: Date.now() - t0, usage, rawResponse: raw },
    };
  } catch (e) {
    // 失败也落一条 Draft，用户能看到原文与错误，可以重试
    return {
      ...draftBase,
      status: 'failed',
      items: [],
      questions: [],
      meta: {
        model: cfg.model,
        promptVersion: PROMPT_VERSION,
        latencyMs: Date.now() - t0,
        usage,
        rawResponse: raw,
        error: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/* ============================================================
 * DeepSeek 调用（OpenAI 兼容接口）
 * ============================================================ */
async function chat(messages: ChatMessage[], cfg: DeepSeekConfig) {
  const f = cfg.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 45_000);
  try {
    const res = await f(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 4096,
        stream: false,
      }),
      signal: ctrl.signal,
    });
    if (res.status === 401) throw new Error('DeepSeek API Key 无效');
    if (res.status === 402) throw new Error('DeepSeek 账户余额不足');
    if (res.status === 429) throw new Error('请求过于频繁，请稍后再试');
    if (!res.ok) throw new Error(`DeepSeek ${res.status}`);
    const body = (await res.json()) as {
      choices: { message: { content: string | null }; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const choice = body.choices[0];
    if (choice?.finish_reason === 'length') throw new Error('输出被截断，请缩短输入后重试');
    return {
      // JSON Mode 偶发返回空 content，交给上层重试
      content: choice?.message.content ?? '',
      usage: body.usage && { promptTokens: body.usage.prompt_tokens, completionTokens: body.usage.completion_tokens },
    };
  } finally {
    clearTimeout(timer);
  }
}

function safeParse(raw: string): { ok: true; value: AiResponse } | { ok: false; error: string } {
  if (!raw.trim()) return { ok: false, error: '输出为空' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: '不是合法 JSON' };
  }
  const r = aiResponseSchema.safeParse(json);
  if (r.success) return { ok: true, value: r.data };
  const msg = r.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.')}: ${i.message}`)
    .join('；');
  return { ok: false, error: msg };
}

/* ============================================================
 * 映射 + 本地校验 + 冲突检测
 * ============================================================ */
async function toDraftItem(ai: AiItem, deps: PipelineDeps): Promise<DraftItem> {
  const warnings: string[] = [];
  const extraErrors: string[] = [];
  const reminders = deps.defaultReminders[ai.tag] ?? [];
  let proposed: EventInput | TaskInput;

  if (ai.kind === 'event') {
    proposed = {
      type: 'event',
      subtype: isEventSubtype(ai.subtype) ? ai.subtype : 'other',
      tag: ai.tag,
      title: ai.title,
      notes: ai.notes ?? undefined,
      allDay: ai.allDay,
      start: (ai.start ?? '') as LocalDateTime,
      end: (ai.end ?? '') as LocalDateTime,
      location: ai.location ?? undefined,
      recurrence: toRecurrence(ai.recurrence, deps.semesterId, warnings),
      exam: ai.exam
        ? {
            examType: ai.exam.examType,
            room: ai.exam.room ?? undefined,
            seat: ai.exam.seat ?? undefined,
            bring: ai.exam.bring,
            openBook: ai.exam.openBook ?? undefined,
          }
        : undefined,
      reminders,
    };
  } else {
    // 正则能过、但日期本身不存在（如 2026-02-30）的情况
    if (ai.due != null && !isLocalDateTime(ai.due)) extraErrors.push('截止时间格式错误');
    proposed = {
      type: 'task',
      subtype: isTaskSubtype(ai.subtype) ? ai.subtype : 'other',
      tag: ai.tag,
      title: ai.title,
      notes: ai.notes ?? undefined,
      status: 'todo',
      due: isLocalDateTime(ai.due) ? ai.due : undefined,
      dueAllDay: ai.dueAllDay,
      priority: ai.priority as 0 | 1 | 2 | 3,
      subtasks: ai.subtasks.map((s, i) => ({
        id: deps.newId(),
        title: s.title,
        done: false,
        due: isLocalDateTime(s.due) ? s.due : undefined,
        order: i,
      })),
      reminders,
    };
  }

  const v = validateInput(proposed);
  const validation = { errors: [...extraErrors, ...v.errors], warnings: [...warnings, ...v.warnings] };

  return {
    id: deps.newId(),
    proposed,
    confidence: ai.confidence,
    evidence: ai.evidence ?? undefined,
    assumptions: ai.assumptions,
    validation,
    conflicts: validation.errors.length === 0 ? await findDraftConflicts(proposed, deps.occurrencesBetween) : [],
    alternatives: ai.alternatives.filter((a) => isLocalDateTime(a.start) && isLocalDateTime(a.end)) as DraftItem['alternatives'],
    decision: 'pending',
  };
}

/** 草稿条目与现有日程的冲突（重复类的课表录入不做逐次检测） */
export async function findDraftConflicts(
  input: EventInput | TaskInput,
  occurrencesBetween: PipelineDeps['occurrencesBetween'],
): Promise<ConflictHit[]> {
  if (input.type !== 'event' || input.recurrence || input.allDay) return [];
  const existing = await occurrencesBetween(input.start, input.end);
  const candidate: Occurrence = {
    eventId: '(draft)' as Id,
    originDate: dateOf(input.start),
    start: input.start,
    end: input.end,
    allDay: input.allDay,
    title: input.title,
    tag: input.tag,
    subtype: input.subtype,
    location: input.location,
  };
  return conflictsWith(candidate, existing);
}

function toRecurrence(r: AiItem['recurrence'], semesterId: Id | undefined, warnings: string[]): Recurrence | undefined {
  if (!r) return undefined;
  if (r.kind === 'teachingWeek') {
    if (!semesterId) {
      warnings.push('尚未配置学期，教学周重复规则已忽略');
      return undefined;
    }
    return {
      kind: 'teachingWeek',
      semesterId,
      weekday: r.weekday as Weekday,
      weeks: { from: r.weeksFrom, to: r.weeksTo, parity: r.parity, exclude: r.exclude },
    };
  }
  return {
    kind: r.kind,
    interval: r.interval,
    byWeekday: r.byWeekday as Weekday[] | undefined,
    until: r.until ? (r.until as LocalDate) : undefined,
  };
}

const EVENT_SUBTYPES = ['class', 'exam', 'meeting', 'social', 'routine', 'other'] as const;
const TASK_SUBTYPES = ['assignment', 'quiz', 'monitorDuty', 'personal', 'other'] as const;
const isEventSubtype = (s: string): s is EventInput['subtype'] => (EVENT_SUBTYPES as readonly string[]).includes(s);
const isTaskSubtype = (s: string): s is TaskInput['subtype'] => (TASK_SUBTYPES as readonly string[]).includes(s);
