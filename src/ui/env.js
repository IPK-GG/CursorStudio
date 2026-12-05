/*!
 * env.js —— 运行时环境配置
 *
 * 构建时由 tools/build.js 生成 config/env.json；file:// 或未构建时回退到 dev。
 * 所有「环境差异」都从这里读，代码里不出现 if (env === 'prod')。
 */
(function (root) {
  'use strict';

  var FALLBACK = {
    env: 'dev',
    name: '开发环境',
    version: 'dev',
    features: {
      debugOverlay: true,
      selftest: true,
      cloudEnhance: true,
      localKeyStorage: true,
      frameSequence: false
    },
    ai: { gatewayUrl: '', model: 'gpt-4o-mini', requireUserConsent: true },
    telemetry: { enabled: false },
    build: { sha: '', time: '', channel: 'dev' }
  };

  var config = null;
  var loading = null;

  function merge(base, over) {
    var out = JSON.parse(JSON.stringify(base));
    if (!over) return out;
    Object.keys(over).forEach(function (k) {
      var v = over[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        out[k] = merge(out[k] || {}, v);
      } else if (v !== undefined) {
        out[k] = v;
      }
    });
    return out;
  }

  var BADGE_COLORS = {
    dev: '#2f8f5b',
    test: '#2b6cb0',
    staging: '#c47b12',
    prod: '#c0392b'
  };

  function paintBadge(cfg) {
    var el = document.getElementById('env-badge');
    if (!el) return;
    el.hidden = false;
    el.textContent = String(cfg.env).toUpperCase();
    el.title = cfg.name + ' · v' + cfg.version + (cfg.build && cfg.build.sha ? ' · ' + cfg.build.sha : '');
    el.style.background = BADGE_COLORS[cfg.env] || '#6f6a61';
  }

  function load() {
    if (loading) return loading;
    // file:// 下没有服务器，fetch 必然失败且会在控制台留红；
    // 直接回退到 dev 配置（双击 index.html 的场景）。
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      config = merge(FALLBACK, null);
      paintBadge(config);
      loading = Promise.resolve(config);
      return loading;
    }
    loading = fetch('config/env.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (remote) {
        config = merge(FALLBACK, remote);
        paintBadge(config);
        if (config.features.debugOverlay && typeof console !== 'undefined') {
          console.log('[Cursor Studio] env=' + config.env + ' v' + config.version +
            (config.build && config.build.sha ? ' sha=' + config.build.sha : ''));
        }
        return config;
      });
    return loading;
  }

  function get() { return config || FALLBACK; }
  function feature(name) { return !!get().features[name]; }

  root.CS = root.CS || {};
  root.CS.env = { load: load, get: get, feature: feature, _fallback: FALLBACK };
})(typeof self !== 'undefined' ? self : this);
