/**
 * e2e-export.js —— 用引擎（不是手写字节）生成真实光标与主题包，供 Windows API 验收
 *
 *   node test/e2e-export.js
 *
 * 走的路径和浏览器里一模一样：agent.run → 抠图/风格/热点 → theme.buildEntries → .cur/.ani
 * 产物写到 test/out/v2/，随后 win-verify-v2.py 用 user32 真正载入一遍。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const P = require('../src/engine/pixmap.js');
const AG = require('../src/engine/agent.js');
const SEG = require('../src/engine/segment.js');
const THEME = require('../src/engine/theme.js');
const SLOTS = require('../src/engine/slots.js');
const PNG = require('../src/engine/png.js');

const OUT = path.join(__dirname, 'out', 'v2');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

/** 画一支箭头，带一点不对称，方便看出有没有镜像；phase 控制柄长变化（做动画用） */
function arrow(size, phase) {
  const p = P.create(size, size);
  for (let i = 0; i < size * size; i++) {
    p.data[i * 4] = 255; p.data[i * 4 + 1] = 255; p.data[i * 4 + 2] = 255; p.data[i * 4 + 3] = 255;
  }
  const s = size;
  const pts = [
    [0.18, 0.10], [0.18, 0.72], [0.35, 0.57], [0.47, 0.86],
    [0.58, 0.80], [0.46, 0.53], [0.68, 0.49]
  ];
  const poly = pts.map(([x, y]) => [x * s, (y + (phase || 0) * 0.06) * s]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (inside(poly, x + 0.5, y + 0.5)) {
        const o = (y * size + x) * 4;
        p.data[o] = 242; p.data[o + 1] = 161; p.data[o + 2] = 42; p.data[o + 3] = 255;
      }
    }
  }
  return p;
}

function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function runPipeline(pixmap, name, options) {
  return AG.run({ name: name, pixmap: pixmap }, options || {}, function () {});
}

(async () => {
  const base = arrow(320, 0);
  const result = await runPipeline(base, 'arrow.png', { slotId: 'Arrow' });
  const master = result.master;
  const hotspot = result.hotspot;

  // 1. 静态 .cur
  const cur = await THEME.buildEntries(master, hotspot, { encodePng: p => PNG.encode(p) });
  fs.writeFileSync(path.join(OUT, 'Arrow.cur'), cur);

  // 2. 三帧 .ani（箭头上下抖）
  const frames = [];
  for (let f = 0; f < 3; f++) {
    const r = await runPipeline(arrow(320, f - 1), 'frame' + f + '.png', { slotId: 'Wait' });
    frames.push(await THEME.buildEntries(r.master, r.hotspot, {
      sizes: THEME.SIZES_ANIM, pngFrom: THEME.PNG_FROM_ANIM, encodePng: p => PNG.encode(p)
    }));
  }
  const ani = THEME.buildAni(frames, { fps: 8, name: 'Cursor Studio E2E' });
  fs.writeFileSync(path.join(OUT, 'Wait.ani'), ani);

  // 3. 整套主题
  const items = [
    { id: 'Arrow', frames: [master], hotspot: hotspot, fps: 8 },
    { id: 'Hand', frames: [master], hotspot: hotspot, fps: 8 },
    { id: 'Wait', frames: [master, master, master], hotspot: hotspot, fps: 8 }
  ];
  const zip = await THEME.buildThemeZip('E2E 主题', items, { encodePng: p => PNG.encode(p) });
  fs.writeFileSync(path.join(OUT, 'theme-v2.zip'), zip.bytes);

  // 4. 把 zip 解开，供 PowerShell 检查安装脚本语法
  const themeDir = path.join(OUT, 'theme');
  fs.mkdirSync(themeDir, { recursive: true });
  zip.files.forEach(f => {
    const target = path.join(themeDir, f.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(f.data));
  });

  const summary = {
    curBytes: cur.length,
    curHotspot: { x: hotspot.x, y: hotspot.y },
    aniBytes: ani.length,
    zipBytes: zip.bytes.length,
    slots: SLOTS.SLOTS.length,
    preset: result.preset,
    background: result.analysis.background.kind,
    maskNotes: result.steps.find(s => s.id === 'segment').reason,
    subjectBox: result.box,
    zipFiles: zip.files.map(f => f.name)
  };
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  console.log('引擎产出的真实文件：');
  console.log('  Arrow.cur   ' + String(cur.length).padStart(8) + ' B  热点 ' + hotspot.x + ',' + hotspot.y +
    '  预设 ' + result.preset + '  背景 ' + summary.background);
  console.log('  Wait.ani    ' + String(ani.length).padStart(8) + ' B  3 帧');
  console.log('  theme-v2.zip ' + String(zip.bytes.length).padStart(7) + ' B  ' + zip.files.length + ' 个文件');
  console.log('  解包目录    ' + themeDir);
})().catch(e => {
  console.error('FAIL: ' + (e && e.stack || e));
  process.exit(1);
});
