/** 第三轮：验证是不是 1 MB 文件体积阈值 */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');

const OUT = path.join(__dirname, 'out', 'variants3');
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

const FULL = [32, 48, 64, 96, 128];
const cases = [];
for (const n of [6, 7, 8, 9]) {
  const frames = [];
  for (let i = 0; i < n; i++) frames.push(frame(FULL, i / n));
  cases.push([`full-${n}frames`, frames]);
}
// 加一组：8 帧但只保留 32/48/64（对照）
{
  const frames = [];
  for (let i = 0; i < 8; i++) frames.push(frame([32, 48, 64], i / 8));
  cases.push(['small-8frames', frames]);
}

for (const [name, frames] of cases) {
  const buf = F.buildAni(frames, { jiffy: 6, name: 'bisect3' });
  fs.writeFileSync(path.join(OUT, name + '.ani'), buf);
  console.log(name.padEnd(18), String(buf.length).padStart(9), 'B', buf.length > 1048576 ? '> 1 MiB' : '< 1 MiB');
}
