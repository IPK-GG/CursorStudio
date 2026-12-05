/*!
 * analyze.js —— 背景分类、质量评估、图片限制
 *
 * 目标：在动手抠图之前，先搞清楚这张图是什么类型（透明/纯色/渐变/复杂），
 * 以及它到底能不能做成一个 32px 还能认出来的光标。
 */
(function (root, factory) {
  var mod = factory(root.CS ? root.CS.pixmap : null);
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pixmap.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.analyze = mod;
  }
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  /* ------------------------------------------------------------ 限制 */

  var LIMITS = {
    minSide: 32,          // 再小放大到 32px 就是马赛克
    maxSide: 6000,
    maxPixels: 20e6,      // 2000 万像素
    maxRatio: 8,          // 长宽比超过 8:1 基本不可能是光标素材
    warnSharpness: 0.09,  // 低于这个值认为糊
    minSubjectRatio: 0.01
  };

  function checkLimits(w, h) {
    var issues = [];
    if (Math.min(w, h) < LIMITS.minSide) {
      issues.push({
        level: 'error', code: 'too-small',
        message: '图片只有 ' + w + '×' + h + '，太小的图放进 32px 光标会糊成一片。'
      });
    }
    if (Math.max(w, h) > LIMITS.maxSide || w * h > LIMITS.maxPixels) {
      issues.push({
        level: 'warn', code: 'too-large',
        message: '图片有 ' + w + '×' + h + '（' + (w * h / 1e6).toFixed(1) + ' 百万像素），会自动缩到 1024 以内再处理。'
      });
    }
    var ratio = Math.max(w, h) / Math.max(1, Math.min(w, h));
    if (ratio > LIMITS.maxRatio) {
      issues.push({
        level: 'warn', code: 'extreme-ratio',
        message: '长宽比 ' + ratio.toFixed(1) + ':1，做成方形光标会留大片空白。'
      });
    }
    return issues;
  }

  /* ------------------------------------------------------ 背景分类 */

  function borderPixels(p, ring) {
    var r = ring || 2, list = [];
    for (var y = 0; y < p.h; y++) {
      for (var x = 0; x < p.w; x++) {
        if (x >= r && x < p.w - r && y >= r && y < p.h - r) continue;
        list.push((y * p.w + x) * 4);
      }
    }
    return list;
  }

  function meanColor(p, offsets) {
    var n = 0, r = 0, g = 0, b = 0;
    for (var i = 0; i < offsets.length; i++) {
      var o = offsets[i];
      if (p.data[o + 3] < 8) continue;
      r += p.data[o]; g += p.data[o + 1]; b += p.data[o + 2]; n++;
    }
    if (!n) return null;
    return [r / n, g / n, b / n];
  }

  /** 边界像素相对均值的最大通道标准差：纯色≈0，渐变中等，照片很大。 */
  function borderSpread(p, offsets, mean) {
    if (!mean) return 0;
    var n = 0, sum = 0;
    for (var i = 0; i < offsets.length; i++) {
      var o = offsets[i];
      if (p.data[o + 3] < 8) continue;
      var dr = p.data[o] - mean[0], dg = p.data[o + 1] - mean[1], db = p.data[o + 2] - mean[2];
      sum += Math.sqrt((dr * dr + dg * dg + db * db) / 3);
      n++;
    }
    return n ? sum / n : 0;
  }

  function colorDistance(d, o, c) {
    var dr = d[o] - c[0], dg = d[o + 1] - c[1], db = d[o + 2] - c[2];
    return Math.sqrt((dr * dr + dg * dg + db * db) / 3);
  }

  /** 距离边界色不超过 tol 的像素占比，用来判断「纯色底」有多纯。 */
  function uniformRatio(p, color, tol) {
    var hit = 0, total = 0;
    for (var i = 0; i < p.w * p.h; i += 3) {
      var o = i * 4;
      if (p.data[o + 3] < 8) continue;
      total++;
      if (colorDistance(p.data, o, color) <= tol) hit++;
    }
    return total ? hit / total : 0;
  }

  /** 沿边缘走一圈，取相邻像素的平均色差。平滑渐变很小，噪声/照片底很大。 */
  function borderLocalDiff(p, ring) {
    var r = ring || 2;
    var pts = [];
    for (var x = 0; x < p.w; x++) pts.push([x, r]);
    for (var y = r; y < p.h - r; y++) pts.push([p.w - 1 - r, y]);
    for (var x2 = p.w - 1; x2 >= 0; x2--) pts.push([x2, p.h - 1 - r]);
    for (var y2 = p.h - 1 - r; y2 >= r; y2--) pts.push([r, y2]);
    if (pts.length < 4) return 0;
    var sum = 0, n = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = (pts[i][1] * p.w + pts[i][0]) * 4;
      var b = (pts[(i + 1) % pts.length][1] * p.w + pts[(i + 1) % pts.length][0]) * 4;
      if (p.data[a + 3] < 8 || p.data[b + 3] < 8) continue;
      var dr = p.data[a] - p.data[b], dg = p.data[a + 1] - p.data[b + 1], db = p.data[a + 2] - p.data[b + 2];
      sum += Math.sqrt((dr * dr + dg * dg + db * db) / 3);
      n++;
    }
    return n ? sum / n : 0;
  }

  function classifyBackground(p) {
    var total = p.w * p.h;
    var transparent = 0;
    for (var i = 0; i < total; i++) if (p.data[i * 4 + 3] < 16) transparent++;
    var alphaRatio = transparent / total;

    if (alphaRatio > 0.04) {
      return { kind: 'transparent', color: null, spread: 0, localDiff: 0, alphaRatio: alphaRatio, uniform: 0 };
    }

    var offsets = borderPixels(p, 2);
    var mean = meanColor(p, offsets);
    var spread = borderSpread(p, offsets, mean);
    var uniform = mean ? uniformRatio(p, mean, 18) : 0;
    var localDiff = borderLocalDiff(p, 2);

    var kind;
    if (!mean) kind = 'transparent';
    else if (spread < 10 && uniform > 0.45) kind = 'solid';
    // 平滑过渡：整体色差大，但沿边缘相邻像素几乎不跳变
    else if (localDiff < 6.5 && spread >= 10) kind = 'gradient';
    else if (spread < 26 && uniform > 0.3) kind = 'gradient';
    else kind = 'complex';

    return {
      kind: kind,
      color: mean ? mean.map(function (v) { return Math.round(v); }) : null,
      spread: spread,
      localDiff: localDiff,
      alphaRatio: alphaRatio,
      uniform: uniform
    };
  }

  /* ------------------------------------------------------------ 分析 */

  /**
   * 纯函数：只吃 {w,h,data}，方便 Node 里直接测。
   * 显著性/主体框由 saliency.js 补上，这里只做「这张图是什么」的判断。
   */
  function analyze(p, meta) {
    var bgs = classifyBackground(p);
    var st = P.stats(p);
    var sharp = P.sharpness(p);
    var issues = checkLimits(p.w, p.h);

    if (sharp < LIMITS.warnSharpness) {
      issues.push({
        level: 'warn', code: 'blurry',
        message: '这张图偏糊（清晰度 ' + sharp.toFixed(2) + '），缩小到 32px 时边缘可能发虚。'
      });
    }
    if (bgs.kind === 'complex') {
      issues.push({
        level: 'info', code: 'complex-bg',
        message: '背景比较花，自动抠图会保守一些；不满意可以在右侧手动调容差或关掉抠图。'
      });
    }
    if (bgs.kind === 'transparent') {
      issues.push({
        level: 'info', code: 'alpha',
        message: '检测到透明通道，直接按 alpha 取主体，不再猜背景色。'
      });
    }

    var palette = P.dominantColors(p, 5).map(function (c) { return c.color; });
    var colorfulness = paletteColorfulness(palette);

    return {
      ok: !issues.some(function (i) { return i.level === 'error'; }),
      issues: issues,
      size: { w: p.w, h: p.h },
      source: meta || null,
      background: bgs,
      quality: {
        sharpness: sharp,
        contrast: Math.min(1, st.std / 90),
        opaqueRatio: st.opaqueRatio,
        meanLuma: st.mean
      },
      palette: palette,
      colorfulness: colorfulness
    };
  }

  /** 调色板跨度：0 = 单色/线稿，1 = 颜色很杂。用于选风格预设。 */
  function paletteColorfulness(palette) {
    if (!palette || palette.length < 2) return 0;
    var maxD = 0;
    for (var i = 0; i < palette.length; i++) {
      for (var j = i + 1; j < palette.length; j++) {
        var a = palette[i], b = palette[j];
        var dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
        maxD = Math.max(maxD, Math.sqrt(dr * dr + dg * dg + db * db) / 441.7);
      }
    }
    return Math.min(1, maxD * 1.6);
  }

  return {
    LIMITS: LIMITS,
    checkLimits: checkLimits,
    classifyBackground: classifyBackground,
    analyze: analyze,
    paletteColorfulness: paletteColorfulness,
    borderPixels: borderPixels,
    meanColor: meanColor,
    colorDistance: colorDistance
  };
});
