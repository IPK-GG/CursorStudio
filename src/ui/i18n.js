/*!
 * i18n.js —— 轻量英文界面
 *
 * 做法：整页扫描文本节点，按词典替换；再用 MutationObserver 处理动态出现的文案。
 * 不侵入业务代码，切回中文只需刷新（中文是原始 DOM）。
 */
(function () {
  'use strict';

  var KEY = 'cursor-studio.lang';
  var lang = 'zh';
  try { lang = localStorage.getItem(KEY) || 'zh'; } catch (e) { /* ignore */ }

  // 精确匹配（短标签、按钮、标题）
  var DICT = {
    '工作台': 'Workbench',
    '设置': 'Settings',
    '说明': 'About',
    '素材': 'Assets',
    '光标槽位': 'Cursor slots',
    'AI 流水线': 'AI pipeline',
    '风格预设': 'Style presets',
    '主体大小': 'Subject size',
    '描边': 'Outline',
    '粗细': 'Weight',
    '投影': 'Shadow',
    '底板': 'Plate',
    '单色': 'Mono',
    '像素化': 'Pixelate',
    '不像素化': 'No pixelate',
    '热点居中': 'Center hotspot',
    '清空槽位': 'Clear slot',
    '完成': 'Done',
    '扁平': 'Flat',
    '照片': 'Photo',
    '像素': 'Pixel',
    '线稿': 'Line art',
    '贴纸': 'Sticker',
    '卡通': 'Cartoon',
    '正常选择': 'Normal select',
    '帮助选择': 'Help select',
    '后台运行': 'Working in background',
    '忙碌': 'Busy',
    '精确选择': 'Precision select',
    '文本选择': 'Text select',
    '手写': 'Handwriting',
    '不可用': 'Unavailable',
    '垂直调整': 'Vertical resize',
    '水平调整': 'Horizontal resize',
    '对角调整↖↘': 'Diagonal resize 1',
    '对角调整↗↙': 'Diagonal resize 2',
    '移动': 'Move',
    '候选': 'Alternate select',
    '链接选择': 'Link select',
    '位置选择': 'Location select',
    '人员选择': 'Person select',
    '导出整套主题 .zip': 'Export theme .zip',
    '下载整套主题 .zip（推荐）': 'Download theme .zip (recommended)',
    'AI 换姿势（17 次调用）': 'AI poses (17 calls)',
    '用模板合成 17 个（角色 + 符号）': 'Compose 17 from template',
    '把这个样式铺满全部 17 个槽位': 'Apply style to all 17 slots',
    '只下载当前槽位（单个 .cur）': 'Download current slot (.cur)',
    '动画帧': 'Frames',
    '把不同素材依次加成帧，就得到多素材动画；点缩略图切帧，◀ ▶ 调顺序，× 删除。2 帧及以上导出 .ani。':
      'Add materials as frames to build an animated cursor. Click a thumbnail to select, ◀ ▶ to reorder, × to remove. 2+ frames export as .ani.',
    '单帧不会打包成 .ani': 'Single frame stays .cur',
    'AI 网关地址（AI 换姿势用）': 'AI gateway URL (for AI poses)',
    '本地用 node server/gateway.js 启动后填那个地址；留空则用当前站点同源。file:// 打开时必须填。':
      'Start with node server/gateway.js and paste that URL here; leave blank for same-origin. Required when opening via file://.',
    'AI：每个槽位单独生成（17 次调用，更贴合）': 'AI: one generation per slot (17 calls, best fit)',
    '生成完成后自动下载主题包': 'Auto-download theme after generation',
    '多帧时自动播放预览': 'Auto-play preview for multi-frame',
    '新素材导入后自动绑定到': 'After importing a new asset, bind to',
    '处理长边上限': 'Max long edge',
    '云端增强': 'Cloud enhance',
    '这个网页在做什么': 'What this page does',
    '一条流水线，每一步都说人话': 'One pipeline, explained step by step',
    'AI 生成：三条你需要知道的': 'AI generation: three things to know',
    '直接下载': 'Download',
    '颜色': 'Color',
    '背景': 'Background'
  };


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
    '风格': 'Style',
    '抠图与热点': 'Cutout & hotspot',
    '批量生成': 'Batch generate',
    '导出': 'Export',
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
    '说一句改稿：描边加粗 / 换成像素风 / 热点放左上': 'Type an edit: thicker outline / pixel style / hotspot top-left',
    '清除': 'Clear',
    '保存': 'Save',
    '测试连接': 'Test connection',
    'AI 换姿势（17 次调用）': 'AI poses (17 calls)'
  };
  Object.keys(DICT2).forEach(function (k) { DICT[k] = DICT2[k]; });

  // 归一化后的查表（处理换行/多空格）
  var NORM = {};
  Object.keys(DICT).forEach(function (k) { NORM[k.replace(/\s+/g, ' ').trim()] = DICT[k]; });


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
    '：\n      只有你点「云端增强」时才会发请求，每次一张图。': ': requests are sent only when you click "Cloud enhance", one image per call.'
  });
  Object.keys(DICT).forEach(function (k) { NORM[k.replace(/\s+/g, ' ').trim()] = DICT[k]; });

  // 动态文案（正则替换）
  var RULES = [
    [/AI 网关已连接：/, 'AI gateway connected: '],
    [/已用 (\d+)\/(\d+)/, 'used $1/$2'],
    [/今日 ¥([\d.]+)(\/([\d.]+))?/, 'today ¥$1$2'],
    [/AI 重画中：(\d+)\/(\d+)/, 'Generating $1/$2'],
    [/AI 重画完成：(\d+)\/(\d+) 个光标/, 'Generated $1/$2 cursors'],
    [/（(\d+) 张命中缓存，未计费）/, ' ($1 from cache, not billed)'],
    [/已恢复上次生成的 (\d+) 个光标（本地缓存，未计费）。/, 'Restored $1 cursors from local cache (no charge).'],
    [/已恢复上次生成的 (\d+) 个光标/, 'Restored $1 cursors'],
    [/只重跑失败（(\d+) 个，约 ¥([\d.]+)）/, 'Retry failed ($1, ~¥$2)'],
    [/生成完成后自动下载主题包/, 'Auto-download theme after generation'],
    [/已铺满 (\d+) 个槽位，现在可以导出整套主题了/, 'Filled $1 slots — ready to export'],
    [/导入后自动铺满 (\d+) 个槽位/, 'Auto-filled $1 slots'],
    [/已下载主题包：/, 'Theme downloaded: '],
    [/解压后双击「安装.cmd」，或右键「install.inf」→ 安装/, 'Unzip and run 安装.cmd, or right-click install.inf → Install'],
    [/正在打包 (\d+) 个光标/, 'Packing $1 cursors'],
    [/正在生成总览图与母版/, 'Building overview and masters'],
    [/正在合成 (\d+) 个模板光标/, 'Composing $1 template cursors'],
    [/AI 换姿势失败：/, 'AI pose failed: '],
    [/没有网关|没找到 AI 网关/, 'AI gateway not found'],
    [/AI 换姿势（(\d+) 次 ≈ ¥([\d.]+)）/, 'AI poses ($1 calls ≈ ¥$2)'],
    [/(\d+) 张/, '$1 items'],
    [/已用 (\d+)\/(\d+) · 今日/, 'used $1/$2 · today']
  
  ];

  function hasCJK(s) {
    return /[\u4e00-\u9fff]/.test(s);
  }

  function translate(text) {
    if (!text || !hasCJK(text)) return text;
    var lead = /^\s*/.exec(text)[0];
    var trail = /\s*$/.exec(text)[0];
    var core = text.replace(/\s+/g, ' ').trim();
    if (!core) return text;
    var out = NORM[core] || DICT[text.trim()];
    if (!out && core.indexOf(' · ') > 0) {
      var parts = core.split(' · ');
      var left = NORM[parts[0]] || DICT[parts[0]];
      if (left) out = [left].concat(parts.slice(1)).join(' · ');
    }
    if (!out) {
      out = core;
      for (var i = 0; i < RULES.length; i++) {
        if (RULES[i][0].test(out)) out = out.replace(RULES[i][0], RULES[i][1]);
      }
    }
    return out === core ? text : lead + out + trail;
  }

  function walkText(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      var p = node.parentNode;
      if (!p || /^(SCRIPT|STYLE|CODE|PRE)$/.test(p.nodeName)) continue;
      var t = translate(node.nodeValue);
      if (t !== node.nodeValue) node.nodeValue = t;
    }
  }

  function walkAttrs(root) {
    if (!root.querySelectorAll) return;
    Array.prototype.forEach.call(root.querySelectorAll('[placeholder],[title],[aria-label]'), function (el) {
      ['placeholder', 'title', 'aria-label'].forEach(function (attr) {
        var v = el.getAttribute(attr);
        if (v) {
          var t = translate(v);
          if (t !== v) el.setAttribute(attr, t);
        }
      });
    });
  }

  function apply(root) {
    if (lang !== 'en') return;
    var base = root || document.body;
    if (!base) return;
    walkText(base);
    walkAttrs(base);
  }

  function observe() {
    if (lang !== 'en' || !window.MutationObserver) return;
    var mo = new MutationObserver(function (list) {
      list.forEach(function (m) {
        Array.prototype.forEach.call(m.addedNodes, function (n) {
          if (n.nodeType === 1) { walkText(n); walkAttrs(n); }
          else if (n.nodeType === 3) { var t = translate(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
        });
        if (m.type === 'characterData') {
          var t2 = translate(m.target.nodeValue);
          if (t2 !== m.target.nodeValue) m.target.nodeValue = t2;
        }
      });
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function setLang(next) {
    try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
    location.reload();
  }

  function mountToggle() {
    var host = document.querySelector('.topbar') || document.body;
    var btn = document.createElement('button');
    btn.className = 'btn btn-ghost lang-toggle';
    btn.type = 'button';
    btn.textContent = lang === 'en' ? '中文' : 'EN';
    btn.title = 'Switch language';
    btn.addEventListener('click', function () { setLang(lang === 'en' ? 'zh' : 'en'); });
    host.appendChild(btn);
  }

  window.CS_UI = window.CS_UI || {};
  window.CS_UI.i18n = {
    lang: function () { return lang; },
    setLang: setLang,
    apply: apply,
    t: translate
  };

  function boot() {
    if (lang === 'en') {
      apply(document.body);
      observe();
    }
    mountToggle();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
