/**
 * ai-flow.js —— 验证「AI 换姿势」链路（配合 mock 网关，零成本）
 *
 *   node test/ai-flow.js <port> <url>
 *
 * 上传一张角色图 → 点「AI 换姿势」→ 等 17 个槽位都被合成 → 截图
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8788/';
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
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时: ' + method)); } }, 120000);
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
  await sleep(2200);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [path.join(FIX, 'gradient-face.png')] });
  await sleep(500);
  const cnt = await c.send('Runtime.evaluate', {
    expression: '(window.CS_UI && window.CS_UI.app) ? window.CS_UI.app.state.assets.length : -1',
    returnByValue: true
  });
  if ((cnt.result.result.value || 0) === 0) {
    await c.send('Runtime.evaluate', { expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))" });
  }

  // 等流水线 + 自动铺满
  for (let i = 0; i < 120; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';" +
        "var b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}" +
        "return JSON.stringify({running:a.state.running,bound:b})})()",
      returnByValue: true
    });
    try {
      const v = JSON.parse(r.result.result.value || '');
      if (!v.running && v.bound === 17) break;
    } catch (e) { /* 等 */ }
    await sleep(250);
  }

  const gw = await c.send('Runtime.evaluate', {
    expression: "document.getElementById('pref-gateway') ? document.getElementById('pref-gateway').value : '(no field)'",
    returnByValue: true
  });
  console.log('网关输入框：' + (gw.result.result.value || '(空)'));

  console.log('点「AI 换姿势」…');
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });

  let state = null;
  for (let i = 0; i < 240; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,t=0;for(var k in a.state.slots){if(a.state.slots[k].template)t++;}" +
        "return JSON.stringify({tpl:t,status:(document.getElementById('status')||{}).textContent})})()",
      returnByValue: true
    });
    state = JSON.parse(r.result.result.value || '{}');
    if (state.tpl === 17) break;
    await sleep(500);
  }

  await sleep(600);
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ai-flow.png'), Buffer.from(shot.result.data, 'base64'));

  console.log('结果：' + JSON.stringify(state));
  console.log('Chrome: ' + version.Browser);
  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = state && state.tpl === 17 && c.problems.length === 0;
  console.log(ok ? 'AI-FLOW-OK' : 'AI-FLOW-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
