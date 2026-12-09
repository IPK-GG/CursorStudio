/**
 * ai-grid.js —— 17 宫格进度 + 取消 的端到端检查
 *
 *   node test/ai-grid.js <cdp端口> <页面地址>
 *
 * 需要网关以 mock + 延迟启动（AI_MOCK_DELAY_MS=800, AI_CACHE=0）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8787/';
const OUT = path.join(__dirname, 'out');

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
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: URL_TO_OPEN });
  await sleep(2400);

  // 用示例角色，等铺满
  await c.send('Runtime.evaluate', { expression: "window.__AI_SKIP_CONFIRM__=true; window.__AI_NO_AUTOEXPORT__=true;" });
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-demo').click()" });
  await sleep(2000);
  await c.send('Runtime.evaluate', { expression: "var g=document.getElementById('btn-generate'); if (g && !g.hidden) g.click();" });
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})()",
      returnByValue: true
    });
    if (r.result.result.value === 17) break;
  }

  // 第一轮：完整跑完
  console.log('第一轮：完整生成 17 个…');
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });
  let done = 0;
  for (let i = 0; i < 200; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){return document.getElementById('ai-grid-count').textContent;})()",
      returnByValue: true
    });
    const txt = r.result.result.value || '0/17';
    done = Number(txt.split('/')[0]) || 0;
    if (done === 17) break;
  }
  const cells = await c.send('Runtime.evaluate', {
    expression: "(function(){return JSON.stringify({cells:document.querySelectorAll('.ai-cell').length,grid:!document.getElementById('ai-grid').hidden,count:document.getElementById('ai-grid-count').textContent,cancelHidden:document.getElementById('btn-ai-cancel').hidden});})()",
    returnByValue: true
  });
  const st1 = JSON.parse(cells.result.result.value || '{}');
  console.log((st1.cells === 17 && done === 17 ? 'PASS' : 'FAIL') + ' 宫格 17 格且全部完成 | ' + JSON.stringify(st1));
  console.log((st1.cancelHidden === true ? 'PASS' : 'FAIL') + ' 完成后取消按钮隐藏');

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ai-grid-done.png'), Buffer.from(shot.result.data, 'base64'));

  // 第二轮：跑到一半取消
  console.log('第二轮：生成中取消…');
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });
  await sleep(3000);
  const before = await c.send('Runtime.evaluate', {
    expression: "document.getElementById('ai-grid-count').textContent",
    returnByValue: true
  });
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-cancel').click()" });
  await sleep(2000);
  const after = await c.send('Runtime.evaluate', {
    expression: "(function(){return JSON.stringify({count:document.getElementById('ai-grid-count').textContent,status:(document.getElementById('status')||{}).textContent});})()",
    returnByValue: true
  });
  const st2 = JSON.parse(after.result.result.value || '{}');
  const doneBefore = Number((before.result.result.value || '0/17').split('/')[0]);
  const doneAfter = Number((st2.count || '0/17').split('/')[0]);
  console.log('  取消前 ' + doneBefore + ' 个，取消后 ' + doneAfter + ' 个');
  console.log((/已取消/.test(st2.status || '') ? 'PASS' : 'FAIL') + ' 状态提示已取消 | ' + st2.status);
  console.log((doneAfter < 17 ? 'PASS' : 'FAIL') + ' 取消后没有继续跑完');

  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = st1.cells === 17 && done === 17 && st1.cancelHidden === true &&
    /已取消/.test(st2.status || '') && doneAfter < 17 && c.problems.length === 0;
  console.log(ok ? 'AI-GRID-OK' : 'AI-GRID-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL: ' + ((e && e.stack) || e)); process.exit(2); });
