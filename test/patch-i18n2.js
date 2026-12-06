// patch-i18n2.js —— 设置页 + 说明页文案 + "·" 标签
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'i18n.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const extra = `
  Object.assign(DICT, {
    '模型名': 'Model',
    '清除配置': 'Clear config',
    '本地引擎': 'Local engine',
    '默认参数，改完立刻生效。所有处理都在本机完成，图片不会离开浏览器。':
      'Defaults apply immediately. Everything runs locally; images never leave the browser.',
    '768 px（最快）': '768 px (fastest)',
    '1024 px（推荐）': '1024 px (recommended)',
    '1536 px（更细，但更慢）': '1536 px (finer, slower)',
    '全部 17 个槽位（推荐，导出的主题才是一整套）': 'All 17 slots (recommended)',
    '只绑 4 个常用槽位（Arrow / IBeam / Hand / Wait）': 'Essential 4 (Arrow / IBeam / Hand / Wait)',
    '只绑当前选中的槽位': 'Selected slot only',
    '选「全部」时，导入一张图就自动铺满，导出即用。': 'With "All", one import fills every slot and is ready to export.',
    '只存在这台浏览器的 localStorage 里，不会上传到任何地方（除了你自己的接口）。':
      "Stored only in this browser's localStorage; sent nowhere except your own endpoint.",
    '图片会发给模型供应商': 'Your image is sent to the model provider',
    '版权角色只建议个人使用': 'Copyrighted characters: personal use only',
    '会发生费用': 'It costs money',
    '点「AI 换姿势」时，你上传的图会发送到百炼（阿里云）用于生成。网关不保存原图，只把生成结果缓存到本机':
      'When you click AI poses, your image is sent to Alibaba Cloud Bailian for generation. The gateway keeps only the results in',
    '把动漫/游戏角色做成光标自用一般没问题，但公开分发、出售可能侵犯著作权。请只使用你有权使用的图片。':
      'Personal use of anime/game characters is usually fine, but public distribution or selling may infringe copyright. Use only images you have rights to.',
    '每套 17 次调用（约 ¥8.5）。点击前会弹确认框显示预估金额；网关可设每日预算上限（':
      'A full set is 17 calls (about ¥8.5). A confirmation shows the estimate before spending; the gateway supports a daily budget (',
    '走 OpenAI 兼容接口（': 'OpenAI-compatible endpoint (',
    '，随时可删。': ', delete anytime.',
    '），超了直接拒绝。': '); calls beyond it are rejected.',
    '会产生费用': 'Charges apply',
    '：\\n      只有你点「云端增强」时才会发请求，每次一张图。': ': requests are sent only when you click "Cloud enhance", one image per call.'
  });
  Object.keys(DICT).forEach(function (k) { NORM[k.replace(/\\s+/g, ' ').trim()] = DICT[k]; });
`;

s = s.replace('  // 动态文案（正则替换）', extra + '\n  // 动态文案（正则替换）');

// “正常选择 · Arrow” 这种标签
s = s.replace(
  /    var out = NORM\[core\] \|\| DICT\[text\.trim\(\)\];/,
  `    var out = NORM[core] || DICT[text.trim()];
    if (!out && core.indexOf(' · ') > 0) {
      var parts = core.split(' · ');
      var left = NORM[parts[0]] || DICT[parts[0]];
      if (left) out = [left].concat(parts.slice(1)).join(' · ');
    }`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
