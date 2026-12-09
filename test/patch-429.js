// patch-429.js —— 上游限流返回 429 + 人话
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 统一的失败出口
s = s.replace(
  /function sendJson\(res, status, obj, extraHeaders\) \{/,
  `function failUpstream(res, e, started) {
  var msg = String((e && e.message) || e);
  state.lastError = msg;
  if (/HTTP 429|Throttling|RateQuota/.test(msg)) {
    sendJson(res, 429, {
      ok: false,
      error: '上游限流：该模型每分钟配额很低，已自动重试仍失败。请等 1 分钟再点「只重跑失败」，已成功的不会重复计费。',
      ms: Date.now() - started
    });
    return;
  }
  sendJson(res, 502, { ok: false, error: msg, ms: Date.now() - started });
}

function sendJson(res, status, obj, extraHeaders) {`
);

// 2) 两处 catch 都走统一出口
s = s.replace(
  /      \} catch \(e\) \{\r?\n\s*state\.lastError = String\(e\.message \|\| e\);\r?\n\s*sendJson\(res, 502, \{ ok: false, error: state\.lastError, ms: Date\.now\(\) - started \}\);\r?\n\s*\}/g,
  `      } catch (e) {
        failUpstream(res, e, started);
      }`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched 429');
