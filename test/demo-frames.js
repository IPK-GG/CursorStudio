/**
 * demo-frames.js —— 给「多素材动画帧」拍一张实拍图
 *
 *   node test/demo-frames.js [port]
 *
 * 往页面里塞两张素材 → 把第一张加成第二帧 → 截图，用于 README/提测证据。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const OUT = path.join(__dirname, 'out');
const FIX = path.join(__dirname, 'fixtures');
const PAGE = 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function assetCount(c) {
  const r = await c.send('Runtime.evaluate', {
    expression: '(window.CS_UI && window.CS_UI.app) ? window.CS_UI.app.state.assets.length : -1',
    returnByValue: true
  });
  return (r.result && r.result.result && r.result.result.value);
}

async function waitForChrome() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch (e) { /* 等 */ }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来');
}

async function pageTarget() {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const p = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (p) return p;
    await sleep(250);
  }
  throw new Error('没有 page target');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    const problems = [];
    ws.onopen = () => resolve({
      problems,
      send(method, params) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params: params || {} }));
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时: ' + method)); } }, 60000);
        });
      }
    });
    ws.onerror = (e) => reject(new Error('ws: ' + (e && e.message)));
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails || {};
        problems.push('异常: ' + ((d.exception && d.exception.description) || d.text));
      }
    };
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const version = await waitForChrome();
  const c = await connect((await pageTarget()).webSocketDebuggerUrl);

  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('DOM.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: PAGE });
  await sleep(1800);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  const inputNode = q.result.nodeId;

  const files = ['alpha-heart.png', 'gradient-face.png'];
  for (const name of files) {
    const before = await assetCount(c);
    await c.send('DOM.setFileInputFiles', { nodeId: inputNode, files: [path.join(FIX, name)] });
    // 有些 Chrome 版本会自动派发 change；再手动派发一次会把同一张图加两遍
    await sleep(400);
    if ((await assetCount(c)) === before) {
      await c.send('Runtime.evaluate', {
        expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))"
      });
    }
    for (let i = 0; i < 80; i++) {
      const r = await c.send('Runtime.evaluate', {
        expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '0';" +
          "return String(a.state.assets.length)+'/'+(a.state.running?'1':'0')})()",
        returnByValue: true
      });
      const v = (r.result && r.result.result && r.result.result.value) || '';
      const want = files.indexOf(name) + 1;
      if (v === want + '/0') break;
      await sleep(250);
    }
  }

  // 选中 Arrow，把第一张素材加成第二帧
  const dbg = await c.send('Runtime.evaluate', {
    expression: "(function(){var a=window.CS_UI.app;" +
      "a.selectSlot('Arrow');" +
      "var btns=document.querySelectorAll('#assets .addframe');" +
      "var before=a.state.slots.Arrow.frames.length;" +
      "var err='';" +
      "try{ if(btns.length) btns[0].click(); }catch(e){ err=String(e); }" +
      "return JSON.stringify({buttons:btns.length, before:before, after:a.state.slots.Arrow.frames.length," +
      "assets:a.state.assets.map(function(x){return x.id;}), err:err})})()",
    returnByValue: true
  });
  console.log('点击诊断：' + (dbg.result.result.value || ''));
  await sleep(900);

  const info = await c.send('Runtime.evaluate', {
    expression: "(function(){var a=window.CS_UI.app, s=a.state.slots.Arrow;" +
      "return JSON.stringify({frames:s.frames.length, frameIdx:a.state.frameIndex," +
      "count:(document.getElementById('frame-count')||{}).textContent})})()",
    returnByValue: true
  });
  console.log('帧状态：' + (info.result.result.value || ''));

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'frames-demo.png'), Buffer.from(shot.result.data, 'base64'));

  if (c.problems.length) {
    console.log('页面 JS 问题：');
    c.problems.forEach((p) => console.log('  ' + p));
  }
  console.log('Chrome: ' + version.Browser);
  console.log('截图: test/out/frames-demo.png');
  process.exit(c.problems.length ? 1 : 0);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
