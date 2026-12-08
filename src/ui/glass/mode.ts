/**
 * 这台设备用哪种方式画玻璃的边缘折射：
 * - lens：Chrome / Edge，backdrop-filter: url()（lens.js）
 * - webgl：Safari / iPhone / Firefox，WebGL 把背景的折射画在玻璃下面（refract.js）
 * - css：都不支持时，只有材质（模糊、增色、边缘光）
 * 网址加 ?glass=basic 可以在电脑上预览 iPhone 的画法。
 */
import { isLensSupported } from './glasswork/lens.js';

export type GlassMode = 'lens' | 'webgl' | 'css';
let cached: GlassMode | undefined;

export function glassMode(): GlassMode {
  if (cached) return cached;
  const basic = typeof location !== 'undefined' && new URLSearchParams(location.search).get('glass') === 'basic';
  if (!basic && isLensSupported()) return (cached = 'lens');
  return (cached = typeof WebGL2RenderingContext === 'function' ? 'webgl' : 'css');
}
