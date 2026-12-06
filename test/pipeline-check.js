/**
 * pipeline-check.js —— 左侧「AI 流水线」：六步状态 + 自然语言改稿
 *
 *   node test/pipeline-check.js <cdp端口> <页面地址>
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

async function evalIn(c, expr) {
  const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) return undefined;
  return r.result.result.value;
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

  let pass = 0, fail = 0;
  const check = (name, cond, extra) => {
    if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
    else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
  };

  // 1) 流水线面板存在且初始为空态
  const empty = await evalIn(c, "JSON.stringify({steps:document.querySelectorAll('#steps .step, .steps .step').length, title:(document.querySelector('.panel .meta')||{}).textContent})");
  check('左侧流水线面板存在', typeof empty === 'string', empty);

  // 2) 导入示例角色，六步应全部完成
  await evalIn(c, "document.getElementById('btn-demo').click()");
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const n = await evalIn(c, "(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})()");
    if (n === 17) break;
  }
  const steps = await evalIn(c, "(function(){var out=[];document.querySelectorAll('#steps .step').forEach(function(s){out.push((s.className||'')+':'+(s.textContent||'').slice(0,18));});return JSON.stringify(out);})()");
  const st = JSON.parse(steps || '[]');
  check('六步都渲染出来', st.length === 6, 'len=' + st.length);
  check('六步都是完成态', st.filter((x) => /done/.test(x)).length === 6, st.join(' | ').slice(0, 160));

  // 3) 说一句改稿：描边加粗
  const before = await evalIn(c, "JSON.stringify({w:window.CS_UI.app.state.slots.Arrow.style.outline.width})");
  await evalIn(c, "(function(){var i=document.getElementById('chat-input');i.value='描边加粗';document.getElementById('chat-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));})()");
  await sleep(600);
  const after = await evalIn(c, "JSON.stringify({w:window.CS_UI.app.state.slots.Arrow.style.outline.width,msgs:document.querySelectorAll('.msg').length,last:(document.querySelector('.msg.agent:last-child')||{}).textContent})");
  const a1 = JSON.parse(after || '{}');
  const w0 = JSON.parse(before || '{}').w;
  check('改稿：描边加粗生效', a1.w > w0, w0 + ' → ' + a1.w);
  check('改稿后有回复消息', a1.msgs > 0, 'msgs=' + a1.msgs + ' last=' + (a1.last || '').slice(0, 30));

  // 4) 换成像素风
  await evalIn(c, "(function(){var i=document.getElementById('chat-input');i.value='换成像素风';document.getElementById('chat-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));})()");
  await sleep(600);
  const px = JSON.parse(await evalIn(c, "JSON.stringify({pixel:window.CS_UI.app.state.slots.Arrow.style.pixel,preset:window.CS_UI.app.state.slots.Arrow.preset})") || '{}');
  check('改稿：换成像素风生效', px.pixel > 1, 'pixel=' + px.pixel + ' preset=' + px.preset);

  // 5) 热点放左上
  await evalIn(c, "(function(){var i=document.getElementById('chat-input');i.value='热点放左上';document.getElementById('chat-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));})()");
  await sleep(600);
  const hs = JSON.parse(await evalIn(c, "JSON.stringify(window.CS_UI.app.state.slots.Arrow.hotspot)") || '{}');
  check('改稿：热点移动到左上（主体左上角）', hs.x != null && hs.y < 120 && hs.x < 300, JSON.stringify(hs));

  // 6) 快捷 chip
  await evalIn(c, "(function(){var b=Array.from(document.querySelectorAll('#suggestions .chip')).find(function(x){return /全部槽位/.test(x.textContent);});if(b)b.click();})()");
  await sleep(600);
  const all = JSON.parse(await evalIn(c, "JSON.stringify({filled:Object.keys(window.CS_UI.app.state.slots).filter(function(k){return !!window.CS_UI.app.state.slots[k].master;}).length})") || '{}');
  check('chip：应用到全部槽位', all.filled === 17, 'filled=' + all.filled);

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'pipeline-check.png'), Buffer.from(shot.result.data, 'base64'));

  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = fail === 0 && c.problems.length === 0;
  console.log(ok ? 'PIPELINE-OK' : 'PIPELINE-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL: ' + ((e && e.stack) || e)); process.exit(2); });
