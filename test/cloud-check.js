const port = Number(process.argv[2] || 9278);
const URL = process.argv[3] || 'http://127.0.0.1:8787/';
(async () => {
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const errs = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') errs.push(JSON.stringify(m.params.exceptionDetails).slice(0,200)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({id, method: m, params: p||{}})); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: URL });
  await new Promise(r => setTimeout(r, 2400));
  await ev("document.getElementById('btn-demo').click()");
  for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 250)); const n = await ev("(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})()"); if (n === 17) break; }
  const before = await ev("JSON.stringify({disabled:document.getElementById('btn-cloud').disabled,preset:window.CS_UI.app.state.slots.Arrow.preset})");
  console.log('点击前: ' + before);
  await ev("document.getElementById('btn-cloud').click()");
  await new Promise(r => setTimeout(r, 2500));
  const after = await ev("JSON.stringify({preset:window.CS_UI.app.state.slots.Arrow.preset,msgs:Array.from(document.querySelectorAll('.msg')).map(function(m){return m.textContent;}).slice(-2)})");
  console.log('点击后: ' + after);
  const a = JSON.parse(after);
  const ok = a.preset === 'pixel' && a.msgs.some(function (m) { return /云端建议/.test(m); });
  console.log(ok ? 'CLOUD-OK' : 'CLOUD-FAIL');
  if (errs.length) console.log('异常: ' + errs.join(' | '));
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
