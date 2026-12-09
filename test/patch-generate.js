// patch-generate.js —— 显式「生成」按钮 + 动态进度条
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const helpers = `
  /* ------------------------------------------------ 进度条 */

  function showProgress(label) {
    var box = D.$('#gen-progress');
    if (!box) return;
    box.hidden = false;
    var fill = D.$('#gen-fill');
    if (fill) fill.style.width = '0%';
    if (D.$('#gen-label')) D.$('#gen-label').textContent = label || '0%';
  }

  function setProgress(ratio, label) {
    var fill = D.$('#gen-fill');
    if (fill) fill.style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
    if (label && D.$('#gen-label')) D.$('#gen-label').textContent = label;
  }

  function hideProgress() {
    var box = D.$('#gen-progress');
    if (box) box.hidden = true;
  }

  /** 把当前素材按算好的样式铺到 17 个槽位，带进度 */
  function generateAllSlots(asset) {
    var a = asset || activeAsset();
    if (!a || !a.subject || !a.lastRun) { D.toast('先放一张图进来'); return Promise.resolve(); }
    var style = a.lastRun.style;
    var preset = a.lastRun.preset;
    var total = S.ORDER.length;
    showProgress('生成中…');
    return new Promise(function (resolve) {
      var i = 0;
      (function step() {
        if (i >= total) { resolve(); return; }
        var id = S.ORDER[i];
        var slot = state.slots[id];
        slot.assetId = a.id;
        slot.frames = [a.id];
        slot.style = JSON.parse(JSON.stringify(style));
        slot.preset = preset;
        slot.cache.clear();
        slot.hotspotManual = false;
        slot.hotspotMode = S.byId(id).kind;
        slot.hotspotUV = null;
        applyMaster(slot);
        i++;
        setProgress(i / total, '生成中 ' + i + '/' + total);
        setTimeout(step, 16);
      })();
    }).then(function () {
      state.selected = 'Arrow';
      applyMaster(state.slots.Arrow);
      renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
      setProgress(1, '完成 17/17');
      setTimeout(hideProgress, 600);
      setStatus('已生成 17 个光标：先看效果，满意再导出');
      D.toast('生成完成，可以看效果了');
    });
  }

`;

// 1) 帮助函数插到 renderPreview 之前
s = s.replace('  function renderPreview() {', helpers + '  function renderPreview() {');

// 2) 空态：有素材但没生成时提示 + 显示生成按钮
s = s.replace(
  /    if \(empty\) empty\.hidden = has;/,
  `    if (empty) {
      empty.hidden = has;
      if (!has) {
        var lastAsset = state.assets[state.assets.length - 1];
        var ready = !!(lastAsset && lastAsset.subject && lastAsset.lastRun);
        var big = empty.querySelector('.big');
        var sub = empty.querySelector('.sub');
        var gbtn = D.$('#btn-generate');
        if (big) big.textContent = ready ? '图片已就绪，点下面生成' : '先放一张图进来';
        if (sub) sub.textContent = ready
          ? '生成 17 个光标大约 1 秒；生成后再挑风格、看效果、导出'
          : '任意图片都行——它会自动抠图、裁切、挑风格、定热点。';
        if (gbtn) gbtn.hidden = !ready;
      }
    }`
);

// 3) 上传后默认只入库，不自动铺满（可在设置里打开自动生成）
s = s.replace(
  /          var opts = guessed\[fileIndex\]\r?\n            \? \{ slotId: guessed\[fileIndex\] \}\r?\n            : \(batchHasMapping \? \{ noBind: true \} : \{\}\);/,
  `          var manual = !(SET.prefs && SET.prefs.autoGenerate);
          var opts = manual ? { noBind: true }
            : (guessed[fileIndex]
              ? { slotId: guessed[fileIndex] }
              : (batchHasMapping ? { noBind: true } : {}));`
);

// 4) 绑定生成按钮
s = s.replace(
  /    if \(D\.\$\('#btn-demo'\)\) \{/,
  `    if (D.$('#btn-generate')) {
      D.$('#btn-generate').addEventListener('click', function () {
        var a = activeAsset() || state.assets[state.assets.length - 1];
        generateAllSlots(a);
      });
    }

    if (D.$('#btn-demo')) {`
);

// 5) 流水线六步驱动进度条
s = s.replace(
  /  function updateStep\(step\) \{/,
  `  function updateStep(step) {
    try {
      var order = ['look', 'cut', 'focus', 'style', 'hotspot', 'render'];
      var idx = order.indexOf(step.id);
      if (idx >= 0) {
        if (step.status === 'running') showProgress('分析中…');
        var done = state.steps.filter(function (x) { return x.status === 'done'; }).length;
        setProgress(Math.min(1, done / 6), '分析中 ' + done + '/6');
        if (done === 6) setTimeout(hideProgress, 600);
      }
    } catch (e) { /* ignore */ }`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched generate');
