/**
 * theme.test.js —— 主题包的「可安装性」结构校验
 *
 *   node test/theme.test.js
 *
 * 不解压到磁盘、不碰注册表：把 zip 在内存里拆开，逐条核对
 *   install.inf 的段落、[Scheme.Cursors] 里列的文件是否真的在包里、
 *   方案串是不是 17 段、CUR_DIR 是否等于方案名。
 */
'use strict';

const THEME = require('../src/engine/theme.js');
const P = require('../src/engine/pixmap.js');
const PNG = require('../src/engine/png.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

/** 画一个圆作为母版 */
function master(color) {
  const p = P.create(512, 512);
  const cx = 256, cy = 256, r = 170;
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const o = (y * 512 + x) * 4;
      p.data[o] = color[0]; p.data[o + 1] = color[1]; p.data[o + 2] = color[2]; p.data[o + 3] = 255;
    }
  }
  return p;
}

/** 极简 zip 读取：返回 [{name, data}] */
function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const size = dv.getUint32(off + 24, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = Buffer.from(bytes.subarray(off + 46, off + 46 + nameLen)).toString('utf8');
    const localNameLen = dv.getUint16(localOff + 26, true);
    const localExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    out.push({ name, data: bytes.subarray(dataStart, dataStart + size) });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

(async () => {
  const schemeName = '奶龙测试主题';
  const items = [
    { id: 'Arrow', frames: [master([240, 170, 40])], hotspot: { x: 120, y: 60 }, fps: 8 },
    { id: 'Hand', frames: [master([60, 130, 235])], hotspot: { x: 256, y: 90 }, fps: 8 },
    { id: 'Wait', frames: [master([230, 60, 90]), master([230, 90, 60]), master([230, 120, 30])], hotspot: { x: 256, y: 256 }, fps: 12 }
  ];
  const zip = await THEME.buildThemeZip(schemeName, items, { encodePng: (p) => PNG.encode(p) });
  const files = unzip(zip.bytes);
  const byName = {};
  files.forEach(f => { byName[f.name] = f.data; });

  check('zip 条目齐全', ['Cursors/Arrow.cur', 'Cursors/Hand.cur', 'Cursors/Wait.ani',
    'scheme.json', 'install.ps1', 'install.inf', '安装.cmd', '卸载.cmd', '使用说明.txt']
    .every(n => !!byName[n]), Object.keys(byName).join(', '));

  check('.ani 至少 3 帧',
    (function () {
      const a = byName['Cursors/Wait.ani'];
      const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
      let pos = 12;
      while (pos + 8 <= a.length) {
        const id = String.fromCharCode(a[pos], a[pos + 1], a[pos + 2], a[pos + 3]);
        const sz = dv.getUint32(pos + 4, true);
        if (id === 'anih') return dv.getUint32(pos + 12, true) === 3;
        pos += 8 + sz + (sz & 1);
      }
      return false;
    })());

  /* ------------------------------------------- install.inf 结构 */

  const inf = Buffer.from(byName['install.inf']).toString('utf8').replace(/^\uFEFF/, '');
  ['[Version]', '[DefaultInstall]', '[DestinationDirs]', '[Scheme.Cursors]', '[Scheme.Reg]', '[Strings]']
    .forEach(sec => check('INF 含段落 ' + sec, inf.indexOf(sec) >= 0));

  const section = (name) => {
    const re = new RegExp('\\[' + name.replace(/[[\]]/g, '\\$&') + '\\]([\\s\\S]*?)(?=\\r?\\n\\[|$)');
    const m = inf.match(re);
    return m ? m[1] : '';
  };

  const cursorList = section('Scheme.Cursors').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  check('INF 的 [Scheme.Cursors] 列了 3 个文件', cursorList.length === 3, cursorList.join(','));
  check('INF 列出的文件都在包里',
    cursorList.every(n => !!byName['Cursors/' + n]), cursorList.join(','));

  const regLine = section('Scheme.Reg').split(/\r?\n/).find(l => l.indexOf('Schemes') >= 0) || '';
  const quoted = regLine.match(/"([^"]*)"/g) || [];
  const list = (quoted[quoted.length - 1] || '').replace(/"/g, '');
  const parts = list.split(',');
  check('方案串 17 段', parts.length === 17, 'parts=' + parts.length);
  check('方案串里 3 个非空', parts.filter(Boolean).length === 3, parts.filter(Boolean).join('|'));
  check('方案串用的是 %10%\\%CUR_DIR% 形式',
    parts.filter(Boolean).every(x => x.indexOf('%10%\\%CUR_DIR%\\') === 0),
    parts.filter(Boolean)[0] || '');

  const strings = section('Strings');
  check('CUR_DIR 指向方案名', strings.indexOf('CUR_DIR="Cursors\\' + schemeName + '"') >= 0, strings.trim());
  check('方案名写进了 Schemes 键', regLine.indexOf('"' + schemeName + '"') >= 0);

  /* ------------------------------------------- install.ps1 结构 */

  const ps1 = Buffer.from(byName['install.ps1']).toString('utf8').replace(/^\uFEFF/, '');
  check('PS1 用 (default) 写默认值', ps1.indexOf("'(default)'") >= 0);
  check('PS1 先备份注册表再写', ps1.indexOf('reg.exe export') >= 0 && ps1.indexOf('_backup') >= 0);
  check('PS1 调 SPI_SETCURSORS 立即生效', ps1.indexOf('0x0057') >= 0);
  check('PS1 支持 -Uninstall', ps1.indexOf('param([switch]$Uninstall)') >= 0);
  const orderOk = ['Arrow', 'Help', 'AppStarting', 'Wait', 'Crosshair', 'IBeam', 'NWPen', 'No',
    'SizeNS', 'SizeWE', 'SizeNWSE', 'SizeNESW', 'SizeAll', 'UpArrow', 'Hand', 'Pin', 'Person']
    .every((id, i, arr) => i === 0 || ps1.indexOf("'" + arr[i - 1] + "'") < ps1.indexOf("'" + id + "'"));
  check('PS1 的槽位顺序与注册表一致', orderOk);

  /* --------------------------------------------- scheme.json */

  const scheme = JSON.parse(Buffer.from(byName['scheme.json']).toString('utf8'));
  check('scheme.json 名字正确', scheme.name === schemeName, scheme.name);
  check('scheme.json 只含已绑定槽位', Object.keys(scheme.slots).length === 3, JSON.stringify(scheme.slots));
  check('scheme.json 与 INF 文件一致',
    Object.keys(scheme.slots).every(id => cursorList.indexOf(scheme.slots[id]) >= 0));

  console.log('\n----');
  console.log(fail ? ('共 ' + fail + ' 项失败，' + pass + ' 项通过') : ('全部通过（' + pass + ' 项）'));
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('FAIL 异常: ' + (e && e.stack || e));
  process.exit(2);
});
