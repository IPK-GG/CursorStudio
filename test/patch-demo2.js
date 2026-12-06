// patch-demo2.js —— 只改 app.js 与 CSS（HTML 已手工改好）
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

edit('styles/app.css', (s) => s + `

.onboard {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 14px 12px;
  padding: 9px 12px;
  border-radius: 10px;
  background: rgba(240, 161, 42, .12);
  border: 1px solid rgba(240, 161, 42, .35);
  font-size: 12px;
  color: var(--ink-soft);
  line-height: 1.5;
}
.onboard b { color: var(--ink); }
.onboard button { margin-left: auto; flex: none; }

.mini-preview { display: inline-flex; gap: 6px; align-items: center; margin-left: 8px; vertical-align: middle; }
.mini-preview i {
  width: 32px; height: 32px; border-radius: 6px; display: inline-block;
  background-position: center; background-size: 32px 32px; background-repeat: no-repeat;
}
.mini-preview .light { background-color: #f6f4ef; border: 1px solid #e4dfd4; }
.mini-preview .dark { background-color: #1a1a20; border: 1px solid #33333d; }
`);

edit('src/ui/app.js', (s) => {
  const demoFn = `
  /** 画一个示例全身角色（不依赖外部图片，file:// 也可用） */
  function drawDemoCharacter() {
    var c = document.createElement('canvas');
    c.width = c.height = 512;
    var g = c.getContext('2d');
    function rr(x, y, w, h, r) {
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
      g.fill();
    }
    var body = '#3a5c8c', dark = '#20304e', skin = '#ffe0ba', hair = '#282834';
    g.fillStyle = dark;
    rr(196, 372, 50, 98, 18); rr(266, 372, 50, 98, 18);
    g.beginPath(); g.ellipse(221, 472, 37, 20, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(291, 472, 37, 20, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = body;
    rr(176, 232, 160, 160, 44);
    rr(132, 246, 58, 104, 26); rr(322, 246, 58, 104, 26);
    g.fillStyle = skin;
    g.beginPath(); g.ellipse(157, 361, 33, 31, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(355, 361, 33, 31, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(256, 176, 116, 116, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = hair;
    g.beginPath(); g.ellipse(256, 112, 106, 62, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1e1e28';
    g.beginPath(); g.ellipse(221, 189, 17, 21, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(291, 189, 17, 21, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.ellipse(226, 183, 6, 7, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(296, 183, 6, 7, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#b45a5a'; g.lineWidth = 6; g.beginPath();
    g.arc(256, 214, 24, 0.3, Math.PI - 0.3); g.stroke();
    return c;
  }

  function loadDemoCharacter() {
    var c = drawDemoCharacter();
    return new Promise(function (resolve) {
      c.toBlob(function (blob) {
        resolve(new File([blob], 'demo-character.png', { type: 'image/png' }));
      }, 'image/png');
    }).then(function (file) { return addFiles([file]); });
  }
`;
  let out = s.replace('  function addFiles(fileList) {', demoFn + '\n  function addFiles(fileList) {');

  out = out.replace(
    /D\.\$\('#btn-ai-pose'\)\.addEventListener\('click', applyAIPoses\);/,
    `D.$('#btn-ai-pose').addEventListener('click', applyAIPoses);

    if (D.$('#btn-demo')) {
      D.$('#btn-demo').addEventListener('click', function () { loadDemoCharacter(); });
    }
    if (D.$('#btn-onboard-close')) {
      D.$('#btn-onboard-close').addEventListener('click', function () {
        try { localStorage.setItem('cs.onboarded', '1'); } catch (e) { /* ignore */ }
        D.$('#onboard').hidden = true;
      });
      try {
        if (!localStorage.getItem('cs.onboarded')) D.$('#onboard').hidden = false;
      } catch (e) { /* ignore */ }
    }`
  );

  out = out.replace(
    /function renderPreview\(\) \{/,
    `function renderPreview() {
    try { renderMiniPreview(); } catch (e) { /* ignore */ }`
  );

  out = out.replace(
    /  function renderSizes\(\) \{/,
    `  /** 真实 32px 预览（浅底 / 深底各一个） */
  function renderMiniPreview() {
    var host = D.$('#mini-preview');
    if (!host) return;
    var slot = selectedSlot();
    var view = slot.frames.length ? frameView(slot, 0) : null;
    if (!view) { host.innerHTML = ''; return; }
    var c = document.createElement('canvas');
    c.width = c.height = 32;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(DRAW.toCanvas(view.pixmap), 0, 0, 32, 32);
    var url = c.toDataURL('image/png');
    host.innerHTML = '<i class="light" style="background-image:url(' + url + ')"></i>' +
      '<i class="dark" style="background-image:url(' + url + ')"></i>';
  }

  function renderSizes() {`
  );

  return out;
});
