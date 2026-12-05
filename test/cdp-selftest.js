/**
 * 用 Chrome DevTools Protocol 跑 index.html?selftest=1，把结果抓回来。
 *
 * 为什么不用 --dump-dom：这台机器的 Chrome 上它输出空文件。
 * CDP 还能顺便抓到页面里的 JS 异常和 console.error，自检失败时好定位。
 *
 * 用法（需要有一个带 --remote-debugging-port 的 Chrome 在同一端口上跑着）：
 *   node test/cdp-selftest.js [port]
 * 产物：test/out/browser-result.json、test/out/selftest.png
 */
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const OUT = path.join(__dirname, 'out');
const PAGE = 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html?selftest=1';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForChrome() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch (_) { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error('Chrome 的调试端口没起来：' + PORT);
}

async function firstPageTarget() {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) return page;
    await sleep(250);
  }
  throw new Error('没有可用的 page target');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    const problems = [];

    ws.onopen = () => resolve({
      ws,
      problems,
      send(method, params) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params: params || {} }));
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('CDP 超时: ' + method)); } }, 30000);
        });
      }
    });
    ws.onerror = e => reject(new Error('WebSocket 错误: ' + (e && e.message)));
    ws.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails || {};
        problems.push('异常: ' + (d.exception && d.exception.description || d.text));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        problems.push('console.error: ' + msg.params.args.map(a => a.value || a.description || '').join(' '));
      }
    };
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const version = await waitForChrome();
  const target = await firstPageTarget();
  const c = await connect(target.webSocketDebuggerUrl);

  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: PAGE });

  let title = '';
  let log = [];
  // 注意：title 每通过一项就会被设成 SELFTEST-PASS，不能拿它当“跑完”的信号；
  // 页面在收尾时会往 <pre> 里写一行 '----'，那才是终点。
  for (let i = 0; i < 200; i++) {
    const r = await c.send('Runtime.evaluate', {
      expression: "(function(){var t=document.title,e=document.getElementById('selftest');" +
        "return t+'\\u0000'+(e?e.textContent:'')})()",
      returnByValue: true
    });
    const raw = (r.result && r.result.result && r.result.result.value) || '';
    const at = raw.indexOf('\u0000');
    title = at >= 0 ? raw.slice(0, at) : raw;
    log = (at >= 0 ? raw.slice(at + 1) : '').split('\n');
    if (at >= 0 && raw.indexOf('----', at) >= 0) break;
    await sleep(250);
  }

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  const png = Buffer.from(shot.result.data, 'base64');
  fs.writeFileSync(path.join(OUT, 'selftest.png'), png);

  const finished = log.some(l => l.trim() === '----');
  const fails = log.filter(l => l.startsWith('FAIL'));

  // 自检结束时会选中 Wait 槽位（3 帧），正好把「动画帧」那一块拍下来，
  // 顺便把播放按钮的状态读出来，确认 UI 真的渲染了。
  // 注意：clip 坐标是相对整个页面的，不是视口的；另外自检那个固定定位的调试浮层
  // 会盖住下半屏，截图前得先藏起来。
  let framesUi = null;
  try {
    await c.send('Emulation.setDeviceMetricsOverride', {
      width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false
    });
    await c.send('Runtime.evaluate', {
      expression: "(function(){var d=document.getElementById('selftest');if(d)d.style.display='none';" +
        "window.scrollTo(0,0);})()"
    });
    await sleep(300);

    const full = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'ui.png'), Buffer.from(full.result.data, 'base64'));

    const info = await c.send('Runtime.evaluate', {
      expression: "(function(){" +
        "var w=document.getElementById('frames-wrap'),b=document.getElementById('btn-play');" +
        "if(!w)return null;var r=w.getBoundingClientRect();" +
        "return JSON.stringify({x:r.x+window.scrollX,y:r.y+window.scrollY,w:r.width,h:r.height," +
        "hidden:w.hidden,frames:document.querySelectorAll('#frames .frame').length," +
        "active:document.querySelectorAll('#frames .frame.active').length," +
        "playText:b?b.textContent:'(no button)',playHidden:b?b.hidden:null})})()",
      returnByValue: true
    });
    const raw = info.result && info.result.result && info.result.result.value;
    framesUi = raw ? JSON.parse(raw) : null;
    if (framesUi) {
      const clip = await c.send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: framesUi.x, y: framesUi.y, width: Math.max(40, framesUi.w), height: Math.max(40, framesUi.h), scale: 1 },
        captureBeyondViewport: true
      });
      fs.writeFileSync(path.join(OUT, 'frames-ui.png'), Buffer.from(clip.result.data, 'base64'));
    }
  } catch (e) {
    framesUi = { error: String(e) };
  }

  const result = {
    chrome: version.Browser,
    title,
    finished,
    pass: finished && fails.length === 0,
    lines: log,
    fails,
    problems: c.problems,
    framesUi,
    screenshot: path.join(OUT, 'selftest.png')
  };
  fs.writeFileSync(path.join(OUT, 'browser-result.json'), JSON.stringify(result, null, 2), 'utf8');

  console.log('Chrome: ' + result.chrome);
  console.log('title: ' + (title || '(空)'));
  console.log('--- 页面自检输出 ---');
  log.forEach(l => console.log('  ' + l));
  if (framesUi) {
    console.log('--- 动画帧 UI ---');
    console.log('  ' + JSON.stringify(framesUi));
  }
  if (c.problems.length) {
    console.log('--- 页面里的 JS 问题 ---');
    c.problems.forEach(p => console.log('  ' + p));
  }
  console.log(result.pass && c.problems.length === 0 ? 'BROWSER-SELFTEST-PASS' : 'BROWSER-SELFTEST-FAIL');
  process.exit(result.pass && c.problems.length === 0 ? 0 : 1);
})().catch(e => {
  console.error('FAIL: ' + (e && e.stack || e));
  process.exit(2);
});
