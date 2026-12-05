/**
 * demo-autofill.js —— 验证「导入一张图 → 自动铺满 17 个槽位」并截图
 *
 *   node test/demo-autofill.js <port> [url]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html';
const OUT = path.join(__dirname, 'out');
const FIX = path.join(__dirname, 'fixtures');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForChrome() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
      if (r.ok) return await r.json();
    } catch (e) { /* 等 */ }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来');
}

async function pageTarget() {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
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
  await c.send('Page.navigate', { url: URL_TO_OPEN });
  await sleep(2000);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', {
    nodeId: q.result.nodeId,
    files: [path.join(FIX, 'gradient-face.png')]
  });
  await sleep(500);
  const count = await c.send('Runtime.evaluate', {
    expression: '(window.CS_UI && window.CS_UI.app) ? window.CS_UI.app.state.assets.length : -1',
    returnByValue: true
  });
  if ((count.result.result.value || 0) === 0) {
    await c.send('Runtime.evaluate', {
      expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))"
    });
  }

  let info = null;
  for (let i = 0; i < 120; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';" +
        "var bound=0;for(var k in a.state.slots){if(a.state.slots[k].master)bound++;}" +
        "return JSON.stringify({running:a.state.running,assets:a.state.assets.length,bound:bound," +
        "summary:(document.getElementById('slot-summary')||{}).textContent})})()",
      returnByValue: true
    });
    const raw = r.result.result.value || '';
    if (raw) {
      try {
        info = JSON.parse(raw);
        if (!info.running && info.assets >= 1 && info.bound === 17) break;
      } catch (e) { /* 继续等 */ }
    }
    await sleep(250);
  }

  await sleep(600);
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'autofill.png'), Buffer.from(shot.result.data, 'base64'));

  console.log('Chrome: ' + version.Browser);
  console.log('URL: ' + URL_TO_OPEN);
  console.log('状态: ' + JSON.stringify(info));
  console.log(info && info.bound === 17 ? 'AUTOFILL-OK' : 'AUTOFILL-FAIL');
  process.exit(info && info.bound === 17 ? 0 : 1);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
