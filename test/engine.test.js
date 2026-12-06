/**
 * engine.test.js —— 引擎纯函数验收（Node，无浏览器）
 *
 *   node test/engine.test.js
 *
 * 覆盖：缩放（预乘 alpha）、背景分类、图片限制、显著性、抠图（纯色/复杂/透明/空洞）、
 * 风格化（描边/阴影/单色/像素化）、热点、.cur/.ani/主题 zip 的结构。
 */
'use strict';

const P = require('../src/engine/pixmap.js');
const A = require('../src/engine/analyze.js');
const SAL = require('../src/engine/saliency.js');
const SEG = require('../src/engine/segment.js');
const ST = require('../src/engine/stylize.js');
const HS = require('../src/engine/hotspot.js');
const THEME = require('../src/engine/theme.js');
const SLOTS = require('../src/engine/slots.js');
const F = require('../src/cur.js');
const PNG = require('../src/engine/png.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

/* ------------------------------------------------------------ 造图工具 */

function canvas(w, h, fill) {
  const p = P.create(w, h);
  if (fill) for (let i = 0; i < w * h; i++) {
    p.data[i * 4] = fill[0]; p.data[i * 4 + 1] = fill[1];
    p.data[i * 4 + 2] = fill[2]; p.data[i * 4 + 3] = fill[3] == null ? 255 : fill[3];
  }
  return p;
}

function circle(p, cx, cy, r, color, alpha) {
  for (let y = 0; y < p.h; y++) {
    for (let x = 0; x < p.w; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const o = (y * p.w + x) * 4;
      p.data[o] = color[0]; p.data[o + 1] = color[1]; p.data[o + 2] = color[2];
      p.data[o + 3] = alpha == null ? 255 : alpha;
    }
  }
  return p;
}

function rect(p, x0, y0, w0, h0, color) {
  for (let y = y0; y < y0 + h0; y++) {
    for (let x = x0; x < x0 + w0; x++) {
      const o = (y * p.w + x) * 4;
      p.data[o] = color[0]; p.data[o + 1] = color[1]; p.data[o + 2] = color[2]; p.data[o + 3] = 255;
    }
  }
  return p;
}

function px(p, x, y) {
  const o = (y * p.w + x) * 4;
  return [p.data[o], p.data[o + 1], p.data[o + 2], p.data[o + 3]];
}

/* ------------------------------------------------------------ 1. 缩放 */

(() => {
  const src = canvas(4, 4, [0, 0, 0, 0]);
  rect(src, 0, 0, 2, 2, [255, 0, 0]);
  const small = P.resize(src, 2, 2);
  const c = px(small, 0, 0);
  check('缩放：透明区缩小时不发黑（预乘 alpha）', c[0] > 240 && c[1] < 20 && c[2] < 20 && c[3] > 240,
    'rgba=' + c.join(','));
  const white = canvas(10, 10, [255, 255, 255]);
  const w2 = P.resize(white, 5, 5);
  const wc = px(w2, 2, 2);
  check('缩放：纯色缩放后仍是纯色', wc[0] === 255 && wc[1] === 255 && wc[2] === 255 && wc[3] === 255);
  const up = P.resize(white, 20, 20);
  check('缩放：放大用双线性且不越界', up.w === 20 && px(up, 19, 19)[3] === 255);
})();

/* -------------------------------------------------------- 2. 背景分类 */

(() => {
  const solid = canvas(64, 64, [255, 255, 255]);
  circle(solid, 32, 32, 14, [220, 40, 40]);
  const a1 = A.analyze(solid);
  check('分类：白底 + 红圆 → solid', a1.background.kind === 'solid', 'kind=' + a1.background.kind);
  check('分类：底色识别为白', a1.background.color[0] > 245 && a1.background.color[1] > 245,
    'color=' + a1.background.color.join(','));
  check('分类：ok=true', a1.ok === true);

  const trans = canvas(64, 64, [0, 0, 0, 0]);
  circle(trans, 32, 32, 16, [30, 120, 220]);
  const a2 = A.analyze(trans);
  check('分类：透明底 → transparent', a2.background.kind === 'transparent',
    'kind=' + a2.background.kind + ' alphaRatio=' + a2.background.alphaRatio.toFixed(2));

  const tiny = canvas(16, 16, [255, 255, 255]);
  const a3 = A.analyze(tiny);
  check('限制：16×16 报 too-small 错误', a3.ok === false &&
    a3.issues.some(i => i.code === 'too-small'));

  // 平滑渐变底：整体色差大，但沿边缘相邻像素几乎不跳变 → 应该判成 gradient 而不是 complex
  const grad = canvas(64, 64, [0, 0, 0]);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const o = (y * 64 + x) * 4;
      const t = y / 63;
      grad.data[o] = Math.round(90 + 100 * t);
      grad.data[o + 1] = Math.round(160 + 50 * t);
      grad.data[o + 2] = Math.round(230 - 40 * t);
      grad.data[o + 3] = 255;
    }
  }
  circle(grad, 32, 32, 14, [255, 255, 255]);
  const a4 = A.analyze(grad);
  check('分类：平滑渐变 → gradient', a4.background.kind === 'gradient',
    'kind=' + a4.background.kind + ' localDiff=' + a4.background.localDiff.toFixed(1));
})();

/* ------------------------------------------------------------ 3. 显著性 */

(() => {
  const p = canvas(64, 64, [128, 128, 128]);
  // 右上角一块高对比色块
  rect(p, 40, 8, 16, 16, [250, 30, 30]);
  const sal = SAL.saliencyMap(p);
  const box = SAL.subjectBox(sal, 64, 64, 0.8);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const inBlob = cx >= 38 && cx <= 58 && cy >= 6 && cy <= 26;
  check('显著性：主体框落在那块红上', inBlob, 'box=' + JSON.stringify(box));
  const focal = SAL.focalPoint(sal, 64, { x: 40, y: 8, w: 16, h: 16 });
  check('显著性：焦点在色块内', focal.u > 0.1 && focal.u < 0.9 && focal.v > 0.1 && focal.v < 0.9,
    'focal=' + focal.u.toFixed(2) + ',' + focal.v.toFixed(2));
})();

/* ------------------------------------------------------------ 4. 抠图 */

(() => {
  const solid = canvas(64, 64, [255, 255, 255]);
  circle(solid, 32, 32, 16, [200, 30, 30]);
  const m1 = SEG.buildMask(solid, { kind: 'solid', color: [255, 255, 255], tol: 30 });
  check('抠图：圆形中心保留', m1.mask[32 * 64 + 32] > 200, 'v=' + m1.mask[32 * 64 + 32]);
  check('抠图：四角被去掉', m1.mask[0] === 0 && m1.mask[63] === 0);
  const box1 = m1.box;  // buildMask 返回羽化前的硬蒙版包围盒
  check('抠图：包围盒≈圆的外接框', Math.abs(box1.w - 32) <= 2 && Math.abs(box1.h - 32) <= 2,
    'box=' + box1.x + ',' + box1.y + ' ' + box1.w + '×' + box1.h);

  // 甜甜圈：中间的白洞必须被填回主体
  const donut = canvas(64, 64, [255, 255, 255]);
  circle(donut, 32, 32, 20, [40, 160, 60]);
  circle(donut, 32, 32, 8, [255, 255, 255]);
  const m2 = SEG.buildMask(donut, { kind: 'solid', color: [255, 255, 255], tol: 24 });
  check('抠图：被包住的白洞不会被挖掉（填洞）', m2.mask[32 * 64 + 32] > 200,
    'center=' + m2.mask[32 * 64 + 32]);

  // 透明底：直接用 alpha
  const alphaImg = canvas(64, 64, [0, 0, 0, 0]);
  circle(alphaImg, 20, 20, 10, [10, 200, 200]);
  const m3 = SEG.buildMask(alphaImg, { kind: 'transparent' });
  check('抠图：透明图按 alpha 取主体', m3.mask[20 * 64 + 20] > 200 && m3.mask[50 * 64 + 50] === 0);

  // 复杂背景：噪点底 + 实心方块
  const noisy = canvas(64, 64, [0, 0, 0]);
  for (let i = 0; i < 64 * 64; i++) {
    const o = i * 4;
    const v = 60 + ((i * 37) % 120);
    noisy.data[o] = v; noisy.data[o + 1] = (v * 2) % 255; noisy.data[o + 2] = (v * 3) % 255;
  }
  rect(noisy, 22, 22, 20, 20, [255, 240, 0]);
  const m4 = SEG.buildMask(noisy, { kind: 'complex', tol: 26 });
  check('抠图：复杂背景里保住实心块', m4.mask[32 * 64 + 32] > 200, 'v=' + m4.mask[32 * 64 + 32]);
  const noisyCorner = m4.mask[2 * 64 + 2];
  check('抠图：复杂背景边缘被清掉', noisyCorner < 60, 'corner=' + noisyCorner);
})();

/* ------------------------------------------------------------ 5. 风格 */

(() => {
  const img = canvas(64, 64, [255, 255, 255]);
  circle(img, 32, 32, 16, [200, 40, 40]);
  const mask = SEG.buildMask(img, { kind: 'solid', color: [255, 255, 255], tol: 30 }).mask;

  const flat = ST.render({ pixmap: img, mask: mask }, ST.preset('flat'));
  check('风格：母版是 512×512', flat.pixmap.w === 512 && flat.pixmap.h === 512);
  const mid = px(flat.pixmap, 256, 256);
  check('风格：主体颜色保留', mid[0] > 120 && mid[3] > 200, 'rgba=' + mid.join(','));

  // 描边：主体外一圈应出现不透明像素
  const noOutline = ST.preset('flat');
  noOutline.outline.on = false;
  noOutline.shadow.on = false;
  const plain = ST.render({ pixmap: img, mask: mask }, noOutline);
  const withOutline = ST.render({ pixmap: img, mask: mask }, ST.preset('flat'));
  let plainCount = 0, outlineCount = 0;
  for (let i = 0; i < 512 * 512; i++) {
    if (plain.pixmap.data[i * 4 + 3] > 16) plainCount++;
    if (withOutline.pixmap.data[i * 4 + 3] > 16) outlineCount++;
  }
  check('风格：描边/阴影让不透明面积变大', outlineCount > plainCount * 1.02,
    plainCount + ' → ' + outlineCount);

  const monoStyle = ST.preset('line');
  const mono = ST.render({ pixmap: img, mask: mask }, monoStyle);
  const mpx = px(mono.pixmap, 256, 256);
  check('风格：单色化后 R≈G≈B', Math.abs(mpx[0] - mpx[1]) < 26 && Math.abs(mpx[1] - mpx[2]) < 26,
    'rgba=' + mpx.join(','));

  const pixStyle = ST.preset('pixel');
  const pix = ST.render({ pixmap: img, mask: mask }, pixStyle);
  const a = px(pix.pixmap, 200, 256), b = px(pix.pixmap, 201, 256);
  check('风格：像素化后相邻像素同色', a[0] === b[0] && a[1] === b[1], a.join(',') + ' vs ' + b.join(','));
check('新增贴纸/卡通预设', !!ST.PRESETS.sticker && !!ST.PRESETS.cartoon);
check('贴纸预设描边更粗', ST.preset('sticker').outline.width > ST.preset('flat').outline.width);
})();

/* ------------------------------------------------------------ 6. 热点 */

(() => {
  // 左上尖的箭头形状
  const p = canvas(64, 64, [0, 0, 0, 0]);
  for (let y = 8; y < 40; y++) {
    const w = Math.min(20, y - 7);
    rect(p, 8, y, w, 1, [30, 30, 30]);
  }
  const mask = P.alphaMask(p, 8);
  const hs = HS.autoHotspot(mask, 64, 64, 'tip-topleft');
  const box = P.bbox(mask, 64, 64, 96);
  const absX = box.x + hs.u * box.w, absY = box.y + hs.v * box.h;
  check('热点：箭头落在左上尖端', absX < box.x + box.w * 0.25 && absY < box.y + box.h * 0.25,
    'abs=' + absX.toFixed(1) + ',' + absY.toFixed(1) + ' box=' + box.x + ',' + box.y);
  const center = HS.autoHotspot(mask, 64, 64, 'center');
  check('热点：中心策略返回 0.5', Math.abs(center.u - 0.5) < 0.01 && Math.abs(center.v - 0.5) < 0.01);
  const scaled = HS.scaleHotspot({ x: 256, y: 128 }, 512, 32);
  check('热点：换算到 32px 正确', scaled.x === 16 && scaled.y === 8, scaled.x + ',' + scaled.y);
})();

/* ---------------------------------------------- 6.5 云端返回的解析 */

(() => {
  const AI = require('../src/engine/ai.js');

  check('AI: 解析 ```json 包裹',
    (AI.extractJson('```json\n{"a":1}\n```') || {}).a === 1);
  check('AI: 解析前后有废话',
    (AI.extractJson('好的，结果如下：{"a":2} 以上') || {}).a === 2);
  check('AI: 非 JSON 返回 null', AI.extractJson('完全不是 json') === null);

  const norm = AI.normalize({
    style: 'pixel', subject: { x: -1, y: 0.5, w: 2, h: 0.4 },
    hotspot: { u: 2, v: -1 }, palette: ['#fff'], notes: 'x'
  });
  check('AI: 归一化把越界值夹回 0..1',
    norm.subject.x === 0 && norm.subject.w === 1 && norm.hotspot.u === 1 && norm.hotspot.v === 0,
    JSON.stringify(norm.subject) + ' / ' + JSON.stringify(norm.hotspot));
  check('AI: 未知风格退回 flat', AI.normalize({ style: '奇怪的风格' }).style === 'flat');
  check('AI: 默认不启用、不需要 key',
    AI.DEFAULTS.enabled === false && AI.DEFAULTS.apiKey === '');
})();

/* --------------------------------------------------- 7. 光标与主题打包 */

(async () => {
  const img = canvas(96, 96, [255, 255, 255]);
  circle(img, 48, 48, 30, [240, 170, 40]);
  const mask = SEG.buildMask(img, { kind: 'solid', color: [255, 255, 255], tol: 30 }).mask;
  const rendered = ST.render({ pixmap: img, mask: mask }, ST.preset('flat'));
  const hotspot = { x: Math.round(rendered.meta.dx + 0.2 * rendered.meta.dw),
                    y: Math.round(rendered.meta.dy + 0.1 * rendered.meta.dh) };

  const curBytes = await THEME.buildEntries(rendered.pixmap, hotspot, {
    encodePng: (p) => PNG.encode(p)
  });
  const dv = new DataView(curBytes.buffer, curBytes.byteOffset, curBytes.byteLength);
  check('.cur 类型=2', dv.getUint16(2, true) === 2);
  check('.cur 档位=7', dv.getUint16(4, true) === 7, 'count=' + dv.getUint16(4, true));
  const sizes = [];
  let pngEntry = null, 大 = null;
  for (let i = 0; i < 7; i++) {
    const d = 6 + 16 * i;
    const w = curBytes[d] === 0 ? 256 : curBytes[d];
    sizes.push(w);
    const off = dv.getUint32(d + 12, true);
    if (curBytes[off] === 0x89 && pngEntry == null) pngEntry = w;
    if (w === 256) 大 = { off: off, hx: dv.getUint16(d + 4, true), hy: dv.getUint16(d + 6, true) };
  }
  check('.cur 尺寸 32..256 齐全', sizes.join(',') === '32,48,64,96,128,192,256', sizes.join(','));
  check('.cur 大尺寸用 PNG 条目', pngEntry === 128, '首个 PNG 档=' + pngEntry);
  check('.cur 热点在范围内', 大.hx >= 0 && 大.hx < 256 && 大.hy >= 0 && 大.hy < 256,
    'hotspot=' + 大.hx + ',' + 大.hy);

  // 三帧动画
  const frames = [];
  for (let f = 0; f < 3; f++) {
    const img2 = canvas(96, 96, [255, 255, 255]);
    circle(img2, 48, 48 + f * 4, 26, [240, 170, 40]);
    const m2 = SEG.buildMask(img2, { kind: 'solid', color: [255, 255, 255], tol: 30 }).mask;
    const r2 = ST.render({ pixmap: img2, mask: m2 }, ST.preset('flat'));
    frames.push(await THEME.buildEntries(r2.pixmap, hotspot, {
      sizes: THEME.SIZES_ANIM, pngFrom: THEME.PNG_FROM_ANIM, encodePng: (p) => PNG.encode(p)
    }));
  }
  const ani = THEME.buildAni(frames, { fps: 8, name: 'test' });
  const magic = String.fromCharCode(ani[0], ani[1], ani[2], ani[3], ani[8], ani[9], ani[10], ani[11]);
  check('.ani 是 RIFF/ACON', magic === 'RIFFACON', magic);
  const ad = new DataView(ani.buffer, ani.byteOffset, ani.byteLength);
  let pos = 12, nFrames = -1;
  while (pos + 8 <= ani.length) {
    const id = String.fromCharCode(ani[pos], ani[pos + 1], ani[pos + 2], ani[pos + 3]);
    const sz = ad.getUint32(pos + 4, true);
    if (id === 'anih') { nFrames = ad.getUint32(pos + 12, true); break; }
    pos += 8 + sz + (sz & 1);
  }
  check('.ani 帧数=3', nFrames === 3, 'nFrames=' + nFrames);
  check('.ani 体积 < 1MB', ani.length < 1024 * 1024, (ani.length / 1024).toFixed(1) + ' KB');

  // 主题 zip：只绑 2 个槽位，验证部分安装
  const zip = await THEME.buildThemeZip('测试主题', [
    { id: 'Arrow', frames: [rendered.pixmap], hotspot: hotspot, fps: 8 },
    { id: 'Hand', frames: [rendered.pixmap], hotspot: hotspot, fps: 8 }
  ], { encodePng: (p) => PNG.encode(p) });

  const names = zipNames(zip.bytes);
  const need = ['Cursors/Arrow.cur', 'Cursors/Hand.cur', 'scheme.json', 'install.ps1', 'install.inf', '安装.cmd', '卸载.cmd'];
  check('zip 含全部必要文件', need.every(n => names.indexOf(n) >= 0), names.join(' | '));
  check('zip 是 PK 头', zip.bytes[0] === 0x50 && zip.bytes[1] === 0x4b);

  const text = (name) => {
    const f = zip.files.find(x => x.name === name);
    return Buffer.from(f.data).toString('utf8');
  };
  const inf = text('install.inf');
  check('install.inf 注册了方案', inf.indexOf('Control Panel\\Cursors\\Schemes') >= 0 && inf.indexOf('测试主题') >= 0);
  const ps1 = text('install.ps1');
  check('install.ps1 用 (default) 写默认值', ps1.indexOf("'(default)'") >= 0);
  check('install.ps1 槽位顺序是 17 个', ps1.indexOf("'SizeNWSE'") > 0 && ps1.indexOf("'Person'") > 0);
  const scheme = JSON.parse(text('scheme.json'));
  check('scheme.json 只含已绑定槽位', Object.keys(scheme.slots).length === 2, JSON.stringify(scheme.slots));

  // ---- 全身检测（figure.js）
  const F = require('../src/engine/figure.js');
  const mk = (w, h, fn) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fn(x, y)) m[y * w + x] = 255; return m; };

  const fullW = 120, fullH = 320;
  const fullMask = mk(fullW, fullH, (x, y) => {
    if (y < 80) return Math.hypot(x - 60, y - 40) < 34;
    if (y < 230) return Math.abs(x - 60) < 34;
    return (Math.abs(x - 44) < 13 || Math.abs(x - 76) < 13) && y < 318;
  });
  const full = F.checkFullBody({ mask: fullMask, w: fullW, h: fullH, box: { x: 0, y: 0, w: fullW, h: fullH } });
  check('全身图判定为 ok', full.level === 'ok', JSON.stringify(full.metrics));

  const headW = 140, headH = 140;
  const headMask = mk(headW, headH, (x, y) => Math.hypot(x - 70, y - 70) < 62);
  const head = F.checkFullBody({ mask: headMask, w: headW, h: headH, box: { x: 0, y: 0, w: headW, h: headH } });
  check('头像被判为 warn', head.level === 'warn', JSON.stringify(head.metrics));

  const bustW = 200, bustH = 210;
  const bustMask = mk(bustW, bustH, (x, y) => (y < 100 ? Math.hypot(x - 100, y - 55) < 60 : Math.abs(x - 100) < 80));
  const bust = F.checkFullBody({ mask: bustMask, w: bustW, h: bustH, box: { x: 0, y: 0, w: bustW, h: bustH } });
  check('方图胸像被判为 warn', bust.level === 'warn', bust.level + ' ' + JSON.stringify(bust.metrics));

  console.log('\n----');
  console.log(fail ? '共 ' + fail + ' 项失败，' + pass + ' 项通过' : '全部通过（' + pass + ' 项）');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('FAIL 异常: ' + (e && e.stack || e));
  process.exit(2);
});

/** 极简 zip 目录读取：只为断言文件名 */
function zipNames(bytes) {
  const out = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i++) {
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    out.push(Buffer.from(bytes.subarray(off + 46, off + 46 + nameLen)).toString('utf8'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
