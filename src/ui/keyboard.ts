/**
 * 软键盘：键盘只“盖住”界面，不挤压界面，而且界面和键盘同时动。
 *
 * iOS 弹键盘有两种做法：只缩小可视区域（visualViewport），或者连整个页面一起缩矮。
 * 两种都要处理，所以不靠某一种行为：
 *
 * 1. 手指点到输入框、键盘还没升起的那一刻，就把一切准备好，不等键盘出来再补救：
 *    · 记下面板此刻的位置和高度（--freeze-top / --freeze-h，用不受动画影响的 offsetTop），面板按它定住，不被挤压；
 *    · 若面板本身较矮、贴在屏幕下半部（例如 AI 秘书），按键盘高度计算向上抬升的距离（--kb-lift），
 *      用 GPU 合成的 translate 让整块面板和键盘同步平滑升到键盘上方，且不越过顶部安全区；
 *    · 若面板很高、抬到顶部安全区后底部仍被键盘盖住，则按被盖住的高度给底部垫出空白（--kb-pad），
 *      并把输入框平滑滚到可视区域中间；
 *    · 用 focus({preventScroll}) 接管聚焦，iOS 就不会再自己把整页往上推一下。
 * 2. 键盘真正出来后（键盘高度 = 没在打字时的页面高度 - 现在的可视高度）用实测值校正抬升和留白，并记住下次用。
 */
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="date"]):not([type="time"]), textarea';
const KBH_KEY = 'campus-calendar:kbh';

export interface KeyboardLayout {
  /** 面板抬升后的目标顶部位置（相对可视视口顶部） */
  targetTop: number;
  /** 面板需要向上抬升的偏移量（<= 0） */
  lift: number;
  /** 抬升后面板底部仍被键盘遮挡的高度（>= 0），用于底部可滚动留白 */
  pad: number;
  /** 键盘上沿（相对可视视口顶部） */
  keyboardTop: number;
}

/** 计算键盘弹出时面板的目标位置、抬升距离与底部留白 */
export function computeKeyboardLayout(p: {
  baseline: number;
  kbh: number;
  safeTop: number;
  sheetTop: number;
  sheetHeight: number;
  gap?: number;
}): KeyboardLayout {
  const gap = p.gap ?? 8;
  const keyboardTop = Math.max(p.safeTop + 80, p.baseline - p.kbh);
  // 尽量让整个面板落在键盘上方（留 8px 呼吸感），但不越过顶部安全区，也不往下推
  const targetTop = Math.min(p.sheetTop, Math.max(p.safeTop, keyboardTop - gap - p.sheetHeight));
  const lift = Math.round(targetTop - p.sheetTop);
  const pad = Math.max(0, Math.round(targetTop + p.sheetHeight - keyboardTop));
  return { targetTop: Math.round(targetTop), lift, pad, keyboardTop };
}

function readStoredKbh(): number {
  try {
    return Number(localStorage.getItem(KBH_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeStoredKbh(val: number): void {
  try {
    localStorage.setItem(KBH_KEY, String(val));
  } catch {
    /* Safari 无痕模式等场景下忽略存储失败 */
  }
}

let releaseFn: (() => void) | undefined;

/** 弹层关闭时强制退出键盘模式，避免 iOS 在节点卸载未触发 focusout 时让底栏一直隐藏 */
export function releaseKeyboard(): void {
  releaseFn?.();
}

export function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const touch = matchMedia('(pointer: coarse)').matches;
  let baseline = Math.max(window.innerHeight, vv.height);
  let frame = 0;
  /** 刚点了输入框、键盘还在升起：这段时间先用预估高度，不因为“还量不到键盘”就撤掉 */
  let pendingUntil = 0;
  let guess = readStoredKbh() || Math.round(screen.height * 0.42);
  let frozen: { top: number; h: number } | null = null;

  const typingEl = (): HTMLElement | null => {
    const a = document.activeElement as HTMLElement | null;
    return a && a.matches(TYPING) && a.closest('.sheet') ? a : null;
  };

  /** 顶部安全区 + 12px 呼吸感（复用 .shell.m 已解析好的 padding-top） */
  const getSafeTop = (): number => {
    const shell = document.querySelector<HTMLElement>('.shell.m');
    const pt = shell ? Number.parseFloat(getComputedStyle(shell).paddingTop) : 0;
    return Number.isFinite(pt) && pt > 0 ? Math.max(14, Math.min(96, Math.round(pt))) : 20;
  };

  const apply = (open: boolean, kbh: number) => {
    root.style.setProperty('--kbh', `${open ? kbh : 0}px`);
    root.style.setProperty('--vv-top', `${open ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`);
    if (open && frozen) {
      const layout = computeKeyboardLayout({
        baseline,
        kbh,
        safeTop: getSafeTop(),
        sheetTop: frozen.top,
        sheetHeight: frozen.h,
      });
      root.style.setProperty('--kb-lift', `${layout.lift}px`);
      root.style.setProperty('--kb-pad', `${layout.pad}px`);
    } else {
      root.style.setProperty('--kb-lift', '0px');
      root.style.setProperty('--kb-pad', '0px');
    }
    root.classList.toggle('kb-open', open);
    if (!open) frozen = null;
  };

  /** 面板现在的位置和高度（按 bottom 与 offsetHeight 推导，不受升起动画 transform、scrollY 或 Safari fixed offsetTop 差异影响） */
  const freeze = (sheet: HTMLElement) => {
    const h = sheet.offsetHeight;
    const bottomPx = Number.parseFloat(getComputedStyle(sheet).bottom);
    const top = Number.isFinite(bottomPx) ? Math.max(0, Math.round(baseline - bottomPx - h)) : sheet.offsetTop;
    frozen = { top, h };
    root.style.setProperty('--freeze-top', `${frozen.top}px`);
    root.style.setProperty('--freeze-h', `${frozen.h}px`);
  };

  /**
   * 逐帧滚动，时长和曲线贴近 iOS 键盘升起（约 0.4 秒，先快后慢）。
   * 不用 scrollBy({behavior:'smooth'})：面板刚切到键盘模式、尺寸正在变的那一帧发出的平滑滚动会被浏览器丢掉。
   */
  let anim = 0;
  const glide = (sheet: HTMLElement, delta: number) => {
    cancelAnimationFrame(anim);
    const from = sheet.scrollTop;
    const to = Math.max(0, Math.min(from + delta, sheet.scrollHeight - sheet.clientHeight));
    if (Math.abs(to - from) < 2) return;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 400);
      sheet.scrollTop = from + (to - from) * (1 - Math.pow(1 - p, 3));
      if (p < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  // 手指一碰面板就停下，交还给手指
  document.addEventListener('touchstart', () => cancelAnimationFrame(anim), { passive: true, capture: true });

  /** 若输入框在面板抬升后仍被键盘遮挡，则平滑滚到可视区中间；已完整可见时不动 */
  const reveal = (el: HTMLElement, kbh: number) => {
    const sheet = el.closest('.sheet') as HTMLElement | null;
    if (!sheet) return;
    const sheetTop = frozen?.top ?? sheet.offsetTop;
    const sheetHeight = frozen?.h ?? sheet.offsetHeight;
    const layout = computeKeyboardLayout({ baseline, kbh, safeTop: getSafeTop(), sheetTop, sheetHeight });
    const box = sheet.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    // 用相对面板顶部的偏移，不受 translate 过渡中途位置影响
    const elTop = layout.targetTop + (r.top - box.top);
    const elBottom = elTop + r.height;
    const visibleTop = layout.targetTop + 12;
    const visibleBottom = Math.min(layout.targetTop + sheetHeight, layout.keyboardTop) - 12;
    if (elTop >= visibleTop && elBottom <= visibleBottom) return;
    const delta = elTop + r.height / 2 - (visibleTop + visibleBottom) / 2;
    if (Math.abs(delta) > 8) glide(sheet, delta);
  };

  const update = () => {
    frame = 0;
    const el = typingEl();
    if (!el) baseline = Math.max(window.innerHeight, vv.height);
    const measured = Math.max(0, Math.round(baseline - vv.height));
    if (el && measured > 120) {
      if (!frozen) {
        const sheet = el.closest('.sheet') as HTMLElement | null;
        if (sheet) freeze(sheet);
      }
      pendingUntil = 0;
      const changed = Math.abs(measured - guess) > 24 || !root.classList.contains('kb-open');
      guess = measured;
      writeStoredKbh(measured);
      apply(true, measured);
      // 预估得不准（或预估期已过）才再挪一次；准的话界面已经在位，不再动
      if (changed) reveal(el, measured);
    } else if (el && performance.now() < pendingUntil) {
      apply(true, guess);
    } else {
      pendingUntil = 0;
      apply(false, 0);
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  releaseFn = () => {
    pendingUntil = 0;
    cancelAnimationFrame(anim);
    apply(false, 0);
  };

  /** 键盘还没出来就把界面摆好 */
  const prepare = (el: HTMLElement) => {
    const sheet = el.closest('.sheet') as HTMLElement | null;
    if (!sheet) return;
    const wasOpen = root.classList.contains('kb-open');
    if (!wasOpen) {
      baseline = Math.max(window.innerHeight, vv.height);
      freeze(sheet);
      if (touch) {
        pendingUntil = performance.now() + 1500; // 第一次弹键盘可能要近 1 秒
        apply(true, guess);
      }
    }
    if (touch) reveal(el, wasOpen ? parseFloat(root.style.getPropertyValue('--kbh')) || guess : guess);
    // 键盘一直没出来（外接键盘等）就在预估期过后撤掉
    setTimeout(schedule, 1550);
  };

  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);

  // 手指点输入框：自己接管聚焦，界面和键盘一起动，iOS 也不会额外把整页推上去
  let start: { x: number; y: number; t: number } | null = null;
  document.addEventListener(
    'touchstart',
    (e) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, t: performance.now() } : null;
    },
    { passive: true },
  );
  document.addEventListener('touchend', (e) => {
    const el = e.target as HTMLElement | null;
    const t = e.changedTouches[0];
    const s = start;
    start = null;
    if (!el || !t || !s || !el.matches?.(TYPING) || !el.closest('.sheet')) return;
    if (document.activeElement === el && root.classList.contains('kb-open')) return;
    // 是滑动不是点按，交给浏览器
    if (Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10 || performance.now() - s.t > 600) return;
    e.preventDefault();
    prepare(el);
    el.focus({ preventScroll: true });
  });

  // 其它方式聚焦（键盘上的“下一项”、程序聚焦）
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement | null;
    if (!el?.matches?.(TYPING) || !el.closest('.sheet')) return;
    if (performance.now() < pendingUntil) return; // touchend 已经准备好了
    prepare(el);
  });
  document.addEventListener('focusout', () => setTimeout(schedule, 120));
}
