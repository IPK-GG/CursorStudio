/*!
 * cur.js —— .cur / .ani / .zip 编码器
 * 纯 JavaScript，无依赖，浏览器与 Node 均可用。
 *
 * 所有函数输入输出都是 Uint8Array，不碰 DOM，方便单测和 Node 侧验证。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else {
    root.CurFormat = mod;
    // v2 的引擎模块统一挂在 CS 命名空间下，这里一并暴露，避免主题打包拿不到编码器
    root.CS = root.CS || {};
    root.CS.cur = mod;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------------------------------------------------------- 基础 */

  function u32le(v) {
    return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  }

  function asciiBytes(s, len) {
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = i < s.length ? s.charCodeAt(i) & 0xff : 0;
    return out;
  }

  /* ------------------------------------------------------------ .cur 编码 */

  /**
   * 把一张 RGBA 位图编码成 CUR 里的 DIB 数据块。
   * BITMAPINFOHEADER 的 biHeight 必须是实际高度的 2 倍（XOR 图 + AND 掩码）。
   * 像素行自下而上，BGRA 顺序 —— 这两年踩过坑的人不少，这里写死。
   */
  function buildDib(rgba, w, h) {
    var rowBytes = w * 4;
    var andRowBytes = ((w + 31) >>> 5) << 2;   // ceil(w/32)*4，4 字节对齐
    var xorSize = rowBytes * h;
    var andSize = andRowBytes * h;
    var out = new Uint8Array(40 + xorSize + andSize);
    var dv = new DataView(out.buffer);

    dv.setUint32(0, 40, true);        // biSize
    dv.setInt32(4, w, true);          // biWidth
    dv.setInt32(8, h * 2, true);      // biHeight = 2h（关键）
    dv.setUint16(12, 1, true);        // biPlanes
    dv.setUint16(14, 32, true);       // biBitCount
    dv.setUint32(16, 0, true);        // biCompression = BI_RGB
    dv.setUint32(20, 0, true);        // biSizeImage（0 即可，Windows 认）

    var p = 40;
    for (var y = h - 1; y >= 0; y--) {
      var src = y * rowBytes;
      for (var x = 0; x < w; x++) {
        var s = src + x * 4;
        out[p++] = rgba[s + 2];       // B
        out[p++] = rgba[s + 1];       // G
        out[p++] = rgba[s + 0];       // R
        out[p++] = rgba[s + 3];       // A
      }
    }

    // AND 掩码：1 = 透明。32 位图里 Windows 主要看 alpha，但老程序看掩码。
    for (var yy = h - 1; yy >= 0; yy--) {
      var base = p;
      for (var i = 0; i < andRowBytes; i++) out[p++] = 0;
      for (var xx = 0; xx < w; xx++) {
        if (rgba[(yy * w + xx) * 4 + 3] < 128) {
          out[base + (xx >> 3)] |= 0x80 >>> (xx & 7);
        }
      }
    }
    return out;
  }

  /**
   * 组装 .cur 文件。
   * entries: [{ w, h, hx, hy, data }]  data 可以是 DIB 块，也可以是整段 PNG 字节
   * （Vista 以后 CUR 支持 PNG 压缩条目，大尺寸用它体积能小十倍）。
   */
  function buildCur(entries) {
    var list = entries.slice().sort(function (a, b) { return a.w - b.w; });
    var n = list.length;
    var header = 6 + 16 * n;
    var total = header;
    for (var i = 0; i < n; i++) total += list[i].data.length;

    var out = new Uint8Array(total);
    var dv = new DataView(out.buffer);
    dv.setUint16(0, 0, true);   // idReserved
    dv.setUint16(2, 2, true);   // idType = 2 (cursor)
    dv.setUint16(4, n, true);   // idCount

    var off = header;
    for (var j = 0; j < n; j++) {
      var e = list[j];
      var d = 6 + 16 * j;
      out[d + 0] = e.w >= 256 ? 0 : e.w;
      out[d + 1] = e.h >= 256 ? 0 : e.h;
      out[d + 2] = 0;                     // bColorCount
      out[d + 3] = 0;                     // bReserved
      dv.setUint16(d + 4, e.hx, true);    // 热点 X —— CUR 就藏在这两个字段里
      dv.setUint16(d + 6, e.hy, true);    // 热点 Y
      dv.setUint32(d + 8, e.data.length, true);
      dv.setUint32(d + 12, off, true);
      out.set(e.data, off);
      off += e.data.length;
    }
    return out;
  }

  /* ------------------------------------------------------------ .ani 编码 */

  function riffChunk(id, data) {
    var len = data.length;
    var pad = len & 1;
    var out = new Uint8Array(8 + len + pad);
    for (var i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
    new DataView(out.buffer).setUint32(4, len, true);
    out.set(data, 8);
    return out;
  }

  function riffList(type, children) {
    var size = 4;
    for (var i = 0; i < children.length; i++) size += children[i].length;
    var out = new Uint8Array(8 + size + (size & 1));
    out[0] = 0x4c; out[1] = 0x49; out[2] = 0x53; out[3] = 0x54; // 'LIST'
    new DataView(out.buffer).setUint32(4, size, true);
    for (var k = 0; k < 4; k++) out[8 + k] = type.charCodeAt(k);
    var p = 12;
    for (var m = 0; m < children.length; m++) { out.set(children[m], p); p += children[m].length; }
    return out;
  }

  /**
   * 组装 .ani 动画光标。
   * frames: [Uint8Array] —— 每个元素是一个完整的 .cur 文件（各帧尺寸集合必须一致）
   * jiffy:  每帧时长，单位 1/60 秒（7 ≈ 8.6fps，5 ≈ 12fps）
   */
  function buildAni(frames, opts) {
    opts = opts || {};
    var jiffy = opts.jiffy || 7;
    var name = opts.name || 'Custom Cursor';
    var author = opts.author || '';
    var n = frames.length;
    if (!n) throw new Error('buildAni: 至少需要一帧');

    var infoChildren = [riffChunk('INAM', asciiBytes(name + '\0', name.length + 1))];
    if (author) infoChildren.push(riffChunk('IART', asciiBytes(author + '\0', author.length + 1)));

    // anih: cbSize, nFrames, nSteps, iWidth, iHeight, iBitCount, nPlanes, iDispRate, bfAttributes
    var anih = new Uint8Array(36);
    var ad = new DataView(anih.buffer);
    ad.setUint32(0, 36, true);
    ad.setUint32(4, n, true);          // nFrames
    ad.setUint32(8, n, true);          // nSteps
    ad.setUint32(12, 0, true);         // iWidth（0 = 取帧自身尺寸）
    ad.setUint32(16, 0, true);         // iHeight
    ad.setUint32(20, 0, true);         // iBitCount
    ad.setUint32(24, 0, true);         // nPlanes
    ad.setUint32(28, jiffy, true);     // iDispRate
    ad.setUint32(32, 1, true);         // bfAttributes = AF_ICON

    var rate = new Uint8Array(n * 4);
    var rd = new DataView(rate.buffer);
    for (var i = 0; i < n; i++) rd.setUint32(i * 4, jiffy, true);

    var seq = new Uint8Array(n * 4);
    var sd = new DataView(seq.buffer);
    for (var j = 0; j < n; j++) sd.setUint32(j * 4, j, true);

    var frameChunks = frames.map(function (f) { return riffChunk('icon', f); });

    var body = [
      riffList('INFO', infoChildren),
      riffChunk('anih', anih),
      riffChunk('rate', rate),
      riffChunk('seq ', seq),
      riffList('fram', frameChunks)
    ];

    var payload = 4;                       // 'ACON'
    for (var b = 0; b < body.length; b++) payload += body[b].length;

    var out = new Uint8Array(8 + payload);
    out[0] = 0x52; out[1] = 0x49; out[2] = 0x46; out[3] = 0x46; // 'RIFF'
    new DataView(out.buffer).setUint32(4, payload, true);
    for (var c = 0; c < 4; c++) out[8 + c] = 'ACON'.charCodeAt(c);
    var p = 12;
    for (var d = 0; d < body.length; d++) { out.set(body[d], p); p += body[d].length; }
    return out;
  }

  /* ---------------------------------------------------------------- ZIP */

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  /** 无损（store）ZIP。够用，且不依赖 CompressionStream。 */
  function buildZip(files) {
    var locals = [];
    var centrals = [];
    var offset = 0;

    files.forEach(function (f) {
      var nameBytes = utf8(f.name);
      var data = f.data;
      var crc = crc32(data);
      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);            // version needed
      lv.setUint16(6, 0x0800, true);        // flag: UTF-8 文件名
      lv.setUint16(8, 0, true);             // method: store
      lv.setUint16(10, 0, true);            // time
      lv.setUint16(12, 0x21, true);         // date (1980-01-01)
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      locals.push(lh, data);
      centrals.push(ch);
      offset += lh.length + data.length;
    });

    var centralSize = centrals.reduce(function (a, c) { return a + c.length; }, 0);
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    var total = offset + centralSize + 22;
    var out = new Uint8Array(total);
    var p = 0;
    locals.forEach(function (chunk) { out.set(chunk, p); p += chunk.length; });
    centrals.forEach(function (chunk) { out.set(chunk, p); p += chunk.length; });
    out.set(eocd, p);
    return out;
  }

  return {
    buildDib: buildDib,
    buildCur: buildCur,
    buildAni: buildAni,
    buildZip: buildZip,
    crc32: crc32
  };
});
