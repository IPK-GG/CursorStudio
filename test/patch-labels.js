// patch-labels.js —— AI 宫格 / 状态 / 舞台标题改成中文名
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 宫格格子标签
s = s.replace(
  "var label = D.el('b', { text: String(t.id || t.pose) });",
  "var labelText = t.id ? ((S.byId(t.id) || {}).label || t.id) : String(t.pose);\n      var label = D.el('b', { text: labelText });"
);

// 生成中的状态
s = s.replace(
  "setStatus('AI 重画中：' + finished + '/' + tasks.length + (task.id ? '：' + task.id : '：' + task.pose));",
  "setStatus('AI 重画中：' + finished + '/' + tasks.length + (task.id ? '：' + ((S.byId(task.id) || {}).label || task.id) : '：' + task.pose));"
);

// 失败列表也显示中文
s = s.replace(
  "(failed.length ? '，失败：' + failed.join('、') + '（可点「只重跑失败」）' : ' · 直接导出整套主题'));",
  "(failed.length ? '，失败：' + failed.map(function (id) { return (S.byId(id) || {}).label || id; }).join('、') + '（可点「只重跑失败」）' : ' · 直接导出整套主题'));"
);

// 失败消息
s = s.replace(
  "pushMessage('agent', tasks[i].id + ' 失败：' + msg.slice(0, 140));",
  "pushMessage('agent', ((S.byId(tasks[i].id) || {}).label || tasks[i].id) + ' 失败：' + msg.slice(0, 140));"
);

// 舞台标题：中文名即可
s = s.replace(
  "D.$('#stage-title').textContent = S.byId(state.selected).label + ' · ' + state.selected;",
  "D.$('#stage-title').textContent = S.byId(state.selected).label;"
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched labels');
