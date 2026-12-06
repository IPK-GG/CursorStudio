// patch-dark.js —— 暗夜模式 + 若干硬编码颜色改为变量
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'styles', 'app.css');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) 变量化：顶栏 / 键帽 / 输入聚焦 / 宫格
s = s.replace('  --shadow: 0 1px 2px rgba(28, 27, 25, .05), 0 8px 24px -12px rgba(28, 27, 25, .18);',
  '  --shadow: 0 1px 2px rgba(28, 27, 25, .05), 0 8px 24px -12px rgba(28, 27, 25, .18);\n  --topbar-bg: rgba(255, 255, 255, .82);');
s = s.replace('  background: rgba(255, 255, 255, .82);', '  background: var(--topbar-bg);');
s = s.replace('.nav a.active { background: var(--ink); color: #fff; }', '.nav a.active { background: var(--ink); color: var(--bg); }');
s = s.replace('.msg.user { justify-self: end; background: var(--ink); color: #fff; border-bottom-right-radius: 3px; }',
  '.msg.user { justify-self: end; background: var(--ink); color: var(--bg); border-bottom-right-radius: 3px; }');
s = s.replace(/  background: #fff;\n\}/, '  background: var(--surface);\n}');
s = s.replace('.composer input:focus { border-color: var(--accent); background: #fff; box-shadow: 0 0 0 3px var(--accent-soft); }',
  '.composer input:focus { border-color: var(--accent); background: var(--surface); box-shadow: 0 0 0 3px var(--accent-soft); }');
s = s.replace('.field input:focus, .field select:focus {\n  border-color: var(--accent);\n  background: #fff;',
  '.field input:focus, .field select:focus {\n  border-color: var(--accent);\n  background: var(--surface);');
s = s.replace('.ai-grid { margin: 12px 22px 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: #fff; }',
  '.ai-grid { margin: 12px 22px 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }');
s = s.replace('  background: #faf8f3 center/contain no-repeat; display: flex; align-items: flex-end;',
  '  background-color: var(--surface-2); background-repeat: no-repeat; background-position: center; background-size: contain;\n  display: flex; align-items: flex-end;');

// 2) 暗色变量 + 过渡
s = s.trimEnd() + `

/* ------------------------------------------------ 暗夜模式 */
html[data-theme="dark"] {
  --bg: #131318;
  --bg-soft: #1a1a21;
  --surface: #1f1f27;
  --surface-2: #262630;
  --ink: #f2efe8;
  --ink-soft: #d9d5cc;
  --muted: #a6a09a;
  --faint: #7d786f;
  --line: #2d2d38;
  --line-strong: #3d3d4b;
  --accent: #f5ab3d;
  --accent-strong: #ffc46b;
  --accent-soft: rgba(240, 161, 42, .16);
  --good: #4cc27f;
  --warn: #e0a03a;
  --bad: #ef6a5a;
  --topbar-bg: rgba(19, 19, 24, .82);
  --shadow: 0 1px 2px rgba(0, 0, 0, .45), 0 10px 28px -14px rgba(0, 0, 0, .85);
  color-scheme: dark;
}

html[data-theme="dark"] body {
  background:
    radial-gradient(1100px 560px at 85% -12%, rgba(240, 161, 42, .10) 0%, transparent 60%),
    var(--bg);
}

html[data-theme="dark"] .stage-body,
html[data-theme="dark"] .canvas-wrap { background: #101015; }
html[data-theme="dark"] .ai-cell b { background: rgba(15, 15, 20, .75); color: var(--ink-soft); }
html[data-theme="dark"] .env-badge { color: var(--bg); }
html[data-theme="dark"] .btn.primary { color: #17130a; }
html[data-theme="dark"] .onboard { background: rgba(240, 161, 42, .10); }

/* 切换时的过渡（不打断动画） */
body, .panel, .topbar, .btn, .slot, .drop, .ai-grid, .ai-cell, .field input, .field select {
  transition: background-color .22s ease, border-color .22s ease, color .22s ease, box-shadow .22s ease;
}

.theme-toggle {
  font-size: 15px;
  line-height: 1;
  padding: 6px 9px;
  min-width: 38px;
}
`;

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched css');
