// patch-resume.js —— 断点续跑：生成结果存 IndexedDB，重新打开同一张图自动恢复
const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'src', 'ui', 'app.js');
let s = fs.readFileSync(p, 'utf8');
const before = s;

const helper = `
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
            slot.template = { pixmap: pix, hotspot: item.hotspot, uv: item.uv };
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

`;

// 插到 AI 换姿势函数之前
s = s.replace('  /* -------------------------------------------------- AI 换姿势（网关） */', helper + '  /* -------------------------------------------------- AI 换姿势（网关） */');

// 保存：生成成功后
s = s.replace(
  /state\.aiFailed = failed\.slice\(\);/,
  "state.aiFailed = failed.slice();\n      saveGeneration(imageHash(asset.pixmap));"
);

// 恢复：上传完成后（runPipeline 结束处）
s = s.replace(
  /return runPipeline\(asset, opts\)\.then\(function \(\) \{ return asset; \}\);/,
  "return runPipeline(asset, opts).then(function () { return restoreGeneration(asset); }).then(function () { return asset; });"
);

if (s === before) { console.log('!! 没有改动'); process.exit(1); }
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
