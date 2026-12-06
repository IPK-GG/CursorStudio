/**
 * ai-resume.js —— 断点续跑验证（不调 API、不花钱）
 *
 * 1) 生成 2 个槽位 → 2) 刷新页面 → 3) 重新上传同一张图 → 应自动恢复这 2 个光标
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8787/';
const OUT = path.join(__dirname, 'out');
const FIX = path.join(__dirname, 'fixtures', 'geto.jpg');
const BASE = new URL(URL_TO_OPEN).origin;
const GOOD_URL = BASE + '/test/out/ai-v2-arrow.png';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForChrome() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch('http://127.0.0.1:' + PORT + '/json/version'); if (r.ok) return await r.json(); } catch (e) { /* 等 */ }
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
    let seq = 0; const pending = new Map(); const problems = [];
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
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails || {};
        problems.push('异常: ' + ((d.exception && d.exception.description) || d.text));
      }
    };
  });
}

async function upload(c) {
  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIX] });
  await sleep(400);
  await c.send('Runtime.evaluate', { expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))" });
}

async function waitBound17(c) {
  for (let i = 0; i < 160; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';var b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return JSON.stringify({running:a.state.running,bound:b})})()",
      returnByValue: true
    });
    try { const v = JSON.parse(r.result.result.value || ''); if (!v.running && v.bound === 17) return true; } catch (e) { /* 等 */ }
    await sleep(250);
  }
  return false;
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
  await upload(c);
  console.log('已上传：' + (await waitBound17(c) ? '17 个槽位就绪' : '槽位没铺满'));

  await c.send('Runtime.evaluate', {
    expression: "window.__AI_SKIP_CONFIRM__=true;window.__AI_NO_AUTOEXPORT__=true;" +
      "window.__AI_ONLY__=['Arrow','IBeam'];" +
      "window.__AI_LOCAL__=" + JSON.stringify([GOOD_URL]) + ";"
  });
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });

  let tpl = 0;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', {
      expression: "window.CS_UI.app.state.slots.Arrow.template?1:0",
      returnByValue: true
    });
    tpl = r.result.result.value || 0;
    if (tpl) break;
  }
  await sleep(2000);   // 等 IndexedDB 写完
  console.log('第一轮生成：' + (tpl ? 'Arrow 有模板' : '没生成'));
  const firstOk = !!tpl;

  console.log('刷新页面…');
  await c.send('Page.reload', { ignoreCache: false });
  await sleep(2500);
  await upload(c);
  await waitBound17(c);
  await sleep(1500);

  const r = await c.send('Runtime.evaluate', {
    expression: "(function(){var a=window.CS_UI.app,t=[];for(var k in a.state.slots){if(a.state.slots[k].template)t.push(k);}" +
      "return JSON.stringify({templates:t,status:(document.getElementById('status')||{}).textContent})})()",
    returnByValue: true
  });
  const res = JSON.parse(r.result.result.value || '{}');
  console.log('刷新后：' + JSON.stringify(res));
  const restored = (res.templates || []).length >= 2;

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ai-resume-ui.png'), Buffer.from(shot.result.data, 'base64'));

  console.log('Chrome: ' + version.Browser);
  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = firstOk && restored && c.problems.length === 0;
  console.log(ok ? 'AI-RESUME-OK' : 'AI-RESUME-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL: ' + ((e && e.stack) || e)); process.exit(2); });
