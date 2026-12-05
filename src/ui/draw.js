/*!
 * draw.js —— 把 pixmap 画到 canvas 上（预览、缩略图、尺寸样张）
 *
 * 所有 canvas 都按 devicePixelRatio 放大，避免高分屏上糊。
 */
(function () {
  'use strict';

  function toCanvas(pixmap) {
    var c = document.createElement('canvas');
    c.width = pixmap.w;
    c.height = pixmap.h;
    var ctx = c.getContext('2d');
    var img = ctx.createImageData(pixmap.w, pixmap.h);
    img.data.set(pixmap.data);
    ctx.putImageData(img, 0, 0);
    return c;
  }

  /** 把 pixmap 画进一个固定显示尺寸的 canvas（按 dpr 放大后模糊采样）。 */
  function paint(canvas, pixmap, cssSize) {
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var size = cssSize || canvas.clientWidth || canvas.width;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!pixmap) return;
    var src = toCanvas(pixmap);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  }

  /** 深色棋盘格上画主体 + 热点十字 + 32px 参考框。 */
  function paintPreview(canvas, master, hotspot, opts) {
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var size = opts && opts.size || 360;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';

    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!master) return;

    var src = toCanvas(master);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);

    // 32px 参考框（说明"最终鼠标上就这么大"）
    var k = canvas.width / master.w;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.22)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, 32 * k, 32 * k);
    ctx.restore();

    if (hotspot && hotspot.x != null) {
      var hx = hotspot.x * k, hy = hotspot.y * k;
      ctx.save();
      ctx.strokeStyle = '#ff5d47';
      ctx.fillStyle = 'rgba(255,93,71,.18)';
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.arc(hx, hy, 7 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(hx - 12 * dpr, hy); ctx.lineTo(hx + 12 * dpr, hy);
      ctx.moveTo(hx, hy - 12 * dpr); ctx.lineTo(hx, hy + 12 * dpr);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 生成 16/32/48/64 的样张，并标注尺寸。 */
  function paintSizes(container, P, master) {
    container.innerHTML = '';
    if (!master) return;
    [16, 32, 48, 64].forEach(function (s) {
      var fig = document.createElement('figure');
      var cv = document.createElement('canvas');
      var small = P.resize(master, s, s);
      paint(cv, small, s);
      cv.style.width = s + 'px';
      cv.style.height = s + 'px';
      var cap = document.createElement('figcaption');
      cap.textContent = s + 'px';
      fig.appendChild(cv);
      fig.appendChild(cap);
      container.appendChild(fig);
    });
  }

  /** pixmap → PNG 字节，供主题打包用。 */
  function encodePng(pixmap) {
    return new Promise(function (resolve, reject) {
      var canvas = toCanvas(pixmap);
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('PNG 编码失败')); return; }
        blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); });
      }, 'image/png');
    });
  }

  function toDataUrl(pixmap, maxSide) {
    var src = pixmap;
    var s = maxSide || 512;
    if (Math.max(pixmap.w, pixmap.h) > s) {
      var k = s / Math.max(pixmap.w, pixmap.h);
      src = window.CS.pixmap.resize(pixmap, Math.round(pixmap.w * k), Math.round(pixmap.h * k));
    }
    return toCanvas(src).toDataURL('image/png');
  }

  window.CS_UI = window.CS_UI || {};
  window.CS_UI.draw = {
    toCanvas: toCanvas,
    paint: paint,
    paintPreview: paintPreview,
    paintSizes: paintSizes,
    encodePng: encodePng,
    toDataUrl: toDataUrl
  };
})();
