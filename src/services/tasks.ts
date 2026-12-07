/**
 * 待办服务：状态流转、子任务、把待办“排进”某个时间块（24h 圆环上显示）。
 */
import type {
  CalendarEvent,
  Id,
  LocalDateTime,
  Source,
  Subtask,
  Task,
  TaskInput,
  TaskStatus,
} from '../core/model/types';
import { ValidationError, validateInput } from '../core/model/validate';
import { openTasks } from '../data/queries';
import { NotFoundError, pinChangedFields, type ServiceDeps } from './deps';
import type { EventService } from './events';

export function createTaskService(deps: ServiceDeps, events: EventService) {
  const { db, clock, newId } = deps;

  async function create(input: TaskInput, source: Source = { kind: 'manual' }): Promise<Task> {
    const v = validateInput(input);
    if (v.errors.length) throw new ValidationError(v);
    const now = clock.now();
    const task: Task = {
      ...input,
      subtasks: normalizeSubtasks(input.subtasks),
      id: newId(),
      source,
      externalKey: source.kind === 'canvas' ? source.externalKey : undefined,
      completedAt: input.status === 'done' ? now : undefined,
      createdAt: now,
      updatedAt: now,
    };
    await db.tasks.add(task);
    return task;
  }

  /** 通用修改。status 的变化请走 setStatus（会维护 completedAt） */
  async function update(id: Id, patch: Partial<TaskInput>): Promise<Task> {
    return db.transaction('rw', db.tasks, async () => {
      const old = await mustGet(id);
      const next: Task = { ...old, ...patch, pinnedFields: pinChangedFields(old, patch as Partial<Task>), updatedAt: clock.now() };
      if (patch.subtasks) next.subtasks = normalizeSubtasks(patch.subtasks);
      if (patch.status && patch.status !== old.status) Object.assign(next, statusFields(patch.status, clock.now()));
      const v = validateInput(next);
      if (v.errors.length) throw new ValidationError(v);
      await db.tasks.put(next);
      return next;
    });
  }

  const setStatus = (id: Id, status: TaskStatus) => update(id, { status });

  async function addSubtask(id: Id, title: string, due?: LocalDateTime): Promise<Task> {
    const t = await mustGet(id);
    return update(id, { subtasks: [...t.subtasks, { id: newId(), title, done: false, due, order: t.subtasks.length }] });
  }

  async function toggleSubtask(id: Id, subId: Id): Promise<Task> {
    const t = await mustGet(id);
    if (!t.subtasks.some((s) => s.id === subId)) throw new NotFoundError('子任务', subId);
    const subtasks = t.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s));
    // 子任务开始推进时，主任务自动从 todo 进入 doing；不自动完成（交给用户确认）
    const status: TaskStatus = t.status === 'todo' && subtasks.some((s) => s.done) ? 'doing' : t.status;
    return update(id, { subtasks, status });
  }

  async function removeSubtask(id: Id, subId: Id): Promise<Task> {
    const t = await mustGet(id);
    return update(id, { subtasks: t.subtasks.filter((s) => s.id !== subId) });
  }

  async function reorderSubtasks(id: Id, orderedIds: Id[]): Promise<Task> {
    const t = await mustGet(id);
    const byId = new Map(t.subtasks.map((s) => [s.id, s]));
    const reordered = orderedIds.map((sid) => byId.get(sid)).filter((s): s is Subtask => !!s);
    const rest = t.subtasks.filter((s) => !orderedIds.includes(s.id));
    return update(id, { subtasks: [...reordered, ...rest] });
  }

  /**
   * 把待办排进一个时间块：新建一个日程并互相关联。
   * 例：“周三 19:00–21:00 写高数作业”，在 24h 圆环上显示。
   */
  async function planBlock(id: Id, start: LocalDateTime, end: LocalDateTime): Promise<CalendarEvent> {
    return db.transaction('rw', [db.tasks, db.events, db.semesters, db.settings], async () => {
      const t = await mustGet(id);
      const ev = await events.create({
        type: 'event',
        subtype: 'other',
        tag: t.tag,
        title: t.title,
        notes: `计划完成：${t.title}`,
        allDay: false,
        start,
        end,
        courseId: t.courseId,
        reminders: [],
      });
      await db.tasks.put({ ...t, plannedEventIds: [...(t.plannedEventIds ?? []), ev.id], updatedAt: clock.now() });
      return ev;
    });
  }

  async function remove(id: Id): Promise<void> {
    const t = await mustGet(id);
    await db.tasks.put({ ...t, deletedAt: clock.now(), updatedAt: clock.now() });
  }

  async function restore(id: Id): Promise<void> {
    const { deletedAt: _d, ...rest } = await mustGet(id);
    await db.tasks.put({ ...rest, updatedAt: clock.now() });
  }

  async function mustGet(id: Id): Promise<Task> {
    const t = await db.tasks.get(id);
    if (!t) throw new NotFoundError('待办', id);
    return t;
  }

  /** 未完成的待办：有截止时间的按时间排在前，没有的排在后 */
  async function listOpen(): Promise<Task[]> {
    const list = await openTasks(db);
    return list.sort((a, b) => (a.due ?? '9999') < (b.due ?? '9999') ? -1 : (a.due ?? '9999') > (b.due ?? '9999') ? 1 : b.priority - a.priority);
  }

  return { create, update, setStatus, addSubtask, toggleSubtask, removeSubtask, reorderSubtasks, planBlock, remove, restore, listOpen, get: (id: Id) => db.tasks.get(id) };
}

export type TaskService = ReturnType<typeof createTaskService>;

function statusFields(status: TaskStatus, now: Task['updatedAt']): Pick<Task, 'status' | 'completedAt'> {
  return { status, completedAt: status === 'done' ? now : undefined };
}

function normalizeSubtasks(list: Subtask[]): Subtask[] {
  return list.map((s, i) => ({ ...s, title: s.title.trim(), order: i }));
}
