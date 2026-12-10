// patch-glm.js —— 接入智谱 GLM-4.6V-Flash（视觉理解，免费）
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 视觉专用 key：AI_VISION_API_KEY / .secrets/vision.key / 兜底主 key
s = s.replace(
  /const API_KEY = readKey\(\);/,
  `const API_KEY = readKey();

function readVisionKey() {
  if (process.env.AI_VISION_API_KEY) return String(process.env.AI_VISION_API_KEY).trim();
  const f = path.join(__dirname, '..', '.secrets', 'vision.key');
  try { if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim(); } catch (e) { /* ignore */ }
  return API_KEY;
}
const VISION_KEY = readVisionKey();`
);

// 2) 默认视觉模型：加 zhipu / bigmodel / glm
s = s.replace(
  /  if \(VP === 'ollama' \|\| VP === 'local'\) return 'qwen3-vl:4b-instruct';/,
  `  if (VP === 'ollama' || VP === 'local') return 'qwen3-vl:4b-instruct';
  if (VP === 'zhipu' || VP === 'bigmodel' || VP === 'glm') return 'glm-4.6v-flash';`
);

// 3) callVisionInner：zhipu 走 OpenAI 兼容 chat/completions，key 用 VISION_KEY
s = s.replace(
  /  const key = API_KEY \|\| \(VP === 'ollama' \|\| VP === 'local' \? 'ollama' : ''\);/,
  `  const key = VISION_KEY || (VP === 'ollama' || VP === 'local' ? 'ollama' : '');`
);
s = s.replace(
  /  if \(VP === 'openai' \|\| VP === 'ollama' \|\| VP === 'local'\) \{/,
  `  if (VP === 'zhipu' || VP === 'bigmodel' || VP === 'glm') {
    const zBase = (vBase || 'https://open.bigmodel.cn/api/paas/v4').replace(/\\/+$/, '');
    const res = await fetch(zBase + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        temperature: 0,
        messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: req.image } },
          { type: 'text', text: VISION_PROMPT }
        ] }]
      })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('GLM vision HTTP ' + res.status + ': ' + text.slice(0, 300));
    const j = JSON.parse(text);
    const msg = ((j.choices || [])[0] || {}).message || {};
    return typeof msg.content === 'string' ? msg.content : '';
  }

  if (VP === 'openai' || VP === 'ollama' || VP === 'local') {`
);

// 4) /health 增加视觉 key 状态
s = s.replace(
  /      visionModel: visionModelName\(\),/,
  `      visionModel: visionModelName(),
      visionProvider: String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase(),
      visionHasKey: !!VISION_KEY,`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched glm');
