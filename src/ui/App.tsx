/**
 * 界面预览（第三版：手机优先 + 液态玻璃）。只通过 services 读写数据，不直接碰数据库。
 *
 * 手机：顶部大标题 + 右上角两个圆按钮；底部悬浮标签栏（日程 / 月历 / 待办）+ 独立的 AI 圆钮。
 * 桌面：标题 + 右上角悬浮工具栏；日视图左圆环右列表。
 * 切换日期：先把新数据读好，再用视图过渡一次性换上（不会先空后满）；手机上可左右轻扫。
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppearanceSettings, DayAgenda, Draft, Id, LocalDate, Occurrence, MonthMatrix, Settings, Tag, Task, TeachingWeekPosition } from '../core/model/types';
import { addDays, dateOf, instantToLocal, localToMinutes, mondayOf } from '../core/time/tz';
import { deliverFile } from '../platform/download';
import { createServices, type Services } from '../services';
import type { SettingsPage } from './components/SettingsSheet';
import { AiNotConfiguredError } from '../services/ai';
import { Backdrop, sceneEdgeColors } from './components/Backdrop';
import { TaskList, Timeline } from './components/DayPanel';
import { DayRing } from './components/DayRing';
import type { EditorTarget } from './components/ItemEditor';
import { MonthGrid } from './components/MonthGrid';
import { MonthTable } from './components/MonthTable';
import { WeekStrip, type WeekDay } from './components/WeekStrip';
import { prepare } from './setup';
import { BG_PRESETS, dateTitle, DEFAULT_TAG_COLORS, isDarkBg, syncSummary, TAG_LABEL, tagColor } from './format';
import { Glass, GlassProvider } from './glass/Glass';
import { Segmented } from './glass/Segmented';
import { slideSwap, useIsMobile, useSwipe, withTransition } from './hooks';
import { CalendarIcon, ChecklistIcon, ChevronLeft, ChevronRight, GearIcon, PlusIcon, RingIcon, Sparkles } from './icons';

const AppearanceSheet = lazy(() => import('./components/AppearanceSheet').then((m) => ({ default: m.AppearanceSheet })));
const AiSettingsSheet = lazy(() => import('./components/AiSettingsSheet').then((m) => ({ default: m.AiSettingsSheet })));
const BackupSheet = lazy(() => import('./components/BackupSheet').then((m) => ({ default: m.BackupSheet })));
const CanvasSheet = lazy(() => import('./components/CanvasSheet').then((m) => ({ default: m.CanvasSheet })));
const DraftSheet = lazy(() => import('./components/DraftSheet').then((m) => ({ default: m.DraftSheet })));
const EamsImportSheet = lazy(() => import('./components/EamsImportSheet').then((m) => ({ default: m.EamsImportSheet })));
const ItemEditor = lazy(() => import('./components/ItemEditor').then((m) => ({ default: m.ItemEditor })));
const SemesterSheet = lazy(() => import('./components/SemesterSheet').then((m) => ({ default: m.SemesterSheet })));
const SettingsSheet = lazy(() => import('./components/SettingsSheet').then((m) => ({ default: m.SettingsSheet })));

const app: Services = createServices({ canvasProxyBase: import.meta.env.VITE_CANVAS_PROXY || undefined });
const ready = prepare(app);

type View = 'day' | 'month' | 'tasks';

interface Data {
  agenda: DayAgenda;
  tasks: Task[];
  drafts: Draft[];
  position?: TeachingWeekPosition;
  matrix: MonthMatrix;
  week: WeekDay[];
}

const TAG_ORDER: Tag[] = ['academic', 'deadline', 'monitor', 'life'];

/** 一次读齐某天需要的全部数据 */
async function loadAll(date: LocalDate): Promise<Data> {
  const [y, m] = date.split('-').map(Number);
  const monday = mondayOf(date);
  const weekDates = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const [agenda, tasks, drafts, position, matrix, weekAgendas] = await Promise.all([
    app.events.dayAgenda(date),
    app.tasks.listOpen(),
    app.drafts.pending(),
    app.semesters.position(date),
    app.events.monthMatrix(y, m),
    Promise.all(weekDates.map((d) => app.events.dayAgenda(d))),
  ]);
  const week = weekAgendas.map((a) => ({
    date: a.date,
    tags: TAG_ORDER.filter(
      (t) => a.segments.some((s) => s.occurrence.tag === t && s.occurrence.subtype !== 'routine') || a.allDay.some((o) => o.tag === t) || a.dueTasks.some((x) => x.tag === t),
    ),
  }));
  return { agenda, tasks, drafts, position, matrix, week };
}

export function App() {
  const mobile = useIsMobile();
  const [settings, setSettings] = useState<Settings>();
  const [view, setView] = useState<View>('day');
  const [nowISO, setNowISO] = useState(() => new Date().toISOString());
  const nowLocal = settings ? instantToLocal(nowISO, settings.timezone) : undefined;
  const today = nowLocal ? dateOf(nowLocal) : undefined;
  const [date, setDate] = useState<LocalDate>();
  const [data, setData] = useState<Data>();
  const [selected, setSelected] = useState<string>();
  const [sheet, setSheet] = useState<'settings' | 'ai' | SettingsPage>();
  // 子设置页关掉后回到哪里（从设置进来回设置，从 AI 秘书进来回 AI 秘书）
  // 子设置页关掉后：从 AI 秘书进来的回 AI 秘书，其余直接全部关掉（不再弹回设置首页）
  const [returnTo, setReturnTo] = useState<'ai'>();
  const closeSub = () => { setSheet(returnTo); setReturnTo(undefined); };
  const [toast, setToast] = useState<string>();
  const [editor, setEditor] = useState<EditorTarget>();

  const say = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(undefined), 2600);
  }, []);

  // 启动
  useEffect(() => {
    ready.then(async () => {
      const s = await app.settings.get();
      const d = dateOf(instantToLocal(new Date().toISOString(), s.timezone));
      const first = await loadAll(d);
      setSettings(s);
      setDate(d);
      setData(first);
    });
    const t = setInterval(() => setNowISO(new Date().toISOString()), 30_000);
    return () => clearInterval(t);
  }, []);

  /**
   * 预加载：当前这天的前一天、后一天提前读好，换天时直接拿来用，不用等数据库。
   * 数据有变化（refresh）时整个清掉。
   */
  const ringEl = useRef<HTMLDivElement | null>(null);
  const cache = useRef(new Map<LocalDate, Promise<Data>>());
  const load = useCallback((d: LocalDate) => {
    let p = cache.current.get(d);
    if (!p) {
      p = loadAll(d);
      cache.current.set(d, p);
    }
    return p;
  }, []);
  useEffect(() => {
    if (!date) return;
    // 前后一天先读；本周其余几天稍后空闲时再读（点周条上任何一天都不用等）
    const near = [addDays(date, -1), addDays(date, 1)];
    const monday = mondayOf(date);
    const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const keep = new Set([date, ...near, ...week]);
    for (const k of cache.current.keys()) if (!keep.has(k)) cache.current.delete(k);
    near.forEach((d) => load(d));
    const t = setTimeout(() => week.forEach((d) => d !== date && load(d)), 400);
    return () => clearTimeout(t);
  }, [date, load]);

  /**
   * 切换日期。from = 'swipe'：在圆环上轻扫，滑出 / 滑入由手势自己做，这里不再加页面平移。
   */
  const goTo = useCallback(
    async (d: LocalDate, from?: 'swipe') => {
      if (!date || d === date) return;
      const next = await load(d);
      const apply = () => {
        setDate(d);
        setData(next);
        setSelected(undefined);
      };
      if (mobile) {
        if (from === 'swipe') return apply(); // 轻扫：滑出 / 滑入由手势自己做
        // 日程页点日期：和轻扫一样翻页，只翻圆环，周条不动
        const ring = view === 'day' ? ringEl.current : null;
        if (ring) return slideSwap(ring, d > date ? 1 : -1, apply, 120);
        // 其他页面：直接换数据，当前页做一个轻平移（View Transition 要给整页截图，iPhone 上会掉帧）
        apply();
        // 先清掉再加上，连续快速换天时动画也能重新开始
        setSlide(undefined);
        const dir = d > date ? 'left' : 'right';
        requestAnimationFrame(() => setSlide(dir));
      } else withTransition(apply, d > date ? 'left' : 'right');
    },
    [date, mobile, load, view],
  );

  /** 数据变了（勾选、写入草稿、同步）：清掉预加载，原地刷新，不做过渡 */
  const refresh = useCallback(async () => {
    cache.current.clear();
    if (date) setData(await load(date));
  }, [date, load]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // 手机：三个页面常驻，切换只换可见性，并记住各自的滚动位置（和 iOS 一样）
  const scrollPos = useRef<Partial<Record<View, number>>>({});
  const [entering, setEntering] = useState<View>();
  const [slide, setSlide] = useState<'left' | 'right'>();
  const switchView = (v: View) => {
    if (!mobile) return withTransition(() => setView(v), 'fade');
    scrollPos.current[view] = window.scrollY;
    setEntering(v);
    setView(v);
  };
  useLayoutEffect(() => {
    if (mobile) window.scrollTo(0, scrollPos.current[view] ?? 0);
  }, [view, mobile]);

  // 打开应用 / 切回前台时：距上次成功同步超过设定间隔，就在后台悄悄同步一次
  const started = !!date;
  useEffect(() => {
    if (!started) return;
    let running = false;
    const tick = async () => {
      if (running || document.visibilityState !== 'visible') return;
      const s = await app.settings.get();
      if (!s.canvas.enabled || !s.canvas.host || !s.canvas.autoSyncMinutes) return;
      if (!(await app.deps.secrets.get('canvasToken'))) return;
      const last = (await app.canvas.status())?.lastSuccessAt;
      if (last && Date.now() - Date.parse(last) < s.canvas.autoSyncMinutes * 60_000) return;
      running = true;
      try {
        const r = await app.canvas.sync();
        if (r.created || r.updated || r.newAnnouncements.length) {
          say(syncSummary(r));
          refreshRef.current();
        }
      } catch (e) {
        say(`Canvas 自动同步失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        running = false;
      }
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => document.removeEventListener('visibilitychange', tick);
  }, [started, say]);

  // 外观 → CSS 变量
  const appearance = settings?.appearance;
  const scheme = useResolvedScheme(appearance?.scheme ?? 'auto');
  useEffect(() => {
    if (!appearance) return;
    const root = document.documentElement;
    root.dataset.scheme = scheme;
    root.style.setProperty('--glass-blur', `${appearance.glass.blur}px`);
    root.style.setProperty('--glass-blur-n', String(appearance.glass.blur));
    root.style.setProperty('--glass-opacity', String(appearance.glass.opacity));
    for (const [t, c] of Object.entries({ ...DEFAULT_TAG_COLORS, ...appearance.tagColors })) root.style.setProperty(`--c-${t}`, c);
    // 网页底色 = 背景最下面的颜色：iOS 26 底部那条画不到固定内容的区域，露出来也和背景连成一片
    const edges = sceneEdgeColors(effectiveBackground(appearance, scheme), appearance.depth ?? 0, appearance.pattern ?? 'flow');
    root.style.backgroundColor = edges.bottom;
    // 注意只设 html：body 是普通块，它的底色会盖在 z-index:-1 的背景层上面
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', edges.top);
  }, [appearance, scheme]);

  const updateAppearance = async (a: AppearanceSettings) => {
    setSettings((s) => (s ? { ...s, appearance: a } : s));
    await app.settings.update({ appearance: a });
  };

  const nowMinute = useMemo(() => {
    if (!nowLocal || date !== today) return undefined;
    return localToMinutes(nowLocal) - localToMinutes(`${today}T00:00` as never);
  }, [nowLocal, date, today]);

  const ringSwipe = useSwipe<HTMLDivElement>((dir) => (date ? goTo(addDays(date, dir), 'swipe') : undefined), { carry: true });
  const setRingEl = useCallback(
    (el: HTMLDivElement | null) => {
      ringEl.current = el;
      ringSwipe(el);
    },
    [ringSwipe],
  );

  if (!data || !date || !nowLocal || !today || !appearance) {
    return <div className="backdrop" style={{ background: 'var(--fill)' }} />;
  }

  const { agenda, tasks, drafts, position, matrix, week } = data;
  const pendingCount = drafts.reduce((n, d) => n + d.items.filter((i) => !i.appliedEntityId && i.decision !== 'rejected').length, 0);
  const soonTasks = tasks.filter((t) => t.due && dateOf(t.due) <= addDays(date, 7));
  const laterTasks = tasks.filter((t) => !soonTasks.includes(t));

  const toggleTask = async (id: Id) => {
    const t = tasks.find((x) => x.id === id) ?? (await app.tasks.get(id));
    if (!t) return;
    await app.tasks.setStatus(id, t.status === 'done' ? 'todo' : 'done');
    if (t.status !== 'done') say(`已完成「${t.title}」`);
    refresh();
  };
  const toggleSub = async (id: Id, sub: Id) => {
    await app.tasks.toggleSubtask(id, sub);
    refresh();
  };
  const exportIcs = async () => {
    const r = await app.exporter.ics();
    const how = await deliverFile(r.filename, r.content);
    if (how !== 'cancelled') say(`已导出 ${r.stats.events + r.stats.tasks + r.stats.subtasks} 项`);
  };
  const newItem = () => date && setEditor({ mode: 'new', type: view === 'tasks' ? 'task' : 'event', date });
  const editOccurrence = async (o: Occurrence) => {
    const ev = await app.events.get(o.eventId);
    if (ev) setEditor({ mode: 'event', event: ev, originDate: ev.recurrence ? o.originDate : undefined });
  };
  const editTask = (t: Task) => setEditor({ mode: 'task', task: t });
  const shift = (dir: -1 | 1) => goTo(view === 'month' ? shiftMonth(date, dir) : addDays(date, dir));

  const title =
    view === 'tasks' ? '待办' : view === 'month' ? `${Number(date.slice(5, 7))}月` : mobile ? `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日` : dateTitle(date);
  const subtitle =
    view === 'tasks'
      ? `${tasks.length} 项未完成`
      : view === 'month'
        ? `${date.slice(0, 4)} 年${position && position.week >= 1 ? ` · ${position.label.split(' · ')[0]}` : ''}`
        : (position?.label ?? '未设置学期');

  const taskLists = (
    <>
      <TaskList title="一周内到期" tasks={soonTasks} now={nowLocal} onToggle={toggleTask} onToggleSub={toggleSub} onEdit={editTask} />
      {laterTasks.length > 0 && <TaskList title="之后 / 无截止" tasks={laterTasks} now={nowLocal} onToggle={toggleTask} onToggleSub={toggleSub} onEdit={editTask} />}
    </>
  );

  const ringCard = (
    <Glass className="ring-card rise">
      <div ref={setRingEl} className="swipe-area">
        <DayRing key={date} agenda={agenda} nowMinute={nowMinute} isPast={date < today} selected={selected} onSelect={setSelected} />
      </div>
      <div className="legend">
        {TAG_ORDER.map((t) => (
          <span key={t}><i className="dot" style={{ background: tagColor(t) }} />{TAG_LABEL[t]}</span>
        ))}
        <span><i className="dot" style={{ background: 'var(--c-deadline)', borderRadius: 2, width: 4, height: 10 }} />DDL</span>
      </div>
    </Glass>
  );

  const weekStrip = (
    <WeekStrip
      days={week}
      selected={date}
      today={today}
      weekLabel={position && position.week >= 1 && position.week <= 30 ? `第 ${position.week} 周` : `${Number(date.slice(5, 7))}月`}
      onPick={goTo}
      onShiftWeek={(dir) => goTo(addDays(date, dir * 7))}
    />
  );

  const pane = (v: View, node: ReactNode) => (
    <section
      key={v}
      className={`pane ${view === v ? 'on' : 'off'}${entering === v && view === v ? ' entering' : ''}${view === v && slide && !entering ? ` slide-${slide}` : ''}`}
      aria-hidden={view !== v}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        setEntering(undefined);
        setSlide(undefined);
      }}
    >
      {node}
    </section>
  );

  let content;
  if (mobile)
    content = (
      <div className="panes">
        {pane('day', (
          <div className="stack">
            {weekStrip}
            {ringCard}
            <Timeline agenda={agenda} selected={selected} onSelect={setSelected} onEdit={editOccurrence} />
          </div>
        ))}
        {pane('month', (
          <MonthGrid
            matrix={matrix}
            today={today}
            selected={date}
            onPick={goTo}
            onShiftMonth={(dir) => goTo(shiftMonth(date, dir))}
            onEditOccurrence={editOccurrence}
            onEditTask={editTask}
          />
        ))}
        {pane('tasks', <div className="stack">{taskLists}</div>)}
      </div>
    );
  else if (view === 'month') content = <MonthTable matrix={matrix} today={today} onPick={(d) => { goTo(d); switchView('day'); }} />;
  else
    content = (
      <div className="stack">
        {weekStrip}
        <div className="day-grid">
          <div className="stack">{ringCard}</div>
          <div className="stack">
            <Timeline agenda={agenda} selected={selected} onSelect={setSelected} onEdit={editOccurrence} />
            {taskLists}
          </div>
        </div>
      </div>
    );

  return (
    <GlassProvider blur={appearance.glass.blur}>
      <Backdrop bg={effectiveBackground(appearance, scheme)} depth={appearance.depth ?? 0} pattern={appearance.pattern ?? 'flow'} />
      <div className={`shell${mobile ? ' m' : ''}`}>
        <header className="title-block">
          <h1>{title}</h1>
          <div className="sub">
            {subtitle}
            {date !== today && view !== 'tasks' && (
              <a href="#" onClick={(e) => { e.preventDefault(); goTo(today); }}>回到今天</a>
            )}
          </div>
        </header>

        {mobile ? (
          <div className="m-actions">
            <Glass as="button" className="tbtn round" radius="pill" variant="clear" interactive onClick={newItem} aria-label="新建日程或待办"><PlusIcon /></Glass>
            <Glass as="button" className="tbtn round" radius="pill" variant="clear" interactive onClick={() => setSheet('settings')} aria-label="设置"><GearIcon /></Glass>
          </div>
        ) : (
          <nav className="toolbar" aria-label="工具栏">
            <Glass className="nav-group" radius="pill" variant="clear">
              <button aria-label="上一个" onClick={() => shift(-1)}><ChevronLeft /></button>
              <button onClick={() => goTo(today)}>今天</button>
              <button aria-label="下一个" onClick={() => shift(1)}><ChevronRight /></button>
            </Glass>
            <Segmented<View> ariaLabel="视图" value={view === 'tasks' ? 'day' : view} onChange={switchView} options={DESKTOP_VIEWS} />
            <Glass as="button" className="tbtn" radius="pill" variant="clear" interactive onClick={() => setSheet('ai')}>
              <Sparkles /> AI 秘书 {pendingCount > 0 && <span className="badge">{pendingCount}</span>}
            </Glass>
            <Glass as="button" className="tbtn round" radius="pill" variant="clear" interactive onClick={newItem} title="新建" aria-label="新建日程或待办"><PlusIcon /></Glass>
            <Glass as="button" className="tbtn round" radius="pill" variant="clear" interactive onClick={() => setSheet('settings')} title="设置" aria-label="设置"><GearIcon /></Glass>
          </nav>
        )}

        <main className="main vt-main">{content}</main>
      </div>

      {mobile && (
        <div className="tabbar">
          <Segmented<View> className="tabs" ariaLabel="页面" value={view} onChange={switchView} options={MOBILE_TABS} draggable />
          <Glass as="button" className="ai-fab" radius="pill" variant="clear" interactive onClick={() => setSheet('ai')} aria-label="AI 秘书">
            <Sparkles />
            {pendingCount > 0 && <span className="badge">{pendingCount}</span>}
          </Glass>
        </div>
      )}

      <Suspense fallback={null}>
        {sheet === 'appearance' && (
          <AppearanceSheet value={appearance} onChange={updateAppearance} onClose={closeSub} />
        )}
        {editor && settings && today && (
          <ItemEditor
            key={editor.mode === 'new' ? 'new' : editor.mode === 'event' ? editor.event.id : editor.task.id}
            app={app}
            settings={settings}
            target={editor}
            today={today}
            onClose={() => setEditor(undefined)}
            onDone={(msg, d) => {
              setEditor(undefined);
              say(msg);
              refresh();
              if (d && view !== 'tasks' && d !== date) goTo(d);
            }}
          />
        )}
        {sheet === 'settings' && settings && (
          <SettingsSheet
            app={app}
            settings={settings}
            onOpen={(p) => { setReturnTo(undefined); setSheet(p); }}
            onExport={() => { setSheet(undefined); exportIcs(); }}
            onCleared={(msg) => { say(msg); refresh(); }}
            onClose={() => setSheet(undefined)}
          />
        )}
        {sheet === 'semester' && settings && today && (
          <SemesterSheet
            app={app}
            settings={settings}
            today={today}
            onSaved={(next, msg) => {
              setSettings(next);
              say(msg);
              refresh();
              closeSub();
            }}
            onClose={closeSub}
          />
        )}
        {sheet === 'eams' && (
          <EamsImportSheet
            app={app}
            onImported={async (msg) => {
              setSettings(await app.settings.get());
              say(msg);
              refresh();
            }}
            onClose={closeSub}
          />
        )}
        {sheet === 'backup' && today && (
          <BackupSheet
            app={app}
            today={today}
            onImported={async (msg) => {
              setSettings(await app.settings.get());
              say(msg);
              refresh();
            }}
            onClose={closeSub}
          />
        )}
        {sheet === 'aiSettings' && settings && (
          <AiSettingsSheet app={app} settings={settings} onSettings={setSettings} onClose={closeSub} />
        )}
        {sheet === 'canvas' && settings && (
          <CanvasSheet
            app={app}
            settings={settings}
            onSettings={setSettings}
            onSynced={() => refresh()}
            onClose={closeSub}
          />
        )}
        {sheet === 'ai' && (
          <DraftSheet
            drafts={drafts}
            onClose={() => setSheet(undefined)}
            onSetup={() => { setReturnTo('ai'); setSheet('aiSettings'); }}
            onDecide={async (d, i, x) => { await app.drafts.setDecision(d, i, x); refresh(); }}
            onAlternative={async (d, i, idx) => { await app.drafts.useAlternative(d, i, idx); refresh(); }}
            onApply={async (d) => {
              const r = await app.drafts.apply(d);
              say(`已写入 ${r.created.length} 项`);
              refresh();
            }}
            onParse={async (text) => {
              try {
                await app.ai.parse(text, 'text');
                refresh();
              } catch (e) {
                say(e instanceof Error ? e.message : String(e));
                if (e instanceof AiNotConfiguredError) { setReturnTo('ai'); setSheet('aiSettings'); }
              }
            }}
          />
        )}
      </Suspense>
      {toast && <Glass className="toast" radius="pill" key={toast}><span>{toast}</span></Glass>}
    </GlassProvider>
  );
}

const DESKTOP_VIEWS = [
  { value: 'day' as const, label: '日' },
  { value: 'month' as const, label: '月' },
];

const MOBILE_TABS = [
  { value: 'day' as const, label: <><RingIcon /><span>日程</span></> },
  { value: 'month' as const, label: <><CalendarIcon /><span>月历</span></> },
  { value: 'tasks' as const, label: <><ChecklistIcon /><span>待办</span></> },
];

/** 深色模式却选着浅色背景时（例如“跟随系统”且系统是深色），换成深色背景，保证文字可读 */
function effectiveBackground(a: AppearanceSettings, scheme: 'light' | 'dark'): AppearanceSettings['background'] {
  if (scheme === 'dark' && !isDarkBg(a.background) && a.background.kind !== 'solid') return BG_PRESETS.find((p) => p.name === '深海')!.value;
  return a.background;
}

function shiftMonth(d: LocalDate, n: number): LocalDate {
  const [y, m] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10) as LocalDate;
}

function useResolvedScheme(pref: 'light' | 'dark' | 'auto'): 'light' | 'dark' {
  const [sys, setSys] = useState<'light' | 'dark'>(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const fn = () => setSys(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return pref === 'auto' ? sys : pref;
}
