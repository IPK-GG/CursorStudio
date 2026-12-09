const port = Number(process.argv[2] || 9279);
const url = process.argv[3] || 'http://127.0.0.1:8787/';
(async () => {
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const errs = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') errs.push(JSON.stringify(m.params.exceptionDetails).slice(0,160)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise(r => ws.onopen = r);
  const send = (m, p) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({id, method: m, params: p||{}})); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 2400));

  // 在页面里造一个 File，然后往舞台中间派发 drop
  const dropExpr = `(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#3a5c8c'; g.fillRect(60, 80, 136, 120);
    g.beginPath(); g.arc(128, 60, 50, 0, Math.PI*2); g.fillStyle = '#ffe0ba'; g.fill();
    g.beginPath(); g.arc(100, 55, 6, 0, Math.PI*2); g.arc(156, 55, 6, 0, Math.PI*2); g.fillStyle = '#222'; g.fill();
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    const file = new File([blob], 'drop-test.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    const target = document.querySelector('.stage') || document.body;
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return 'dispatched';
  })()`;
  console.log('派发 drop: ' + await ev(dropExpr));

  let assets = 0, bound = 0;
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 250));
    const s = await ev("(function(){var a=window.CS_UI&&window.CS_UI.app;if(!a)return '{}';var b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return JSON.stringify({assets:a.state.assets.length,bound:b});})()");
    try { const v = JSON.parse(s); assets = v.assets; bound = v.bound; } catch (e) {}
    if (assets >= 1 && bound === 17) break;
  }
  console.log('结果: assets=' + assets + ' bound=' + bound);
  console.log((assets >= 1 && bound === 17 ? 'DROP-OK' : 'DROP-FAIL'));
  if (errs.length) console.log('异常: ' + errs.join(' | '));
  process.exit(assets >= 1 && bound === 17 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
