/*!
 * pixmap.js —— 位图基础操作（零依赖，浏览器 + Node 通用）
 *
 * 位图约定：{ w, h, data: Uint8ClampedArray }  RGBA，非预乘
 * 蒙版约定：Uint8Array(w*h)，0..255
 *
 * 缩放一律「面积平均 + 预乘 alpha」，否则透明边缘会发黑、白边会变灰。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else {
    root.CS = root.CS || {};
    root.CS.pixmap = mod;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function create(w, h) {
    return { w: w, h: h, data: new Uint8ClampedArray(w * h * 4) };
  }

  function clone(p) {
    return { w: p.w, h: p.h, data: new Uint8ClampedArray(p.data) };
  }

  function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

  /* ------------------------------------------------------------ 缩放 */

  function sampleBilinear(p, x, y, out) {
    var x0 = Math.floor(x), y0 = Math.floor(y);
    var fx = x - x0, fy = y - y0;
    var x1 = Math.min(p.w - 1, x0 + 1), y1 = Math.min(p.h - 1, y0 + 1);
    var d = p.data;
    var i00 = (clamp(y0, 0, p.h - 1) * p.w + clamp(x0, 0, p.w - 1)) * 4;
    var i10 = (clamp(y0, 0, p.h - 1) * p.w + x1) * 4;
    var i01 = (y1 * p.w + clamp(x0, 0, p.w - 1)) * 4;
    var i11 = (y1 * p.w + x1) * 4;
    for (var c = 0; c < 4; c++) {
      var top = d[i00 + c] * (1 - fx) + d[i10 + c] * fx;
      var bot = d[i01 + c] * (1 - fx) + d[i11 + c] * fx;
      out[c] = top * (1 - fy) + bot * fy;
    }
  }

  /**
   * 缩小用面积平均（先乘 alpha 再平均，避免透明像素把颜色拖黑），
   * 放大用双线性。两者都返回新的 pixmap。
   */
  function resize(src, dw, dh) {
    dw = Math.max(1, Math.round(dw));
    dh = Math.max(1, Math.round(dh));
    if (dw === src.w && dh === src.h) return clone(src);

    var dst = create(dw, dh);
    var out = new Float32Array(4);

    if (dw >= src.w || dh >= src.h) {
      for (var y = 0; y < dh; y++) {
        var sy = dh === 1 ? 0 : (y + 0.5) * src.h / dh - 0.5;
        for (var x = 0; x < dw; x++) {
          var sx = dw === 1 ? 0 : (x + 0.5) * src.w / dw - 0.5;
          sampleBilinear(src, clamp(sx, 0, src.w - 1), clamp(sy, 0, src.h - 1), out);
          var o = (y * dw + x) * 4;
          dst.data[o] = out[0]; dst.data[o + 1] = out[1];
          dst.data[o + 2] = out[2]; dst.data[o + 3] = out[3];
        }
      }
      return dst;
    }

    var sxScale = src.w / dw, syScale = src.h / dh;
    for (var dy = 0; dy < dh; dy++) {
      var y0 = dy * syScale, y1 = y0 + syScale;
      for (var dx = 0; dx < dw; dx++) {
        var x0 = dx * sxScale, x1 = x0 + sxScale;
        var aSum = 0, rSum = 0, gSum = 0, bSum = 0, wSum = 0;
        for (var yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
          var wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
          if (wy <= 0) continue;
          for (var xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
            var wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
            if (wx <= 0) continue;
            var weight = wx * wy;
            var si = (yy * src.w + xx) * 4;
            var a = src.data[si + 3] / 255;
            aSum += a * weight;
            rSum += src.data[si] * a * weight;
            gSum += src.data[si + 1] * a * weight;
            bSum += src.data[si + 2] * a * weight;
            wSum += weight;
          }
        }
        var oi = (dy * dw + dx) * 4;
        if (aSum <= 1e-6) {
          dst.data[oi] = 0; dst.data[oi + 1] = 0;
          dst.data[oi + 2] = 0; dst.data[oi + 3] = 0;
        } else {
          dst.data[oi] = clamp(rSum / aSum, 0, 255);
          dst.data[oi + 1] = clamp(gSum / aSum, 0, 255);
          dst.data[oi + 2] = clamp(bSum / aSum, 0, 255);
          dst.data[oi + 3] = clamp(aSum / wSum * 255, 0, 255);
        }
      }
    }
    return dst;
  }

  /* ------------------------------------------------------------ 蒙版 */

  function alphaMask(p, threshold) {
    var thr = threshold == null ? 8 : threshold;
    var m = new Uint8Array(p.w * p.h);
    for (var i = 0; i < m.length; i++) m[i] = p.data[i * 4 + 3] >= thr ? 255 : 0;
    return m;
  }

  function bbox(mask, w, h, threshold) {
    var thr = threshold == null ? 8 : threshold;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      var row = y * w;
      for (var x = 0; x < w; x++) {
        if (mask[row + x] >= thr) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return { x: 0, y: 0, w: w, h: h, empty: true };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, empty: false };
  }

  function crop(p, box) {
    var x = clamp(box.x, 0, p.w - 1), y = clamp(box.y, 0, p.h - 1);
    var w = clamp(box.w, 1, p.w - x), h = clamp(box.h, 1, p.h - y);
    var out = create(w, h);
    for (var yy = 0; yy < h; yy++) {
      var srcRow = ((y + yy) * p.w + x) * 4;
      var dstRow = yy * w * 4;
      out.data.set(p.data.subarray(srcRow, srcRow + w * 4), dstRow);
    }
    return out;
  }

  /** 可分离盒式模糊，重复 3 次近似高斯。输入/输出都是 Float32Array。 */
  function blurMask(mask, w, h, radius) {
    var r = Math.max(0, Math.round(radius));
    var src = Float32Array.from(mask);
    if (!r) return src;
    var tmp = new Float32Array(w * h);
    var passes = 3;
    var norm = 1 / (2 * r + 1);
    for (var pass = 0; pass < passes; pass++) {
      for (var y = 0; y < h; y++) {
        var row = y * w, acc = 0;
        for (var x = -r; x <= r; x++) acc += src[row + clamp(x, 0, w - 1)];
        for (var x2 = 0; x2 < w; x2++) {
          tmp[row + x2] = acc * norm;
          acc += src[row + clamp(x2 + r + 1, 0, w - 1)] - src[row + clamp(x2 - r, 0, w - 1)];
        }
      }
      for (var x3 = 0; x3 < w; x3++) {
        var acc2 = 0;
        for (var y2 = -r; y2 <= r; y2++) acc2 += tmp[clamp(y2, 0, h - 1) * w + x3];
        for (var y3 = 0; y3 < h; y3++) {
          src[y3 * w + x3] = acc2 * norm;
          acc2 += tmp[clamp(y3 + r + 1, 0, h - 1) * w + x3] - tmp[clamp(y3 - r, 0, h - 1) * w + x3];
        }
      }
    }
    return src;
  }

  /** 形态学膨胀（可分离最大值滤波），用于描边和形态学闭运算。 */
  function dilate(mask, w, h, radius) {
    var r = Math.max(0, Math.round(radius));
    var src = Uint8Array.from(mask);
    if (!r) return src;
    var tmp = new Uint8Array(w * h);
    for (var y = 0; y < h; y++) {
      var row = y * w;
      for (var x = 0; x < w; x++) {
        var best = 0;
        for (var dx = -r; dx <= r; dx++) {
          var v = src[row + clamp(x + dx, 0, w - 1)];
          if (v > best) best = v;
        }
        tmp[row + x] = best;
      }
    }
    for (var x2 = 0; x2 < w; x2++) {
      for (var y2 = 0; y2 < h; y2++) {
        var best2 = 0;
        for (var dy = -r; dy <= r; dy++) {
          var v2 = tmp[clamp(y2 + dy, 0, h - 1) * w + x2];
          if (v2 > best2) best2 = v2;
        }
        src[y2 * w + x2] = best2;
      }
    }
    return src;
  }

  function erode(mask, w, h, radius) {
    var inv = new Uint8Array(w * h);
    for (var i = 0; i < inv.length; i++) inv[i] = 255 - mask[i];
    var d = dilate(inv, w, h, radius);
    for (var j = 0; j < d.length; j++) d[j] = 255 - d[j];
    return d;
  }

  /* ------------------------------------------------------------ 合成 */

  /** 把 src 以左上角 (dx,dy) 叠加到 dst（source-over，非预乘）。 */
  function composite(dst, src, dx, dy, opacity) {
    var op = opacity == null ? 1 : opacity;
    for (var y = 0; y < src.h; y++) {
      var ty = y + dy;
      if (ty < 0 || ty >= dst.h) continue;
      for (var x = 0; x < src.w; x++) {
        var tx = x + dx;
        if (tx < 0 || tx >= dst.w) continue;
        var si = (y * src.w + x) * 4;
        var sa = src.data[si + 3] / 255 * op;
        if (sa <= 0) continue;
        var di = (ty * dst.w + tx) * 4;
        var da = dst.data[di + 3] / 255;
        var outA = sa + da * (1 - sa);
        if (outA <= 0) continue;
        for (var c = 0; c < 3; c++) {
          dst.data[di + c] = (src.data[si + c] * sa + dst.data[di + c] * da * (1 - sa)) / outA;
        }
        dst.data[di + 3] = outA * 255;
      }
    }
    return dst;
  }

  /** 用蒙版给位图乘上 alpha（抠图落地）。 */
  function applyMask(p, mask, feather) {
    var out = clone(p);
    var m = feather ? blurMask(mask, p.w, p.h, feather) : mask;
    for (var i = 0; i < m.length; i++) {
      out.data[i * 4 + 3] = out.data[i * 4 + 3] * (m[i] / 255);
    }
    return out;
  }

  /* ------------------------------------------------------------ 统计 */

  function dominantColors(p, k) {
    var bins = {};
    var step = Math.max(1, Math.floor((p.w * p.h) / 4000));
    for (var i = 0; i < p.w * p.h; i += step) {
      var o = i * 4;
      if (p.data[o + 3] < 128) continue;
      var key = ((p.data[o] >> 4) << 8) | ((p.data[o + 1] >> 4) << 4) | (p.data[o + 2] >> 4);
      bins[key] = (bins[key] || 0) + 1;
    }
    var list = Object.keys(bins).map(function (k2) {
      var v = Number(k2);
      return {
        color: [((v >> 8) & 15) * 17, ((v >> 4) & 15) * 17, (v & 15) * 17],
        count: bins[k2]
      };
    }).sort(function (a, b) { return b.count - a.count; });
    return list.slice(0, k || 5);
  }

  function stats(p) {
    var n = 0, sum = 0, sum2 = 0, opaque = 0;
    for (var i = 0; i < p.w * p.h; i++) {
      var o = i * 4;
      if (p.data[o + 3] < 8) continue;
      opaque++;
      var l = luma(p.data[o], p.data[o + 1], p.data[o + 2]);
      sum += l; sum2 += l * l; n++;
    }
    if (!n) return { mean: 0, std: 0, opaqueRatio: 0 };
    var mean = sum / n;
    return {
      mean: mean,
      std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
      opaqueRatio: opaque / (p.w * p.h)
    };
  }

  /** Laplacian 方差的归一化版本，用来判断图片是不是很糊。 */
  function sharpness(p) {
    var d = p.data, w = p.w, h = p.h;
    var sum = 0, sum2 = 0, n = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var i = (y * w + x) * 4;
        if (d[i + 3] < 8) continue;
        var c = luma(d[i], d[i + 1], d[i + 2]);
        var l = luma(d[i - 4], d[i - 3], d[i - 2]);
        var r = luma(d[i + 4], d[i + 5], d[i + 6]);
        var u = luma(d[i - w * 4], d[i - w * 4 + 1], d[i - w * 4 + 2]);
        var b = luma(d[i + w * 4], d[i + w * 4 + 1], d[i + w * 4 + 2]);
        var lap = (l + r + u + b) - 4 * c;
        sum += lap; sum2 += lap * lap; n++;
      }
    }
    if (!n) return 0;
    var mean = sum / n;
    return Math.sqrt(Math.max(0, sum2 / n - mean * mean)) / 64;
  }

  /** 圆角矩形填充，给「底板」样式用。 */
  function fillRoundRect(p, x, y, w, h, radius, color, alpha) {
    var r = Math.min(radius, Math.min(w, h) / 2);
    var a = alpha == null ? 1 : alpha;
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        var dx = 0, dy = 0;
        if (xx < r && yy < r) { dx = r - xx; dy = r - yy; }
        else if (xx >= w - r && yy < r) { dx = xx - (w - r - 1); dy = r - yy; }
        else if (xx < r && yy >= h - r) { dx = r - xx; dy = yy - (h - r - 1); }
        else if (xx >= w - r && yy >= h - r) { dx = xx - (w - r - 1); dy = yy - (h - r - 1); }
        if (dx || dy) {
          if (dx * dx + dy * dy > r * r) continue;
        }
        var tx = x + xx, ty = y + yy;
        if (tx < 0 || ty < 0 || tx >= p.w || ty >= p.h) continue;
        var i = (ty * p.w + tx) * 4;
        var na = a;
        var da = p.data[i + 3] / 255;
        var outA = na + da * (1 - na);
        p.data[i] = (color[0] * na + p.data[i] * da * (1 - na)) / outA;
        p.data[i + 1] = (color[1] * na + p.data[i + 1] * da * (1 - na)) / outA;
        p.data[i + 2] = (color[2] * na + p.data[i + 2] * da * (1 - na)) / outA;
        p.data[i + 3] = outA * 255;
      }
    }
    return p;
  }

  return {
    clamp: clamp,
    create: create,
    clone: clone,
    luma: luma,
    resize: resize,
    alphaMask: alphaMask,
    bbox: bbox,
    crop: crop,
    blurMask: blurMask,
    dilate: dilate,
    erode: erode,
    composite: composite,
    applyMask: applyMask,
    dominantColors: dominantColors,
    stats: stats,
    sharpness: sharpness,
    fillRoundRect: fillRoundRect
  };
});
