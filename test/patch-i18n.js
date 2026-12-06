// patch-i18n.js —— 扩充英文词典
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'i18n.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const extra = `
  // 第二批：上传区、素材提示、AI 面板、设置页
  var DICT2 = {
    '把图片拖进来，或点这里选': 'Drag an image here, or click to choose',
    '粘贴': 'Paste',
    'PNG / JPG / WebP / GIF / BMP / AVIF，也可以直接': 'PNG / JPG / WebP / GIF / BMP / AVIF, or just',
    '点素材 = 换到': 'Click an asset = bind to',
    '当前选中的槽位': 'the selected slot',
    '· 素材右下角「＋帧」= 加为动画帧': '· "+frame" on a card = add as animation frame',
    '想每个光标用不同图：先点右边槽位，再点左边素材。': 'Different image per cursor: pick a slot first, then click an asset.',
    '待命': 'Standby',
    '发送': 'Send',
    '换成像素风': 'Make it pixel style',
    '描边加粗': 'Thicker outline',
    '主体大一点': 'Bigger subject',
    '加底板': 'Add plate',
    '热点放左上': 'Hotspot top-left',
    '应用到全部槽位': 'Apply to all slots',
    '在本机设置里填 API key 后可启用（会产生费用）': 'Enable after saving an API key (charges apply)',
    '静态光标': 'Static cursor',
    '先放一张图进来': 'Drop an image first',
    '任意图片都行——它会自动抠图、裁切、挑风格、定热点。': 'Any image works — it auto-cuts, crops, picks a style and sets the hotspot.',
    '⏸ 暂停': '⏸ Pause',
    '＋ 用选中素材加一帧': '+ Add selected asset as frame',
    '自动抠背景': 'Auto cut-out',
    '容差': 'Tolerance',
    '动画帧率': 'Frame rate',
    '热点': 'Hotspot',
    '左上尖端': 'Top-left tip',
    '顶部尖端': 'Top tip',
    '居中': 'Center',
    '已绑定槽位：': 'Bound slots: ',
    '静态档位：': 'Static sizes: ',
    '动画档位：': 'Animated sizes: ',
    '依赖：': 'Dependencies: ',
    '无 · 全程本地': 'None · fully local',
    '不填 key 也能用：本地引擎完全离线，效果已经可用。云端模型只是锦上添花。': 'Works without a key: the local engine is fully offline. Cloud models are optional.',
    '云端视觉模型（可选）': 'Cloud vision model (optional)',
    '启用云端增强': 'Enable cloud enhance',
    '接口地址（baseURL）': 'Base URL',
    '兼容任何 OpenAI 风格的网关，比如自建代理、Azure 兼容层。': 'Works with any OpenAI-compatible gateway.',
    '像素 4': 'Pixel 4', '像素 8': 'Pixel 8', '像素 12': 'Pixel 12',
    '对角调整 ↖↘': 'Diagonal resize 1',
    '对角调整 ↗↙': 'Diagonal resize 2',
    '只重跑失败': 'Retry failed',
    '清除': 'Clear',
    '保存': 'Save',
    '测试连接': 'Test connection',
    'AI 换姿势（17 次调用）': 'AI poses (17 calls)'
  };
  Object.keys(DICT2).forEach(function (k) { DICT[k] = DICT2[k]; });

  // 归一化后的查表（处理换行/多空格）
  var NORM = {};
  Object.keys(DICT).forEach(function (k) { NORM[k.replace(/\\s+/g, ' ').trim()] = DICT[k]; });
`;

s = s.replace('  // 动态文案（正则替换）', extra + '\n  // 动态文案（正则替换）');

// 查找时用归一化 key
s = s.replace(
  /    var core = text\.trim\(\);\n    if \(!core\) return text;\n    var out = DICT\[core\];/,
  `    var core = text.replace(/\\s+/g, ' ').trim();
    if (!core) return text;
    var out = NORM[core] || DICT[text.trim()];`
);

// 新增几条动态规则
s = s.replace(
  /    \[\/没有网关\|没找到 AI 网关\/, 'AI gateway not found'\]/,
  `    [/没有网关|没找到 AI 网关/, 'AI gateway not found'],
    [/AI 换姿势（(\\d+) 次 ≈ ¥([\\d.]+)）/, 'AI poses ($1 calls ≈ ¥$2)'],
    [/(\\d+) 张/, '$1 items'],
    [/已用 (\\d+)\\/(\\d+) · 今日/, 'used $1/$2 · today']
  `
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched i18n');
