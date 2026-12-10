#!/usr/bin/env node
/**
 * gateway.js —— 零依赖 AI 网关 + 静态站点
 *
 * 为什么需要它：
 *  1. 图像模型的 key 绝不能进浏览器；
 *  2. 浏览器直连 OpenAI/Gemini 会被 CORS 挡；
 *  3. 需要配额与审计（每次调用都记一笔，避免刷爆）。
 *
 * 用法：
 *   # 零成本联调（把原图原样吐回来，验证前端与合成管线）
 *   node server/gateway.js --port 8787 --provider mock
 *
 *   # 真调（示例：OpenAI 图像编辑）
 *   set AI_PROVIDER=openai
 *   set AI_API_KEY=sk-...
 *   set AI_MODEL=gpt-image-1
 *   node server/gateway.js --port 8787
 *
 * 接口：
 *   GET  /health              → {status, provider, model, used, quota}
 *   POST /api/pose            → {image, pose, style, size} → {images:[{mime,dataUrl}], cost, ms}
 */
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

/* ------------------------------------------------------------------ 参数 */

function parseArgs(argv) {
  const out = { port: 8787, root: path.join(__dirname, '..'), provider: '', quota: 0, host: '127.0.0.1' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--root') out.root = path.resolve(argv[++i]);
    else if (a === '--provider') out.provider = argv[++i];
    else if (a === '--quota') out.quota = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--model') out.model = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv);
const PROVIDER = (args.provider || process.env.AI_PROVIDER || 'mock').toLowerCase();
function cleanKey(v) {
  return String(v || '').trim().replace(/^[<"'`]+|[>"'`]+$/g, '').trim();
}
function readKey() {
  if (process.env.AI_SKIP_KEY_FILE === '1') return '';
  if (process.env.AI_API_KEY) return cleanKey(process.env.AI_API_KEY);
  // 本地开发：把 key 放 .secrets/ai.key（已 gitignore），不用出现在命令行里
  const candidates = [
    path.join(__dirname, '..', '.secrets', 'ai.key'),
    path.join(__dirname, '.secrets', 'ai.key')
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return cleanKey(fs.readFileSync(p, 'utf8')); } catch (e) { /* ignore */ }
  }
  return '';
}

const API_KEY = readKey();

function readVisionKey() {
  if (process.env.AI_VISION_API_KEY) return cleanKey(process.env.AI_VISION_API_KEY);
  const f = path.join(__dirname, '..', '.secrets', 'vision.key');
  try { if (fs.existsSync(f)) return cleanKey(fs.readFileSync(f, 'utf8')); } catch (e) { /* ignore */ }
  return API_KEY;
}
const VISION_KEY = readVisionKey();

function readModelscopeToken() {
  if (process.env.AI_MODELSCOPE_TOKEN) return cleanKey(process.env.AI_MODELSCOPE_TOKEN);
  const f = path.join(__dirname, '..', '.secrets', 'modelscope.key');
  try { if (fs.existsSync(f)) return cleanKey(fs.readFileSync(f, 'utf8')); } catch (e) { /* ignore */ }
  return '';
}
const MS_TOKEN = readModelscopeToken();
const MODEL = args.model || process.env.AI_MODEL || '';
const BASE = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
const QUOTA = args.quota || Number(process.env.AI_QUOTA || 60);

// 结果缓存：同一张图 + 同一个姿势 + 同一个模型，重跑不再计费
const PRICE = Number(process.env.AI_PRICE || 0.5);
const DAILY_BUDGET = Number(process.env.AI_DAILY_BUDGET || 0);   // 0 = 不限
const SPEND_FILE = path.join(process.env.AI_CACHE_DIR || path.join(__dirname, '..', '.cache', 'ai'), 'spend.json');

function today() { return new Date().toISOString().slice(0, 10); }

function loadSpend() {
  try {
    const raw = JSON.parse(fs.readFileSync(SPEND_FILE, 'utf8'));
    if (raw && raw.date === today()) return raw;
  } catch (e) { /* 首次或损坏 */ }
  return { date: today(), calls: 0, spend: 0 };
}

function saveSpend(v) {
  try { fs.mkdirSync(path.dirname(SPEND_FILE), { recursive: true }); fs.writeFileSync(SPEND_FILE, JSON.stringify(v)); } catch (e) { /* ignore */ }
}

const GATEWAY_TOKEN = process.env.AI_GATEWAY_TOKEN || '';
const RATE_LIMIT = Number(process.env.AI_RATE_LIMIT || 60);   // 每分钟每 IP 请求数
const rate = new Map();

function rateOk(ip) {
  const now = Date.now();
  const rec = rate.get(ip) || { start: now, n: 0 };
  if (now - rec.start > 60000) { rec.start = now; rec.n = 0; }
  rec.n++;
  rate.set(ip, rec);
  return rec.n <= RATE_LIMIT;
}

const CACHE_ON = process.env.AI_CACHE !== '0';
const CACHE_DIR = process.env.AI_CACHE_DIR || path.join(__dirname, '..', '.cache', 'ai');
if (CACHE_ON) { try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (e) { /* ignore */ } }

function cacheKey(req) {
  var h = crypto.createHash('sha256');
  h.update(String(req.image || ''));
  h.update('|' + PROMPT_VERSION + '|' + (req.pose || '') + '|' + (req.hint || ''));
  h.update('|' + PROVIDER + '|' + (MODEL || defaultModel()));
  return h.digest('hex').slice(0, 32);
}

function defaultModel() {
  if (MODEL) return MODEL;
  if (PROVIDER === 'openai') return 'gpt-image-1';
  if (PROVIDER === 'gemini') return 'gemini-2.5-flash-image';
  if (PROVIDER === 'dashscope' || PROVIDER === 'qwen') return 'qwen-image-edit-plus';
  if (PROVIDER === 'volc' || PROVIDER === 'seededit') return 'doubao-seededit-3-0-i2i-250628';
  if (PROVIDER === 'modelscope' || PROVIDER === 'ms') return 'Qwen/Qwen-Image-Edit';
  return 'mock';
}

const state = { used: 0, cacheHits: 0, requests: 0, failures: 0, totalMs: 0, startedAt: new Date().toISOString(), lastError: '' };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/* ------------------------------------------------------------ 提示词设计 */

/**
 * 每个光标一个"动作"：角色用肢体表达这个光标的含义（参考奶蛙光标那种"角色在演光标"的做法）。
 * 光标符号本身由前端精确合成（热点要准），所以这里明确要求模型不要画符号，只改动作。
 */
const POSE_TEXT = {
  Arrow: 'cheerfully pointing up and to the upper-left with one index finger, the other hand on the hip',
  Help: 'tilting the head with a puzzled, curious face, scratching the head with one hand',
  AppStarting: 'busily jogging in place, arms pumping, determined but happy face',
  Wait: 'sitting cross-legged and yawning sleepily, holding a small cup of tea, patiently waiting',
  Crosshair: 'squinting one eye and framing something with both hands (fingers forming a small rectangle), very focused',
  IBeam: 'reading an open book held in both hands, calm and focused',
  NWPen: 'holding a big pencil in one hand as if writing in the air, concentrating',
  No: 'crossing both forearms into a big X in front of the chest, stern refusing face',
  SizeNS: 'stretching tall: one arm straight up above the head, the other arm straight down along the body',
  SizeWE: 'arms stretched out wide to both sides, perfectly horizontal, like a T-pose',
  SizeNWSE: 'body leaning diagonally, one arm reaching to the upper-left and the other to the lower-right',
  SizeNESW: 'body leaning diagonally, one arm reaching to the upper-right and the other to the lower-left',
  SizeAll: 'pushing forward with both palms as if moving a heavy box, legs braced',
  UpArrow: 'raising one arm straight up and pointing at the sky, the other hand on the hip',
  Hand: 'reaching forward with one hand, index finger extended as if tapping a button, curious face',
  Pin: 'holding an unfolded paper map with both hands, looking around like an explorer',
  Person: 'waving hello with one hand, big friendly smile',
  // 旧的 6 个通用姿势（"省钱模式"仍在用）
  'hold-left': 'both hands slightly raised to the left, palms open and empty',
  'hold-right': 'both hands slightly raised to the right, palms open and empty',
  'hold-top': 'both hands raised above the head, palms open and empty',
  'hold-front': 'standing facing the viewer, both arms slightly bent in front of the chest, hands open and empty',
  'push-forward': 'leaning forward energetically, both hands raised as if cheering',
  'side-by-side': 'standing with body turned slightly, one arm stretched out to the side'
};

/** 提示词改了就换版本号，旧缓存自动失效 */
const PROMPT_VERSION = 'p3';

function buildPrompt(pose, style, hint) {
  const p = POSE_TEXT[pose] || POSE_TEXT['hold-front'];
  return [
    'Edit the reference image. Keep EXACTLY the same character: same face, hairstyle, hair color, outfit, accessories, colors and chibi proportions.',
    'Change ONLY the pose and expression: the character is ' + p + '.',
    'Full body visible from head to feet, centered, the character fills about 85% of the image height.',
    style ? String(style).slice(0, 200) + '.' : 'Same cute chibi art style as the reference, clean line art, soft shading.',
    'Plain solid pure white background. No scenery, no floor shadow, no text, no frame, no border, no outline sticker effect.',
    'Do NOT draw any mouse cursor, arrow icon, hourglass, UI symbol or extra character.',
    hint ? String(hint).slice(0, 200) : ''
  ].filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ 供应商 */

function mimeOf(dataUrl) {
  const m = /^data:([^;,]+);base64,/.exec(dataUrl || '');
  return m ? m[1] : 'image/png';
}

function b64Of(dataUrl) {
  const i = (dataUrl || '').indexOf('base64,');
  return i >= 0 ? dataUrl.slice(i + 7) : '';
}

async function callMock(req) {
  const delay = Number(process.env.AI_MOCK_DELAY_MS || 0);
  if (delay > 0) await new Promise(function (r) { setTimeout(r, delay); });
  // 原样返回（可选染色），用于零成本联调
  return [{ mime: mimeOf(req.image), dataUrl: req.image }];
}

async function callOpenAI(req) {
  const model = MODEL || 'gpt-image-1';
  const form = new FormData();
  form.append('model', model);
  form.append('prompt', buildPrompt(req.pose, req.style, req.hint));
  form.append('size', '1024x1024');
  form.append('n', '1');
  // 光标最需要透明底：gpt-image-1 支持显式透明，其他家只能靠我们后期抠
  if (process.env.AI_TRANSPARENT !== '0') {
    form.append('background', 'transparent');
    form.append('output_format', 'png');
  }
  if (process.env.AI_QUALITY) form.append('quality', process.env.AI_QUALITY);
  const blob = new Blob([Buffer.from(b64Of(req.image), 'base64')], { type: mimeOf(req.image) });
  form.append('image', blob, 'character.png');

  const res = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + API_KEY },
    body: form
  });
  const text = await res.text();
  if (!res.ok) throw new Error('OpenAI HTTP ' + res.status + ': ' + text.slice(0, 300));
  const json = JSON.parse(text);
  const item = (json.data || [])[0] || {};
  if (!item.b64_json) throw new Error('OpenAI 返回里没有 b64_json');
  return [{ mime: 'image/png', dataUrl: 'data:image/png;base64,' + item.b64_json }];
}

async function callGemini(req) {
  const model = MODEL || 'gemini-2.5-flash-image';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(API_KEY);
  const body = {
    contents: [{
      parts: [
        { text: buildPrompt(req.pose, req.style, req.hint) },
        { inline_data: { mime_type: mimeOf(req.image), data: b64Of(req.image) } }
      ]
    }]
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('Gemini HTTP ' + res.status + ': ' + text.slice(0, 300));
  const json = JSON.parse(text);
  const parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
  const out = parts.filter((p) => p.inlineData || p.inline_data).map((p) => {
    const d = p.inlineData || p.inline_data;
    return { mime: d.mimeType || d.mime_type || 'image/png', dataUrl: 'data:' + (d.mimeType || d.mime_type || 'image/png') + ';base64,' + d.data };
  });
  if (!out.length) throw new Error('Gemini 没返回图片');
  return out;
}

/** 把远端图片 URL 抓成 data URL（Qwen 返回的是临时链接） */
async function fetchAsDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('抓取生成图失败 HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const mime = res.headers.get('content-type') || 'image/png';
  return 'data:' + mime + ';base64,' + buf.toString('base64');
}

function imageFromAny(value) {
  if (!value) throw new Error('供应商没返回图片');
  if (String(value).indexOf('data:') === 0) return Promise.resolve(String(value));
  if (/^https?:/.test(value)) return fetchAsDataUrl(value);
  return Promise.resolve('data:image/png;base64,' + value);
}

/** 阿里云百炼 / 通义千问 图像编辑（qwen-image-edit 系列） */
async function callDashScope(req) {
  const model = MODEL || 'qwen-image-edit-plus';
  const url = (BASE || 'https://dashscope.aliyuncs.com') +
    '/api/v1/services/aigc/multimodal-generation/generation';
  const body = {
    model: model,
    input: {
      messages: [{
        role: 'user',
        content: [
          { image: req.image },
          { text: buildPrompt(req.pose, req.style, req.hint) }
        ]
      }]
    },
    parameters: { n: 1, watermark: false }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('DashScope HTTP ' + res.status + ': ' + text.slice(0, 300));
  const json = JSON.parse(text);
  const content = (((json.output || {}).choices || [])[0] || {}).message || {};
  const item = (content.content || []).filter(function (c) { return c.image; })[0];
  if (!item) throw new Error('DashScope 返回里没有图片：' + text.slice(0, 200));
  return [{ mime: 'image/png', dataUrl: await imageFromAny(item.image) }];
}

/** 火山方舟 SeedEdit（图片指令编辑） */
async function callVolc(req) {
  const model = MODEL || 'doubao-seededit-3-0-i2i-250628';
  const url = (BASE || 'https://ark.cn-beijing.volces.com') + '/api/v3/images/generations';
  const body = {
    model: model,
    prompt: buildPrompt(req.pose, req.style, req.hint),
    image: req.image,
    response_format: 'b64_json',
    size: '1024x1024',
    watermark: false
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('火山方舟 HTTP ' + res.status + ': ' + text.slice(0, 300));
  const json = JSON.parse(text);
  const d = (json.data || [])[0];
  if (!d) throw new Error('火山方舟返回里没有图片：' + text.slice(0, 200));
  return [{ mime: 'image/png', dataUrl: await imageFromAny(d.b64_json || d.url) }];
}
/** 429/5xx 自动退避重试：百炼对图像模型有每分钟请求数限制 */
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function withRetry(fn, label) {
  const attempts = Number(process.env.AI_RETRY || 8);
  let delay = Number(process.env.AI_RETRY_BASE_MS || 45000);
  for (let i = 0; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e && e.message) || e);
      const retriable = /HTTP 429|Throttling|RateQuota|HTTP 5\d\d|fetch failed|ECONNRESET|ETIMEDOUT/.test(msg);
      if (!retriable || i === attempts) throw e;
      console.log('  ' + (label || 'call') + ' 第 ' + (i + 1) + ' 次失败（' + msg.slice(0, 90) + '），' + Math.round(delay / 1000) + 's 后重试');
      await sleep(delay);
      delay = Math.min(Math.round(delay * 1.5), 180000);
    }
  }
}

/** 两次调用之间的最小间隔，降低撞限流的概率 */
let lastCallAt = 0;
async function pace() {
  // 百炼图像模型每分钟配额很低：默认 45 秒一次，可用 AI_PACE_MS 覆盖
  const dflt = (PROVIDER === 'qwen' || PROVIDER === 'dashscope') ? 45000 : 0;
  const gap = Number(process.env.AI_PACE_MS || dflt);
  if (!gap) return;
  const wait = lastCallAt + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
}
async function moderate(image) {
  const url = process.env.AI_MODERATION_URL;
  if (!url) return { ok: true, skipped: true };
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: image })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j && j.ok === false) return { ok: false, reason: j.reason || '内容审核未通过' };
    return { ok: true };
  } catch (e) {
    return { ok: true, note: '审核服务不可达，已放行：' + String(e.message || e) };
  }
}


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
  const VP = String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase();
  if (VP === 'openai') return 'gpt-4o-mini';
  if (VP === 'gemini') return 'gemini-2.0-flash';
  if (VP === 'volc' || VP === 'seededit') return 'doubao-1.5-vision-pro';
  if (VP === 'mock') return 'mock-vision';
  if (VP === 'ollama' || VP === 'local') return 'qwen3-vl:4b-instruct';
  if (VP === 'zhipu' || VP === 'bigmodel' || VP === 'glm') return 'glm-4.6v-flash';
  return 'qwen3-vl-plus';
}

async function callVisionInner(req) {
  const VP = String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase();
  const vBase = String(process.env.AI_VISION_BASE_URL || BASE || '').replace(/\/+$/, '');
  const model = visionModelName();
  const key = VISION_KEY || (VP === 'ollama' || VP === 'local' ? 'ollama' : '');
  if (!key) throw new Error('没有配置 AI_API_KEY（本地 Ollama 可设 AI_API_KEY=ollama）');

  if (VP === 'zhipu' || VP === 'bigmodel' || VP === 'glm') {
    const zBase = (vBase || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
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
    return (msg.content || []).map(function (c) { return c.text; }).filter(Boolean).join('\n');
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
    return parts.map(function (x) { return x.text; }).filter(Boolean).join('\n');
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
  const url = (vBase || 'https://dashscope.aliyuncs.com').replace(/\/+$/, '') + '/compatible-mode/v1/chat/completions';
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
  return (msg.content || []).map(function (c) { return c.text; }).filter(Boolean).join('\n');
}

function friendlyVisionError(msg) {
  var m = String(msg || '');
  if (/FreeTierOnly|Free quota exhausted/i.test(m)) {
    return '百炼账号是「仅免费额度」模式，该模型的免费额度已用完：请到百炼控制台关闭该模式或充值后再试（视觉分析约 ¥0.01/次）';
  }
  if (/Model not exist/i.test(m)) {
    return '视觉模型不存在：请用 AI_VISION_MODEL 指定可用模型（如 qwen3-vl-plus）';
  }
  return m;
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


/** 魔搭 ModelScope：Qwen-Image-Edit（异步任务） */
async function callModelscope(req) {
  const model = MODEL || 'Qwen/Qwen-Image-Edit';
  const base = (BASE || 'https://api-inference.modelscope.cn').replace(/\/+$/, '');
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

  const MS_TIMEOUT = Number(process.env.AI_MS_TIMEOUT_MS || 600000);
  const deadline = Date.now() + MS_TIMEOUT;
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
    if (status && status !== 'RUNNING' && status !== 'PENDING') console.log('  ModelScope 状态：' + status + ' 已等 ' + Math.round((Date.now() - deadline + MS_TIMEOUT) / 1000) + 's');
    if (status === 'FAILED' || status === 'FAIL') {
      throw new Error('ModelScope 任务失败：' + (j.error || j.message || pollText.slice(0, 200)));
    }
  }
  throw new Error('ModelScope 超时（排队 ' + Math.round(MS_TIMEOUT / 60000) + ' 分钟仍未出图）');
}

async function callProvider(req) {
  if (PROVIDER === 'mock') return callMock(req);
  await pace();
  return withRetry(function () { return callProviderInner(req); }, req.pose);
}

async function callProviderInner(req) {
  if (!API_KEY) throw new Error('没有配置 AI_API_KEY');
  if (PROVIDER === 'openai') return callOpenAI(req);
  if (PROVIDER === 'gemini') return callGemini(req);
  if (PROVIDER === 'dashscope' || PROVIDER === 'qwen') return callDashScope(req);
  if (PROVIDER === 'volc' || PROVIDER === 'seededit') return callVolc(req);
  if (PROVIDER === 'modelscope' || PROVIDER === 'ms') return callModelscope(req);
  throw new Error('不支持的供应商：' + PROVIDER);
}

/* ------------------------------------------------------------------ HTTP */

const ALLOWED_ORIGINS = (process.env.AI_ALLOWED_ORIGINS || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

// Origin: null 不只来自 file://，任何网站的沙箱 iframe 也会发 null，所以默认不放行
const ALLOW_NULL_ORIGIN = process.env.AI_ALLOW_NULL_ORIGIN === '1';

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;                 // 非浏览器（curl/node）不需要 CORS
  if (origin === 'null') return ALLOW_NULL_ORIGIN;
  try {
    const o = new URL(origin);
    if (o.host === req.headers.host) return true;   // 同源
    if (ALLOWED_ORIGINS.indexOf(origin) >= 0) return true;
  } catch (e) { /* 非法 origin */ }
  return false;
}

function corsHeaders(req) {
  if (!originAllowed(req)) return {};
  return {
    'Access-Control-Allow-Origin': req.headers.origin,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Gateway-Token',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin'
  };
}

function failUpstream(res, e, started) {
  var msg = String((e && e.message) || e);
  state.lastError = msg;
  if (/FreeTierOnly|Free quota exhausted/i.test(msg)) {
    sendJson(res, 402, {
      ok: false,
      error: '账号是「仅免费额度」模式，图像模型的免费额度已用完。请到百炼控制台：关闭「仅免费额度」开关，或充值后再试（约 ¥0.5/张）。',
      ms: Date.now() - started
    });
    return;
  }
  if (/HTTP 429|Throttling|RateQuota/.test(msg)) {
    sendJson(res, 429, {
      ok: false,
      error: '上游限流：该模型每分钟配额很低，已自动重试仍失败。请等 1 分钟再点「只重跑失败」，已成功的不会重复计费。',
      ms: Date.now() - started
    });
    return;
  }
  if (/超时|timeout/i.test(msg)) {
    sendJson(res, 504, {
      ok: false,
      error: '上游排队太久没出图（' + msg + '）。魔搭免费额度高峰期要排队，过几分钟点「重试失败的」即可，已成功的不会重做。',
      ms: Date.now() - started
    });
    return;
  }
  if (/HTTP 401|HTTP 403|Unauthorized|invalid.*token/i.test(msg)) {
    sendJson(res, 502, { ok: false, error: '上游拒绝了密钥（' + msg.slice(0, 80) + '）。检查 .secrets 里的 Token 是否过期，改完重启网关。', ms: Date.now() - started });
    return;
  }
  sendJson(res, 502, { ok: false, error: msg, ms: Date.now() - started });
}

function sendJson(res, status, obj, extraHeaders) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  }, extraHeaders || {}));
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大（上限 ' + Math.round(limit / 1024 / 1024) + 'MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, root, urlPath) {
  let clean;
  try { clean = decodeURIComponent(urlPath.split('?')[0]); } catch (e) { res.writeHead(400).end('bad path'); return; }
  if (clean.indexOf('\0') >= 0) { res.writeHead(400).end('bad path'); return; }
  let file = path.resolve(root, '.' + (clean === '/' ? '/index.html' : clean));
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(403).end('forbidden'); return; }
  // 点开头的一律不对外：.secrets（key）、.git、.cache（生成图/消费记录）
  const segs = rel.split(path.sep);
  if (segs.some(function (x) { return x.charAt(0) === '.'; })) { res.writeHead(403).end('forbidden'); return; }
  // 测试产物、构建产物、本地配置也不对外
  if (/^(node_modules|test[\\/]out|dist[\\/])/i.test(rel) || rel === path.join('config', 'env.json')) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + clean); return; }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': path.extname(file) === '.html' ? 'no-store' : 'public, max-age=60',
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));

  // 统一的 CORS 头（只对同源 / file:// / 白名单生效）
  const cors = corsHeaders(req);
  Object.keys(cors).forEach(function (k) { res.setHeader(k, cors[k]); });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    sendJson(res, 200, {
      status: 'ok',
      provider: PROVIDER,
      model: MODEL || defaultModel(),
      hasKey: !!API_KEY,
      used: state.used,
      cacheHits: state.cacheHits,
      quota: QUOTA,
      pricePerImage: (PROVIDER === 'modelscope' || PROVIDER === 'ms') ? 0 : PRICE,
      dailyBudget: DAILY_BUDGET,
      todaySpend: loadSpend().spend,
      todayCalls: loadSpend().calls,
      modelLabel: defaultModel(),
      visionModel: visionModelName(),
      visionProvider: String(process.env.AI_VISION_PROVIDER || PROVIDER).toLowerCase(),
      visionHasKey: !!VISION_KEY,
      modelscopeToken: !!MS_TOKEN,
      startedAt: state.startedAt,
      lastError: state.lastError
    });
    return;
  }

  // 防跨站刷费用：浏览器发来的请求（带 Origin）必须是同源/白名单；
  // POST 还必须是 application/json —— 这会强制跨站请求先走预检，no-cors 的「简单请求」进不来
  if (url.pathname.indexOf('/api/') === 0 && req.method === 'POST') {
    // 只监听本机时，Host 也必须是本机名：挡 DNS 重绑定（恶意域名解析到 127.0.0.1 后 Origin 与 Host 会"同源"）
    if (LOOPBACK.indexOf(args.host) >= 0) {
      const hostName = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
      if (LOOPBACK.indexOf(hostName) < 0) {
        sendJson(res, 403, { ok: false, error: '拒绝非本机 Host：' + req.headers.host });
        return;
      }
    }
    if (req.headers.origin && !originAllowed(req)) {
      sendJson(res, 403, { ok: false, error: '拒绝跨站请求：' + req.headers.origin + '（可用 AI_ALLOWED_ORIGINS 放行）' });
      return;
    }
    const ctype = String(req.headers['content-type'] || '').toLowerCase();
    if (ctype.indexOf('application/json') !== 0) {
      sendJson(res, 415, { ok: false, error: 'Content-Type 必须是 application/json' });
      return;
    }
  }

  if (url.pathname.indexOf('/api/') === 0 || url.pathname === '/stats') {
    if (GATEWAY_TOKEN && req.headers['x-gateway-token'] !== GATEWAY_TOKEN) {
      sendJson(res, 401, { ok: false, error: '缺少或错误的 X-Gateway-Token' });
      return;
    }
    const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
    if (!rateOk(ip)) {
      sendJson(res, 429, { ok: false, error: '请求过于频繁（每分钟 ' + RATE_LIMIT + ' 次）' });
      return;
    }
  }

  if (url.pathname === '/stats') {
    sendJson(res, 200, {
      status: 'ok',
      provider: PROVIDER,
      model: defaultModel(),
      requests: state.requests,
      successes: state.used,
      failures: state.failures,
      cacheHits: state.cacheHits,
      avgMs: state.used ? Math.round(state.totalMs / state.used) : 0,
      todaySpend: loadSpend().spend,
      todayCalls: loadSpend().calls,
      dailyBudget: DAILY_BUDGET,
      moderation: process.env.AI_MODERATION_URL ? 'on' : 'off'
    });
    return;
  }

  if (url.pathname === '/api/analyze' && req.method === 'POST') {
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
        if (PROVIDER !== 'mock') {
          spend.calls++;
          spend.spend = Math.round((spend.spend + price) * 100) / 100;
          saveSpend(spend);
        }
        if (CACHE_ON && cacheFile) {
          try { fs.writeFileSync(cacheFile, JSON.stringify(result)); } catch (e) { /* ignore */ }
        }
        sendJson(res, 200, { ok: true, result: result, model: visionModelName(), ms: Date.now() - started, used: state.used });
      } catch (e) {
        failUpstream(res, e, started);
      }
    }).catch((e) => sendJson(res, 400, { ok: false, error: String(e.message || e) }));
    return;
  }

  if (url.pathname === '/api/pose' && req.method === 'POST') {
    if (state.used >= QUOTA) {
      sendJson(res, 429, { ok: false, error: '已达本次配额上限（' + QUOTA + ' 次），重启网关或调大 --quota' });
      return;
    }
    const started = Date.now();
    readBody(req, 12 * 1024 * 1024).then(async (body) => {
      if (!body.image || String(body.image).indexOf('data:image/') !== 0) {
        sendJson(res, 400, { ok: false, error: '缺少 image（需要 data:image/...;base64,...）' });
        return;
      }
      state.requests++;
      const pose = String(body.pose || 'hold-front');
      const mod = await moderate(body.image);
      if (!mod.ok) {
        state.failures++;
        sendJson(res, 400, { ok: false, error: '内容审核未通过：' + mod.reason });
        return;
      }
      const spend = loadSpend();
      if (DAILY_BUDGET > 0 && spend.spend + PRICE > DAILY_BUDGET) {
        sendJson(res, 429, {
          ok: false,
          error: '今日预算已用完（已花 ¥' + spend.spend.toFixed(1) + ' / 上限 ¥' + DAILY_BUDGET.toFixed(1) + '），明天再试或改 AI_DAILY_BUDGET'
        });
        return;
      }
      const hint = String(body.hint || '');
      const key = CACHE_ON ? cacheKey({ image: body.image, pose: pose, hint: hint }) : '';
      const cachedFile = key ? path.join(CACHE_DIR, key + '.png') : '';
      if (CACHE_ON && cachedFile && fs.existsSync(cachedFile)) {
        try {
          const b64 = fs.readFileSync(cachedFile).toString('base64');
          state.cacheHits++;
          sendJson(res, 200, {
            ok: true, provider: PROVIDER, pose: pose, cached: true,
            images: [{ mime: 'image/png', dataUrl: 'data:image/png;base64,' + b64 }],
            ms: 0, used: state.used
          });
          return;
        } catch (e) { /* 缓存坏了就继续真调 */ }
      }
      // 配额在成功后计数（429 不占额度）
      try {
        const images = await callProvider({ image: body.image, pose, style: body.style, hint: hint });
        state.used++;
        state.totalMs += Date.now() - started;
        if (PROVIDER !== 'mock') {
          spend.calls++;
          spend.spend = Math.round((spend.spend + PRICE) * 100) / 100;
          saveSpend(spend);
        }
        if (CACHE_ON && images[0] && images[0].dataUrl) {
          try {
            const i = images[0].dataUrl.indexOf('base64,');
            if (i > 0) fs.writeFileSync(path.join(CACHE_DIR, key + '.png'), Buffer.from(images[0].dataUrl.slice(i + 7), 'base64'));
          } catch (e) { /* 缓存失败不影响返回 */ }
        }
        sendJson(res, 200, {
          ok: true,
          provider: PROVIDER,
          pose: pose,
          images: images,
          ms: Date.now() - started,
          used: state.used
        });
      } catch (e) {
        failUpstream(res, e, started);
      }
    }).catch((e) => sendJson(res, 400, { ok: false, error: String(e.message || e) }));
    return;
  }

  if (url.pathname.indexOf('/api/') === 0) {
    sendJson(res, 404, { ok: false, error: '没有这个接口：' + url.pathname });
    return;
  }

  serveStatic(res, args.root, req.url);
});

// 对外监听（非回环地址）且会真实计费时，必须设访问令牌，否则局域网/公网谁都能花你的钱
if (LOOPBACK.indexOf(args.host) < 0 && PROVIDER !== 'mock' && !GATEWAY_TOKEN) {
  console.error('拒绝启动：监听 ' + args.host + ' 且供应商为 ' + PROVIDER + '，但没有设置 AI_GATEWAY_TOKEN。');
  console.error('请设置 AI_GATEWAY_TOKEN，或改用 --host 127.0.0.1。');
  process.exit(1);
}

server.listen(args.port, args.host, () => {
  console.log('AI 网关：http://' + args.host + ':' + args.port);
  console.log('  供应商：' + PROVIDER + (PROVIDER === 'mock' ? '（零成本联调，原样返回）' : '  模型：' + defaultModel()));
  console.log('  key：' + (API_KEY ? '已配置' : '未配置') + '   配额：' + QUOTA + ' 次/进程');
  console.log('  静态目录：' + args.root);
});
