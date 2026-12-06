// patch-vision.js —— 网关新增 /api/analyze（视觉模型分析，给"云端增强"用）
const fs = require('fs');
const path = require('path');
const p = require('path').join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const helpers = `
/* ------------------------------------------------ 视觉分析（/api/analyze） */

const VISION_PROMPT = [
  'You are a Windows cursor design assistant.',
  'Look at the image and decide the best cursor style.',
  'Return ONLY compact JSON, no markdown:',
  '{"style":"flat|photo|pixel|line","removeBackground":true|false,',
  '"hotspot":{"u":0.0-1.0,"v":0.0-1.0},"note":"<=30 chars, Chinese"}',
  'style guide: flat=cute/flat colors, photo=rich colors or gradient, pixel=low color count, line=monochrome.',
  'hotspot: where the pointer tip should be (arrow tip / hand tip / center).'
].join(' ');

function extractJson(text) {
  if (!text) return null;
  var a = String(text).indexOf('{');
  var b = String(text).lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(String(text).slice(a, b + 1)); } catch (e) { return null; }
}

function visionModelName() {
  if (process.env.AI_VISION_MODEL) return process.env.AI_VISION_MODEL;
  if (PROVIDER === 'openai') return 'gpt-4o-mini';
  if (PROVIDER === 'gemini') return 'gemini-2.0-flash';
  if (PROVIDER === 'volc' || PROVIDER === 'seededit') return 'doubao-1.5-vision-pro';
  if (PROVIDER === 'mock') return 'mock-vision';
  return 'qwen-vl-plus';
}

async function callVisionInner(req) {
  if (!API_KEY) throw new Error('没有配置 AI_API_KEY');
  const model = visionModelName();
  const base = BASE || (
    PROVIDER === 'openai' ? 'https://api.openai.com' :
      PROVIDER === 'gemini' ? 'https://generativelanguage.googleapis.com' :
        PROVIDER === 'volc' || PROVIDER === 'seededit' ? 'https://ark.cn-beijing.volces.com' :
          'https://dashscope.aliyuncs.com'
  );

  if (PROVIDER === 'openai') {
    const res = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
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
    if (!res.ok) throw new Error('OpenAI vision HTTP ' + res.status + ': ' + text.slice(0, 200));
    const j = JSON.parse(text);
    return ((j.choices || [])[0] || {}).message ? j.choices[0].message.content : '';
  }

  if (PROVIDER === 'gemini') {
    const url = base + '/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(API_KEY);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [
        { text: VISION_PROMPT },
        { inline_data: { mime_type: mimeOf(req.image), data: b64Of(req.image) } }
      ] }] })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('Gemini vision HTTP ' + res.status + ': ' + text.slice(0, 200));
    const j = JSON.parse(text);
    const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
    return parts.map(function (x) { return x.text; }).filter(Boolean).join('\\n');
  }

  if (PROVIDER === 'volc' || PROVIDER === 'seededit') {
    const res = await fetch(base + '/api/v3/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: [
          { type: 'text', text: VISION_PROMPT },
          { type: 'image_url', image_url: { url: req.image } }
        ] }]
      })
    });
    const text = await res.text();
    if (!res.ok) throw new Error('火山 vision HTTP ' + res.status + ': ' + text.slice(0, 200));
    const j = JSON.parse(text);
    return ((j.choices || [])[0] || {}).message ? j.choices[0].message.content : '';
  }

  // dashscope / qwen
  const res = await fetch(base + '/api/v1/services/aigc/multimodal-generation/generation', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model,
      input: { messages: [{ role: 'user', content: [
        { image: req.image },
        { text: VISION_PROMPT }
      ] }] }
    })
  });
  const text = await res.text();
  if (!res.ok) throw new Error('DashScope vision HTTP ' + res.status + ': ' + text.slice(0, 200));
  const j = JSON.parse(text);
  const content = (((j.output || {}).choices || [])[0] || {}).message || {};
  return (content.content || []).map(function (c) { return c.text; }).filter(Boolean).join('\\n');
}

async function callVision(req) {
  if (PROVIDER === 'mock') {
    return { style: 'pixel', removeBackground: true, hotspot: { u: 0.15, v: 0.1 }, note: 'mock：建议像素风' };
  }
  await pace();
  const text = await withRetry(function () { return callVisionInner(req); }, 'vision');
  const parsed = extractJson(text) || {};
  const style = ['flat', 'photo', 'pixel', 'line'].indexOf(parsed.style) >= 0 ? parsed.style : 'flat';
  return {
    style: style,
    removeBackground: parsed.removeBackground !== false,
    hotspot: parsed.hotspot && typeof parsed.hotspot.u === 'number' ? parsed.hotspot : null,
    note: String(parsed.note || '').slice(0, 60)
  };
}
`;

s = s.replace('async function callProvider(req) {', helpers + '\nasync function callProvider(req) {');

// 路由：放在 /api/pose 之前
s = s.replace(
  /  if \(url\.pathname === '\/api\/pose' && req\.method === 'POST'\) \{/,
  `  if (url.pathname === '/api/analyze' && req.method === 'POST') {
    const started = Date.now();
    readBody(req, 12 * 1024 * 1024).then(async (body) => {
      if (!body.image || String(body.image).indexOf('data:image/') !== 0) {
        sendJson(res, 400, { ok: false, error: '缺少 image（data:image/...;base64,...）' });
        return;
      }
      const price = Number(process.env.AI_VISION_PRICE || 0.01);
      const spend = loadSpend();
      if (DAILY_BUDGET > 0 && spend.spend + price > DAILY_BUDGET) {
        sendJson(res, 429, { ok: false, error: '今日预算已用完（已花 ¥' + spend.spend.toFixed(1) + ' / 上限 ¥' + DAILY_BUDGET.toFixed(1) + '）' });
        return;
      }
      const key = CACHE_ON ? crypto.createHash('sha256').update('vision|' + body.image + '|' + VISION_PROMPT + '|' + visionModelName()).digest('hex').slice(0, 32) : '';
      const cacheFile = key ? path.join(CACHE_DIR, key + '.json') : '';
      if (CACHE_ON && cacheFile && fs.existsSync(cacheFile)) {
        try {
          const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          state.cacheHits++;
          sendJson(res, 200, { ok: true, result: cached, cached: true, model: visionModelName(), ms: 0 });
          return;
        } catch (e) { /* ignore */ }
      }
      try {
        const result = await callVision({ image: body.image });
        spend.calls++;
        spend.spend = Math.round((spend.spend + price) * 100) / 100;
        saveSpend(spend);
        if (CACHE_ON && cacheFile) {
          try { fs.writeFileSync(cacheFile, JSON.stringify(result)); } catch (e) { /* ignore */ }
        }
        sendJson(res, 200, { ok: true, result: result, model: visionModelName(), ms: Date.now() - started, used: state.used });
      } catch (e) {
        state.lastError = String(e.message || e);
        sendJson(res, 502, { ok: false, error: state.lastError, ms: Date.now() - started });
      }
    }).catch((e) => sendJson(res, 400, { ok: false, error: String(e.message || e) }));
    return;
  }

  if (url.pathname === '/api/pose' && req.method === 'POST') {`
);

// health 里带上视觉模型名
s = s.replace("      modelLabel: defaultModel(),", "      modelLabel: defaultModel(),\n      visionModel: visionModelName(),");

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched vision');
