/** 第五轮：区分「帧字节数」与「96+128 同时存在」；并测真实生产路径（PNG 帧） */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');

const OUT = path.join(__dirname, 'out', 'variants5');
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
const dibEntry = (s, phase) => ({
  w: s, h: s, hx: Math.round(s * 0.25), hy: Math.round(s * 0.1), data: F.buildDib(art(s, phase), s, s)
});
const pngEntry = (s, phase) => {
  const p = path.join(__dirname, 'out', 'png', `arrow-${s}.png`);
  return { w: s, h: s, hx: Math.round(s * 0.25), hy: Math.round(s * 0.1), data: new Uint8Array(fs.readFileSync(p)) };
};
const frameDib = (sizes, phase) => F.buildCur(sizes.map(s => dibEntry(s, phase)));
const frameMixed = (sizes, phase) => F.buildCur(sizes.map(s => (s >= 96 ? pngEntry(s, phase) : dibEntry(s, phase))));

const cases = {
  'A1-32-48-64-96-128': { sizes: [32, 48, 64, 96, 128], kind: 'dib', frames: 8 },
  'A2-16-32-48-64-96-128': { sizes: [16, 32, 48, 64, 96, 128], kind: 'dib', frames: 8 },
  'A3-32-48-64-96-192': { sizes: [32, 48, 64, 96, 192], kind: 'dib', frames: 8 },
  'A4-32-48-64-80-128': { sizes: [32, 48, 64, 80, 128], kind: 'dib', frames: 8 },
  'P1-mixed-dib-png': { sizes: [32, 48, 64, 96, 128], kind: 'mixed', frames: 8 },
  'P2-mixed-16frames': { sizes: [32, 48, 64, 96, 128], kind: 'mixed', frames: 16 }
};

for (const [name, cfg] of Object.entries(cases)) {
  const mk = cfg.kind === 'mixed' ? frameMixed : frameDib;
  const one = mk(cfg.sizes, 0);
  const frames = [];
  for (let i = 0; i < cfg.frames; i++) frames.push(mk(cfg.sizes, i / cfg.frames));
  const buf = F.buildAni(frames, { jiffy: 6, name: name });
  fs.writeFileSync(path.join(OUT, name + '.ani'), buf);
  console.log(name.padEnd(24), 'frame=' + String(one.length).padStart(7), ' total=' + String(buf.length).padStart(8));
}
