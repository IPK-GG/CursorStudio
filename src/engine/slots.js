/*!
 * slots.js —— 17 个 Windows 光标槽位定义
 *
 * id 必须和注册表 HKCU\Control Panel\Cursors 下的值名一致，顺序也必须一致
 * （Windows 的「方案」字符串就是按这个顺序拼逗号）。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else {
    root.CS = root.CS || {};
    root.CS.slots = mod;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SLOTS = [
    { id: 'Arrow', label: '正常选择', hint: '箭头尖端', kind: 'tip-topleft', frameKind: 'static', essential: true },
    { id: 'Help', label: '帮助选择', hint: '箭头 + 问号', kind: 'tip-topleft', frameKind: 'static', essential: false },
    { id: 'AppStarting', label: '后台运行', hint: '指针 + 沙漏', kind: 'tip-topleft', frameKind: 'animated', essential: false },
    { id: 'Wait', label: '忙碌', hint: '转圈/沙漏', kind: 'center', frameKind: 'animated', essential: true },
    { id: 'Crosshair', label: '精确选择', hint: '十字中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'IBeam', label: '文本选择', hint: '竖线中点', kind: 'center', frameKind: 'static', essential: true },
    { id: 'NWPen', label: '手写', hint: '笔尖', kind: 'tip-topleft', frameKind: 'static', essential: false },
    { id: 'No', label: '不可用', hint: '圆圈中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'SizeNS', label: '垂直调整', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'SizeWE', label: '水平调整', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'SizeNWSE', label: '对角调整 ↖↘', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'SizeNESW', label: '对角调整 ↗↙', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'SizeAll', label: '移动', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'UpArrow', label: '候选', hint: '顶部尖端', kind: 'tip-top', frameKind: 'static', essential: false },
    { id: 'Hand', label: '链接选择', hint: '指尖', kind: 'tip-top', frameKind: 'static', essential: true },
    { id: 'Pin', label: '位置选择', hint: '中心', kind: 'center', frameKind: 'static', essential: false },
    { id: 'Person', label: '人员选择', hint: '中心', kind: 'center', frameKind: 'static', essential: false }
  ];

  var ORDER = SLOTS.map(function (s) { return s.id; });
  var ESSENTIAL = SLOTS.filter(function (s) { return s.essential; }).map(function (s) { return s.id; });

  function byId(id) {
    for (var i = 0; i < SLOTS.length; i++) if (SLOTS[i].id === id) return SLOTS[i];
    return null;
  }

  /** 一个「最小可用」的默认绑定：箭头 + 文本 + 链接 + 忙碌 */
  function defaultMapping() {
    return ESSENTIAL.slice();
  }

  return { SLOTS: SLOTS, ORDER: ORDER, ESSENTIAL: ESSENTIAL, byId: byId, defaultMapping: defaultMapping };
});
