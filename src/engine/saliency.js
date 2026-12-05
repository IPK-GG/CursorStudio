/*!
 * saliency.js —— 显著性 → 主体框 → 焦点
 *
 * 不追求论文级精度，只要做到：拿到一张任意照片，能找出「人眼第一眼看到的东西」在哪，
 * 从而自动裁切、自动定热点。做法是颜色离差 + 中心先验 + 边缘密度，三样加权。
 */
(function (root, factory) {
  var mod = factory(root.CS ? root.CS.pixmap : null);
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pixmap.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.saliency = mod;
  }
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  /**
   * 显著性图：0..1
   * 1) 先算全图平均色（只看不透明像素）
   * 2) 每像素与平均色的距离 —— 颜色越"特别"越显著
   * 3) 叠加中心先验：越靠中心权重越高（避免把角落的水印当主体）
   * 4) 叠加边缘密度：细节多的区域更像主体
   */
  function saliencyMap(p) {
    var w = p.w, h = p.h, d = p.data;
    var n = 0, mr = 0, mg = 0, mb = 0;
    for (var i = 0; i < w * h; i++) {
      var o = i * 4;
      if (d[o + 3] < 8) continue;
      mr += d[o]; mg += d[o + 1]; mb += d[o + 2]; n++;
    }
    if (!n) return new Float32Array(w * h);
    mr /= n; mg /= n; mb /= n;

    var raw = new Float32Array(w * h);
    var maxv = 1e-6;
    var cx = w / 2, cy = h / 2;
    var inv = 1 / Math.max(1, Math.min(w, h) / 2);

    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var idx = y * w + x, oo = idx * 4;
        if (d[oo + 3] < 8) continue;
        var dr = d[oo] - mr, dg = d[oo + 1] - mg, db = d[oo + 2] - mb;
        var colorDist = Math.sqrt((dr * dr + dg * dg + db * db) / 3) / 128;
        var dx = (x - cx) * inv, dy = (y - cy) * inv;
        var center = 1 - Math.min(1, Math.sqrt(dx * dx + dy * dy) * 0.9);
        var edge = edgeDensity(d, w, h, x, y);
        var v = colorDist * 0.55 + center * 0.28 + edge * 0.17;
        raw[idx] = v;
        if (v > maxv) maxv = v;
      }
    }

    // 归一化：先减掉背景基线再拉伸。
    // 只用 max/高分位归一化会把大片平坦背景也抬到接近 1（背景像素占多数时尤其明显），
    // 所以拿 12% 分位当基线。
    for (var k = 0; k < raw.length; k++) raw[k] = raw[k] / maxv;
    var blurred = P.blurMask(raw, w, h, Math.max(1, Math.round(Math.min(w, h) / 128)));
    var floor = percentile(blurred, 0.12);
    var top = Math.max(floor + 1e-6, percentile(blurred, 0.995));
    for (var j = 0; j < blurred.length; j++) {
      blurred[j] = Math.min(1, Math.max(0, (blurred[j] - floor) / (top - floor)));
    }
    return blurred;
  }

  function edgeDensity(d, w, h, x, y) {
    var i = (y * w + x) * 4;
    var c = P.luma(d[i], d[i + 1], d[i + 2]);
    var sum = 0, cnt = 0;
    if (x > 0) { sum += Math.abs(P.luma(d[i - 4], d[i - 3], d[i - 2]) - c); cnt++; }
    if (x < w - 1) { sum += Math.abs(P.luma(d[i + 4], d[i + 5], d[i + 6]) - c); cnt++; }
    if (y > 0) { var u = i - w * 4; sum += Math.abs(P.luma(d[u], d[u + 1], d[u + 2]) - c); cnt++; }
    if (y < h - 1) { var b = i + w * 4; sum += Math.abs(P.luma(d[b], d[b + 1], d[b + 2]) - c); cnt++; }
    return cnt ? Math.min(1, sum / cnt / 48) : 0;
  }

  function percentile(arr, q) {
    var sample = [];
    var step = Math.max(1, Math.floor(arr.length / 20000));
    for (var i = 0; i < arr.length; i += step) sample.push(arr[i]);
    sample.sort(function (a, b) { return a - b; });
    return sample[Math.min(sample.length - 1, Math.floor(sample.length * q))] || 0;
  }

  /**
   * 主体框：从显著性峰值出发做「区域生长」，只框和峰值连成一片的高显著区域。
   *
   * 早期版本按阈值取全图包围盒，结果只要背景还剩一点显著度，框就会膨胀到整张图。
   * 从峰值连通生长能天然避开这个问题。
   */
  function subjectBox(sal, w, h, coverage) {
    var total = 0, peak = 0, peakIdx = 0;
    for (var i = 0; i < sal.length; i++) {
      total += sal[i];
      if (sal[i] > peak) { peak = sal[i]; peakIdx = i; }
    }
    if (total <= 0 || peak <= 0) return { x: 0, y: 0, w: w, h: h, confidence: 0 };

    var t = Math.max(0.3, peak * 0.55);
    var comp = null;
    for (var attempt = 0; attempt < 6; attempt++) {
      comp = growFrom(sal, w, h, peakIdx, t);
      if (comp && comp.count >= 8) break;
      t *= 0.7;
    }
    if (!comp || comp.count < 8) return { x: 0, y: 0, w: w, h: h, confidence: 0 };

    var b = comp.box;
    var padX = Math.round(b.w * 0.06), padY = Math.round(b.h * 0.06);
    var x = Math.max(0, b.x - padX), y = Math.max(0, b.y - padY);
    return {
      x: x,
      y: y,
      w: Math.min(w - x, b.w + padX * 2),
      h: Math.min(h - y, b.h + padY * 2),
      confidence: Math.min(1, comp.mass / total)
    };
  }

  /** 4 连通区域生长：从 start 出发，只收 ≥ t 的像素。 */
  function growFrom(sal, w, h, start, t) {
    if (sal[start] < t) return null;
    var seen = new Uint8Array(w * h);
    var stack = new Int32Array(w * h);
    var sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    var minX = w, minY = h, maxX = 0, maxY = 0, mass = 0, count = 0;
    while (sp > 0) {
      var cur = stack[--sp];
      var v = sal[cur];
      mass += v; count++;
      var x = cur % w, y = (cur / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0) { var a = cur - 1; if (!seen[a] && sal[a] >= t) { seen[a] = 1; stack[sp++] = a; } }
      if (x < w - 1) { var b = cur + 1; if (!seen[b] && sal[b] >= t) { seen[b] = 1; stack[sp++] = b; } }
      if (y > 0) { var c = cur - w; if (!seen[c] && sal[c] >= t) { seen[c] = 1; stack[sp++] = c; } }
      if (y < h - 1) { var d = cur + w; if (!seen[d] && sal[d] >= t) { seen[d] = 1; stack[sp++] = d; } }
    }
    return { box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, mass: mass, count: count };
  }

  /** 焦点：框内显著度的加权质心，返回主体框内的 0..1 坐标。 */
  function focalPoint(sal, w, box) {
    var sx = 0, sy = 0, sw = 0;
    for (var y = box.y; y < box.y + box.h; y++) {
      for (var x = box.x; x < box.x + box.w; x++) {
        var v = sal[y * w + x];
        sx += x * v; sy += y * v; sw += v;
      }
    }
    if (sw <= 0) return { u: 0.5, v: 0.5 };
    return {
      u: Math.min(1, Math.max(0, (sx / sw - box.x) / Math.max(1, box.w))),
      v: Math.min(1, Math.max(0, (sy / sw - box.y) / Math.max(1, box.h)))
    };
  }

  return {
    saliencyMap: saliencyMap,
    subjectBox: subjectBox,
    focalPoint: focalPoint,
    percentile: percentile
  };
});
