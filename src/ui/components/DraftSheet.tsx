import { Sheet } from './Sheet';
/**
 * AI 草稿待确认区：AI 的结果只在这里展示，用户逐条确认后才写入日历。
 */
import { useState } from 'react';
import type { Draft, DraftItem, Id } from '../../core/model/types';
import { hm, tagColor, TAG_LABEL, WEEKDAY } from '../format';
import { weekdayOf, dateOf } from '../../core/time/tz';

interface Props {
  drafts: Draft[];
  onClose(): void;
  onDecide(draftId: Id, itemId: Id, d: 'accepted' | 'rejected'): Promise<void>;
  onAlternative(draftId: Id, itemId: Id, idx: number): Promise<void>;
  onApply(draftId: Id): Promise<void>;
  onParse(text: string): Promise<void>;
  onSetup(): void;
}

export function DraftSheet({ drafts, onClose, onDecide, onAlternative, onApply, onParse, onSetup }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Sheet label="AI 秘书" onClose={onClose}>
        <h3>AI 秘书</h3>
        <div className="sheet-sub">
          粘贴群通知或说一句安排，AI 解析后先放在这里，确认了才写进日历。
          <a href="#" onClick={(e) => { e.preventDefault(); onSetup(); }}>设置 API Key</a>
        </div>

        <section>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="例如：周四下午三点在学活 203 开班会，周五前收齐体测报名表"
            rows={3}
            className="input"
          />
          <div className="actions">
            <button
              className="btn primary"
              disabled={!text.trim() || busy}
              onClick={async () => {
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
                setBusy(true);
                try {
                  await onParse(text);
                  setText('');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? '解析中…' : '交给 AI 解析'}
            </button>
          </div>
        </section>

        {drafts.length === 0 && <div className="empty">没有待确认的内容</div>}
        {drafts.map((d) => {
          const ready = d.items.filter((i) => !i.appliedEntityId && (i.decision === 'accepted' || i.decision === 'edited'));
          return (
            <section key={d.id}>
              <div className="section-title">原文 · {d.meta.model}</div>
              <div className="raw">{d.input.raw}</div>
              {d.summary && <div className="sheet-sub" style={{ margin: '10px 0' }}>{d.summary}</div>}
              {d.questions.map((q) => <div key={q} className="warn">💬 {q}</div>)}
              {d.items.map((it) => (
                <DraftCard key={it.id} item={it} onDecide={(x) => onDecide(d.id, it.id, x)} onAlt={(i) => onAlternative(d.id, it.id, i)} />
              ))}
              <div className="actions">
                <button className="btn primary" disabled={ready.length === 0} onClick={() => onApply(d.id)}>
                  写入日历（{ready.length} 项）
                </button>
              </div>
            </section>
          );
        })}
    </Sheet>
  );
}

function DraftCard({ item, onDecide, onAlt }: { item: DraftItem; onDecide(d: 'accepted' | 'rejected'): void; onAlt(i: number): void }) {
  const p = item.proposed;
  const applied = !!item.appliedEntityId;
  const when =
    p.type === 'event'
      ? `${WEEKDAY[weekdayOf(dateOf(p.start))]} ${p.start.slice(5, 10).replace('-', '/')} ${hm(p.start)}–${hm(p.end)}${p.location ? ` · ${p.location}` : ''}`
      : p.due
        ? `截止 ${WEEKDAY[weekdayOf(dateOf(p.due))]} ${p.due.slice(5, 10).replace('-', '/')} ${hm(p.due)}`
        : '无截止时间';
  const chosen = item.decision === 'accepted' || item.decision === 'edited';

  return (
    <div className={`draft-item${applied ? ' applied' : ''}`}>
      <div className="head">
        <span className="dot" style={{ background: tagColor(p.tag) }} />
        <span className="chip">{p.type === 'event' ? '日程' : '待办'} · {TAG_LABEL[p.tag]}</span>
        <span className="chip" style={{ marginLeft: 'auto' }}>把握 {Math.round(item.confidence * 100)}%</span>
      </div>
      <div className="what">{p.title}</div>
      <div className="when">{when}</div>
      {p.type === 'task' && p.subtasks.length > 0 && (
        <div className="subtasks" style={{ marginLeft: 0 }}>
          {p.subtasks.map((s, i) => (
            <div key={s.id} className="subtask">
              <span className="chip">{i + 1}</span>
              <span className="t">{s.title}</span>
              {s.due && <span className="when">{s.due.slice(5, 10).replace('-', '/')} {hm(s.due)}</span>}
            </div>
          ))}
        </div>
      )}
      {item.evidence && <div className="quote">“{item.evidence}”</div>}
      {item.conflicts.length > 0 && (
        <div className="warn" style={{ marginTop: 8 }}>
          ⚠︎ 与「{item.conflicts.map((c) => c.b.title).join('、')}」时间冲突
        </div>
      )}
      {item.assumptions.map((a) => <div key={a} className="tl-meta">· {a}</div>)}
      {item.validation.warnings.map((w) => <div key={w} className="tl-meta">· {w}</div>)}

      {applied ? (
        <div className="tl-meta" style={{ marginTop: 8 }}>✓ 已写入日历</div>
      ) : (
        <div className="actions">
          {item.alternatives?.map((a, i) => (
            <button key={i} className="btn" onClick={() => onAlt(i)} title={a.reason}>
              改到 {hm(a.start)}–{hm(a.end)}
            </button>
          ))}
          <button className={`btn${chosen ? ' primary' : ''}`} onClick={() => onDecide('accepted')}>
            {chosen ? '✓ 已选中' : '选中'}
          </button>
          <button className="btn ghost" onClick={() => onDecide('rejected')} disabled={item.decision === 'rejected'}>
            {item.decision === 'rejected' ? '已忽略' : '忽略'}
          </button>
        </div>
      )}
    </div>
  );
}
