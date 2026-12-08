/**
 * 背景：底色 + 几块大而柔和的形状（远处的云 / 光，和层层叠叠的水面或沙丘）。
 *
 * 为什么这样画（玻璃配方的“背景层”要点）：
 * - 形状要大、边缘要柔，尺寸远大于玻璃的模糊半径（约 28px），模糊后才是一片片有层次的颜色，
 *   而不是糊成一团、或者只剩一圈框；细线条在 28px 模糊下会直接消失。
 * - 主色只用 1～2 种（取自背景预设），玻璃增色后颜色统一、不脏。
 * - 背景保持静止：背景一动，所有毛玻璃都要每帧重算，手机上会卡。
 */
import { memo } from 'react';
import type { AppearanceSettings } from '../../core/model/types';
import { backgroundCss, bgPalette } from '../format';

type Bg = AppearanceSettings['background'];

export const Backdrop = memo(function Backdrop({ bg, depth, pattern }: { bg: Bg; depth: number; pattern: 'flow' | 'none' }) {
  const { a, b, glow, dark } = bgPalette(bg);
  return (
    <div className="backdrop" style={{ background: backgroundCss(bg, 0) }} aria-hidden>
      {pattern === 'flow' && (
        <svg className="scene" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <defs>
            <radialGradient id="bd-glow" cx="0.28" cy="0.16" r="0.55">
              <stop offset="0" stopColor={glow} stopOpacity={dark ? 0.35 : 0.85} />
              <stop offset="1" stopColor={glow} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="bd-glow2" cx="0.85" cy="0.32" r="0.4">
              <stop offset="0" stopColor={b} stopOpacity={dark ? 0.45 : 0.6} />
              <stop offset="1" stopColor={b} stopOpacity="0" />
            </radialGradient>
            <linearGradient id="bd-w1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={b} stopOpacity="0.55" />
              <stop offset="1" stopColor={a} stopOpacity="0.45" />
            </linearGradient>
            <linearGradient id="bd-w2" x1="1" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={a} stopOpacity="0.55" />
              <stop offset="1" stopColor={b} stopOpacity="0.5" />
            </linearGradient>
            <linearGradient id="bd-w3" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={a} stopOpacity="0.7" />
              <stop offset="1" stopColor={a} stopOpacity="0.95" />
            </linearGradient>
          </defs>
          {/* 远处的光 / 云 */}
          <rect width="1000" height="1000" fill="url(#bd-glow)" />
          <rect width="1000" height="1000" fill="url(#bd-glow2)" />
          {/* 三层水面 / 沙丘：起伏很缓，一层比一层近、一层比一层浓 */}
          <path d="M0 470 C 180 400, 360 420, 520 470 S 840 540, 1000 455 L 1000 1000 L 0 1000 Z" fill="url(#bd-w1)" />
          <path d="M0 640 C 160 700, 380 720, 560 655 S 860 560, 1000 610 L 1000 1000 L 0 1000 Z" fill="url(#bd-w2)" />
          <path d="M0 820 C 220 770, 420 760, 600 805 S 880 880, 1000 835 L 1000 1000 L 0 1000 Z" fill="url(#bd-w3)" />
        </svg>
      )}
      {depth !== 0 && <div className="depth" style={{ background: depth > 0 ? `rgba(0,0,0,${depth})` : `rgba(255,255,255,${-depth})` }} />}
    </div>
  );
});
