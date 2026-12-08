/**
 * 学期与校历设置向导：
 * 1. 基础信息：学期名称、第 1 周周一（支持非周一自动对齐提示）、总周数与实时周次预览
 * 2. 节次时间表：支持标准 10 节 / 12 节预设及逐节自定义，保存后自动重算按节次排的课程
 * 3. 放假与调休：配置停课日（holiday）和调休补课日（makeup，可自动联动将原日期设为停课）
 */
import { useEffect, useMemo, useState } from 'react';
import type { CalendarOverride, Id, LocalDate, LocalTime, PeriodSlot, Semester, Settings } from '../../core/model/types';
import { toTeachingWeek } from '../../core/time/teachingWeek';
import { addDays, mondayOf, weekdayOf } from '../../core/time/tz';
import type { Services } from '../../services';
import { SUFE_PERIODS } from '../../integrations/eams/parse';
import { WEEKDAY } from '../format';
import { Segmented } from '../glass/Segmented';
import { Sheet } from './Sheet';

interface Props {
  app: Services;
  settings: Settings;
  today: LocalDate;
  onSaved(next: Settings, msg: string): void;
  onClose(): void;
}

type Step = 'basic' | 'periods' | 'overrides';

const T = (s: string) => s as LocalTime;

const PRESET_10: PeriodSlot[] = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
  ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
  ['18:30', '19:15'], ['19:25', '20:10'],
].map(([start, end], i) => ({ period: i + 1, start: T(start), end: T(end) }));

const PRESET_12: PeriodSlot[] = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
  ['13:30', '14:15'], ['14:25', '15:10'], ['15:30', '16:15'], ['16:25', '17:10'],
  ['18:00', '18:45'], ['18:55', '19:40'], ['19:50', '20:35'], ['20:45', '21:30'],
].map(([start, end], i) => ({ period: i + 1, start: T(start), end: T(end) }));

function makeFreshSemester(app: Services, today: LocalDate): Semester {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const fall = month >= 8 || month === 1;
  const label = fall ? `${month === 1 ? year - 1 : year}-${month === 1 ? year : year + 1} 学年 秋季学期` : `${year - 1}-${year} 学年 春季学期`;
  return {
    id: app.deps.newId(),
    name: label,
    week1Monday: mondayOf(today),
    totalWeeks: 18,
    periods: PRESET_10.map((p) => ({ ...p })),
    overrides: [],
  };
}

export function SemesterSheet({ app, settings, today, onSaved, onClose }: Props) {
  const [list, setList] = useState<Semester[]>([]);
  const [step, setStep] = useState<Step>('basic');
  const [draft, setDraft] = useState<Semester>();
  const [isNew, setIsNew] = useState(false);

  // 新增放假 / 调休输入态
  const [ovKind, setOvKind] = useState<'holiday' | 'makeup'>('holiday');
  const [ovDate, setOvDate] = useState<string>(today);
  const [ovFollows, setOvFollows] = useState<string>(addDays(today, 1));
  const [ovLabel, setOvLabel] = useState('');
  const [ovAlsoHoliday, setOvAlsoHoliday] = useState(true);

  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    app.semesters.list().then((all) => {
      setList(all);
      const active = all.find((s) => s.id === settings.activeSemesterId) ?? all[0];
      if (active) {
        setDraft(structuredClone(active));
        setIsNew(false);
      } else {
        setDraft(makeFreshSemester(app, today));
        setIsNew(true);
      }
    });
  }, [app, settings.activeSemesterId, today]);

  const preview = useMemo(() => {
    if (!draft || !/^\d{4}-\d{2}-\d{2}$/.test(draft.week1Monday)) return undefined;
    const isMon = weekdayOf(draft.week1Monday) === 1;
    const endDate = addDays(draft.week1Monday, Math.max(1, draft.totalWeeks) * 7 - 1);
    const pos = isMon ? toTeachingWeek(today, draft) : undefined;
    return { isMon, suggestedMonday: mondayOf(draft.week1Monday), endDate, pos };
  }, [draft, today]);

  if (!draft) {
    return (
      <Sheet label="学期与校历" onClose={onClose}>
        <h3>学期与校历</h3>
        <div className="sheet-sub">正在加载学期设置…</div>
      </Sheet>
    );
  }

  const pickExisting = (id: string) => {
    const found = list.find((s) => s.id === id);
    if (!found) return;
    setDraft(structuredClone(found));
    setIsNew(false);
    setError(undefined);
  };

  const createNew = () => {
    setDraft(makeFreshSemester(app, today));
    setIsNew(true);
    setStep('basic');
    setError(undefined);
  };

  const updatePeriod = (idx: number, field: 'start' | 'end', val: string) => {
    if (!val) return;
    setDraft((d) =>
      d
        ? {
            ...d,
            periods: d.periods.map((p, i) => (i === idx ? { ...p, [field]: T(val) } : p)),
          }
        : d,
    );
  };

  const addPeriod = () => {
    setDraft((d) => {
      if (!d) return d;
      const last = d.periods[d.periods.length - 1];
      const nextStart = last ? addMinutes(last.end, 10) : T('08:00');
      const nextEnd = addMinutes(nextStart, 45);
      return {
        ...d,
        periods: [...d.periods, { period: d.periods.length + 1, start: nextStart, end: nextEnd }],
      };
    });
  };

  const removePeriod = (idx: number) => {
    setDraft((d) =>
      d
        ? {
            ...d,
            periods: d.periods.filter((_, i) => i !== idx).map((p, i) => ({ ...p, period: i + 1 })),
          }
        : d,
    );
  };

  const addOverride = () => {
    setError(undefined);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ovDate)) return setError('请先选择日期');
    if (ovKind === 'makeup') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ovFollows)) return setError('请选择要补哪一天的课');
      if (ovFollows === ovDate) return setError('补课日期和被补日期不能是同一天');
    }
    const nextItem: CalendarOverride =
      ovKind === 'holiday'
        ? { kind: 'holiday', date: ovDate as LocalDate, label: ovLabel.trim() || undefined }
        : { kind: 'makeup', date: ovDate as LocalDate, followsDate: ovFollows as LocalDate, label: ovLabel.trim() || undefined };

    setDraft((d) => {
      if (!d) return d;
      // 同一天覆盖旧规则
      let next = d.overrides.filter((o) => o.date !== nextItem.date);
      next.push(nextItem);
      // 调休补课时可选联动：把被补那天标为停课（若尚未配置）
      if (ovKind === 'makeup' && ovAlsoHoliday && !next.some((o) => o.date === (ovFollows as LocalDate))) {
        next.push({ kind: 'holiday', date: ovFollows as LocalDate, label: ovLabel.trim() ? `${ovLabel.trim()}停课` : '调休停课' });
      }
      next = next.sort((a, b) => a.date.localeCompare(b.date));
      return { ...d, overrides: next };
    });
    setOvLabel('');
  };

  const removeOverride = (date: LocalDate) => {
    setDraft((d) => (d ? { ...d, overrides: d.overrides.filter((o) => o.date !== date) } : d));
  };

  const save = async () => {
    setError(undefined);
    if (!draft.name.trim()) return setError('请先填写学期名称');
    if (preview && !preview.isMon) {
      return setError(`第 1 周的起始日必须是周一（建议改为 ${preview.suggestedMonday}）`);
    }
    setBusy(true);
    try {
      const clean: Semester = {
        ...draft,
        id: (draft.id || app.deps.newId()) as Id,
        name: draft.name.trim(),
        totalWeeks: Math.max(1, Math.min(30, Math.round(draft.totalWeeks || 18))),
        periods: draft.periods.map((p, i) => ({ ...p, period: i + 1 })),
      };
      const { recomputed } = await app.semesters.save(clean, { makeActive: true });
      const nextSettings = await app.settings.get();
      const suffix = recomputed > 0 ? `，已重算 ${recomputed} 门课程` : '';
      onSaved(nextSettings, `已启用「${clean.name}」${suffix}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label="学期与校历" onClose={onClose}>
      <h3>学期与校历</h3>
      <div className="sheet-sub">
        {preview?.pos ? `按当前设置，今天是 ${preview.pos.label}` : '设置开学周一、教学周数、节次时间与放假调休'}
      </div>

      <section>
        <div className="sem-bar">
          {list.length > 0 && !isNew ? (
            <select className="input field" aria-label="选择学期" value={draft.id} onChange={(e) => pickExisting(e.target.value)}>
              {list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}{s.id === settings.activeSemesterId ? '（当前）' : ''}
                </option>
              ))}
            </select>
          ) : (
            <div className="sem-new-badge">正在新建学期</div>
          )}
          <button className="btn" onClick={isNew && list.length > 0 ? () => pickExisting(list[0].id) : createNew}>
            {isNew && list.length > 0 ? '返回已有' : '+ 新建学期'}
          </button>
        </div>

        <div style={{ marginTop: 12 }}>
          <Segmented<Step>
            ariaLabel="学期设置步骤"
            value={step}
            onChange={setStep}
            options={[
              { value: 'basic', label: '基础' },
              { value: 'periods', label: '节次' },
              { value: 'overrides', label: '调休' },
            ]}
          />
        </div>
      </section>

      {step === 'basic' && (
        <section>
          <label className="field-label">
            <span>学期名称</span>
            <input
              className="input field"
              placeholder="例如：2026-2027 学年 春季学期"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>

          <div className="field-grid two" style={{ marginTop: 12 }}>
            <label className="field-label">
              <span>第 1 周周一</span>
              <input
                className="input field"
                type="date"
                value={draft.week1Monday}
                onChange={(e) => e.target.value && setDraft({ ...draft, week1Monday: e.target.value as LocalDate })}
              />
            </label>
            <label className="field-label">
              <span>总教学周数</span>
              <input
                className="input field"
                type="number"
                inputMode="numeric"
                min={1}
                max={30}
                value={draft.totalWeeks}
                onChange={(e) => setDraft({ ...draft, totalWeeks: Number(e.target.value) || 1 })}
              />
            </label>
          </div>

          <div className="chips">
            {[16, 18, 20].map((w) => (
              <button
                key={w}
                className={`chip-btn${draft.totalWeeks === w ? ' on' : ''}`}
                style={{ ['--c' as string]: 'var(--accent)' }}
                onClick={() => setDraft({ ...draft, totalWeeks: w })}
              >
                {w} 周
              </button>
            ))}
          </div>

          {preview && !preview.isMon && (
            <div className="warn" style={{ marginTop: 12, marginBottom: 0 }}>
              <span>⚠︎</span>
              <span>
                {draft.week1Monday} 是{WEEKDAY[weekdayOf(draft.week1Monday)]}，第 1 周必须从周一开始。
                <button
                  className="link-btn"
                  onClick={() => setDraft({ ...draft, week1Monday: preview.suggestedMonday })}
                >
                  改为周一（{preview.suggestedMonday}）
                </button>
              </span>
            </div>
          )}

          {preview && preview.isMon && (
            <div className="hint" style={{ marginTop: 12 }}>
              学期范围：{draft.week1Monday} 至 {preview.endDate}（共 {draft.totalWeeks} 周）
            </div>
          )}
        </section>
      )}

      {step === 'periods' && (
        <section>
          <div className="section-title">快速套用常见作息</div>
          <div className="actions" style={{ marginTop: 0, marginBottom: 14 }}>
            <button className="btn" onClick={() => setDraft({ ...draft, periods: SUFE_PERIODS.map((p) => ({ ...p })) })}>
              上财 14 节
            </button>
            <button className="btn" onClick={() => setDraft({ ...draft, periods: PRESET_10.map((p) => ({ ...p })) })}>
              标准 10 节
            </button>
            <button className="btn" onClick={() => setDraft({ ...draft, periods: PRESET_12.map((p) => ({ ...p })) })}>
              标准 12 节
            </button>
            <button className="btn ghost" onClick={addPeriod}>+ 添加一节</button>
          </div>

          <div className="period-list">
            {draft.periods.map((p, idx) => (
              <div key={p.period} className="period-row">
                <span className="period-no">第 {p.period} 节</span>
                <input className="input field" type="time" value={p.start} onChange={(e) => updatePeriod(idx, 'start', e.target.value)} aria-label={`第 ${p.period} 节开始时间`} />
                <span className="period-sep">–</span>
                <input className="input field" type="time" value={p.end} onChange={(e) => updatePeriod(idx, 'end', e.target.value)} aria-label={`第 ${p.period} 节结束时间`} />
                <button className="btn ghost" onClick={() => removePeriod(idx)} aria-label={`删除第 ${p.period} 节`}>删除</button>
              </div>
            ))}
            {draft.periods.length === 0 && <div className="empty">还没有设置节次</div>}
          </div>
          <div className="hint">保存后，所有按节次排的课程会自动同步为新的上课时间。</div>
        </section>
      )}

      {step === 'overrides' && (
        <section>
          <div className="section-title">添加放假或调休规则</div>
          <Segmented<'holiday' | 'makeup'>
            ariaLabel="覆盖类型"
            value={ovKind}
            onChange={setOvKind}
            options={[
              { value: 'holiday', label: '停课 / 放假' },
              { value: 'makeup', label: '调休补课' },
            ]}
          />

          <div className="field-grid two" style={{ marginTop: 10 }}>
            <label className="field-label">
              <span>{ovKind === 'holiday' ? '停课日期' : '补课日期（当天）'}</span>
              <input className="input field" type="date" value={ovDate} onChange={(e) => e.target.value && setOvDate(e.target.value)} />
            </label>
            {ovKind === 'makeup' ? (
              <label className="field-label">
                <span>上哪一天的课</span>
                <input className="input field" type="date" value={ovFollows} onChange={(e) => e.target.value && setOvFollows(e.target.value)} />
              </label>
            ) : (
              <label className="field-label">
                <span>说明（可选）</span>
                <input className="input field" placeholder="如：国庆、运动会" value={ovLabel} onChange={(e) => setOvLabel(e.target.value)} />
              </label>
            )}
          </div>

          {ovKind === 'makeup' && (
            <>
              <input
                className="input field"
                style={{ marginTop: 10 }}
                placeholder="说明（可选，如：国庆调休）"
                value={ovLabel}
                onChange={(e) => setOvLabel(e.target.value)}
              />
              <label className="row">
                同时把 {ovFollows} 标为停课
                <input type="checkbox" className="switch" checked={ovAlsoHoliday} onChange={(e) => setOvAlsoHoliday(e.target.checked)} />
              </label>
            </>
          )}

          <div className="actions">
            <button className="btn" onClick={addOverride}>添加到校历</button>
          </div>

          <div className="section-title" style={{ marginTop: 18 }}>已添加的校历调整（{draft.overrides.length}）</div>
          {draft.overrides.length === 0 && <div className="empty">暂无停课或调休记录</div>}
          {draft.overrides.map((o) => (
            <div key={o.date} className="sub-edit">
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className={`chip ov-${o.kind}`}>{o.kind === 'holiday' ? '停课' : '调休'}</span>
                  <b>{o.date}</b>
                  {o.label && <span style={{ color: 'var(--text-2)' }}>{o.label}</span>}
                </div>
                {o.kind === 'makeup' && (
                  <div className="hint" style={{ marginTop: 2 }}>按 {o.followsDate}（{WEEKDAY[weekdayOf(o.followsDate)]}）的课表上课</div>
                )}
              </div>
              <button className="btn ghost" onClick={() => removeOverride(o.date)}>删除</button>
            </div>
          ))}
        </section>
      )}

      {error && <div className="status err">{error}</div>}

      <div className="actions">
        <button className="btn primary" disabled={busy} onClick={save}>
          {busy ? '正在保存…' : '保存并设为当前学期'}
        </button>
        {step === 'basic' && <button className="btn ghost" onClick={() => setStep('periods')}>下一步：节次</button>}
        {step === 'periods' && <button className="btn ghost" onClick={() => setStep('overrides')}>下一步：调休</button>}
      </div>
    </Sheet>
  );
}

/** HH:mm 加上若干分钟（上限 23:55） */
function addMinutes(t: LocalTime, delta: number): LocalTime {
  const [h, m] = t.split(':').map(Number);
  const total = Math.min(23 * 60 + 55, h * 60 + m + delta);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` as LocalTime;
}
