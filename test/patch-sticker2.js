// patch-sticker2.js —— 用 alpha 膨胀+阈值做贴纸描边（抗锯齿、几何偏移）
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const fn = `function glyphSticker(glyphId, size) {
    // 1) 画深色符号
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    g.fillStyle = '#2b2b33';
    g.strokeStyle = '#2b2b33';
    g.lineWidth = Math.max(2, size * 0.02);
    CS.glyphs.draw(g, glyphId, size, 'fill');

    var src = g.getImageData(0, 0, size, size).data;
    var n = size * size;
    var mask = new Uint8Array(n);
    for (var i = 0; i < n; i++) mask[i] = src[i * 4 + 3];

    // 2) 模糊 alpha 后阈值化 = 近似几何膨胀（边缘带抗锯齿）
    var rimR = Math.max(3, Math.round(size * 0.05));
    var soft = P.blurMask(mask, size, size, Math.max(2, Math.round(rimR * 0.8)));
    var ring = new Uint8Array(n);
    for (var j = 0; j < n; j++) {
      var t = (soft[j] / 255 - 0.30) / 0.22;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      ring[j] = Math.round(255 * t);
    }

    // 3) 投影：把描边层再糊一点，垫在下面
    var sb = P.blurMask(ring, size, size, Math.max(2, Math.round(size * 0.025)));

    // 4) 合成：投影(黑) → 白边 → 深色本体
    var out = new Uint8ClampedArray(n * 4);
    for (var k = 0; k < n; k++) {
      var sh = (sb[k] / 255) * 0.38;
      var rg = ring[k] / 255;
      var mk = mask[k] / 255;
      var alpha = 1 - (1 - sh) * (1 - rg) * (1 - mk);
      var r = 0, gg = 0, b = 0;
      if (mk > 0.02) { r = 43; gg = 43; b = 51; }
      else if (rg > 0.02) { r = 255; gg = 255; b = 255; }
      out[k * 4] = r;
      out[k * 4 + 1] = gg;
      out[k * 4 + 2] = b;
      out[k * 4 + 3] = Math.round(alpha * 255);
    }
    return DRAW.toCanvas({ w: size, h: size, data: out });
  }`;

const m = s.match(/function glyphSticker\(glyphId, size\) \{[\s\S]*?\n  \}/);
if (!m) { console.log('!! 找不到 glyphSticker'); process.exit(1); }
s = s.replace(m[0], fn);

// 去掉 3 倍超采样（现在边缘由 mask 保证平滑，且 3 倍太慢）
s = s.replace(
  /    \/\/ 3 倍超采样再缩回，白边和符号边缘才不会有锯齿\r?\n\s*var sticker = glyphSticker\(glyphId, gs \* 3\);\r?\n\s*ctx\.drawImage\(sticker, 0, 0, gs \* 3, gs \* 3, gx, gy, gs, gs\);/,
  '    ctx.drawImage(glyphSticker(glyphId, gs), gx, gy);'
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched sticker2');
