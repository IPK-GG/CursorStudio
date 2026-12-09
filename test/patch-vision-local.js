// patch-vision-local.js —— 视觉模型独立配置（可指向本地 Ollama）
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const newFn = `async function callVisionInner(req) {
  const VP = String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase();
  const vBase = String(process.env.AI_VISION_BASE_URL || BASE || '').replace(/\\/+$/, '');
  const model = visionModelName();
  const key = API_KEY || (VP === 'ollama' || VP === 'local' ? 'ollama' : '');
  if (!key) throw new Error('没有配置 AI_API_KEY（本地 Ollama 可设 AI_API_KEY=ollama）');

  if (VP === 'openai' || VP === 'ollama' || VP === 'local') {
    const url = (vBase || (VP === 'openai' ? 'https://api.openai.com' : 'http://127.0.0.1:11434')) + '/v1/chat/completions';
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        temperature: 0,
        messages: [{ role: 'user', content: [
          { type: 'text', text: VISION_PROMPT },
          { type: 'image_url', image_url: { url: req.image } }
        ] }]
      })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('OpenAI 兼容 vision HTTP ' + res.status + ': ' + text.slice(0, 300));
    const j = JSON.parse(text);
    const msg = ((j.choices || [])[0] || {}).message || {};
    if (typeof msg.content === 'string') return msg.content;
    return (msg.content || []).map(function (c) { return c.text; }).filter(Boolean).join('\\n');
  }

  if (VP === 'gemini') {
    const url = (vBase || 'https://generativelanguage.googleapis.com') + '/v1beta/models/' +
      encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [
        { text: VISION_PROMPT },
        { inline_data: { mime_type: mimeOf(req.image), data: b64Of(req.image) } }
      ] }] })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('Gemini vision HTTP ' + res.status + ': ' + text.slice(0, 300));
    const j = JSON.parse(text);
    const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
    return parts.map(function (x) { return x.text; }).filter(Boolean).join('\\n');
  }

  if (VP === 'volc' || VP === 'seededit') {
    const res = await fetch((vBase || 'https://ark.cn-beijing.volces.com') + '/api/v3/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: [
          { type: 'text', text: VISION_PROMPT },
          { type: 'image_url', image_url: { url: req.image } }
        ] }]
      })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('火山 vision HTTP ' + res.status + ': ' + text.slice(0, 300));
    const j = JSON.parse(text);
    const msg = ((j.choices || [])[0] || {}).message || {};
    return typeof msg.content === 'string' ? msg.content : '';
  }

  // dashscope / qwen：OpenAI 兼容接口
  const url = (vBase || 'https://dashscope.aliyuncs.com').replace(/\\/+$/, '') + '/compatible-mode/v1/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model,
      temperature: 0,
      messages: [{ role: 'user', content: [
        { type: 'text', text: VISION_PROMPT },
        { type: 'image_url', image_url: { url: req.image } }
      ] }]
    })
  });
  const text = await res.text();
  if (!res.ok) throw new Error('DashScope vision HTTP ' + res.status + ': ' + text.slice(0, 300));
  const j = JSON.parse(text);
  const msg = ((j.choices || [])[0] || {}).message || {};
  if (typeof msg.content === 'string') return msg.content;
  return (msg.content || []).map(function (c) { return c.text; }).filter(Boolean).join('\\n');
}`;

s = s.replace(/async function callVisionInner\(req\) \{[\s\S]*?\n\}/, newFn);

// 默认视觉模型：支持 AI_VISION_PROVIDER=ollama
s = s.replace(
  /function visionModelName\(\) \{[\s\S]*?\n\}/,
  `function visionModelName() {
  if (process.env.AI_VISION_MODEL) return process.env.AI_VISION_MODEL;
  const VP = String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase();
  if (VP === 'openai') return 'gpt-4o-mini';
  if (VP === 'gemini') return 'gemini-2.0-flash';
  if (VP === 'volc' || VP === 'seededit') return 'doubao-1.5-vision-pro';
  if (VP === 'mock') return 'mock-vision';
  if (VP === 'ollama' || VP === 'local') return 'qwen3-vl:4b-instruct';
  return 'qwen3-vl-plus';
}`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched vision-local');
