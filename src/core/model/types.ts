/**
 * 核心领域模型。
 * 规则：本文件零依赖（不 import 任何库、不碰 DOM），UI / 存储 / API 层都只依赖它。
 */

/* ============================================================
 * 0. 基础时间类型（全部用字符串，便于存 IndexedDB、导出 JSON、喂给 AI）
 * ============================================================ */

/** 品牌类型：防止把 "2026-12-07" 和 "08:00" 混着传 */
type Brand<T, B extends string> = T & { readonly __brand: B };

/** 本地日期 'YYYY-MM-DD'（按 Settings.timezone 解释） */
export type LocalDate = Brand<string, 'LocalDate'>;
/** 本地时刻 'HH:mm'，24 小时制；允许 '24:00' 表示当天结束 */
export type LocalTime = Brand<string, 'LocalTime'>;
/** 本地日期时间 'YYYY-MM-DDTHH:mm'（墙上时间，不带时区） */
export type LocalDateTime = Brand<string, 'LocalDateTime'>;
/** 绝对时间 ISO 8601 带时区，如 '2026-12-07T08:00:00.000Z'；只用于审计字段和外部系统 */
export type Instant = Brand<string, 'Instant'>;
/** 实体 ID（UUID v7，按时间有序，方便调试和排序） */
export type Id = Brand<string, 'Id'>;

/** ISO 星期：1 = 周一 … 7 = 周日 */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/* ============================================================
 * 1. 四色身份标签
 * ============================================================ */

export type Tag = 'academic' | 'deadline' | 'monitor' | 'life';

/** subtype 决定默认 tag，但用户可以手动改 tag（比如把某次约饭标成班务） */
export const DEFAULT_TAG: Record<EventSubtype | TaskSubtype, Tag> = {
  class: 'academic',
  exam: 'deadline',
  meeting: 'monitor',
  social: 'life',
  routine: 'life',
  assignment: 'deadline',
  quiz: 'deadline',
  monitorDuty: 'monitor',
  personal: 'life',
  other: 'life',
};

/* ============================================================
 * 2. 学期与教学周
 * ============================================================ */

/** 一节课的时间，如 { period: 1, start: '08:00', end: '08:45' } */
export interface PeriodSlot {
  period: number;
  start: LocalTime;
  end: LocalTime;
}

/**
 * 校历覆盖：
 * - holiday：当天停课（所有按教学周重复的日程跳过）
 * - makeup ：当天“上 followsDate 那天的课”（法定调休补课）
 */
export type CalendarOverride =
  | { kind: 'holiday'; date: LocalDate; label?: string }
  | { kind: 'makeup'; date: LocalDate; followsDate: LocalDate; label?: string };

export interface Semester {
  id: Id;
  name: string; // '2026-2027 秋季学期'
  /** 第 1 周的周一 */
  week1Monday: LocalDate;
  totalWeeks: number; // 一般 16–20
  periods: PeriodSlot[];
  overrides: CalendarOverride[];
}

/** 教学周换算结果。week <= 0 表示开学前，> totalWeeks 表示学期后 */
export interface TeachingWeekPosition {
  semesterId: Id;
  week: number;
  weekday: Weekday;
  /** 若当天是调休补课日，这里给出“实际按哪一天的课表上” */
  effective?: { week: number; weekday: Weekday };
  isHoliday: boolean;
  /** 展示用：'第 13 周 · 周一' */
  label: string;
}

/* ============================================================
 * 3. 重复规则
 * ============================================================ */

/** 周次选择：第 1–16 周、单周、跳过第 9 周、额外加第 18 周 */
export interface WeekSpec {
  from: number;
  to: number;
  parity: 'all' | 'odd' | 'even';
  exclude?: number[];
  include?: number[];
}

export type Recurrence =
  /** 按教学周重复（课表专用），受 Semester.overrides 影响 */
  | {
      kind: 'teachingWeek';
      semesterId: Id;
      weekday: Weekday;
      weeks: WeekSpec;
    }
  /** 普通重复（作息、健身等日计划），不受校历影响 */
  | {
      kind: 'daily' | 'weekly';
      interval: number; // 每 N 天 / 每 N 周
      byWeekday?: Weekday[]; // weekly 时可选
      until?: LocalDate;
      count?: number;
    };

/** 单次例外：某一次取消或调教室/调时间 */
export interface OccurrenceException {
  cancelled?: boolean;
  start?: LocalDateTime;
  end?: LocalDateTime;
  location?: string;
  note?: string;
}

/* ============================================================
 * 4. 来源与外部同步
 * ============================================================ */

export type Source =
  | { kind: 'manual' }
  | { kind: 'ai'; draftId: Id }
  | {
      kind: 'canvas';
      /** 'canvas:{host}:{type}:{id}'，全库唯一，用于幂等去重 */
      externalKey: string;
      host: string;
      remoteType: 'course' | 'assignment' | 'quiz' | 'discussion_topic' | 'calendar_event' | 'planner_note';
      remoteId: string;
      htmlUrl?: string;
      /** 远端字段的指纹；相同则跳过写入，避免 updatedAt 抖动 */
      remoteHash: string;
      /** 最近一次远端内容发生变化并写入本地的时间（内容不变时不写库） */
      syncedAt: Instant;
      /** 本次同步窗口内没再出现（可能被删，也可能超出窗口），只标记不删除 */
      remoteMissing?: boolean;
    };

/**
 * 字段所有权：用户手动改过的“远端字段”记在这里，同步时不再覆盖。
 * 例如老师把 DDL 写错了，用户手动改了 due，就 pin 住 'due'。
 */
export type PinnedField = 'title' | 'due' | 'start' | 'end' | 'location' | 'status';

/* ============================================================
 * 5. 公共基类
 * ============================================================ */

export interface BaseEntity {
  id: Id;
  title: string;
  notes?: string;
  tag: Tag;
  source: Source;
  /**
   * 冗余存一份 externalKey 作为顶层字段，给 Dexie 建唯一索引。
   * 手动创建的条目必须是 undefined（不是 null）：IndexedDB 唯一索引会跳过缺失值。
   */
  externalKey?: string;
  pinnedFields?: PinnedField[];
  courseId?: Id;
  reminders: Reminder[];
  createdAt: Instant;
  updatedAt: Instant;
  /** 软删除：用于撤销、备份合并、防止同步“复活”用户删掉的条目 */
  deletedAt?: Instant;
}

export interface Reminder {
  /** 提前多少分钟；0 = 准点 */
  minutesBefore: number;
  /** 'ics' = 导出到系统日历的 VALARM；'local' = PWA 内通知（不保证后台送达） */
  channel: 'ics' | 'local';
}

/* ============================================================
 * 6. 日程 Event
 * ============================================================ */

export type EventSubtype = 'class' | 'exam' | 'meeting' | 'social' | 'routine' | 'other';

export interface CalendarEvent extends BaseEntity {
  type: 'event';
  subtype: EventSubtype;
  allDay: boolean;
  /**
   * 首次发生的起止。可以跨午夜（睡觉 23:30 → 次日 07:30），
   * 24h 圆环视图由 core 的 getDayAgenda() 负责按天裁切。
   * 全天事件约定：start = 首日 T00:00，end = 末日次日 T00:00（右开区间）。
   * 有 course.periods 时，start/end 由 service 在写入时按节次表算好，展开器只认 start/end。
   */
  start: LocalDateTime;
  end: LocalDateTime;
  location?: string;
  recurrence?: Recurrence;
  /** key = 该次发生的原始日期 */
  exceptions?: Record<string, OccurrenceException>;

  /**
   * 索引辅助：整个系列覆盖的日期范围（非重复事件 = 当天）。
   * 查询区间时先用它粗筛，再展开 recurrence。由 repository 在写入时计算。
   */
  rangeStart: LocalDate;
  rangeEnd: LocalDate;

  course?: {
    teacher?: string;
    /** 第几节，如 [1, 2]；有值时 start/end 由 Semester.periods 推导 */
    periods?: number[];
  };
  exam?: {
    examType: 'final' | 'midterm' | 'quiz' | 'makeup' | 'other';
    room?: string;
    seat?: string;
    /** 需携带：学生证、2B 铅笔、计算器… */
    bring?: string[];
    openBook?: boolean;
  };
  /** 会议/约饭参与人，纯文本即可 */
  attendees?: string[];
}

/* ============================================================
 * 7. 待办 Task / DDL
 * ============================================================ */

export type TaskSubtype = 'assignment' | 'quiz' | 'monitorDuty' | 'personal' | 'other';
export type TaskStatus = 'todo' | 'doing' | 'done' | 'cancelled';

export interface Subtask {
  id: Id;
  title: string;
  done: boolean;
  /** 子任务自己的截止时间，如“周三前发通知” */
  due?: LocalDateTime;
  order: number;
}

export interface Task extends BaseEntity {
  type: 'task';
  subtype: TaskSubtype;
  status: TaskStatus;
  /** 没有具体时刻的 DDL 用 'YYYY-MM-DDT23:59' 表示，并把 dueAllDay 设为 true */
  due?: LocalDateTime;
  dueAllDay?: boolean;
  priority: 0 | 1 | 2 | 3;
  subtasks: Subtask[];
  completedAt?: Instant;
  /** 计划什么时候做：关联到日程块，24h 圆环上显示“写作业 19:00–21:00” */
  plannedEventIds?: Id[];
  canvas?: {
    submitted: boolean;
    graded?: boolean;
    missing?: boolean;
    late?: boolean;
    pointsPossible?: number;
  };
}

export type Item = CalendarEvent | Task;

/* ============================================================
 * 8. 课程（Canvas 同步或手动建）
 * ============================================================ */

export interface Course {
  id: Id;
  name: string;
  code?: string;
  semesterId?: Id;
  source: Source;
  externalKey?: string;
  /** 用户自选颜色（在 academic 色系内微调），UI 层用 */
  colorHint?: string;
  archived: boolean;
  createdAt: Instant;
  updatedAt: Instant;
}

/** Canvas 公告原文缓存：先落库，再按需送去 AI 提炼 */
export interface CanvasAnnouncement {
  externalKey: string; // 主键
  courseId?: Id;
  title: string;
  /** 已从 HTML 转为纯文本 */
  text: string;
  postedAt: Instant;
  htmlUrl?: string;
  aiStatus: 'new' | 'queued' | 'extracted' | 'ignored';
  draftId?: Id;
}

/* ============================================================
 * 9. 展开后的“发生”（只在内存中，不入库）
 * ============================================================ */

export interface Occurrence {
  eventId: Id;
  /** 该次的原始日期（例外表的 key） */
  originDate: LocalDate;
  start: LocalDateTime;
  end: LocalDateTime;
  allDay: boolean;
  title: string;
  tag: Tag;
  subtype: EventSubtype;
  location?: string;
  /** 教学周（仅按教学周重复的课程有） */
  week?: number;
  /** 这一次被例外改过（调教室/调时间） */
  modified?: boolean;
}

/** 24h 圆环的一段：已裁切到当天 [0, 1440] 分钟 */
export interface DaySegment {
  occurrence: Occurrence;
  startMinute: number;
  endMinute: number;
  continuesFromPrevDay: boolean;
  continuesToNextDay: boolean;
  /**
   * 轨道号：互相重叠的段被分到不同轨道（0 = 最外圈/主轨），
   * 圆环上可画成同心圆的内外圈，避免叠在一起看不清。
   */
  lane: number;
}

export interface DayAgenda {
  date: LocalDate;
  position?: TeachingWeekPosition;
  segments: DaySegment[];
  /** 当天最多需要几条轨道（= 最大同时重叠数） */
  laneCount: number;
  /** 当天到期的待办，在圆环上画刻度点 */
  dueTasks: Task[];
  allDay: Occurrence[];
  /** 当天内部的时间冲突 */
  conflicts: ConflictHit[];
}

/** 月视图（表格）的一格 */
export interface MonthDay {
  date: LocalDate;
  weekday: Weekday;
  inMonth: boolean;
  position?: TeachingWeekPosition;
  /** 与当天有交集的发生（跨天事件会出现在每一天） */
  occurrences: Occurrence[];
  dueTasks: Task[];
  /** 各身份的条目数，表格里画小色点 */
  tagCounts: Record<Tag, number>;
}

export interface MonthWeekRow {
  /** 该行对应的教学周（行内第一个落在学期内的日期） */
  teachingWeek?: number;
  days: MonthDay[];
}

export interface MonthMatrix {
  year: number;
  month: number; // 1–12
  weekStartsOn: 1 | 7;
  rows: MonthWeekRow[];
}

export interface ConflictHit {
  a: Occurrence;
  b: Occurrence;
  overlapMinutes: number;
}

/* ============================================================
 * 10. AI 草稿（待确认区，永远不直接写正式表）
 * ============================================================ */

export type DraftInputKind = 'text' | 'voice' | 'wechat' | 'canvasAnnouncement';

export type EventInput = Omit<
  CalendarEvent,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rangeStart' | 'rangeEnd' | 'source' | 'externalKey'
>;
export type TaskInput = Omit<
  Task,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'source' | 'externalKey' | 'completedAt'
>;

export interface DraftItem {
  id: Id;
  proposed: EventInput | TaskInput;
  /** AI 自评 0–1，低于阈值 UI 高亮提示 */
  confidence: number;
  /** 原文出处片段，方便用户核对 */
  evidence?: string;
  assumptions: string[];
  /** 本地校验结果（schema、时间合法性），不信任 AI */
  validation: { errors: string[]; warnings: string[] };
  /** 本地重新计算的冲突，不信任 AI 自己说的冲突 */
  conflicts: ConflictHit[];
  /** AI 给的备选时间段 */
  alternatives?: { start: LocalDateTime; end: LocalDateTime; reason: string }[];
  decision: 'pending' | 'accepted' | 'edited' | 'rejected';
  appliedEntityId?: Id;
}

export interface Draft {
  id: Id;
  createdAt: Instant;
  input: { kind: DraftInputKind; raw: string; announcementKey?: string };
  status: 'pending' | 'partiallyApplied' | 'applied' | 'discarded' | 'failed';
  items: DraftItem[];
  /** AI 需要用户补充的信息（“考试地点没写，要补吗？”） */
  questions: string[];
  summary?: string;
  meta: {
    model: string;
    promptVersion: number;
    latencyMs: number;
    usage?: { promptTokens: number; completionTokens: number };
    /** 原始响应，便于排查解析失败 */
    rawResponse?: string;
    error?: string;
  };
}

/* ============================================================
 * 11. 设置与密钥
 * ============================================================ */

export interface AppearanceSettings {
  scheme: 'light' | 'dark' | 'auto';
  background:
    | { kind: 'solid'; color: string }
    | { kind: 'gradient'; stops: string[]; angle: number }
    | { kind: 'mesh'; colors: string[]; seed: number }
    | { kind: 'image'; assetId: Id; dim: number };
  /** 背景深浅：负数提亮、正数压暗（-0.4 … 0.6），0 = 原样 */
  depth?: number;
  /** 背景纹理：flow = 流动线条（让玻璃的折射看得见） */
  pattern?: 'flow' | 'none';
  /** 玻璃材质参数，具体视觉等 UI 阶段再定 */
  glass: { blur: number; tint: number; opacity: number };
  /** 四色身份的用户自定义（不填用默认色板） */
  tagColors?: Partial<Record<Tag, string>>;
}

export interface Settings {
  id: 'singleton';
  timezone: string; // 'Asia/Shanghai'
  activeSemesterId?: Id;
  weekStartsOn: 1 | 7;
  defaultReminders: Partial<Record<Tag, Reminder[]>>;
  ai: {
    enabled: boolean;
    model: string; // 'deepseek-chat'
    baseUrl: string; // 'https://api.deepseek.com'
    /** 是否把未来 7 天日程标题发给 AI（隐私开关） */
    shareScheduleContext: boolean;
    contextDays: number; // 默认 7
  };
  canvas: {
    enabled: boolean;
    host?: string; // 'oc.sjtu.edu.cn'
    autoSyncMinutes: number; // 0 = 仅手动
    lookbackDays: number; // 默认 14
    lookaheadDays: number; // 默认 120
  };
  appearance: AppearanceSettings;
  schemaVersion: number;
}

/** 密钥单独存放，永不进入 JSON 备份、永不进入日志 */
export interface SecretStore {
  get(name: SecretName): Promise<string | undefined>;
  set(name: SecretName, value: string, opts?: { sessionOnly?: boolean }): Promise<void>;
  remove(name: SecretName): Promise<void>;
}
export type SecretName = 'deepseekApiKey' | 'canvasToken';

/* ============================================================
 * 12. 同步状态 & 备份
 * ============================================================ */

export interface SyncState {
  id: 'canvas';
  lastSuccessAt?: Instant;
  lastAttemptAt?: Instant;
  lastError?: string;
  /** 公告增量游标 */
  announcementsSince?: Instant;
  lastRunStats?: { created: number; updated: number; unchanged: number; missing: number };
}

export interface BackupFile {
  format: 'campus-planner-backup';
  schemaVersion: number;
  exportedAt: Instant;
  data: {
    settings: Omit<Settings, 'appearance'> & { appearance: Omit<AppearanceSettings, 'background'> };
    semesters: Semester[];
    courses: Course[];
    events: CalendarEvent[];
    tasks: Task[];
    drafts?: Draft[];
  };
}
