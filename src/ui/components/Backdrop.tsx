/**
 * 背景：底色（渐变/网格/纯色）+ 缓慢漂移的光斑 + 可选的流动线条纹理。
 * 纹理让玻璃“有东西可折射”——平滑渐变在透镜下看不出弯曲。
 */
import { memo } from 'react';
import type { AppearanceSettings } from '../../core/model/types';
import { backgroundCss } from '../format';

const LINES = 16;

/** 一组平行、缓慢起伏的曲线（像水面的等高线） */
function flowPaths(): string[] {
  const out: string[] = [];
  for (let i = 0; i < LINES; i++) {
    const y0 = -80 + i * 70;
    const amp = 38 + (i % 4) * 9;
    const phase = i * 0.55;
    let d = `M -100 ${y0}`;
    for (let x = -100; x <= 1600; x += 50) {
      const y = y0 + amp * Math.sin(x / 210 + phase) + 0.45 * amp * Math.sin(x / 97 - phase * 1.7);
      d += ` L ${x} ${y.toFixed(1)}`;
    }
    out.push(d);
  }
  return out;
}
const PATHS = flowPaths();

export const Backdrop = memo(function Backdrop({ bg, depth, pattern }: { bg: AppearanceSettings['background']; depth: number; pattern: 'flow' | 'none' }) {
  return (
    <div className="backdrop" style={{ background: backgroundCss(bg, 0) }} aria-hidden>
      <div className="blob b1" />
      <div className="blob b2" />
      {pattern === 'flow' && (
        <svg className="flow" viewBox="0 0 1440 1000" preserveAspectRatio="xMidYMid slice">
          <g className="flow-g">
            {PATHS.map((d, i) => (
              <path key={i} d={d} fill="none" strokeWidth={i % 3 === 0 ? 1.6 : 1} />
            ))}
          </g>
        </svg>
      )}
      {depth !== 0 && <div className="depth" style={{ background: depth > 0 ? `rgba(0,0,0,${depth})` : `rgba(255,255,255,${-depth})` }} />}
    </div>
  );
});
