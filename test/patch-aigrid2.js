// patch-aigrid2.js —— 取消令牌生命周期修复
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) finish 只做 UI，不动 token
s = s.replace(
  /  function aiGridFinish\(\) \{[\s\S]*?\n  \}/,
  `function aiGridFinish() {
    if (D.$('#btn-ai-cancel')) D.$('#btn-ai-cancel').hidden = true;
    if (D.$('#btn-ai-grid-close')) D.$('#btn-ai-grid-close').hidden = false;
  }`
);

// 2) 完成时显式清 token
s = s.replace(
  /      aiGridFinish\(\);\r?\n      state\.aiFailed = failed\.slice\(\);/,
  `      aiGridFinish();
      if (aiAbort) { aiAbort.stop = true; aiAbort = null; }
      state.aiFailed = failed.slice();`
);

// 3) 取消造成的失败不再逐条提示
s = s.replace(
  /        if \(r && r\.error && tasks\[i\] && tasks\[i\]\.id\) \{\r?\n\s*pushMessage\('agent', tasks\[i\]\.id \+ ' 失败：' \+ String\(\(r\.error && r\.error\.message\) \|\| r\.error\)\.slice\(0, 140\)\);\r?\n\s*\}/,
  `if (r && r.error && tasks[i] && tasks[i].id) {
          var msg = String((r.error && r.error.message) || r.error);
          if (msg.indexOf('已取消') < 0 && (r.error.name || '') !== 'AbortError') {
            pushMessage('agent', tasks[i].id + ' 失败：' + msg.slice(0, 140));
          }
        }`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
