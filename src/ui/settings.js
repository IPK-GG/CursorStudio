/*!
 * settings.js —— 设置页：云端模型凭据 + 本地偏好
 *
 * 凭据只进 localStorage；不点“云端增强”就永远不会发出去。
 */
(function () {
  'use strict';

  var D = window.CS_UI.dom;
  var AI = window.CS.ai;

  var PREFS_KEY = 'cursor-studio.prefs.v1';
  var prefs = {
    limit: 1024,
    autobind: true,
    animate: true
  };

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (raw) Object.assign(prefs, JSON.parse(raw));
    } catch (e) { /* 忽略损坏的存储 */ }
    return prefs;
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  function setAiStatus(text, isErr) {
    var box = D.$('#ai-status');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'status' + (isErr ? ' err' : '');
  }

  function fillAiForm() {
    var cfg = AI.loadConfig();
    D.$('#ai-enabled').checked = !!cfg.enabled;
    D.$('#ai-base').value = cfg.baseUrl || '';
    D.$('#ai-model').value = cfg.model || '';
    D.$('#ai-key').value = cfg.apiKey || '';
  }

  function currentAiConfig() {
    return {
      enabled: D.$('#ai-enabled').checked,
      baseUrl: D.$('#ai-base').value.trim(),
      model: D.$('#ai-model').value.trim(),
      apiKey: D.$('#ai-key').value.trim(),
      timeoutMs: 45000,
      maxImage: 512
    };
  }

  function notifyCloudState() {
    var cfg = AI.loadConfig();
    var btn = D.$('#btn-cloud');
    var note = D.$('#cloud-note');
    var ready = cfg.enabled && cfg.apiKey;
    if (btn) btn.disabled = !ready;
    if (note) {
      note.textContent = ready
        ? '会把缩略图发给 ' + (cfg.model || '你的模型') + '（每次一张，产生费用）'
        : '设置里填了 API key 才能用（会产生费用）';
    }
  }

  function fillPrefsForm() {
    D.$('#pref-limit').value = String(prefs.limit);
    D.$('#pref-autobind').checked = !!prefs.autobind;
    D.$('#pref-animate').checked = !!prefs.animate;
  }

  function wire() {
    var save = D.$('#btn-ai-save');
    if (save) {
      save.addEventListener('click', function () {
        var cfg = currentAiConfig();
        AI.saveConfig(cfg);
        setAiStatus('已保存（只存在本机浏览器）');
        notifyCloudState();
        D.toast('云端配置已保存');
      });
    }

    var test = D.$('#btn-ai-test');
    if (test) {
      test.addEventListener('click', function () {
        var cfg = currentAiConfig();
        setAiStatus('测试中…');
        AI.testConnection(cfg).then(function (res) {
          if (res.ok) {
            setAiStatus('连接成功，可用模型 ' + (res.models || []).length + ' 个');
          } else {
            setAiStatus('失败：' + res.error, true);
          }
        });
      });
    }

    var clear = D.$('#btn-ai-clear');
    if (clear) {
      clear.addEventListener('click', function () {
        AI.clearConfig();
        fillAiForm();
        notifyCloudState();
        setAiStatus('已清除');
      });
    }

    var limit = D.$('#pref-limit');
    if (limit) {
      limit.addEventListener('change', function () {
        prefs.limit = Number(limit.value);
        savePrefs();
        D.toast('处理长边上限：' + prefs.limit + ' px');
      });
    }
    var autobind = D.$('#pref-autobind');
    if (autobind) {
      autobind.addEventListener('change', function () {
        prefs.autobind = autobind.checked; savePrefs();
      });
    }
    var animate = D.$('#pref-animate');
    if (animate) {
      animate.addEventListener('change', function () {
        prefs.animate = animate.checked; savePrefs();
      });
    }

    var reset = D.$('#btn-reset-all');
    if (reset) {
      reset.addEventListener('click', function () {
        if (!window.confirm('清空本地设置（云端凭据 + 偏好）？素材本来就不落盘。')) return;
        try {
          localStorage.removeItem(PREFS_KEY);
          AI.clearConfig();
        } catch (e) { /* ignore */ }
        loadPrefs();
        fillPrefsForm();
        fillAiForm();
        notifyCloudState();
        setAiStatus('已清空');
        D.toast('本地设置已清空');
      });
    }
  }

  loadPrefs();

  window.CS_UI = window.CS_UI || {};
  window.CS_UI.settings = {
    prefs: prefs,
    wire: wire,
    fillPrefsForm: fillPrefsForm,
    fillAiForm: fillAiForm,
    notifyCloudState: notifyCloudState,
    currentAiConfig: currentAiConfig,
    setAiStatus: setAiStatus
  };
})();
