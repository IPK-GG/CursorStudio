// patch-retry.js —— 补上"完成后的失败记录 + 自动导出 + 重试按钮接线"
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 成功分支：记录失败、更新按钮、自动导出
s = s.replace(
  /setStatus\('AI 重画完成：' \+ applied[\s\S]{0,600}?if \(btn\) \{ btn\.disabled = false; btn\.textContent = label; \}/,
  `state.aiFailed = failed.slice();
      updateAiRetryButton();
      setStatus('AI 重画完成：' + applied + '/' + S.ORDER.length + ' 个光标' +
        (failed.length ? '，失败：' + failed.join('、') + '（可点「只重跑失败」）' : ' · 直接导出整套主题'));
      pushMessage('agent', 'AI 换姿势完成：' + applied + ' 个槽位。不满意可以再点一次重抽。');
      if (btn) { btn.disabled = false; btn.textContent = label; }

      var skipExport = (typeof window !== 'undefined' && window.__AI_NO_AUTOEXPORT__);
      if (!skipExport && (!SET.prefs || SET.prefs.autoExport !== false)) {
        setTimeout(function () { exportTheme(); }, 700);
      }`
);

// 2) 重试按钮接线
s = s.replace(
  /D\.\$\('#btn-ai-pose'\)\.addEventListener\('click', applyAIPoses\);/,
  "D.$('#btn-ai-pose').addEventListener('click', applyAIPoses);\n    D.$('#btn-ai-retry').addEventListener('click', function () { applyAIPoses({ only: state.aiFailed.slice() }); });"
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
