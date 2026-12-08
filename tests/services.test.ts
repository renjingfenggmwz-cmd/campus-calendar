import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { EventInput, Id, Instant, Semester, Task, TaskInput } from '../src/core/model/types';
import { ValidationError } from '../src/core/model/validate';
import { AppDB } from '../src/data/db';
import { createSecretStore } from '../src/data/secrets';
import { BackupFormatError } from '../src/services/backup';
import { CanvasNotConfiguredError } from '../src/services/canvas';
import { DraftApplyError } from '../src/services/drafts';
import { createServices } from '../src/services';
import { D, DT, SEM } from './fixtures';

/* ============================================================
 * 测试环境：每个用例独立的内存库 + 固定时钟 + 假网络
 * ============================================================ */
type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

function setup(opts: { route?: Route } = {}) {
  const tag = Math.random().toString(36).slice(2);
  let t = Date.parse('2026-12-07T06:00:00.000Z'); // 北京时间 12/7 周一 14:00
  let n = 0;
  const calls: { url: string; body?: unknown }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (!opts.route) throw new Error('unexpected fetch');
    return opts.route(url, init);
  }) as unknown as typeof fetch;
  const app = createServices({
    db: new AppDB(`test-${tag}`),
    secrets: createSecretStore(`secrets-${tag}`),
    clock: { now: () => new Date(t).toISOString() as Instant },
    newId: () => `id-${String(++n).padStart(4, '0')}` as Id,
    fetchImpl,
  });
  return { app, calls, tick: (ms = 60_000) => void (t += ms) };
}

const SEM_NO_HOLIDAY: Semester = { ...SEM, overrides: [] };

const classInput = (over: Partial<EventInput> = {}): EventInput => ({
  type: 'event',
  subtype: 'class',
  tag: 'academic',
  title: '高等数学',
  allDay: false,
  start: DT('2026-09-01T00:00'), // 故意给个不准的日期，交给节次换算
  end: DT('2026-09-01T01:00'),
  location: '东中院 3-105',
  recurrence: { kind: 'teachingWeek', semesterId: SEM.id, weekday: 4, weeks: { from: 1, to: 16, parity: 'all' } },
  course: { teacher: '王老师', periods: [1, 2] },
  reminders: [],
  ...over,
});

const taskInput = (over: Partial<TaskInput> = {}): TaskInput => ({
  type: 'task',
  subtype: 'monitorDuty',
  tag: 'monitor',
  title: '统计寒假离校名单',
  status: 'todo',
  due: DT('2026-12-11T17:00'),
  priority: 2,
  subtasks: [
    { id: 's1' as Id, title: '发通知', done: false, order: 0 },
    { id: 's2' as Id, title: '汇总', done: false, order: 1 },
  ],
  reminders: [],
  ...over,
});

/* ============================================================
 * 设置 / 学期 / 密钥
 * ============================================================ */
describe('设置与学期', () => {
  it('首次读取写入默认值；域名粘贴整条链接也能规范化', async () => {
    const { app } = setup();
    expect((await app.settings.get()).timezone).toBe('Asia/Shanghai');
    const s = await app.settings.update({ canvas: { enabled: true, host: 'https://Canvas.Test.edu/courses/123' } });
    expect(s.canvas.host).toBe('canvas.test.edu');
    expect(s.canvas.lookaheadDays).toBe(120); // 嵌套字段合并，不丢默认值
  });

  it('学期校验：第 1 周必须从周一开始', async () => {
    const { app } = setup();
    await expect(app.semesters.save({ ...SEM, week1Monday: D('2026-09-08') })).rejects.toThrow('必须是周一');
  });

  it('修改学期节次表后自动重算按节次排的课程，并支持切换当前学期', async () => {
    const { app } = setup();
    await app.semesters.save(SEM, { makeActive: true });
    const ev = await app.events.create(classInput());
    expect([ev.start, ev.end]).toEqual(['2026-09-10T08:00', '2026-09-10T09:40']);

    const shiftedPeriods = SEM.periods.map((p) =>
      p.period === 1
        ? { ...p, start: '08:30' as const, end: '09:15' as const }
        : p.period === 2
          ? { ...p, start: '09:25' as const, end: '10:10' as const }
          : p,
    );
    const { recomputed } = await app.semesters.save({ ...SEM, periods: shiftedPeriods as Semester['periods'] }, { makeActive: true });
    expect(recomputed).toBe(1);
    const updated = await app.events.get(ev.id);
    expect([updated!.start, updated!.end]).toEqual(['2026-09-10T08:30', '2026-09-10T10:10']);

    const spring: Semester = { ...SEM, id: 'sem-spring' as Id, name: '2026-2027 春季学期', week1Monday: D('2027-02-22') };
    await app.semesters.save(spring, { makeActive: true });
    expect((await app.settings.get()).activeSemesterId).toBe(spring.id);
    expect((await app.semesters.position(D('2027-02-22')))?.label).toBe('第 1 周 · 周一');
  });
});

describe('密钥存储', () => {
  it('持久保存 / 仅本次会话 / 删除，且与业务库隔离', async () => {
    const secrets = createSecretStore(`secrets-${Math.random()}`);
    await secrets.set('canvasToken', '  tok-1  ');
    expect(await secrets.get('canvasToken')).toBe('tok-1');
    await secrets.set('canvasToken', 'tok-2', { sessionOnly: true });
    expect(await secrets.get('canvasToken')).toBe('tok-2');
    await secrets.remove('canvasToken');
    expect(await secrets.get('canvasToken')).toBeUndefined();
  });
});

/* ============================================================
 * 日程
 * ============================================================ */
describe('日程服务', () => {
  it('按节次表换算时间、对齐首课日期，并出现在日视图和月视图里', async () => {
    const { app } = setup();
    await app.semesters.save(SEM, { makeActive: true });
    const ev = await app.events.create(classInput());
    expect([ev.start, ev.end]).toEqual(['2026-09-10T08:00', '2026-09-10T09:40']);
    expect([ev.rangeStart, ev.rangeEnd]).toEqual(['2026-09-07', '2026-12-27']);

    const day = await app.events.dayAgenda(D('2026-12-10'));
    expect(day.position?.label).toBe('第 14 周 · 周四');
    expect(day.segments.map((s) => [s.occurrence.title, s.startMinute, s.endMinute])).toEqual([['高等数学', 480, 580]]);

    const month = await app.events.monthMatrix(2026, 12);
    const thursdays = month.rows.flatMap((r) => r.days).filter((d) => d.occurrences.length).map((d) => d.date);
    expect(thursdays).toEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24']);
  });

  it('改节次表后，相关课程时间自动重算', async () => {
    const { app } = setup();
    await app.semesters.save(SEM, { makeActive: true });
    const ev = await app.events.create(classInput());
    const r = await app.semesters.save({ ...SEM, periods: [{ period: 1, start: '08:10' as never, end: '08:55' as never }, { period: 2, start: '09:05' as never, end: '09:50' as never }] });
    expect(r.recomputed).toBe(1);
    expect((await app.events.get(ev.id))!.start).toBe('2026-09-10T08:10');
  });

  it('单次改期到学期外：索引范围随之扩大，数据库查询仍能找到', async () => {
    const { app } = setup();
    await app.semesters.save(SEM_NO_HOLIDAY, { makeActive: true });
    const ev = await app.events.create(classInput());
    await app.events.setOccurrenceException(ev.id, D('2026-12-24'), { start: DT('2027-01-05T14:00') });
    const day = await app.events.dayAgenda(D('2027-01-05'));
    expect(day.segments.map((s) => s.occurrence.start)).toEqual(['2027-01-05T14:00']);
    expect((await app.events.dayAgenda(D('2026-12-24'))).segments).toHaveLength(0);
  });

  it('校验失败抛 ValidationError；软删除后视图里消失，恢复后回来', async () => {
    const { app } = setup();
    await expect(
      app.events.create({ ...classInput({ recurrence: undefined, course: undefined }), start: DT('2026-12-08T10:00'), end: DT('2026-12-08T09:00') }),
    ).rejects.toBeInstanceOf(ValidationError);

    const ev = await app.events.create({ ...classInput({ recurrence: undefined, course: undefined }), start: DT('2026-12-08T10:00'), end: DT('2026-12-08T11:00') });
    await app.events.remove(ev.id);
    expect((await app.events.dayAgenda(D('2026-12-08'))).segments).toHaveLength(0);
    await app.events.restore(ev.id);
    expect((await app.events.dayAgenda(D('2026-12-08'))).segments).toHaveLength(1);
  });
});

/* ============================================================
 * 待办
 * ============================================================ */
describe('待办服务', () => {
  it('子任务推进 → doing；完成 → 记录 completedAt；重新打开 → 清空', async () => {
    const { app } = setup();
    const t = await app.tasks.create(taskInput());
    let cur = await app.tasks.toggleSubtask(t.id, 's1' as Id);
    expect(cur.status).toBe('doing');
    cur = await app.tasks.setStatus(t.id, 'done');
    expect(cur.completedAt).toBeDefined();
    cur = await app.tasks.setStatus(t.id, 'todo');
    expect(cur.completedAt).toBeUndefined();
  });

  it('子任务增删排序，order 始终连续', async () => {
    const { app } = setup();
    const t = await app.tasks.create(taskInput());
    let cur = await app.tasks.addSubtask(t.id, '催交', DT('2026-12-10T20:00'));
    const added = cur.subtasks[2].id;
    cur = await app.tasks.reorderSubtasks(t.id, ['s1' as Id, added, 's2' as Id]);
    expect(cur.subtasks.map((s) => [s.title, s.order])).toEqual([['发通知', 0], ['催交', 1], ['汇总', 2]]);
    cur = await app.tasks.removeSubtask(t.id, 's1' as Id);
    expect(cur.subtasks.map((s) => s.order)).toEqual([0, 1]);
  });

  it('把待办排进时间块：生成日程并关联，24h 圆环上可见', async () => {
    const { app } = setup();
    const t = await app.tasks.create(taskInput());
    const block = await app.tasks.planBlock(t.id, DT('2026-12-09T19:00'), DT('2026-12-09T20:00'));
    expect((await app.tasks.get(t.id))!.plannedEventIds).toEqual([block.id]);
    const day = await app.events.dayAgenda(D('2026-12-09'));
    expect(day.segments[0]).toMatchObject({ startMinute: 1140, endMinute: 1200, occurrence: { tag: 'monitor' } });
  });
});

/* ============================================================
 * Canvas 同步（经过真实 Dexie 存储）
 * ============================================================ */
describe('Canvas 同步编排', () => {
  const plannerTitle = { value: '实验报告 1' };
  const canvasRoute: Route = (url) => {
    const p = decodeURIComponent(url.split('p=')[1] ?? '');
    const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
    if (p.startsWith('/api/v1/courses')) return json([{ id: '11', name: '大学物理实验' }]);
    if (p.startsWith('/api/v1/planner/items'))
      return json([
        {
          course_id: '11',
          plannable_id: '501',
          plannable_type: 'assignment',
          plannable: { id: '501', title: plannerTitle.value, due_at: '2026-12-09T15:59:00Z' },
          submissions: { submitted: false },
        },
      ]);
    if (p.startsWith('/api/v1/announcements'))
      return json([{ id: '77', title: '期末考试安排', message: '<p>12月28日上午考试</p>', posted_at: '2026-12-06T02:00:00Z', context_code: 'course_11' }]);
    if (p.startsWith('/api/v1/users/self/profile')) return json({ id: '1' });
    return new Response('{}', { status: 404 });
  };

  it('未配置时给出明确错误', async () => {
    const { app } = setup({ route: canvasRoute });
    await expect(app.canvas.sync()).rejects.toBeInstanceOf(CanvasNotConfiguredError);
  });

  it('两次同步不重复；用户改过的标题被 pin，之后不被覆盖；公告入库等待 AI', async () => {
    const { app, tick } = setup({ route: canvasRoute });
    await app.settings.update({ canvas: { enabled: true, host: 'canvas.test.edu' } });
    await app.deps.secrets.set('canvasToken', 'tok');

    const r1 = await app.canvas.sync();
    tick();
    const r2 = await app.canvas.sync();
    expect([r1.created, r2.created, r2.unchanged]).toEqual([1, 0, 1]);
    expect(await app.deps.db.tasks.count()).toBe(1);
    expect(await app.deps.db.courses.count()).toBe(1);

    const t = (await app.deps.db.tasks.toArray())[0];
    expect(t).toMatchObject({ due: '2026-12-09T23:59', tag: 'deadline' });
    expect(t.reminders).toHaveLength(2); // 来自默认设置的 deadline 提醒

    await app.tasks.update(t.id, { title: '物理实验报告（我的叫法）' });
    plannerTitle.value = '实验报告 1（老师改名）';
    tick();
    await app.canvas.sync();
    const after = (await app.tasks.get(t.id))!;
    expect(after.title).toBe('物理实验报告（我的叫法）');
    expect(after.pinnedFields).toEqual(['title']);

    expect((await app.canvas.newAnnouncements()).map((a) => a.title)).toEqual(['期末考试安排']);
    expect((await app.canvas.status())?.lastSuccessAt).toBeDefined();
  });

  it('测试连接：成功 / Token 无效', async () => {
    const { app } = setup({ route: canvasRoute });
    expect(await app.canvas.testConnection('canvas.test.edu', 'tok')).toEqual({ ok: true });
    const bad = setup({ route: () => new Response('{"error":"x"}', { status: 401 }) });
    expect(await bad.app.canvas.testConnection('canvas.test.edu', 'tok')).toEqual({ ok: false, reason: '令牌无效、已过期或已被删除，请重新生成一个' });
  });

  it('没有转发服务（静态托管返回 404 网页）时，说清楚原因', async () => {
    const { app } = setup({ route: () => new Response('<html>404</html>', { status: 404 }) });
    const r = await app.canvas.testConnection('canvas.test.edu', 'tok');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/转发服务不可用/);

    await app.settings.update({ canvas: { enabled: true, host: 'canvas.test.edu' } });
    await app.deps.secrets.set('canvasToken', 'tok');
    await expect(app.canvas.sync()).rejects.toThrow(/转发服务不可用/);
  });
});

/* ============================================================
 * AI → 草稿 → 确认写入
 * ============================================================ */
describe('AI 草稿闭环', () => {
  const aiReply = (payload: unknown) =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }] }));

  const meetingAndDuty = {
    items: [
      {
        kind: 'event', tag: 'monitor', subtype: 'meeting', title: '班委会',
        start: '2026-12-10T09:00', end: '2026-12-10T10:00', location: null, confidence: 0.9,
        alternatives: [{ start: '2026-12-10T10:00', end: '2026-12-10T11:00', reason: '避开高数课' }],
      },
      {
        kind: 'task', tag: 'monitor', subtype: 'monitorDuty', title: '统计离校名单', due: '2026-12-11T17:00', confidence: 0.85,
        subtasks: [{ title: '发通知', due: '2026-12-08T12:00' }, { title: '汇总', due: '2026-12-11T12:00' }],
      },
    ],
    questions: [],
    summary: '1 个会议 + 1 项班务',
  };

  async function ready(route: Route) {
    const env = setup({ route });
    await env.app.semesters.save(SEM, { makeActive: true });
    await env.app.events.create(classInput());
    await env.app.settings.update({ ai: { enabled: true } });
    await env.app.deps.secrets.set('deepseekApiKey', 'sk-test');
    return env;
  }

  it('解析 → 草稿入库（不写正式表）→ 采用备选时段消除冲突 → 写入', async () => {
    const { app, calls } = await ready(() => aiReply(meetingAndDuty));
    const draft = await app.ai.parse('周四上午9点开班委会，周五5点前交离校名单', 'wechat');

    // 上下文里带了真实课表和教学周
    const userMsg = (calls[0].body as { messages: { content: string }[] }).messages[1].content;
    expect(userMsg).toContain('2026-12-07 周一（今天） · 第14周');
    expect(userMsg).toContain('[academic] 高等数学');

    expect(await app.deps.db.events.count()).toBe(1); // 只有原来的课
    expect(await app.deps.db.tasks.count()).toBe(0);
    const [meeting, duty] = draft.items;
    expect(meeting.conflicts.map((c) => c.b.title)).toEqual(['高等数学']);

    const d2 = await app.drafts.useAlternative(draft.id, meeting.id, 0);
    expect(d2.items[0]).toMatchObject({ decision: 'edited', conflicts: [] });
    await app.drafts.setDecision(draft.id, duty.id, 'accepted');

    const { draft: done, created } = await app.drafts.apply(draft.id);
    expect(done.status).toBe('applied');
    expect(created.map((c) => c.source)).toEqual([
      { kind: 'ai', draftId: draft.id },
      { kind: 'ai', draftId: draft.id },
    ]);
    const day = await app.events.dayAgenda(D('2026-12-10'));
    expect(day.segments.map((s) => s.occurrence.title)).toEqual(['高等数学', '班委会']);
    expect(day.conflicts).toHaveLength(0);
    expect(((await app.deps.db.tasks.toArray())[0] as Task).subtasks).toHaveLength(2);

    await expect(app.drafts.editItem(draft.id, duty.id, { title: 'x' })).rejects.toThrow('已处理完毕');
  });

  it('批量写入是原子的：有一条不合格，整批都不写', async () => {
    const { app } = await ready(() => aiReply(meetingAndDuty));
    const draft = await app.ai.parse('…');
    const [meeting, duty] = draft.items;
    await app.drafts.editItem(draft.id, meeting.id, { end: DT('2026-12-10T08:00') }); // 结束早于开始
    await expect(app.drafts.apply(draft.id, [meeting.id, duty.id])).rejects.toBeInstanceOf(DraftApplyError);
    expect(await app.deps.db.tasks.count()).toBe(0);
    expect(await app.deps.db.events.count()).toBe(1);
    expect((await app.drafts.get(draft.id))!.status).toBe('pending');
  });

  it('部分写入 → partiallyApplied；拒绝剩下的再 apply 不会重复写', async () => {
    const { app } = await ready(() => aiReply(meetingAndDuty));
    const draft = await app.ai.parse('…');
    const [meeting, duty] = draft.items;
    const r1 = await app.drafts.apply(draft.id, [duty.id]);
    expect(r1.draft.status).toBe('partiallyApplied');
    await app.drafts.setDecision(draft.id, meeting.id, 'rejected');
    await expect(app.drafts.apply(draft.id, [duty.id])).rejects.toThrow('没有选中任何条目');
    expect(await app.deps.db.tasks.count()).toBe(1);
  });

  it('Canvas 公告交给 AI：没有可提取内容 → 标记 ignored', async () => {
    const { app } = await ready((url) =>
      url.includes('deepseek') ? aiReply({ items: [], questions: [], summary: '纯通知' }) : new Response('[]'),
    );
    await app.deps.db.announcements.add({
      externalKey: 'canvas:canvas.test.edu:announcement:1', title: '欢迎', text: '欢迎选课', postedAt: '2026-12-01T00:00:00Z' as Instant, aiStatus: 'new',
    });
    const draft = await app.ai.extractAnnouncement('canvas:canvas.test.edu:announcement:1');
    expect(draft.input.kind).toBe('canvasAnnouncement');
    expect((await app.deps.db.announcements.get('canvas:canvas.test.edu:announcement:1'))!.aiStatus).toBe('ignored');
  });

  it('未开启 AI 或没填 Key 时给出明确错误', async () => {
    const { app } = setup();
    await expect(app.ai.parse('x')).rejects.toThrow('请先在设置中开启 AI 秘书');
    await app.settings.update({ ai: { enabled: true } });
    await expect(app.ai.parse('x')).rejects.toThrow('DeepSeek API Key');
  });
});

/* ============================================================
 * 备份
 * ============================================================ */
describe('清空日程', () => {
  it('只删非 Canvas 的日程、待办、课程和草稿，Canvas 同步的保留', async () => {
    const { app } = setup({});
    await app.events.create({ type: 'event', subtype: 'meeting', tag: 'monitor', title: '班会', allDay: false, start: DT('2026-12-10T15:00'), end: DT('2026-12-10T16:00'), reminders: [] });
    await app.tasks.create({ type: 'task', subtype: 'todo', status: 'todo', priority: 1, tag: 'life', title: '买牛奶', reminders: [], subtasks: [] } as unknown as TaskInput);
    await app.deps.db.tasks.put({ ...(await app.deps.db.tasks.toArray())[0], id: 'c1' as Id, title: 'Canvas 作业', source: { kind: 'canvas', externalKey: 'canvas:x:assignment:1', remoteHash: 'h', syncedAt: '2026-12-01T00:00:00Z' as Instant } } as Task);
    const r = await app.backup.clearSchedules();
    expect(r).toEqual({ events: 1, tasks: 1 });
    expect((await app.deps.db.tasks.toArray()).map((t) => t.title)).toEqual(['Canvas 作业']);
    expect(await app.deps.db.events.count()).toBe(0);
  });
});

describe('备份导入导出', () => {
  it('导出不含密钥和背景图；替换导入到新设备后数据一致', async () => {
    const a = setup();
    await a.app.semesters.save(SEM, { makeActive: true });
    await a.app.events.create(classInput());
    await a.app.tasks.create(taskInput());
    await a.app.deps.secrets.set('deepseekApiKey', 'sk-SECRET');
    const file = await a.app.backup.exportBackup();
    const text = JSON.stringify(file);
    expect(text).not.toContain('sk-SECRET');
    expect(text).not.toContain('"background"');

    const b = setup();
    const r = await b.app.backup.importBackup(text, 'replace');
    expect(r.imported).toEqual({ events: 1, tasks: 1, courses: 0, semesters: 1 });
    expect((await b.app.settings.get()).activeSemesterId).toBe(SEM.id);
    expect((await b.app.settings.get()).appearance.background.kind).toBe('mesh'); // 保留本机背景
    const day = await b.app.events.dayAgenda(D('2026-12-10'));
    expect(day.segments).toHaveLength(1);
  });

  it('合并导入：较新的覆盖，较旧的跳过', async () => {
    const a = setup();
    const t = await a.app.tasks.create(taskInput());
    const file = await a.app.backup.exportBackup();

    a.tick();
    await a.app.tasks.update(t.id, { title: '本机更新过的标题' });
    const r = await a.app.backup.importBackup(file, 'merge');
    expect(r.skippedOlder).toBe(1);
    expect((await a.app.tasks.get(t.id))!.title).toBe('本机更新过的标题');

    const newer = structuredClone(file);
    newer.data.tasks[0] = { ...newer.data.tasks[0], title: '备份里更新的标题', updatedAt: '2030-01-01T00:00:00.000Z' as Instant };
    await a.app.backup.importBackup(newer, 'merge');
    expect((await a.app.tasks.get(t.id))!.title).toBe('备份里更新的标题');
  });

  it('非法文件被拒绝，且不改动任何数据', async () => {
    const { app } = setup();
    await app.tasks.create(taskInput());
    await expect(app.backup.importBackup('not json', 'replace')).rejects.toBeInstanceOf(BackupFormatError);
    await expect(app.backup.importBackup({ format: 'other' }, 'replace')).rejects.toBeInstanceOf(BackupFormatError);
    expect(await app.deps.db.tasks.count()).toBe(1);
  });

  it('导入时逐条校验，坏条目跳过并报告', async () => {
    const a = setup();
    await a.app.tasks.create(taskInput());
    const file = await a.app.backup.exportBackup();
    file.data.tasks.push({ ...file.data.tasks[0], id: 'bad' as Id, title: '   ' });
    const r = await setup().app.backup.importBackup(file, 'replace');
    expect(r.skippedInvalid).toEqual([{ id: 'bad', reason: '标题不能为空' }]);
  });

  it('可选包含 AI 草稿导出，且密钥始终隔离', async () => {
    const a = setup();
    await a.app.deps.secrets.set('canvasToken', 'canvas-SECRET');
    await a.app.deps.db.drafts.put({
      id: 'd-1' as Id,
      createdAt: '2026-12-07T06:00:00.000Z' as Instant,
      input: { kind: 'text', raw: '明晚 7 点开会' },
      status: 'pending',
      items: [],
      questions: [],
      meta: { model: 'deepseek-chat', promptVersion: 1, latencyMs: 10 },
    });
    const withoutDrafts = await a.app.backup.exportBackup();
    expect(withoutDrafts.data.drafts).toBeUndefined();

    const withDrafts = await a.app.backup.exportBackup({ includeDrafts: true });
    expect(withDrafts.data.drafts).toHaveLength(1);
    expect(JSON.stringify(withDrafts)).not.toContain('canvas-SECRET');
  });
});
