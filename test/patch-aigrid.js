// patch-aigrid.js —— 17 宫格进度 + 取消
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

function edit(file, fn) {
  const p = path.join(root, file);
  const src = fs.readFileSync(p, 'utf8');
  const out = fn(src);
  if (out === src) { console.log('!! 未变化: ' + file); process.exitCode = 1; return; }
  fs.writeFileSync(p, out, 'utf8');
  console.log('改好: ' + file);
}

// ---------- CSS ----------
edit('styles/app.css', (s) => s + `

.ai-grid { margin: 12px 22px 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: #fff; }
.ai-grid-head { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--ink-soft); margin-bottom: 8px; }
.ai-grid-head b { color: var(--ink); font-size: 13px; }
.ai-grid-head .btn { margin-left: auto; }
.ai-cells { display: grid; grid-template-columns: repeat(9, 1fr); gap: 6px; }
.ai-cell {
  position: relative; aspect-ratio: 1; border-radius: 8px; border: 1px solid var(--line);
  background: #faf8f3 center/contain no-repeat; display: flex; align-items: flex-end;
  justify-content: center; font-size: 9px; color: var(--muted); overflow: hidden;
}
.ai-cell b { position: relative; z-index: 2; padding: 1px 3px; background: rgba(255,255,255,.75); border-radius: 4px; }
.ai-cell.running { border-color: var(--amber); box-shadow: 0 0 0 2px rgba(240,161,42,.25) inset; }
.ai-cell.running::after {
  content: ''; position: absolute; inset: 0;
  background: linear-gradient(90deg, transparent, rgba(240,161,42,.18), transparent);
  animation: ai-sweep 1.2s linear infinite;
}
@keyframes ai-sweep { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
.ai-cell.done { border-color: #b7e2c6; }
.ai-cell.failed { border-color: #f0b4ac; background-color: #fdf1ef; }
`);

// ---------- app.js ----------
edit('src/ui/app.js', (s) => {
  const helpers = `
  /* ------------------------------------------------ AI 17 宫格进度 */

  var aiAbort = null;

  function thumbFromPixmap(pix, size) {
    var s = size || 56;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(DRAW.toCanvas(pix), 0, 0, s, s);
    return c.toDataURL('image/png');
  }

  function aiGridShow(tasks) {
    var grid = D.$('#ai-grid');
    var cells = D.$('#ai-cells');
    if (!grid || !cells) return;
    grid.hidden = false;
    cells.innerHTML = '';
    tasks.forEach(function (t) {
      var cell = D.el('div', { class: 'ai-cell', dataset: { id: String(t.id || t.pose) } });
      var label = D.el('b', { text: String(t.id || t.pose) });
      cell.appendChild(label);
      cells.appendChild(cell);
    });
    D.$('#ai-grid-count').textContent = '0/' + tasks.length;
    D.$('#btn-ai-cancel').hidden = false;
    D.$('#btn-ai-grid-close').hidden = true;
  }

  function aiCellUpdate(id, state, thumbUrl) {
    var cells = D.$('#ai-cells');
    if (!cells) return;
    var cell = cells.querySelector('.ai-cell[data-id="' + id + '"]');
    if (!cell) return;
    cell.className = 'ai-cell ' + state;
    if (thumbUrl) cell.style.backgroundImage = 'url(' + thumbUrl + ')';
    var done = cells.querySelectorAll('.ai-cell.done, .ai-cell.failed').length;
    D.$('#ai-grid-count').textContent = done + '/' + cells.children.length;
  }

  function aiGridFinish() {
    if (aiAbort) aiAbort.stop = true;
    aiAbort = null;
    if (D.$('#btn-ai-cancel')) D.$('#btn-ai-cancel').hidden = true;
    if (D.$('#btn-ai-grid-close')) D.$('#btn-ai-grid-close').hidden = false;
  }

  function aiCancel() {
    if (!aiAbort) return;
    aiAbort.stop = true;
    aiAbort.controllers.forEach(function (c) { try { c.abort(); } catch (e) { /* ignore */ } });
    setStatus('已取消：已完成的会保留，未开始的不会继续（也不计费）');
    D.toast('已取消生成');
    aiGridFinish();
  }

`;
  let out = s.replace('  function applyAIPosesInner(opts) {', helpers + '  function applyAIPosesInner(opts) {');

  // 开始前建格子
  out = out.replace(
    /    var finished = 0;/,
    `    aiGridShow(tasks);
    aiAbort = { stop: false, controllers: [] };
    var finished = 0;`
  );

  // 每个任务：取消检查 + AbortController + 完成/失败标记
  out = out.replace(
    /    return runLimited\(tasks, parallel, function \(task, idx\) \{/,
    `    return runLimited(tasks, parallel, function (task, idx) {
      if (aiAbort && aiAbort.stop) return Promise.reject(new Error('已取消'));
      aiCellUpdate(task.id || task.pose, 'running');`
  );

  out = out.replace(
    /        headers: gatewayHeaders\(\),\r?\n        body: JSON\.stringify\(\{ image: image, pose: task\.pose, hint: task\.hint \}\)/,
    `        headers: gatewayHeaders(),
        body: JSON.stringify({ image: image, pose: task.pose, hint: task.hint }),
        signal: (function () { try { var ac = new AbortController(); if (aiAbort) aiAbort.controllers.push(ac); return ac.signal; } catch (e) { return undefined; } })()`
  );

  out = out.replace(
    /        finished\+\+;\r?\n        setStatus\('AI 重画中：' \+ finished \+ '\/' \+ tasks\.length \+ \(task\.id \? '：' \+ task\.id : '：' \+ task\.pose\)\);\r?\n        return pix;/,
    `        finished++;
        aiCellUpdate(task.id || task.pose, 'done', thumbFromPixmap(pix));
        setStatus('AI 重画中：' + finished + '/' + tasks.length + (task.id ? '：' + task.id : '：' + task.pose));
        return pix;`
  );

  // 结束时收尾
  out = out.replace(
    /      state\.aiFailed = failed\.slice\(\);/,
    `      aiGridFinish();
      state.aiFailed = failed.slice();`
  );

  // 取消/关闭按钮
  out = out.replace(
    /    if \(D\.\$\('#btn-demo'\)\) \{/,
    `    if (D.$('#btn-ai-cancel')) {
      D.$('#btn-ai-cancel').addEventListener('click', aiCancel);
    }
    if (D.$('#btn-ai-grid-close')) {
      D.$('#btn-ai-grid-close').addEventListener('click', function () { D.$('#ai-grid').hidden = true; });
    }

    if (D.$('#btn-demo')) {`
  );

  return out;
});
