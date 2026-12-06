// patch-compliance.js —— 版权/隐私提示 + 预算状态 + manifest 版本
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

// 1) 说明页：加版权 / 隐私 / AI 条款
edit('index.html', (s) => s.replace(
  /<main id="view-about" class="page" hidden>/,
  `<main id="view-about" class="page" hidden>`
).replace(
  /(<p class="lede">[\s\S]*?<\/p>)/,
  `$1

  <section class="card">
    <h2>AI 生成：三条你需要知道的</h2>
    <div class="about-list">
      <div class="item"><span class="num">1</span><div><b>图片会发给模型供应商</b><br>点「AI 换姿势」时，你上传的图会发送到百炼（阿里云）用于生成。网关不保存原图，只把生成结果缓存到本机 <code>.cache/ai/</code>，随时可删。</div></div>
      <div class="item"><span class="num">2</span><div><b>版权角色只建议个人使用</b><br>把动漫/游戏角色做成光标自用一般没问题，但公开分发、出售可能侵犯著作权。请只使用你有权使用的图片。</div></div>
      <div class="item"><span class="num">3</span><div><b>会发生费用</b><br>每套 17 次调用（约 ¥8.5）。点击前会弹确认框显示预估金额；网关可设每日预算上限（<code>AI_DAILY_BUDGET</code>），超了直接拒绝。</div></div>
    </div>
  </section>`
));

// 2) AI 确认框加版权声明
edit('src/ui/app.js', (s) => s.replace(
  /'预计约 ¥' \+ \(n0 \* per\)\.toFixed\(1\) \+ '。继续？'\);/,
  `'预计约 ¥' + (n0 * per).toFixed(1) + '。\\n\\n继续即表示：你确认拥有这张图的使用权，生成结果仅作个人使用。');`
));

// 3) 状态栏显示今日花费/预算
edit('src/ui/app.js', (s) => s.replace(
  /setStatus\('AI 网关已连接：' \+ \(j\.model \|\| j\.provider\) \+ ' · 已用 ' \+ j\.used + '\/' \+ j\.quota\);/,
  `var spendInfo = (j.todaySpend != null)
        ? ' · 今日 ¥' + Number(j.todaySpend || 0).toFixed(1) + (j.dailyBudget ? '/' + Number(j.dailyBudget).toFixed(1) : '')
        : '';
      setStatus('AI 网关已连接：' + (j.model || j.provider) + ' · 已用 ' + j.used + '/' + j.quota + spendInfo);`
));

// 4) manifest 增加提示词版本
edit('src/ui/app.js', (s) => s.replace(
  /version: '2\.2\.0',/,
  `version: '2.9.0',
      promptVersion: 3,`
));
