// patch-presets.js —— 新增「贴纸 / 卡通」两个风格预设
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'engine', 'stylize.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const add = `
    },
    sticker: {
      label: '贴纸',
      fill: 0.94,
      outline: { on: true, width: 6, color: [255, 255, 255] },
      shadow: { on: true, dx: 0, dy: 3, blur: 5, alpha: 0.35 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    },
    cartoon: {
      label: '卡通',
      fill: 0.90,
      outline: { on: true, width: 4, color: [22, 22, 30] },
      shadow: { on: true, dx: 0, dy: 2, blur: 3, alpha: 0.30 },
      plate: { on: false, radius: 0.22, color: [255, 255, 255], alpha: 1 },
      mono: { on: false, color: [0, 0, 0] },
      pixel: 0
    }
  };`;

// 只替换 PRESETS 对象结尾那一处（pixel: 0 } };
s = s.replace(/(\s+pixel: 0\n    \}\n  \};)/, add);
if (s === before) { console.log('!! 没找到 PRESETS 结尾'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched presets');
