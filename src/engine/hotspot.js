/*!
 * hotspot.js —— 按槽位类型推热点
 *
 * 热点是「鼠标真正点下去的位置」，也是自制光标最容易翻车的地方：
 * 箭头热点必须落在尖端，手型落在指尖，否则手感完全不对。
 */
(function (root, factory) {
  var mod = factory(root.CS ? root.CS.pixmap : null);
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pixmap.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.hotspot = mod;
  }
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  /** 槽位 → 热点策略 */
  var KIND_BY_SLOT = {
    Arrow: 'tip-topleft',
    Help: 'tip-topleft',
    AppStarting: 'tip-topleft',
    NWPen: 'tip-topleft',
    UpArrow: 'tip-top',
    Hand: 'tip-top',
    Wait: 'center',
    Crosshair: 'center',
    IBeam: 'center',
    No: 'center',
    SizeNS: 'center',
    SizeWE: 'center',
    SizeNWSE: 'center',
    SizeNESW: 'center',
    SizeAll: 'center',
    Pin: 'center',
    Person: 'center'
  };

  /**
   * 在蒙版里找热点。
   * tip-topleft: 最靠左上（x+y 最小）——箭头类
   * tip-top:     最靠上（y 最小，其次 x 最小）——手型指尖、候选箭头
   * center:      主体几何中心
   * 返回主体框内的 0..1 坐标（相对主体 bounding box）。
   */
  function autoHotspot(mask, w, h, kind, alphaThreshold) {
    var thr = alphaThreshold == null ? 96 : alphaThreshold;
    var box = P.bbox(mask, w, h, thr);
    if (box.empty) return { u: 0.5, v: 0.5, mode: 'center', empty: true };

    if (kind === 'center') {
      return {
        u: (box.x + box.w / 2 - box.x) / Math.max(1, box.w),
        v: (box.y + box.h / 2 - box.y) / Math.max(1, box.h),
        mode: 'center'
      };
    }

    var best = null, bestScore = Infinity;
    for (var y = box.y; y < box.y + box.h; y++) {
      for (var x = box.x; x < box.x + box.w; x++) {
        if (mask[y * w + x] < thr) continue;
        var score = kind === 'tip-top' ? (y * 4096 + x) : (x + y * 1.6);
        if (score < bestScore) { bestScore = score; best = { x: x, y: y }; }
      }
    }
    if (!best) return { u: 0.5, v: 0.5, mode: 'center', empty: true };

    return {
      u: (best.x + 0.5 - box.x) / Math.max(1, box.w),
      v: (best.y + 0.5 - box.y) / Math.max(1, box.h),
      mode: kind,
      px: best
    };
  }

  /** 把主体框内的 0..1 热点换算成母版像素坐标。 */
  function toMasterPx(u, v, meta) {
    return {
      x: Math.round((meta.dx + u * meta.dw) * (meta.masterScale || 1)),
      y: Math.round((meta.dy + v * meta.dh) * (meta.masterScale || 1))
    };
  }

  /** 按导出尺寸缩放热点，并夹在图像范围内。 */
  function scaleHotspot(hs, masterSize, targetSize) {
    var k = targetSize / masterSize;
    return {
      x: Math.min(targetSize - 1, Math.max(0, Math.round(hs.x * k))),
      y: Math.min(targetSize - 1, Math.max(0, Math.round(hs.y * k)))
    };
  }

  return {
    KIND_BY_SLOT: KIND_BY_SLOT,
    autoHotspot: autoHotspot,
    toMasterPx: toMasterPx,
    scaleHotspot: scaleHotspot
  };
});
