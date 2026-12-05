/**
 * cdp-selftest.js —— 用 Chrome DevTools Protocol 跑真实页面
 *
 *   node test/cdp-selftest.js [port] [url]
 *
 * 默认打开 index.html?selftest=1：页面里会跑一遍「合成图 → 导入 → 流水线 → 渲染 → 导包」，
 * 结果写进 <pre id="selftest">，收尾那一行是 '----'。
 * 同时收集页面里的 JS 异常和 console.error —— 页面结构对但脚本报错，这里能抓到。
 *
 * 产物：test/out/browser-result.json、test/out/ui.png（干净截图）
 */
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 9222);
const DEFAULT_URL = 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html?selftest=1';
const URL_TO_OPEN = process.argv[3] || DEFAULT_URL;
const OUT = path.join(__dirname, 'out');
const IS_SELFTEST = URL_TO_OPEN.indexOf('selftest') >= 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForChrome() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch (_) { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来：' + PORT);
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
      problems,
      send(method, params) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params: params || {} }));
          setTimeout(() => {
            if (pending.has(id)) { pending.delete(id); rej(new Error('CDP 超时: ' + method)); }
          }, 60000);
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
        problems.push('异常: ' + ((d.exception && d.exception.description) || d.text));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        problems.push('console.error: ' + msg.params.args.map(a => a.value || a.description || '').join(' '));
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        problems.push('log: ' + msg.params.entry.text + ' @ ' + (msg.params.entry.url || ''));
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
  await c.send('Log.enable');
  await c.send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false
  });
  await c.send('Page.navigate', { url: URL_TO_OPEN });

  let title = '';
  let log = [];
  let finished = false;

  if (IS_SELFTEST) {
    for (let i = 0; i < 240; i++) {
      const r = await c.send('Runtime.evaluate', {
        expression: "(function(){var e=document.getElementById('selftest');" +
          "return document.title+'\\u0000'+(e?e.textContent:'')})()",
        returnByValue: true
      });
      const raw = (r.result && r.result.result && r.result.result.value) || '';
      const at = raw.indexOf('\u0000');
      title = at >= 0 ? raw.slice(0, at) : raw;
      log = (at >= 0 ? raw.slice(at + 1) : '').split('\n');
      if (at >= 0 && raw.indexOf('----', at) >= 0) { finished = true; break; }
      await sleep(250);
    }
  } else {
    await sleep(1500);
    const r = await c.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
    title = (r.result && r.result.result && r.result.result.value) || '';
    finished = true;
  }

  // 截图前把自检浮层藏起来，否则它会盖住下半屏
  await c.send('Runtime.evaluate', {
    expression: "(function(){var d=document.getElementById('selftest');if(d)d.style.display='none';" +
      "window.scrollTo(0,0);})()"
  });
  await sleep(350);
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ui.png'), Buffer.from(shot.result.data, 'base64'));

  // 顺带把设置页和说明页也拍一张，防止路由/样式在这两个视图上崩掉
  for (const view of ['settings', 'about']) {
    await c.send('Runtime.evaluate', { expression: "location.hash = '#/" + view + "'" });
    await sleep(500);
    const s2 = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'view-' + view + '.png'), Buffer.from(s2.result.data, 'base64'));
  }
  await c.send('Runtime.evaluate', { expression: "location.hash = '#/workbench'" });

  const fails = log.filter(l => l.startsWith('FAIL'));
  const pass = finished && fails.length === 0 && c.problems.length === 0;

  const result = {
    chrome: version.Browser,
    url: URL_TO_OPEN,
    title,
    finished,
    pass,
    fails,
    lines: log,
    problems: c.problems,
    screenshot: path.join(OUT, 'ui.png')
  };
  fs.writeFileSync(path.join(OUT, 'browser-result.json'), JSON.stringify(result, null, 2), 'utf8');

  console.log('Chrome: ' + result.chrome);
  console.log('title: ' + (title || '(空)'));
  if (IS_SELFTEST) {
    console.log('--- 页面自检 ---');
    log.forEach(l => console.log('  ' + l));
  }
  if (c.problems.length) {
    console.log('--- 页面 JS 问题 ---');
    c.problems.forEach(p => console.log('  ' + p));
  }
  console.log(pass ? 'BROWSER-SELFTEST-PASS' : 'BROWSER-SELFTEST-FAIL');
  process.exit(pass ? 0 : 1);
})().catch(e => {
  console.error('FAIL: ' + (e && e.stack || e));
  process.exit(2);
});
