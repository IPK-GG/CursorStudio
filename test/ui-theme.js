const fs = require('fs');
const port = Number(process.argv[2] || 9275);
const url = process.argv[3] || 'http://127.0.0.1:8787/';
(async () => {
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({id, method: m, params: p||{}})); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 2400));

  const read = async () => (await send('Runtime.evaluate', {
    expression: "(function(){var h=document.documentElement;var b=getComputedStyle(document.body).backgroundColor;return JSON.stringify({theme:h.getAttribute('data-theme'),bg:b,title:(document.getElementById('stage-title')||{}).textContent,btn:(document.getElementById('btn-theme')||{}).textContent});})()",
    returnByValue: true
  })).result.result.value;

  const before = JSON.parse(await read());
  console.log('初始: ' + JSON.stringify(before));

  await send('Runtime.evaluate', { expression: "document.getElementById('btn-theme').click()" });
  await new Promise(r => setTimeout(r, 400));
  const dark = JSON.parse(await read());
  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('Z:/Project/创意光标/test/out/ui-dark.png', Buffer.from(shot1.result.data, 'base64'));
  console.log('切换后: ' + JSON.stringify(dark));

  await send('Runtime.evaluate', { expression: "document.getElementById('btn-theme').click()" });
  await new Promise(r => setTimeout(r, 400));
  const light = JSON.parse(await read());
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('Z:/Project/创意光标/test/out/ui-light.png', Buffer.from(shot2.result.data, 'base64'));
  console.log('再切换: ' + JSON.stringify(light));

  const ok = dark.theme === 'dark' && light.theme === 'light' && dark.bg !== light.bg;
  console.log(ok ? 'THEME-OK' : 'THEME-FAIL');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
