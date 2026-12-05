/*!
 * png.js —— 最小 PNG 编码器（仅 Node 用，浏览器走 canvas.toDataURL）
 *
 * 为什么需要它：Node 侧测试要产出真实的 .cur（大尺寸用 PNG 条目）交给 Windows API 验收，
 * 而 zlib 只有 Node 有。50 行手写，只支持 8bit RGBA、无交错、单 IDAT。
 */
'use strict';

var zlib = require('zlib');

var CRC_TABLE = (function () {
  var t = new Uint32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes, start, end) {
  var c = 0xffffffff;
  for (var i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  var out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  var crc = crc32(out, 4, 8 + data.length);
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

/** pixmap {w,h,data} → PNG Buffer */
function encode(pixmap) {
  var w = pixmap.w, h = pixmap.h, d = pixmap.data;
  var raw = Buffer.alloc((w * 4 + 1) * h);
  for (var y = 0; y < h; y++) {
    var row = y * (w * 4 + 1);
    raw[row] = 0; // filter: none
    for (var x = 0; x < w * 4; x++) raw[row + 1 + x] = d[y * w * 4 + x];
  }
  var idat = zlib.deflateSync(raw, { level: 9 });

  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace

  var sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { encode: encode, crc32: crc32 };
