import type { AppearanceSettings, LocalDate, LocalDateTime, Tag } from '../core/model/types';
import { dateOf, diffDays, weekdayOf } from '../core/time/tz';

export const WEEKDAY = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const WEEKDAY_LONG = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
export const TAG_LABEL: Record<Tag, string> = { academic: '课程', deadline: '考试 / DDL', monitor: '班务', life: '生活' };
export const tagColor = (t: Tag) => `var(--c-${t})`;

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

export const BG_PRESETS: BgPreset[] = [
  { name: '晨雾', value: { kind: 'gradient', stops: ['#e3ecf7', '#f8f4ef'], angle: 160 } },
  { name: '海盐', value: { kind: 'mesh', colors: ['#a8d8ff', '#d7f0ff', '#c9c4ff', '#f6f9ff'], seed: 1 } },
  { name: '蜜桃', value: { kind: 'mesh', colors: ['#ffd1c1', '#ffe9d6', '#f9c6e0', '#fff6ef'], seed: 2 } },
  { name: '抹茶', value: { kind: 'mesh', colors: ['#c8ecd0', '#eaf7e4', '#bfe3e8', '#f7fbf3'], seed: 3 } },
  { name: '暮光', value: { kind: 'mesh', colors: ['#5b6cff', '#c86bfa', '#ff8fa3', '#2b2d6e'], seed: 4 }, dark: true },
  { name: '深海', value: { kind: 'mesh', colors: ['#0b3d91', '#1b6ca8', '#0a1931', '#3aa0c8'], seed: 5 }, dark: true },
  { name: '石墨', value: { kind: 'gradient', stops: ['#2c2c30', '#121214'], angle: 160 }, dark: true },
  { name: '纸白', value: { kind: 'solid', color: '#f2f2f7' } },
];

/** 网格渐变：几团柔和的径向光斑叠在一起，位置由 seed 决定 */
export function backgroundCss(bg: AppearanceSettings['background'], depth: number): string {
  const shade = depth === 0 ? '' : `linear-gradient(rgba(0,0,0,${Math.max(0, depth)}), rgba(0,0,0,${Math.max(0, depth)})), linear-gradient(rgba(255,255,255,${Math.max(0, -depth)}), rgba(255,255,255,${Math.max(0, -depth)})), `;
  switch (bg.kind) {
    case 'solid':
      return `${shade}${bg.color}`;
    case 'gradient':
      return `${shade}linear-gradient(${bg.angle}deg, ${bg.stops.join(', ')})`;
    case 'mesh': {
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
