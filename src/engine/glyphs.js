/*!
 * glyphs.js —— 17 个 Windows 光标符号（纯 canvas 绘制，零依赖）
 *
 * 模板合成的第一步：把"箭头 / I 形 / 手 / 沙漏 / 禁止"这些符号画出来，
 * 再和用户的角色图叠在一起，形成"角色抱着符号"的贴纸效果。
 *
 * 约定：所有图形都画在 size × size 的方框里，坐标用 0..1 归一化。
 * hotspot(id) 返回热点在符号框内的 0..1 坐标。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.CS = root.CS || {};
    root.CS.glyphs = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 每个槽位用哪个符号（17 个槽位全覆盖） */
  var SLOT_GLYPH = {
    Arrow: 'arrow',
    Help: 'question',
    AppStarting: 'hourglass',
    Wait: 'ring',
    Crosshair: 'crosshair',
    IBeam: 'ibeam',
    NWPen: 'pen',
    No: 'no',
    SizeNS: 'sizens',
    SizeWE: 'sizewe',
    SizeNWSE: 'sizenwse',
    SizeNESW: 'sizenesw',
    SizeAll: 'sizeall',
    UpArrow: 'uparrow',
    Hand: 'hand',
    Pin: 'pin',
    Person: 'person'
  };

  /** 热点：符号框内 0..1（箭头尖端、手型指尖、其余居中） */
  var HOTSPOT = {
    arrow: [0.14, 0.06],
    question: [0.5, 0.5],
    hourglass: [0.5, 0.5],
    ring: [0.5, 0.5],
    crosshair: [0.5, 0.5],
    ibeam: [0.5, 0.5],
    pen: [0.84, 0.16],
    no: [0.5, 0.5],
    sizens: [0.5, 0.5],
    sizewe: [0.5, 0.5],
    sizenwse: [0.5, 0.5],
    sizenesw: [0.5, 0.5],
    sizeall: [0.5, 0.5],
    uparrow: [0.5, 0.06],
    hand: [0.5, 0.08],
    pin: [0.5, 0.92],
    person: [0.5, 0.5]
  };

  /** 只有线条的符号（描边画法），其余是实心图形 */
  var LINE_ONLY = {
    crosshair: true, sizens: true, sizewe: true, sizenwse: true,
    sizenesw: true, sizeall: true, ring: true
  };

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function arrowPath(ctx, s) {
    // 光标箭头：左上尖，右下带柄
    ctx.beginPath();
    ctx.moveTo(0.10 * s, 0.04 * s);
    ctx.lineTo(0.10 * s, 0.86 * s);
    ctx.lineTo(0.32 * s, 0.64 * s);
    ctx.lineTo(0.47 * s, 0.96 * s);
    ctx.lineTo(0.62 * s, 0.89 * s);
    ctx.lineTo(0.47 * s, 0.58 * s);
    ctx.lineTo(0.78 * s, 0.54 * s);
    ctx.closePath();
  }

  function drawHand(ctx, s) {
    // 手掌
    ctx.beginPath();
    ctx.ellipse(0.48 * s, 0.66 * s, 0.26 * s, 0.28 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    // 四指
    var fingers = [[0.30, 0.10], [0.42, 0.04], [0.54, 0.05], [0.66, 0.12]];
    fingers.forEach(function (f, i) {
      roundRect(ctx, (f[0] - 0.055) * s, f[1] * s, 0.11 * s, (0.42 - i * 0.02) * s, 0.055 * s);
      ctx.fill();
    });
    // 拇指
    ctx.save();
    ctx.translate(0.22 * s, 0.55 * s);
    ctx.rotate(-0.7);
    roundRect(ctx, -0.06 * s, -0.14 * s, 0.12 * s, 0.30 * s, 0.06 * s);
    ctx.fill();
    ctx.restore();
  }

  function drawHourglass(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0.18 * s, 0.10 * s);
    ctx.lineTo(0.82 * s, 0.10 * s);
    ctx.lineTo(0.55 * s, 0.50 * s);
    ctx.lineTo(0.82 * s, 0.90 * s);
    ctx.lineTo(0.18 * s, 0.90 * s);
    ctx.lineTo(0.45 * s, 0.50 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(0.12 * s, 0.04 * s, 0.76 * s, 0.08 * s);
    ctx.fillRect(0.12 * s, 0.88 * s, 0.76 * s, 0.08 * s);
  }

  function drawNo(ctx, s) {
    ctx.beginPath();
    ctx.arc(0.5 * s, 0.5 * s, 0.40 * s, 0, Math.PI * 2);
    ctx.fill();
    // 用"负空间"效果：中心挖空靠调用方的描边/底色不好做，这里直接画深色圆环 + 斜杠
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(0.5 * s, 0.5 * s, 0.27 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.lineWidth = 0.13 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.24 * s, 0.24 * s);
    ctx.lineTo(0.76 * s, 0.76 * s);
    ctx.stroke();
    ctx.restore();
  }

  function doubleArrow(ctx, s, angle) {
    ctx.save();
    ctx.translate(0.5 * s, 0.5 * s);
    ctx.rotate(angle);
    var len = 0.38 * s, head = 0.13 * s;
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.lineTo(len, 0);
    ctx.stroke();
    [-1, 1].forEach(function (dir) {
      ctx.beginPath();
      ctx.moveTo(dir * len, 0);
      ctx.lineTo(dir * (len - head), -head * 0.85);
      ctx.lineTo(dir * (len - head), head * 0.85);
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
  }

  function drawCrosshair(ctx, s) {
    ctx.beginPath();
    ctx.arc(0.5 * s, 0.5 * s, 0.30 * s, 0, Math.PI * 2);
    ctx.stroke();
    var seg = [
      [0.5, 0.02, 0.5, 0.20], [0.5, 0.80, 0.5, 0.98],
      [0.02, 0.5, 0.20, 0.5], [0.80, 0.5, 0.98, 0.5]
    ];
    seg.forEach(function (l) {
      ctx.beginPath();
      ctx.moveTo(l[0] * s, l[1] * s);
      ctx.lineTo(l[2] * s, l[3] * s);
      ctx.stroke();
    });
  }

  function drawRing(ctx, s) {
    ctx.beginPath();
    ctx.lineWidth = 0.16 * s;
    ctx.arc(0.5 * s, 0.5 * s, 0.32 * s, -Math.PI * 0.35, Math.PI * 1.15);
    ctx.stroke();
    ctx.beginPath();
    ctx.lineWidth = 0.10 * s;
    ctx.moveTo(0.5 * s, 0.5 * s);
    ctx.lineTo(0.5 * s, 0.24 * s);
    ctx.stroke();
  }

  function drawIBeam(ctx, s) {
    ctx.fillRect(0.16 * s, 0.06 * s, 0.68 * s, 0.10 * s);
    ctx.fillRect(0.16 * s, 0.84 * s, 0.68 * s, 0.10 * s);
    ctx.fillRect(0.44 * s, 0.16 * s, 0.12 * s, 0.68 * s);
  }

  function drawPen(ctx, s) {
    ctx.save();
    ctx.translate(0.5 * s, 0.5 * s);
    ctx.rotate(-Math.PI / 4);
    roundRect(ctx, -0.09 * s, -0.42 * s, 0.18 * s, 0.60 * s, 0.03 * s);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.09 * s, 0.18 * s);
    ctx.lineTo(0.09 * s, 0.18 * s);
    ctx.lineTo(0, 0.44 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-0.09 * s, -0.48 * s, 0.18 * s, 0.08 * s);
    ctx.restore();
  }

  function drawPin(ctx, s) {
    ctx.beginPath();
    ctx.arc(0.5 * s, 0.38 * s, 0.24 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.30 * s, 0.55 * s);
    ctx.lineTo(0.70 * s, 0.55 * s);
    ctx.lineTo(0.5 * s, 0.94 * s);
    ctx.closePath();
    ctx.fill();
  }

  function drawPerson(ctx, s) {
    ctx.beginPath();
    ctx.arc(0.5 * s, 0.30 * s, 0.18 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.5 * s, 0.48 * s);
    ctx.bezierCurveTo(0.16 * s, 0.50 * s, 0.10 * s, 0.72 * s, 0.12 * s, 0.94 * s);
    ctx.lineTo(0.88 * s, 0.94 * s);
    ctx.bezierCurveTo(0.90 * s, 0.72 * s, 0.84 * s, 0.50 * s, 0.5 * s, 0.48 * s);
    ctx.closePath();
    ctx.fill();
  }

  function drawUpArrow(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0.5 * s, 0.06 * s);
    ctx.lineTo(0.90 * s, 0.44 * s);
    ctx.lineTo(0.62 * s, 0.44 * s);
    ctx.lineTo(0.62 * s, 0.94 * s);
    ctx.lineTo(0.38 * s, 0.94 * s);
    ctx.lineTo(0.38 * s, 0.44 * s);
    ctx.lineTo(0.10 * s, 0.44 * s);
    ctx.closePath();
    ctx.fill();
  }

  function drawQuestion(ctx, s) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + Math.round(s * 0.92) + 'px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText('?', s * 0.5, s * 0.54);
    ctx.restore();
  }

  function drawSizeAll(ctx, s) {
    var len = 0.34 * s, head = 0.12 * s;
    ctx.beginPath();
    ctx.moveTo(0.5 * s, 0.10 * s); ctx.lineTo(0.5 * s, 0.90 * s);
    ctx.moveTo(0.10 * s, 0.5 * s); ctx.lineTo(0.90 * s, 0.5 * s);
    ctx.stroke();
    [[0.5, 0.10, 0], [0.5, 0.90, Math.PI], [0.10, 0.5, -Math.PI / 2], [0.90, 0.5, Math.PI / 2]]
      .forEach(function (a) {
        ctx.save();
        ctx.translate(a[0] * s, a[1] * s);
        ctx.rotate(a[2]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-head, head * 0.9);
        ctx.lineTo(head, head * 0.9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      });
  }

  /**
   * 画符号。
   * mode = 'stroke'（只描边，用于白色贴纸边）或 'fill'（实心/线条）
   */
  function draw(ctx, id, size, mode) {
    var s = size;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (id === 'arrow') { arrowPath(ctx, s); ctx.fill(); if (mode === 'stroke') ctx.stroke(); }
    else if (id === 'question') drawQuestion(ctx, s);
    else if (id === 'hourglass') drawHourglass(ctx, s);
    else if (id === 'ring') drawRing(ctx, s);
    else if (id === 'no') drawNo(ctx, s);
    else if (id === 'crosshair') drawCrosshair(ctx, s);
    else if (id === 'ibeam') drawIBeam(ctx, s);
    else if (id === 'pen') drawPen(ctx, s);
    else if (id === 'pin') drawPin(ctx, s);
    else if (id === 'person') drawPerson(ctx, s);
    else if (id === 'uparrow') drawUpArrow(ctx, s);
    else if (id === 'hand') drawHand(ctx, s);
    else if (id === 'sizens') doubleArrow(ctx, s, Math.PI / 2);
    else if (id === 'sizewe') doubleArrow(ctx, s, 0);
    else if (id === 'sizenwse') doubleArrow(ctx, s, Math.PI / 4);
    else if (id === 'sizenesw') doubleArrow(ctx, s, -Math.PI / 4);
    else if (id === 'sizeall') drawSizeAll(ctx, s);
    else { arrowPath(ctx, s); ctx.fill(); }

    ctx.restore();
  }

  function hotspot(id) {
    return HOTSPOT[id] || [0.5, 0.5];
  }

  return {
    SLOT_GLYPH: SLOT_GLYPH,
    HOTSPOT: HOTSPOT,
    LINE_ONLY: LINE_ONLY,
    draw: draw,
    hotspot: hotspot
  };
});
