/*!
 * appearance.js —— 亮色 / 暗色主题切换
 *
 * 存 localStorage；默认跟随系统（prefers-color-scheme）。
 * 切换只改 <html data-theme="...">，配色全在 CSS 变量里。
 */
(function () {
  'use strict';

  var KEY = 'cursor-studio.theme';   // light | dark | auto
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; }
  }

  function resolve(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return mq && mq.matches ? 'dark' : 'light';
  }

  function apply(mode) {
    var actual = resolve(mode);
    root.setAttribute('data-theme', actual);
    var btn = document.getElementById('btn-theme');
    if (btn) {
      btn.textContent = actual === 'dark' ? '☀️' : '🌙';
      btn.title = actual === 'dark' ? '切换到亮色' : '切换到暗色';
      btn.setAttribute('aria-label', btn.title);
    }
  }

  function set(mode) {
    try { localStorage.setItem(KEY, mode); } catch (e) { /* ignore */ }
    apply(mode);
  }

  function toggle() {
    var actual = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    set(actual === 'dark' ? 'light' : 'dark');
  }

  function mount() {
    var host = document.querySelector('.topbar') || document.body;
    var btn = document.getElementById('btn-theme');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'btn-theme';
      btn.type = 'button';
      btn.className = 'btn btn-ghost theme-toggle';
      btn.addEventListener('click', toggle);
      host.appendChild(btn);
    }
    apply(stored());
  }

  if (mq && mq.addEventListener) {
    mq.addEventListener('change', function () { if (stored() === 'auto') apply('auto'); });
  }

  window.CS_UI = window.CS_UI || {};
  window.CS_UI.appearance = {
    set: set,
    toggle: toggle,
    mode: stored,
    actual: function () { return root.getAttribute('data-theme') || 'light'; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
