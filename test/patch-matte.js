// patch-matte.js —— 抠底接入 + 仅跑指定槽位（容忍 CRLF）
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

s = s.replace(
  /return dataUrlToPixmap\(first\.dataUrl, 512\)\.then\(function \(pix\) \{\r?\n\s*if \(!pix\) throw new Error\('图片解码失败'\);\r?\n\s*return pix;/,
  "return dataUrlToPixmap(first.dataUrl, 512).then(function (pix) {\n          if (!pix) throw new Error('图片解码失败');\n          return matteCharacter(pix);"
);

s = s.replace(
  /var tasks;\r?\n(\s*)if \(perSlot\) \{\r?\n\s*tasks = S\.ORDER\.map\(function \(id\) \{/,
  "var only = (typeof window !== 'undefined' && window.__AI_ONLY__ && window.__AI_ONLY__.length) ? window.__AI_ONLY__ : null;\n    var taskIds = only || S.ORDER;\n\n    var tasks;\n    if (perSlot) {\n      tasks = taskIds.map(function (id) {"
);

s = s.replace(
  /if \(perSlot\) \{\r?\n\s*S\.SLOTS\.forEach\(function \(def, i\) \{/,
  "if (perSlot) {\n        tasks.forEach(function (task, i) {\n          var def = S.byId(task.id);"
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
