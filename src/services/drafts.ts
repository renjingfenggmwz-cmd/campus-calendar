/**
 * AI 草稿的“待确认区”。
 * 草稿只存在 drafts 表；只有 apply() 会写正式表，且整批在一个事务里：要么全成，要么全不成。
 */
import type { CalendarEvent, Draft, DraftItem, EventInput, Id, Task, TaskInput } from '../core/model/types';
import { validateInput } from '../core/model/validate';
import { findDraftConflicts } from '../integrations/deepseek/pipeline';
import { NotFoundError, type ServiceDeps } from './deps';
import type { EventService } from './events';
import type { TaskService } from './tasks';

export class DraftApplyError extends Error {
  constructor(public itemErrors: { itemId: Id; errors: string[] }[]) {
    super(`有 ${itemErrors.length} 条草稿未通过校验，未写入任何数据`);
  }
}

export function createDraftService(deps: ServiceDeps, events: EventService, tasks: TaskService) {
  const { db } = deps;

  async function mustGet(id: Id): Promise<Draft> {
    const d = await db.drafts.get(id);
    if (!d) throw new NotFoundError('草稿', id);
    return d;
  }

  function assertEditable(d: Draft) {
    if (d.status === 'applied' || d.status === 'discarded') throw new Error('该草稿已处理完毕，不能再修改');
  }

  async function patchItem(draftId: Id, itemId: Id, fn: (it: DraftItem) => Promise<DraftItem> | DraftItem): Promise<Draft> {
    const d = await mustGet(draftId);
    assertEditable(d);
    const items = await Promise.all(
      d.items.map(async (it) => {
        if (it.id !== itemId) return it;
        if (it.appliedEntityId) throw new Error('该条目已写入，不能再修改');
        return fn(it);
      }),
    );
    if (!items.some((it) => it.id === itemId)) throw new NotFoundError('草稿条目', itemId);
    const next = { ...d, items };
    await db.drafts.put(next);
    return next;
  }

  /** 用户在预览里修改了某条：重新校验 + 重新检测冲突 */
  function editItem(draftId: Id, itemId: Id, patch: Partial<EventInput> | Partial<TaskInput>): Promise<Draft> {
    return patchItem(draftId, itemId, async (it) => {
      const proposed = { ...it.proposed, ...patch } as EventInput | TaskInput;
      return {
        ...it,
        proposed,
        validation: validateInput(proposed),
        conflicts: await findDraftConflicts(proposed, events.occurrencesBetween),
        decision: 'edited',
      };
    });
  }

  /** 一键采用 AI 给的备选时段 */
  async function useAlternative(draftId: Id, itemId: Id, index: number): Promise<Draft> {
    const d = await mustGet(draftId);
    const it = d.items.find((x) => x.id === itemId);
    const alt = it?.alternatives?.[index];
    if (!it || !alt || it.proposed.type !== 'event') throw new Error('没有这个备选时段');
    return editItem(draftId, itemId, { start: alt.start, end: alt.end });
  }

  function setDecision(draftId: Id, itemId: Id, decision: 'accepted' | 'rejected'): Promise<Draft> {
    return patchItem(draftId, itemId, (it) => ({ ...it, decision }));
  }

  /**
   * 写入正式表。默认写入所有 accepted / edited 的条目；传 itemIds 则只写这些（并视为接受）。
   * 任何一条校验失败 → 整批不写。
   */
  async function apply(draftId: Id, itemIds?: Id[]): Promise<{ draft: Draft; created: (CalendarEvent | Task)[] }> {
    return db.transaction('rw', [db.drafts, db.events, db.tasks, db.semesters, db.settings, db.announcements], async () => {
      const d = await mustGet(draftId);
      assertEditable(d);
      const chosen = d.items.filter((it) =>
        !it.appliedEntityId && (itemIds ? itemIds.includes(it.id) : it.decision === 'accepted' || it.decision === 'edited'),
      );
      if (chosen.length === 0) throw new Error('没有选中任何条目');

      // 先整体校验，再写；保证“全成或全不成”
      const bad = chosen
        .map((it) => ({ itemId: it.id, errors: validateInput(it.proposed).errors }))
        .filter((x) => x.errors.length);
      if (bad.length) throw new DraftApplyError(bad);

      const source = { kind: 'ai' as const, draftId: d.id };
      const created: (CalendarEvent | Task)[] = [];
      const appliedIds = new Map<Id, Id>();
      for (const it of chosen) {
        const entity =
          it.proposed.type === 'event' ? await events.create(it.proposed, source) : await tasks.create(it.proposed, source);
        created.push(entity);
        appliedIds.set(it.id, entity.id);
      }

      const items: DraftItem[] = d.items.map((it) =>
        appliedIds.has(it.id)
          ? { ...it, decision: it.decision === 'edited' ? 'edited' : 'accepted', appliedEntityId: appliedIds.get(it.id) }
          : it,
      );
      const done = items.every((it) => it.appliedEntityId || it.decision === 'rejected');
      const next: Draft = { ...d, items, status: done ? 'applied' : 'partiallyApplied' };
      await db.drafts.put(next);

      if (d.input.announcementKey) {
        await db.announcements.update(d.input.announcementKey, { aiStatus: 'extracted', draftId: d.id });
      }
      return { draft: next, created };
    });
  }

  async function discard(draftId: Id): Promise<void> {
    await db.transaction('rw', [db.drafts, db.announcements], async () => {
      const d = await mustGet(draftId);
      await db.drafts.put({ ...d, status: 'discarded' });
      if (d.input.announcementKey && !d.items.some((i) => i.appliedEntityId)) {
        await db.announcements.update(d.input.announcementKey, { aiStatus: 'ignored', draftId: d.id });
      }
    });
  }

  /** 待处理的草稿（UI 角标用） */
  const pending = () => db.drafts.where('status').anyOf('pending', 'partiallyApplied', 'failed').reverse().sortBy('createdAt');

  return { get: (id: Id) => db.drafts.get(id), pending, editItem, useAlternative, setDecision, apply, discard };
}

export type DraftService = ReturnType<typeof createDraftService>;
