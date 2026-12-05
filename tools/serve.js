#!/usr/bin/env node
/**
 * serve.js —— 零依赖静态服务器，用于本地开发与环境联调
 *
 *   node tools/serve.js                 # 服务仓库根目录（开发用，配置回退到 dev）
 *   node tools/serve.js --dir dist/prod # 服务构建产物（模拟线上）
 *   node tools/serve.js --dir dist/staging --port 8081
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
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

function parseArgs(argv) {
  const out = { dir: ROOT, port: 8080 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dir') out.dir = path.resolve(argv[++i]);
    else if (argv[i] === '--port') out.port = Number(argv[++i]);
  }
  return out;
}

const args = parseArgs(process.argv);

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.join(args.dir, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(args.dir)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + urlPath);
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=60'
  });
  fs.createReadStream(file).pipe(res);
});

server.listen(args.port, '127.0.0.1', () => {
  console.log('服务 ' + args.dir);
  console.log('http://127.0.0.1:' + args.port + '/');
});
