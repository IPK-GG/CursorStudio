const port = Number(process.argv[2] || 9280);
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

  console.log('初始: ' + await ev("JSON.stringify({bound:(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})(),genBtn:!document.getElementById('btn-generate').hidden})"));

  await ev("document.getElementById('btn-demo').click()");
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 200));
    const n = await ev("(function(){var a=window.CS_UI.app;return a.state.assets.length;})()");
    if (n >= 1) break;
  }
  await new Promise(r => setTimeout(r, 1200));
  const afterUpload = await ev("JSON.stringify({bound:(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})(),genBtn:!document.getElementById('btn-generate').hidden,empty:!document.getElementById('empty-stage').hidden,bar:!document.getElementById('gen-progress').hidden,label:document.getElementById('gen-label').textContent})");
  console.log('上传后: ' + afterUpload);
  const u = JSON.parse(afterUpload);
  const pass1 = u.bound === 0 && u.genBtn === true && u.empty === true;
  console.log((pass1 ? 'PASS' : 'FAIL') + ' 上传后不自动生成，显示「生成」按钮');

  await ev("document.getElementById('btn-generate').click()");
  await new Promise(r => setTimeout(r, 300));
  const during = await ev("JSON.stringify({bar:!document.getElementById('gen-progress').hidden,label:document.getElementById('gen-label').textContent,width:document.getElementById('gen-fill').style.width})");
  console.log('点击后 300ms: ' + during);
  const d = JSON.parse(during);
  const pass2 = d.bar === true && /生成中|完成/.test(d.label);
  console.log((pass2 ? 'PASS' : 'FAIL') + ' 进度条出现并更新');

  await new Promise(r => setTimeout(r, 2500));
  const done = await ev("JSON.stringify({bound:(function(){var a=window.CS_UI.app,b=0;for(var k in a.state.slots){if(a.state.slots[k].master)b++;}return b;})(),tpl:(function(){var a=window.CS_UI.app,c=0;for(var k in a.state.slots){if(a.state.slots[k].template)c++;}return c;})(),bar:!document.getElementById('gen-progress').hidden,status:(document.getElementById('status')||{}).textContent})");
  console.log('完成后: ' + done);
  const f = JSON.parse(done);
  const pass3 = f.bound === 17;
  console.log((pass3 ? 'PASS' : 'FAIL') + ' 生成后 17 个槽位铺满');
  const pass4 = f.tpl === 17;
  console.log((pass4 ? 'PASS' : 'FAIL') + ' 生成的是「角色 + 符号」合成图 | tpl=' + f.tpl);

  if (errs.length) console.log('异常: ' + errs.join(' | '));
  const ok = pass1 && pass2 && pass3 && pass4 && errs.length === 0;
  console.log(ok ? 'GEN-OK' : 'GEN-FAIL');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
