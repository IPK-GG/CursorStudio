/**
 * 1) 从 app.js 里把 INSTALL_PS1 抠出来落盘，供 PowerShell 做语法检查
 * 2) 交叉检查 index.html 里的 id 是否覆盖了 app.js 里所有 $('#...') 引用
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// ---- 1. 抽取 INSTALL_PS1 ----
const m = appSrc.match(/var INSTALL_PS1 = (\[[\s\S]*?\])\.join\('\\n'\);/);
if (!m) throw new Error('没找到 INSTALL_PS1');
const lines = eval(m[1]);   // 纯字符串字面量数组
const ps1 = lines.join('\n');
const outFile = path.join(__dirname, 'out', 'install.ps1');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, '\ufeff' + ps1.replace(/\r?\n/g, '\r\n'), 'utf8');
console.log('写出 install.ps1：' + ps1.split('\n').length + ' 行，' + Buffer.byteLength(ps1) + ' 字节');

// 顺便把两个 cmd 也写出来
const cmdM = appSrc.match(/var CMD_INSTALL = '([^']*)';/);
const cmdU = appSrc.match(/var CMD_UNINSTALL = '([^']*)';/);
if (cmdM) fs.writeFileSync(path.join(__dirname, 'out', '安装.cmd'), cmdM[1].replace(/\\r\\n/g, '\r\n'), 'utf8');
if (cmdU) fs.writeFileSync(path.join(__dirname, 'out', '卸载.cmd'), cmdU[1].replace(/\\r\\n/g, '\r\n'), 'utf8');
console.log('写出 安装.cmd / 卸载.cmd');

// ---- 2. id 交叉检查 ----
const htmlIds = new Set();
let mm;
const idRe = /\bid="([^"]+)"/g;
while ((mm = idRe.exec(htmlSrc))) htmlIds.add(mm[1]);

const used = new Set();
const useRe = /\$\('#([^']+)'\)/g;
while ((mm = useRe.exec(appSrc))) used.add(mm[1]);

const missing = [...used].filter(id => !htmlIds.has(id));
const unused = [...htmlIds].filter(id => !used.has(id) && id !== 'file-input');

console.log('\nHTML 里定义的 id：' + htmlIds.size + ' 个');
console.log('app.js 里引用的 id：' + used.size + ' 个');
if (missing.length) {
  console.log('!! 引用了但 HTML 里不存在（会直接抛错）：' + missing.join(', '));
  process.exitCode = 1;
} else {
  console.log('✓ 所有 $("#id") 都能在 HTML 里找到');
}
if (unused.length) console.log('（HTML 里有但 JS 没直接用的 id：' + unused.join(', ') + '）');
