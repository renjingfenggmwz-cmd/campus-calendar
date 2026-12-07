/**
 * 24 小时圆环：0 点在正上方，顺时针一圈 = 一天。
 * - 每段日程是一段弧，颜色 = 四色身份；重叠的段分到内圈轨道（core 已算好 lane）
 * - 作息类（睡眠、午休）用浅色做“底色”；已经过去的段自动变淡
 * - 最外一圈细线 = 今天已经走过的进度，末端一颗发光的小珠子 = 现在
 * - 细线上的红色短刻 = 当天到期的 DDL
 */
import { useId, useMemo, useState, type CSSProperties } from 'react';
import type { DayAgenda, DaySegment } from '../../core/model/types';
import { hm, minuteLabel, tagColor } from '../format';

const SIZE = 420;
const C = SIZE / 2;
const OUTER = 156;
const TRACK = 20;
const GAP = 7;

const polar = (r: number, minute: number) => {
  const a = (minute / 1440) * Math.PI * 2 - Math.PI / 2;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
};

function arcPath(r: number, m0: number, m1: number): string {
  const s = polar(r, m0);
  const e = polar(r, Math.min(m1, m0 + 1439.9));
  const large = m1 - m0 > 720 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

export const segKey = (s: DaySegment) => `${s.occurrence.eventId}-${s.occurrence.originDate}-${s.startMinute}`;

interface Props {
  agenda: DayAgenda;
  nowMinute?: number;
  /** 查看的日期在今天之前：整圈都算“已过去” */
  isPast?: boolean;
  selected?: string;
  onSelect(key: string | undefined): void;
}

export function DayRing({ agenda, nowMinute, isPast, selected, onSelect }: Props) {
  const [hover, setHover] = useState<string>();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const lanes = Math.max(agenda.laneCount, 1);
  const track = lanes > 3 ? 14 : TRACK;
  const radius = (lane: number) => OUTER - lane * (track + GAP);
  const hairline = OUTER + track / 2 + 9;
  const focus = hover ?? selected;
  const focused = agenda.segments.find((s) => segKey(s) === focus);
  const pastBefore = isPast ? 1441 : (nowMinute ?? -1);

  const next = useMemo(() => {
    if (nowMinute === undefined) return undefined;
    return agenda.segments
      .filter((s) => s.occurrence.subtype !== 'routine' && s.startMinute > nowMinute)
      .sort((a, b) => a.startMinute - b.startMinute)[0];
  }, [agenda, nowMinute]);
  const current = nowMinute === undefined ? undefined : agenda.segments.find((s) => s.startMinute <= nowMinute && s.endMinute > nowMinute && s.occurrence.subtype !== 'routine');

  return (
    <svg className="ring-svg" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="24 小时日计划">
      <defs>
        <radialGradient id="bead" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#fff" />
          <stop offset="55%" stopColor="#ffe5e3" />
          <stop offset="100%" stopColor="#ff6b61" />
        </radialGradient>
        <linearGradient id="progress" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--c-deadline)" stopOpacity="0.15" />
          <stop offset="100%" stopColor="var(--c-deadline)" stopOpacity="0.9" />
        </linearGradient>
        <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>

      {/* 轨道底色 */}
      {Array.from({ length: lanes }, (_, i) => (
        <circle key={i} cx={C} cy={C} r={radius(i)} fill="none" stroke="var(--fill)" strokeWidth={track} />
      ))}

      {/* 外圈细线：一整天 + 已走过的部分 */}
      <circle cx={C} cy={C} r={hairline} fill="none" stroke="var(--fill-2)" strokeWidth={1.5} />
      {nowMinute !== undefined && nowMinute > 2 && (
        <path d={arcPath(hairline, 0, nowMinute)} fill="none" stroke="var(--text-2)" strokeOpacity={0.55} strokeWidth={2.5} strokeLinecap="round" />
      )}

      {/* 刻度与时间 */}
      {Array.from({ length: 24 }, (_, h) => {
        const major = h % 6 === 0;
        const t = polar(hairline + 24, h * 60);
        const dot = polar(hairline + 10, h * 60);
        return (
          <g key={h}>
            <circle cx={dot.x} cy={dot.y} r={major ? 1.8 : 1} fill={major ? 'var(--text-2)' : 'var(--text-3)'} />
            {major && (
              <text x={t.x} y={t.y} textAnchor="middle" dominantBaseline="central" fontSize={13} fontWeight={600} fill="var(--text-2)">
                {h === 0 ? '0' : h}
              </text>
            )}
          </g>
        );
      })}

      {/* 日程胶囊 */}
      {agenda.segments.map((s, idx) => {
        const key = segKey(s);
        const r = radius(s.lane);
        const routine = s.occurrence.subtype === 'routine';
        const focused = focus === key;
        // 胶囊几何固定（选中也不变粗，避免压到邻居）。
        // 圆头会向两端各多出半个线宽，所以端点往里收半个线宽，再多收一点留出细缝，
        // 这样首尾相接的两段（如 23:30–24:00 与次日 00:00 起）也不会粘在一起。
        const gapPx = 1.5;
        const inset = ((track / 2 + gapPx) / r) * (1440 / (2 * Math.PI));
        let m0 = s.startMinute + inset;
        let m1 = s.endMinute - inset;
        if (m1 < m0) m0 = m1 = (s.startMinute + s.endMinute) / 2; // 比胶囊头还短：画成圆点
        const dim = focus !== undefined && !focused;
        const past = s.endMinute <= pastBefore;
        const color = tagColor(s.occurrence.tag);
        const dot = m1 - m0 < 0.5;
        const d = dot ? '' : arcPath(r, m0, m1);
        const a = polar(r, m0);
        const b = polar(r, m1);
        const gradId = `cg${uid}${idx}`;
        // 质感：沿弧线方向极轻的同色渐变（起点略亮）+ 一圈 0.7px 的浅色细边，像玻璃的切面
        const rim = `color-mix(in srgb, ${color} 62%, #fff)`;
        const label = <title>{`${s.occurrence.title} ${minuteLabel(s.startMinute)}–${minuteLabel(s.endMinute)}`}</title>;

        return (
          <g
            key={key}
            className={`arc${routine ? ' routine' : ''}${focused ? ' on' : ''}${dim ? ' dim' : ''}${past ? ' past' : ''}`}
            style={{ animationDelay: `${idx * 40}ms`, '--glow': color } as CSSProperties}
            // 只有鼠标才有“悬停”；手指点一下 = 选中/取消
            onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(key)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(undefined)}
            onClick={() => onSelect(selected === key ? undefined : key)}
          >
            <defs>
              <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={dot ? a.x + 1 : b.x} y2={dot ? a.y + 1 : b.y}>
                <stop offset="0" style={{ stopColor: `color-mix(in srgb, ${color} 84%, #fff)` }} />
                <stop offset="1" style={{ stopColor: `color-mix(in srgb, ${color} 90%, #000)` }} />
              </linearGradient>
            </defs>
            {/* 整颗胶囊作为一个整体变淡（作息），内部各层不会互相叠色 */}
            <g opacity={routine ? 0.5 : 1}>
              {dot ? (
                <>
                  <circle cx={a.x} cy={a.y} r={track / 2} fill={rim} />
                  <circle cx={a.x} cy={a.y} r={track / 2 - 0.7} fill={`url(#${gradId})`} />
                </>
              ) : (
                <>
                  <path className="cap" d={d} pathLength={100} strokeDasharray="100 100" fill="none" stroke={rim} strokeWidth={track} strokeLinecap="round" />
                  <path className="cap" d={d} pathLength={100} strokeDasharray="100 100" fill="none" stroke={`url(#${gradId})`} strokeWidth={track - 1.4} strokeLinecap="round" />
                </>
              )}
            </g>
            {label}
          </g>
        );
      })}

      {/* DDL：细线外侧的红点，和“现在”的珠子分层，不会互相遮挡 */}
      {agenda.dueTasks.map((t) => {
        const m = Number(t.due!.slice(11, 13)) * 60 + Number(t.due!.slice(14, 16));
        const p = polar(hairline + 10, m);
        return (
          <g key={t.id}>
            <circle cx={p.x} cy={p.y} r={3.4} fill="var(--c-deadline)" stroke="rgba(var(--glass-tint), 0.9)" strokeWidth={1.2} />
            <title>{`DDL ${hm(t.due!)} ${t.title}`}</title>
          </g>
        );
      })}

      {/* 现在：细线上的小珠子 */}
      {nowMinute !== undefined && (() => {
        const p = polar(hairline, nowMinute);
        return (
          <g pointerEvents="none">
            <circle className="bead-halo" cx={p.x} cy={p.y} r={7} fill="var(--c-deadline)" />
            <circle cx={p.x} cy={p.y + 1} r={6} fill="rgba(0,0,0,0.22)" filter="url(#soft)" />
            <circle cx={p.x} cy={p.y} r={5.5} fill="url(#bead)" stroke="rgba(255,255,255,0.9)" strokeWidth={1.2} />
          </g>
        );
      })()}

      {/* 中心 */}
      <circle cx={C} cy={C} r={radius(lanes - 1) - track / 2 - 12} fill="rgba(var(--rim), 0.08)" />
      <g textAnchor="middle" pointerEvents="none" key={focused ? segKey(focused) : 'idle'} className="center-text">
        {focused ? (
          <>
            <text x={C} y={C - 24} fontSize={13} fill={tagColor(focused.occurrence.tag)} fontWeight={600}>
              {minuteLabel(focused.startMinute)} – {minuteLabel(focused.endMinute)}
            </text>
            <text x={C} y={C + 6} fontSize={24} fontWeight={700} fill="var(--text)">{clip(focused.occurrence.title, 9)}</text>
            <text x={C} y={C + 32} fontSize={12.5} fill="var(--text-2)">{clip(focused.occurrence.location ?? '', 14)}</text>
          </>
        ) : nowMinute !== undefined ? (
          <>
            <text x={C} y={C - 4} fontSize={46} fontWeight={600} fill="var(--text)" letterSpacing="-1.5">{minuteLabel(nowMinute)}</text>
            <text x={C} y={C + 26} fontSize={13} fill="var(--text-2)">
              {current ? `正在 · ${clip(current.occurrence.title, 8)}` : next ? `下一项 ${minuteLabel(next.startMinute)} · ${clip(next.occurrence.title, 6)}` : '今天没有更多安排'}
            </text>
          </>
        ) : (
          <>
            <text x={C} y={C - 2} fontSize={30} fontWeight={700} fill="var(--text)">
              {agenda.segments.filter((s) => s.occurrence.subtype !== 'routine').length} 项安排
            </text>
            <text x={C} y={C + 24} fontSize={13} fill="var(--text-2)">{agenda.dueTasks.length ? `${agenda.dueTasks.length} 个 DDL` : '没有 DDL'}</text>
          </>
        )}
      </g>
    </svg>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
