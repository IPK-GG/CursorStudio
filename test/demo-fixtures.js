/**
 * demo-fixtures.js —— 用真实感的测试图跑一遍页面，逐张截图
 *
 *   node test/demo-fixtures.js [port]
 *
 * 通过 CDP 往 <input type=file> 里塞文件，等流水线跑完，记录 agent 的判断，并截图。
 * 这是「任意图片都能生成」这句话的证据：渐变底、杂乱底、透明底、类照片各来一张。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const OUT = path.join(__dirname, 'out');
const FIX = path.join(__dirname, 'fixtures');
const PAGE = 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html';

const sleep = ms => new Promise(r => setTimeout(r, ms));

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
    } catch (_) { /* 等 */ }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来');
}

async function pageTarget() {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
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
    ws.onerror = e => reject(new Error('ws: ' + (e && e.message)));
    ws.onmessage = ev => {
      let m;
      try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails || {};
        problems.push('异常: ' + ((d.exception && d.exception.description) || d.text));
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        problems.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' '));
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
  await c.send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false
  });
  await c.send('Page.navigate', { url: PAGE });
  await sleep(1800);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const rootId = doc.result.root.nodeId;
  const q = await c.send('DOM.querySelector', { nodeId: rootId, selector: '#file-input' });
  const inputNode = q.result.nodeId;

  const only = process.argv[3] || '';
  const files = fs.readdirSync(FIX).filter(f => f.endsWith('.png') && (!only || f === only)).sort();
  const report = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const before = await assetCount(c);
    await c.send('DOM.setFileInputFiles', { nodeId: inputNode, files: [path.join(FIX, file)] });
    // 有些 CDP/Chrome 版本会自动派发 change；重复派发会把同一张图加两遍
    await sleep(400);
    if ((await assetCount(c)) === before) {
      await c.send('Runtime.evaluate', {
        expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))"
      });
    }

    // 等流水线结束：running === false 且素材数增加
    let info = null;
    for (let t = 0; t < 120; t++) {
      const r = await c.send('Runtime.evaluate', {
        expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';" +
          "var s=a.state;return JSON.stringify({running:s.running,assets:s.assets.length," +
          "asset:s.assets.length?s.assets[s.assets.length-1].name:''," +
          "bg:s.assets.length&&s.assets[s.assets.length-1].lastRun?s.assets[s.assets.length-1].lastRun.analysis.background.kind:''," +
          "preset:s.assets.length&&s.assets[s.assets.length-1].lastRun?s.assets[s.assets.length-1].lastRun.preset:''," +
          "subject:s.assets.length&&s.assets[s.assets.length-1].lastRun?JSON.stringify(s.assets[s.assets.length-1].lastRun.box):''," +
          "steps:s.steps.map(function(x){return x.status}).join(',')})})()",
        returnByValue: true
      });
      const raw = (r.result && r.result.result && r.result.result.value) || '';
      if (raw) {
        try {
          info = JSON.parse(raw);
          if (!info.running && info.steps.split(',').every(s => s === 'done' || s === 'warn') &&
              info.assets === i + 1) break;
        } catch (_) { /* 继续等 */ }
      }
      await sleep(250);
    }

    await sleep(500);
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    const outName = 'demo-' + (i + 1) + '.png';
    fs.writeFileSync(path.join(OUT, outName), Buffer.from(shot.result.data, 'base64'));
    report.push({ file, screenshot: outName, info });
    console.log('  ' + file + ' → ' + outName + '  ' + JSON.stringify({
      bg: info && info.bg, preset: info && info.preset, subject: info && info.subject
    }));
  }

  fs.writeFileSync(path.join(OUT, 'demo-report.json'),
    JSON.stringify({ chrome: version.Browser, report, problems: c.problems }, null, 2), 'utf8');
  if (c.problems.length) {
    console.log('--- 页面 JS 问题 ---');
    c.problems.forEach(p => console.log('  ' + p));
  }
  console.log('DEMO-' + (c.problems.length ? 'FAIL' : 'PASS'));
  process.exit(c.problems.length ? 1 : 0);
})().catch(e => {
  console.error('FAIL: ' + (e && e.stack || e));
  process.exit(2);
});
