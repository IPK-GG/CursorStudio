// patch-drop.js —— 整页拖放：拖到预览区/任意位置也能导入
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 上传框自己的 drop 处理加 stopPropagation，避免和全局重复导入
s = s.replace(
  /drop\.addEventListener\('drop', function \(e\) \{\r?\n\s*e\.preventDefault\(\);\r?\n\s*if \(e\.dataTransfer\.files && e\.dataTransfer\.files\.length\) addFiles\(e\.dataTransfer\.files\);\r?\n\s*\}\);/,
  `drop.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('over');
      if (e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });`
);

// 2) 全局 drag/drop：任意位置都能接住，并给上传框加高亮
s = s.replace(
  /    window\.addEventListener\('dragover', function \(e\) \{ e\.preventDefault\(\); \}\);\r?\n\s*window\.addEventListener\('drop', function \(e\) \{ e\.preventDefault\(\); \}\);/,
  `    window.addEventListener('dragover', function (e) {
      e.preventDefault();
      var types = (e.dataTransfer && e.dataTransfer.types) || [];
      var hasFiles = Array.prototype.indexOf.call(types, 'Files') >= 0;
      if (hasFiles) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        drop.classList.add('over');
      }
    });
    window.addEventListener('dragleave', function (e) {
      if (!e.relatedTarget) drop.classList.remove('over');
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('over');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) addFiles(files);
    });`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched drop');
