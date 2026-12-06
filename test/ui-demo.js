/**
 * ui-demo.js —— 示例角色 / 32px 预览 / 全身拦截 的端到端检查（无需网关）
 *
 *   node test/ui-demo.js <cdp端口> <页面地址>
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8787/';
const OUT = path.join(__dirname, 'out');
const HEAD_FIX = path.join(__dirname, 'fixtures', 'head-only.png');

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

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const version = await waitForChrome();
  const c = await connect((await pageTarget()).webSocketDebuggerUrl);
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('DOM.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: URL_TO_OPEN });
  await sleep(2400);

  // 1) 引导条
  const onboard = await c.send('Runtime.evaluate', {
    expression: "(function(){var o=document.getElementById('onboard');return o?(!o.hidden):null;})()",
    returnByValue: true
  });
  const onboardShown = onboard.result.result.value === true;
  console.log((onboardShown ? 'PASS' : 'FAIL') + ' 首次提示可见');

  // 2) 点示例角色
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-demo').click()" });
  let bound = 0;
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return JSON.stringify({bound:b,running:a.state.running});})()",
      returnByValue: true
    });
    const v = JSON.parse(r.result.result.value || '{}');
    bound = v.bound || 0;
    if (!v.running && bound === 17) break;
  }
  console.log((bound === 17 ? 'PASS' : 'FAIL') + ' 示例角色生成 17 个光标 | bound=' + bound);

  const fig = await c.send('Runtime.evaluate', {
    expression: "(function(){var a=window.CS_UI.app;var x=a.state.assets[0]||{};return JSON.stringify(x.figure||null);})()",
    returnByValue: true
  });
  const figObj = JSON.parse(fig.result.result.value || 'null');
  console.log((figObj && figObj.level === 'ok' ? 'PASS' : 'FAIL') + ' 示例角色被判为全身 | ' + JSON.stringify(figObj && figObj.metrics));

  // 3) 32px 预览
  const mini = await c.send('Runtime.evaluate', {
    expression: "document.getElementById('mini-preview').innerHTML.length",
    returnByValue: true
  });
  console.log((mini.result.result.value > 0 ? 'PASS' : 'FAIL') + ' 32px 预览已渲染');

  // 4) 上传头像图 → 应被拦截
  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [HEAD_FIX] });
  await sleep(400);
  await c.send('Runtime.evaluate', { expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))" });
  await sleep(2500);

  const after = await c.send('Runtime.evaluate', {
    expression: "(function(){var a=window.CS_UI.app;var out={bound:0,fig:null,status:(document.getElementById('status')||{}).textContent};" +
      "for(var k in a.state.slots){if(a.state.slots[k].master)out.bound++;}" +
      "var last=a.state.assets[a.state.assets.length-1];out.fig=last&&last.figure||null;return JSON.stringify(out);})()",
    returnByValue: true
  });
  const st = JSON.parse(after.result.result.value || '{}');
  const blocked = st.fig && st.fig.level === 'warn' && /拦截/.test(st.status || '');
  console.log((blocked ? 'PASS' : 'FAIL') + ' 头像图被拦截 | ' + JSON.stringify(st.fig) + ' status=' + st.status);

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ui-demo.png'), Buffer.from(shot.result.data, 'base64'));

  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = onboardShown && bound === 17 && figObj && figObj.level === 'ok' && mini.result.result.value > 0 && blocked && c.problems.length === 0;
  console.log(ok ? 'UI-DEMO-OK' : 'UI-DEMO-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL: ' + ((e && e.stack) || e)); process.exit(2); });
