/**
 * static-check.js —— 静态一致性检查
 *
 *  1. 用 theme.js 生成一份真实的 install.ps1 / install.inf 落盘，供 PowerShell 做语法与行为测试
 *  2. index.html 里每个 <script src> 都要真实存在，且引擎脚本顺序正确（依赖在前）
 *  3. index.html 里的 id 必须覆盖 src/ui/*.js 里所有 $("#...") 引用
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

const THEME = require(path.join(ROOT, 'src', 'engine', 'theme.js'));

/* ---------------------------------------------- 1. 生成安装脚本 */

const ps1 = THEME.installPs1('我的光标', { Arrow: 'Arrow.cur' });
fs.writeFileSync(path.join(OUT, 'install.ps1'), '\ufeff' + ps1.replace(/\r?\n/g, '\r\n'), 'utf8');
console.log('写出 install.ps1：' + ps1.split('\n').length + ' 行，' + Buffer.byteLength(ps1) + ' 字节');

const inf = THEME.installInf('我的光标', { Arrow: 'Arrow.cur' });
fs.writeFileSync(path.join(OUT, 'install.inf'), '\ufeff' + inf.replace(/\r?\n/g, '\r\n'), 'utf8');
console.log('写出 install.inf：' + inf.split('\r\n').length + ' 行');

/* ---------------------------------------------- 2. 脚本清单与顺序 */

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const missingScripts = scripts.filter(s => !fs.existsSync(path.join(ROOT, s)));
console.log('\nindex.html 引用脚本 ' + scripts.length + ' 个');
if (missingScripts.length) {
  console.log('!! 引用了不存在的脚本：' + missingScripts.join(', '));
  process.exitCode = 1;
} else {
  console.log('✓ 全部脚本存在');
}

const orderIssues = [];
function before(a, b, why) {
  const ia = scripts.findIndex(s => s.endsWith(a));
  const ib = scripts.findIndex(s => s.endsWith(b));
  if (ia < 0 || ib < 0) orderIssues.push(a + ' 或 ' + b + ' 不在 index.html 里');
  else if (ia > ib) orderIssues.push(why + '：' + a + ' 应在 ' + b + ' 之前');
}
before('src/cur.js', 'src/engine/theme.js', '编码器先于打包器');
before('src/engine/pixmap.js', 'src/engine/segment.js', '位图基础先于抠图');
before('src/engine/agent.js', 'src/ui/app.js', '引擎先于界面');
before('src/engine/ai.js', 'src/ui/settings.js', 'AI 模块先于设置页');
if (orderIssues.length) {
  console.log('!! 脚本顺序问题：' + orderIssues.join('；'));
  process.exitCode = 1;
} else {
  console.log('✓ 脚本依赖顺序正确');
}

/* ---------------------------------------------- 3. id 交叉检查 */

const htmlIds = new Set();
for (const m of html.matchAll(/\bid="([^"]+)"/g)) htmlIds.add(m[1]);

const uiDir = path.join(ROOT, 'src', 'ui');
const uiFiles = fs.readdirSync(uiDir).filter(f => f.endsWith('.js'));
const used = new Map();
const ID_CALL = /(^|[^$])\$\(\s*'#([\w-]+)'\s*\)/g;
for (const f of uiFiles) {
  const src = fs.readFileSync(path.join(uiDir, f), 'utf8');
  let m;
  while ((m = ID_CALL.exec(src))) used.set(m[2], f);
}

const missing = [...used.keys()].filter(id => !htmlIds.has(id));
console.log('\nHTML 里定义的 id：' + htmlIds.size + ' 个');
console.log('UI 里引用的 id：' + used.size + ' 个');
if (missing.length) {
  console.log('!! 引用了但 HTML 里没有：' + missing.map(id => id + '（' + used.get(id) + '）').join(', '));
  process.exitCode = 1;
} else {
  console.log('✓ 所有 $("#id") 都能在 index.html 里找到');
}

const unused = [...htmlIds].filter(id => !used.has(id));
if (unused.length) console.log('（HTML 里有但 UI 没直接引用的 id：' + unused.join(', ') + '）');

/* ---------------------------------------------- 4. 关键文件存在 */

const must = [
  'styles/app.css',
  'src/engine/pixmap.js', 'src/engine/analyze.js', 'src/engine/saliency.js',
  'src/engine/segment.js', 'src/engine/stylize.js', 'src/engine/hotspot.js',
  'src/engine/slots.js', 'src/engine/theme.js', 'src/engine/agent.js', 'src/engine/ai.js',
  'src/ui/app.js', 'src/ui/draw.js', 'src/ui/dom.js', 'src/ui/settings.js', 'src/ui/env.js',
  'tools/build.js', 'tools/env-config.js', 'tools/serve.js',
  'config/env.default.json', 'VERSION', 'LICENSE',
  'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'docs/ENVIRONMENTS.md',
  'docker/Dockerfile', 'docker/nginx.conf', 'docker-compose.yml',
  '.github/workflows/ci.yml', '.github/workflows/deploy.yml',
  '.github/CODEOWNERS', '.github/PULL_REQUEST_TEMPLATE.md'
];
const missingFiles = must.filter(f => !fs.existsSync(path.join(ROOT, f)));
if (missingFiles.length) {
  console.log('!! 缺少关键文件：' + missingFiles.join(', '));
  process.exitCode = 1;
} else {
  console.log('✓ 关键文件齐全（' + must.length + ' 项）');
}

/* ------------------------------------- 5. 工程制度：CI 与部署必须守住 */

const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const deploy = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
const ciIssues = [];
if (!/test\/engine\.test\.js/.test(ci)) ciIssues.push('CI 没跑引擎单测');
if (!/test\/build\.test\.js/.test(ci)) ciIssues.push('CI 没跑环境矩阵');
if (!/windows-latest/.test(ci)) ciIssues.push('CI 没有 Windows 真机 job');
if (!/win-verify-v2\.py/.test(ci)) ciIssues.push('CI 没跑 Windows API 验收');
if (!/cdp-selftest\.js/.test(ci)) ciIssues.push('CI 没跑浏览器端到端');
if (!/environment:/.test(deploy)) ciIssues.push('部署工作流没有 environment 审批门');
if (!/deploy-pages/.test(deploy)) ciIssues.push('部署工作流没有发布 Pages');
if (ciIssues.length) {
  console.log('!! 工程制度检查未通过：' + ciIssues.join('；'));
  process.exitCode = 1;
} else {
  console.log('✓ CI / 部署工作流满足制度要求');
}

// 生产环境不得在前端留 key 存储
const cfgSrc = fs.readFileSync(path.join(ROOT, 'tools/env-config.js'), 'utf8');
const prodBlock = cfgSrc.split('prod:')[1] || '';
if (!/localKeyStorage:\s*false/.test(prodBlock) || !/selftest:\s*false/.test(prodBlock)) {
  console.log('!! 生产环境必须关闭 localKeyStorage 与 selftest');
  process.exitCode = 1;
} else {
  console.log('✓ 生产环境已关闭本机 key 存储与自检入口');
}
