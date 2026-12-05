/*!
 * agent.js —— 自动流水线 + 决策解释 + 中文改稿
 *
 * 这一层不碰 DOM，也不碰网络。它的工作是把「一张图」变成「一套可解释的决定」：
 * 分类背景 → 抠图 → 找主体 → 选风格 → 定热点 → 出母版，每一步都带 reason，
 * 让用户看得见为什么这么做。改稿则把一句中文拆成若干 op。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./pixmap.js'), require('./analyze.js'), require('./saliency.js'),
      require('./segment.js'), require('./stylize.js'), require('./hotspot.js'),
      require('./slots.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.agent = factory(root.CS.pixmap, root.CS.analyze, root.CS.saliency,
      root.CS.segment, root.CS.stylize, root.CS.hotspot, root.CS.slots);
  }
})(typeof self !== 'undefined' ? self : this, function (P, A, SAL, SEG, ST, HS, S) {
  'use strict';

  /* ------------------------------------------------------- 统计辅助 */

  function uniqueColors(p, maxSamples) {
    var seen = {};
    var n = 0;
    var step = Math.max(1, Math.floor((p.w * p.h) / (maxSamples || 6000)));
    for (var i = 0; i < p.w * p.h; i += step) {
      var o = i * 4;
      if (p.data[o + 3] < 128) continue;
      var key = ((p.data[o] >> 4) << 8) | ((p.data[o + 1] >> 4) << 4) | (p.data[o + 2] >> 4);
      if (!seen[key]) { seen[key] = 1; n++; if (n > 400) return n; }
    }
    return n;
  }

  function meanLuma(p, mask) {
    var sum = 0, n = 0;
    for (var i = 0; i < p.w * p.h; i++) {
      if (mask && mask[i] < 96) continue;
      var o = i * 4;
      if (p.data[o + 3] < 96) continue;
      sum += P.luma(p.data[o], p.data[o + 1], p.data[o + 2]);
      n++;
    }
    return n ? sum / n / 255 : 0.5;
  }

  function saturation(p) {
    var sum = 0, n = 0;
    for (var i = 0; i < p.w * p.h; i += 3) {
      var o = i * 4;
      if (p.data[o + 3] < 128) continue;
      var r = p.data[o], g = p.data[o + 1], b = p.data[o + 2];
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      sum += mx === 0 ? 0 : (mx - mn) / mx;
      n++;
    }
    return n ? sum / n : 0;
  }

  /* ------------------------------------------------------ 风格决策 */

  function decideStyle(analysis, subjectPix, subjectMask) {
    var reasons = [];
    var colors = uniqueColors(subjectPix);
    var sat = saturation(subjectPix);
    var luma = meanLuma(subjectPix, subjectMask);
    var flatIcon = analysis.background.kind !== 'complex';
    var preset;

    if (flatIcon && colors <= 12 && sat < 0.2) {
      // 真正该走线稿的是「颜色少且几乎没饱和度」的图：黑白线稿、纯符号
      preset = 'line';
      reasons.push('主体只有 ' + colors + ' 种颜色且接近单色，像线稿，用「线稿」预设加底板更清楚');
    } else if (flatIcon && colors <= 18) {
      // 彩色贴纸/图标：颜色少但鲜，千万别单色化，保留本身颜色
      preset = 'flat';
      reasons.push('色块少（' + colors + ' 种）但颜色鲜明，用「扁平」预设加描边最稳');
    } else if (flatIcon && colors <= 30) {
      preset = 'pixel';
      reasons.push('色块较少（' + colors + ' 种）、边缘硬，适合「像素」风');
    } else if (analysis.background.kind === 'complex' || analysis.colorfulness > 0.5 || analysis.quality.sharpness > 0.5) {
      preset = 'photo';
      reasons.push('背景复杂/细节多，保留原图质感更自然，用「照片」预设');
    } else {
      preset = 'flat';
      reasons.push('颜色干净、对比明确，用「扁平」预设加描边，小尺寸更清晰');
    }

    var style = ST.preset(preset);

    // 浅色主体配深描边，深色主体配白描边——否则在浅色/深色桌面上会消失
    if (luma > 0.62) {
      style.outline.color = [26, 26, 34];
      reasons.push('主体偏亮，描边改深色（白色描边在浅色背景上会糊掉）');
    } else {
      style.outline.color = [255, 255, 255];
    }

    // 主体越细长，越要留白，不然缩到 32px 就成一根棍
    var ratio = analysis.subjectRatio || 1;
    if (ratio > 0.85) {
      style.fill = Math.max(0.72, style.fill - 0.06);
      reasons.push('主体接近满幅，内缩一点留出描边空间');
    }

    return {
      preset: preset,
      style: style,
      reasons: reasons,
      metrics: { uniqueColors: colors, saturation: sat, meanLuma: luma }
    };
  }

  /* --------------------------------------------------------- 流水线 */

  function step(id, title) {
    return { id: id, title: title, status: 'pending', reason: '', detail: '' };
  }

  /**
   * 跑完整条流水线。
   * asset: { name, pixmap }
   * opts:  { slotId, tol, rmbg, fps, style, hotspotMode, cloud }
   * onStep(stepRecord) 会在每一步状态变化时回调（UI 用来实时显示）。
   */
  function run(asset, opts, onStep) {
    var o = opts || {};
    var steps = [
      step('inspect', '看懂这张图'),
      step('segment', '把主体从背景里摘出来'),
      step('focus', '找主体和视觉焦点'),
      step('style', '决定风格'),
      step('hotspot', '推算热点'),
      step('render', '渲染母版并自检')
    ];
    var emit = onStep || function () {};

    function update(i, patch) {
      Object.keys(patch).forEach(function (k) { steps[i][k] = patch[k]; });
      emit(steps[i]);
    }

    return new Promise(function (resolve) {
      var pixmap = asset.pixmap;

      update(0, { status: 'run' });
      var analysis = A.analyze(pixmap, { name: asset.name });
      update(0, {
        status: analysis.ok ? 'done' : 'warn',
        reason: analysis.ok
          ? '识别为「' + kindLabel(analysis.background.kind) + '」背景，' +
            analysis.size.w + '×' + analysis.size.h +
            (analysis.background.color ? '，底色约 rgb(' + analysis.background.color.join(',') + ')' : '')
          : analysis.issues.filter(function (x) { return x.level === 'error'; })[0].message,
        detail: analysis.issues.map(function (x) { return x.message; }).join(' ')
      });

      setTimeout(function () {
        update(1, { status: 'run' });
        var seg = SEG.buildMask(pixmap, {
          kind: o.rmbg === false ? 'transparent-off' : analysis.background.kind,
          color: analysis.background.color,
          tol: o.tol || (analysis.background.kind === 'solid' ? 26 : 34)
        });
        var mask = o.rmbg === false ? fullMask(pixmap.w, pixmap.h) : seg.mask;
        var hard = o.rmbg === false ? fullMask(pixmap.w, pixmap.h) : seg.hardMask;
        update(1, {
          status: 'done',
          reason: o.rmbg === false ? '按你的设置跳过抠图，整张图当主体' : seg.notes.join('；'),
          detail: '前景占比 ' + (ratio(hard) * 100).toFixed(0) + '%'
        });

        setTimeout(function () {
          update(2, { status: 'run' });
          var sal = SAL.saliencyMap(pixmap);
          var box = SAL.subjectBox(sal, pixmap.w, pixmap.h);
          var focal = SAL.focalPoint(sal, pixmap.w, box);
          var area = (box.w * box.h) / (pixmap.w * pixmap.h);
          analysis.subjectRatio = area;
          update(2, {
            status: 'done',
            reason: '主体框 ' + box.w + '×' + box.h + '（占画面 ' + (area * 100).toFixed(0) +
              '%），焦点在主体内 ' + (focal.u * 100).toFixed(0) + '% / ' + (focal.v * 100).toFixed(0) + '%',
            detail: '显著度置信 ' + box.confidence.toFixed(2)
          });

          setTimeout(function () {
            update(3, { status: 'run' });
            // 去白边：半透明边缘里混着底色，不反混合会在成品上留一圈灰/白边
            var cleaned = o.rmbg === false ? pixmap : SEG.despill(pixmap, mask, analysis.background.color);
            var cropBox = seg.box || P.bbox(hard, pixmap.w, pixmap.h, 8);
            var cropped = P.crop(cleaned, cropBox);
            var croppedMask = P.crop(
              { w: pixmap.w, h: pixmap.h, data: maskToRGBA(mask) },
              cropBox);
            var maskArr = new Uint8Array(cropped.w * cropped.h);
            // maskToRGBA 把蒙版写在 alpha 通道，所以这里必须取 +3
            for (var mi = 0; mi < maskArr.length; mi++) maskArr[mi] = croppedMask.data[mi * 4 + 3];

            var decision = decideStyle(analysis, cropped, maskArr);
            var style = o.style || decision.style;
            var reasons = decision.reasons.slice();
            if (o.style) reasons.push('沿用你上次的风格设置');

            update(3, {
              status: 'done',
              reason: reasons.join('；'),
              detail: '预设：' + (ST.PRESETS[decision.preset] || {}).label
            });

            setTimeout(function () {
              update(4, { status: 'run' });
              var slot = S.byId(o.slotId || 'Arrow') || S.SLOTS[0];
              var hs = HS.autoHotspot(hard, pixmap.w, pixmap.h, o.hotspotMode || slot.kind);
              update(4, {
                status: 'done',
                reason: '按「' + slot.label + '」的策略找' + hotspotLabel(o.hotspotMode || slot.kind) +
                  '，落在主体框内 ' + (hs.u * 100).toFixed(0) + '% / ' + (hs.v * 100).toFixed(0) + '%',
                detail: '策略 ' + (o.hotspotMode || slot.kind)
              });

              setTimeout(function () {
                update(5, { status: 'run' });
                var subject = { pixmap: cropped, mask: maskArr };
                var rendered = ST.render(subject, style, { master: 512 });
                var check = previewCheck(rendered.pixmap);
                var hx = Math.round(rendered.meta.dx + hs.u * rendered.meta.dw);
                var hy = Math.round(rendered.meta.dy + hs.v * rendered.meta.dh);

                update(5, {
                  status: check.ok ? 'done' : 'warn',
                  reason: check.message,
                  detail: '32px 不透明占比 ' + (check.ratio * 100).toFixed(0) + '%'
                });

                var warnings = analysis.issues.filter(function (x) { return x.level !== 'info'; });
                resolve({
                  asset: asset,
                  analysis: analysis,
                  mask: mask,
                  hardMask: hard,
                  subject: subject,
                  box: seg.box,
                  style: style,
                  preset: decision.preset,
                  decision: decision,
                  hotspotMode: o.hotspotMode || slot.kind,
                  hotspot: { x: hx, y: hy, u: hs.u, v: hs.v },
                  master: rendered.pixmap,
                  meta: rendered.meta,
                  steps: steps,
                  warnings: warnings,
                  subjectRatio: (seg.box ? (seg.box.w * seg.box.h) / (pixmap.w * pixmap.h) : 1)
                });
              }, 0);
            }, 0);
          }, 0);
        }, 0);
      }, 0);
    });
  }

  function fullMask(w, h) { return new Uint8Array(w * h).fill(255); }

  function maskToRGBA(mask) {
    var data = new Uint8ClampedArray(mask.length * 4);
    for (var i = 0; i < mask.length; i++) data[i * 4 + 3] = mask[i];
    return data;
  }

  function ratio(mask) {
    var n = 0;
    for (var i = 0; i < mask.length; i++) if (mask[i] > 96) n++;
    return n / mask.length;
  }

  function kindLabel(kind) {
    return ({
      transparent: '透明',
      solid: '纯色',
      gradient: '渐变',
      complex: '复杂'
    })[kind] || kind;
  }

  function hotspotLabel(mode) {
    return ({ 'tip-topleft': '左上尖端', 'tip-top': '顶部尖端', center: '中心' })[mode] || '热点';
  }

  /** 32px 自检：太小、太淡、糊成一团都要提醒。 */
  function previewCheck(master) {
    var small = P.resize(master, 32, 32);
    var ratio = 0, alphaSum = 0;
    for (var i = 0; i < 32 * 32; i++) {
      var a = small.data[i * 4 + 3];
      if (a > 24) { ratio++; alphaSum += a; }
    }
    ratio = ratio / (32 * 32);
    if (ratio < 0.06) {
      return { ok: false, ratio: ratio, message: '缩到 32px 只剩 ' + (ratio * 100).toFixed(0) + '% 不透明，鼠标上几乎看不见，建议放大主体' };
    }
    if (ratio > 0.95) {
      return { ok: false, ratio: ratio, message: '32px 下几乎填满整个光标格，边缘会和桌面糊在一起，建议内缩一点' };
    }
    return { ok: true, ratio: ratio, message: '32px 下主体占 ' + (ratio * 100).toFixed(0) + '%，尺寸可用' };
  }

  /* ------------------------------------------------------ 中文改稿 */

  var COLOR_WORDS = [
    { re: /白|whit/i, color: [255, 255, 255], name: '白色' },
    { re: /黑|dark|hei/i, color: [24, 24, 28], name: '黑色' },
    { re: /红|red/i, color: [230, 60, 60], name: '红色' },
    { re: /黄|gold|yellow/i, color: [250, 200, 40], name: '黄色' },
    { re: /蓝|blue/i, color: [60, 130, 235], name: '蓝色' },
    { re: /绿|green/i, color: [60, 190, 110], name: '绿色' },
    { re: /紫|purple/i, color: [150, 90, 220], name: '紫色' },
    { re: /橙|orange/i, color: [245, 140, 45], name: '橙色' },
    { re: /粉|pink/i, color: [245, 130, 180], name: '粉色' }
  ];

  var PRESET_WORDS = [
    { re: /像素|pixel|马赛克|8bit|8-bit/i, preset: 'pixel' },
    { re: /线稿|描线|line|草图/i, preset: 'line' },
    { re: /照片|写实|photo|真实/i, preset: 'photo' },
    { re: /扁平|卡通|flat|简洁/i, preset: 'flat' }
  ];

  /**
   * 把一句中文变成 op 列表。
   * 返回 { ops:[{type, params}], targets:'current'|'all', reply, matched }
   */
  function parseCommand(text) {
    var t = String(text || '').trim();
    var ops = [];
    var notes = [];
    var targets = /(全部|所有|每个|整套|全局)/.test(t) ? 'all' : 'current';

    // 先看是不是"换风格"
    for (var i = 0; i < PRESET_WORDS.length; i++) {
      if (PRESET_WORDS[i].re.test(t)) {
        ops.push({ type: 'preset', params: { preset: PRESET_WORDS[i].preset } });
        notes.push('换成「' + ST.PRESETS[PRESET_WORDS[i].preset].label + '」风格');
        break;
      }
    }

    var color = null;
    for (var c = 0; c < COLOR_WORDS.length; c++) {
      if (COLOR_WORDS[c].re.test(t)) { color = COLOR_WORDS[c]; break; }
    }

    if (/(描边|边框|轮廓|outline|边)/.test(t)) {
      if (/(去掉|不要|取消|关掉|无)/.test(t)) {
        ops.push({ type: 'outline', params: { on: false } });
        notes.push('去掉描边');
      } else if (/(加粗|粗|厚)/.test(t)) {
        ops.push({ type: 'outline', params: { on: true, delta: +2 } });
        notes.push('描边加粗');
      } else if (/(细|薄)/.test(t)) {
        ops.push({ type: 'outline', params: { on: true, delta: -1 } });
        notes.push('描边变细');
      } else {
        ops.push({ type: 'outline', params: { on: true, color: color ? color.color : null } });
        notes.push(color ? '描边改成' + color.name : '打开描边');
      }
      if (color && !/(去掉|不要|取消)/.test(t)) {
        ops.push({ type: 'outlineColor', params: { color: color.color } });
        notes.push('描边颜色改为' + color.name);
      }
    }

    if (/(阴影|投影|shadow)/.test(t)) {
      if (/(去掉|不要|取消|关掉|无)/.test(t)) {
        ops.push({ type: 'shadow', params: { on: false } });
        notes.push('去掉阴影');
      } else {
        ops.push({ type: 'shadow', params: { on: true } });
        notes.push('打开阴影');
      }
    }

    if (/(底板|背景板|圆角|方块底|衬底)/.test(t)) {
      var off = /(去掉|不要|取消|关掉|无)/.test(t);
      ops.push({ type: 'plate', params: { on: !off, color: color ? color.color : null } });
      notes.push(off ? '去掉底板' : '加一块底板');
    }

    if (/(单色|黑白|线稿色|去色|灰)/.test(t)) {
      var monoOff = /(去掉|不要|取消|关掉)/.test(t);
      ops.push({ type: 'mono', params: { on: !monoOff, color: color ? color.color : null } });
      notes.push(monoOff ? '取消单色' : '改成' + (color ? color.name : '深色') + '单色');
    }

    if (/(大一点|放大|大些|大点|再大)/.test(t)) {
      ops.push({ type: 'fill', params: { delta: +0.08 } });
      notes.push('主体放大');
    } else if (/(小一点|缩小|小些|小点|再小)/.test(t)) {
      ops.push({ type: 'fill', params: { delta: -0.08 } });
      notes.push('主体缩小');
    }

    if (/(热点|点击点|尖端|指尖)/.test(t)) {
      var mode = 'center';
      if (/(左上|角|尖端)/.test(t)) mode = 'tip-topleft';
      else if (/(顶部|上方|指尖)/.test(t)) mode = 'tip-top';
      ops.push({ type: 'hotspot', params: { mode: mode } });
      notes.push('热点策略改为' + hotspotLabel(mode));
    }

    if (/(抠图|背景|去底)/.test(t)) {
      var bgOff = /(不要|去掉背景|保留背景|关掉|别抠)/.test(t);
      ops.push({ type: 'rmbg', params: { on: !bgOff } });
      notes.push(bgOff ? '保留原背景' : '重新抠图');
    }

    if (/(帧率|fps|快一点|慢一点)/.test(t)) {
      var fps = 8;
      if (/(快|高)/.test(t)) fps = 12;
      if (/(慢|低)/.test(t)) fps = 5;
      var m = t.match(/(\d+)\s*(fps|帧)/i);
      if (m) fps = Math.max(3, Math.min(30, Number(m[1])));
      ops.push({ type: 'fps', params: { fps: fps } });
      notes.push('帧率设为 ' + fps + ' fps');
    }

    if (/(像素化|马赛克)/.test(t)) {
      var block = 8;
      var mb = t.match(/(\d+)\s*(像素|px|倍)/);
      if (mb) block = Math.max(2, Number(mb[1]));
      ops.push({ type: 'pixel', params: { block: block } });
      notes.push('像素块设为 ' + block);
    }

    return {
      ops: ops,
      targets: targets,
      matched: ops.length > 0,
      reply: ops.length
        ? (targets === 'all' ? '好，对全部槽位：' : '好，') + notes.join('，') + '。'
        : '这句话我没听明白。可以试试：「描边加粗」「换成像素风」「主体大一点」「热点放左上」「应用到全部槽位」。'
    };
  }

  /** 把 ops 套用到 style 上，返回新 style（不可变，方便撤销）。 */
  function applyOps(style, ops) {
    var s = JSON.parse(JSON.stringify(style));
    ops.forEach(function (op) {
      var p = op.params || {};
      switch (op.type) {
        case 'preset': s = ST.preset(p.preset); break;
        case 'outline':
          if (p.on === false) s.outline.on = false;
          else {
            s.outline.on = true;
            if (p.delta) s.outline.width = Math.max(0, Math.min(12, s.outline.width + p.delta));
            if (p.color) s.outline.color = p.color;
          }
          break;
        case 'outlineColor': s.outline.color = p.color; break;
        case 'shadow': s.shadow.on = p.on !== false; break;
        case 'plate':
          s.plate.on = p.on !== false;
          if (p.color) s.plate.color = p.color;
          break;
        case 'mono':
          s.mono.on = p.on !== false;
          if (p.color) s.mono.color = p.color;
          break;
        case 'fill': s.fill = Math.max(0.4, Math.min(1, s.fill + (p.delta || 0))); break;
        case 'pixel': s.pixel = p.block; break;
        default: break;
      }
    });
    return s;
  }

  function describeStyle(style) {
    var parts = [];
    parts.push('大小 ' + Math.round(style.fill * 100) + '%');
    if (style.outline.on) {
      parts.push('描边 ' + style.outline.width + 'px（rgb(' + style.outline.color.join(',') + ')）');
    } else {
      parts.push('无描边');
    }
    parts.push(style.shadow.on ? '有阴影' : '无阴影');
    if (style.plate.on) parts.push('带底板');
    if (style.mono.on) parts.push('单色');
    if (style.pixel) parts.push('像素化 ' + style.pixel);
    return parts.join(' · ');
  }

  return {
    run: run,
    decideStyle: decideStyle,
    parseCommand: parseCommand,
    applyOps: applyOps,
    describeStyle: describeStyle,
    previewCheck: previewCheck,
    uniqueColors: uniqueColors,
    meanLuma: meanLuma,
    saturation: saturation,
    kindLabel: kindLabel
  };
});
