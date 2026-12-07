/** AI 编排：组上下文 → 调 DeepSeek → 草稿入库（只进 drafts 表） */
import type { Draft, DraftInputKind } from '../core/model/types';
import { addDays, dateOf, instantToLocal } from '../core/time/tz';
import { buildPromptContext } from '../integrations/deepseek/context';
import { parseToDraft } from '../integrations/deepseek/pipeline';
import { eventsTouching } from '../data/queries';
import type { ServiceDeps } from './deps';
import type { EventService } from './events';
import type { SettingsService } from './settings';

export class AiNotConfiguredError extends Error {}

/** 输入过长会截断，避免费用失控和超出上下文 */
const MAX_INPUT_CHARS = 8000;

export function createAiService(deps: ServiceDeps, settings: SettingsService, events: EventService) {
  const { db, clock, newId, secrets } = deps;

  async function parse(text: string, kind: DraftInputKind = 'text', announcementKey?: string): Promise<Draft> {
    const s = await settings.get();
    const apiKey = await secrets.get('deepseekApiKey');
    if (!s.ai.enabled) throw new AiNotConfiguredError('请先在设置中开启 AI 秘书');
    if (!apiKey) throw new AiNotConfiguredError('请先填写 DeepSeek API Key');
    const input = text.trim().slice(0, MAX_INPUT_CHARS);
    if (!input) throw new Error('输入为空');

    const nowLocal = instantToLocal(clock.now(), s.timezone);
    const today = dateOf(nowLocal);
    const [evts, semesters, courses] = await Promise.all([
      eventsTouching(db, today, addDays(today, s.ai.contextDays)),
      db.semesters.toArray(),
      db.courses.toArray(),
    ]);
    const ctx = buildPromptContext({ now: nowLocal, settings: s, semesters, activeSemesterId: s.activeSemesterId, events: evts, courses });

    const draft = await parseToDraft(
      { kind, text: input, announcementKey },
      ctx,
      { apiKey, baseUrl: s.ai.baseUrl, model: s.ai.model, fetchImpl: deps.fetchImpl },
      {
        newId,
        now: clock.now,
        semesterId: s.activeSemesterId,
        defaultReminders: s.defaultReminders,
        occurrencesBetween: events.occurrencesBetween,
      },
    );
    await db.drafts.put(draft);
    return draft;
  }

  /** 把一条 Canvas 公告交给 AI 提炼；没有可提取内容时直接标记为 ignored */
  async function extractAnnouncement(externalKey: string): Promise<Draft> {
    const ann = await db.announcements.get(externalKey);
    if (!ann) throw new Error('公告不存在');
    await db.announcements.update(externalKey, { aiStatus: 'queued' });
    const course = ann.courseId ? await db.courses.get(ann.courseId) : undefined;
    const text = `${course ? `课程：${course.name}\n` : ''}标题：${ann.title}\n发布时间：${ann.postedAt}\n\n${ann.text}`;
    try {
      const draft = await parse(text, 'canvasAnnouncement', externalKey);
      const status = draft.status === 'failed' ? 'new' : draft.items.length === 0 ? 'ignored' : 'queued';
      await db.announcements.update(externalKey, { aiStatus: status, draftId: draft.id });
      return draft;
    } catch (e) {
      await db.announcements.update(externalKey, { aiStatus: 'new' });
      throw e;
    }
  }

  return { parse, extractAnnouncement };
}

export type AiService = ReturnType<typeof createAiService>;
