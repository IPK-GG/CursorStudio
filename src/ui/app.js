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
      hotspotMode: def ? def.kind : 'center',
      hotspotManual: false,
      hotspot: null,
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

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);
    });
    if (!files.length) { D.toast('这里只收图片文件'); return Promise.resolve(); }

    var chain = Promise.resolve();
    files.forEach(function (file) {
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
          return runPipeline(asset).then(function () { return asset; });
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
      asset.lastRun = result;
      state.lastRun = result;
      state.running = false;

      var targets = o.slotId ? [o.slotId] : (SET.prefs.autobind ? S.ESSENTIAL : [state.selected]);
      targets.forEach(function (id) {
        var slot = state.slots[id];
        slot.assetId = asset.id;
        slot.frames = [asset.id];
        slot.style = clone(result.style);
        slot.preset = result.preset;
        slot.hotspotMode = o.hotspotMode || S.byId(id).kind;
        slot.hotspotManual = false;
        applyMaster(slot, asset);
      });
      if (targets.indexOf(state.selected) < 0) state.selected = targets[0];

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

  function hotspotFor(asset, slot, meta) {
    var sub = asset.subject;
    var sw = sub.pixmap.w, sh = sub.pixmap.h;
    // u/v 是相对主体包围盒（也就是 ST.render 用来裁切的那个框）的比例，
    // 所以直接映射到 meta.dx/dw 上，不能再加一次 box.x 的偏移。
    var hs = HS.autoHotspot(sub.mask, sw, sh, slot.hotspotMode, 96);
    return {
      x: Math.round(meta.dx + hs.u * meta.dw),
      y: Math.round(meta.dy + hs.v * meta.dh),
      u: hs.u, v: hs.v
    };
  }

  function applyMaster(slot, asset) {
    if (!asset || !asset.subject) {
      slot.master = null; slot.meta = null; slot.hotspot = null; slot.thumb = null;
      return;
    }
    var out = ST.render(asset.subject, slot.style, { master: MASTER });
    slot.master = out.pixmap;
    slot.meta = out.meta;
    if (!slot.hotspotManual) slot.hotspot = hotspotFor(asset, slot, out.meta);
    slot.thumb = P.resize(out.pixmap, 34, 34);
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
        view.appendChild(D.el('div', {
          style: 'width:22px;height:22px;border-radius:6px;border:1.5px dashed #d3ccbe'
        }));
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

  function renderPreview() {
    var slot = selectedSlot();
    var cv = D.$('#preview');
    var empty = D.$('#empty-stage');
    var has = !!slot.master;
    if (empty) empty.hidden = has;
    if (cv) cv.hidden = !has;
    if (has) DRAW.paintPreview(cv, slot.master, slot.hotspot, { size: cv.clientWidth || 360 });

    D.$('#stage-title').textContent = S.byId(state.selected).label + ' · ' + state.selected;
    var asset = activeAsset();
    var sub = [];
    if (asset) sub.push(asset.name);
    sub.push(slot.frames.length > 1 ? slot.frames.length + ' 帧动画' : '静态光标');
    if (slot.master) sub.push('32–256 七档' + (slot.frames.length > 1 ? '／动画五档' : ''));
    D.$('#stage-sub').textContent = sub.join(' · ');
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
      slot.hotspotManual = false;
      slot.hotspotMode = S.byId(slotId).kind;
      applyMaster(slot, asset);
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
      if (slot.assetId === id) {
        slot.assetId = null; slot.frames = []; slot.master = null; slot.thumb = null; slot.hotspot = null;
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

  /* -------------------------------------------------------- 控制面板 */

  function updateSelectedStyle(mutator) {
    var slot = selectedSlot();
    if (!slot.assetId) { D.toast('先给这个槽位绑定一张图'); return; }
    mutator(slot.style);
    slot.preset = null;
    var asset = activeAsset();
    applyMaster(slot, asset);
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
      applyMaster(slot, activeAsset());
      renderPreview();
      renderControls();
    });

    D.$('#btn-hotspot-center').addEventListener('click', function () {
      var slot = selectedSlot();
      slot.hotspotMode = 'center';
      slot.hotspotManual = false;
      applyMaster(slot, activeAsset());
      renderPreview();
      renderControls();
    });

    D.$('#btn-clear-slot').addEventListener('click', function () {
      var slot = selectedSlot();
      slot.assetId = null; slot.frames = []; slot.master = null; slot.thumb = null;
      slot.hotspot = null; slot.style = ST.preset('flat');
      renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
      D.toast('已清空「' + S.byId(state.selected).label + '」');
    });

    D.$('#btn-add-frame').addEventListener('click', function () {
      var slot = selectedSlot();
      if (!slot.assetId) { D.toast('先绑一张图'); return; }
      slot.frames.push(slot.assetId);
      renderControls(); renderSlots();
      D.toast('已加入第 ' + slot.frames.length + ' 帧（导出为 .ani）');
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

    function setFromEvent(e) {
      var slot = selectedSlot();
      if (!slot.master) return;
      var rect = cv.getBoundingClientRect();
      var x = (e.clientX - rect.left) / rect.width * MASTER;
      var y = (e.clientY - rect.top) / rect.height * MASTER;
      slot.hotspot = {
        x: Math.round(Math.max(0, Math.min(MASTER - 1, x))),
        y: Math.round(Math.max(0, Math.min(MASTER - 1, y)))
      };
      slot.hotspotManual = true;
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
        var asset = assetById(slot.assetId);
        if (asset && asset.subject) applyMaster(slot, asset);
      }
      special.forEach(function (op) {
        if (op.type === 'hotspot') {
          slot.hotspotMode = op.params.mode;
          slot.hotspotManual = false;
          var a2 = assetById(slot.assetId);
          if (a2 && a2.subject) applyMaster(slot, a2);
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
      if (!cfg.gatewayUrl && (!cfg.enabled || !cfg.apiKey)) { D.toast('先在设置里填 API key'); return; }

      btn.disabled = true;
      btn.textContent = '请求中…';
      pushMessage('agent', '正在问云端模型（会产生一次调用费用）…');

      AI.analyzeImage(asset.pixmap, cfg, DRAW.toDataUrl).then(function (res) {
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
        var a = assetById(slot.assetId);
        if (a && a.subject) {
          applyMaster(slot, a);
          if (res.hotspot) {
            var meta = slot.meta;
            slot.hotspot = {
              x: Math.round(meta.dx + res.hotspot.u * meta.dw),
              y: Math.round(meta.dy + res.hotspot.v * meta.dh)
            };
            slot.hotspotManual = true;
          }
        }
        renderSlots(); renderPreview(); renderSizes(); renderControls(); renderFacts();
        pushMessage('agent', '云端建议：' + (res.notes || '已套用它的风格判断') +
          '（耗时 ' + (res.elapsedMs / 1000).toFixed(1) + 's）');
        D.toast('已套用云端建议');
      });
    });
  }

  /* ------------------------------------------------------------ 导出 */

  function frameMasters(slot) {
    return slot.frames.map(function (aid) {
      var asset = assetById(aid);
      if (!asset || !asset.subject) return null;
      return ST.render(asset.subject, slot.style, { master: MASTER }).pixmap;
    }).filter(Boolean);
  }

  function exportSlot(id) {
    var slot = state.slots[id];
    if (!slot.frames.length) { setStatus('这个槽位还没有绑定图片', true); return Promise.resolve(); }
    setStatus('正在生成 ' + id + '…');
    var masters = frameMasters(slot);
    var hotspot = slot.hotspot || { x: MASTER / 2, y: MASTER / 2 };

    if (masters.length <= 1) {
      return TH.buildEntries(masters[0], hotspot, { encodePng: DRAW.encodePng }).then(function (bytes) {
        D.downloadBytes(bytes, id + '.cur', 'application/octet-stream');
        setStatus('已下载 ' + id + '.cur（' + D.formatBytes(bytes.length) + '）');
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

  function exportTheme() {
    var ids = S.ORDER.filter(function (id) { return state.slots[id].frames.length; });
    if (!ids.length) { setStatus('还没有绑定任何槽位', true); D.toast('先放一张图'); return Promise.resolve(); }

    setStatus('正在打包 ' + ids.length + ' 个光标…');
    var items = ids.map(function (id) {
      var slot = state.slots[id];
      return {
        id: id,
        frames: frameMasters(slot),
        hotspot: slot.hotspot || { x: MASTER / 2, y: MASTER / 2 },
        fps: slot.fps
      };
    }).filter(function (it) { return it.frames.length > 0; });

    if (!items.length) { setStatus('槽位里没有可用素材', true); return Promise.resolve(); }

    return TH.buildThemeZip(state.themeName, items, { encodePng: DRAW.encodePng }).then(function (res) {
      var safe = String(state.themeName || '我的光标').replace(/[\\/:*?"<>|]/g, '_');
      D.downloadBytes(res.bytes, safe + '.zip', 'application/zip');
      setStatus('已下载 ' + ids.length + ' 个光标的主题包（' + D.formatBytes(res.bytes.length) + '）');
      D.toast('主题打包完成');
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
      if (e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });

    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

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
    setAgentState('待命');
    setStatus('');

    window.addEventListener('hashchange', route);
    route();

    // 自检入口按环境开关：生产环境关闭
    var envCfg = cfg || (window.CS.env ? window.CS.env.get() : null);
    var allowSelftest = !envCfg || !envCfg.features || envCfg.features.selftest !== false;
    if (location.search.indexOf('selftest') >= 0 && allowSelftest) runSelfTest();
  }

  /* ---------------------------------------------------------- 自检模式 */

  function synthImageFile(size) {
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
        resolve(new File([blob], 'selftest-arrow.png', { type: 'image/png' }));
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
      ok('自动绑定常用槽位', S.ESSENTIAL.every(function (id) { return state.slots[id].master; }),
        S.ESSENTIAL.join(','));
      var slot = state.slots.Arrow;
      ok('母版是 512', slot.master.w === 512 && slot.master.h === 512);
      ok('热点在母版范围内', slot.hotspot.x > 0 && slot.hotspot.x < 512 && slot.hotspot.y > 0 && slot.hotspot.y < 512,
        JSON.stringify(slot.hotspot));
      var stepsDone = state.steps.filter(function (s) { return s.status === 'done' || s.status === 'warn'; }).length;
      ok('六个步骤都有结论', stepsDone === 6, 'done=' + stepsDone);
      return TH.buildEntries(slot.master, slot.hotspot, { encodePng: DRAW.encodePng });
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

      var fails = log.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
      log.push('----');
      log.push(fails ? '共 ' + fails + ' 项失败' : '全部通过');
      pre.textContent = log.join('\n');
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
