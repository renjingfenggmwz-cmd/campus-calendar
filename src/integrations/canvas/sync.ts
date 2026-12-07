/**
 * Canvas 幂等同步。
 *
 * 核心保证：
 * 1. 幂等：以 externalKey = 'canvas:{host}:{type}:{id}' 为唯一键，重复同步只更新、不新建。
 * 2. 不打扰：远端内容指纹（remoteHash）没变就不写库，updatedAt 不抖动。
 * 3. 尊重用户：
 *    - 用户 pin 过的字段（改过 DDL、标题）不覆盖；
 *    - 用户的备注、子任务、标签、提醒永远不碰；
 *    - 用户软删除的条目不会被同步“复活”；
 *    - 远端只能把状态推向“完成”，不会把用户已完成的任务改回未完成。
 * 4. 不误删：本次窗口内没出现的条目只标记 remoteMissing，交给用户决定。
 */
import type {
  CalendarEvent,
  CanvasAnnouncement,
  Course,
  Id,
  Instant,
  Item,
  LocalDateTime,
  PinnedField,
  Reminder,
  Source,
  SyncState,
  Tag,
  Task,
} from '../../core/model/types';
import { dateOf, instantToLocal } from '../../core/time/tz';
import type { CanvasAnnouncementDTO, CanvasClient, CanvasCourse, CanvasPlannerItem } from './client';

/* ============================================================
 * 存储端口：由 data 层（Dexie）实现，本模块不知道 IndexedDB 的存在
 * ============================================================ */
export interface CanvasSyncStore {
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  getItemsByExternalKeys(keys: string[]): Promise<Item[]>;
  /** 本地所有来自该 host、且时间落在窗口内的条目（用于 missing 检测） */
  listCanvasItemsInWindow(host: string, from: LocalDateTime, to: LocalDateTime): Promise<Item[]>;
  putItems(items: Item[]): Promise<void>;
  getCoursesByExternalKeys(keys: string[]): Promise<Course[]>;
  putCourses(courses: Course[]): Promise<void>;
  /** 只插入不存在的公告（主键 externalKey），返回真正新增的那些 */
  insertNewAnnouncements(list: CanvasAnnouncement[]): Promise<CanvasAnnouncement[]>;
  getSyncState(): Promise<SyncState>;
  putSyncState(s: SyncState): Promise<void>;
}

export interface SyncContext {
  host: string;
  timeZone: string;
  now: () => Instant;
  newId: () => Id;
  lookbackDays: number;
  lookaheadDays: number;
  defaultReminders: Partial<Record<Tag, Reminder[]>>;
}

export interface SyncReport {
  created: number;
  updated: number;
  unchanged: number;
  skippedDeleted: number;
  missing: number;
  newAnnouncements: CanvasAnnouncement[];
}

/* ============================================================
 * 入口
 * ============================================================ */
export async function syncCanvas(
  client: CanvasClient,
  store: CanvasSyncStore,
  ctx: SyncContext,
): Promise<SyncReport> {
  // 多标签页同时打开时只允许一个在同步
  return withLock(`canvas-sync:${ctx.host}`, () => runSync(client, store, ctx));
}

async function runSync(client: CanvasClient, store: CanvasSyncStore, ctx: SyncContext): Promise<SyncReport> {
  const startedAt = ctx.now();
  const state = await store.getSyncState();
  await store.putSyncState({ ...state, lastAttemptAt: startedAt });

  try {
    const winStart = shiftIso(startedAt, -ctx.lookbackDays);
    const winEnd = shiftIso(startedAt, ctx.lookaheadDays);

    // ---- 1. 先把网络请求全部做完，再开事务（IndexedDB 事务里不能 await 网络） ----
    const [remoteCourses, plannerItems] = await Promise.all([
      client.courses(),
      client.plannerItems(winStart, winEnd),
    ]);
    const annSince = state.announcementsSince ?? winStart;
    const remoteAnns = await client.announcements(
      remoteCourses.map((c) => c.id),
      annSince,
      startedAt,
    );

    // ---- 2. 单事务写库 ----
    const report = await store.transaction(async () => {
      const courseIdByRemote = await upsertCourses(remoteCourses, store, ctx);
      const r = await upsertItems(plannerItems, courseIdByRemote, store, ctx, winStart, winEnd);
      const newAnnouncements = await store.insertNewAnnouncements(
        remoteAnns.map((a) => mapAnnouncement(a, courseIdByRemote, ctx)),
      );
      return { ...r, newAnnouncements };
    });

    await store.putSyncState({
      ...state,
      lastAttemptAt: startedAt,
      lastSuccessAt: startedAt,
      lastError: undefined,
      announcementsSince: startedAt,
      lastRunStats: {
        created: report.created,
        updated: report.updated,
        unchanged: report.unchanged,
        missing: report.missing,
      },
    });
    return report;
  } catch (e) {
    await store.putSyncState({ ...state, lastAttemptAt: startedAt, lastError: String(e) });
    throw e;
  }
}

/* ============================================================
 * 课程
 * ============================================================ */
async function upsertCourses(
  remote: CanvasCourse[],
  store: CanvasSyncStore,
  ctx: SyncContext,
): Promise<Map<string, Id>> {
  const keyOf = (c: CanvasCourse) => externalKey(ctx.host, 'course', c.id);
  const existing = new Map(
    (await store.getCoursesByExternalKeys(remote.map(keyOf))).map((c) => [c.externalKey!, c]),
  );
  const now = ctx.now();
  const toPut: Course[] = [];
  const map = new Map<string, Id>();

  for (const rc of remote) {
    const key = keyOf(rc);
    const hash = stableHash({ name: rc.name, code: rc.course_code });
    const old = existing.get(key);
    const source: Source = {
      kind: 'canvas',
      externalKey: key,
      host: ctx.host,
      remoteType: 'course',
      remoteId: rc.id,
      remoteHash: hash,
      syncedAt: now,
    };
    if (!old) {
      const c: Course = {
        id: ctx.newId(),
        name: rc.name,
        code: rc.course_code,
        source,
        externalKey: key,
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      toPut.push(c);
      map.set(rc.id, c.id);
    } else {
      map.set(rc.id, old.id);
      if (old.source.kind === 'canvas' && old.source.remoteHash !== hash) {
        toPut.push({ ...old, name: rc.name, code: rc.course_code, source, updatedAt: now });
      }
    }
  }
  if (toPut.length) await store.putCourses(toPut);
  return map;
}

/* ============================================================
 * 作业 / 测验 / 日历事件
 * ============================================================ */

/** 远端快照：只包含“远端拥有”的字段 */
interface RemoteSnapshot {
  key: string;
  kind: 'task' | 'event';
  remoteType: Extract<Source, { kind: 'canvas' }>['remoteType'];
  remoteId: string;
  htmlUrl?: string;
  courseRemoteId?: string;
  title: string;
  due?: LocalDateTime;
  start?: LocalDateTime;
  end?: LocalDateTime;
  allDay?: boolean;
  location?: string;
  completed: boolean;
  canvas?: Task['canvas'];
  isExam: boolean;
}

async function upsertItems(
  items: CanvasPlannerItem[],
  courseIdByRemote: Map<string, Id>,
  store: CanvasSyncStore,
  ctx: SyncContext,
  winStart: string,
  winEnd: string,
) {
  const snaps = items.map((i) => toSnapshot(i, ctx)).filter((s): s is RemoteSnapshot => s !== null);
  // 同一批里重复出现的条目（分页边界偶发）以最后一个为准
  const byKey = new Map(snaps.map((s) => [s.key, s]));

  const existing = new Map(
    (await store.getItemsByExternalKeys([...byKey.keys()])).map((it) => [it.externalKey!, it]),
  );

  const report = { created: 0, updated: 0, unchanged: 0, skippedDeleted: 0, missing: 0 };
  const toPut: Item[] = [];
  const now = ctx.now();

  for (const snap of byKey.values()) {
    const hash = stableHash(snap);
    const old = existing.get(snap.key);
    const courseId = snap.courseRemoteId ? courseIdByRemote.get(snap.courseRemoteId) : undefined;

    if (!old) {
      toPut.push(createFromSnapshot(snap, hash, courseId, ctx));
      report.created++;
      continue;
    }
    if (old.deletedAt) {
      report.skippedDeleted++;
      continue;
    }
    if (old.source.kind === 'canvas' && old.source.remoteHash === hash && !old.source.remoteMissing) {
      report.unchanged++;
      continue;
    }
    toPut.push(mergeSnapshot(old, snap, hash, now));
    report.updated++;
  }

  // missing 检测：窗口内本地有、远端这次没返回的
  const local = await store.listCanvasItemsInWindow(
    ctx.host,
    instantToLocal(winStart, ctx.timeZone),
    instantToLocal(winEnd, ctx.timeZone),
  );
  for (const it of local) {
    if (it.deletedAt || byKey.has(it.externalKey!) || it.source.kind !== 'canvas') continue;
    if (it.source.remoteMissing) continue;
    toPut.push({ ...it, source: { ...it.source, remoteMissing: true }, updatedAt: now });
    report.missing++;
  }

  if (toPut.length) await store.putItems(toPut);
  return report;
}

function toSnapshot(p: CanvasPlannerItem, ctx: SyncContext): RemoteSnapshot | null {
  const t = p.plannable_type;
  if (t === 'announcement' || t === 'wiki_page' || t === 'assessment_request') return null;

  const local = (iso?: string | null) => (iso ? instantToLocal(iso, ctx.timeZone) : undefined);
  const subs = p.submissions || undefined;
  const completed = Boolean(subs?.submitted || subs?.excused || p.planner_override?.marked_complete);
  const title = p.plannable.title.trim();
  const isExam = /考试|期末|期中|测验|exam|midterm|final|quiz/i.test(title);

  const base = {
    key: externalKey(ctx.host, t, p.plannable_id),
    remoteType: t,
    remoteId: p.plannable_id,
    htmlUrl: p.html_url,
    courseRemoteId: p.course_id,
    title,
    completed,
    isExam,
  } as const;

  if (t === 'calendar_event') {
    const start = local(p.plannable.start_at ?? p.plannable_date);
    if (!start) return null;
    return {
      ...base,
      kind: 'event',
      start,
      end: local(p.plannable.end_at) ?? start,
      allDay: Boolean(p.plannable.all_day),
      location: p.plannable.location_name ?? undefined,
    };
  }

  return {
    ...base,
    kind: 'task',
    due: local(p.plannable.due_at ?? p.plannable.todo_date ?? p.plannable_date),
    canvas: subs
      ? {
          submitted: Boolean(subs.submitted),
          graded: subs.graded,
          late: subs.late,
          missing: subs.missing,
          pointsPossible: p.plannable.points_possible ?? undefined,
        }
      : undefined,
  };
}

function createFromSnapshot(snap: RemoteSnapshot, hash: string, courseId: Id | undefined, ctx: SyncContext): Item {
  const now = ctx.now();
  const source: Source = {
    kind: 'canvas',
    externalKey: snap.key,
    host: ctx.host,
    remoteType: snap.remoteType,
    remoteId: snap.remoteId,
    htmlUrl: snap.htmlUrl,
    remoteHash: hash,
    syncedAt: now,
  };

  if (snap.kind === 'event') {
    const tag: Tag = snap.isExam ? 'deadline' : 'academic';
    const ev: CalendarEvent = {
      id: ctx.newId(),
      type: 'event',
      subtype: snap.isExam ? 'exam' : 'other',
      title: snap.title,
      tag,
      source,
      externalKey: snap.key,
      courseId,
      allDay: snap.allDay ?? false,
      start: snap.start!,
      end: snap.end!,
      rangeStart: dateOf(snap.start!),
      rangeEnd: dateOf(snap.end!),
      location: snap.location,
      exam: snap.isExam ? { examType: 'other' } : undefined,
      reminders: ctx.defaultReminders[tag] ?? [],
      createdAt: now,
      updatedAt: now,
    };
    return ev;
  }

  const subtype = snap.remoteType === 'quiz' ? 'quiz' : snap.remoteType === 'planner_note' ? 'personal' : 'assignment';
  const tag: Tag = subtype === 'personal' ? 'life' : 'deadline';
  const task: Task = {
    id: ctx.newId(),
    type: 'task',
    subtype,
    title: snap.title,
    tag,
    source,
    externalKey: snap.key,
    courseId,
    status: snap.completed ? 'done' : 'todo',
    completedAt: snap.completed ? now : undefined,
    due: snap.due,
    priority: 1,
    subtasks: [],
    canvas: snap.canvas,
    reminders: ctx.defaultReminders[tag] ?? [],
    createdAt: now,
    updatedAt: now,
  };
  return task;
}

/** 只覆盖远端拥有且未被 pin 的字段；notes / subtasks / tag / reminders 永不触碰 */
function mergeSnapshot(old: Item, snap: RemoteSnapshot, hash: string, now: Instant): Item {
  const pinned = new Set<PinnedField>(old.pinnedFields ?? []);
  const src = old.source as Extract<Source, { kind: 'canvas' }>;
  const source: Source = { ...src, htmlUrl: snap.htmlUrl, remoteHash: hash, syncedAt: now, remoteMissing: false };

  if (old.type === 'event') {
    const start = pinned.has('start') ? old.start : (snap.start ?? old.start);
    const end = pinned.has('end') ? old.end : (snap.end ?? old.end);
    return {
      ...old,
      title: pinned.has('title') ? old.title : snap.title,
      start,
      end,
      rangeStart: old.recurrence ? old.rangeStart : dateOf(start),
      rangeEnd: old.recurrence ? old.rangeEnd : dateOf(end),
      location: pinned.has('location') ? old.location : (snap.location ?? old.location),
      source,
      updatedAt: now,
    };
  }

  // 状态只能被远端推向 done，不会被改回 todo
  const pushDone = snap.completed && !pinned.has('status') && (old.status === 'todo' || old.status === 'doing');
  return {
    ...old,
    title: pinned.has('title') ? old.title : snap.title,
    due: pinned.has('due') ? old.due : snap.due,
    canvas: snap.canvas ?? old.canvas,
    status: pushDone ? 'done' : old.status,
    completedAt: pushDone ? now : old.completedAt,
    source,
    updatedAt: now,
  };
}

/* ============================================================
 * 公告
 * ============================================================ */
function mapAnnouncement(a: CanvasAnnouncementDTO, courseIdByRemote: Map<string, Id>, ctx: SyncContext): CanvasAnnouncement {
  const courseRemoteId = a.context_code.replace(/^course_/, '');
  return {
    externalKey: externalKey(ctx.host, 'announcement', a.id),
    courseId: courseIdByRemote.get(courseRemoteId),
    title: a.title,
    text: htmlToText(a.message),
    postedAt: a.posted_at as Instant,
    htmlUrl: a.html_url,
    aiStatus: 'new',
  };
}

/** 不依赖 DOM 的粗糙 HTML → 纯文本，足够喂给 AI */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ============================================================
 * 工具
 * ============================================================ */
export function externalKey(host: string, type: string, id: string): string {
  return `canvas:${host}:${type}:${id}`;
}

/** 键排序后的 JSON 再做 FNV-1a；只用于判断“变没变”，不做安全用途 */
export function stableHash(v: unknown): string {
  const s = JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function shiftIso(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * 86_400_000).toISOString();
}

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) return fn();
  return locks.request(name, { mode: 'exclusive' }, fn) as Promise<T>;
}
