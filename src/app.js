/* Cursor Studio —— 图片 → Windows 光标，纯前端 */
(function () {
  'use strict';

  var F = window.CurFormat;

  /* ------------------------------------------------------------- 常量 */

  var SLOTS = [
    { id: 'Arrow',       label: '正常选择', file: 'Arrow.cur',       kind: 'arrow'  },
    { id: 'Help',        label: '帮助选择', file: 'Help.cur',        kind: 'arrow'  },
    { id: 'AppStarting', label: '后台运行', file: 'AppStarting.ani', kind: 'arrow'  },
    { id: 'Wait',        label: '忙碌',     file: 'Wait.ani',        kind: 'center' },
    { id: 'Crosshair',   label: '精确选择', file: 'Crosshair.cur',   kind: 'center' },
    { id: 'IBeam',       label: '文本选择', file: 'IBeam.cur',       kind: 'center' },
    { id: 'NWPen',       label: '手写',     file: 'NWPen.cur',       kind: 'arrow'  },
    { id: 'No',          label: '不可用',   file: 'No.cur',          kind: 'center' },
    { id: 'SizeNS',      label: '垂直调整', file: 'SizeNS.cur',      kind: 'center' },
    { id: 'SizeWE',      label: '水平调整', file: 'SizeWE.cur',      kind: 'center' },
    { id: 'SizeNWSE',    label: '对角调整 ↖↘', file: 'SizeNWSE.cur', kind: 'center' },
    { id: 'SizeNESW',    label: '对角调整 ↗↙', file: 'SizeNESW.cur', kind: 'center' },
    { id: 'SizeAll',     label: '移动',     file: 'SizeAll.cur',     kind: 'center' },
    { id: 'UpArrow',     label: '候选',     file: 'UpArrow.cur',     kind: 'arrow'  },
    { id: 'Hand',        label: '链接选择', file: 'Hand.cur',        kind: 'hand'   },
    { id: 'Pin',         label: '位置选择', file: 'Pin.cur',         kind: 'center' },
    { id: 'Person',      label: '人员选择', file: 'Person.cur',      kind: 'center' }
  ];

  var SLOT_ORDER = SLOTS.map(function (s) { return s.id; });

  // 静态光标 7 档；≥128 用 PNG 压缩条目
  var CUR_SIZES = [32, 48, 64, 96, 128, 192, 256];
  var CUR_PNG_FROM = 128;
  // 动画帧 5 档；≥96 用 PNG。DIB 帧一旦超过 ~132 KB，user32 会拒绝载入整个 .ani
  var ANI_SIZES = [32, 48, 64, 96, 128];
  var ANI_PNG_FROM = 96;

  var MASTER = 512;      // 合成母版边长
  var MAX_SRC = 1024;    // 原图先缩到这个尺寸以内再处理

  var SIZE_PREVIEW = [16, 32, 48, 64];

  /* ------------------------------------------------------------- 状态 */

  var state = {
    assets: [],
    slots: {},
    selected: 'Arrow',
    picked: null,
    frameIndex: 0,
    playing: true,
    schemeName: '我的光标',
    seq: 0
  };

  SLOT_ORDER.forEach(function (id) {
    state.slots[id] = { frames: [], u: 0.5, v: 0.5, fill: 0.75, rmbg: true, tol: 30, fps: 8 };
  });

  var $ = function (sel) { return document.querySelector(sel); };
  var procCache = new Map();

  function slotDef(id) {
    for (var i = 0; i < SLOTS.length; i++) if (SLOTS[i].id === id) return SLOTS[i];
    return null;
  }
  function getAsset(id) {
    for (var i = 0; i < state.assets.length; i++) if (state.assets[i].id === id) return state.assets[i];
    return null;
  }
  function curSlot() { return state.slots[state.selected]; }
  function curFrameAsset() {
    var s = curSlot();
    if (!s.frames.length) return null;
    return getAsset(s.frames[Math.min(state.frameIndex, s.frames.length - 1)]);
  }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  function setStatus(msg, isErr) {
    var el = $('#status');
    el.textContent = msg || '';
    el.className = 'status' + (isErr ? ' err' : '');
  }

  /* --------------------------------------------------- 图片载入 / 处理 */

  function loadImageFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function (e) { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  function drawBase(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var scale = Math.min(1, MAX_SRC / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cw, ch);
    return c;
  }

  function hasAlphaChannel(canvas) {
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (var i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) return true;
    return false;
  }

  function alphaBox(canvas) {
    var w = canvas.width, h = canvas.height;
    var d = canvas.getContext('2d', { willReadFrequently: true })
                .getImageData(0, 0, w, h).data;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return { x: 0, y: 0, w: w, h: h };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  /**
   * 从四边洪泛填充抠背景。
   * 关键点：只抠「和图像边缘连通」的底色 —— 角色肚子上的白、眼睛里的白不会被误伤。
   * 再做一次 3×3 模糊羽化，并用反混合消掉白边。
   */
  function removeBackground(id, tol) {
    var w = id.width, h = id.height, d = id.data, i, x, y;
    var corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
    var br = 0, bg = 0, bb = 0;
    for (i = 0; i < 4; i++) {
      var ci = (corners[i][1] * w + corners[i][0]) * 4;
      br += d[ci]; bg += d[ci + 1]; bb += d[ci + 2];
    }
    br /= 4; bg /= 4; bb /= 4;

    var mask = new Uint8Array(w * h);
    var queue = new Int32Array(w * h);
    var qt = 0;

    function matches(idx) {
      var p = idx * 4;
      if (d[p + 3] < 8) return true;
      return Math.abs(d[p] - br) <= tol &&
             Math.abs(d[p + 1] - bg) <= tol &&
             Math.abs(d[p + 2] - bb) <= tol;
    }
    function push(idx) {
      if (!mask[idx] && matches(idx)) { mask[idx] = 1; queue[qt++] = idx; }
    }

    for (x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }

    var qh = 0;
    while (qh < qt) {
      var idx = queue[qh++];
      x = idx % w; y = (idx / w) | 0;
      if (x > 0) push(idx - 1);
      if (x < w - 1) push(idx + 1);
      if (y > 0) push(idx - w);
      if (y < h - 1) push(idx + w);
    }

    // 羽化
    var soft = new Float32Array(w * h);
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var sum = 0, n = 0;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += mask[yy * w + xx]; n++;
          }
        }
        soft[y * w + x] = sum / n;
      }
    }

    for (i = 0; i < w * h; i++) {
      var m = soft[i];
      if (m <= 0) continue;
      var q = i * 4;
      var a = d[q + 3] / 255;
      if (m < 0.98) {
        var inv = 1 - m;
        d[q] = clamp255((d[q] - br * m) / inv);
        d[q + 1] = clamp255((d[q + 1] - bg * m) / inv);
        d[q + 2] = clamp255((d[q + 2] - bb * m) / inv);
      }
      d[q + 3] = Math.round(a * (1 - m) * 255);
    }
  }

  /** 处理后的画布 + 内容包围盒（带缓存） */
  function processed(asset, rmbg, tol) {
    var key = asset.id + '|' + (rmbg ? 1 : 0) + '|' + tol;
    var hit = procCache.get(key);
    if (hit) return hit;

    var c = document.createElement('canvas');
    c.width = asset.base.width; c.height = asset.base.height;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(asset.base, 0, 0);

    if (rmbg) {
      var id = ctx.getImageData(0, 0, c.width, c.height);
      removeBackground(id, tol);
      ctx.putImageData(id, 0, 0);
    }

    var box = alphaBox(c);
    var out = { canvas: c, x: box.x, y: box.y, w: box.w, h: box.h, key: key };
    // 只留最近 12 个，避免大图把内存吃光
    if (procCache.size > 12) procCache.delete(procCache.keys().next().value);
    procCache.set(key, out);
    return out;
  }

  /** 把处理后的图形贴到 512×512 母版中央 */
  function composeMaster(asset, slot) {
    var p = processed(asset, slot.rmbg, slot.tol);
    var c = document.createElement('canvas');
    c.width = c.height = MASTER;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    var fit = Math.max(p.w, p.h);
    var scale = (MASTER * slot.fill) / fit;
    var dw = Math.max(1, Math.round(p.w * scale));
    var dh = Math.max(1, Math.round(p.h * scale));
    var dx = Math.round((MASTER - dw) / 2);
    var dy = Math.round((MASTER - dh) / 2);
    ctx.drawImage(p.canvas, p.x, p.y, p.w, p.h, dx, dy, dw, dh);

    return { canvas: c, dx: dx, dy: dy, dw: dw, dh: dh, M: MASTER, proc: p };
  }

  /** 逐级减半的高质量缩小 */
  function resizeCanvas(src, size) {
    var cur = src, w = src.width;
    while (w > size * 2) {
      var half = document.createElement('canvas');
      half.width = half.height = Math.max(1, w >> 1);
      half.getContext('2d').drawImage(cur, 0, 0, half.width, half.height);
      cur = half; w = half.width;
    }
    var out = document.createElement('canvas');
    out.width = out.height = size;
    var ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, size, size);
    return out;
  }

  function hotspotPx(master, slot, size) {
    var k = size / master.M;
    return {
      x: Math.round((master.dx + slot.u * master.dw) * k),
      y: Math.round((master.dy + slot.v * master.dh) * k)
    };
  }

  /** 默认热点：箭头类找最靠左上的不透明像素，手型找指尖，其余居中 */
  function autoHotspot(asset, slot, kind) {
    if (kind === 'center') return { u: 0.5, v: 0.5 };
    var p = processed(asset, slot.rmbg, slot.tol);
    var d = p.canvas.getContext('2d', { willReadFrequently: true })
                 .getImageData(p.x, p.y, p.w, p.h).data;
    var best = null, bestScore = Infinity;
    for (var y = 0; y < p.h; y++) {
      for (var x = 0; x < p.w; x++) {
        if (d[(y * p.w + x) * 4 + 3] < 40) continue;
        var score = kind === 'hand' ? y * 1000 + x : x + y;
        if (score < bestScore) { bestScore = score; best = { x: x, y: y }; }
      }
    }
    if (!best) return { u: 0.5, v: 0.5 };
    return { u: (best.x + 0.5) / p.w, v: (best.y + 0.5) / p.h };
  }

  /* ------------------------------------------------------------ 渲染 */

  function drawSlotThumb(canvas, asset, slot) {
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!asset) return;
    var master = composeMaster(asset, slot);
    var small = resizeCanvas(master.canvas, canvas.width);
    ctx.drawImage(small, 0, 0);
  }

  function renderAssets() {
    var box = $('#assets');
    box.innerHTML = '';
    state.assets.forEach(function (a) {
      var d = document.createElement('div');
      d.className = 'asset' + (state.picked === a.id ? ' picked' : '');
      d.draggable = true;
      d.dataset.id = a.id;
      d.title = a.name;

      var img = document.createElement('img');
      img.src = a.thumbUrl;
      img.alt = a.name;
      d.appendChild(img);

      var x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.title = '移除素材';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        removeAsset(a.id);
      });
      d.appendChild(x);

      d.addEventListener('click', function () {
        state.picked = state.picked === a.id ? null : a.id;
        renderAssets();
        setStatus(state.picked ? '已拿起素材，点一个槽位贴上去' : '');
      });

      d.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/plain', a.id);
        e.dataTransfer.effectAllowed = 'copy';
      });

      box.appendChild(d);
    });
    $('#asset-count').textContent = String(state.assets.length);
  }

  function renderSlots() {
    var box = $('#slots');
    box.innerHTML = '';
    var bound = 0;

    SLOTS.forEach(function (def) {
      var slot = state.slots[def.id];
      var has = slot.frames.length > 0;
      if (has) bound++;

      var card = document.createElement('div');
      card.className = 'slot' + (state.selected === def.id ? ' active' : '') + (has ? '' : ' empty');
      card.dataset.id = def.id;

      var thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (has) {
        var cv = document.createElement('canvas');
        cv.width = cv.height = 32;
        drawSlotThumb(cv, getAsset(slot.frames[0]), slot);
        thumb.appendChild(cv);
      } else {
        var none = document.createElement('div');
        none.className = 'none';
        thumb.appendChild(none);
      }
      card.appendChild(thumb);

      var nm = document.createElement('div');
      nm.className = 'name';
      nm.textContent = def.label;
      card.appendChild(nm);

      var fl = document.createElement('div');
      fl.className = 'file';
      var ext = slot.frames.length > 1 ? '.ani' : '.cur';
      fl.textContent = def.id + ext;
      card.appendChild(fl);

      if (slot.frames.length > 1) {
        var b = document.createElement('span');
        b.className = 'badge';
        b.textContent = slot.frames.length + '帧';
        card.appendChild(b);
      }

      card.addEventListener('click', function () {
        if (state.picked) {
          bindAsset(def.id, state.picked);
          state.picked = null;
          renderAssets();
        } else {
          selectSlot(def.id);
        }
      });

      card.addEventListener('dragover', function (e) {
        e.preventDefault();
        card.classList.add('drop');
      });
      card.addEventListener('dragleave', function () { card.classList.remove('drop'); });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        card.classList.remove('drop');
        var id = e.dataTransfer.getData('text/plain');
        if (id) bindAsset(def.id, id);
      });

      box.appendChild(card);
    });

    $('#slots-summary').textContent = bound + ' / ' + SLOTS.length + ' 已绑定';
  }

  function drawCrosshair(ctx, x, y, color) {
    ctx.save();
    ctx.strokeStyle = color || '#ff3b3b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y);
    ctx.moveTo(x, y - 7); ctx.lineTo(x, y + 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function renderEditor() {
    var def = slotDef(state.selected);
    var slot = curSlot();
    var asset = curFrameAsset();
    var cv = $('#preview');
    var ctx = cv.getContext('2d');

    $('#editor-title').textContent = def.label + ' · ' + def.id;
    var ext = slot.frames.length > 1 ? '.ani' : '.cur';
    $('#editor-file').textContent = def.id + ext + (slot.frames.length > 1 ? ' · ' + slot.frames.length + ' 帧' : '');

    ctx.clearRect(0, 0, cv.width, cv.height);

    if (!asset) {
      ctx.save();
      ctx.fillStyle = '#5d6474';
      ctx.font = '13px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('这个槽位还没绑定图片', cv.width / 2, cv.height / 2);
      ctx.restore();
      return;
    }

    var master = composeMaster(asset, slot);
    ctx.drawImage(resizeCanvas(master.canvas, cv.width), 0, 0);

    var k = cv.width / master.M;
    var hx = (master.dx + slot.u * master.dw) * k;
    var hy = (master.dy + slot.v * master.dh) * k;
    drawCrosshair(ctx, hx, hy);

    // 顺带画出 32px 参考框，直观看到"实际就这么大"
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.10)';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(0.5, 0.5, 32 * k, 32 * k);
    ctx.restore();
  }

  function renderSizes() {
    var slot = curSlot();
    var asset = curFrameAsset();
    var box = $('#sizes');
    box.innerHTML = '';
    if (!asset) return;

    var master = composeMaster(asset, slot);
    SIZE_PREVIEW.forEach(function (s) {
      var fig = document.createElement('figure');
      var cv = document.createElement('canvas');
      cv.width = cv.height = s;
      cv.getContext('2d').drawImage(resizeCanvas(master.canvas, s), 0, 0);
      var cap = document.createElement('figcaption');
      cap.textContent = s + 'px';
      fig.appendChild(cv);
      fig.appendChild(cap);
      box.appendChild(fig);
    });
  }

  function markActiveFrame() {
    var strip = $('#frames');
    for (var i = 0; i < strip.children.length; i++) {
      strip.children[i].classList.toggle('active', i === state.frameIndex);
    }
  }

  function syncPlayButton() {
    var btn = $('#btn-play');
    if (!btn) return;
    btn.hidden = curSlot().frames.length < 2;
    btn.textContent = state.playing ? '⏸ 暂停' : '▶ 播放';
  }

  function renderFrames() {
    var slot = curSlot();
    var wrap = $('#frames-wrap');
    var strip = $('#frames');
    var isMulti = slot.frames.length > 1;

    wrap.hidden = !isMulti && slot.frames.length === 0;
    strip.innerHTML = '';
    if (!slot.frames.length) return;
    if (state.frameIndex >= slot.frames.length) state.frameIndex = slot.frames.length - 1;

    slot.frames.forEach(function (assetId, i) {
      var a = getAsset(assetId);
      var d = document.createElement('div');
      d.className = 'frame' + (i === state.frameIndex ? ' active' : '');
      if (a) {
        var img = document.createElement('img');
        img.src = a.thumbUrl;
        d.appendChild(img);
      }
      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = i + 1;
      d.appendChild(num);

      var x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.title = '删除这一帧';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        removeFrame(i);
      });
      d.appendChild(x);

      d.addEventListener('click', function () {
        // 手动选帧时停住预览，否则定时器会立刻把选择抢走
        state.playing = false;
        state.frameIndex = i;
        syncPlayButton();
        markActiveFrame();
        renderEditor();
      });
      strip.appendChild(d);
    });
  }

  function renderControls() {
    var slot = curSlot();
    $('#fill').value = String(Math.round(slot.fill * 100));
    $('#fill-out').textContent = Math.round(slot.fill * 100) + '%';
    $('#rmbg').checked = !!slot.rmbg;
    $('#tolerance').value = String(slot.tol);
    $('#tolerance').disabled = !slot.rmbg;
    $('#fps').value = String(slot.fps);
    $('#fps-out').textContent = slot.fps + ' fps';
    $('#fps-ctrl').hidden = slot.frames.length < 2;
    $('#size-hint').textContent = slot.frames.length > 1
      ? '动画帧打包 32/48/64/96/128 五档（再大会让 .ani 超出 Windows 的容忍度）'
      : '静态光标打包 32–256 七档，系统按缩放自动挑';
    syncPlayButton();
  }

  /** 把当前槽位做成 CSS cursor，直接贴到预览区 */
  function renderTry() {
    var zone = $('#try-cursor');
    var text = $('#try-text');

    function cssCursorFor(slotId) {
      var def = slotDef(slotId);
      var slot = state.slots[slotId];
      if (!slot.frames.length) return '';
      var asset = getAsset(slot.frames[0]);
      if (!asset) return '';
      var master = composeMaster(asset, slot);
      var cv = resizeCanvas(master.canvas, 32);
      var url = cv.toDataURL('image/png');
      var h = hotspotPx(master, slot, 32);
      return 'url(' + url + ') ' + h.x + ' ' + h.y + ', auto';
    }

    var arrow = cssCursorFor('Arrow');
    zone.style.cursor = arrow || '';

    var ibeam = cssCursorFor('IBeam');
    text.style.cursor = ibeam || 'text';

    if (arrow) zone.textContent = '把鼠标移到这儿';
    else zone.textContent = '先给「正常选择」绑定一张图';
  }

  function renderFacts() {
    var ul = $('#facts');
    ul.innerHTML = '';
    var bound = 0;
    SLOT_ORDER.forEach(function (id) { if (state.slots[id].frames.length) bound++; });

    var items = [
      ['已绑定槽位', bound + ' / 17'],
      ['光标档位', '32 / 48 / 64 / 96 / 128 / 192 / 256'],
      ['依赖', '无 · 纯本地生成']
    ];
    items.forEach(function (kv) {
      var li = document.createElement('li');
      li.innerHTML = kv[0] + '：<b>' + kv[1] + '</b>';
      ul.appendChild(li);
    });
  }

  function renderAll() {
    renderAssets();
    renderSlots();
    renderEditor();
    renderSizes();
    renderFrames();
    renderControls();
    renderTry();
    renderFacts();
  }

  function renderLight() {
    renderEditor();
    renderSizes();
    renderTry();
    var card = document.querySelector('.slot.active .thumb canvas');
    var asset = curFrameAsset();
    if (card && asset) drawSlotThumb(card, asset, curSlot());
  }

  /* -------------------------------------------------------- 状态变更 */

  function selectSlot(id) {
    state.selected = id;
    state.frameIndex = 0;
    renderSlots();
    renderEditor();
    renderSizes();
    renderFrames();
    renderControls();
    renderTry();
  }

  function bindAsset(slotId, assetId) {
    var slot = state.slots[slotId];
    var asset = getAsset(assetId);
    if (!asset) return;
    var def = slotDef(slotId);

    slot.frames = [assetId];
    slot.fill = 0.75;
    slot.rmbg = !asset.hasAlpha;
    slot.tol = 30;
    var hs = autoHotspot(asset, slot, def.kind);
    slot.u = hs.u;
    slot.v = hs.v;
    state.frameIndex = 0;
    state.selected = slotId;

    renderSlots();
    renderEditor();
    renderSizes();
    renderFrames();
    renderControls();
    renderTry();
    renderFacts();
    setStatus('已绑定到「' + def.label + '」');
  }

  function addFrame(slotId, assetId) {
    var slot = state.slots[slotId];
    if (!getAsset(assetId)) return;
    if (!slot.frames.length) { bindAsset(slotId, assetId); return; }
    if (slot.frames.length >= 30) { setStatus('最多 30 帧', true); return; }
    slot.frames.push(assetId);
    state.frameIndex = slot.frames.length - 1;
    renderSlots();
    renderFrames();
    renderControls();
    renderEditor();
    renderTry();
    setStatus('已加入第 ' + slot.frames.length + ' 帧');
  }

  function removeFrame(i) {
    var slot = curSlot();
    slot.frames.splice(i, 1);
    if (state.frameIndex >= slot.frames.length) state.frameIndex = Math.max(0, slot.frames.length - 1);
    renderSlots();
    renderFrames();
    renderControls();
    renderEditor();
    renderTry();
    renderFacts();
  }

  function removeAsset(id) {
    state.assets = state.assets.filter(function (a) { return a.id !== id; });
    if (state.picked === id) state.picked = null;
    SLOT_ORDER.forEach(function (sid) {
      var s = state.slots[sid];
      s.frames = s.frames.filter(function (f) { return f !== id; });
    });
    procCache.clear();
    renderAll();
  }

  function clearSlot() {
    var slot = curSlot();
    slot.frames = [];
    slot.u = 0.5; slot.v = 0.5;
    state.frameIndex = 0;
    renderAll();
    setStatus('已清空「' + slotDef(state.selected).label + '」');
  }

  /* ------------------------------------------------------------ 导入 */

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList).filter(function (f) {
      return /^image\//.test(f.type);
    });
    if (!files.length) return Promise.resolve();

    return files.reduce(function (chain, file) {
      return chain.then(function () {
        return loadImageFile(file).then(function (img) {
          var base = drawBase(img);
          var id = 'a' + (++state.seq);
          var thumb = document.createElement('canvas');
          var t = resizeCanvas(base, 96);
          thumb.width = thumb.height = 96;
          thumb.getContext('2d').drawImage(t, 0, 0);

          state.assets.push({
            id: id,
            name: file.name,
            base: base,
            hasAlpha: hasAlphaChannel(base),
            thumbUrl: thumb.toDataURL('image/png')
          });
        }).catch(function () {
          setStatus('「' + file.name + '」读不出来，跳过', true);
        });
      });
    }, Promise.resolve()).then(function () {
      renderAll();
      setStatus('已添加 ' + files.length + ' 张素材');
    });
  }

  /* ------------------------------------------------------------ 导出 */

  function canvasPng(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('PNG 编码失败')); return; }
        blob.arrayBuffer().then(function (buf) { resolve(new Uint8Array(buf)); });
      }, 'image/png');
    });
  }

  function utf8Bytes(str) {
    return new TextEncoder().encode(str);
  }

  function utf8Bom(str) {
    var body = utf8Bytes(str);
    var out = new Uint8Array(body.length + 3);
    out[0] = 0xef; out[1] = 0xbb; out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  function downloadBytes(bytes, filename, mime) {
    var blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
  }

  /**
   * 生成某个槽位的文件。
   * 静态：7 档尺寸，≥128 用 PNG；动画：5 档，≥96 用 PNG（避免 DIB 帧撑爆 user32 的容忍度）
   */
  function buildSlotBytes(slotId) {
    var slot = state.slots[slotId];
    var isAni = slot.frames.length > 1;
    var sizes = isAni ? ANI_SIZES : CUR_SIZES;
    var pngFrom = isAni ? ANI_PNG_FROM : CUR_PNG_FROM;

    var chains = slot.frames.map(function (assetId) {
      var asset = getAsset(assetId);
      var master = composeMaster(asset, slot);

      var entries = sizes.map(function (s) {
        var cv = resizeCanvas(master.canvas, s);
        var h = hotspotPx(master, slot, s);
        if (s >= pngFrom) {
          return canvasPng(cv).then(function (png) {
            return { w: s, h: s, hx: h.x, hy: h.y, data: png };
          });
        }
        var rgba = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, s, s).data;
        return Promise.resolve({ w: s, h: s, hx: h.x, hy: h.y, data: F.buildDib(rgba, s, s) });
      });

      return Promise.all(entries).then(function (list) {
        return F.buildCur(list);
      });
    });

    return Promise.all(chains).then(function (curFiles) {
      if (!isAni) return curFiles[0];
      return F.buildAni(curFiles, {
        jiffy: Math.max(1, Math.round(60 / slot.fps)),
        name: state.schemeName,
        author: 'Cursor Studio'
      });
    });
  }

  function exportOne() {
    var slot = curSlot();
    if (!slot.frames.length) {
      setStatus('这个槽位还是空的', true);
      return;
    }
    setStatus('正在生成…');
    buildSlotBytes(state.selected).then(function (bytes) {
      var ext = slot.frames.length > 1 ? '.ani' : '.cur';
      downloadBytes(bytes, state.selected + ext, 'application/octet-stream');
      setStatus('已下载 ' + state.selected + ext + '（' + (bytes.length / 1024).toFixed(1) + ' KB）');
    }).catch(function (e) {
      setStatus('生成失败：' + e.message, true);
    });
  }

  var INSTALL_PS1 = [
    '# Cursor Studio 生成的主题 —— 安装 / 卸载脚本',
    '# 用法：右键「使用 PowerShell 运行」，或双击 安装.cmd',
    '#      卸载：install.ps1 -Uninstall',
    'param([switch]$Uninstall)',
    "$ErrorActionPreference = 'Stop'",
    '',
    '$here = Split-Path -Parent $MyInvocation.MyCommand.Path',
    '$meta = Get-Content (Join-Path $here "scheme.json") -Raw -Encoding UTF8 | ConvertFrom-Json',
    'if (-not $meta.name) { $meta.name = "我的光标" }',
    '',
    "$root = 'HKCU:\\Control Panel\\Cursors'",
    '$dest = Join-Path $env:LOCALAPPDATA ("Cursors\\" + $meta.name)',
    '',
    'Add-Type -Namespace CursorStudio -Name Native -MemberDefinition @\"',
    '  [System.Runtime.InteropServices.DllImport("user32.dll")]',
    '  public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);',
    '\"@ -ErrorAction SilentlyContinue',
    'function Apply-Cursors { [void][CursorStudio.Native]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 0) }',
    '',
    'if ($Uninstall) {',
    '  $bk = Join-Path $env:LOCALAPPDATA "Cursors\\_backup"',
    '  $f = Get-ChildItem $bk -Filter "cursors-*.reg" -ErrorAction SilentlyContinue |',
    '       Sort-Object LastWriteTime -Descending | Select-Object -First 1',
    '  if ($f) { & reg.exe import $f.FullName | Out-Null; Write-Host "已还原安装前的指针设置" }',
    '  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }',
    '  Apply-Cursors',
    '  Write-Host "已卸载。"',
    '  exit 0',
    '}',
    '',
    '# 1. 备份当前指针设置',
    '$bk = Join-Path $env:LOCALAPPDATA "Cursors\\_backup"',
    'New-Item -ItemType Directory -Force -Path $bk | Out-Null',
    '$stamp = Get-Date -Format "yyyyMMdd-HHmmss"',
    '& reg.exe export "HKCU\\Control Panel\\Cursors" (Join-Path $bk "cursors-$stamp.reg") /y | Out-Null',
    '',
    '# 2. 复制光标文件',
    'New-Item -ItemType Directory -Force -Path $dest | Out-Null',
    'Get-ChildItem (Join-Path $here "Cursors") -File | Copy-Item -Destination $dest -Force',
    'Write-Host ("已复制 " + (Get-ChildItem $dest -File).Count + " 个光标")',
    '',
    '# 3. 写注册表',
    '$order = @("Arrow","Help","AppStarting","Wait","Crosshair","IBeam","NWPen","No",',
    '           "SizeNS","SizeWE","SizeNWSE","SizeNESW","SizeAll","UpArrow","Hand","Pin","Person")',
    '$list = @()',
    '$missing = 0',
    'foreach ($k in $order) {',
    '  $file = $meta.slots.$k',
    '  if ($file) {',
    '    $val = Join-Path $dest $file',
    '    New-ItemProperty -Path $root -Name $k -Value $val -PropertyType ExpandString -Force | Out-Null',
    '    $list += $val',
    '  } else { $list += ""; $missing++ }',
    '}',
    '',
    'if ($missing -eq 0) {',
    '  $sk = Join-Path $root "Schemes"',
    '  if (-not (Test-Path $sk)) { New-Item -Path $sk -Force | Out-Null }',
    '  New-ItemProperty -Path $sk -Name $meta.name -Value ($list -join ",") -PropertyType String -Force | Out-Null',
    '  # 注册表的「默认值」只能用 (default) 写；传空字符串 PowerShell 会直接拒绝',
    "  New-ItemProperty -Path $root -Name '(default)' -Value $meta.name -PropertyType String -Force | Out-Null",
    '  New-ItemProperty -Path $root -Name "Scheme Source" -Value 2 -PropertyType DWord -Force | Out-Null',
    '} else {',
    '  Write-Host ("有 " + $missing + " 个槽位未绑定，跳过""方案""注册，只应用已绑定的那几个")',
    '}',
    '',
    'Apply-Cursors',
    'Write-Host "装好了，动一下鼠标看看。"'
  ].join('\n');

  var CMD_INSTALL = '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"\r\necho.\r\npause\r\n';
  var CMD_UNINSTALL = '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall\r\necho.\r\npause\r\n';

  function readmeText(bound, total) {
    return [
      'Cursor Studio 导出的光标主题',
      '',
      '包含：',
      '  Cursors\\   光标文件（.cur 静态 / .ani 动画）',
      '  scheme.json 槽位对照表，安装脚本靠它工作',
      '',
      '安装：双击「安装.cmd」，或在 PowerShell 里运行 install.ps1',
      '  · 不需要管理员权限，文件装在 %LOCALAPPDATA%\\Cursors 下',
      '  · 装之前会自动把当前指针设置备份到 %LOCALAPPDATA%\\Cursors\\_backup',
      '  · 装完立即生效，不用注销',
      '',
      '卸载：双击「卸载.cmd」',
      '',
      '手动安装（不想跑脚本的话）：',
      '  1. 控制面板 → 鼠标 → 指针 → 浏览',
      '  2. 依次把每个槽位指到 Cursors 目录里对应的 .cur / .ani',
      '  3. 另存为，起个名字',
      '',
      '本地共绑定 ' + bound + ' / ' + total + ' 个槽位。',
      '未绑定的槽位会保持系统默认图标。',
      ''
    ].join('\r\n');
  }

  function exportTheme() {
    var bound = SLOT_ORDER.filter(function (id) { return state.slots[id].frames.length; });
    if (!bound.length) {
      setStatus('还一个槽位都没绑定呢', true);
      return;
    }
    setStatus('正在打包 ' + bound.length + ' 个光标…');

    var scheme = {};
    var files = [];

    var chain = Promise.resolve();
    bound.forEach(function (id) {
      chain = chain.then(function () {
        return buildSlotBytes(id).then(function (bytes) {
          var ext = state.slots[id].frames.length > 1 ? '.ani' : '.cur';
          var name = id + ext;
          files.push({ name: 'Cursors/' + name, data: bytes });
          scheme[id] = name;
        });
      });
    });

    chain.then(function () {
      files.push({
        name: 'scheme.json',
        data: utf8Bytes(JSON.stringify({ name: state.schemeName, slots: scheme }, null, 2))
      });
      files.push({ name: 'install.ps1', data: utf8Bom(INSTALL_PS1) });
      files.push({ name: '安装.cmd', data: utf8Bytes(CMD_INSTALL) });
      files.push({ name: '卸载.cmd', data: utf8Bytes(CMD_UNINSTALL) });
      files.push({ name: '使用说明.txt', data: utf8Bom(readmeText(bound.length, SLOTS.length)) });

      var zip = F.buildZip(files);
      var safeName = (state.schemeName || '我的光标').replace(/[\\/:*?"<>|]/g, '_');
      downloadBytes(zip, safeName + '.zip', 'application/zip');
      setStatus('已打包 ' + bound.length + ' 个光标（' + (zip.length / 1024).toFixed(0) + ' KB）');
    }).catch(function (e) {
      setStatus('打包失败：' + e.message, true);
    });
  }

  /* ------------------------------------------------------------ 事件 */

  function installEvents() {
    var input = $('#file-input');
    input.addEventListener('change', function () {
      if (input.files && input.files.length) {
        addFiles(input.files).then(function () { input.value = ''; });
      }
    });

    var dz = $('#dropzone');
    dz.addEventListener('click', function () { input.click(); });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) {
        e.preventDefault(); dz.classList.add('drag');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function () { dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    // 热点拖拽
    var cv = $('#preview');
    var dragging = false;

    function setHotspotFromEvent(e) {
      var slot = curSlot();
      var asset = curFrameAsset();
      if (!asset) return;
      var rect = cv.getBoundingClientRect();
      var x = (e.clientX - rect.left) * cv.width / rect.width;
      var y = (e.clientY - rect.top) * cv.height / rect.height;
      var master = composeMaster(asset, slot);
      var k = cv.width / master.M;
      var u = (x - master.dx * k) / (master.dw * k);
      var v = (y - master.dy * k) / (master.dh * k);
      slot.u = Math.min(1, Math.max(0, u));
      slot.v = Math.min(1, Math.max(0, v));
      renderEditor();
      renderTry();
    }

    cv.addEventListener('pointerdown', function (e) {
      if (!curSlot().frames.length) return;
      dragging = true;
      cv.setPointerCapture(e.pointerId);
      setHotspotFromEvent(e);
    });
    cv.addEventListener('pointermove', function (e) {
      if (dragging) setHotspotFromEvent(e);
    });
    cv.addEventListener('pointerup', function () { dragging = false; });
    cv.addEventListener('pointercancel', function () { dragging = false; });

    $('#fill').addEventListener('input', function (e) {
      curSlot().fill = Number(e.target.value) / 100;
      $('#fill-out').textContent = e.target.value + '%';
      renderLight();
    });
    $('#fill').addEventListener('change', renderSlots);

    $('#rmbg').addEventListener('change', function (e) {
      curSlot().rmbg = e.target.checked;
      $('#tolerance').disabled = !e.target.checked;
      renderEditor(); renderSizes(); renderTry(); renderSlots();
    });

    $('#tolerance').addEventListener('input', function (e) {
      curSlot().tol = Number(e.target.value);
      renderLight();
    });
    $('#tolerance').addEventListener('change', renderSlots);

    $('#fps').addEventListener('input', function (e) {
      curSlot().fps = Number(e.target.value);
      $('#fps-out').textContent = e.target.value + ' fps';
    });

    $('#btn-center').addEventListener('click', function () {
      var s = curSlot(); s.u = 0.5; s.v = 0.5;
      renderEditor(); renderTry();
    });

    $('#btn-topleft').addEventListener('click', function () {
      var slot = curSlot();
      var asset = curFrameAsset();
      if (!asset) return;
      var hs = autoHotspot(asset, slot, 'arrow');
      slot.u = hs.u; slot.v = hs.v;
      renderEditor(); renderTry();
      setStatus('热点已对准左上角尖角');
    });

    $('#btn-clear').addEventListener('click', clearSlot);

    $('#btn-add-frame').addEventListener('click', function () {
      var id = state.picked || (state.assets.length ? state.assets[0].id : null);
      if (!id) { setStatus('先添加素材', true); return; }
      addFrame(state.selected, id);
    });

    $('#btn-play').addEventListener('click', function () {
      if (curSlot().frames.length < 2) return;
      state.playing = !state.playing;
      syncPlayButton();
    });

    $('#btn-export-one').addEventListener('click', exportOne);
    $('#btn-export-zip').addEventListener('click', exportTheme);
    $('#btn-theme').addEventListener('click', exportTheme);

    $('#scheme-name').addEventListener('input', function (e) {
      state.schemeName = e.target.value.trim() || '我的光标';
    });

    // 动画预览：按当前槽位的帧率推进，暂停时完全不动
    var lastTick = 0;
    setInterval(function () {
      var slot = curSlot();
      if (!state.playing || slot.frames.length < 2) { lastTick = 0; return; }
      var now = Date.now();
      if (now - lastTick < 1000 / Math.max(1, slot.fps || 8)) return;
      lastTick = now;
      state.frameIndex = (state.frameIndex + 1) % slot.frames.length;
      renderEditor();
      markActiveFrame();
    }, 40);
  }

  /* ---------------------------------------------------------- 自检模式 */
  // index.html?selftest=1 时跑一遍完整链路，结果写进 DOM，方便无头浏览器验收

  function parseCur(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var count = dv.getUint16(4, true);
    var entries = [];
    for (var i = 0; i < count; i++) {
      var d = 6 + 16 * i;
      entries.push({
        w: bytes[d] === 0 ? 256 : bytes[d],
        h: bytes[d + 1] === 0 ? 256 : bytes[d + 1],
        hx: dv.getUint16(d + 4, true),
        hy: dv.getUint16(d + 6, true),
        len: dv.getUint32(d + 8, true),
        off: dv.getUint32(d + 12, true)
      });
    }
    return {
      type: dv.getUint16(2, true),
      count: count,
      entries: entries,
      total: bytes.length,
      magic: String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
    };
  }

  function synthFile(size) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#ffcc00';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.62, size * 0.14, 0, Math.PI * 2);
    ctx.fill();
    return new Promise(function (res) {
      c.toBlob(function (b) {
        res(new File([b], 'synth-' + size + '.png', { type: 'image/png' }));
      }, 'image/png');
    });
  }

  function runSelfTest() {
    var log = [];
    var out = document.createElement('pre');
    out.id = 'selftest';
    out.style.cssText = 'position:fixed;left:0;bottom:0;width:100%;max-height:45vh;overflow:auto;' +
      'background:#000d;color:#7CFC00;font:11px/1.4 monospace;padding:10px;z-index:99999;white-space:pre-wrap';
    document.body.appendChild(out);

    function ok(name, cond, extra) {
      log.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' | ' + extra : ''));
      out.textContent = log.join('\n');
      document.title = log.filter(function (l) { return l.indexOf('FAIL') === 0; }).length
        ? 'SELFTEST-FAIL' : 'SELFTEST-PASS';
      return cond;
    }

    synthFile(320).then(function (f) {
      return addFiles([f]);
    }).then(function () {
      ok('素材导入', state.assets.length === 1, 'assets=' + state.assets.length);
      ok('检测到底色（白底）', state.assets[0].hasAlpha === false);

      var id = state.assets[0].id;
      bindAsset('Arrow', id);
      ok('绑定槽位', state.slots.Arrow.frames.length === 1);
      ok('自动热点落在图形内', state.slots.Arrow.u > 0 && state.slots.Arrow.u < 1);

      // 抠底后四角必须透明
      var master = composeMaster(getAsset(id), state.slots.Arrow);
      var c32 = resizeCanvas(master.canvas, 32);
      var px = c32.getContext('2d').getImageData(0, 0, 32, 32).data;
      var cornerAlpha = px[3];
      var centerAlpha = px[(16 * 32 + 16) * 4 + 3];
      ok('自动抠背景：角透明、心不透明', cornerAlpha === 0 && centerAlpha > 200,
        'corner=' + cornerAlpha + ' center=' + centerAlpha);

      return buildSlotBytes('Arrow');
    }).then(function (bytes) {
      var cur = parseCur(bytes);
      ok('.cur 类型=2', cur.type === 2, 'type=' + cur.type);
      ok('.cur 档位=7', cur.count === 7, 'count=' + cur.count);
      var sizes = cur.entries.map(function (e) { return e.w; }).join(',');
      ok('尺寸 32..256 齐全', sizes === '32,48,64,96,128,192,256', sizes);
      var inRange = cur.entries.every(function (e) {
        return e.off + e.len <= cur.total && e.hx >= 0 && e.hx < e.w && e.hy >= 0 && e.hy < e.h;
      });
      ok('目录项偏移/热点都在范围内', inRange);
      var pngEntry = cur.entries[cur.entries.length - 1];
      ok('256 档用 PNG 压缩', bytes[pngEntry.off] === 0x89 && bytes[pngEntry.off + 1] === 0x50);
      ok('32 档用 DIB', new DataView(bytes.buffer, bytes.byteOffset + cur.entries[0].off).getUint32(0, true) === 40);
      setStatus('');
      return synthFile(240);
    }).then(function (f2) {
      return addFiles([f2]).then(function () {
        var ids = state.assets.map(function (a) { return a.id; });
        addFrame('Wait', ids[0]);
        addFrame('Wait', ids[ids.length - 1]);
        addFrame('Wait', ids[0]);
        ok('攒出 3 帧动画', state.slots.Wait.frames.length === 3);
        return buildSlotBytes('Wait');
      });
    }).then(function (ani) {
      ok('.ani 是 RIFF/ACON', ani[0] === 0x52 && ani[1] === 0x49 && ani[8] === 0x41 && ani[9] === 0x43,
        String.fromCharCode(ani[0], ani[1], ani[2], ani[3], ani[8], ani[9], ani[10], ani[11]));
      // 找 anih
      var dv = new DataView(ani.buffer);
      var pos = 12, frames = -1;
      while (pos + 8 <= ani.length) {
        var id = String.fromCharCode(ani[pos], ani[pos + 1], ani[pos + 2], ani[pos + 3]);
        var sz = dv.getUint32(pos + 4, true);
        if (id === 'anih') { frames = dv.getUint32(pos + 8 + 4, true); break; }
        pos += 8 + sz + (sz & 1);
      }
      ok('.ani 帧数=3', frames === 3, 'nFrames=' + frames);
      ok('.ani 体积可控', ani.length < 1024 * 1024, (ani.length / 1024).toFixed(1) + ' KB');

      // zip
      var zip = F.buildZip([
        { name: 'Cursors/Arrow.cur', data: new Uint8Array([1, 2, 3]) },
        { name: '安装.cmd', data: utf8Bytes('test') }
      ]);
      ok('ZIP 头正确', zip[0] === 0x50 && zip[1] === 0x4b && zip[2] === 0x03 && zip[3] === 0x04);
      ok('ZIP 尾部有 EOCD', zip[zip.length - 22] === 0x50 && zip[zip.length - 21] === 0x4b);

      var fails = log.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
      log.push('----');
      log.push(fails ? ('共 ' + fails + ' 项失败') : '全部通过');
      out.textContent = log.join('\n');
    }).catch(function (e) {
      log.push('FAIL 异常: ' + (e && e.message ? e.message : e));
      out.textContent = log.join('\n');
      document.title = 'SELFTEST-FAIL';
    });
  }

  /* ------------------------------------------------------------ 启动 */

  function boot() {
    if (!window.CurFormat) {
      document.body.innerHTML = '<p style="padding:40px;color:#ff6b6b">' +
        '编码器没加载成功：请确认 src/cur.js 和 index.html 在同一个目录下。</p>';
      return;
    }
    installEvents();
    renderAll();
    setStatus('先添加一张图片试试');
    if (location.search.indexOf('selftest') >= 0) runSelfTest();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
