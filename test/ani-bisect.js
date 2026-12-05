/** 二分定位 .ani 载入失败的原因 */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');

const OUT = path.join(__dirname, 'out', 'variants');
fs.mkdirSync(OUT, { recursive: true });

function art(size, phase) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2;
  const top = size * 0.06, headBottom = size * 0.62;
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

function frame(sizes, phase) {
  return F.buildCur(sizes.map(s => ({
    w: s, h: s,
    hx: Math.round(s * 0.25), hy: Math.round(s * 0.1),
    data: F.buildDib(art(s, phase), s, s)
  })));
}

const variants = {
  'A-1frame-32': { frames: [frame([32], 0)], opts: {} },
  'B-2frames-32': { frames: [frame([32], 0), frame([32], 0.5)], opts: {} },
  'C-8frames-32': { frames: [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame([32], i / 8)), opts: {} },
  'D-8frames-3264': { frames: [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame([32, 48, 64], i / 8)), opts: {} },
  'E-8frames-96': { frames: [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame([32, 48, 64, 96], i / 8)), opts: {} },
  'F-8frames-128': { frames: [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame([32, 48, 64, 96, 128], i / 8)), opts: {} },
  'G-8frames-full-noinfo': { frames: [0, 1, 2, 3, 4, 5, 6, 7].map(i => frame([32, 48, 64, 96, 128], i / 8)), opts: { name: '', author: '' } }
};

for (const [name, v] of Object.entries(variants)) {
  const buf = F.buildAni(v.frames, Object.assign({ jiffy: 6, name: 'bisect', author: '' }, v.opts));
  fs.writeFileSync(path.join(OUT, name + '.ani'), buf);
  console.log(name.padEnd(24), String(buf.length).padStart(9), 'B');
}
