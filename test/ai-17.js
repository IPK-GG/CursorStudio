/**
 * ai-17.js —— 真实跑「17 个槽位各生成一张」，然后导出整套并截总览
 *
 *   node test/ai-17.js <cdp端口> <页面地址> <下载目录>
 *
 * 前提：网关已用真实 key 启动（provider=qwen，model=qwen-image-2.0-pro-2026-06-22）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8787/';
const DL = process.argv[4] || path.join(__dirname, 'out', 'downloads-ai17');
const FIX = path.join(__dirname, 'fixtures', 'geto.jpg');
const OUT = path.join(__dirname, 'out');
const ONLY = process.argv[5] ? process.argv[5].split(',') : null;
const LOCAL = process.argv[6] ? process.argv[6].split(',') : null;
const EXPECT = ONLY ? ONLY.length : 17;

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
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('超时: ' + method)); } }, 300000);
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
  fs.mkdirSync(DL, { recursive: true });
  fs.readdirSync(DL).forEach((f) => { try { fs.unlinkSync(path.join(DL, f)); } catch (e) { /* ignore */ } });

  const version = await waitForChrome();
  const c = await connect((await pageTarget()).webSocketDebuggerUrl);

  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('DOM.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url: URL_TO_OPEN });
  await sleep(2200);

  const doc = await c.send('DOM.getDocument', { depth: -1 });
  const q = await c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await c.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIX] });
  await sleep(400);
  await c.send('Runtime.evaluate', {
    expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))"
  });

  for (let i = 0; i < 160; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';var b=0;" +
        "for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return JSON.stringify({running:a.state.running,bound:b})})()",
      returnByValue: true
    });
    try {
      const v = JSON.parse(r.result.result.value || '');
      if (!v.running && v.bound === 17) break;
    } catch (e) { /* 等 */ }
    await sleep(250);
  }

  await c.send('Runtime.evaluate', { expression: 'window.__AI_SKIP_CONFIRM__ = true' });
  if (ONLY) { console.log('只跑：' + ONLY.join(', ')); await c.send('Runtime.evaluate', { expression: 'window.__AI_ONLY__ = ' + JSON.stringify(ONLY) }); }
  if (LOCAL) { console.log('离线重放：' + LOCAL.length + ' 张已生成的图（不调 API）'); await c.send('Runtime.evaluate', { expression: 'window.__AI_LOCAL__ = ' + JSON.stringify(LOCAL) }); }
  console.log('角色已上传，点「AI 换姿势」（' + EXPECT + ' 次调用）…');
  const t0 = Date.now();
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });

  let state = null;
  let last = '';
  for (let i = 0; i < 400; i++) {
    await sleep(3000);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,t=0;for(var k in a.state.slots){if(a.state.slots[k].template)t++;}" +
        "var s=(document.getElementById('status')||{}).textContent||'';return JSON.stringify({tpl:t,status:s})})()",
      returnByValue: true
    });
    state = JSON.parse(r.result.result.value || '{}');
    if (state.status !== last) { last = state.status; console.log('  [' + Math.round((Date.now() - t0) / 1000) + 's] ' + state.status); }
    if (state.tpl >= EXPECT || (/完成|失败/.test(state.status) && /失败|完成/.test(state.status))) break;
  }

  await sleep(800);
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ai-17-ui.png'), Buffer.from(shot.result.data, 'base64'));

  console.log('导出整套…');
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-export-zip').click()" });
  let zip = null;
  for (let i = 0; i < 240; i++) {
    await sleep(300);
    const all = fs.readdirSync(DL);
    const z = all.filter((f) => f.endsWith('.zip'));
    if (z.length && !all.some((f) => f.endsWith('.crdownload'))) { zip = path.join(DL, z[0]); break; }
  }

  console.log('结果：' + JSON.stringify(state));
  console.log('zip：' + (zip ? zip + '  ' + Math.round(fs.statSync(zip).size / 1024) + ' KB' : '没下载到'));
  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  console.log('Chrome: ' + version.Browser);
  const ok = state && state.tpl >= EXPECT && zip && c.problems.length === 0;
  console.log(ok ? 'AI17-OK' : 'AI17-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
