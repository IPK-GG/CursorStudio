// patch-modelscope.js —— 接入魔搭 ModelScope（Qwen-Image-Edit，每日免费额度）
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 魔搭 token
s = s.replace(
  /const VISION_KEY = readVisionKey\(\);/,
  `const VISION_KEY = readVisionKey();

function readModelscopeToken() {
  if (process.env.AI_MODELSCOPE_TOKEN) return String(process.env.AI_MODELSCOPE_TOKEN).trim();
  const f = path.join(__dirname, '..', '.secrets', 'modelscope.key');
  try { if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim(); } catch (e) { /* ignore */ }
  return '';
}
const MS_TOKEN = readModelscopeToken();`
);

// 2) 适配器：异步提交 + 轮询
const adapter = `
/** 魔搭 ModelScope：Qwen-Image-Edit（异步任务） */
async function callModelscope(req) {
  const model = MODEL || 'Qwen/Qwen-Image-Edit';
  const base = (BASE || 'https://api-inference.modelscope.cn').replace(/\\/+$/, '');
  const submit = await fetch(base + '/v1/images/generations', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + MS_TOKEN,
      'Content-Type': 'application/json',
      'X-ModelScope-Async-Mode': 'true'
    },
    body: JSON.stringify({
      model: model,
      prompt: buildPrompt(req.pose, req.style, req.hint),
      image_url: [req.image]
    })
  });
  const submitText = await submit.text();
  if (!submit.ok) throw new Error('ModelScope HTTP ' + submit.status + ': ' + submitText.slice(0, 300));
  let taskId = '';
  try {
    const j = JSON.parse(submitText);
    taskId = j.task_id || (j.data && j.data.task_id) || '';
  } catch (e) { /* ignore */ }
  if (!taskId) throw new Error('ModelScope 没返回 task_id：' + submitText.slice(0, 200));

  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    await sleep(2500);
    const poll = await fetch(base + '/v1/tasks/' + encodeURIComponent(taskId), {
      headers: {
        Authorization: 'Bearer ' + MS_TOKEN,
        'X-ModelScope-Task-Type': 'image_generation'
      }
    });
    const pollText = await poll.text();
    if (!poll.ok) throw new Error('ModelScope 轮询 HTTP ' + poll.status + ': ' + pollText.slice(0, 200));
    let j;
    try { j = JSON.parse(pollText); } catch (e) { continue; }
    const status = String(j.task_status || j.status || '').toUpperCase();
    if (status === 'SUCCEED' || status === 'SUCCESS') {
      const imgs = j.output_images || j.output_images_url || (j.output && (j.output.images || j.output.images_url)) || [];
      const first = Array.isArray(imgs) ? imgs[0] : imgs;
      if (!first) throw new Error('ModelScope 成功但没返回图片');
      return [{ mime: 'image/png', dataUrl: await imageFromAny(typeof first === 'string' ? first : first.url) }];
    }
    if (status === 'FAILED' || status === 'FAIL') {
      throw new Error('ModelScope 任务失败：' + (j.error || j.message || pollText.slice(0, 200)));
    }
  }
  throw new Error('ModelScope 超时（3 分钟）');
}

`;
s = s.replace('async function callProvider(req) {', adapter + 'async function callProvider(req) {');

// 3) 路由
s = s.replace(
  /  if \(PROVIDER === 'volc' \|\| PROVIDER === 'seededit'\) return callVolc\(req\);/,
  `  if (PROVIDER === 'volc' || PROVIDER === 'seededit') return callVolc(req);
  if (PROVIDER === 'modelscope' || PROVIDER === 'ms') return callModelscope(req);`
);

// 4) 默认模型
s = s.replace(
  /  if \(PROVIDER === 'volc' \|\| PROVIDER === 'seededit'\) return 'doubao-seededit-3-0-i2i-250628';/,
  `  if (PROVIDER === 'volc' || PROVIDER === 'seededit') return 'doubao-seededit-3-0-i2i-250628';
  if (PROVIDER === 'modelscope' || PROVIDER === 'ms') return 'Qwen/Qwen-Image-Edit';`
);

// 5) /health 暴露魔搭 token 状态
s = s.replace(
  /      visionHasKey: !!VISION_KEY,/,
  `      visionHasKey: !!VISION_KEY,
      modelscopeToken: !!MS_TOKEN,`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched modelscope');
