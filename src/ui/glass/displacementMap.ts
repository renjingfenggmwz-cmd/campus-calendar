/**
 * 液态玻璃的“镜片”：为一个圆角矩形生成位移贴图（displacement map）。
 *
 * 原理：玻璃边缘一圈（bezel）像凸透镜一样把背后的画面往里折，越靠边折得越厉害；
 * 中间平坦区域不折射。贴图的 R/G 通道分别存 x/y 方向的位移（128 = 不动）。
 * SVG 的 feDisplacementMap 读这张图，对 backdrop 逐像素取样偏移，得到折射效果。
 */
const cache = new Map<string, string>();

export function displacementMap(width: number, height: number, radius: number, bezel: number): string {
  const W = Math.max(2, Math.round(width));
  const H = Math.max(2, Math.round(height));
  const r = Math.min(radius, W / 2, H / 2);
  const b = Math.max(1, Math.min(bezel, r + 8, W / 2, H / 2));
  const key = `${W}x${H}:${r.toFixed(1)}:${b.toFixed(1)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const hw = W / 2;
  const hh = H / 2;

  for (let y = 0; y < H; y++) {
    const py = y + 0.5 - hh;
    const ay = Math.abs(py) - (hh - r);
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - hw;
      const ax = Math.abs(px) - (hw - r);
      // 圆角矩形的有向距离场（内部为负）
      const ox = Math.max(ax, 0);
      const oy = Math.max(ay, 0);
      const outside = Math.hypot(ox, oy);
      const sd = outside + Math.min(Math.max(ax, ay), 0) - r;
      const dist = -sd; // 到边缘的距离（内部为正）

      let nx = 0;
      let ny = 0;
      let m = 0;
      if (dist >= 0 && dist < b) {
        // 法线：指向最近的边
        if (ax > 0 && ay > 0 && outside > 0) {
          nx = (ox / outside) * Math.sign(px);
          ny = (oy / outside) * Math.sign(py);
        } else if (ax > ay) {
          nx = Math.sign(px);
        } else {
          ny = Math.sign(py);
        }
        // 凸透镜轮廓：越靠边折射越强，向内平滑衰减
        const t = 1 - dist / b;
        m = t * t * (3 - 2 * t) * t;
      }
      const i = (y * W + x) * 4;
      // 向内取样（-n），让边缘显示被“拉伸放大”的内容，同时避免取到元素外的透明区域
      d[i] = 128 - nx * m * 127;
      d[i + 1] = 128 - ny * m * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  if (cache.size > 64) cache.clear();
  cache.set(key, url);
  return url;
}

/**
 * 只有 Chromium 内核（Chrome / Edge / Electron）支持在 backdrop-filter 里引用 SVG 滤镜。
 * Safari / Firefox 退回普通模糊玻璃（仍有高光、动效，只是没有边缘折射）。
 */
export function supportsRefraction(): boolean {
  if (typeof navigator === 'undefined') return false;
  // 预览 iPhone 上的样子：网址加 ?glass=basic
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('glass') === 'basic') return false;
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  return !!brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge|Opera/i.test(b.brand));
}
