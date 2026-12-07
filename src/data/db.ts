/**
 * IndexedDB（Dexie）库结构。
 *
 * 索引说明：
 * - &externalKey：唯一索引，Canvas 幂等去重的最后一道防线。手动条目不设该字段（undefined），
 *   IndexedDB 会跳过缺失值，不违反唯一约束。
 * - rangeStart / rangeEnd：日程按日期范围查询（重复系列 = 整个系列覆盖的范围）。
 * - due：待办按截止时间查询。
 *
 * 密钥不在这个库里（见 secrets.ts），所以“导出备份 / 清空数据”天然不会碰到密钥。
 */
import Dexie, { type Table } from 'dexie';
import type {
  CalendarEvent,
  CanvasAnnouncement,
  Course,
  Draft,
  Id,
  Semester,
  Settings,
  SyncState,
  Task,
} from '../core/model/types';

export const DB_NAME = 'campus-planner';
export const SCHEMA_VERSION = 1;

export class AppDB extends Dexie {
  events!: Table<CalendarEvent, Id>;
  tasks!: Table<Task, Id>;
  courses!: Table<Course, Id>;
  semesters!: Table<Semester, Id>;
  drafts!: Table<Draft, Id>;
  announcements!: Table<CanvasAnnouncement, string>;
  settings!: Table<Settings, 'singleton'>;
  syncState!: Table<SyncState, 'canvas'>;

  constructor(name = DB_NAME) {
    super(name);
    this.version(SCHEMA_VERSION).stores({
      events: 'id, &externalKey, tag, rangeStart, rangeEnd, courseId, updatedAt',
      tasks: 'id, &externalKey, tag, status, due, courseId, updatedAt',
      courses: 'id, &externalKey',
      semesters: 'id',
      drafts: 'id, status, createdAt',
      announcements: 'externalKey, aiStatus, postedAt, courseId',
      settings: 'id',
      syncState: 'id',
    });
    // 以后加字段 / 改索引：
    // this.version(2).stores({...}).upgrade(tx => tx.table('events').toCollection().modify(e => { ... }));
  }

  /** 所有业务表（备份、清空时用） */
  get dataTables() {
    return [this.events, this.tasks, this.courses, this.semesters, this.drafts, this.announcements, this.settings, this.syncState];
  }
}
