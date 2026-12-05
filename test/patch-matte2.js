// patch-matte2.js —— 抠底采样背景色 + 离线重放
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

// 1) matteCharacter：从四边采样背景色，再洪泛
s = s.replace(
  /function matteCharacter\(pix\) \{[\s\S]*?\n  \}/,
  `function matteCharacter(pix) {
    try {
      var w = pix.w, h = pix.h, d = pix.data;
      // 从四边采样背景色（AI 出图多为白底/浅底）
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
      for (var i2 = 0; i2 < mask.length; i2++) {
        out[i2 * 4 + 3] = Math.round(out[i2 * 4 + 3] * (mask[i2] / 255));
      }
      return { w: w, h: h, data: out };
    } catch (e) {
      return pix;
    }
  }`
);

// 2) 离线重放：window.__AI_LOCAL__ = [url...] 时跳过 API，直接用这些图
s = s.replace(
  /return runLimited\(tasks, parallel, function \(task\) \{/,
  `var localUrls = (typeof window !== 'undefined' && window.__AI_LOCAL__) ? window.__AI_LOCAL__ : null;

    return runLimited(tasks, parallel, function (task, idx) {
      if (localUrls && localUrls.length) {
        // 离线重放：不调 API，直接加载本地/同源图片
        var url = localUrls[idx % localUrls.length];
        return fetch(url).then(function (r) { return r.blob(); })
          .then(function (blob) { return new Promise(function (res, rej) {
            var fr = new FileReader();
            fr.onload = function () { res(String(fr.result)); };
            fr.onerror = function () { rej(new Error('读取失败')); };
            fr.readAsDataURL(blob);
          }); })
          .then(function (dataUrl) { return dataUrlToPixmap(dataUrl, 512); })
          .then(function (pix) { return matteCharacter(pix); })
          .then(function (pix) { finished++; setStatus('离线重放：' + finished + '/' + tasks.length); return pix; });
      }`
);
// 上面的替换会破坏后面的 fetch 链结构，需要一个闭合 } —— 在原始 fetch 链结尾补上
s = s.replace(
  /\.then\(function \(pix\) \{\r?\n\s*finished\+\+;\r?\n\s*setStatus\('AI 重画中：' \+ finished \+ '\/' \+ tasks\.length \+ \(task\.id \? '：' \+ task\.id : '：' \+ task\.pose\)\);\r?\n\s*return pix;\r?\n\s*\}\);/,
  `.then(function (pix) {
        finished++;
        setStatus('AI 重画中：' + finished + '/' + tasks.length + (task.id ? '：' + task.id : '：' + task.pose));
        return pix;
      });
    });`
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
