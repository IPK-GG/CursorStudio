/**
 * ai.test.js —— 云端增强的请求/响应路径（全程假 fetch，不联网、不花钱）
 *
 *   node test/ai.test.js
 *
 * 验的是：URL 拼法、鉴权头、请求体结构、网关模式不带 key、各种失败都能优雅降级。
 */
'use strict';

const AI = require('../src/engine/ai.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' | ' + extra : '')); }
}

const pixmap = { w: 8, h: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
const dataUrl = () => 'data:image/png;base64,AAAA';

const GOOD = JSON.stringify({
  choices: [{
    message: {
      content: '```json\n' + JSON.stringify({
        usable: true, removeBackground: true,
        subject: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 },
        style: 'pixel', hotspot: { u: 0.3, v: 0.4 },
        palette: ['#fff'], notes: '色块少，用像素风'
      }) + '\n```'
    }
  }]
});

function stubFetch(handler) {
  const calls = [];
  global.fetch = function (url, opts) {
    calls.push({ url: url, opts: opts || {} });
    return handler(calls.length, url, opts || {});
  };
  return calls;
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json' }
  });
}

(async () => {
  /* --------------------------------------------- 1. 自带 key 模式 */
  let calls = stubFetch(() => Promise.resolve(jsonResponse(JSON.parse(GOOD))));
  let res = await AI.analyzeImage(pixmap, {
    apiKey: 'sk-test', baseUrl: 'https://api.example.com/v1/', model: 'gpt-test'
  }, dataUrl);

  check('key 模式：调用成功', res.ok === true, res.error || '');
  check('key 模式：URL 拼接正确', calls[0].url === 'https://api.example.com/v1/chat/completions', calls[0].url);
  check('key 模式：带 Bearer 鉴权', calls[0].opts.headers.Authorization === 'Bearer sk-test');
  const body1 = JSON.parse(calls[0].opts.body);
  check('key 模式：带上模型名', body1.model === 'gpt-test');
  check('key 模式：图片以 data URL 传入',
    body1.messages[1].content[1].image_url.url === 'data:image/png;base64,AAAA');
  check('key 模式：解析出风格与热点',
    res.style === 'pixel' && res.hotspot.u === 0.3 && res.hotspot.v === 0.4,
    'style=' + res.style);
  check('key 模式：中文 notes 正常', res.notes.indexOf('像素') >= 0);
  check('key 模式：耗时字段存在', typeof res.elapsedMs === 'number');

  /* ------------------------------------------------ 2. 网关模式 */
  calls = stubFetch(() => Promise.resolve(jsonResponse(JSON.parse(GOOD))));
  res = await AI.analyzeImage(pixmap, {
    gatewayUrl: 'https://gw.example.com/v1', model: 'gpt-test'
  }, dataUrl);
  check('网关模式：调用成功', res.ok === true, res.error || '');
  check('网关模式：走网关地址', calls[0].url === 'https://gw.example.com/v1/chat/completions', calls[0].url);
  check('网关模式：前端不带 key', !calls[0].opts.headers.Authorization);

  calls = stubFetch(() => Promise.resolve(jsonResponse(JSON.parse(GOOD))));
  await AI.analyzeImage(pixmap, { gatewayUrl: 'https://gw.example.com/v1/chat/completions' }, dataUrl);
  check('网关模式：给了完整端点也不重复拼', calls[0].url === 'https://gw.example.com/v1/chat/completions', calls[0].url);

  /* ---------------------------------------------- 3. 失败与降级 */
  calls = stubFetch(() => Promise.resolve(new Response('nope', { status: 401 })));
  res = await AI.analyzeImage(pixmap, { apiKey: 'k', baseUrl: 'https://api.example.com/v1' }, dataUrl);
  check('失败：401 返回 ok=false', res.ok === false && /401/.test(res.error), res.error);

  calls = stubFetch(() => Promise.resolve(jsonResponse({
    choices: [{ message: { content: '这不是 JSON，是一段散文。' } }]
  })));
  res = await AI.analyzeImage(pixmap, { apiKey: 'k', baseUrl: 'https://x/v1' }, dataUrl);
  check('失败：非 JSON 内容降级', res.ok === false && /JSON/.test(res.error), res.error);

  calls = stubFetch(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  res = await AI.analyzeImage(pixmap, { apiKey: 'k', baseUrl: 'https://x/v1' }, dataUrl);
  check('失败：超时被识别', res.ok === false && /超时/.test(res.error), res.error);

  calls = stubFetch(() => Promise.resolve(jsonResponse(JSON.parse(GOOD))));
  res = await AI.analyzeImage(pixmap, { apiKey: '', baseUrl: 'https://x/v1' }, dataUrl);
  check('失败：没有 key 时不发请求', res.ok === false && calls.length === 0, res.error);

  /* --------------------------------------------- 4. 越界与容错 */
  res = AI.normalize({
    style: 'weird', subject: { x: -3, y: 9, w: 4, h: -1 },
    hotspot: { u: 7, v: -2 }, palette: 'not-array', notes: 123
  });
  check('归一化：越界夹回 0..1', res.subject.x === 0 && res.subject.y === 1 && res.subject.w === 1 && res.subject.h === 0);
  check('归一化：未知风格退回 flat', res.style === 'flat');
  check('归一化：错误类型不炸', Array.isArray(res.palette) && res.notes === '');

  console.log('\n----');
  console.log(fail ? ('共 ' + fail + ' 项失败，' + pass + ' 项通过') : ('全部通过（' + pass + ' 项）'));
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('FAIL 异常: ' + (e && e.stack || e));
  process.exit(2);
});
