/*!
 * stylize.js —— 把主体渲染成 512 母版：描边、阴影、圆角底板、单色、像素化
 *
 * 全部是纯像素运算（不碰 canvas），所以 Node 里能直接测，产物也可以逐像素断言。
 * 母版固定 512×512，导出时再按 32/48/64/96/128/192/256 面积平均缩小。
 */
(function (root, factory) {
  var mod = factory(root.CS ? root.CS.pixmap : null);
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pixmap.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.stylize = mod;
  }
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  var MASTER = 512;

  var PRESETS = {
    flat: {
      label: '扁平',
      fill: 0.82,
      outline: { on: true, width: 3, color: [255, 255, 255] },
      shadow: { on: true, dx: 0, dy: 1, blur: 2, alpha: 0.24 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    },
    photo: {
      label: '照片',
      fill: 0.86,
      outline: { on: false, width: 2, color: [255, 255, 255] },
      shadow: { on: true, dx: 0, dy: 2, blur: 2, alpha: 0.3 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    },
    pixel: {
      label: '像素',
      fill: 0.86,
      outline: { on: true, width: 2, color: [24, 24, 32] },
      shadow: { on: false, dx: 0, dy: 0, blur: 0, alpha: 0 },
      plate: { on: false, radius: 0.18, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 8
    },
    line: {
      label: '线稿',
      fill: 0.88,
      outline: { on: true, width: 4, color: [255, 255, 255] },
      shadow: { on: false, dx: 0, dy: 0, blur: 0, alpha: 0 },
      plate: { on: true, radius: 0.24, color: [255, 255, 255], alpha: 0.92 },
      mono: { on: true, color: [28, 28, 34] },
    },
    sticker: {
      label: '贴纸',
      fill: 0.94,
      outline: { on: true, width: 6, color: [255, 255, 255] },
      shadow: { on: true, dx: 0, dy: 3, blur: 5, alpha: 0.35 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    },
    cartoon: {
      label: '卡通',
      fill: 0.90,
      outline: { on: true, width: 4, color: [22, 22, 30] },
      shadow: { on: true, dx: 0, dy: 2, blur: 3, alpha: 0.30 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    }
  };

  function cloneStyle(style) {
    return JSON.parse(JSON.stringify(style));
  }

  function preset(name) {
    var base = PRESETS[name] || PRESETS.flat;
    return cloneStyle(base);
  }

  /** 按块取平均再整块填色，得到硬边像素风。 */
  function pixelate(p, block) {
    if (!block || block < 2) return p;
    var w = p.w, h = p.h;
    var out = P.create(w, h);
    for (var by = 0; by < h; by += block) {
      for (var bx = 0; bx < w; bx += block) {
        var r = 0, g = 0, b = 0, a = 0, n = 0;
        var maxY = Math.min(h, by + block), maxX = Math.min(w, bx + block);
        for (var y = by; y < maxY; y++) {
          for (var x = bx; x < maxX; x++) {
            var o = (y * w + x) * 4;
            var al = p.data[o + 3] / 255;
            r += p.data[o] * al; g += p.data[o + 1] * al; b += p.data[o + 2] * al;
            a += al; n++;
          }
        }
        if (!n) continue;
        var avgA = a / n;
        var cr = avgA > 1e-4 ? r / a : 0;
        var cg = avgA > 1e-4 ? g / a : 0;
        var cb = avgA > 1e-4 ? b / a : 0;
        for (var yy = by; yy < maxY; yy++) {
          for (var xx = bx; xx < maxX; xx++) {
            var oo = (yy * w + xx) * 4;
            out.data[oo] = cr; out.data[oo + 1] = cg; out.data[oo + 2] = cb;
            out.data[oo + 3] = avgA * 255;
          }
        }
      }
    }
    return out;
  }

  /** 单色化：保留 alpha，颜色统一成 (color)，明暗按原亮度轻微调制。 */
  function monochrome(p, color) {
    var out = P.clone(p);
    for (var i = 0; i < p.w * p.h; i++) {
      var o = i * 4;
      if (out.data[o + 3] < 4) continue;
      var l = P.luma(out.data[o], out.data[o + 1], out.data[o + 2]) / 255;
      var k = 0.35 + 0.65 * l;
      out.data[o] = color[0] * k;
      out.data[o + 1] = color[1] * k;
      out.data[o + 2] = color[2] * k;
    }
    return out;
  }

  /**
   * 主渲染。
   * subject: {pixmap, mask} —— 已抠好的主体（原图坐标）
   * style:   PRESETS 里的结构（可改字段）
   * 返回 { pixmap, meta: { dx, dy, dw, dh, master, subjectBox } }
   */
  function render(subject, style, options) {
    var opts = options || {};
    var master = opts.master || MASTER;
    var st = style;

    var box = P.bbox(subject.mask, subject.pixmap.w, subject.pixmap.h, 8);
    var src = P.clone(subject.pixmap);
    for (var i = 0; i < subject.mask.length; i++) src.data[i * 4 + 3] = src.data[i * 4 + 3] * (subject.mask[i] / 255);
    var cropped = P.crop(src, box);

    var fit = Math.max(box.w, box.h);
    var target = Math.max(1, Math.round(master * (st.fill == null ? 0.82 : st.fill)));
    var scale = target / Math.max(1, fit);
    var dw = Math.max(1, Math.round(box.w * scale));
    var dh = Math.max(1, Math.round(box.h * scale));

    var scaled = P.resize(cropped, dw, dh);
    if (st.pixel) scaled = pixelate(scaled, Math.round(st.pixel * dw / master) || st.pixel);
    if (st.mono && st.mono.on) scaled = monochrome(scaled, st.mono.color);

    var mask = P.alphaMask(scaled, 8);

    var out = P.create(master, master);
    var dx = Math.round((master - dw) / 2) + Math.round((opts.offsetX || 0) * master);
    var dy = Math.round((master - dh) / 2) + Math.round((opts.offsetY || 0) * master);

    // 1. 底板
    if (st.plate && st.plate.on) {
      var pad = Math.round(master * 0.05);
      var pw = Math.min(master, dw + pad * 2), ph = Math.min(master, dh + pad * 2);
      var radius = Math.round(Math.min(pw, ph) * (st.plate.radius == null ? 0.22 : st.plate.radius));
      if (opts.shadowUnderPlate) { /* 预留 */ }
      P.fillRoundRect(out,
        Math.round((master - pw) / 2), Math.round((master - ph) / 2),
        pw, ph, radius, st.plate.color, st.plate.alpha == null ? 1 : st.plate.alpha);
    }

    // 2. 投影（先画在主体下面）
    if (st.shadow && st.shadow.on) {
      var blurPx = Math.round(st.shadow.blur * master / 64) || 0;
      var softMask = blurPx ? P.blurMask(mask, dw, dh, blurPx) : Float32Array.from(mask);
      var shadowLayer = P.create(dw, dh);
      for (var s = 0; s < dw * dh; s++) {
        var so = s * 4;
        shadowLayer.data[so] = 0; shadowLayer.data[so + 1] = 0; shadowLayer.data[so + 2] = 0;
        shadowLayer.data[so + 3] = softMask[s] * (st.shadow.alpha == null ? 0.3 : st.shadow.alpha);
      }
      var sdx = Math.round(st.shadow.dx * master / 64) || 0;
      var sdy = Math.max(1, Math.round(st.shadow.dy * master / 64) || 0);
      P.composite(out, shadowLayer, dx + sdx, dy + sdy);
    }

    // 3. 描边：用「硬蒙版」膨胀后减去自身，得到一圈干净的边。
    //    不能用羽化后的软蒙版：半透明边缘会被描边色糊成一大片白/黑边。
    if (st.outline && st.outline.on && st.outline.width > 0) {
      var wid = Math.max(1, Math.round(st.outline.width * master / 64));
      var hardMask = new Uint8Array(dw * dh);
      for (var hm = 0; hm < dw * dh; hm++) hardMask[hm] = mask[hm] >= 128 ? 255 : 0;
      var dilated = P.dilate(hardMask, dw, dh, wid);
      var ring = P.create(dw, dh);
      var c = st.outline.color || [255, 255, 255];
      for (var r = 0; r < dw * dh; r++) {
        var edge = Math.max(0, dilated[r] - hardMask[r]);
        if (!edge) continue;
        var ro = r * 4;
        ring.data[ro] = c[0]; ring.data[ro + 1] = c[1]; ring.data[ro + 2] = c[2];
        ring.data[ro + 3] = edge;
      }
      P.composite(out, ring, dx, dy);
    }

    // 4. 主体
    P.composite(out, scaled, dx, dy);

    return {
      pixmap: out,
      meta: {
        master: master,
        dx: dx, dy: dy, dw: dw, dh: dh,
        subjectBox: box
      }
    };
  }

  return {
    MASTER: MASTER,
    PRESETS: PRESETS,
    preset: preset,
    render: render,
    pixelate: pixelate,
    monochrome: monochrome
  };
});
