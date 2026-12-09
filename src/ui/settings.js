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
    autobindMode: 'all',
    gatewayUrl: '',
    gatewayToken: '',
    aiPerSlot: true,
    autoExport: true,
    autoGenerate: false,
    composeGlyph: true,
    strictFullBody: true,
    animate: true
  };

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        var stored = JSON.parse(raw);
        if (!stored.autobindMode && stored.autobind === false) stored.autobindMode = 'current';
        Object.assign(prefs, stored);
      }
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

  function envConfig() {
    return window.CS && window.CS.env ? window.CS.env.get() : null;
  }

  function gatewayUrl() {
    var env = envConfig();
    return env && env.ai && env.ai.gatewayUrl ? env.ai.gatewayUrl : '';
  }

  /**
   * 按环境收口设置页：
   *  - 生产/预发布：不暴露 key 输入，云端增强走部署方网关
   *  - 测试环境：关闭云端增强（避免 CI 产生费用）
   */
  function applyEnvPolicies() {
    var env = envConfig();
    if (!env) return;
    var allowCloud = env.features.cloudEnhance !== false;
    var allowLocalKey = env.features.localKeyStorage !== false;
    var gateway = gatewayUrl();

    var cloudCard = D.$('#ai-enabled') ? D.$('#ai-enabled').closest('.card') : null;
    var keyField = D.$('#ai-key') ? D.$('#ai-key').closest('.field') : null;
    var baseField = D.$('#ai-base') ? D.$('#ai-base').closest('.field') : null;
    var modelField = D.$('#ai-model') ? D.$('#ai-model').closest('.field') : null;
    var enabledField = D.$('#ai-enabled') ? D.$('#ai-enabled').closest('.field') : null;
    var save = D.$('#btn-ai-save');
    var test = D.$('#btn-ai-test');
    var clear = D.$('#btn-ai-clear');

    if (!allowCloud) {
      if (cloudCard) cloudCard.hidden = true;
      return;
    }

    if (!allowLocalKey) {
      // 预发布/生产：前端永远不接触 key
      [keyField, baseField, modelField, enabledField].forEach(function (f) { if (f) f.hidden = true; });
      [save, test, clear].forEach(function (b) { if (b) b.hidden = true; });
      if (!gateway) {
        // 连网关都没配，这块配置对使用者毫无意义，整块藏掉
        if (cloudCard) cloudCard.hidden = true;
      } else {
        setAiStatus('网关模式：由部署方托管凭据，无需填写 key');
      }
    }
  }

  function notifyCloudState() {
    var cfg = AI.loadConfig();
    var env = envConfig();
    var gateway = gatewayUrl();
    var allowed = !env || env.features.cloudEnhance !== false;
    var allowLocalKey = !env || env.features.localKeyStorage !== false;
    var btn = D.$('#btn-cloud');
    var note = D.$('#cloud-note');
    var row = document.querySelector('.cloud-row');

    var sameOrigin = /^https?:$/.test(location.protocol) && !gateway;
    var ready = allowed && (gateway || sameOrigin || (allowLocalKey && cfg.enabled && cfg.apiKey));
    // 既没网关、又不许前端存 key：这个能力在本环境就是不可用的，整行藏掉，不写误导文案
    var usable = allowed && (gateway || allowLocalKey);

    if (btn) {
      btn.disabled = true;
      btn.hidden = !allowed;
    }
    if (row) row.hidden = !usable;
    if (note) {
      if (!allowed) note.textContent = '本环境已关闭云端增强';
      else if (gateway) note.textContent = '经部署方网关调用（前端不接触 key，仍会产生费用）';
      else if (cfg.enabled && cfg.apiKey) note.textContent = '会把缩略图发给 ' + (cfg.model || '你的模型') + '（每次一张，产生费用）';
      else note.textContent = '在本机设置里填 API key 后可启用（会产生费用）';
    }
    if (btn && ready) btn.disabled = false;
  }

  function fillPrefsForm() {
    D.$('#pref-limit').value = String(prefs.limit);
    if (D.$('#pref-autobind-mode')) D.$('#pref-autobind-mode').value = prefs.autobindMode || 'all';
    if (D.$('#pref-gateway')) D.$('#pref-gateway').value = prefs.gatewayUrl || '';
    if (D.$('#pref-token')) D.$('#pref-token').value = prefs.gatewayToken || '';
    if (D.$('#pref-ai-perslot')) D.$('#pref-ai-perslot').checked = prefs.aiPerSlot !== false;
    if (D.$('#pref-autoexport')) D.$('#pref-autoexport').checked = prefs.autoExport !== false;
    if (D.$('#pref-strictfigure')) D.$('#pref-strictfigure').checked = prefs.strictFullBody !== false;
    if (D.$('#pref-autogen')) D.$('#pref-autogen').checked = !!prefs.autoGenerate;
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
    var autobindMode = D.$('#pref-autobind-mode');
    if (autobindMode) {
      autobindMode.addEventListener('change', function () {
        prefs.autobindMode = autobindMode.value;
        savePrefs();
        D.toast(autobindMode.value === 'all' ? '以后新素材会自动铺满 17 个槽位' : '已改为只绑部分槽位');
      });
    }
    var animate = D.$('#pref-animate');
    if (animate) {
      animate.addEventListener('change', function () {
        prefs.animate = animate.checked; savePrefs();
      });
    }

    var gateway = D.$('#pref-gateway');
    if (gateway) {
      gateway.addEventListener('change', function () {
        prefs.gatewayUrl = gateway.value.trim();
        savePrefs();
        D.toast(prefs.gatewayUrl ? 'AI 网关：' + prefs.gatewayUrl : 'AI 网关：使用当前站点同源');
      });
    }

    var tokenInput = D.$('#pref-token');
    if (tokenInput) {
      tokenInput.addEventListener('change', function () {
        prefs.gatewayToken = tokenInput.value.trim();
        savePrefs();
        D.toast(prefs.gatewayToken ? '网关令牌已保存（仅本机）' : '已清除网关令牌');
      });
    }

    var perSlot = D.$('#pref-ai-perslot');
    if (perSlot) {
      perSlot.addEventListener('change', function () {
        prefs.aiPerSlot = perSlot.checked;
        savePrefs();
        D.toast(prefs.aiPerSlot ? 'AI：每个槽位单独生成（17 次调用）' : 'AI：6 个姿势复用（6 次调用）');
      });
    }

    var autoExport = D.$('#pref-autoexport');
    if (autoExport) {
      autoExport.addEventListener('change', function () {
        prefs.autoExport = autoExport.checked;
        savePrefs();
        D.toast(prefs.autoExport ? '生成完成后会自动下载主题包' : '生成后需手动点导出');
      });
    }

    var autoGen = D.$('#pref-autogen');
    if (autoGen) {
      autoGen.addEventListener('change', function () {
        prefs.autoGenerate = autoGen.checked;
        savePrefs();
        D.toast(prefs.autoGenerate ? '以后上传后会自动生成' : '以后上传后需要点「生成」');
      });
    }

    var strictFig = D.$('#pref-strictfigure');
    if (strictFig) {
      strictFig.addEventListener('change', function () {
        prefs.strictFullBody = strictFig.checked;
        savePrefs();
        D.toast(prefs.strictFullBody ? '已开启：只接受全身图' : '已关闭全身校验');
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
    gatewayUrl: function () { return prefs.gatewayUrl || ''; },
    gatewayToken: function () { return prefs.gatewayToken || ''; },
    wire: wire,
    fillPrefsForm: fillPrefsForm,
    fillAiForm: fillAiForm,
    applyEnvPolicies: applyEnvPolicies,
    notifyCloudState: notifyCloudState,
    currentAiConfig: currentAiConfig,
    setAiStatus: setAiStatus
  };
})();
