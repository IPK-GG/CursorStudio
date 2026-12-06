// patch-security.js —— 网关安全加固
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'server', 'gateway.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

/* 1) 路径穿越：用 path.relative 判断，避免同前缀兄弟目录绕过 */
s = s.replace(
  /function serveStatic\(res, root, urlPath\) \{[\s\S]*?\n\}/,
  `function serveStatic(res, root, urlPath) {
  let clean;
  try { clean = decodeURIComponent(urlPath.split('?')[0]); } catch (e) { res.writeHead(400).end('bad path'); return; }
  if (clean.indexOf('\\0') >= 0) { res.writeHead(400).end('bad path'); return; }
  let file = path.resolve(root, '.' + (clean === '/' ? '/index.html' : clean));
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(403).end('forbidden'); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + clean); return; }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': path.extname(file) === '.html' ? 'no-store' : 'public, max-age=60',
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(file).pipe(res);
}`
);

/* 2) CORS：只允许同源 + file://（origin=null） + 白名单 */
s = s.replace(
  /function sendJson\(res, status, obj, extraHeaders\) \{/,
  `const ALLOWED_ORIGINS = (process.env.AI_ALLOWED_ORIGINS || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;                 // 非浏览器（curl/node）不需要 CORS
  if (origin === 'null') return true;        // file:// 打开页面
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

function sendJson(res, status, obj, extraHeaders) {`
);

/* sendJson 的 CORS 头改为按请求判断 */
s = s.replace(
  /    'Access-Control-Allow-Origin': \*',\n    'Cache-Control': 'no-store'/,
  `    'Cache-Control': 'no-store'`
);
s = s.replace(
  /  res\.writeHead\(status, Object\.assign\(\{\n    'Content-Type': 'application\/json; charset=utf-8',\n    'Content-Length': body\.length,/,
  `  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,`
);

/* 3) OPTIONS 预检也走同样的判断 */
s = s.replace(
  /    res\.writeHead\(204, \{\n      'Access-Control-Allow-Origin': \*',\n      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',\n      'Access-Control-Allow-Headers': 'Content-Type'\n    \}\);/,
  `    const h = corsHeaders(req);
    res.writeHead(204, h);`
);

/* 4) 可选令牌 + 简易限速 */
s = s.replace(
  /const CACHE_ON = process\.env\.AI_CACHE !== '0';/,
  `const GATEWAY_TOKEN = process.env.AI_GATEWAY_TOKEN || '';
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

const CACHE_ON = process.env.AI_CACHE !== '0';`
);

/* 5) 在 /api 路由前做令牌与限速 */
s = s.replace(
  /  if \(url\.pathname === '\/stats'\) \{/,
  `  if (url.pathname.indexOf('/api/') === 0 || url.pathname === '/stats') {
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

  if (url.pathname === '/stats') {`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
