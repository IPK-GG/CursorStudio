// patch-figure.js —— 把全身校验接进流水线
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

s = s.replace(
  /asset\.lastRun = result;\r?\n\s*state\.lastRun = result;\r?\n\s*state\.running = false;/,
  `asset.lastRun = result;
      state.lastRun = result;
      state.running = false;

      // 全身校验：光标只有几十像素，半身/头像做出来是"半截人"
      var fig = null;
      try {
        fig = CS.figure.checkFullBody({
          mask: result.subject.mask,
          w: result.subject.pixmap.w,
          h: result.subject.pixmap.h,
          box: result.subject.box
        });
      } catch (e) { fig = null; }
      asset.figure = fig;
      if (fig && fig.level === 'warn') {
        pushMessage('agent', '「' + asset.name + '」' + fig.reason + '。建议换一张全身图（头、身体、腿都完整）再做光标。');
      }`
);

s = s.replace(
  /if \(!targets\.length\) \{\r?\n\s*pushMessage\('agent', '「' \+ asset\.name \+ '」已放进素材库/,
  `if (fig && fig.level === 'warn' && SET.prefs.strictFullBody !== false) {
        targets = [];
        D.toast('已拦截：这张图不像全身图（' + fig.reason + '）');
        setStatus('已拦截：' + fig.reason + '。请换全身图，或在设置里关闭「严格要求全身图」', true);
      }

      if (!targets.length) {
        pushMessage('agent', '「' + asset.name + '」已放进素材库`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
