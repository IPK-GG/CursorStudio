/**
 * cdp-selftest.js —— 用 Chrome DevTools Protocol 跑真实页面（跨平台）
 *
 *   node test/cdp-selftest.js                       # 连已开着的 9222
 *   node test/cdp-selftest.js --launch              # 自己拉起 Chrome（CI 用）
 *   node test/cdp-selftest.js --url http://127.0.0.1:8080/index.html?selftest=1
 *   node test/cdp-selftest.js 9222 file:///...      # 兼容旧用法
 *
 * 页面里的自检会写进 <pre id="selftest">，收尾一行是 '----'。
 * 同时收集 JS 异常与 console.error，并给工作台/设置/说明三个视图拍照。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_URL = 'file:///Z:/Project/%E5%88%9B%E6%84%8F%E5%85%89%E6%A0%87/index.html?selftest=1';

function parseArgs(argv) {
  const out = { port: 9222, url: DEFAULT_URL, launch: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--launch') out.launch = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--url') out.url = argv[++i];
    else if (/^\d+$/.test(a)) out.port = Number(a);
    else if (a.indexOf('://') > 0) out.url = a;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const PORT = args.port;
const URL_TO_OPEN = args.url;
const IS_SELFTEST = URL_TO_OPEN.indexOf('selftest') >= 0;
/** 反向验收：生产环境应按环境开关屏蔽 ?selftest=1 */
const EXPECT_BLOCKED = process.argv.includes('--expect-blocked');
const OUT = path.join(__dirname, 'out');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (e) { /* ignore */ }
  }
  return null;
}

function launchChrome() {
  const chrome = findChrome();
  if (!chrome) throw new Error('找不到 Chrome / Edge，可用 CHROME_PATH 指定');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cdp-'));
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore' });
  return { child, profile, chrome };
}

async function waitForChrome() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
      if (r.ok) return await r.json();
    } catch (e) { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来：' + PORT);
}

async function firstPageTarget() {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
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
    ws.onerror = (e) => reject(new Error('WebSocket 错误: ' + (e && e.message)));
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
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
        problems.push('console.error: ' + msg.params.args.map((a) => a.value || a.description || '').join(' '));
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        const text = msg.params.entry.text + ' @ ' + (msg.params.entry.url || '');
        // file:// 场景没有服务器，config/env.json 的 404 是预期行为，不算页面缺陷
        if (text.indexOf('config/env.json') >= 0) return;
        problems.push('log: ' + text);
      }
    };
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  let launched = null;
  const cleanup = () => {
    if (!launched) return;
    try { launched.child.kill('SIGKILL'); } catch (e) { /* ignore */ }
    try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    launched = null;
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  if (args.launch) {
    launched = launchChrome();
    console.log('拉起 Chrome：' + launched.chrome);
  }

  const version = await waitForChrome();
  const c = await connect((await firstPageTarget()).webSocketDebuggerUrl);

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

  if (EXPECT_BLOCKED) {
    // 生产环境：带 ?selftest=1 也不应该出现自检浮层
    await sleep(3000);
    const r = await c.send('Runtime.evaluate', {
      expression: "!!document.getElementById('selftest')",
      returnByValue: true
    });
    const present = !!(r.result && r.result.result && r.result.result.value);
    finished = true;
    title = 'EXPECT-BLOCKED';
    log = [(present ? 'FAIL ' : 'PASS ') + '生产环境不暴露自检入口 | #selftest 存在=' + present];
  } else if (IS_SELFTEST) {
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
    await sleep(1600);
    const r = await c.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
    title = (r.result && r.result.result && r.result.result.value) || '';
    finished = true;
  }

  // 截图前藏掉自检浮层
  await c.send('Runtime.evaluate', {
    expression: "(function(){var d=document.getElementById('selftest');if(d)d.style.display='none';" +
      "window.scrollTo(0,0);})()"
  });

  // 环境徽标与环境配置（验证 config/env.json 有没有真的生效）
  let envInfo = null;
  const envRes = await c.send('Runtime.evaluate', {
    expression: "(function(){var b=document.getElementById('env-badge');" +
      "var e=(window.CS&&CS.env)?CS.env.get():null;" +
      "return JSON.stringify({badge:b?b.textContent:'',hidden:b?b.hidden:null," +
      "env:e?e.env:'',selftest:e?!!e.features.selftest:null," +
      "cloud:e?!!e.features.cloudEnhance:null,localKey:e?!!e.features.localKeyStorage:null})})()",
    returnByValue: true
  });
  try { envInfo = JSON.parse(envRes.result.result.value); } catch (e) { envInfo = null; }

  await sleep(350);
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'ui.png'), Buffer.from(shot.result.data, 'base64'));

  for (const view of ['settings', 'about']) {
    await c.send('Runtime.evaluate', { expression: "location.hash = '#/" + view + "'" });
    await sleep(500);
    const s2 = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'view-' + view + '.png'), Buffer.from(s2.result.data, 'base64'));
  }
  await c.send('Runtime.evaluate', { expression: "location.hash = '#/workbench'" });

  const fails = log.filter((l) => l.startsWith('FAIL'));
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
    env: envInfo,
    screenshot: path.join(OUT, 'ui.png')
  };
  fs.writeFileSync(path.join(OUT, 'browser-result.json'), JSON.stringify(result, null, 2), 'utf8');

  console.log('Chrome: ' + result.chrome);
  console.log('URL: ' + URL_TO_OPEN);
  console.log('title: ' + (title || '(空)'));
  if (envInfo) {
    console.log('环境：' + envInfo.env + ' 徽标 ' + (envInfo.hidden ? '(隐藏)' : envInfo.badge) +
      '  selftest=' + envInfo.selftest + ' cloud=' + envInfo.cloud + ' localKey=' + envInfo.localKey);
  }
  if (IS_SELFTEST) {
    console.log('--- 页面自检 ---');
    log.forEach((l) => console.log('  ' + l));
  }
  if (c.problems.length) {
    console.log('--- 页面 JS 问题 ---');
    c.problems.forEach((p) => console.log('  ' + p));
  }
  console.log(pass ? 'BROWSER-SELFTEST-PASS' : 'BROWSER-SELFTEST-FAIL');

  cleanup();
  process.exit(pass ? 0 : 1);
})().catch((e) => {
  console.error('FAIL: ' + ((e && e.stack) || e));
  process.exit(2);
});
