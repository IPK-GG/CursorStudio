/*!
 * segment.js —— 抠图：把主体从背景里摘出来
 *
 * 四类背景四条路：
 *   transparent  直接信 alpha
 *   solid        边界洪泛 + 自适应容差（最稳）
 *   gradient     洪泛时同时比较「邻居」和「边界均值」，容忍明暗过渡
 *   complex      先把纹理糊掉再洪泛（噪声底/照片底），失败再退回颜色聚类
 *
 * 之后统一做：去小岛 → 填洞 → 留最大连通域 → 羽化；再由调用方决定要不要 despill。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pixmap.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.segment = factory(root.CS.pixmap);
  }
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  /* --------------------------------------------------------- 连通域 */

  function labelComponents(mask, w, h) {
    var labels = new Int32Array(w * h);
    var sizes = [0];
    var stack = new Int32Array(w * h);
    var next = 0;
    for (var i = 0; i < w * h; i++) {
      if (!mask[i] || labels[i]) continue;
      next++;
      var sp = 0;
      stack[sp++] = i;
      labels[i] = next;
      var count = 0;
      while (sp > 0) {
        var cur = stack[--sp];
        count++;
        var x = cur % w, y = (cur / w) | 0;
        if (x > 0) { var a = cur - 1; if (mask[a] && !labels[a]) { labels[a] = next; stack[sp++] = a; } }
        if (x < w - 1) { var b = cur + 1; if (mask[b] && !labels[b]) { labels[b] = next; stack[sp++] = b; } }
        if (y > 0) { var c = cur - w; if (mask[c] && !labels[c]) { labels[c] = next; stack[sp++] = c; } }
        if (y < h - 1) { var d = cur + w; if (mask[d] && !labels[d]) { labels[d] = next; stack[sp++] = d; } }
      }
      sizes.push(count);
    }
    return { labels: labels, sizes: sizes };
  }

  function keepLargest(mask, w, h) {
    var res = labelComponents(mask, w, h);
    if (res.sizes.length <= 2) return mask;
    var best = 1;
    for (var k = 2; k < res.sizes.length; k++) if (res.sizes[k] > res.sizes[best]) best = k;
    var out = new Uint8Array(w * h);
    for (var i = 0; i < out.length; i++) out[i] = res.labels[i] === best ? mask[i] : 0;
    return out;
  }

  function dropSmallIslands(mask, w, h, minArea) {
    var res = labelComponents(mask, w, h);
    var out = new Uint8Array(w * h);
    for (var i = 0; i < out.length; i++) {
      var l = res.labels[i];
      if (l && res.sizes[l] >= minArea) out[i] = mask[i];
    }
    return out;
  }

  /** 从边框走不到的空洞 = 主体内部，补回来（肚子上的白、眼睛里的高光）。 */
  function fillHoles(mask, w, h) {
    var reachable = new Uint8Array(w * h);
    var stack = new Int32Array(w * h);
    var sp = 0;
    function push(i) { if (!mask[i] && !reachable[i]) { reachable[i] = 1; stack[sp++] = i; } }
    for (var x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (var y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp > 0) {
      var cur = stack[--sp];
      var cx = cur % w, cy = (cur / w) | 0;
      if (cx > 0) push(cur - 1);
      if (cx < w - 1) push(cur + 1);
      if (cy > 0) push(cur - w);
      if (cy < h - 1) push(cur + w);
    }
    var out = new Uint8Array(w * h);
    for (var i = 0; i < out.length; i++) out[i] = (mask[i] || !reachable[i]) ? 255 : 0;
    return out;
  }

  /* ----------------------------------------------------------- 工具 */

  function dist(d, o, c) {
    var dr = d[o] - c[0], dg = d[o + 1] - c[1], db = d[o + 2] - c[2];
    return Math.sqrt((dr * dr + dg * dg + db * db) / 3);
  }

  function borderStats(p) {
    var w = p.w, h = p.h, d = p.data;
    var n = 0, r = 0, g = 0, b = 0;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (x > 2 && x < w - 3 && y > 2 && y < h - 3) continue;
        var o = (y * w + x) * 4;
        if (d[o + 3] < 8) continue;
        r += d[o]; g += d[o + 1]; b += d[o + 2]; n++;
      }
    }
    if (!n) return { mean: null, spread: 0 };
    var mean = [r / n, g / n, b / n];
    var sum = 0, m = 0;
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        if (xx > 2 && xx < w - 3 && yy > 2 && yy < h - 3) continue;
        var oo = (yy * w + xx) * 4;
        if (d[oo + 3] < 8) continue;
        sum += dist(d, oo, mean); m++;
      }
    }
    return { mean: mean, spread: m ? sum / m : 0 };
  }

  /** 颜色模糊：复杂背景先糊掉纹理，洪泛才有机会连成一片。 */
  function blurPixmap(p, radius) {
    var w = p.w, h = p.h;
    var out = P.create(w, h);
    var ch = new Float32Array(w * h);
    for (var c = 0; c < 3; c++) {
      for (var i = 0; i < w * h; i++) ch[i] = p.data[i * 4 + c];
      var blurred = P.blurMask(ch, w, h, radius);
      for (var j = 0; j < w * h; j++) out.data[j * 4 + c] = blurred[j];
    }
    for (var k = 0; k < w * h; k++) out.data[k * 4 + 3] = p.data[k * 4 + 3];
    return out;
  }

  /* ----------------------------------------------------------- 洪泛 */

  function floodBackground(p, opts) {
    var w = p.w, h = p.h, d = p.data;
    var tol = opts.tol, edgeTol = opts.edgeTol;
    var mean = opts.color;
    var bg = new Uint8Array(w * h);
    var stack = new Int32Array(w * h);
    var sp = 0;

    function tryPush(i, fromColor) {
      if (bg[i]) return;
      var o = i * 4;
      if (d[o + 3] < 8) { bg[i] = 1; stack[sp++] = i; return; }
      if (mean && dist(d, o, mean) > tol) return;
      if (fromColor && edgeTol != null && dist(d, o, fromColor) > edgeTol) return;
      bg[i] = 1;
      stack[sp++] = i;
    }

    for (var x = 0; x < w; x++) { tryPush(x, null); tryPush((h - 1) * w + x, null); }
    for (var y = 0; y < h; y++) { tryPush(y * w, null); tryPush(y * w + w - 1, null); }

    while (sp > 0) {
      var cur = stack[--sp];
      var cx = cur % w, cy = (cur / w) | 0;
      var co = cur * 4;
      var here = [d[co], d[co + 1], d[co + 2]];
      if (cx > 0) tryPush(cur - 1, here);
      if (cx < w - 1) tryPush(cur + 1, here);
      if (cy > 0) tryPush(cur - w, here);
      if (cy < h - 1) tryPush(cur + w, here);
    }
    return bg;
  }

  /* ---------------------------------------------------------- 聚类 */

  function kmeans(colors, k, iterations) {
    if (!colors.length) return [];
    var centers = [];
    for (var i = 0; i < k; i++) {
      centers.push(colors[Math.floor(colors.length * (i + 0.5) / k)].slice());
    }
    var assign = new Int32Array(colors.length);
    for (var it = 0; it < (iterations || 8); it++) {
      for (var c = 0; c < colors.length; c++) {
        var best = 0, bestD = Infinity;
        for (var j = 0; j < centers.length; j++) {
          var dr = colors[c][0] - centers[j][0], dg = colors[c][1] - centers[j][1], db = colors[c][2] - centers[j][2];
          var dd = dr * dr + dg * dg + db * db;
          if (dd < bestD) { bestD = dd; best = j; }
        }
        assign[c] = best;
      }
      var sums = [];
      for (var s = 0; s < centers.length; s++) sums.push([0, 0, 0, 0]);
      for (var m = 0; m < colors.length; m++) {
        var a = sums[assign[m]];
        a[0] += colors[m][0]; a[1] += colors[m][1]; a[2] += colors[m][2]; a[3]++;
      }
      for (var q = 0; q < centers.length; q++) {
        if (sums[q][3] > 0) {
          centers[q] = [sums[q][0] / sums[q][3], sums[q][1] / sums[q][3], sums[q][2] / sums[q][3]];
        }
      }
    }
    return centers;
  }

  /** 兜底方案：把「主要出现在边框上的颜色簇」当背景。 */
  function clusterMask(p, tol) {
    var w = p.w, h = p.h, d = p.data;
    var step = Math.max(1, Math.floor(Math.sqrt(w * h / 9000)));
    var samples = [], offsets = [];
    for (var y = 0; y < h; y += step) {
      for (var x = 0; x < w; x += step) {
        var o = (y * w + x) * 4;
        if (d[o + 3] < 8) continue;
        samples.push([d[o], d[o + 1], d[o + 2]]);
        offsets.push(y * w + x);
      }
    }
    if (samples.length < 16) return new Uint8Array(w * h).fill(255);

    var centers = kmeans(samples, Math.min(6, Math.max(3, Math.round(samples.length / 800))), 8);
    var borderCount = new Array(centers.length).fill(0);
    var borderTotal = 0;
    for (var i = 0; i < offsets.length; i++) {
      var idx = offsets[i], px = idx % w, py = (idx / w) | 0;
      if (px > 2 && px < w - 3 && py > 2 && py < h - 3) continue;
      borderTotal++;
      var best = 0, bestD = Infinity;
      for (var c = 0; c < centers.length; c++) {
        var dr = samples[i][0] - centers[c][0], dg = samples[i][1] - centers[c][1], db = samples[i][2] - centers[c][2];
        var dd = dr * dr + dg * dg + db * db;
        if (dd < bestD) { bestD = dd; best = c; }
      }
      borderCount[best]++;
    }

    var bgClusters = [];
    for (var k = 0; k < centers.length; k++) {
      if (borderTotal && borderCount[k] / borderTotal > 0.12) bgClusters.push(centers[k]);
    }
    if (!bgClusters.length) bgClusters.push(centers[0]);

    var bgTol = Math.max(26, tol * 1.5);
    var mask = new Uint8Array(w * h);
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        var ii = yy * w + xx, oo = ii * 4;
        if (d[oo + 3] < 8) { mask[ii] = 0; continue; }
        var isBg = false;
        for (var q = 0; q < bgClusters.length; q++) {
          if (dist(d, oo, bgClusters[q]) <= bgTol) { isBg = true; break; }
        }
        mask[ii] = isBg ? 0 : 255;
      }
    }
    return mask;
  }

  /**
   * 复杂背景：先糊纹理再洪泛。
   * 照片底/噪点底的共同点是「颜色到处都不一样，但整体是连续的」，
   * 直接比颜色永远连不成片，糊一下就好了。
   */
  function complexMask(p, tol) {
    var w = p.w, h = p.h;
    var stats = borderStats(p);
    var radius = Math.max(2, Math.round(Math.min(w, h) / 140));
    var soft = blurPixmap(p, radius);
    var adaptive = Math.max(tol || 26, stats.spread * 1.35);
    var t = Math.min(96, Math.max(28, adaptive));
    var bg = floodBackground(soft, { color: stats.mean, tol: t, edgeTol: t * 0.55 });
    var mask = new Uint8Array(w * h);
    var fg = 0;
    for (var i = 0; i < mask.length; i++) {
      mask[i] = bg[i] ? 0 : 255;
      if (mask[i]) fg++;
    }
    var ratio = fg / (w * h);
    if (ratio < 0.015 || ratio > 0.985) {
      // 洪泛没吃出个所以然，退回颜色聚类
      return { mask: clusterMask(p, tol), method: 'complex-cluster' };
    }
    return { mask: mask, method: 'complex-blur-flood' };
  }

  /* ----------------------------------------------------------- 主入口 */

  function buildMask(p, opts) {
    var o = opts || {};
    var w = p.w, h = p.h;
    var kind = o.kind || 'solid';
    var notes = [];
    var base;
    var method = kind;

    if (kind === 'transparent') {
      base = P.alphaMask(p, 128);
      notes.push('按 alpha 通道取主体');
    } else if (kind === 'complex') {
      var cm = complexMask(p, o.tol || 26);
      base = cm.mask;
      method = cm.method;
      notes.push(method === 'complex-cluster' ? '复杂背景：颜色聚类判定前景' : '复杂背景：糊掉纹理后洪泛');
    } else {
      var edgeTol = kind === 'gradient' ? Math.max(26, (o.tol || 30) * 1.2) : null;
      var bg = floodBackground(p, { color: o.color || null, tol: o.tol || 30, edgeTol: edgeTol });
      base = new Uint8Array(w * h);
      for (var i = 0; i < base.length; i++) base[i] = bg[i] ? 0 : 255;
      notes.push(kind === 'gradient' ? '渐变背景：边比较边洪泛' : '纯色背景：从四边洪泛');
    }

    var minArea = Math.max(12, Math.round(w * h * 0.002));
    base = dropSmallIslands(base, w, h, minArea);
    base = fillHoles(base, w, h);
    base = keepLargest(base, w, h);

    var box = P.bbox(base, w, h, 8);
    if (box.empty) {
      base = new Uint8Array(w * h).fill(255);
      box = P.bbox(base, w, h, 8);
      notes.push('没找到明显前景，先按整图处理');
      method = 'fallback-full';
    }

    var feather = o.feather == null ? 1 : o.feather;
    var soft = feather ? P.blurMask(base, w, h, feather) : null;
    var mask = new Uint8Array(w * h);
    for (var j = 0; j < mask.length; j++) mask[j] = soft ? Math.round(soft[j]) : base[j];

    return { mask: mask, hardMask: base, box: box, method: method, notes: notes };
  }

  /** 去白边：半透明边缘像素里混进了背景色，反混合把它减掉。 */
  function despill(p, mask, bgColor) {
    if (!bgColor) return p;
    var out = P.clone(p);
    for (var i = 0; i < mask.length; i++) {
      var a = mask[i] / 255;
      if (a <= 0.02 || a >= 0.98) continue;
      var o = i * 4;
      for (var c = 0; c < 3; c++) {
        out.data[o + c] = P.clamp((out.data[o + c] - bgColor[c] * (1 - a)) / a, 0, 255);
      }
    }
    return out;
  }

  return {
    buildMask: buildMask,
    despill: despill,
    blurPixmap: blurPixmap,
    borderStats: borderStats,
    labelComponents: labelComponents,
    keepLargest: keepLargest,
    dropSmallIslands: dropSmallIslands,
    fillHoles: fillHoles,
    floodBackground: floodBackground,
    clusterMask: clusterMask,
    complexMask: complexMask,
    kmeans: kmeans
  };
});
