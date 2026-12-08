/**
 * 这台设备用哪种方式画玻璃：
 * - lens：Chrome / Edge，backdrop-filter: url()（lens.js），边缘折射由浏览器合成，跟手、不拖影
 * - css：Safari / iPhone / Firefox，只用材质（模糊、增色、边缘光）
 * - webgl：WebGL 把背景的折射画在玻璃下面（refract.js）。默认不用：
 *   手机上页面滚动由系统另起一条线程完成，脚本每帧读到的卡片位置总慢一两帧，
 *   拖动时画出来的折射跟不上卡片，就成了“拖影”；而且每帧重画也拖低帧率。
 *   网址加 ?glass=webgl 仍可打开对比。
 * 网址加 ?glass=basic 可以在电脑上预览 iPhone 的画法。
 */
import { isLensSupported } from './glasswork/lens.js';

export type GlassMode = 'lens' | 'webgl' | 'css';
let cached: GlassMode | undefined;

export function glassMode(): GlassMode {
  if (cached) return cached;
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('glass') : null;
  if (q === 'webgl' && typeof WebGL2RenderingContext === 'function') return (cached = 'webgl');
  if (q !== 'basic' && isLensSupported()) return (cached = 'lens');
  return (cached = 'css');
}
