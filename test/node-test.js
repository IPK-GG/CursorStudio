/**
 * Node 侧生成真实文件，交给 Windows API 做验收。
 *   node node-test.js
 * 产物在 test/out/，随后由 win-verify.py 用 LoadCursorFromFile 检查。
 */
const fs = require('fs');
const path = require('path');
const F = require('../src/cur.js');
const PNG = require('../src/engine/png.js');

const OUT = path.join(__dirname, 'out');
const PNGDIR = path.join(OUT, 'png');
fs.mkdirSync(PNGDIR, { recursive: true });

const SIZES = [32, 48, 64, 96, 128, 192, 256];
const ANI_SIZES = [32, 48, 64, 96, 128];

/** 画一支向上箭头（带一点不对称，方便肉眼确认没镜像） */
function makeArrow(size, phase = 0) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const cx = size / 2;
  const top = size * 0.06;
  const headBottom = size * 0.62;
  const stemW = size * 0.20;
  const baseY = size * (0.94 - phase * 0.12);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = false;
      if (y >= top && y <= headBottom) {
        const halfW = (y - top) / (headBottom - top) * (size * 0.42);
        inside = Math.abs(x - cx) <= halfW;
      }
      if (!inside && Math.abs(x - cx) <= stemW / 2 && y >= headBottom - 1 && y <= baseY) {
        inside = true;
      }
      const i = (y * size + x) * 4;
      if (inside) {
        rgba[i] = 240; rgba[i + 1] = 200; rgba[i + 2] = 60; rgba[i + 3] = 255;
      }
    }
  }
  return rgba;
}

function entry(size, hotspotRatioX, hotspotRatioY, usePng) {
  const hx = Math.round(size * hotspotRatioX);
  const hy = Math.round(size * hotspotRatioY);
  if (usePng) {
    // 直接在本进程里编码 PNG，不依赖 test/out/png（CI 上干净检出也能跑）
    const rgba = makeArrow(size);
    const png = PNG.encode({ w: size, h: size, data: rgba });
    return { w: size, h: size, hx, hy, data: new Uint8Array(png) };
  }
  return { w: size, h: size, hx, hy, data: F.buildDib(makeArrow(size), size, size) };
}

const results = [];

// 1) 全 DIB 的 .cur
{
  const entries = SIZES.map(s => entry(s, 0.25, 0.10, false));
  const buf = F.buildCur(entries);
  fs.writeFileSync(path.join(OUT, 'all-dib.cur'), buf);
  results.push(['all-dib.cur', buf.length, '7 档 DIB']);
}

// 2) 小尺寸 DIB + 大尺寸 PNG 的 .cur（Windows Vista+ 支持）
{
  const entries = SIZES.map(s => entry(s, 0.25, 0.10, s >= 128));
  const buf = F.buildCur(entries);
  fs.writeFileSync(path.join(OUT, 'mixed-png.cur'), buf);
  results.push(['mixed-png.cur', buf.length, '4 档 DIB + 3 档 PNG']);
}

// 3) 单尺寸 .cur（32px）
{
  const buf = F.buildCur([entry(32, 0.25, 0.10, false)]);
  fs.writeFileSync(path.join(OUT, 'single32.cur'), buf);
  results.push(['single32.cur', buf.length, '仅 32px']);
}

// 4) .ani 动画（8 帧，箭头上下动）
//    生产配置：≤64 用 DIB，≥96 用 PNG —— 单帧 DIB 一旦超过 ~132 KB，user32 就拒绝载入
{
  const frames = [];
  for (let f = 0; f < 8; f++) {
    const phase = Math.abs(Math.sin(f / 8 * Math.PI * 2));
    const entries = ANI_SIZES.map(s => {
      const hx = Math.round(s * 0.25), hy = Math.round(s * 0.10);
      if (s >= 96) {
        const png = PNG.encode({ w: s, h: s, data: makeArrow(s, phase) });
        return { w: s, h: s, hx, hy, data: new Uint8Array(png) };
      }
      return { w: s, h: s, hx, hy, data: F.buildDib(makeArrow(s, phase), s, s) };
    });
    frames.push(F.buildCur(entries));
  }
  const buf = F.buildAni(frames, { jiffy: 6, name: 'Cursor Studio Test', author: 'Cursor Studio' });
  fs.writeFileSync(path.join(OUT, 'spin.ani'), buf);
  results.push(['spin.ani', buf.length, `8 帧 × ${ANI_SIZES.length} 档（96+ 用 PNG）`]);
}

// 5) ZIP（含中文注释文件，验证 UTF-8 名与 CRC）
{
  const files = [
    { name: 'Cursors/Arrow.cur', data: fs.readFileSync(path.join(OUT, 'all-dib.cur')) },
    { name: 'scheme.json', data: new TextEncoder().encode(JSON.stringify({ Arrow: 'Arrow.cur' }, null, 2)) },
    { name: 'README.txt', data: new TextEncoder().encode('光标主题 —— 由 Cursor Studio 生成\n') }
  ];
  const buf = F.buildZip(files);
  fs.writeFileSync(path.join(OUT, 'theme.zip'), buf);
  results.push(['theme.zip', buf.length, `${files.length} 个文件`]);
}

console.log('生成的测试文件：');
results.forEach(([n, len, note]) => console.log(`  ${n.padEnd(18)} ${String(len).padStart(8)} B   ${note}`));
