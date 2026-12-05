/** 第四轮：确认「每个 icon 帧 ≈128 KiB 上限」 */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');

const OUT = path.join(__dirname, 'out', 'variants4');
fs.mkdirSync(OUT, { recursive: true });

function art(size, phase) {
  const r = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2, top = size * 0.06, hb = size * 0.62, sw = size * 0.2, by = size * (0.94 - phase * 0.12);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let ins = false;
    if (y >= top && y <= hb) ins = Math.abs(x - cx) <= (y - top) / (hb - top) * size * 0.42;
    if (!ins && Math.abs(x - cx) <= sw / 2 && y >= hb - 1 && y <= by) ins = true;
    const i = (y * size + x) * 4;
    if (ins) { r[i] = 240; r[i + 1] = 200; r[i + 2] = 60; r[i + 3] = 255; }
  }
  return r;
}
const frame = (sizes, phase) => F.buildCur(sizes.map(s => ({
  w: s, h: s, hx: Math.round(s * 0.25), hy: Math.round(s * 0.1),
  data: F.buildDib(art(s, phase), s, s)
})));

const cases = {
  'under-126950': [32, 64, 96, 128],
  'over-132326': [48, 64, 96, 128],
  'only96-128': [96, 128],
  'only128': [128],
  'border-131k': [32, 48, 96, 128]
};
for (const [n, sizes] of Object.entries(cases)) {
  const fr = [];
  for (let i = 0; i < 4; i++) fr.push(frame(sizes, i / 4));
  const one = frame(sizes, 0);
  const buf = F.buildAni(fr, { jiffy: 6, name: n });
  fs.writeFileSync(path.join(OUT, n + '.ani'), buf);
  console.log(n.padEnd(14), 'frame=' + String(one.length).padStart(7), ' total=' + String(buf.length).padStart(8));
}
