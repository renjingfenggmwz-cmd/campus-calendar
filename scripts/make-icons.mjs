/**
 * 生成主屏幕图标（PNG），不依赖任何第三方包。
 * 图案：浅色晨雾底 + 细圆环 + 三颗实心胶囊（与应用里的日程圆环一致）。
 * 用法：node scripts/make-icons.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG_TOP = hex('#e3ecf7');
const BG_BOTTOM = hex('#f8f4ef');
const HAIR = hex('#9aa6b8');
// 时段（小时）与颜色：上午课、下午自习、晚上班务
const ARCS = [
  { from: 8, to: 11.5, color: hex('#3b7cf6') },
  { from: 13.5, to: 17, color: hex('#34b36b') },
  { from: 19, to: 21.5, color: hex('#ff9f0a') },
];

function render(size) {
  const px = new Float64Array(size * size * 3);
  const c = size / 2;
  const R = size * 0.32; // 胶囊所在半径
  const T = size * 0.1; // 胶囊粗细
  const hairR = R + T / 2 + size * 0.03;
  const hairW = Math.max(1, size * 0.008);
  const aa = 1; // 抗锯齿宽度（像素）

  const toAngle = (h) => (h / 24) * Math.PI * 2; // 0 点在正上方，顺时针
  const arcs = ARCS.map((a) => {
    // 两端留一点缝，让胶囊圆头完整
    const inset = (T / 2 + size * 0.004) / R;
    return { a0: toAngle(a.from) + inset, a1: toAngle(a.to) - inset, color: a.color };
  });
  const pt = (ang, r) => [c + Math.sin(ang) * r, c - Math.cos(ang) * r];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = y / (size - 1);
      let col = BG_TOP.map((v, i) => v + (BG_BOTTOM[i] - v) * t);
      const dx = x + 0.5 - c;
      const dy = y + 0.5 - c;
      const d = Math.hypot(dx, dy);
      let ang = Math.atan2(dx, -dy);
      if (ang < 0) ang += Math.PI * 2;

      const mix = (src, alpha) => {
        if (alpha <= 0) return;
        col = col.map((v, i) => v + (src[i] - v) * Math.min(1, alpha));
      };

      // 细圆环
      mix(HAIR, (hairW / 2 + aa / 2 - Math.abs(d - hairR)) / aa * 0.55);

      // 胶囊：带圆头的弧线 SDF
      for (const a of arcs) {
        let sd;
        if (ang >= a.a0 && ang <= a.a1) sd = Math.abs(d - R) - T / 2;
        else {
          const [x0, y0] = pt(a.a0, R);
          const [x1, y1] = pt(a.a1, R);
          sd = Math.min(Math.hypot(x + 0.5 - x0, y + 0.5 - y0), Math.hypot(x + 0.5 - x1, y + 0.5 - y1)) - T / 2;
        }
        // 很轻的同色明暗：沿弧线起点略亮
        const k = Math.min(1, Math.max(0, (ang - a.a0) / (a.a1 - a.a0)));
        const tone = a.color.map((v) => v + ((k < 0.5 ? 255 : 0) - v) * Math.abs(0.5 - k) * 0.16);
        mix(tone, 0.5 - sd / aa);
      }
      px.set(col, (y * size + x) * 3);
    }
  }
  return png(size, px);
}

function png(size, px) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let i = 0; i < size * 3; i++) raw[y * (size * 3 + 1) + 1 + i] = Math.round(Math.max(0, Math.min(255, px[y * size * 3 + i])));
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
for (const s of [180, 192, 512]) {
  writeFileSync(`public/icons/icon-${s}.png`, render(s));
  console.log(`public/icons/icon-${s}.png`);
}
