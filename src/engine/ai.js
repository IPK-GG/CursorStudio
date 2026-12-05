/*!
 * ai.js —— 可选的云端视觉模型（OpenAI 兼容接口）
 *
 * 原则：
 *  1. 不填 key 就完全不联网，本地引擎照常出图；
 *  2. 只有用户点「云端增强」才会发请求（会产生费用，界面必须写清楚）；
 *  3. 任何失败都返回 {ok:false}，调用方保持本地结果，绝不阻塞出图。
 *
 * 请求体刻意要求严格 JSON，避免模型返回一段散文导致解析失败。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.CS = root.CS || {};
    root.CS.ai = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STORAGE_KEY = 'cursor-studio.ai.v1';

  var DEFAULTS = {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: '',
    timeoutMs: 45000,
    maxImage: 512
  };

  var SYSTEM_PROMPT = [
    '你是鼠标光标设计师。用户给一张图片，你要判断能不能做成 Windows 光标，并给出参数。',
    '只返回 JSON，不要任何解释文字，结构如下：',
    '{',
    '  "usable": true,',
    '  "removeBackground": true,',
    '  "subject": { "x": 0.1, "y": 0.2, "w": 0.6, "h": 0.5 },',
    '  "style": "flat" | "photo" | "pixel" | "line",',
    '  "hotspot": { "u": 0.2, "v": 0.1 },',
    '  "palette": ["#ffffff", "#111111"],',
    '  "notes": "一句话说明为什么这么选",',
    '  "risks": ["可能的问题"]',
    '}',
    'subject 是主体在图片中的归一化包围盒；hotspot 是点击点在主体框内的归一化位置，',
    '箭头类放尖端、手型放指尖、其余居中。'
  ].join('\n');

  function loadConfig() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULTS));
      return Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), JSON.parse(raw));
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULTS));
    }
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      return true;
    } catch (e) {
      return false;
    }
  }

  function clearConfig() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
  }

  /** 把一段可能带 ```json 包裹、或前后有废话的文本抠成 JSON。 */
  function extractJson(text) {
    if (!text) return null;
    var cleaned = String(text).trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/, '')
      .trim();
    try { return JSON.parse(cleaned); } catch (e) { /* 继续尝试 */ }
    var start = cleaned.indexOf('{');
    var end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (e2) { /* 放弃 */ }
    }
    return null;
  }

  function normalize(result) {
    if (!result || typeof result !== 'object') return null;
    var style = ['flat', 'photo', 'pixel', 'line'].indexOf(result.style) >= 0 ? result.style : 'flat';
    var subj = result.subject || {};
    var clamp01 = function (v, d) {
      var n = Number(v);
      if (!isFinite(n)) return d;
      return Math.max(0, Math.min(1, n));
    };
    return {
      usable: result.usable !== false,
      removeBackground: result.removeBackground !== false,
      subject: {
        x: clamp01(subj.x, 0), y: clamp01(subj.y, 0),
        w: clamp01(subj.w, 1), h: clamp01(subj.h, 1)
      },
      style: style,
      hotspot: {
        u: clamp01((result.hotspot || {}).u, 0.5),
        v: clamp01((result.hotspot || {}).v, 0.5)
      },
      palette: Array.isArray(result.palette) ? result.palette.slice(0, 6) : [],
      notes: typeof result.notes === 'string' ? result.notes : '',
      risks: Array.isArray(result.risks) ? result.risks.slice(0, 4) : []
    };
  }

  /**
   * 调云端模型分析一张图。
   * toDataUrl(pixmap) 由调用方提供（浏览器用 canvas，Node 里不调用本函数）。
   */
  function analyzeImage(pixmap, cfg, toDataUrl) {
    var conf = cfg || loadConfig();
    // 预发布/生产走部署方网关：前端不接触 key
    var gateway = String(conf.gatewayUrl || '').trim();
    if (!gateway && !conf.apiKey) return Promise.resolve({ ok: false, error: '没有配置 API key' });

    var url = gateway
      ? (/\/chat\/completions\/?$/.test(gateway) ? gateway : gateway.replace(/\/+$/, '') + '/chat/completions')
      : String(conf.baseUrl || '').replace(/\/+$/, '') + '/chat/completions';
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, conf.timeoutMs || 45000) : null;

    var body = {
      model: conf.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: '分析这张图，按系统提示的 JSON 结构返回。' },
            { type: 'image_url', image_url: { url: toDataUrl(pixmap) } }
          ]
        }
      ]
    };

    var headers = { 'Content-Type': 'application/json' };
    if (!gateway) headers['Authorization'] = 'Bearer ' + conf.apiKey;

    var started = Date.now();
    return fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (txt) {
          throw new Error('HTTP ' + res.status + '：' + txt.slice(0, 200));
        });
      }
      return res.json();
    }).then(function (data) {
      var content = data && data.choices && data.choices[0] &&
        data.choices[0].message && data.choices[0].message.content;
      var parsed = normalize(extractJson(content));
      if (!parsed) throw new Error('模型返回的不是预期 JSON');
      parsed.ok = true;
      parsed.elapsedMs = Date.now() - started;
      parsed.raw = data;
      return parsed;
    }).catch(function (err) {
      return {
        ok: false,
        error: (err && err.name === 'AbortError') ? '请求超时' : String(err && err.message || err),
        elapsedMs: Date.now() - started
      };
    }).then(function (out) {
      if (timer) clearTimeout(timer);
      return out;
    });
  }

  /** 只发一个极小的请求，验证 baseUrl / key / model 是否可用。 */
  function testConnection(cfg) {
    var conf = cfg || loadConfig();
    if (!conf.apiKey) return Promise.resolve({ ok: false, error: '没有配置 API key' });
    var url = String(conf.baseUrl || '').replace(/\/+$/, '') + '/models';
    var started = Date.now();
    return fetch(url, {
      headers: { 'Authorization': 'Bearer ' + conf.apiKey }
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var msg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
          return { ok: false, error: msg };
        }
        var ids = (data && data.data || []).map(function (m) { return m.id; });
        return { ok: true, models: ids.slice(0, 40), elapsedMs: Date.now() - started };
      });
    }).catch(function (e) {
      return { ok: false, error: String(e && e.message || e) };
    });
  }

  return {
    DEFAULTS: DEFAULTS,
    SYSTEM_PROMPT: SYSTEM_PROMPT,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    clearConfig: clearConfig,
    analyzeImage: analyzeImage,
    testConnection: testConnection,
    extractJson: extractJson,
    normalize: normalize
  };
});
