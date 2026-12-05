/** 第二轮：区分「5 个尺寸条目」还是「128px 尺寸」触发了载入失败 */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');

const OUT = path.join(__dirname, 'out', 'variants2');
fs.mkdirSync(OUT, { recursive: true });

function art(size, phase) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2, top = size * 0.06, headBottom = size * 0.62;
  const stemW = size * 0.2, baseY = size * (0.94 - phase * 0.12);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = false;
      if (y >= top && y <= headBottom) inside = Math.abs(x - cx) <= (y - top) / (headBottom - top) * size * 0.42;
      if (!inside && Math.abs(x - cx) <= stemW / 2 && y >= headBottom - 1 && y <= baseY) inside = true;
      const i = (y * size + x) * 4;
      if (inside) { rgba[i] = 240; rgba[i + 1] = 200; rgba[i + 2] = 60; rgba[i + 3] = 255; }
    }
  }
  return rgba;
}
const frame = (sizes, phase) => F.buildCur(sizes.map(s => ({
  w: s, h: s, hx: Math.round(s * 0.25), hy: Math.round(s * 0.1),
  data: F.buildDib(art(s, phase), s, s)
})));
const eight = sizes => [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame(sizes, i / 8));

const variants = {
  'H-128only': eight([128]),
  'I-4entries-128': eight([32, 48, 64, 128]),
  'J-5entries-no128': eight([16, 24, 32, 48, 64]),
  'K-6entries-no128': eight([16, 24, 32, 48, 64, 96]),
  'L-1frame-128only': [frame([128], 0)]
};
for (const [name, frames] of Object.entries(variants)) {
  const buf = F.buildAni(frames, { jiffy: 6, name: 'bisect2' });
  fs.writeFileSync(path.join(OUT, name + '.ani'), buf);
  console.log(name.padEnd(22), String(buf.length).padStart(9), 'B');
}
