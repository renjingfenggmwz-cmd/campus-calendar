import type { AppearanceSettings, LocalDate, LocalDateTime, Tag } from '../core/model/types';
import { dateOf, diffDays, weekdayOf } from '../core/time/tz';

export const WEEKDAY = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const WEEKDAY_LONG = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
export const TAG_LABEL: Record<Tag, string> = { academic: '课程', deadline: '考试 / DDL', monitor: '班务', life: '生活' };
export const DEFAULT_TAG_COLORS: Record<Tag, string> = {
  academic: '#0a84ff',
  deadline: '#ff453a',
  monitor: '#ff9f0a',
  life: '#30d158',
};
export const tagColor = (t: Tag) => `var(--c-${t})`;

export function syncSummary(r: { created: number; updated: number; newAnnouncements: unknown[] }): string {
  const parts = [r.created && `新增 ${r.created} 项`, r.updated && `更新 ${r.updated} 项`, r.newAnnouncements.length && `${r.newAnnouncements.length} 条新公告`].filter(Boolean);
  return parts.length ? `Canvas 已同步：${parts.join('，')}` : 'Canvas 已同步，没有新内容';
}

export function dateTitle(d: LocalDate): string {
  const [, m, day] = d.split('-').map(Number);
  return `${m}月${day}日 ${WEEKDAY_LONG[weekdayOf(d)]}`;
}

export const hm = (dt: LocalDateTime) => dt.slice(11, 16);

export function minuteLabel(m: number): string {
  if (m >= 1440) return '24:00';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** “今天 23:59” / “明天 17:00” / “周三 23:59” / “12月28日”；逾期标红 */
export function dueLabel(due: LocalDateTime, now: LocalDateTime, allDay?: boolean): { text: string; urgent: boolean } {
  const days = diffDays(dateOf(due), dateOf(now));
  const time = allDay ? '' : ` ${hm(due)}`;
  if (due < now) return { text: `已逾期 · ${days === 0 ? '今天' : `${-days} 天前`}`, urgent: true };
  if (days === 0) return { text: `今天${time}`, urgent: true };
  if (days === 1) return { text: `明天${time}`, urgent: true };
  if (days < 7) return { text: `${WEEKDAY[weekdayOf(dateOf(due))]}${time}`, urgent: false };
  const [, m, d] = dateOf(due).split('-').map(Number);
  return { text: `${m}月${d}日${time}`, urgent: false };
}

/* ============================================================
 * 背景预设
 * ============================================================ */
export interface BgPreset {
  name: string;
  value: AppearanceSettings['background'];
  dark?: boolean;
}

/**
 * 每个预设只有 1～2 种主色：colors = [主色, 辅色, 光, 底色]。
 * 浅色背景上方保持明亮（深色文字好读），深色背景整体压暗（白色文字好读）。
 */
export const BG_PRESETS: BgPreset[] = [
  { name: '晨雾', value: { kind: 'mesh', colors: ['#9fbfe6', '#e9dcc8', '#ffffff', '#eef3f9'], seed: 11 } },
  { name: '水面', value: { kind: 'mesh', colors: ['#3d8fd6', '#8fd0f2', '#ffffff', '#e4f1fa'], seed: 12 } },
  { name: '云朵', value: { kind: 'mesh', colors: ['#8ea6e8', '#dfe6fb', '#ffffff', '#eaf0fb'], seed: 13 } },
  { name: '沙丘', value: { kind: 'mesh', colors: ['#d9965e', '#f3cfa6', '#fff6ea', '#fbefe2'], seed: 14 } },
  { name: '抹茶', value: { kind: 'mesh', colors: ['#6fb57f', '#cfe8c2', '#ffffff', '#eff7ea'], seed: 15 } },
  { name: '暮光', value: { kind: 'mesh', colors: ['#5a4fcf', '#e7799a', '#ffb4c2', '#1d1a40'], seed: 16 }, dark: true },
  { name: '深海', value: { kind: 'mesh', colors: ['#0d4d8f', '#22a0c8', '#5cc8e8', '#061a33'], seed: 17 }, dark: true },
  { name: '石墨', value: { kind: 'mesh', colors: ['#3b3d45', '#6b6f7c', '#9aa0b0', '#151619'], seed: 18 }, dark: true },
  { name: '纸白', value: { kind: 'solid', color: '#f2f2f7' } },
];

/** 从背景取出主色 / 辅色 / 光的颜色，给背景里的大块形状用 */
export function bgPalette(bg: AppearanceSettings['background']): { a: string; b: string; glow: string; dark: boolean } {
  const dark = isDarkBg(bg);
  switch (bg.kind) {
    case 'mesh':
      return { a: bg.colors[0], b: bg.colors[1] ?? bg.colors[0], glow: bg.colors[2] ?? '#ffffff', dark };
    case 'gradient':
      return { a: bg.stops[0], b: bg.stops[bg.stops.length - 1], glow: '#ffffff', dark };
    case 'solid':
      return { a: bg.color, b: bg.color, glow: '#ffffff', dark };
    default:
      return { a: '#888888', b: '#aaaaaa', glow: '#ffffff', dark };
  }
}

/** 网格渐变：几团柔和的径向光斑叠在一起，位置由 seed 决定 */
export function backgroundCss(bg: AppearanceSettings['background'], depth: number): string {
  const shade = depth === 0 ? '' : `linear-gradient(rgba(0,0,0,${Math.max(0, depth)}), rgba(0,0,0,${Math.max(0, depth)})), linear-gradient(rgba(255,255,255,${Math.max(0, -depth)}), rgba(255,255,255,${Math.max(0, -depth)})), `;
  switch (bg.kind) {
    case 'solid':
      return `${shade}${bg.color}`;
    case 'gradient':
      return `${shade}linear-gradient(${bg.angle}deg, ${bg.stops.join(', ')})`;
    case 'mesh': {
      if (bg.seed >= 10) {
        // 新预设：底色 + 上方一片柔光（大块形状由 Backdrop 的 SVG 画）
        const [a, , glow, base] = bg.colors;
        return `${shade}radial-gradient(120% 70% at 30% 0%, ${glow}cc 0%, transparent 60%), linear-gradient(180deg, ${base} 0%, color-mix(in srgb, ${base} 70%, ${a}) 100%)`;
      }
      const spots = [
        [12, 18], [88, 12], [78, 88], [18, 82], [50, 50],
      ];
      const rot = bg.seed % spots.length;
      const layers = bg.colors.slice(0, 3).map((c, i) => {
        const [x, y] = spots[(i + rot) % spots.length];
        return `radial-gradient(60% 60% at ${x}% ${y}%, ${c} 0%, transparent 70%)`;
      });
      return `${shade}${layers.join(', ')}, ${bg.colors[3] ?? bg.colors[0]}`;
    }
    case 'image':
      return `${shade}#888`;
  }
}

export function isDarkBg(bg: AppearanceSettings['background']): boolean {
  return BG_PRESETS.some((p) => p.dark && JSON.stringify(p.value) === JSON.stringify(bg));
}
