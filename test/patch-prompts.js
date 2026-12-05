// patch-prompts.js —— 一次性改提示词与合成顺序（容忍 CRLF）
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

function edit(file, fn) {
  const p = path.join(root, file);
  const src = fs.readFileSync(p, 'utf8');
  const out = fn(src);
  if (out === src) { console.log('!! 未变化: ' + file); process.exitCode = 1; return; }
  fs.writeFileSync(p, out, 'utf8');
  console.log('改好: ' + file);
}

edit('server/gateway.js', (s) => s
  .replace(/'IMPORTANT: do NOT draw any cursor arrow[^']*'/,
    "'IMPORTANT: do NOT draw any cursor arrow, mouse pointer, I-beam, hand icon, hourglass, sign, board or prop.'")
  .replace(/(\s*)'Leave the space the character is holding EMPTY \(transparent\)\.',(\s*'Leave the space the character is holding EMPTY \(transparent\)\.',)?/g,
    "\n    'Hands must be EMPTY and visible; no white board, no placard, no object in front of the body.',")
);

edit('src/ui/app.js', (s) => s
  .replace(/var ch = 360;\r?\n\s*ctx\.drawImage\(DRAW\.toCanvas\(P\.resize\(charPixmap, ch, ch\)\), 512 - ch - 14, 512 - ch - 14\);\r?\n\r?\n\s*var gs = 320;\r?\n\s*var gx = 56;\r?\n\s*var gy = 64;\r?\n\s*ctx\.drawImage\(glyphSticker\(glyphId, gs\), gx, gy\);/,
    [
      '// 符号在后当背景，角色在前（"站在符号前面"）',
      '    var gs = 420;',
      '    var gx = 46;',
      '    var gy = 18;',
      '    ctx.drawImage(glyphSticker(glyphId, gs), gx, gy);',
      '',
      '    var ch = 350;',
      '    ctx.drawImage(DRAW.toCanvas(P.resize(charPixmap, ch, ch)), Math.round((512 - ch) / 2), 512 - ch - 6);'
    ].join('\n'))
  .replace(/hint: 'A ' \+ \(AI_GLYPH_EN\[glyphId\] \|\| 'cursor symbol'\) \+[\s\S]*?'Put the character in the lower-right and make it gesture toward that empty area\.'/,
    "hint: 'Full body, centered, standing upright, hands empty and slightly apart.'")
);

console.log('done');
