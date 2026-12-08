/**
 * JSON 备份：导出 / 导入（替换或合并）。
 * - 密钥在另一个库里，导出天然不含密钥。
 * - 背景图片（可能很大）不导出，导入时保留本机当前背景。
 * - 导入的文件是“外部数据”：Zod 校验结构，逐条用领域规则校验，派生字段（rangeStart/End）本地重算。
 */
import { z } from 'zod';
import type { BackupFile, CalendarEvent, Course, Draft, Id, Instant, Semester, Settings, Task } from '../core/model/types';
import { validateInput } from '../core/model/validate';
import { computeRange, semesterLookup } from '../core/time/expand';
import { SCHEMA_VERSION } from '../data/db';
import type { ServiceDeps } from './deps';
import { DEFAULT_SETTINGS, type SettingsService } from './settings';

const str = z.string();
const tag = z.enum(['academic', 'deadline', 'monitor', 'life']);
const base = {
  id: str.min(1),
  title: str,
  tag,
  source: z.object({ kind: z.enum(['manual', 'ai', 'canvas']) }).passthrough(),
  reminders: z.array(z.object({ minutesBefore: z.number(), channel: z.enum(['ics', 'local']) })),
  createdAt: str,
  updatedAt: str,
};
const eventSchema = z.object({ ...base, type: z.literal('event'), subtype: str, allDay: z.boolean(), start: str, end: str }).passthrough();
const taskSchema = z
  .object({
    ...base,
    type: z.literal('task'),
    subtype: str,
    status: z.enum(['todo', 'doing', 'done', 'cancelled']),
    priority: z.number().int().min(0).max(3),
    subtasks: z.array(z.object({ id: str, title: str, done: z.boolean(), order: z.number() }).passthrough()),
  })
  .passthrough();
const courseSchema = z.object({ id: str, name: str, archived: z.boolean(), source: z.object({ kind: str }).passthrough() }).passthrough();
const semesterSchema = z
  .object({
    id: str,
    name: str,
    week1Monday: str.regex(/^\d{4}-\d{2}-\d{2}$/),
    totalWeeks: z.number().int().min(1).max(30),
    periods: z.array(z.object({ period: z.number(), start: str, end: str })),
    overrides: z.array(z.object({ kind: z.enum(['holiday', 'makeup']), date: str }).passthrough()),
  })
  .passthrough();

const backupSchema = z.object({
  format: z.literal('campus-planner-backup'),
  schemaVersion: z.number().int(),
  exportedAt: str,
  data: z.object({
    settings: z.object({ id: z.literal('singleton') }).passthrough(),
    semesters: z.array(semesterSchema),
    courses: z.array(courseSchema),
    events: z.array(eventSchema),
    tasks: z.array(taskSchema),
    drafts: z.array(z.object({ id: str }).passthrough()).optional(),
  }),
});

export interface ImportReport {
  mode: 'replace' | 'merge';
  imported: { events: number; tasks: number; courses: number; semesters: number };
  skippedOlder: number;
  skippedInvalid: { id: string; reason: string }[];
}

export class BackupFormatError extends Error {}

export function createBackupService(deps: ServiceDeps, settings: SettingsService) {
  const { db, clock } = deps;

  async function exportBackup(opts: { includeDrafts?: boolean } = {}): Promise<BackupFile> {
    // 先在事务外读设置：首次运行时 get() 需要写入默认值，只读事务里写不了
    await settings.get();
    return db.transaction('r', [db.settings, db.semesters, db.courses, db.events, db.tasks, db.drafts], async () => {
      const s = (await db.settings.get('singleton'))!;
      const { background: _bg, ...appearance } = s.appearance;
      return {
        format: 'campus-planner-backup',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: clock.now(),
        data: {
          settings: { ...s, appearance },
          semesters: await db.semesters.toArray(),
          courses: await db.courses.toArray(),
          events: await db.events.toArray(),
          tasks: await db.tasks.toArray(),
          drafts: opts.includeDrafts ? await db.drafts.toArray() : undefined,
        },
      };
    });
  }

  async function importBackup(raw: unknown, mode: 'replace' | 'merge'): Promise<ImportReport> {
    const parsed = backupSchema.safeParse(typeof raw === 'string' ? safeJson(raw) : raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new BackupFormatError(`不是有效的备份文件：${first ? `${first.path.join('.')} ${first.message}` : '格式错误'}`);
    }
    const file = parsed.data;
    if (file.schemaVersion > SCHEMA_VERSION) throw new BackupFormatError('备份来自更新版本的应用，请先升级应用');

    const report: ImportReport = {
      mode,
      imported: { events: 0, tasks: 0, courses: 0, semesters: 0 },
      skippedOlder: 0,
      skippedInvalid: [],
    };

    // 逐条领域校验；派生字段本地重算
    const semesters = file.data.semesters as unknown as Semester[];
    const lookup = semesterLookup(semesters);
    const events: CalendarEvent[] = [];
    for (const e of file.data.events as unknown as CalendarEvent[]) {
      const v = validateInput(e);
      if (v.errors.length && !e.deletedAt) report.skippedInvalid.push({ id: e.id, reason: v.errors.join('；') });
      else events.push({ ...e, ...computeRange(e, lookup) });
    }
    const tasks: Task[] = [];
    for (const t of file.data.tasks as unknown as Task[]) {
      const v = validateInput(t);
      if (v.errors.length && !t.deletedAt) report.skippedInvalid.push({ id: t.id, reason: v.errors.join('；') });
      else tasks.push(t);
    }
    const courses = file.data.courses as unknown as Course[];

    await db.transaction('rw', db.dataTables, async () => {
      const cur = await settings.get();
      const incoming = file.data.settings as unknown as Omit<Settings, 'appearance'> & { appearance?: Partial<Settings['appearance']> };
      const mergedSettings: Settings = {
        ...DEFAULT_SETTINGS,
        ...incoming,
        id: 'singleton',
        ai: { ...DEFAULT_SETTINGS.ai, ...incoming.ai },
        canvas: { ...DEFAULT_SETTINGS.canvas, ...incoming.canvas },
        appearance: { ...cur.appearance, ...incoming.appearance, background: cur.appearance.background },
        schemaVersion: SCHEMA_VERSION,
      };

      if (mode === 'replace') {
        for (const t of db.dataTables) await t.clear();
        await db.settings.put(mergedSettings);
        await db.semesters.bulkPut(semesters);
        await db.courses.bulkPut(courses);
        await db.events.bulkPut(events);
        await db.tasks.bulkPut(tasks);
        if (file.data.drafts) await db.drafts.bulkPut(file.data.drafts as unknown as Draft[]);
        report.imported = { events: events.length, tasks: tasks.length, courses: courses.length, semesters: semesters.length };
        return;
      }

      // merge：同 id 取 updatedAt 新的；同 externalKey 不同 id（两台设备各自同步了 Canvas）也取新的
      report.imported.semesters = semesters.length;
      await db.semesters.bulkPut(semesters); // 学期无 updatedAt，以导入为准
      report.imported.courses = await mergeTable(db.courses, courses, report);
      report.imported.events = await mergeTable(db.events, events, report);
      report.imported.tasks = await mergeTable(db.tasks, tasks, report);
    });
    return report;
  }

  /**
   * 清空日程：删掉所有不是从 Canvas 同步来的日程、待办、课程和 AI 草稿。
   * Canvas 同步的内容、学期设置、外观和密钥都保留。不可撤销。
   */
  async function clearSchedules(): Promise<{ events: number; tasks: number }> {
    const notCanvas = (x: { source: { kind: string } }) => x.source.kind !== 'canvas';
    return db.transaction('rw', [db.events, db.tasks, db.courses, db.drafts], async () => {
      const events = await db.events.filter(notCanvas).primaryKeys();
      const tasks = await db.tasks.filter(notCanvas).primaryKeys();
      const courses = await db.courses.filter(notCanvas).primaryKeys();
      await db.events.bulkDelete(events);
      await db.tasks.bulkDelete(tasks);
      await db.courses.bulkDelete(courses);
      await db.drafts.clear();
      return { events: events.length, tasks: tasks.length };
    });
  }

  return { exportBackup, importBackup, clearSchedules };
}

export type BackupService = ReturnType<typeof createBackupService>;

type Mergeable = { id: Id; updatedAt: Instant; externalKey?: string };

async function mergeTable<T extends Mergeable>(
  table: import('dexie').Table<T, Id>,
  incoming: T[],
  report: ImportReport,
): Promise<number> {
  let n = 0;
  for (const row of incoming) {
    const same = await table.get(row.id);
    const twin = row.externalKey ? await table.where('externalKey').equals(row.externalKey).first() : undefined;
    const rival = same ?? twin;
    if (rival && rival.updatedAt >= row.updatedAt) {
      report.skippedOlder++;
      continue;
    }
    if (twin && twin.id !== row.id) await table.delete(twin.id);
    await table.put(row);
    n++;
  }
  return n;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    throw new BackupFormatError('文件不是合法的 JSON');
  }
}
