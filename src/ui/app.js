/*!
 * app.js —— 工作台控制器
 *
 * 负责把引擎、agent、UI 串起来：上传 → 流水线 → 渲染槽位 → 改稿 → 导出。
 * 不写算法，算法都在 engine/ 里。
 */
(function () {
  'use strict';

  var D = window.CS_UI.dom;
  var DRAW = window.CS_UI.draw;
  var SET = window.CS_UI.settings;
  var P = window.CS.pixmap;
  var ST = window.CS.stylize;
  var HS = window.CS.hotspot;
  var S = window.CS.slots;
  var AG = window.CS.agent;
  var TH = window.CS.theme;
  var AI = window.CS.ai;

  var MASTER = 512;
  var SIZE_PREVIEW = [16, 32, 48, 64];

  /* ------------------------------------------------------------ 状态 */

  var state = {
    assets: [],
    seq: 0,
    selected: 'Arrow',
    slots: {},
    themeName: '我的光标',
    messages: [],
    steps: [],
    running: false,
    aiFailed: [],
    aiRun: null,   // AI 换动作的进度/失败信息，空状态据此显示"正在生成"或"为什么失败 + 怎么办"
    lastRun: null,
    playing: true,
    frameIndex: 0
  };

  function newSlot(id) {
    var def = S.byId(id);
    return {
      assetId: null,
      frames: [],
      style: ST.preset('flat'),
      preset: 'flat',
      styleVersion: 0,
      cache: new Map(),
      hotspotMode: def ? def.kind : 'center',
      hotspotManual: false,
      hotspotUV: null,
      hotspot: null,
      view: null,
      template: null,
      fps: 8,
      rmbg: true,
      tol: 26,
      master: null,
      meta: null,
      thumb: null
    };
  }

  S.ORDER.forEach(function (id) { state.slots[id] = newSlot(id); });

  function assetById(id) {
    for (var i = 0; i < state.assets.length; i++) if (state.assets[i].id === id) return state.assets[i];
    return null;
  }
  function activeAsset() {
    var slot = state.slots[state.selected];
    return assetById(slot.assetId);
  }
  function selectedSlot() { return state.slots[state.selected]; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function setStatus(text, isErr) {
    var box = D.$('#status');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'status' + (isErr ? ' err' : '');
  }

  function setAgentState(text) {
    var box = D.$('#agent-state');
    if (box) box.textContent = text;
  }

  /* -------------------------------------------------------- 图片解码 */

  function decodeFile(file, maxSide) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
      return createImageBitmap(file);
    }).then(function (bitmap) {
      var w = bitmap.width, h = bitmap.height;
      var k = Math.min(1, (maxSide || 1024) / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, cw, ch);
      if (bitmap.close) bitmap.close();
      var img = ctx.getImageData(0, 0, cw, ch);
      return { w: cw, h: ch, data: new Uint8ClampedArray(img.data) };
    });
  }

  function thumbUrl(pixmap) {
    var small = P.resize(pixmap, 96, 96);
    return DRAW.toCanvas(small).toDataURL('image/png');
  }


  /** 画一个示例全身角色（不依赖外部图片，file:// 也可用） */
  function drawDemoCharacter() {
    var c = document.createElement('canvas');
    c.width = c.height = 512;
    var g = c.getContext('2d');
    function rr(x, y, w, h, r) {
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
      g.fill();
    }
    var body = '#3a5c8c', dark = '#20304e', skin = '#ffe0ba', hair = '#282834';
    g.fillStyle = dark;
    rr(196, 372, 50, 98, 18); rr(266, 372, 50, 98, 18);
    g.beginPath(); g.ellipse(221, 472, 37, 20, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(291, 472, 37, 20, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = body;
    rr(176, 232, 160, 160, 44);
    rr(132, 246, 58, 104, 26); rr(322, 246, 58, 104, 26);
    g.fillStyle = skin;
    g.beginPath(); g.ellipse(157, 361, 33, 31, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(355, 361, 33, 31, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(256, 176, 116, 116, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = hair;
    g.beginPath(); g.ellipse(256, 112, 106, 62, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1e1e28';
    g.beginPath(); g.ellipse(221, 189, 17, 21, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(291, 189, 17, 21, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.ellipse(226, 183, 6, 7, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(296, 183, 6, 7, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#b45a5a'; g.lineWidth = 6; g.beginPath();
    g.arc(256, 214, 24, 0.3, Math.PI - 0.3); g.stroke();
    return c;
  }

  function loadDemoCharacter() {
    var c = drawDemoCharacter();
    return new Promise(function (resolve) {
      c.toBlob(function (blob) {
        resolve(new File([blob], 'demo-character.png', { type: 'image/png' }));
      }, 'image/png');
    }).then(function (file) { return addFiles([file]); });
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);
    });
    if (!files.length) { D.toast('这里只收图片文件'); return Promise.resolve(); }

    // 文件名里带角色名（如 link_select.png / 忙碌.png）就自动归到对应槽位
    var guessed = files.map(function (f) { return S.guessSlotFromName(f.name); });
    var batchHasMapping = guessed.some(Boolean);
    if (batchHasMapping) {
      pushMessage('agent', '识别到 ' + guessed.filter(Boolean).length + ' 个文件名能对上槽位，会按名字自动归位。');
    }

    var chain = Promise.resolve();
    files.forEach(function (file, fileIndex) {
      chain = chain.then(function () {
        return decodeFile(file, SET.prefs.limit).then(function (pixmap) {
          var issues = window.CS.analyze.checkLimits(pixmap.w, pixmap.h);
          var fatal = issues.filter(function (i) { return i.level === 'error'; });
          if (fatal.length) {
            pushMessage('agent', '「' + file.name + '」没法用：' + fatal[0].message);
            D.toast(fatal[0].message);
            return null;
          }
          var asset = {
            id: 'a' + (++state.seq),
            name: file.name,
            pixmap: pixmap,
            thumbUrl: thumbUrl(pixmap),
            analysis: null,
            subject: null,
            hardMask: null,
            box: null
          };
          state.assets.push(asset);
          renderAssets();
          // 文件名能对上槽位 → 只绑那一个；本批有映射时，没对上的先只进素材库，别覆盖别人
          var manual = !(SET.prefs && SET.prefs.autoGenerate);
          var opts = manual ? (guessed[fileIndex] ? { slotId: guessed[fileIndex] } : { noBind: true })
            : (guessed[fileIndex]
              ? { slotId: guessed[fileIndex] }
              : (batchHasMapping ? { noBind: true } : {}));
          return runPipeline(asset, opts).then(function () { return restoreGeneration(asset); }).then(function () { return asset; });
        }).catch(function (err) {
          pushMessage('agent', '「' + file.name + '」读不出来：' + (err && err.message || err));
        });
      });
    });
    return chain;
  }

  /* ------------------------------------------------------ 流水线执行 */

  function renderSteps(steps) {
    var box = D.$('#steps');
    if (!box) return;
    box.innerHTML = '';
    steps.forEach(function (s) {
      var li = D.el('li', { class: 'step ' + s.status, dataset: { id: s.id } }, [
        D.el('span', { class: 'dot', text: s.status === 'done' ? '✓' : s.status === 'warn' ? '!' : '' }),
        D.el('div', {}, [
          D.el('div', { class: 'title', text: s.title }),
          s.reason ? D.el('div', { class: 'reason', text: s.reason }) : null,
          s.detail ? D.el('div', { class: 'step-detail', text: s.detail }) : null
        ])
      ]);
      box.appendChild(li);
    });
  }

  function updateStep(step) {
    try {
      var order = ['look', 'cut', 'focus', 'style', 'hotspot', 'render'];
      var idx = order.indexOf(step.id);
      if (idx >= 0) {
        if (step.status === 'running') showProgress('分析中…');
        var done = state.steps.filter(function (x) { return x.status === 'done'; }).length;
        setProgress(Math.min(1, done / 6), '分析中 ' + done + '/6');
        if (done === 6) setTimeout(hideProgress, 600);
      }
    } catch (e) { /* ignore */ }
    // 同步一份到 state.steps，自检模式要靠它判断流水线是否跑完
    for (var i = 0; i < state.steps.length; i++) {
      if (state.steps[i].id === step.id) {
        state.steps[i].status = step.status;
        state.steps[i].reason = step.reason;
        state.steps[i].detail = step.detail;
        break;
      }
    }
    var li = D.$('#steps .step[data-id="' + step.id + '"]');
    if (!li) return;
    li.className = 'step ' + step.status;
    var dot = li.querySelector('.dot');
    if (dot) dot.textContent = step.status === 'done' ? '✓' : step.status === 'warn' ? '!' : '';
    var reason = li.querySelector('.reason');
    if (step.reason) {
      if (!reason) {
        reason = D.el('div', { class: 'reason' });
        li.querySelector('div').appendChild(reason);
      }
      reason.textContent = step.reason;
    }
    var detail = li.querySelector('.step-detail');
    if (step.detail) {
      if (!detail) {
        detail = D.el('div', { class: 'step-detail' });
        li.querySelector('div').appendChild(detail);
      }
      detail.textContent = step.detail;
    }
  }

  function runPipeline(asset, opts) {
    var o = opts || {};
    setAgentState('运行中…');
    state.running = true;
    state.steps = [
      { id: 'inspect', title: '看懂这张图', status: 'pending' },
      { id: 'segment', title: '把主体从背景里摘出来', status: 'pending' },
      { id: 'focus', title: '找主体和视觉焦点', status: 'pending' },
      { id: 'style', title: '决定风格', status: 'pending' },
      { id: 'hotspot', title: '推算热点', status: 'pending' },
      { id: 'render', title: '渲染母版并自检', status: 'pending' }
    ];
    renderSteps(state.steps);

    return AG.run(asset, {
      slotId: o.slotId || state.selected,
      rmbg: o.rmbg,
      tol: o.tol,
      style: o.style,
      hotspotMode: o.hotspotMode
    }, updateStep).then(function (result) {
      asset.analysis = result.analysis;
      asset.subject = result.subject;
      asset.hardMask = result.hardMask;
      asset.box = result.box;
      asset.rev = (asset.rev || 0) + 1;
      asset.lastRun = result;
      state.lastRun = result;
      state.running = false;

      // 全身校验：光标只有几十像素，半身/头像做出来是"半截人"
      var fig = null;
      try {
        fig = CS.figure.checkFullBody({
          mask: result.subject.mask,
          w: result.subject.pixmap.w,
          h: result.subject.pixmap.h,
          box: result.box
        });
      } catch (e) { fig = null; }
      asset.figure = fig;
      if (fig && fig.level === 'warn') {
        pushMessage('agent', '「' + asset.name + '」' + fig.reason + '。建议换一张全身图（头、身体、腿都完整）再做光标。');
      }

      // 默认铺满全部 17 个槽位：导出的主题才是"整套"
      var mode = SET.prefs.autobindMode || 'all';
      var targets = o.slotId ? [o.slotId]
        : o.noBind ? []
          : (mode === 'all' ? S.ORDER.slice()
            : mode === 'essential' ? S.ESSENTIAL.slice()
              : [state.selected]);
      if (fig && fig.level === 'warn' && SET.prefs.strictFullBody !== false) {
        targets = [];
        D.toast('已拦截：这张图不像全身图（' + fig.reason + '）');
        setStatus('已拦截：' + fig.reason + '。请换全身图，或在设置里关闭「严格要求全身图」', true);
      }

      if (!targets.length) {
        pushMessage('agent', '「' + asset.name + '」已放进素材库，但文件名没对上槽位；点右侧槽位再点它即可绑定。');
      }
      targets.forEach(function (id) {
        var slot = state.slots[id];
        // 同一素材重跑：保留它的模板（本地模板会按新主体重建）；换了素材：旧模板作废
        var ownTemplate = slot.template && slot.assetId === asset.id;
        slot.assetId = asset.id;
        slot.frames = [asset.id];
        slot.style = clone(result.style);
        slot.preset = result.preset;
        slot.styleVersion++;
        slot.hotspotMode = o.hotspotMode || S.byId(id).kind;
        slot.hotspotManual = false;
        if (!ownTemplate) slot.template = null;
        refreshSlot(slot, id);
      });
      // 其他用到这张素材的槽位：主体变了，也要重算
      S.ORDER.forEach(function (id) {
        var slot = state.slots[id];
        if (targets.indexOf(id) < 0 && slot.frames.indexOf(asset.id) >= 0) refreshSlot(slot, id);
      });
      if (targets.length && targets.indexOf(state.selected) < 0) state.selected = targets[0];

      renderSlots();
      renderPreview();
      renderSizes();
      renderControls();
      renderFacts();
      selectSlot(state.selected);

      var warn = result.warnings.filter(function (w) { return w.level === 'warn'; });
      setAgentState(warn.length ? '完成，有 ' + warn.length + ' 条提醒' : '完成');
      if (result.analysis.ok === false) {
        pushMessage('agent', result.analysis.issues.filter(function (i) { return i.level === 'error'; })[0].message);
      } else {
        pushMessage('agent', '搞定：' + result.decision.reasons[0] +
          '。已放到 ' + targets.length + ' 个槽位，想改就说一句。');
      }
      return result;
    }).catch(function (err) {
      state.running = false;
      setAgentState('出错');
      pushMessage('agent', '处理失败：' + (err && err.message || err));
      throw err;
    });
  }

  /* ------------------------------------------------------ 槽位与渲染 */

  /**
   * 渲染缓存：同一槽位的同一套 style 对同一素材只渲染一次。
   * 动画帧多起来以后，切帧/切槽位都要靠它，否则每次都要重跑 512 母版。
   */
  function masterFor(slot, asset) {
    if (!asset || !asset.subject) return null;
    // rev：素材重跑流水线（改抠图/容差）后主体会变，必须一起进缓存键
    var key = asset.id + '@' + (asset.rev || 0) + '#' + slot.styleVersion;
    var hit = slot.cache.get(key);
    if (hit) return hit;
    var out = ST.render(asset.subject, slot.style, { master: MASTER });
    var rec = { pixmap: out.pixmap, meta: out.meta };
    if (slot.cache.size > 60) slot.cache.clear();
    slot.cache.set(key, rec);
    return rec;
  }

  /** 热点用「主体框内的归一化坐标」存，这样不同素材的每一帧都能各自换算。 */
  function hotspotUVFor(slot, asset) {
    if (slot.hotspotManual && slot.hotspotUV) return slot.hotspotUV;
    var sub = asset.subject;
    var hs = HS.autoHotspot(sub.mask, sub.pixmap.w, sub.pixmap.h, slot.hotspotMode, 96);
    return { u: hs.u, v: hs.v };
  }

  function frameView(slot, index) {
    // 模板合成的槽位：图不是 style 渲染出来的，直接用合成结果和它自己的热点
    if (slot.template) {
      return {
        asset: assetById(slot.frames[index] || slot.frames[0]),
        pixmap: slot.template.pixmap,
        meta: { master: 512, dx: 0, dy: 0, dw: 512, dh: 512 },
        uv: { u: slot.template.uv[0], v: slot.template.uv[1] },
        hotspot: {
          u: slot.template.uv[0],
          v: slot.template.uv[1],
          x: slot.template.hotspot.x,
          y: slot.template.hotspot.y
        }
      };
    }
    var asset = assetById(slot.frames[index]);
    var m = masterFor(slot, asset);
    if (!m) return null;
    var uv = hotspotUVFor(slot, asset);
    return {
      asset: asset,
      pixmap: m.pixmap,
      meta: m.meta,
      uv: uv,
      hotspot: {
        u: uv.u,
        v: uv.v,
        x: Math.round(m.meta.dx + uv.u * m.meta.dw),
        y: Math.round(m.meta.dy + uv.v * m.meta.dh)
      }
    };
  }

  function applyMaster(slot) {
    if (!slot.frames.length) {
      slot.master = null; slot.meta = null; slot.hotspot = null;
      slot.thumb = null; slot.view = null;
      return;
    }
    var idx = Math.max(0, Math.min(state.frameIndex, slot.frames.length - 1));
    state.frameIndex = idx;
    var view = frameView(slot, idx);
    slot.view = view;
    slot.master = view ? view.pixmap : null;
    slot.meta = view ? view.meta : null;
    slot.hotspot = view ? view.hotspot : null;
    var first = frameView(slot, 0);
    slot.thumb = first ? P.resize(first.pixmap, 34, 34) : null;
  }

  /**
   * 样式或主体变了之后重算槽位。
   * 本地合成的模板（角色 + 符号）按新样式重建，符号不会丢；AI 出的模板角色不是 style 渲染的，原样保留。
   */
  function refreshSlot(slot, slotId) {
    var asset = assetById(slot.frames[0]);
    if (slot.template && slot.template.kind === 'local' && asset && asset.subject) {
      slot.template = buildTemplateSlot(asset, slotId, slot.style);
    }
    applyMaster(slot);
  }

  /** 改样式的统一入口：版本号 +1 让渲染缓存失效；AI 模板无法套样式，改样式即回到普通渲染 */
  function restyleSlot(slot, slotId) {
    slot.styleVersion++;
    if (slot.template && slot.template.kind !== 'local') slot.template = null;
    refreshSlot(slot, slotId);
  }

  function renderAssets() {
    var box = D.$('#assets');
    if (!box) return;
    box.innerHTML = '';
    state.assets.forEach(function (a) {
      var active = selectedSlot().assetId === a.id;
      var card = D.el('div', { class: 'thumb' + (active ? ' active' : ''), title: a.name }, [
        D.el('img', { src: a.thumbUrl, alt: a.name }),
        D.el('button', {
          class: 'rm', text: '×', title: '移除',
          onclick: function (e) {
            e.stopPropagation();
            removeAsset(a.id);
          }
        }),
        D.el('button', {
          class: 'addframe', text: '＋帧', title: '加入当前槽位的动画帧',
          onclick: function (e) {
            e.stopPropagation();
            addFrameFromAsset(a.id);
          }
        })
      ]);
      if (a.lastRun && a.lastRun.preset) {
        card.appendChild(D.el('span', { class: 'tag', text: (ST.PRESETS[a.lastRun.preset] || {}).label || a.lastRun.preset }));
      }
      card.addEventListener('click', function () {
        var slot = selectedSlot();
        if (slot.assetId === a.id) return;
        bindAsset(a, state.selected);
      });
      box.appendChild(card);
    });
    D.$('#asset-count').textContent = state.assets.length + ' 张';
  }

  function renderSlots() {
    var box = D.$('#slots');
    if (!box) return;
    box.innerHTML = '';
    var bound = 0;

    S.SLOTS.forEach(function (def) {
      var slot = state.slots[def.id];
      var has = !!slot.master;
      if (has) bound++;

      var view = D.el('div', { class: 'view' });
      if (has && slot.thumb) {
        var cv = document.createElement('canvas');
        DRAW.paint(cv, slot.thumb, 34);
        view.appendChild(cv);
      } else {
        view.appendChild(D.el('div', { class: 'slot-ph' }));
      }

      var card = D.el('div', {
        class: 'slot' + (state.selected === def.id ? ' active' : '') + (has ? '' : ' empty'),
        dataset: { id: def.id },
        title: def.label + '（' + def.hint + '）'
      }, [
        view,
        D.el('div', { class: 'name', text: def.label }),
        D.el('div', { class: 'file', text: def.id + (slot.frames.length > 1 ? '.ani' : '.cur') }),
        slot.frames.length > 1 ? D.el('span', { class: 'badge-frame', text: slot.frames.length + '帧' }) : null
      ]);

      card.addEventListener('click', function () { selectSlot(def.id); });
      card.addEventListener('dragover', function (e) { e.preventDefault(); card.classList.add('over'); });
      card.addEventListener('dragleave', function () { card.classList.remove('over'); });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        card.classList.remove('over');
        var id = e.dataTransfer.getData('text/plain');
        var asset = assetById(id);
        if (asset) bindAsset(asset, def.id);
      });

      box.appendChild(card);
    });

    D.$('#slot-summary').textContent = bound + ' / ' + S.SLOTS.length;
  }


  /* ------------------------------------------------ 进度条 */

  function showProgress(label) {
    var box = D.$('#gen-progress');
    if (!box) return;
    box.hidden = false;
    var fill = D.$('#gen-fill');
    if (fill) fill.style.width = '0%';
    if (D.$('#gen-label')) D.$('#gen-label').textContent = label || '0%';
  }

  function setProgress(ratio, label) {
    var fill = D.$('#gen-fill');
    if (fill) fill.style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
    if (label && D.$('#gen-label')) D.$('#gen-label').textContent = label;
  }

  function hideProgress() {
    var box = D.$('#gen-progress');
    if (box) box.hidden = true;
  }

  /** 把当前素材按算好的样式铺到 17 个槽位，带进度 */
  function generateAllSlots(asset) {
    var a = asset || activeAsset();
    if (!a || !a.subject || !a.lastRun) { D.toast('先放一张图进来'); return Promise.resolve(); }
    var style = a.lastRun.style;
    var preset = a.lastRun.preset;
    var total = S.ORDER.length;
    showProgress('生成中…');
    return new Promise(function (resolve) {
      var i = 0;
      (function step() {
        if (i >= total) { resolve(); return; }
        var id = S.ORDER[i];
        var slot = state.slots[id];
        slot.assetId = a.id;
        slot.frames = [a.id];
        slot.style = JSON.parse(JSON.stringify(style));
        slot.preset = preset;
        slot.cache.clear();
        slot.hotspotManual = false;
        slot.hotspotMode = S.byId(id).kind;
        slot.hotspotUV = null;
        // 默认成品 = 角色 + 该槽位的光标符号（与 AI 换姿势同一套合成）
        if (!SET.prefs || SET.prefs.composeGlyph !== false) {
          slot.template = buildTemplateSlot(a, id, style);
        } else {
          slot.template = null;
        }
        applyMaster(slot);
        i++;
        setProgress(i / total, '生成中 ' + i + '/' + total);
        setTimeout(step, 16);
      })();
    }).then(function () {
      state.selected = 'Arrow';
      applyMaster(state.slots.Arrow);
      renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
      setProgress(1, '完成 17/17');
      setTimeout(hideProgress, 600);
      setStatus('已生成 17 个光标：先看效果，满意再导出');
      D.toast('生成完成，可以看效果了');
    });
  }

  function renderPreview() {
    try { renderMiniPreview(); } catch (e) { /* ignore */ }
    var slot = selectedSlot();
    var cv = D.$('#preview');
    var empty = D.$('#empty-stage');
    var has = !!slot.master;
    if (empty) {
      empty.hidden = has;
      if (!has) {
        var lastAsset = state.assets[state.assets.length - 1];
        var ready = !!(lastAsset && lastAsset.subject && lastAsset.lastRun);
        var big = empty.querySelector('.big');
        var sub = empty.querySelector('.sub');
        var gbtn = D.$('#btn-generate');
        var run = state.aiRun;
        var mode = !ready ? 'none' : (run && run.running) ? 'running' : (run && run.failed.length) ? 'failed' : 'ready';
        empty.dataset.mode = mode;
        var gai = D.$('#btn-generate-ai');
        var ghint = D.$('#gen-hint');
        var errBox = D.$('#ai-error');
        if (errBox) errBox.hidden = mode !== 'failed';
        if (mode === 'running') {
          if (big) big.textContent = 'AI 正在给每个光标换动作… ' + run.done + '/' + run.total;
          if (sub) sub.textContent = '每张要排队几十秒到几分钟，完成一个右边就亮一个。期间别关网关窗口、别让电脑休眠。';
        } else if (mode === 'failed') {
          var ex = explainAiError(run.error);
          if (big) big.textContent = run.done
            ? 'AI 生成了 ' + run.done + ' 个，还有 ' + run.failed.length + ' 个没成功'
            : 'AI 生成没成功';
          if (sub) sub.textContent = '';
          D.$('#ai-error-why').textContent = ex.why;
          var todo = D.$('#ai-error-todo');
          todo.innerHTML = '';
          ex.todo.forEach(function (t) { todo.appendChild(D.el('li', { text: t })); });
          var raw = D.$('#ai-error-raw');
          if (raw) { raw.textContent = run.error || ''; raw.hidden = !run.error; }
        } else {
          if (big) big.textContent = ready ? '图片已就绪，点下面生成' : '先放一张图进来';
          if (sub) sub.textContent = ready
            ? '本地生成约 1 秒；AI 会按每个光标的含义给角色换动作（慢一些）'
            : '任意图片都行——它会自动抠图、裁切、挑风格、定热点。';
        }
        if (gbtn) {
          gbtn.hidden = !ready || mode === 'running';
          gbtn.textContent = mode === 'failed' ? '先用本地生成（免费）' : '生成 17 个（本地 · 免费）';
          gbtn.classList.toggle('primary', mode !== 'failed');
        }
        if (gai) {
          gai.hidden = !ready || mode === 'running';
          gai.textContent = mode === 'failed'
            ? '重试失败的 ' + run.failed.length + ' 个（' + aiCostText(run.failed.length) + '）'
            : 'AI 换 17 个动作（' + aiCostText(17) + '）';
          gai.classList.toggle('primary', mode === 'failed');
        }
        if (ghint) ghint.hidden = !ready || mode !== 'ready';
      }
    }
    if (cv) cv.hidden = !has;
    if (has) DRAW.paintPreview(cv, slot.master, slot.hotspot, { size: cv.clientWidth || 360 });

    D.$('#stage-title').textContent = S.byId(state.selected).label;
    var asset = activeAsset();
    var sub = [];
    if (asset) sub.push(asset.name);
    sub.push(slot.frames.length > 1 ? slot.frames.length + ' 帧动画' : '静态光标');
    if (slot.master) sub.push('32–256 七档' + (slot.frames.length > 1 ? '／动画五档' : ''));
    D.$('#stage-sub').textContent = sub.join(' · ');
  }

  /** 真实 32px 预览（浅底 / 深底各一个） */
  function renderMiniPreview() {
    var host = D.$('#mini-preview');
    if (!host) return;
    var slot = selectedSlot();
    var view = slot.frames.length ? frameView(slot, 0) : null;
    if (!view) { host.innerHTML = ''; return; }
    var c = document.createElement('canvas');
    c.width = c.height = 32;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(DRAW.toCanvas(view.pixmap), 0, 0, 32, 32);
    var url = c.toDataURL('image/png');
    host.innerHTML = '<i class="light" style="background-image:url(' + url + ')"></i>' +
      '<i class="dark" style="background-image:url(' + url + ')"></i>';
  }

  function renderSizes() {
    var box = D.$('#sizes');
    if (!box) return;
    var slot = selectedSlot();
    if (!slot.master) { box.innerHTML = ''; return; }
    DRAW.paintSizes(box, P, slot.master);
  }

  function renderControls() {
    var slot = selectedSlot();
    D.$('#fill').value = String(Math.round(slot.style.fill * 100));
    D.$('#fill-val').textContent = Math.round(slot.style.fill * 100) + '%';

    D.$('#outline-on').checked = !!slot.style.outline.on;
    D.$('#outline-width').value = String(slot.style.outline.width);
    D.$('#outline-val').textContent = String(slot.style.outline.width);

    D.$('#shadow-on').checked = !!slot.style.shadow.on;
    D.$('#plate-on').checked = !!slot.style.plate.on;
    D.$('#mono-on').checked = !!slot.style.mono.on;
    D.$('#pixel-select').value = String(slot.style.pixel || 0);

    D.$('#rmbg-on').checked = slot.rmbg !== false;
    D.$('#tol').value = String(slot.tol);
    D.$('#tol-val').textContent = String(slot.tol);

    D.$('#anim-row').hidden = slot.frames.length < 2;
    D.$('#fps').value = String(slot.fps);
    D.$('#fps-val').textContent = slot.fps + ' fps';

    D.$$('#hotspot-modes .preset').forEach(function (b) {
      b.classList.toggle('active', b.dataset.mode === slot.hotspotMode && !slot.hotspotManual);
    });

    var presetKey = slot.preset && ST.PRESETS[slot.preset] ? slot.preset : null;
    D.$('#preset-name').textContent = presetKey ? ST.PRESETS[presetKey].label : '自定义';
    D.$$('#presets .preset').forEach(function (b) {
      b.classList.toggle('active', b.dataset.preset === presetKey);
    });

    D.$$('#outline-colors .swatch').forEach(function (sw) {
      var c = sw.dataset.color.split(',').map(Number);
      var cur = slot.style.outline.color;
      sw.classList.toggle('active', c[0] === cur[0] && c[1] === cur[1] && c[2] === cur[2]);
    });

    renderFramesBar();
    syncPlayState();
  }

  function renderFacts() {
    var box = D.$('#facts');
    if (!box) return;
    box.innerHTML = '';
    var bound = S.ORDER.filter(function (id) { return state.slots[id].master; }).length;
    var items = [
      ['已绑定槽位', bound + ' / ' + S.SLOTS.length],
      ['静态档位', '32 / 48 / 64 / 96 / 128 / 192 / 256'],
      ['动画档位', '32 / 48 / 64 / 96 / 128'],
      ['依赖', '无 · 全程本地']
    ];
    items.forEach(function (kv) {
      var li = document.createElement('li');
      li.innerHTML = kv[0] + '：<b>' + kv[1] + '</b>';
      box.appendChild(li);
    });
  }

  function selectSlot(id) {
    state.selected = id;
    state.frameIndex = 0;
    renderSlots();
    renderAssets();
    renderPreview();
    renderSizes();
    renderControls();
  }

  function bindAsset(asset, slotId) {
    var slot = state.slots[slotId];
    var needRun = !asset.subject;
    var done = needRun ? runPipeline(asset, { slotId: slotId }) : Promise.resolve();
    done.then(function () {
      if (needRun) return;
      slot.assetId = asset.id;
      slot.frames = [asset.id];
      slot.template = null;
      slot.hotspotManual = false;
      slot.hotspotUV = null;
      slot.hotspotMode = S.byId(slotId).kind;
      applyMaster(slot);
      if (state.selected === slotId) {
        renderPreview(); renderSizes(); renderControls();
      }
      renderSlots();
      renderFacts();
      D.toast('已绑定到「' + S.byId(slotId).label + '」');
    }).catch(function () { /* 已在流水线里提示 */ });
  }

  function removeAsset(id) {
    state.assets = state.assets.filter(function (a) { return a.id !== id; });
    S.ORDER.forEach(function (sid) {
      var slot = state.slots[sid];
      slot.frames = slot.frames.filter(function (f) { return f !== id; });
      if (slot.assetId === id) slot.assetId = slot.frames[0] || null;
      slot.cache.clear();
      if (!slot.frames.length) {
        slot.assetId = null; slot.master = null; slot.thumb = null; slot.hotspot = null; slot.view = null;
      } else {
        applyMaster(slot);
      }
    });
    renderAssets();
    renderSlots();
    renderPreview();
    renderSizes();
    renderControls();
    renderFacts();
    D.toast('已移除素材');
  }

  /* -------------------------------------------------------- 动画帧 */

  function frameTimeline() { return selectedSlot().frames; }

  function selectFrame(i) {
    var slot = selectedSlot();
    if (i < 0 || i >= slot.frames.length) return;
    state.frameIndex = i;
    applyMaster(slot);
    renderPreview();
    renderSizes();
    renderControls();
  }

  function moveFrame(i, dir) {
    var slot = selectedSlot();
    var j = i + dir;
    if (j < 0 || j >= slot.frames.length) return;
    var tmp = slot.frames[i];
    slot.frames[i] = slot.frames[j];
    slot.frames[j] = tmp;
    if (state.frameIndex === i) state.frameIndex = j;
    else if (state.frameIndex === j) state.frameIndex = i;
    applyMaster(slot);
    renderPreview();
    renderSizes();
    renderControls();
    D.toast('第 ' + (i + 1) + ' 帧 ↔ 第 ' + (j + 1) + ' 帧');
  }

  function removeFrame(i) {
    var slot = selectedSlot();
    if (slot.frames.length <= 1) { D.toast('至少留一帧'); return; }
    slot.frames.splice(i, 1);
    if (state.frameIndex > i) state.frameIndex--;
    if (state.frameIndex >= slot.frames.length) state.frameIndex = slot.frames.length - 1;
    slot.assetId = slot.frames[0];
    applyMaster(slot);
    renderSlots();
    renderPreview();
    renderSizes();
    renderControls();
    renderFacts();
  }

  /** 把某个素材追加为当前槽位的一帧；槽位为空时等价于绑定。 */
  function addFrameFromAsset(assetId) {
    var slot = selectedSlot();
    var asset = assetById(assetId);
    if (!asset) return;
    if (!window.CS.env || window.CS.env.feature('frameSequence')) {
      if (!slot.frames.length) { bindAsset(asset, state.selected); return; }
      if (slot.frames.length >= 30) { D.toast('最多 30 帧'); return; }
      if (!asset.subject) { D.toast('这个素材还在处理，稍等一下'); return; }
      slot.frames.push(asset.id);
      slot.template = null;   // 多帧时回到逐帧渲染
      state.frameIndex = slot.frames.length - 1;
      applyMaster(slot);
      renderPreview();
      renderSizes();
      renderControls();
      renderSlots();
      renderFacts();
      D.toast('已加入第 ' + slot.frames.length + ' 帧（导出为 .ani）');
    } else {
      // 该环境关闭了多素材帧：保持旧行为，复制首帧
      if (!slot.frames.length) { bindAsset(asset, state.selected); return; }
      slot.frames.push(slot.frames[0]);
      renderControls();
      D.toast('已加入一帧');
    }
  }

  function renderFramesBar() {
    var slot = selectedSlot();
    var panel = D.$('#frames-panel');
    var strip = D.$('#frames');
    if (!panel || !strip) return;

    var allowFrames = !window.CS.env || window.CS.env.feature('frameSequence');
    panel.hidden = !allowFrames || slot.frames.length === 0;
    if (panel.hidden) return;

    var count = D.$('#frame-count');
    if (count) {
      count.textContent = slot.frames.length + ' 帧' +
        (slot.frames.length > 1 ? ' · ' + slot.fps + ' fps' : ' · 单帧不会打包成 .ani');
    }

    strip.innerHTML = '';
    slot.frames.forEach(function (aid, i) {
      var asset = assetById(aid);
      var view = frameView(slot, i);
      var card = D.el('div', {
        class: 'frame-card' + (i === state.frameIndex ? ' active' : ''),
        title: (asset ? asset.name : '') + ' · 第 ' + (i + 1) + ' 帧'
      });
      var box = D.el('div', { class: 'fc-img' });
      if (view) {
        var cv = document.createElement('canvas');
        DRAW.paint(cv, P.resize(view.pixmap, 40, 40), 40);
        box.appendChild(cv);
      }
      card.appendChild(box);
      card.appendChild(D.el('span', { class: 'fc-idx', text: String(i + 1) }));

      if (i > 0) {
        card.appendChild(D.el('button', {
          class: 'fc-move prev', text: '◀', title: '前移',
          onclick: function (e) { e.stopPropagation(); moveFrame(i, -1); }
        }));
      }
      if (i < slot.frames.length - 1) {
        card.appendChild(D.el('button', {
          class: 'fc-move next', text: '▶', title: '后移',
          onclick: function (e) { e.stopPropagation(); moveFrame(i, 1); }
        }));
      }
      card.appendChild(D.el('button', {
        class: 'fc-del', text: '×', title: '删除这一帧',
        onclick: function (e) { e.stopPropagation(); removeFrame(i); }
      }));
      card.addEventListener('click', function () { selectFrame(i); });
      strip.appendChild(card);
    });
  }

  function syncPlayState() {
    var slot = selectedSlot();
    var btn = D.$('#btn-frame-play');
    if (btn) {
      btn.hidden = slot.frames.length < 2;
      btn.textContent = state.playing ? '⏸ 暂停' : '▶ 播放';
    }
  }

  var playTimer = null;
  var playLast = 0;

  function startPlayLoop() {
    if (playTimer) return;
    playTimer = setInterval(function () {
      var slot = selectedSlot();
      if (!state.playing || slot.frames.length < 2) { playLast = 0; return; }
      var now = Date.now();
      if (!playLast) { playLast = now; return; }
      if (now - playLast < 1000 / Math.max(1, slot.fps || 8)) return;
      playLast = now;
      state.frameIndex = (state.frameIndex + 1) % slot.frames.length;
      applyMaster(slot);
      renderPreview();
      renderSizes();
      renderFramesBar();
    }, 60);
  }

  /* -------------------------------------------------------- 控制面板 */

  function updateSelectedStyle(mutator) {
    var slot = selectedSlot();
    if (!slot.assetId) { D.toast('先给这个槽位绑定一张图'); return; }
    mutator(slot.style);
    slot.preset = null;
    restyleSlot(slot, state.selected);
    renderPreview();
    renderSizes();
    renderControls();
    renderSlots();
    renderFacts();
  }

  function wireControls() {
    D.$('#fill').addEventListener('input', function (e) {
      updateSelectedStyle(function (s) { s.fill = Number(e.target.value) / 100; });
    });

    D.$('#outline-on').addEventListener('change', function (e) {
      updateSelectedStyle(function (s) { s.outline.on = e.target.checked; });
    });
    D.$('#outline-width').addEventListener('input', function (e) {
      updateSelectedStyle(function (s) { s.outline.width = Number(e.target.value); });
    });
    D.$('#outline-colors').addEventListener('click', function (e) {
      var sw = e.target.closest('.swatch');
      if (!sw) return;
      updateSelectedStyle(function (s) {
        s.outline.on = true;
        s.outline.color = sw.dataset.color.split(',').map(Number);
      });
    });

    D.$('#shadow-on').addEventListener('change', function (e) {
      updateSelectedStyle(function (s) { s.shadow.on = e.target.checked; });
    });
    D.$('#plate-on').addEventListener('change', function (e) {
      updateSelectedStyle(function (s) { s.plate.on = e.target.checked; });
    });
    D.$('#mono-on').addEventListener('change', function (e) {
      updateSelectedStyle(function (s) { s.mono.on = e.target.checked; });
    });
    D.$('#pixel-select').addEventListener('change', function (e) {
      updateSelectedStyle(function (s) { s.pixel = Number(e.target.value); });
    });

    D.$('#rmbg-on').addEventListener('change', function (e) {
      var slot = selectedSlot();
      var asset = activeAsset();
      if (!asset) return;
      slot.rmbg = e.target.checked;
      runPipeline(asset, { slotId: state.selected, rmbg: slot.rmbg, tol: slot.tol });
    });
    D.$('#tol').addEventListener('change', function (e) {
      var slot = selectedSlot();
      slot.tol = Number(e.target.value);
      var asset = activeAsset();
      if (asset && slot.rmbg !== false) {
        runPipeline(asset, { slotId: state.selected, rmbg: true, tol: slot.tol });
      }
    });
    D.$('#fps').addEventListener('input', function (e) {
      selectedSlot().fps = Number(e.target.value);
      D.$('#fps-val').textContent = e.target.value + ' fps';
    });

    D.$('#hotspot-modes').addEventListener('click', function (e) {
      var b = e.target.closest('.preset');
      if (!b) return;
      var slot = selectedSlot();
      slot.hotspotMode = b.dataset.mode;
      slot.hotspotManual = false;
      applyMaster(slot);
      renderPreview();
      renderControls();
    });

    D.$('#btn-hotspot-center').addEventListener('click', function () {
      var slot = selectedSlot();
      slot.hotspotMode = 'center';
      slot.hotspotManual = false;
      applyMaster(slot);
      renderPreview();
      renderControls();
    });

    D.$('#btn-clear-slot').addEventListener('click', function () {
      var slot = selectedSlot();
      slot.assetId = null; slot.frames = []; slot.master = null; slot.thumb = null;
      slot.template = null;
      slot.hotspot = null; slot.style = ST.preset('flat');
      renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
      D.toast('已清空「' + S.byId(state.selected).label + '」');
    });

    D.$('#btn-add-frame').addEventListener('click', function () {
      var id = state.picked || selectedSlot().assetId || (state.assets[0] && state.assets[0].id);
      if (!id) { D.toast('先添加素材'); return; }
      addFrameFromAsset(id);
    });

    D.$('#btn-frame-play').addEventListener('click', function () {
      state.playing = !state.playing;
      syncPlayState();
    });

    D.$('#presets').addEventListener('click', function (e) {
      var b = e.target.closest('.preset');
      if (!b) return;
      var preset = ST.preset(b.dataset.preset);
      var keep = selectedSlot().style;
      preset.fill = keep.fill;
      updateSelectedStyle(function (s) {
        Object.keys(preset).forEach(function (k) { s[k] = preset[k]; });
      });
      selectedSlot().preset = b.dataset.preset;
      renderControls();
    });
  }

  /* ------------------------------------------------------ 热点拖拽 */

  function wirePreviewDrag() {
    var cv = D.$('#preview');
    var dragging = false;

    // 拖拽记录的是「主体框内的归一化坐标」，这样每一帧都能各自换算成自己的热点
    function setFromEvent(e) {
      var slot = selectedSlot();
      if (!slot.master || !slot.meta) return;
      var rect = cv.getBoundingClientRect();
      var x = (e.clientX - rect.left) / rect.width * MASTER;
      var y = (e.clientY - rect.top) / rect.height * MASTER;
      slot.hotspotUV = {
        u: Math.min(1, Math.max(0, (x - slot.meta.dx) / Math.max(1, slot.meta.dw))),
        v: Math.min(1, Math.max(0, (y - slot.meta.dy) / Math.max(1, slot.meta.dh)))
      };
      slot.hotspotManual = true;
      applyMaster(slot);
      DRAW.paintPreview(cv, slot.master, slot.hotspot, { size: cv.clientWidth || 360 });
      renderControls();
    }

    cv.addEventListener('pointerdown', function (e) {
      if (!selectedSlot().master) return;
      dragging = true;
      cv.setPointerCapture(e.pointerId);
      setFromEvent(e);
    });
    cv.addEventListener('pointermove', function (e) { if (dragging) setFromEvent(e); });
    cv.addEventListener('pointerup', function () { dragging = false; });
    cv.addEventListener('pointercancel', function () { dragging = false; });
  }

  /* ----------------------------------------------------------- 对话 */

  function pushMessage(role, text) {
    state.messages.push({ role: role, text: text });
    var box = D.$('#messages');
    if (!box) return;
    var node = D.el('div', { class: 'msg ' + (role === 'user' ? 'user' : 'agent') });
    node.textContent = text;
    box.appendChild(node);
    box.scrollTop = box.scrollHeight;
  }

  function handleCommand(text) {
    if (!text || !text.trim()) return;
    pushMessage('user', text);
    var parsed = AG.parseCommand(text);
    if (!parsed.matched) {
      pushMessage('agent', parsed.reply);
      return;
    }

    var targets = parsed.targets === 'all'
      ? S.ORDER.filter(function (id) { return state.slots[id].assetId; })
      : [state.selected];

    if (!targets.length) {
      pushMessage('agent', '还没有绑定任何槽位，先放一张图进来吧。');
      return;
    }

    var styleOps = [];
    var special = [];
    parsed.ops.forEach(function (op) {
      if (['preset', 'outline', 'outlineColor', 'shadow', 'plate', 'mono', 'fill', 'pixel'].indexOf(op.type) >= 0) {
        styleOps.push(op);
      } else {
        special.push(op);
      }
    });

    targets.forEach(function (id) {
      var slot = state.slots[id];
      if (styleOps.length) {
        var presetOp = styleOps.filter(function (x) { return x.type === 'preset'; })[0];
        slot.style = AG.applyOps(slot.style, styleOps);
        if (presetOp) slot.preset = presetOp.params.preset;
        else slot.preset = null;
        restyleSlot(slot, id);
      }
      special.forEach(function (op) {
        if (op.type === 'hotspot') {
          slot.hotspotMode = op.params.mode;
          slot.hotspotManual = false;
          var a2 = assetById(slot.assetId);
          if (a2 && a2.subject) applyMaster(slot);
        } else if (op.type === 'fps') {
          slot.fps = op.params.fps;
        } else if (op.type === 'rmbg') {
          slot.rmbg = op.params.on !== false;
          var a3 = assetById(slot.assetId);
          if (a3) {
            runPipeline(a3, { slotId: id, rmbg: slot.rmbg, tol: slot.tol });
          }
        }
      });
    });

    renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
    pushMessage('agent', parsed.reply);
    setStatus('');
  }

  /* ------------------------------------------------------- 云端增强 */

  function wireCloud() {
    var btn = D.$('#btn-cloud');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var asset = activeAsset();
      if (!asset || !asset.subject) { D.toast('先放一张图并跑完流水线'); return; }
      var cfg = AI.loadConfig();
      var envCfg = window.CS.env ? window.CS.env.get() : null;
      if (envCfg && envCfg.ai && envCfg.ai.gatewayUrl) cfg.gatewayUrl = envCfg.ai.gatewayUrl;
      if (envCfg && envCfg.features && envCfg.features.cloudEnhance === false) {
        D.toast('本环境已关闭云端增强');
        return;
      }
      var base = gatewayBase();
      if (!cfg.gatewayUrl && !base && (!cfg.enabled || !cfg.apiKey)) { D.toast('先在设置里填 API key'); return; }

      btn.disabled = true;
      btn.textContent = '请求中…';
      pushMessage('agent', '正在问云端模型（会产生一次调用费用）…');

      // 有网关就走 /api/analyze（同一个 key），否则回退到前端直连
      var work = base
        ? fetch(base + '/api/analyze', {
            method: 'POST',
            headers: gatewayHeaders(),
            body: JSON.stringify({ image: subjectPng(asset) })
          }).then(function (r) {
            return r.json().then(function (j) {
              if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
              return {
                ok: true,
                style: j.result.style,
                removeBackground: j.result.removeBackground,
                hotspot: j.result.hotspot,
                notes: j.result.note,
                elapsedMs: j.ms || 0,
                cached: !!j.cached
              };
            });
          }).catch(function (e) { return { ok: false, error: e.message }; })
        : AI.analyzeImage(asset.pixmap, cfg, DRAW.toDataUrl);

      work.then(function (res) {
        btn.textContent = '云端增强';
        btn.disabled = false;
        if (!res.ok) {
          pushMessage('agent', '云端这次没成功（' + res.error + '），继续用本地结果。');
          return;
        }
        var slot = selectedSlot();
        slot.style = ST.preset(res.style);
        slot.preset = res.style;
        slot.hotspotManual = false;
        slot.hotspotMode = 'center';
        if (res.removeBackground === false) slot.rmbg = false;
        restyleSlot(slot, state.selected);
        // 热点按「主体框内归一化坐标」存，之后重画、导出都会用它（模板槽位的热点由符号决定，不覆盖）
        if (res.hotspot && !slot.template && isFinite(res.hotspot.u) && isFinite(res.hotspot.v)) {
          slot.hotspotUV = {
            u: Math.min(1, Math.max(0, Number(res.hotspot.u))),
            v: Math.min(1, Math.max(0, Number(res.hotspot.v)))
          };
          slot.hotspotManual = true;
          applyMaster(slot);
        }
        renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
        pushMessage('agent', '云端建议：' + (res.notes || '已套用它的风格判断') +
          '（' + (res.cached ? '命中缓存，未计费' : '耗时 ' + (res.elapsedMs / 1000).toFixed(1) + 's') + '）');
        D.toast('已套用云端建议');
      });
    });
  }

  /* ------------------------------------------------------------ 导出 */

  /** 导出用的帧：必须和预览走同一个 frameView，模板槽位导出的才是「角色 + 符号」 */
  function frameMasters(slot) {
    return slot.frames.map(function (aid, i) {
      var v = frameView(slot, i);
      return v ? v.pixmap : null;
    }).filter(Boolean);
  }

  /** 导出用的热点：按第一帧的几何换算成母版像素 */
  function exportHotspot(slot) {
    var first = slot.frames.length ? frameView(slot, 0) : null;
    return first ? first.hotspot : { x: Math.round(MASTER / 2), y: Math.round(MASTER / 2) };
  }

  function exportSlot(id) {
    var slot = state.slots[id];
    if (!slot.frames.length) { setStatus('这个槽位还没有绑定图片', true); return Promise.resolve(); }
    setStatus('正在生成 ' + id + '…');
    var masters = frameMasters(slot);
    var hotspot = exportHotspot(slot);

    if (masters.length <= 1) {
      return TH.buildEntries(masters[0], hotspot, { encodePng: DRAW.encodePng }).then(function (bytes) {
        D.downloadBytes(bytes, id + '.cur', 'application/octet-stream');
        setStatus('已下载 ' + id + '.cur（' + D.formatBytes(bytes.length) + '）· 这只是单个槽位，要整套请用「下载整套主题 .zip」');
      }).catch(function (e) {
        setStatus('生成失败：' + e.message, true);
      });
    }

    var chain = Promise.resolve([]);
    masters.forEach(function (m) {
      chain = chain.then(function (list) {
        return TH.buildEntries(m, hotspot, {
          sizes: TH.SIZES_ANIM,
          pngFrom: TH.PNG_FROM_ANIM,
          encodePng: DRAW.encodePng
        }).then(function (bytes) { return list.concat([bytes]); });
      });
    });
    return chain.then(function (curs) {
      var ani = TH.buildAni(curs, { fps: slot.fps, name: state.themeName });
      D.downloadBytes(ani, id + '.ani', 'application/octet-stream');
      setStatus('已下载 ' + id + '.ani（' + D.formatBytes(ani.length) + '）');
    }).catch(function (e) {
      setStatus('生成失败：' + e.message, true);
    });
  }

  /** 把当前槽位的素材与样式铺到全部 17 个槽位：一键做出"整套"主题 */
  function fillAllSlots() {
    var src = selectedSlot();
    if (!src.frames.length) { D.toast('先在当前槽位放一张图'); return; }
    var assetId = src.assetId;
    var style = JSON.parse(JSON.stringify(src.style));
    var fps = src.fps;
    S.SLOTS.forEach(function (def) {
      var slot = state.slots[def.id];
      slot.frames = [assetId];
      slot.assetId = assetId;
      slot.template = null;
      slot.style = JSON.parse(JSON.stringify(style));
      slot.preset = src.preset;
      slot.cache.clear();
      slot.hotspotMode = def.kind;
      slot.hotspotManual = false;
      slot.hotspotUV = null;
      slot.fps = fps;
      applyMaster(slot);
    });
    state.selected = 'Arrow';
    state.frameIndex = 0;
    applyMaster(state.slots.Arrow);
    renderSlots(); renderAssets(); renderPreview(); renderSizes(); renderControls(); renderFacts();
    setStatus('已铺满 17 个槽位，现在可以导出整套主题了');
    D.toast('已把当前样式铺满全部 17 个槽位');
  }
  /* --------------------------------------------------- 导出配套文件 */

  /** 17 状态总览图（浅色底、红叉标热点），对应参考仓库的 总览.png */
  function buildOverviewCanvas(ids) {
    var COLS = 6, PAD = 24, CELL_W = 240, CELL_H = 250, SIZE = 190;
    var rows = Math.ceil(ids.length / COLS);
    var W = PAD * 2 + COLS * CELL_W;
    var H = PAD + 46 + rows * CELL_H;
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f6f4ef';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1c1b19';
    ctx.font = '600 20px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(state.themeName + ' · 17 个指针状态总览（红叉 = 热点）', PAD, 36);

    ids.forEach(function (id, i) {
      var slot = state.slots[id];
      var view = frameView(slot, 0);
      if (!view) return;
      var x = PAD + (i % COLS) * CELL_W;
      var y = PAD + 46 + Math.floor(i / COLS) * CELL_H;
      var left = x + Math.round((CELL_W - SIZE) / 2);

      for (var yy = 0; yy < SIZE; yy += 19) {
        for (var xx = 0; xx < SIZE; xx += 19) {
          var on = ((xx / 19 | 0) + (yy / 19 | 0)) % 2 === 0;
          ctx.fillStyle = on ? '#efece4' : '#faf8f3';
          ctx.fillRect(left + xx, y + yy, 19, 19);
        }
      }
      ctx.strokeStyle = '#e4dfd4';
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, y + 0.5, SIZE, SIZE);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(DRAW.toCanvas(P.resize(view.pixmap, SIZE, SIZE)), left, y);

      var hx = left + view.hotspot.u * SIZE;
      var hy = y + view.hotspot.v * SIZE;
      ctx.strokeStyle = '#ff3d3d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx - 9, hy); ctx.lineTo(hx + 9, hy);
      ctx.moveTo(hx, hy - 9); ctx.lineTo(hx, hy + 9);
      ctx.stroke();

      ctx.fillStyle = '#3c3a35';
      ctx.font = '600 15px "Microsoft YaHei", sans-serif';
      ctx.fillText(S.byId(id).label, left, y + SIZE + 26);
      ctx.fillStyle = '#8b93a7';
      ctx.font = '12px ui-monospace, Consolas, monospace';
      ctx.fillText(id + (slot.frames.length > 1 ? '  ·  ' + slot.frames.length + ' 帧' : ''), left, y + SIZE + 44);
    });
    return canvas;
  }

  /** 生成 总览.png / masters/*.png / manifest.json / 状态映射表.csv */
  function buildThemeExtras(ids) {
    var extras = [];
    var manifest = {
      name: state.themeName,
      version: '2.9.0',
      promptVersion: 3,
      generatedAt: new Date().toISOString(),
      slotCount: ids.length,
      sizes: { static: TH.SIZES_STATIC, animated: TH.SIZES_ANIM },
      slots: {}
    };
    var csv = ['槽位,中文名,文件,类型,热点U,热点V,母版1024像素X,母版1024像素Y'];

    ids.forEach(function (id) {
      var slot = state.slots[id];
      var view = frameView(slot, 0);
      if (!view) return;
      var animated = slot.frames.length > 1;
      var file = id + (animated ? '.ani' : '.cur');
      manifest.slots[id] = {
        label: S.byId(id).label,
        file: file,
        kind: animated ? 'animated' : 'static',
        hotspot: { u: Number(view.hotspot.u.toFixed(4)), v: Number(view.hotspot.v.toFixed(4)) }
      };
      csv.push([
        id, S.byId(id).label, file, animated ? '动画' : '静态',
        view.hotspot.u.toFixed(4), view.hotspot.v.toFixed(4),
        Math.round(view.hotspot.x * 2), Math.round(view.hotspot.y * 2)
      ].join(','));
    });

    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        var slot = state.slots[id];
        var asset = assetById(slot.frames[0]);
        if (!asset || !asset.subject) return null;
        var big = slot.template ? P.resize(slot.template.pixmap, 1024, 1024)
          : ST.render(asset.subject, slot.style, { master: 1024 }).pixmap;
        return DRAW.encodePng(big).then(function (png) {
          extras.push({ name: 'masters/' + id + '.png', data: png });
        });
      });
    });

    return chain.then(function () {
      extras.push({ name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
      extras.push({ name: '状态映射表.csv', data: new TextEncoder().encode('\ufeff' + csv.join('\r\n')) });
      var overview = buildOverviewCanvas(ids);
      return new Promise(function (resolve) {
        overview.toBlob(function (blob) {
          if (!blob) { resolve(extras); return; }
          blob.arrayBuffer().then(function (buf) {
            extras.push({ name: '总览.png', data: new Uint8Array(buf) });
            resolve(extras);
          });
        }, 'image/png');
      });
    });
  }
  /* ------------------------------------------------ 模板合成（角色 + 符号） */

  /** 把单色图形染成指定颜色（用于白色描边层） */
  function tintedCanvas(src, color, size) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, size, size);
    return c;
  }

  /** 画一个「深色符号 + 白色贴纸边 + 投影」的贴纸 */
  function glyphSticker(glyphId, size) {
    // 经典光标配色：白色本体 + 深色描边 + 淡投影。深色衣服的角色压在上面也分得清
    function silhouette(color) {
      var c = document.createElement('canvas');
      c.width = c.height = size;
      var g = c.getContext('2d');
      g.fillStyle = color;
      g.strokeStyle = color;
      g.lineWidth = Math.max(2, size * 0.022);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      CS.glyphs.draw(g, glyphId, size, 'fill');
      return c;
    }
    var dark = silhouette('#2b2b33');
    var white = silhouette('#ffffff');
    var out = document.createElement('canvas');
    out.width = out.height = size;
    var o = out.getContext('2d');
    // 描边：把深色剪影绕一圈平移叠画 = 几何膨胀
    var r = Math.max(2, Math.round(size * 0.022));
    o.save();
    o.shadowColor = 'rgba(0,0,0,.28)';
    o.shadowBlur = Math.round(size * 0.03);
    o.shadowOffsetY = Math.round(size * 0.012);
    o.drawImage(dark, 0, 0);
    o.restore();
    for (var a = 0; a < 24; a++) {
      var t = a / 24 * Math.PI * 2;
      o.drawImage(dark, Math.round(Math.cos(t) * r), Math.round(Math.sin(t) * r));
    }
    o.drawImage(white, 0, 0);
    return out;
  }

  /** AI 出图是白底 JPEG：合成前先抠底，否则会叠出一个大白块 */
  function matteCharacter(pix) {
    try {
      var w = pix.w, h = pix.h, d = pix.data;
      var sr = 0, sg = 0, sb = 0, n = 0;
      function add(x, y) {
        var i = (y * w + x) * 4;
        if (d[i + 3] < 8) return;
        sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n++;
      }
      for (var x = 0; x < w; x += 4) { add(x, 0); add(x, h - 1); }
      for (var y = 0; y < h; y += 4) { add(0, y); add(w - 1, y); }
      var color = n ? [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)] : null;
      var res = CS.segment.buildMask(pix, { kind: 'solid', color: color, tol: 42 });
      var mask = res.hardMask || res.mask;
      if (!mask || mask.length !== w * h) return pix;
      var out = new Uint8ClampedArray(d);
      for (var j = 0; j < mask.length; j++) {
        out[j * 4 + 3] = Math.round(out[j * 4 + 3] * (mask[j] / 255));
      }
      return { w: w, h: h, data: out };
    } catch (e) {
      return pix;
    }
  }
  /** 角色姿势 → 槽位（AI 只重画 6 个姿势，17 个槽位复用，省 2/3 成本） */
  var POSE_BY_SLOT = {
    Arrow: 'hold-front', Help: 'hold-front', NWPen: 'hold-front', UpArrow: 'hold-front',
    Wait: 'push-forward', AppStarting: 'push-forward',
    Crosshair: 'side-by-side', IBeam: 'side-by-side', No: 'side-by-side',
    SizeAll: 'side-by-side', Person: 'side-by-side',
    SizeNS: 'hold-top', SizeWE: 'hold-left', SizeNWSE: 'hold-left', SizeNESW: 'hold-left',
    Hand: 'hold-right', Pin: 'hold-top'
  };

  /** 用一张 512 的角色位图，合成某个槽位（角色在后、符号在前） */
  var STICKER_CACHE = {};

  function buildTemplateSlotFromCharacter(charPixmap, slotId, kind) {
    var glyphId = CS.glyphs.SLOT_GLYPH[slotId] || 'arrow';
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 符号缩到左上（热点所在），角色放大站在右下、压住符号一角——像"抱着光标"
    var gs = 300;
    var gx = 8;
    var gy = 8;
    // 贴纸只取决于符号和尺寸：缓存起来，拖滑杆时重建模板才不卡
    var stickerKey = glyphId + '@' + gs;
    if (!STICKER_CACHE[stickerKey]) STICKER_CACHE[stickerKey] = glyphSticker(glyphId, gs);
    ctx.drawImage(STICKER_CACHE[stickerKey], gx, gy);

    // 先按不透明区域裁掉留白，角色才能真正放大
    var bb = alphaBox(charPixmap);
    var cc = DRAW.toCanvas(charPixmap);
    var k = Math.min(400 / bb.h, 330 / bb.w);
    var cw = Math.round(bb.w * k), chh = Math.round(bb.h * k);
    ctx.drawImage(cc, bb.x, bb.y, bb.w, bb.h, 512 - cw - 6, 512 - chh - 4, cw, chh);

    var img = ctx.getImageData(0, 0, 512, 512);
    var hp = CS.glyphs.hotspot(glyphId);
    return {
      kind: kind || 'ai',   // 'local'：角色由 style 渲染，可随样式重建；'ai'：角色来自 AI 出图
      pixmap: { w: 512, h: 512, data: new Uint8ClampedArray(img.data) },
      hotspot: { x: Math.round(gx + hp[0] * gs), y: Math.round(gy + hp[1] * gs) },
      uv: [hp[0], hp[1]]
    };
  }

  /** 不透明像素的外框（找不到就返回整张） */
  function alphaBox(pix) {
    var w = pix.w, h = pix.h, d = pix.data, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return { x: 0, y: 0, w: w, h: h };
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /** 单个槽位的合成结果：先把角色按 style 渲染，再叠符号 */
  function buildTemplateSlot(asset, slotId, style) {
    var charMaster = ST.render(asset.subject, style, { master: 512 }).pixmap;
    return buildTemplateSlotFromCharacter(charMaster, slotId, 'local');
  }

  /** 有失败槽位时显示「只重跑失败」按钮 */
  function updateAiRetryButton() {
    var btn = D.$('#btn-ai-retry');
    if (!btn) return;
    var n = (state.aiFailed || []).length;
    btn.hidden = n === 0;
    btn.textContent = '只重跑失败（' + n + ' 个，' + aiCostText(n) + '）';
  }
  /** 用当前槽位的角色，一次生成 17 个「角色 + 符号」光标 */
  function applyTemplate() {
    var src = selectedSlot();
    var asset = assetById(src.assetId);
    if (!asset || !asset.subject) {
      // 手动生成模式下可能还没绑槽位：直接回退到最近上传的素材
      var last = state.assets[state.assets.length - 1];
      if (last && last.subject) asset = last;
    }
    if (!asset || !asset.subject) { D.toast('先放一张角色图'); return; }
    setStatus('正在合成 17 个模板光标…');

    S.SLOTS.forEach(function (def) {
      var slot = state.slots[def.id];
      var built = buildTemplateSlot(asset, def.id, src.style);
      slot.assetId = asset.id;
      slot.frames = [asset.id];
      slot.style = JSON.parse(JSON.stringify(src.style));
      slot.preset = src.preset;
      slot.cache.clear();
      slot.template = built;
      slot.hotspotManual = false;
      slot.fps = src.fps;
      applyMaster(slot);
    });

    state.selected = 'Arrow';
    state.frameIndex = 0;
    applyMaster(state.slots.Arrow);
    renderSlots(); renderAssets(); renderPreview(); renderSizes(); renderControls(); renderFacts();
    setStatus('已按模板合成 17 个光标（角色 + 符号），直接导出整套主题即可');
    D.toast('模板合成完成：17 个光标');
  }

  /* ------------------------------------------- 断点续跑（IndexedDB） */

  var idbPromise = null;

  function idb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var req = indexedDB.open('cursor-studio', 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('gen')) db.createObjectStore('gen', { keyPath: 'hash' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
    });
    return idbPromise;
  }

  /** 用 32×32 缩略图算个稳定指纹，同一张图 = 同一个 key */
  function imageHash(pixmap) {
    var small = P.resize(pixmap, 32, 32);
    var h = 2166136261;
    for (var i = 0; i < small.data.length; i += 4) {
      h ^= small.data[i]; h = (h * 16777619) >>> 0;
      h ^= small.data[i + 1]; h = (h * 16777619) >>> 0;
      h ^= small.data[i + 2]; h = (h * 16777619) >>> 0;
      h ^= small.data[i + 3]; h = (h * 16777619) >>> 0;
    }
    return (h >>> 0).toString(16) + '-' + pixmap.w + 'x' + pixmap.h;
  }

  function blobToPixmap(blob, size) {
    return new Promise(function (resolve) {
      var fr = new FileReader();
      fr.onload = function () { resolve(dataUrlToPixmap(String(fr.result), size || 512)); };
      fr.onerror = function () { resolve(null); };
      fr.readAsDataURL(blob);
    });
  }

  function saveGeneration(hash) {
    if (!hash) return Promise.resolve();
    var ids = S.ORDER.filter(function (id) { return !!state.slots[id].template; });
    if (!ids.length) return Promise.resolve();
    return idb().then(function (db) {
      if (!db) return;
      var jobs = ids.map(function (id) {
        var t = state.slots[id].template;
        return DRAW.encodePng(t.pixmap).then(function (png) {
          return { id: id, png: png, hotspot: t.hotspot, uv: t.uv };
        });
      });
      return Promise.all(jobs).then(function (list) {
        return new Promise(function (resolve) {
          var tx = db.transaction('gen', 'readwrite');
          tx.objectStore('gen').put({ hash: hash, createdAt: Date.now(), slots: list });
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        });
      });
    }).catch(function () { /* 存不下不影响主流程 */ });
  }

  function restoreGeneration(asset) {
    var hasTemplate = S.ORDER.some(function (id) { return !!state.slots[id].template; });
    if (hasTemplate) return Promise.resolve(false);
    var hash = imageHash(asset.pixmap);
    return idb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        var tx = db.transaction('gen', 'readonly');
        var req = tx.objectStore('gen').get(hash);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    }).then(function (rec) {
      if (!rec || !rec.slots || !rec.slots.length) return false;
      var chain = Promise.resolve();
      rec.slots.forEach(function (item) {
        chain = chain.then(function () {
          return blobToPixmap(new Blob([item.png], { type: 'image/png' })).then(function (pix) {
            if (!pix) return;
            var slot = state.slots[item.id];
            if (!slot) return;
            slot.assetId = asset.id;
            slot.frames = [asset.id];
            slot.template = { kind: 'ai', pixmap: pix, hotspot: item.hotspot, uv: item.uv };
            slot.cache.clear();
            applyMaster(slot);
          });
        });
      });
      return chain.then(function () {
        state.selected = 'Arrow';
        applyMaster(state.slots.Arrow);
        renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
        pushMessage('agent', '已恢复上次生成的 ' + rec.slots.length + ' 个光标（本地缓存，未计费）。');
        setStatus('已恢复上次生成的 ' + rec.slots.length + ' 个光标');
        return true;
      });
    }).catch(function () { return false; });
  }

  /* -------------------------------------------------- AI 换姿势（网关） */

  function gatewayBase() {
    var env = window.CS.env ? window.CS.env.get() : null;
    var fromEnv = env && env.ai && env.ai.gatewayUrl ? String(env.ai.gatewayUrl) : '';
    if (fromEnv) return fromEnv.replace(/\/+$/, '');
    var custom = SET.gatewayUrl ? SET.gatewayUrl() : '';
    if (custom) return custom.replace(/\/+$/, '');
    if (location.protocol === 'http:' || location.protocol === 'https:') return location.origin;
    return '';
  }

  /** 把抠好的角色导出成 512 透明 PNG（送给 AI 当参考图） */
  function subjectPng(asset) {
    var sub = asset.subject;
    var c = document.createElement('canvas');
    c.width = c.height = 512;
    var ctx = c.getContext('2d');
    var src = document.createElement('canvas');
    src.width = sub.pixmap.w;
    src.height = sub.pixmap.h;
    var sctx = src.getContext('2d');
    var imgData = sctx.createImageData(sub.pixmap.w, sub.pixmap.h);
    var d = new Uint8ClampedArray(sub.pixmap.data);
    for (var i = 0; i < sub.mask.length; i++) d[i * 4 + 3] = d[i * 4 + 3] * (sub.mask[i] / 255);
    imgData.data.set(d);
    sctx.putImageData(imgData, 0, 0);
    var k = Math.min(512 / sub.pixmap.w, 512 / sub.pixmap.h) * 0.92;
    var dw = Math.max(1, Math.round(sub.pixmap.w * k));
    var dh = Math.max(1, Math.round(sub.pixmap.h * k));
    ctx.drawImage(src, Math.round((512 - dw) / 2), Math.round((512 - dh) / 2), dw, dh);
    return c.toDataURL('image/png');
  }

  function dataUrlToPixmap(dataUrl, size) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        var s = size || 512;
        var c = document.createElement('canvas');
        c.width = c.height = s;
        var ctx = c.getContext('2d');
        // 等比缩放 + 居中，避免非方图被拉伸变形
        var k = Math.min(s / img.width, s / img.height);
        var w = Math.max(1, Math.round(img.width * k));
        var h = Math.max(1, Math.round(img.height * k));
        ctx.drawImage(img, Math.round((s - w) / 2), Math.round((s - h) / 2), w, h);
        var data = ctx.getImageData(0, 0, s, s);
        resolve({ w: s, h: s, data: new Uint8ClampedArray(data.data) });
      };
      img.onerror = function () { resolve(null); };
      img.src = dataUrl;
    });
  }

  /**
   * AI 换姿势：6 个姿势各调一次网关，再用 17 个符号分别合成。
   * 6 次而不是 17 次，是成本上最关键的设计。
   */
  /* ------------------------------------------------ AI 网关状态与费用 */

  var aiInfo = null;

  /** 每张价格：网关说 0 就是免费额度（魔搭），没连上时按 ¥0.5 估 */
  function aiPrice() {
    return aiInfo && aiInfo.pricePerImage != null ? Number(aiInfo.pricePerImage) : 0.5;
  }
  function aiCostText(n) {
    if (!aiInfo) return '按次计费';
    var per = aiPrice();
    return per > 0 ? '约 ¥' + (n * per).toFixed(1) : '免费额度';
  }

  /** 请求头：带上可选的网关令牌 */
  function gatewayHeaders() {
    var h = { 'Content-Type': 'application/json' };
    var tk = SET && SET.gatewayToken ? SET.gatewayToken() : '';
    if (tk) h['X-Gateway-Token'] = tk;
    return h;
  }
  function probeGateway() {
    var base = gatewayBase();
    if (!base) return;
    fetch(base + '/health', { headers: gatewayHeaders() }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.status !== 'ok') return;
      aiInfo = j;
      var btn = D.$('#btn-ai-pose');
      if (btn && !btn.disabled) btn.textContent = 'AI 换姿势（17 次 · ' + aiCostText(17) + '）';
      renderPreview();
      var spendInfo = (j.todaySpend != null)
        ? ' · 今日 ¥' + Number(j.todaySpend || 0).toFixed(1) + (j.dailyBudget ? '/' + Number(j.dailyBudget).toFixed(1) : '')
        : '';
      setStatus('AI 网关已连接：' + (j.model || j.provider) + ' · 已用 ' + j.used + '/' + j.quota + spendInfo);
    }).catch(function () { /* 没有网关就静默 */ });
  }
  /** 符号的英文名（写进提示词，让模型知道要空出什么地方） */
  var AI_GLYPH_EN = {
    arrow: 'big arrow cursor', question: 'question mark', hourglass: 'hourglass',
    ring: 'circular loading ring', crosshair: 'crosshair', ibeam: 'I-beam text cursor',
    pen: 'pencil', no: 'prohibition sign', sizens: 'vertical double-headed arrow',
    sizewe: 'horizontal double-headed arrow', sizenwse: 'diagonal double-headed arrow',
    sizenesw: 'diagonal double-headed arrow', sizeall: 'four-way move arrows',
    uparrow: 'upward arrow', hand: 'open hand', pin: 'location pin', person: 'person silhouette'
  };

  /** 限并发跑任务（默认 3，避免把供应商打限流） */
  function runLimited(tasks, limit, fn) {
    return new Promise(function (resolve) {
      var results = new Array(tasks.length);
      var next = 0, active = 0, done = 0;
      if (!tasks.length) { resolve(results); return; }
      function launch() {
        while (active < limit && next < tasks.length) {
          (function (i) {
            active++;
            Promise.resolve()
              .then(function () { return fn(tasks[i], i); })
              .then(function (r) { results[i] = r; },
                function (e) { results[i] = { error: e }; })
              .then(function () {
                active--; done++;
                if (done === tasks.length) resolve(results); else launch();
              });
          })(next++);
        }
      }
      launch();
    });
  }

  /**
   * AI 换姿势。两种模式：
   *  - 每槽位单独生成（17 次）：每个光标一个姿势 + 一段"左上留白"的提示词，最贴合
   *  - 6 个基础姿势复用（6 次）：省钱，同姿势换符号
   */

  /** 需要网关信息时再探测（静态站上不会产生 404 请求） */
  function withGatewayInfo() {
    var base = gatewayBase();
    if (!base) return Promise.resolve(null);
    if (aiInfo) return Promise.resolve(aiInfo);
    return fetch(base + '/health', { headers: gatewayHeaders() })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.status === 'ok') aiInfo = j; return aiInfo; })
      .catch(function () { return null; });
  }

  function applyAIPoses(opts) {
    return withGatewayInfo().then(function () { return applyAIPosesInner(opts); });
  }


  /* ------------------------------------------------ AI 17 宫格进度 */

  var aiAbort = null;

  function thumbFromPixmap(pix, size) {
    var s = size || 56;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(DRAW.toCanvas(pix), 0, 0, s, s);
    return c.toDataURL('image/png');
  }

  function aiGridShow(tasks) {
    var grid = D.$('#ai-grid');
    var cells = D.$('#ai-cells');
    if (!grid || !cells) return;
    grid.hidden = false;
    cells.innerHTML = '';
    tasks.forEach(function (t) {
      var cell = D.el('div', { class: 'ai-cell', dataset: { id: String(t.id || t.pose) } });
      var labelText = t.id ? ((S.byId(t.id) || {}).label || t.id) : String(t.pose);
      var label = D.el('b', { text: labelText });
      cell.appendChild(label);
      cells.appendChild(cell);
    });
    D.$('#ai-grid-count').textContent = '0/' + tasks.length;
    D.$('#btn-ai-cancel').hidden = false;
    D.$('#btn-ai-grid-close').hidden = true;
  }

  function aiCellUpdate(id, state, thumbUrl) {
    var cells = D.$('#ai-cells');
    if (!cells) return;
    var cell = cells.querySelector('.ai-cell[data-id="' + id + '"]');
    if (!cell) return;
    cell.className = 'ai-cell ' + state;
    if (thumbUrl) cell.style.backgroundImage = 'url(' + thumbUrl + ')';
    var done = cells.querySelectorAll('.ai-cell.done, .ai-cell.failed').length;
    D.$('#ai-grid-count').textContent = done + '/' + cells.children.length;
    try { setProgress(done / cells.children.length, 'AI 生成中 ' + done + '/' + cells.children.length); } catch (e) { /* ignore */ }
  }

  function aiGridFinish() {
    try { hideProgress(); } catch (e) { /* ignore */ }
    if (D.$('#btn-ai-cancel')) D.$('#btn-ai-cancel').hidden = true;
    if (D.$('#btn-ai-grid-close')) D.$('#btn-ai-grid-close').hidden = false;
  }

  function aiCancel() {
    if (!aiAbort) return;
    aiAbort.stop = true;
    aiAbort.controllers.forEach(function (c) { try { c.abort(); } catch (e) { /* ignore */ } });
    setStatus('已取消：已完成的会保留，未开始的不会继续（也不计费）');
    D.toast('已取消生成');
    aiGridFinish();
  }

  /** 生成期间别让电脑睡眠/挂起网络（否则请求会 ERR_NETWORK_IO_SUSPENDED） */
  var wakeLock = null;
  function keepAwake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () { /* 不支持就算了 */ });
      } else if (!on && wakeLock) {
        wakeLock.release(); wakeLock = null;
      }
    } catch (e) { /* ignore */ }
  }

  /** 把上游报错翻译成：为什么 + 怎么办 */
  function explainAiError(msg) {
    msg = String(msg || '');
    if (/超时|排队|timeout|504/i.test(msg)) return {
      why: '模型那边排队太久，没在时限内出图（免费额度高峰期常见）。',
      todo: ['过几分钟点「重试失败的」，已成功的不会重做', '或先用本地生成，之后再补 AI 版']
    };
    if (/^fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(msg)) return {
      why: '网关连不上模型服务（魔搭/百炼）：可能是断网、代理/VPN 拦截，或对方服务临时故障。',
      todo: ['检查网络和代理设置', '稍后点「重试失败的」']
    };
    if (/Failed to fetch|NetworkError|SUSPENDED|网络|aborted/i.test(msg)) return {
      why: '浏览器和网关之间的连接断了：多半是电脑休眠、合盖，或网关窗口被关掉。',
      todo: ['确认「启动.cmd」那个黑窗口还开着', '生成期间别让电脑休眠，然后点「重试失败的」']
    };
    if (/429|限流|Throttling|配额|额度|Quota/i.test(msg)) return {
      why: '模型限流或额度用完了。',
      todo: ['等 1 分钟后点「重试失败的」', '如果是今日额度用完，明天再来或换个模型']
    };
    if (/密钥|Token|401|403|没有配置/i.test(msg)) return {
      why: '模型服务不认这个密钥。',
      todo: ['检查 .secrets 里的 Token 是否有效', '改完重启网关再试']
    };
    return { why: msg ? msg.slice(0, 160) : '原因未知。', todo: ['点「重试失败的」再试一次', '还不行就先用本地生成'] };
  }

  function applyAIPosesInner(opts) {
    var src = selectedSlot();
    var asset = assetById(src.assetId);
    if (!asset || !asset.subject) {
      // 手动生成模式下可能还没绑槽位：直接回退到最近上传的素材
      var last = state.assets[state.assets.length - 1];
      if (last && last.subject) asset = last;
    }
    if (!asset || !asset.subject) { D.toast('先放一张角色图'); return; }
    var base = gatewayBase();
    if (!base) {
      D.toast('没找到 AI 网关：本地请用 node server/gateway.js 启动后访问它给的地址');
      return;
    }

    var perSlot = !SET.prefs || SET.prefs.aiPerSlot !== false;
    var image = subjectPng(asset);
    var btn = D.$('#btn-ai-pose');
    var label = perSlot ? 'AI 换姿势（17 次调用）' : 'AI 换姿势（6 次调用）';
    if (btn) { btn.disabled = true; btn.textContent = 'AI 重画中…'; }

    var n0 = (typeof window !== 'undefined' && window.__AI_ONLY__ && window.__AI_ONLY__.length) ? window.__AI_ONLY__.length : (perSlot ? S.ORDER.length : 6);
    if (typeof window === 'undefined' || !window.__AI_SKIP_CONFIRM__) {
      var okGo = window.confirm('将调用 ' + n0 + ' 次 ' + ((aiInfo && aiInfo.model) || '图像模型') + '，' +
        '费用：' + aiCostText(n0) + '。\n\n继续即表示：你确认拥有这张图的使用权，生成结果仅作个人使用。');
      if (!okGo) { D.toast('已取消，没有产生费用'); return; }
    }

    var only = (opts && opts.only && opts.only.length) ? opts.only
      : ((typeof window !== 'undefined' && window.__AI_ONLY__ && window.__AI_ONLY__.length) ? window.__AI_ONLY__ : null);
    var taskIds = only || S.ORDER;

    var tasks;
    if (perSlot) {
      tasks = taskIds.map(function (id) {
        return {
          id: id,
          pose: id   // 网关按槽位 id 选"演这个光标"的动作
        };
      });
    } else {
      tasks = ['hold-front', 'hold-left', 'hold-right', 'hold-top', 'push-forward', 'side-by-side']
        .map(function (pose) { return { pose: pose }; });
    }

    aiGridShow(tasks);
    state.aiRun = { running: true, done: 0, total: tasks.length, failed: [], error: '' };
    keepAwake(true);
    renderPreview();
    showProgress('AI 生成中 0/' + tasks.length);
    aiAbort = { stop: false, controllers: [] };
    var finished = 0;
    var cachedHits = 0;
    setStatus('AI 重画中：0/' + tasks.length + '（会消耗 API 额度）…');

    var parallel = Math.max(1, Math.min(4, Number(SET.prefs.aiConcurrency || 1)));
    return runLimited(tasks, parallel, function (task, idx) {
      if (aiAbort && aiAbort.stop) return Promise.reject(new Error('已取消'));
      aiCellUpdate(task.id || task.pose, 'running');
      // 离线重放：window.__AI_LOCAL__ = [url...] 时跳过 API，用已生成的图调合成
      var localUrls = (typeof window !== 'undefined' && window.__AI_LOCAL__) ? window.__AI_LOCAL__ : null;
      if (localUrls && localUrls.length) {
        var localUrl = localUrls[idx % localUrls.length];
        return fetch(localUrl).then(function (r) { return r.blob(); }).then(function (blob) {
          return new Promise(function (res, rej) {
            var fr = new FileReader();
            fr.onload = function () { res(String(fr.result)); };
            fr.onerror = function () { rej(new Error('读取失败')); };
            fr.readAsDataURL(blob);
          });
        }).then(function (dataUrl) {
          return dataUrlToPixmap(dataUrl, 512);
        }).then(function (pix) {
          return matteCharacter(pix);
        }).then(function (pix) {
          finished++;
          setStatus('离线重放：' + finished + '/' + tasks.length);
          return pix;
        });
      }
      return fetch(base + '/api/pose', {
        method: 'POST',
        headers: gatewayHeaders(),
        body: JSON.stringify({ image: image, pose: task.pose, hint: task.hint }),
        signal: (function () { try { var ac = new AbortController(); if (aiAbort) aiAbort.controllers.push(ac); return ac.signal; } catch (e) { return undefined; } })()
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
          return j;
        });
      }).then(function (j) {
        if (j.cached) cachedHits++;
        var first = (j.images || [])[0];
        if (!first) throw new Error('网关没返回图片');
        return dataUrlToPixmap(first.dataUrl, 512).then(function (pix) {
          if (!pix) throw new Error('图片解码失败');
          return matteCharacter(pix);
        });
      }).then(function (pix) {
        finished++;
        if (state.aiRun) { state.aiRun.done = finished; renderPreview(); }
        aiCellUpdate(task.id || task.pose, 'done', thumbFromPixmap(pix));
        setStatus('AI 重画中：' + finished + '/' + tasks.length + (task.id ? '：' + ((S.byId(task.id) || {}).label || task.id) : '：' + task.pose));
        return pix;
      });
    }).then(function (results) {
      var applied = 0;
      var failed = [];

      results.forEach(function (r, i) {
if (r && r.error && tasks[i] && tasks[i].id) {
          var msg = String((r.error && r.error.message) || r.error);
          if (msg.indexOf('已取消') < 0 && (r.error.name || '') !== 'AbortError') {
            if (state.aiRun) state.aiRun.error = msg;
            pushMessage('agent', ((S.byId(tasks[i].id) || {}).label || tasks[i].id) + ' 失败：' + msg.slice(0, 140));
          }
        }
      });

      if (perSlot) {
        tasks.forEach(function (task, i) {
          var def = S.byId(task.id);
          var res = results[i];
          if (!res || res.error || !res.w || res.w === undefined) {
            failed.push(def.id);
            return;
          }
          var slot = state.slots[def.id];
          var built = buildTemplateSlotFromCharacter(res, def.id);
          slot.assetId = asset.id;
          slot.frames = [asset.id];
          slot.style = JSON.parse(JSON.stringify(src.style));
          slot.preset = src.preset;
          slot.cache.clear();
          slot.template = built;
          slot.hotspotManual = false;
          slot.fps = src.fps;
          applyMaster(slot);
          applied++;
        });
      } else {
        var byPose = {};
        tasks.forEach(function (t, i) { if (results[i] && !results[i].error) byPose[t.pose] = results[i]; });
        var fallback = byPose['hold-front'] || byPose[Object.keys(byPose)[0]];
        if (!fallback) {
          state.aiRun = { running: false, done: 0, total: tasks.length, failed: S.ORDER.slice(),
            error: (state.aiRun && state.aiRun.error) || '' };
          state.aiFailed = S.ORDER.slice();
          keepAwake(false);
          aiGridFinish();
          updateAiRetryButton();
          renderPreview();
          setStatus('AI 一个姿势都没成功', true);
          if (btn) { btn.disabled = false; btn.textContent = label; }
          return;
        }
        S.SLOTS.forEach(function (def) {
          var pose = POSE_BY_SLOT[def.id] || 'hold-front';
          var pix = byPose[pose] || fallback;
          if (!pix) return;
          var slot = state.slots[def.id];
          var built = buildTemplateSlotFromCharacter(pix, def.id);
          slot.assetId = asset.id;
          slot.frames = [asset.id];
          slot.style = JSON.parse(JSON.stringify(src.style));
          slot.preset = src.preset;
          slot.cache.clear();
          slot.template = built;
          slot.hotspotManual = false;
          slot.fps = src.fps;
          applyMaster(slot);
          applied++;
        });
      }

      state.selected = 'Arrow';
      state.frameIndex = 0;
      applyMaster(state.slots.Arrow);
      renderSlots(); renderAssets(); renderPreview(); renderSizes(); renderControls(); renderFacts();
      var wasCancelled = !!(aiAbort && aiAbort.stop);
      aiGridFinish();
      if (aiAbort) { aiAbort.stop = true; aiAbort = null; }
      state.aiFailed = wasCancelled ? [] : failed.slice();
      state.aiRun = { running: false, done: applied, total: tasks.length, failed: state.aiFailed.slice(),
        error: (state.aiRun && state.aiRun.error) || '' };
      keepAwake(false);
      renderPreview();
      saveGeneration(imageHash(asset.pixmap));
      updateAiRetryButton();
      if (wasCancelled) {
        setStatus('已取消：已完成 ' + applied + '/' + S.ORDER.length + ' 个（已完成的保留，未开始的不计费）');
        pushMessage('agent', '已取消生成，已完成的 ' + applied + ' 个光标保留。');
      } else {
        setStatus('AI 重画完成：' + applied + '/' + S.ORDER.length + ' 个光标' +
          (cachedHits ? '（' + cachedHits + ' 张命中缓存，未计费）' : '') +
          (failed.length ? '，失败：' + failed.map(function (id) { return (S.byId(id) || {}).label || id; }).join('、') + '（可点「只重跑失败」）' : ' · 直接导出整套主题'));
        pushMessage('agent', 'AI 换姿势完成：' + applied + ' 个槽位。不满意可以再点一次重抽。');
      }
      if (btn) { btn.disabled = false; btn.textContent = label; }

      var skipExport = (typeof window !== 'undefined' && window.__AI_NO_AUTOEXPORT__);
      if (!skipExport && applied && !failed.length && !wasCancelled && (!SET.prefs || SET.prefs.autoExport !== false)) {
        setTimeout(function () { exportTheme(); }, 700);
      }
    }).catch(function (e) {
      state.aiRun = { running: false, done: 0, total: tasks.length, failed: taskIds.slice(), error: e.message };
      keepAwake(false);
      renderPreview();
      setStatus('AI 换姿势失败：' + e.message, true);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    });
  }
  function exportTheme() {
    var ids = S.ORDER.filter(function (id) { return state.slots[id].frames.length; });
    if (!ids.length) { setStatus('还没有绑定任何槽位', true); D.toast('先放一张图'); return Promise.resolve(); }

    setStatus('正在打包 ' + ids.length + ' 个光标…');
    var items = ids.map(function (id) {
      var slot = state.slots[id];
      return {
        id: id,
        frames: frameMasters(slot),
        hotspot: exportHotspot(slot),
        fps: slot.fps
      };
    }).filter(function (it) { return it.frames.length > 0; });

    if (!items.length) { setStatus('槽位里没有可用素材', true); return Promise.resolve(); }

    setStatus('正在生成总览图与母版…');
    return buildThemeExtras(items.map(function (it) { return it.id; })).then(function (extras) {
      return TH.buildThemeZip(state.themeName, items, { encodePng: DRAW.encodePng, extraFiles: extras });
    }).then(function (res) {
      var safe = String(state.themeName || '我的光标').replace(/[\\/:*?"<>|]/g, '_');
      D.downloadBytes(res.bytes, safe + '.zip', 'application/zip');
      setStatus('已下载主题包：' + ids.length + ' 个光标 / ' + D.formatBytes(res.bytes.length) +
        ' · 解压后双击「安装.cmd」，或右键「install.inf」→ 安装');
      D.toast('主题包已下载，解压后双击 安装.cmd');
    }).catch(function (e) {
      setStatus('打包失败：' + e.message, true);
    });
  }

  /* ------------------------------------------------------- 上传交互 */

  function wireUpload() {
    var input = D.$('#file-input');
    var drop = D.$('#drop');

    drop.addEventListener('click', function () { input.click(); });
    drop.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', function () {
      if (input.files && input.files.length) {
        addFiles(input.files).then(function () { input.value = ''; });
      }
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function () { drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove('over');
      if (e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });

    window.addEventListener('dragover', function (e) {
      e.preventDefault();
      var types = (e.dataTransfer && e.dataTransfer.types) || [];
      var hasFiles = Array.prototype.indexOf.call(types, 'Files') >= 0;
      if (hasFiles) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        drop.classList.add('over');
      }
    });
    window.addEventListener('dragleave', function (e) {
      if (!e.relatedTarget) drop.classList.remove('over');
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('over');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) addFiles(files);
    });

    window.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.files;
      if (items && items.length) {
        addFiles(items);
        D.toast('已从剪贴板粘贴 ' + items.length + ' 张图');
      }
    });
  }

  function wireChrome() {
    D.$('#theme-name').addEventListener('input', function (e) {
      state.themeName = e.target.value.trim() || '我的光标';
    });

    D.$('#btn-fill-all').addEventListener('click', fillAllSlots);
    D.$('#btn-template').addEventListener('click', applyTemplate);
    D.$('#btn-ai-pose').addEventListener('click', applyAIPoses);

    if (D.$('#btn-ai-cancel')) {
      D.$('#btn-ai-cancel').addEventListener('click', aiCancel);
    }
    if (D.$('#btn-ai-grid-close')) {
      D.$('#btn-ai-grid-close').addEventListener('click', function () { D.$('#ai-grid').hidden = true; });
    }

    if (D.$('#btn-generate-ai')) {
      D.$('#btn-generate-ai').addEventListener('click', function () {
        var run = state.aiRun;
        if (run && !run.running && run.failed.length) applyAIPoses({ only: run.failed.slice() });
        else applyAIPoses();
      });
    }

    if (D.$('#btn-generate')) {
      D.$('#btn-generate').addEventListener('click', function () {
        var a = activeAsset() || state.assets[state.assets.length - 1];
        generateAllSlots(a);
      });
    }

    if (D.$('#btn-demo')) {
      D.$('#btn-demo').addEventListener('click', function () { loadDemoCharacter(); });
    }
    if (D.$('#btn-onboard-close')) {
      D.$('#btn-onboard-close').addEventListener('click', function () {
        try { localStorage.setItem('cs.onboarded', '1'); } catch (e) { /* ignore */ }
        D.$('#onboard').hidden = true;
      });
      try {
        if (!localStorage.getItem('cs.onboarded')) D.$('#onboard').hidden = false;
      } catch (e) { /* ignore */ }
    }
    D.$('#btn-ai-retry').addEventListener('click', function () { applyAIPoses({ only: state.aiFailed.slice() }); });
    D.$('#btn-export-one').addEventListener('click', function () { exportSlot(state.selected); });
    D.$('#btn-export-zip').addEventListener('click', exportTheme);
    D.$('#btn-export-theme').addEventListener('click', exportTheme);

    D.$('#chat-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var input = D.$('#chat-input');
      var text = input.value;
      input.value = '';
      handleCommand(text);
    });

    D.$('#suggestions').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      handleCommand(chip.dataset.cmd);
    });
  }

  /* ------------------------------------------------------------ 路由 */

  function route() {
    var hash = location.hash.replace(/^#\/?/, '') || 'workbench';
    var views = ['workbench', 'settings', 'about'];
    if (views.indexOf(hash) < 0) hash = 'workbench';
    views.forEach(function (v) {
      var node = D.$('#view-' + v);
      if (node) node.hidden = v !== hash;
    });
    D.$$('#nav a').forEach(function (a) {
      a.classList.toggle('active', a.dataset.view === hash);
    });
    if (hash === 'settings') {
      SET.fillAiForm();
      SET.fillPrefsForm();
      SET.notifyCloudState();
    }
    if (hash === 'workbench') {
      renderPreview();
    }
  }

  if (typeof window !== 'undefined' && /debug=1/.test(location.search)) {
    window.__CS_DEBUG__ = {
      matteCharacter: matteCharacter,
      glyphSticker: glyphSticker,
      buildTemplateSlotFromCharacter: buildTemplateSlotFromCharacter,
      dataUrlToPixmap: dataUrlToPixmap
    };
  }

  /* ------------------------------------------------------------ 启动 */

  function buildPalette() {
    var presetBox = D.$('#presets');
    Object.keys(ST.PRESETS).forEach(function (k) {
      presetBox.appendChild(D.el('button', {
        class: 'preset', dataset: { preset: k }, text: ST.PRESETS[k].label
      }));
    });

    var colors = [
      [255, 255, 255], [26, 26, 34], [240, 161, 42], [60, 130, 235], [60, 190, 110], [230, 60, 60]
    ];
    var colorBox = D.$('#outline-colors');
    colors.forEach(function (c) {
      colorBox.appendChild(D.el('button', {
        class: 'swatch',
        dataset: { color: c.join(',') },
        style: 'background:rgb(' + c.join(',') + ')',
        title: '描边颜色 rgb(' + c.join(',') + ')'
      }));
    });
  }

  function boot(cfg) {
    if (!window.CS || !window.CS.agent) {
      document.body.innerHTML = '<p style="padding:40px">引擎没加载成功：检查 src/engine/ 下的脚本顺序。</p>';
      return;
    }
    buildPalette();
    wireUpload();
    wireChrome();

    wireControls();
    wirePreviewDrag();
    wireCloud();
    SET.wire();
    SET.applyEnvPolicies();
    SET.fillAiForm();
    SET.notifyCloudState();
    D.$('#theme-name').value = state.themeName;

    renderAssets();
    renderSlots();
    renderPreview();
    renderControls();
    renderFacts();
    startPlayLoop();
    setAgentState('待命');
    setStatus('');

    window.addEventListener('hashchange', route);
    route();
    // 读网关信息（价格/模型），按钮上才能显示「免费额度」还是「约 ¥x」
    if (location.protocol.indexOf('http') === 0) withGatewayInfo().then(function () { renderPreview(); updateAiRetryButton(); });

    // 自检入口按环境开关：生产环境关闭
    var envCfg = cfg || (window.CS.env ? window.CS.env.get() : null);
    var allowSelftest = !envCfg || !envCfg.features || envCfg.features.selftest !== false;
    if (location.search.indexOf('selftest') >= 0 && allowSelftest) runSelfTest();
  }

  /* ---------------------------------------------------------- 自检模式 */

  function synthImageFile(size, name) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#f0a12a';
    // 画一个左上尖的箭头，方便验证热点
    ctx.beginPath();
    ctx.moveTo(size * 0.18, size * 0.14);
    ctx.lineTo(size * 0.18, size * 0.74);
    ctx.lineTo(size * 0.36, size * 0.58);
    ctx.lineTo(size * 0.5, size * 0.86);
    ctx.lineTo(size * 0.6, size * 0.8);
    ctx.lineTo(size * 0.46, size * 0.54);
    ctx.lineTo(size * 0.68, size * 0.5);
    ctx.closePath();
    ctx.fill();
    return new Promise(function (resolve) {
      c.toBlob(function (blob) {
        resolve(new File([blob], name || 'selftest-sample.png', { type: 'image/png' }));
      }, 'image/png');
    });
  }

  function runSelfTest() {
    var log = [];
    var pre = document.createElement('pre');
    pre.id = 'selftest';
    pre.style.cssText = 'position:fixed;left:0;bottom:0;width:100%;max-height:40vh;overflow:auto;' +
      'background:rgba(0,0,0,.85);color:#8ef58e;font:11px/1.45 monospace;padding:10px;z-index:9999;white-space:pre-wrap';
    document.body.appendChild(pre);

    function ok(name, cond, extra) {
      log.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' | ' + extra : ''));
      pre.textContent = log.join('\n');
      document.title = log.some(function (l) { return l.indexOf('FAIL') === 0; }) ? 'SELFTEST-FAIL' : 'SELFTEST-PASS';
      return cond;
    }

    synthImageFile(320).then(function (file) {
      return addFiles([file]);
    }).then(function () {
      ok('导入素材', state.assets.length === 1, 'assets=' + state.assets.length);
      var asset = state.assets[0];
      ok('跑完流水线', !!asset.subject && !!asset.lastRun);
      ok('背景分类正确', asset.analysis.background.kind === 'solid', 'kind=' + asset.analysis.background.kind);
      var autoBound = S.ORDER.filter(function (id) { return !!state.slots[id].master; }).length;
      ok('上传后先不自动铺满（等用户点生成）', autoBound === 0, 'bound=' + autoBound);
      return generateAllSlots(asset);
    }).then(function () {
      var genBound = S.ORDER.filter(function (id) { return !!state.slots[id].master; }).length;
      ok('点「生成」后铺满 17 个槽位', genBound === 17, 'bound=' + genBound);
      var slot = state.slots.Arrow;
      ok('母版是 512', slot.master.w === 512 && slot.master.h === 512);
      ok('热点在母版范围内', slot.hotspot.x > 0 && slot.hotspot.x < 512 && slot.hotspot.y > 0 && slot.hotspot.y < 512,
        JSON.stringify(slot.hotspot));
      var stepsDone = state.steps.filter(function (s) { return s.status === 'done' || s.status === 'warn'; }).length;
      ok('六个步骤都有结论', stepsDone === 6, 'done=' + stepsDone);

      // 回归：导出的帧必须就是预览看到的那张（之前导出的是不带符号的裸角色）
      function pixSig(p) { var s = 0; for (var i = 0; i < p.data.length; i += 61) s = (s * 31 + p.data[i]) >>> 0; return s; }
      var exported = frameMasters(slot);
      ok('导出帧 = 预览图（含符号）', exported.length === 1 && pixSig(exported[0]) === pixSig(slot.master) && !!slot.template);

      // 回归：一句话改稿要真的改到画面（之前只改参数、命中旧缓存）
      var sigBefore = pixSig(slot.master);
      handleCommand('加底板');
      ok('改稿后预览真的变了，且符号还在', pixSig(slot.master) !== sigBefore && !!slot.template);
      ok('改稿后导出也跟着变', pixSig(frameMasters(slot)[0]) === pixSig(slot.master));

      // 回归：重跑抠图后不能拿到旧主体的缓存
      var sigBeforeRerun = pixSig(slot.master);
      var asset = state.assets[0];
      return runPipeline(asset, { slotId: 'Arrow', rmbg: false, tol: slot.tol }).then(function () {
        ok('关掉抠背景后预览更新', pixSig(slot.master) !== sigBeforeRerun);
        return runPipeline(asset, { slotId: 'Arrow', rmbg: true, tol: slot.tol });
      }).then(function () {
        return TH.buildEntries(slot.master, slot.hotspot, { encodePng: DRAW.encodePng });
      });
    }).then(function (bytes) {
      var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      ok('.cur 类型=2', dv.getUint16(2, true) === 2);
      ok('.cur 档位=7', dv.getUint16(4, true) === 7, 'count=' + dv.getUint16(4, true));
      ok('.cur 有 PNG 条目', (function () {
        for (var i = 0; i < 7; i++) {
          var d = 6 + 16 * i;
          var off = dv.getUint32(d + 12, true);
          if (bytes[off] === 0x89) return true;
        }
        return false;
      })());
      return TH.buildThemeZip('自检主题', [{
        id: 'Arrow', frames: [state.slots.Arrow.master], hotspot: state.slots.Arrow.hotspot, fps: 8
      }], { encodePng: DRAW.encodePng });
    }).then(function (res) {
      var names = [];
      var dv = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      var eocd = res.bytes.length - 22;
      var count = dv.getUint16(eocd + 10, true);
      var off = dv.getUint32(eocd + 16, true);
      for (var i = 0; i < count; i++) {
        var nameLen = dv.getUint16(off + 28, true);
        names.push(new TextDecoder().decode(res.bytes.subarray(off + 46, off + 46 + nameLen)));
        off += 46 + nameLen + dv.getUint16(off + 30, true) + dv.getUint16(off + 32, true);
      }
      ok('zip 含 Cursors/Arrow.cur', names.indexOf('Cursors/Arrow.cur') >= 0, names.join(','));
      ok('zip 含 install.inf', names.indexOf('install.inf') >= 0);
      ok('zip 含 install.ps1', names.indexOf('install.ps1') >= 0);

      // 改稿链路：一句话要真的能改到参数
      var w0 = state.slots.Arrow.style.outline.width;
      handleCommand('描边加粗');
      ok('改稿：描边加粗', state.slots.Arrow.style.outline.width === Math.min(12, w0 + 2),
        w0 + ' → ' + state.slots.Arrow.style.outline.width);

      handleCommand('换成像素风');
      ok('改稿：换成像素风', state.slots.Arrow.style.pixel === 8 && state.slots.Arrow.preset === 'pixel',
        'pixel=' + state.slots.Arrow.style.pixel + ' preset=' + state.slots.Arrow.preset);

      var f0 = state.slots.Arrow.style.fill;
      handleCommand('主体大一点');
      ok('改稿：主体大一点', state.slots.Arrow.style.fill > f0,
        f0.toFixed(2) + ' → ' + state.slots.Arrow.style.fill.toFixed(2));

      var before = state.slots.Arrow.style.outline.on;
      handleCommand('去掉描边');
      ok('改稿：去掉描边', state.slots.Arrow.style.outline.on === false, 'before=' + before);

      // ---------- 多素材动画帧 ----------
      var firstAssetId = state.assets[0].id;
      return synthImageFile(240).then(function (f2) {
        return addFiles([f2]);
      }).then(function () {
        ok('第二张素材导入', state.assets.length === 2, 'assets=' + state.assets.length);
        // 手动模式下：先把第二张绑到 Arrow，方便验证多帧
        var a2 = state.assets[state.assets.length - 1];
        var arrowSlot = state.slots.Arrow;
        arrowSlot.assetId = a2.id;
        arrowSlot.frames = [a2.id];
        arrowSlot.style = JSON.parse(JSON.stringify(a2.lastRun.style));
        arrowSlot.preset = a2.lastRun.preset;
        arrowSlot.cache.clear();
        applyMaster(arrowSlot);

        selectSlot('Arrow');
        var framesBefore = state.slots.Arrow.frames.length;
        addFrameFromAsset(firstAssetId);
        ok('多素材加帧', state.slots.Arrow.frames.length === framesBefore + 1,
          framesBefore + ' → ' + state.slots.Arrow.frames.length);

        var v0 = frameView(state.slots.Arrow, 0);
        var v1 = frameView(state.slots.Arrow, 1);
        ok('两帧确实来自不同素材（诊断 ' + JSON.stringify({assets: state.assets.map(function(a){return a.id}), frames: state.slots.Arrow.frames.slice()}) + '）', v0.asset.id !== v1.asset.id,
          v0.asset.name + ' / ' + v1.asset.name);
        ok('每帧有各自的母版与热点', v0.pixmap !== v1.pixmap && v1.hotspot.x >= 0 && v1.hotspot.x < 512,
          'hotspot1=' + v1.hotspot.x + ',' + v1.hotspot.y);

        var firstIdBefore = state.slots.Arrow.frames[0];
        moveFrame(1, -1);
        ok('帧可以换序', state.slots.Arrow.frames[0] !== firstIdBefore,
          'now first=' + state.slots.Arrow.frames[0]);

        // 打一个真 .ani：两帧、各 5 档
        var hs = exportHotspot(state.slots.Arrow);
        var jobs = state.slots.Arrow.frames.map(function (aid) {
          var m = masterFor(state.slots.Arrow, assetById(aid));
          return TH.buildEntries(m.pixmap, hs, {
            sizes: TH.SIZES_ANIM, pngFrom: TH.PNG_FROM_ANIM, encodePng: DRAW.encodePng
          });
        });
        return Promise.all(jobs).then(function (curs) {
          var ani = TH.buildAni(curs, { fps: 8, name: 'selftest' });
          var nFrames = -1;
          var adv = new DataView(ani.buffer, ani.byteOffset, ani.byteLength);
          var pos = 12;
          while (pos + 8 <= ani.length) {
            var id = String.fromCharCode(ani[pos], ani[pos + 1], ani[pos + 2], ani[pos + 3]);
            var sz = adv.getUint32(pos + 4, true);
            if (id === 'anih') { nFrames = adv.getUint32(pos + 12, true); break; }
            pos += 8 + sz + (sz & 1);
          }
          ok('.ani 打包 2 帧', nFrames === 2, 'nFrames=' + nFrames);
          ok('.ani 体积可控', ani.length < 1024 * 1024, (ani.length / 1024).toFixed(1) + ' KB');

          var beforeLen = state.slots.Arrow.frames.length;
          removeFrame(0);
          ok('帧可以删除', state.slots.Arrow.frames.length === beforeLen - 1,
            beforeLen + ' → ' + state.slots.Arrow.frames.length);
          ok('删帧后仍能出图', !!state.slots.Arrow.master);

          // 走真实按钮，验证事件确实接上了（之前就是这里断的）
          D.$('#btn-fill-all').click();
          var filled = S.ORDER.filter(function (id) { return !!state.slots[id].master; });
          ok('按钮「铺满 17 个槽位」生效', filled.length === 17, 'bound=' + filled.length);
          var badHotspot = S.ORDER.filter(function (id) {
            var hs = state.slots[id].hotspot;
            return !hs || hs.x < 0 || hs.x >= 512 || hs.y < 0 || hs.y >= 512;
          });
          ok('每个槽位的热点都在合法范围', badHotspot.length === 0, badHotspot.join(','));

          // 模板合成：角色 + 符号
          D.$('#btn-template').click();
          var tplCount = S.ORDER.filter(function (id) { return !!state.slots[id].template; }).length;
          ok('按钮「用模板合成」生成 17 个', tplCount === 17, 'tpl=' + tplCount);
          var tArrow = state.slots.Arrow.template;
          var plainArrow = masterFor(state.slots.Arrow, assetById(state.slots.Arrow.assetId));
          ok('模板图与普通渲染不同', !!(tArrow && plainArrow && tArrow.pixmap !== plainArrow.pixmap));
          ok('模板热点落在画布内',
            !!tArrow && tArrow.hotspot.x >= 0 && tArrow.hotspot.x < 512 &&
            tArrow.hotspot.y >= 0 && tArrow.hotspot.y < 512,
            'hotspot=' + (tArrow ? tArrow.hotspot.x + ',' + tArrow.hotspot.y : '(空)'));

          // 导出配套产物：1024 母版 / 总览 / manifest / 映射表
          return buildThemeExtras(S.ORDER.slice()).then(function (extras) {
            var names = extras.map(function (e) { return e.name; });
            var masterCount = names.filter(function (n) { return n.indexOf('masters/') === 0; }).length;
            ok('导出含 17 张 1024 母版', masterCount === 17, 'masters=' + masterCount);
            ok('导出含总览 / manifest / 映射表',
              names.indexOf('总览.png') >= 0 && names.indexOf('manifest.json') >= 0 &&
              names.indexOf('状态映射表.csv') >= 0, names.filter(function (n) { return n.indexOf('masters/') !== 0; }).join(','));

            // 文件名映射：link_select.png 只该绑到「链接选择」，不能覆盖别的槽位
            var arrowBefore = state.slots.Arrow.frames[0];
            return synthImageFile(200, 'link_select.png').then(function (f3) {
              return addFiles([f3]);
            }).then(function () {
              var hand = state.slots.Hand;
              var handAsset = hand.frames.length ? assetById(hand.frames[0]) : null;
              ok('文件名自动归位到「链接选择」', !!handAsset && handAsset.name === 'link_select.png',
                'hand=' + (handAsset ? handAsset.name : '(空)'));
              ok('自动归位不覆盖其他槽位', state.slots.Arrow.frames[0] === arrowBefore,
                'arrow frames[0]=' + state.slots.Arrow.frames[0]);

              var fails = log.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
              log.push('----');
              log.push(fails ? '共 ' + fails + ' 项失败' : '全部通过');
              pre.textContent = log.join('\n');
            });
          });
        });
      });
    }).catch(function (e) {
      log.push('FAIL 异常: ' + (e && e.stack || e));
      pre.textContent = log.join('\n');
      document.title = 'SELFTEST-FAIL';
    });
  }

  /* ------------------------------------------------------------ 导出接口 */

  window.CS_UI.app = {
    state: state,
    addFiles: addFiles,
    runPipeline: runPipeline,
    handleCommand: handleCommand,
    exportTheme: exportTheme,
    exportSlot: exportSlot,
    selectSlot: selectSlot,
    S: S,
    TH: TH,
    DRAW: DRAW
  };

  function start() {
    var ready = (window.CS && window.CS.env) ? window.CS.env.load() : Promise.resolve(null);
    ready.then(function (cfg) { boot(cfg); }).catch(function () { boot(null); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
