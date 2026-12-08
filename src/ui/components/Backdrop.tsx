/**
 * 背景：底色 + 几块大而柔和的形状（远处的光，和三层缓坡水面 / 沙丘）。
 *
 * 整个背景画成一张 SVG 图片：
 * - 显示：一个铺满屏幕的 <img>（object-fit: cover）。
 * - 只有网址带 ?glass=webgl 时：同一张图交给 Glasswork 的 refract.js，用 WebGL 在每块玻璃下面
 *   重画一遍背景（边缘折射）。默认关闭：拖动页面时它跟不上卡片，会留下拖影（见 glass/mode.ts）。
 *
 * 背景保持静止：一动，所有玻璃都要每帧重算，手机上会卡。
 */
import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { AppearanceSettings } from '../../core/model/types';
import { backgroundCss, bgPalette } from '../format';
import type { Refraction, RefractSurface } from '../glass/glasswork/refract.js';
import { glassMode } from '../glass/mode';

type Bg = AppearanceSettings['background'];

export const Backdrop = memo(function Backdrop({ bg, depth, pattern }: { bg: Bg; depth: number; pattern: 'flow' | 'none' }) {
  const size = useSceneSize();
  const url = useBlobUrl(useMemo(() => sceneSvg(bg, depth, pattern, size.w, size.h), [bg, depth, pattern, size.w, size.h]));
  const img = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const refraction = useWebglRefraction(img, canvas);

  return (
    <div className="backdrop" style={{ background: backgroundCss(bg, 0) }} aria-hidden>
      {url && <img ref={img} className="scene" src={url} alt="" decoding="sync" onLoad={() => refraction.current?.reset()} />}
      <canvas ref={canvas} className="refract-canvas" hidden />
    </div>
  );
});

/* ---------- 尺寸：按屏幕最大可见高度画一次，地址栏伸缩不重画 ---------- */

function useSceneSize() {
  const get = () => ({ w: Math.round(window.innerWidth), h: Math.round(Math.max(window.innerHeight, window.screen?.height ?? 0)) });
  const [size, setSize] = useState(get);
  useEffect(() => {
    let t = 0;
    const on = () => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        const n = get();
        setSize((s) => (s.w === n.w && n.h <= s.h ? s : n));
      }, 150);
    };
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      clearTimeout(t);
    };
  }, []);
  return size;
}

/** 同源的 blob: 地址：WebGL 才能读这张图（data: 的 SVG 在部分 Safari 上会被当成跨域） */
function useBlobUrl(svg: string) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [svg]);
  return url;
}

/* ---------- iPhone / Safari：WebGL 折射 ---------- */

/** 一次最多画 8 块玻璃（refract.js 的上限）：只画跟着页面滚动的卡片，按面积挑 */
const MAX_SURFACES = 8;

function useWebglRefraction(img: RefObject<HTMLImageElement | null>, canvas: RefObject<HTMLCanvasElement | null>) {
  const ref = useRef<Refraction | null>(null);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || glassMode() !== 'webgl') return;
    const root = document.documentElement;
    let marked = new Set<Element>();
    let disposed = false;
    let cleanup: (() => void) | undefined;

    const surfaces = (): RefractSurface[] => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dark = root.dataset.scheme === 'dark';
      const blurN = Number.parseFloat(getComputedStyle(root).getPropertyValue('--glass-blur-n')) || 24;
      const found: { el: HTMLElement; r: DOMRect; area: number }[] = [];
      document.querySelectorAll<HTMLElement>('.lg').forEach((el) => {
        if (el.closest('.pane.off')) return;
        // 固定在屏幕上的控件（底栏、水滴、顶部按钮、弹层、提示条）不交给 WebGL：
        // iOS 拖过头回弹时，读到的位置和它们实际显示的位置对不上，会在旁边画出一个“影子”。
        // 它们照常用 CSS 玻璃材质。
        if (el.closest('.tabbar, .m-actions, .toolbar, .toast, .sheet')) return;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return;
        const area = (Math.min(r.bottom, vh) - Math.max(r.top, 0)) * (Math.min(r.right, vw) - Math.max(r.left, 0));
        found.push({ el, r, area });
      });
      found.sort((a, b) => b.area - a.area);
      const chosen = found.slice(0, MAX_SURFACES);

      // 被 WebGL 画了背景的表面只留一层轻模糊（见 styles.css），其余照常用 CSS 玻璃
      const next = new Set<Element>(chosen.map((c) => c.el));
      marked.forEach((el) => !next.has(el) && el.removeAttribute('data-gl'));
      next.forEach((el) => !marked.has(el) && el.setAttribute('data-gl', ''));
      marked = next;

      return chosen.map(({ el, r }) => {
        const regular = el.classList.contains('lg-regular');
        const rim = Number(el.dataset.rim) || 40;
        const radius = Number.parseFloat(el.style.borderRadius) || 28;
        return {
          x: r.left, y: r.top, w: r.width, h: r.height,
          radius: Math.min(radius, r.height / 2, r.width / 2),
          rim: Math.round(Math.max(4, Math.min(rim, Math.min(r.width, r.height) / 3.5))),
          edge: 1.1, power: 2.6, dispersion: 0.15,
          blur: regular ? blurN / 3 : 2,
          saturate: dark ? 1.6 : 1.8,
          contrast: 1,
          brightness: dark ? 0.8 : 1.06,
          keep: 1,
        };
      });
    };

    import('../glass/glasswork/refract.js').then(({ createRefraction }) => {
      if (disposed) return;
      let r: Refraction | null = null;
      try {
        r = createRefraction(cv, { source: () => (img.current?.complete ? { el: img.current } : null), surfaces, maxScale: 1 });
      } catch {
        r = null;
      }
      if (!r) return;
      ref.current = r;
      r.setEnabled(true);
      root.dataset.refract = 'webgl';
      const failed = () => {
        r?.setEnabled(false);
        delete root.dataset.refract;
      };
      cv.addEventListener('refractionfailed', failed);

      // 只在卡片可能移动时重画：滚动、切页 / 换天（节点增删）、过渡开始、窗口变化。
      // 不再监听指针移动和每一次 class / style 变化：那些不改变卡片位置，却会让 GPU 连续工作。
      const wake = () => r?.wake();
      const opts = { capture: true, passive: true } as const;
      const events = ['scroll', 'transitionrun', 'animationstart', 'resize'];
      events.forEach((e) => (e === 'resize' ? window : document).addEventListener(e, wake, opts));
      const mo = new MutationObserver(wake);
      mo.observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true });

      cleanup = () => {
        events.forEach((e) => (e === 'resize' ? window : document).removeEventListener(e, wake, opts));
        mo.disconnect();
        cv.removeEventListener('refractionfailed', failed);
        r?.setEnabled(false);
        marked.forEach((el) => el.removeAttribute('data-gl'));
        delete root.dataset.refract;
        ref.current = null;
      };
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [img, canvas]);

  return ref;
}

/* ---------- 背景上下边缘的颜色 ---------- */

/**
 * 背景最上面和最下面大致是什么颜色。
 * 用途：iOS 26 的 Safari 不会把固定定位的内容画到浏览器控件下面，主屏幕版有时视口也偏短，
 * 那一条露出来的是网页的底色——默认是黑的。把网页底色设成背景最下面的颜色，那一条就看不出来了。
 */
export function sceneEdgeColors(bg: Bg, depth: number, pattern: 'flow' | 'none'): { top: string; bottom: string } {
  let top: string;
  let bottom: string;
  switch (bg.kind) {
    case 'solid':
      top = bottom = bg.color;
      break;
    case 'gradient':
      top = bg.stops[0];
      bottom = bg.stops[bg.stops.length - 1];
      break;
    case 'mesh':
      if (bg.seed >= 10) {
        const [a, , glow, base] = bg.colors;
        top = mix(base, glow, 0.4);
        bottom = pattern === 'flow' ? mix(base, a, 0.93) : mix(base, a, 0.3);
      } else {
        top = bottom = bg.colors[3] ?? bg.colors[0];
      }
      break;
    default:
      top = bottom = '#888888';
  }
  const shade = (c: string) => (depth === 0 ? c : mix(c, depth > 0 ? '#000000' : '#ffffff', Math.abs(depth)));
  return { top: shade(top), bottom: shade(bottom) };
}

/* ---------- 背景本身（一张 SVG） ---------- */

const esc = (c: string) => c.replace(/"/g, '');

/** CSS 角度（0deg 向上、90deg 向右）→ SVG 渐变的起止点 */
function angleToLine(deg: number) {
  const t = (deg * Math.PI) / 180;
  const dx = Math.sin(t) / 2;
  const dy = -Math.cos(t) / 2;
  return `x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}"`;
}

/** 两个十六进制颜色按比例混合（SVG 里没有 color-mix） */
function mix(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const s = h.replace('#', '');
    const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
  };
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

function baseLayer(bg: Bg): { defs: string; body: string } {
  switch (bg.kind) {
    case 'solid':
      return { defs: '', body: `<rect width="1000" height="1000" fill="${esc(bg.color)}"/>` };
    case 'gradient': {
      const stops = bg.stops.map((c, i) => `<stop offset="${i / Math.max(1, bg.stops.length - 1)}" stop-color="${esc(c)}"/>`).join('');
      return { defs: `<linearGradient id="g0" ${angleToLine(bg.angle)}>${stops}</linearGradient>`, body: `<rect width="1000" height="1000" fill="url(#g0)"/>` };
    }
    case 'mesh': {
      if (bg.seed >= 10) {
        const [a, , glow, base] = bg.colors;
        return {
          defs:
            `<linearGradient id="g0" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(base)}"/><stop offset="1" stop-color="${mix(base, a, 0.3)}"/></linearGradient>` +
            `<radialGradient id="g1" cx="0.3" cy="0" r="0.7"><stop offset="0" stop-color="${esc(glow)}" stop-opacity="0.8"/><stop offset="0.6" stop-color="${esc(glow)}" stop-opacity="0"/></radialGradient>`,
          body: `<rect width="1000" height="1000" fill="url(#g0)"/><rect width="1000" height="1000" fill="url(#g1)"/>`,
        };
      }
      // 旧版网格渐变：几团径向光斑
      const spots = [[0.12, 0.18], [0.88, 0.12], [0.78, 0.88], [0.18, 0.82], [0.5, 0.5]];
      const rot = bg.seed % spots.length;
      const defs = bg.colors.slice(0, 3).map((c, i) => {
        const [x, y] = spots[(i + rot) % spots.length];
        return `<radialGradient id="s${i}" cx="${x}" cy="${y}" r="0.6"><stop offset="0" stop-color="${esc(c)}"/><stop offset="0.7" stop-color="${esc(c)}" stop-opacity="0"/></radialGradient>`;
      }).join('');
      const body = `<rect width="1000" height="1000" fill="${esc(bg.colors[3] ?? bg.colors[0])}"/>` + bg.colors.slice(0, 3).map((_, i) => `<rect width="1000" height="1000" fill="url(#s${i})"/>`).join('');
      return { defs, body };
    }
    default:
      return { defs: '', body: '<rect width="1000" height="1000" fill="#888"/>' };
  }
}

function sceneSvg(bg: Bg, depth: number, pattern: 'flow' | 'none', w: number, h: number): string {
  const { a, b, glow, dark } = bgPalette(bg);
  const base = baseLayer(bg);
  const shapes =
    pattern !== 'flow'
      ? { defs: '', body: '' }
      : {
          defs:
            `<radialGradient id="l1" cx="0.28" cy="0.16" r="0.55"><stop offset="0" stop-color="${esc(glow)}" stop-opacity="${dark ? 0.35 : 0.85}"/><stop offset="1" stop-color="${esc(glow)}" stop-opacity="0"/></radialGradient>` +
            `<radialGradient id="l2" cx="0.85" cy="0.32" r="0.4"><stop offset="0" stop-color="${esc(b)}" stop-opacity="${dark ? 0.45 : 0.6}"/><stop offset="1" stop-color="${esc(b)}" stop-opacity="0"/></radialGradient>` +
            `<linearGradient id="w1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${esc(b)}" stop-opacity="0.55"/><stop offset="1" stop-color="${esc(a)}" stop-opacity="0.45"/></linearGradient>` +
            `<linearGradient id="w2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(a)}" stop-opacity="0.55"/><stop offset="1" stop-color="${esc(b)}" stop-opacity="0.5"/></linearGradient>` +
            `<linearGradient id="w3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${esc(a)}" stop-opacity="0.7"/><stop offset="1" stop-color="${esc(a)}" stop-opacity="0.95"/></linearGradient>`,
          body:
            '<rect width="1000" height="1000" fill="url(#l1)"/><rect width="1000" height="1000" fill="url(#l2)"/>' +
            '<path d="M0 470 C 180 400, 360 420, 520 470 S 840 540, 1000 455 L 1000 1000 L 0 1000 Z" fill="url(#w1)"/>' +
            '<path d="M0 640 C 160 700, 380 720, 560 655 S 860 560, 1000 610 L 1000 1000 L 0 1000 Z" fill="url(#w2)"/>' +
            '<path d="M0 820 C 220 770, 420 760, 600 805 S 880 880, 1000 835 L 1000 1000 L 0 1000 Z" fill="url(#w3)"/>',
        };
  const shade = depth === 0 ? '' : `<rect width="1000" height="1000" fill="${depth > 0 ? '#000' : '#fff'}" fill-opacity="${Math.abs(depth)}"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
    `<defs>${base.defs}${shapes.defs}</defs>${base.body}${shapes.body}${shade}</svg>`
  );
}
