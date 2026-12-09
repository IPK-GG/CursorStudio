/**
 * gateway.test.js —— AI 网关自测（全部零成本：mock 与假供应商，不联网、不花钱）
 *
 *   node test/gateway.test.js
 *
 * 覆盖：健康检查、mock 返回、缺参 400、配额 429、CORS、静态站点、
 *       DashScope（Qwen 图像编辑）与火山 SeedEdit 两个真实适配器的请求/解析
 */
'use strict';

const http = require('http');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

const PNG_1PX = 'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function waitHealth(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/health');
      if (r.ok) return await r.json();
    } catch (e) { /* 等 */ }
    await sleep(200);
  }
  throw new Error('网关没起来：' + port);
}

function startGateway(port, provider, extraEnv, extraArgs) {
  return spawn(process.execPath, [
    path.join(ROOT, 'server', 'gateway.js'),
    '--port', String(port), '--provider', provider, '--root', ROOT
  ].concat(extraArgs || []), {
    stdio: 'ignore',
    env: Object.assign({}, process.env, extraEnv || {})
  });
}

/** 假供应商：模拟 DashScope 与火山方舟的响应 */
function startFakeProvider(port) {
  const counts = { calls: 0 };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      counts.calls++;
      res.setHeader('Content-Type', 'application/json');
      if (req.url.indexOf('multimodal-generation') >= 0) {
        res.end(JSON.stringify({
          output: { choices: [{ message: { content: [{ image: 'QUJD' }] } }] }
        }));
        return;
      }
      if (req.url.indexOf('/images/generations') >= 0) {
        res.end(JSON.stringify({ data: [{ b64_json: 'QUJD' }] }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server: server, counts: counts })));
}

(async () => {
  const children = [];
  let fake = null;

  try {
    /* ---------------------------------------------- 1. mock 基本行为 */
    const gw1 = startGateway(8791, 'mock', { AI_API_KEY: '', AI_SKIP_KEY_FILE: '1', AI_CACHE: '0' }, ['--quota', '2']);
    children.push(gw1);
    const health = await waitHealth(8791);
    check('网关启动', health.status === 'ok');
    check('供应商为 mock', health.provider === 'mock', health.provider);
    check('mock 不需要 key', health.hasKey === false);
    check('配额 2 次', health.quota === 2, String(health.quota));

    let res = await fetch('http://127.0.0.1:8791/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    let json = await res.json();
    check('mock 调用成功', res.ok && json.ok === true);
    check('mock 原样返回', json.images[0].dataUrl === PNG_1PX);
    check('带上 pose 与耗时', json.pose === 'hold-front' && typeof json.ms === 'number');
    res = await fetch('http://127.0.0.1:8791/health', { headers: { Origin: 'http://127.0.0.1:8791' } });
    check('同源请求有 CORS 头', res.headers.get('access-control-allow-origin') === 'http://127.0.0.1:8791');

    res = await fetch('http://127.0.0.1:8791/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pose: 'hold-left' })
    });
    json = await res.json();
    check('缺图片返回 400', res.status === 400 && json.ok === false, json.error);

    await fetch('http://127.0.0.1:8791/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-top' })
    });
    res = await fetch('http://127.0.0.1:8791/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-right' })
    });
    json = await res.json();
    check('超配额返回 429', res.status === 429 && /配额/.test(json.error), json.error);

    const h2 = await (await fetch('http://127.0.0.1:8791/health')).json();
    check('用量计数正确', h2.used === 2, 'used=' + h2.used);

    res = await fetch('http://127.0.0.1:8791/index.html');
    check('同源静态站点', res.ok && (await res.text()).indexOf('Cursor Studio') >= 0);
    check('不存在的文件 404', (await fetch('http://127.0.0.1:8791/none')).status === 404);

    /* ------------------------------------- 2. DashScope（Qwen 图像编辑） */
    fake = await startFakeProvider(8793);
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-ai-cache-'));
    fake.cacheDir = cacheDir;
    const gw2 = startGateway(8795, 'dashscope', {
      AI_API_KEY: 'test-key', AI_BASE_URL: 'http://127.0.0.1:8793'
    });
    children.push(gw2);
    const h3 = await waitHealth(8795);
    check('DashScope 默认模型', h3.model === 'qwen-image-edit-plus', h3.model);
    check('DashScope 识别到 key', h3.hasKey === true);

    res = await fetch('http://127.0.0.1:8795/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    json = await res.json();
    check('DashScope 调用成功', res.ok && json.ok === true, JSON.stringify(json).slice(0, 160));
    check('DashScope 解析出图片', json.ok && /^data:image\/png;base64,QUJD$/.test(json.images[0].dataUrl),
      json.ok ? json.images[0].dataUrl.slice(0, 40) : json.error);

    // 缓存：同一请求第二次应命中，且不再打供应商
    var callsBefore = fake.counts.calls;
    res = await fetch('http://127.0.0.1:8795/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    json = await res.json();
    check('相同请求命中缓存', res.ok && json.ok === true && json.cached === true, 'cached=' + json.cached);
    check('命中缓存不再调用供应商', fake.counts.calls === callsBefore, 'calls=' + fake.counts.calls + '/' + callsBefore);

    /* ------------------------------------------- 3. 火山 SeedEdit */
    const gw3 = startGateway(8796, 'volc', {
      AI_API_KEY: 'test-key', AI_BASE_URL: 'http://127.0.0.1:8793'
    });
    children.push(gw3);
    const h4 = await waitHealth(8796);
    check('火山默认模型', h4.model === 'doubao-seededit-3-0-i2i-250628', h4.model);

    res = await fetch('http://127.0.0.1:8796/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'push-forward' })
    });
    json = await res.json();
    check('火山调用成功', res.ok && json.ok === true, JSON.stringify(json).slice(0, 160));
    check('火山解析出图片', json.ok && /^data:image\/png;base64,QUJD$/.test(json.images[0].dataUrl),
      json.ok ? json.images[0].dataUrl.slice(0, 40) : json.error);

    /* ------------------------------------- 4. 每日预算上限 */
    const budgetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-ai-budget-'));
    const gw5 = startGateway(8798, 'dashscope', {
      AI_API_KEY: 'test-key', AI_BASE_URL: 'http://127.0.0.1:8793',
      AI_CACHE: '0', AI_PRICE: '0.5', AI_DAILY_BUDGET: '0.5', AI_CACHE_DIR: budgetDir
    });
    children.push(gw5);
    await waitHealth(8798);
    res = await fetch('http://127.0.0.1:8798/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    json = await res.json();
    check('预算内第一张成功', res.ok && json.ok === true);
    res = await fetch('http://127.0.0.1:8798/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-top' })
    });
    json = await res.json();
    check('超出每日预算被拒', res.status === 429 && /预算/.test(json.error), json.error);
    const h5 = await (await fetch('http://127.0.0.1:8798/health')).json();
    check('健康检查带今日消费', h5.todaySpend === 0.5 && h5.dailyBudget === 0.5, 'spend=' + h5.todaySpend);

    /* ------------------------------------- 5. 供应商报错要能透传 */
    const gw4 = startGateway(8797, 'dashscope', {
      AI_API_KEY: 'test-key', AI_BASE_URL: 'http://127.0.0.1:9', AI_RETRY: '0', AI_CACHE: '0'   // 打不通
    });
    children.push(gw4);
    await waitHealth(8797);
    res = await fetch('http://127.0.0.1:8797/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    json = await res.json();
    check('供应商不可达时返回 502 且带原因', res.status === 502 && json.ok === false && !!json.error, json.error);
    /* ------------------------------------- 6. 视觉分析 /api/analyze */
    const visionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-ai-vision-'));
    const gw7 = startGateway(8799, 'mock', { AI_SKIP_KEY_FILE: '1', AI_CACHE_DIR: visionDir });
    children.push(gw7);
    await waitHealth(8799);
    res = await fetch('http://127.0.0.1:8799/api/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX })
    });
    json = await res.json();
    check('视觉分析：返回风格建议', res.ok && json.ok && json.result && json.result.style === 'pixel',
      JSON.stringify(json).slice(0, 140));
    res = await fetch('http://127.0.0.1:8799/api/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX })
    });
    json = await res.json();
    check('视觉分析：命中缓存', json.cached === true, String(json.cached));

    /* ------------------------------------- 7. 安全：令牌 / 静态隔离 / CORS */
    const secDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-ai-sec-'));
    const gw6 = startGateway(8800, 'mock', {
      AI_SKIP_KEY_FILE: '1', AI_CACHE: '0', AI_CACHE_DIR: secDir, AI_GATEWAY_TOKEN: 'tok-123'
    });
    children.push(gw6);
    await waitHealth(8800);

    res = await fetch('http://127.0.0.1:8800/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    check('安全：无令牌被拒', res.status === 401, String(res.status));

    res = await fetch('http://127.0.0.1:8800/api/pose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Gateway-Token': 'tok-123' },
      body: JSON.stringify({ image: PNG_1PX, pose: 'hold-front' })
    });
    check('安全：带正确令牌可调用', res.ok, String(res.status));

    res = await fetch('http://127.0.0.1:8800/.secrets/ai.key');
    check('安全：.secrets 不可访问', res.status === 403, String(res.status));
    res = await fetch('http://127.0.0.1:8800/.git/config');
    check('安全：.git 不可访问', res.status === 403, String(res.status));
    res = await fetch('http://127.0.0.1:8800/test/out/ai-v2-arrow.png');
    check('安全：测试产物不可访问', res.status === 403, String(res.status));

    res = await fetch('http://127.0.0.1:8800/health', { headers: { Origin: 'http://evil.example' } });
    check('安全：跨站 Origin 不给 CORS', !res.headers.get('access-control-allow-origin'),
      String(res.headers.get('access-control-allow-origin')));
    res = await fetch('http://127.0.0.1:8800/health', { headers: { Origin: 'http://127.0.0.1:8800' } });
    check('安全：同源 Origin 给 CORS', res.headers.get('access-control-allow-origin') === 'http://127.0.0.1:8800',
      String(res.headers.get('access-control-allow-origin')));

    /* --------------------------- 8. 防跨站刷费用（无令牌的默认配置） */
    const gwSec = startGateway(8801, 'mock', { AI_SKIP_KEY_FILE: '1', AI_CACHE: '0', AI_GATEWAY_TOKEN: '' });
    children.push(gwSec);
    await waitHealth(8801);
    const poseBody = JSON.stringify({ image: PNG_1PX, pose: 'hold-front' });

    res = await fetch('http://127.0.0.1:8801/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: poseBody
    });
    check('跨站：别的网站 Origin 的 POST 被拒', res.status === 403, String(res.status));

    res = await fetch('http://127.0.0.1:8801/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'null' }, body: poseBody
    });
    check('跨站：Origin null（沙箱 iframe）默认被拒', res.status === 403, String(res.status));

    res = await fetch('http://127.0.0.1:8801/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: poseBody
    });
    check('跨站：text/plain（no-cors 简单请求）被拒', res.status === 415, String(res.status));

    const rebind = await new Promise((resolve, reject) => {
      const r = http.request({
        host: '127.0.0.1', port: 8801, path: '/api/pose', method: 'POST',
        headers: { Host: 'evil.example:8801', Origin: 'http://evil.example:8801', 'Content-Type': 'application/json' }
      }, (rs) => { rs.resume(); resolve(rs.statusCode); });
      r.on('error', reject);
      r.end(poseBody);
    });
    check('跨站：DNS 重绑定（非本机 Host）被拒', rebind === 403, String(rebind));

    res = await fetch('http://127.0.0.1:8801/api/pose', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:8801' }, body: poseBody
    });
    check('跨站：同源页面照常可用', res.ok, String(res.status));

    const exitCode = await new Promise((resolve) => {
      const c = startGateway(8802, 'qwen', { AI_SKIP_KEY_FILE: '1', AI_API_KEY: 'x', AI_GATEWAY_TOKEN: '' }, ['--host', '0.0.0.0']);
      children.push(c);
      const t = setTimeout(() => resolve('still-running'), 5000);
      c.on('exit', (code) => { clearTimeout(t); resolve(code); });
    });
    check('对外监听 + 真实供应商 + 无令牌 → 拒绝启动', exitCode === 1, String(exitCode));

  } finally {
    children.forEach((c) => { try { c.kill('SIGKILL'); } catch (e) { /* ignore */ } });
    if (fake) fake.server.close();
  }

  console.log('\n----');
  console.log(fail ? ('共 ' + fail + ' 项失败，' + pass + ' 项通过') : ('全部通过（' + pass + ' 项）'));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('FAIL 异常: ' + (e && e.stack || e));
  process.exit(2);
});
