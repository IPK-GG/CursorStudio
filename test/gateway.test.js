/**
 * gateway.test.js —— AI 网关的零成本自测（mock 供应商，不联网、不花钱）
 *
 *   node test/gateway.test.js
 *
 * 验：起服务、配对接口、错误处理、配额、CORS、静态站点
 */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 8791;
const BASE = 'http://127.0.0.1:' + PORT;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + '/health');
      if (r.ok) return await r.json();
    } catch (e) { /* 还没起来 */ }
    await sleep(200);
  }
  throw new Error('网关没起来');
}

// 一张 1×1 的透明 PNG
const PNG_1PX = 'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

(async () => {
  const child = spawn(process.execPath, [
    path.join(ROOT, 'server', 'gateway.js'),
    '--port', String(PORT), '--provider', 'mock', '--quota', '2', '--root', ROOT
  ], { stdio: 'ignore' });

  try {
    const health = await waitHealth();
    check('网关启动', health.status === 'ok');
    check('供应商为 mock', health.provider === 'mock', health.provider);
    check('mock 不需要 key', health.hasKey === false);
    check('配额 2 次', health.quota === 2, String(health.quota));

    // 1. 正常调用
    let res = await fetch(BASE + '/api/pose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    let json = await res.json();
    check('第一次调用成功', res.ok && json.ok === true, JSON.stringify(json).slice(0, 120));
    check('返回图片数组', Array.isArray(json.images) && json.images.length === 1);
    check('mock 原样返回', json.images[0].dataUrl === PNG_1PX);
    check('带上 pose 与耗时', json.pose === 'hold-front' && typeof json.ms === 'number');
    check('CORS 头存在', res.headers.get('access-control-allow-origin') === '*');

    // 2. 缺 image
    res = await fetch(BASE + '/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pose: 'hold-left' })
    });
    json = await res.json();
    check('缺少图片返回 400', res.status === 400 && json.ok === false, json.error);

    // 3. 第二次调用（配额内）
    res = await fetch(BASE + '/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-top' })
    });
    check('第二次调用仍成功', res.ok);

    // 4. 第三次超配额
    res = await fetch(BASE + '/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-right' })
    });
    json = await res.json();
    check('超出配额返回 429', res.status === 429 && /配额/.test(json.error), json.error);

    // 5. 健康检查里的用量
    const h2 = await (await fetch(BASE + '/health')).json();
    check('用量计数正确', h2.used === 2, 'used=' + h2.used);

    // 6. 静态站点
    res = await fetch(BASE + '/index.html');
    const html = await res.text();
    check('同源提供静态站点', res.ok && html.indexOf('Cursor Studio') >= 0);
    res = await fetch(BASE + '/no-such-file');
    check('不存在的文件返回 404', res.status === 404);
  } finally {
    child.kill('SIGKILL');
  }

  console.log('\n----');
  console.log(fail ? ('共 ' + fail + ' 项失败，' + pass + ' 项通过') : ('全部通过（' + pass + ' 项）'));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('FAIL 异常: ' + (e && e.stack || e));
  process.exit(2);
});
