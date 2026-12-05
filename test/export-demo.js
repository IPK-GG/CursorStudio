/**
 * export-demo.js —— 在真实页面里跑一遍「上传 → 导出整套主题」，把 zip 落到本地
 *
 *   node test/export-demo.js <port> <url> <下载目录>
 *
 * 用 CDP 的下载拦截把文件存到指定目录，后面 make-preview.py 会拆开它做视觉预览。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html';
const DL = process.argv[4] || path.join(__dirname, 'out', 'downloads');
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
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时: ' + method)); } }, 90000);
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
  fs.mkdirSync(DL, { recursive: true });
  for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f), { force: true });

  const version = await waitForChrome();
  const c = await connect((await pageTarget()).webSocketDebuggerUrl);

  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('DOM.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await c.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  await c.send('Page.navigate', { url: URL_TO_OPEN });
  await sleep(2000);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', {
    nodeId: q.result.nodeId,
    files: [path.join(FIX, 'gradient-face.png')]
  });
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

  // 可选：先点「用模板合成」
  if (process.argv.includes('--template')) {
    await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-template').click()" });
    await sleep(2500);
    const tpl = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].template)b++;}return b;})()",
      returnByValue: true
    });
    console.log('模板合成槽位：' + tpl.result.result.value);
  }

  // 点「下载整套主题」
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-export-zip').click()" });

  let files = [];
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    files = fs.readdirSync(DL).filter((f) => f.endsWith('.zip'));
    if (files.length) break;
  }
  if (!files.length) throw new Error('没有等到下载的 zip');

  const zipPath = path.join(DL, files[0]);
  const size = fs.statSync(zipPath).size;
  console.log('Chrome: ' + version.Browser);
  console.log('下载到: ' + zipPath);
  console.log('大小: ' + (size / 1024).toFixed(1) + ' KB');
  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题: ' + p));
  process.exit(0);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
