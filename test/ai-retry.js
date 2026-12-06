/**
 * ai-retry.js —— 失败重试 + 自动导出的端到端演练（不调 API、不花钱）
 *
 *   node test/ai-retry.js <cdp端口> <页面地址> <下载目录>
 *
 * 流程：故意让 Wait 槽位取图失败 → 应出现「只重跑失败」→ 点它 → 补齐 → 自动导出 zip
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const URL_TO_OPEN = process.argv[3] || 'http://127.0.0.1:8787/';
const DL = process.argv[4] || path.join(__dirname, 'out', 'downloads-retry');
const OUT = path.join(__dirname, 'out');
const FIX = path.join(__dirname, 'fixtures', 'geto.jpg');
const BASE = new URL(URL_TO_OPEN).origin;
const GOOD_URL = BASE + '/test/out/ai-v2-arrow.png';
const BAD_URL = BASE + '/test/out/does-not-exist.png';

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
  await c.send('Runtime.evaluate', { expression: "document.getElementById('file-input').dispatchEvent(new Event('change'))" });

  for (let i = 0; i < 160; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '';var b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return JSON.stringify({running:a.state.running,bound:b})})()",
      returnByValue: true
    });
    try {
      const v = JSON.parse(r.result.result.value || '');
      if (!v.running && v.bound === 17) break;
    } catch (e) { /* 等 */ }
    await sleep(250);
  }

  // 第一轮：Wait 故意给坏地址，其余用已生成的图
  await c.send('Runtime.evaluate', {
    expression: "window.__AI_SKIP_CONFIRM__=true; window.__AI_ONLY__=['Arrow','Wait'];" +
      "window.__AI_LOCAL__=" + JSON.stringify([GOOD_URL, BAD_URL]) + ";"
  });
  console.log('第一轮：Arrow 成功、Wait 故意失败…');
  await c.send('Runtime.evaluate', { expression: "document.getElementById('btn-ai-pose').click()" });

  let st = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,t=0;for(var k in a.state.slots){if(a.state.slots[k].template)t++;}" +
        "var b=document.getElementById('btn-ai-retry');" +
        "return JSON.stringify({tpl:t,retryHidden:b?b.hidden:null,retryText:b?b.textContent:'',failed:a.state.aiFailed||[]})})()",
      returnByValue: true
    });
    st = JSON.parse(r.result.result.value || '{}');
    if (st.failed && st.failed.length) break;
  }
  console.log('  结果：' + JSON.stringify(st));
  const failOk = st && st.tpl === 1 && st.failed.length === 1 && st.retryHidden === false;
  console.log(failOk ? 'PASS 失败被记录，重试按钮出现' : 'FAIL 失败记录/重试按钮不对');

  // 第二轮：点重试，这次给好图
  await c.send('Runtime.evaluate', {
    expression: "window.__AI_LOCAL__=" + JSON.stringify([GOOD_URL]) + ";" +
      "document.getElementById('btn-ai-retry').click()"
  });
  let st2 = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var a=window.CS_UI.app,t=0;for(var k in a.state.slots){if(a.state.slots[k].template)t++;}" +
        "var b=document.getElementById('btn-ai-retry');" +
        "return JSON.stringify({tpl:t,retryHidden:b?b.hidden:null,failed:a.state.aiFailed||[]})})()",
      returnByValue: true
    });
    st2 = JSON.parse(r.result.result.value || '{}');
    if (st2.tpl === 2 && st2.retryHidden) break;
  }
  console.log('  重试后：' + JSON.stringify(st2));
  const retryOk = st2 && st2.tpl === 2 && st2.retryHidden === true && st2.failed.length === 0;
  console.log(retryOk ? 'PASS 重跑补齐，按钮自动隐藏' : 'FAIL 重跑没补齐');

  // 自动导出：等 zip
  let zip = null;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    const all = fs.readdirSync(DL);
    const z = all.filter((f) => f.endsWith('.zip'));
    if (z.length && !all.some((f) => f.endsWith('.crdownload'))) { zip = path.join(DL, z[0]); break; }
  }
  console.log('  自动导出：' + (zip ? path.basename(zip) + '  ' + Math.round(fs.statSync(zip).size / 1024) + ' KB' : '没下载到'));
  const zipOk = !!zip;

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ai-retry-ui.png'), Buffer.from(shot.result.data, 'base64'));

  console.log('Chrome: ' + version.Browser);
  if (c.problems.length) c.problems.forEach((p) => console.log('页面问题：' + p));
  const ok = failOk && retryOk && zipOk && c.problems.length === 0;
  console.log(ok ? 'AI-RETRY-OK' : 'AI-RETRY-FAIL');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
