// patch-probe.js —— 网关探测改为按需（点 AI 时），避免静态站 404 控制台错误
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 启动时不再探测
s = s.replace(/\n  probeGateway\(\);/, '\n');

// 2) 当前实现改名，外层加一个按需探测的包装
s = s.replace(/function applyAIPoses\(opts\) \{/, 'function applyAIPosesInner(opts) {');

const wrapper = `
  /** 需要网关信息时再探测（静态站上不会产生 404 请求） */
  function withGatewayInfo() {
    var base = gatewayBase();
    if (!base) return Promise.resolve(null);
    if (aiInfo) return Promise.resolve(aiInfo);
    return fetch(base + '/health', { headers: gatewayHeaders() })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.status === 'ok') aiInfo = j; return aiInfo; })
      .catch(function () { return null; });
  }

  function applyAIPoses(opts) {
    return withGatewayInfo().then(function () { return applyAIPosesInner(opts); });
  }

`;

s = s.replace('  function applyAIPosesInner(opts) {', wrapper + '  function applyAIPosesInner(opts) {');

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
