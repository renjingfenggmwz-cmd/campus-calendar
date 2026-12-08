/** 线性图标：统一 1.8 描边、圆角端点，视觉重量对齐 SF Symbols 的 regular */
const base = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export const ChevronLeft = () => (
  <svg {...base}>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </svg>
);

export const ChevronRight = () => (
  <svg {...base}>
    <path d="M9.5 5.5 16 12l-6.5 6.5" />
  </svg>
);

/** AI：三颗星芒 */
export const Sparkles = () => (
  <svg {...base} strokeWidth={1.6}>
    <path d="M11 3.5c.5 3.6 2.4 5.5 6 6-3.6.5-5.5 2.4-6 6-.5-3.6-2.4-5.5-6-6 3.6-.5 5.5-2.4 6-6Z" fill="currentColor" fillOpacity={0.12} />
    <path d="M18.5 14.5c.25 1.6 1 2.35 2.5 2.5-1.5.15-2.25.9-2.5 2.5-.25-1.6-1-2.35-2.5-2.5 1.5-.15 2.25-.9 2.5-2.5Z" />
    <path d="M5.5 16.5c.2 1.1.7 1.6 1.8 1.8-1.1.2-1.6.7-1.8 1.8-.2-1.1-.7-1.6-1.8-1.8 1.1-.2 1.6-.7 1.8-1.8Z" />
  </svg>
);

/** 导出：方框 + 向上箭头（分享） */
export const ShareIcon = () => (
  <svg {...base}>
    <path d="M12 3.5v11" />
    <path d="M8 7.2 12 3.5l4 3.7" />
    <path d="M8.5 10.5H7a2 2 0 0 0-2 2V18a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18v-5.5a2 2 0 0 0-2-2h-1.5" />
  </svg>
);

/** 外观：调色盘，四个色点就是四色身份 */
export const PaletteIcon = () => (
  <svg {...base} strokeWidth={1.7}>
    <path d="M12 3.2c-5 0-8.8 3.6-8.8 8.3 0 4.6 3.7 8.3 8.4 8.3 1.4 0 2.2-.8 2.2-1.9 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.9-1.8h2.2c2.4 0 4-1.7 4-4.1C20.9 6.4 17 3.2 12 3.2Z" />
    <circle cx="7.6" cy="11.6" r="1.35" fill="var(--c-academic)" stroke="none" />
    <circle cx="9.6" cy="7.6" r="1.35" fill="var(--c-deadline)" stroke="none" />
    <circle cx="14.2" cy="7.1" r="1.35" fill="var(--c-monitor)" stroke="none" />
    <circle cx="17.4" cy="10.2" r="1.35" fill="var(--c-life)" stroke="none" />
  </svg>
);

export const CloseIcon = () => (
  <svg {...base} width={16} height={16}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </svg>
);

/** 标签栏：日程（24h 圆环） */
export const RingIcon = () => (
  <svg {...base} width={22} height={22}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5a8.5 8.5 0 0 1 8.1 5.9" strokeWidth={3.2} />
    <path d="M12 8v4l2.6 1.6" />
  </svg>
);

/** 标签栏：月历 */
export const CalendarIcon = () => (
  <svg {...base} width={22} height={22}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="3.5" />
    <path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
    <circle cx="8.5" cy="13.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="12" cy="13.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="13.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="8.5" cy="17" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

/** 标签栏：待办 */
export const ChecklistIcon = () => (
  <svg {...base} width={22} height={22}>
    <path d="M4 6.5l1.6 1.6L8.5 5" />
    <path d="M4 12.5l1.6 1.6L8.5 11" />
    <circle cx="6.2" cy="18.2" r="1.6" />
    <path d="M11.5 7h8.5M11.5 13h8.5M11.5 18.5h8.5" />
  </svg>
);

/** Canvas 同步：首尾相接的两段弧线箭头 */
export const SyncIcon = () => (
  <svg {...base}>
    <path d="M19.5 10.5A7.5 7.5 0 0 0 6.2 7.2L4.5 9" />
    <path d="M4.5 4.8V9h4.2" />
    <path d="M4.5 13.5a7.5 7.5 0 0 0 13.3 3.3l1.7-1.8" />
    <path d="M19.5 19.2V15h-4.2" />
  </svg>
);

/** 设置：圆角齿轮 */
export const GearIcon = () => (
  <svg {...base}>
    <path d="M10.3 3.6a1.8 1.8 0 0 1 3.4 0l.3.9a1.8 1.8 0 0 0 2.4 1l.9-.4a1.8 1.8 0 0 1 2.4 2.4l-.4.9a1.8 1.8 0 0 0 1 2.4l.9.3a1.8 1.8 0 0 1 0 3.4l-.9.3a1.8 1.8 0 0 0-1 2.4l.4.9a1.8 1.8 0 0 1-2.4 2.4l-.9-.4a1.8 1.8 0 0 0-2.4 1l-.3.9a1.8 1.8 0 0 1-3.4 0l-.3-.9a1.8 1.8 0 0 0-2.4-1l-.9.4a1.8 1.8 0 0 1-2.4-2.4l.4-.9a1.8 1.8 0 0 0-1-2.4l-.9-.3a1.8 1.8 0 0 1 0-3.4l.9-.3a1.8 1.8 0 0 0 1-2.4l-.4-.9a1.8 1.8 0 0 1 2.4-2.4l.9.4a1.8 1.8 0 0 0 2.4-1Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/** 删除：垃圾桶 */
export const TrashIcon = () => (
  <svg {...base}>
    <path d="M4.5 6.5h15" />
    <path d="M9.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v1.5" />
    <path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12" />
    <path d="M10 10.5v6M14 10.5v6" />
  </svg>
);

/** 新建：加号 */
export const PlusIcon = () => (
  <svg {...base} strokeWidth={2}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/** 备份：文件盒 */
export const BackupIcon = () => (
  <svg {...base}>
    <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" />
    <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
    <path d="M9.5 13.5h5" />
  </svg>
);

/** 学期与校历：学士帽 */
export const SemesterIcon = () => (
  <svg {...base}>
    <path d="M2.5 9.5 12 5l9.5 4.5L12 14 2.5 9.5Z" />
    <path d="M6 11.5v4.5c0 1.4 2.7 2.8 6 2.8s6-1.4 6-2.8v-4.5" />
    <path d="M21 10v5" />
  </svg>
);

/** 教务导入：课表文档 */
export const EamsIcon = () => (
  <svg {...base}>
    <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
    <path d="M8 8.5h8M8 12.5h8M8 16.5h5" />
  </svg>
);
