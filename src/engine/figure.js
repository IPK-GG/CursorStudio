/*!
 * figure.js —— 判断上传图是不是「全身」
 *
 * 为什么要判：光标会被缩到 32–256px，半身/头像做出来下半身是空的，
 * 看起来像"半截人"，手部动作也没了。
 *
 * 信号：
 *  1. 头身比：头顶到"肩线"的高度 / 总高。头像通常 > 0.45，全身 0.2–0.4
 *  2. 高宽比：头像接近 1，全身通常 > 1.2
 *  3. 底部覆盖率：正常全身底部 15% 不该是空的
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.CS = root.CS || {};
    root.CS.figure = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rowWidths(mask, w, h, box) {
    var widths = new Array(box.h);
    var maxW = 0;
    for (var y = 0; y < box.h; y++) {
      var row = (box.y + y) * w;
      var n = 0;
      for (var x = box.x; x < box.x + box.w; x++) if (mask[row + x]) n++;
      widths[y] = n;
      if (n > maxW) maxW = n;
    }
    return { widths: widths, maxW: maxW };
  }

  function bandCoverage(mask, w, h, box, y0f, y1f) {
    var y0 = box.y + Math.floor(box.h * y0f);
    var y1 = box.y + Math.ceil(box.h * y1f);
    var total = 0, hit = 0;
    for (var y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      var row = y * w;
      for (var x = box.x; x < box.x + box.w; x++) {
        total++;
        if (mask[row + x]) hit++;
      }
    }
    return total ? hit / total : 0;
  }

  function centroidY(mask, w, h, box) {
    var sum = 0, weight = 0;
    for (var y = box.y; y < box.y + box.h; y++) {
      var row = y * w;
      for (var x = box.x; x < box.x + box.w; x++) {
        if (mask[row + x]) { sum += (y - box.y); weight++; }
      }
    }
    return weight && box.h ? (sum / weight) / box.h : 0.5;
  }

  /**
   * @param {{mask:Uint8Array, w:number, h:number, box:{x,y,w,h}}} input
   * @return {{level:'ok'|'info'|'warn', reason:string, metrics:object}}
   */
  function checkFullBody(input) {
    var mask = input.mask, w = input.w, h = input.h, box = input.box;
    if (!mask || !box || !box.w || !box.h) {
      return { level: 'unknown', reason: '还没找到主体', metrics: {} };
    }

    var ratio = box.h / box.w;
    var prof = rowWidths(mask, w, h, box);
    var bottom = bandCoverage(mask, w, h, box, 0.85, 1);
    var mid = bandCoverage(mask, w, h, box, 0.4, 0.6);
    var cy = centroidY(mask, w, h, box);

    // 肩线：从顶部往下，第一次宽度达到最大宽度 90% 的那一行
    var shoulder = 0;
    for (var y = 0; y < prof.widths.length; y++) {
      if (prof.widths[y] >= prof.maxW * 0.9) { shoulder = y; break; }
    }
    var headFrac = box.h ? shoulder / box.h : 0.5;

    // 强信号：头像 / 方图 / 头占大半
    var strong = [];
    if (headFrac > 0.5) strong.push('头占了大半高度（头身比 ' + headFrac.toFixed(2) + '）');
    if (ratio < 1.25) strong.push('宽高比 ' + ratio.toFixed(2) + '，更像头像或方图');
    // 弱信号：底部太空 / 重心偏上
    var weak = [];
    if (bottom < mid * 0.5 || bottom < 0.05) weak.push('底部几乎没有内容（可能没画到腿）');
    if (cy < 0.35) weak.push('视觉重心偏上');

    var issues = strong.concat(weak);
    var level = strong.length ? 'warn' : (weak.length ? 'info' : 'ok');
    var reason = level === 'ok' ? '看起来是全身' : issues.join('；');

    return {
      level: level,
      reason: reason,
      metrics: {
        ratio: Number(ratio.toFixed(2)),
        headFrac: Number(headFrac.toFixed(3)),
        bottomCoverage: Number(bottom.toFixed(3)),
        midCoverage: Number(mid.toFixed(3)),
        centroidY: Number(cy.toFixed(3))
      }
    };
  }

  return { checkFullBody: checkFullBody };
});
