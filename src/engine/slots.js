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

  /**
   * 文件名 → 槽位。批量导入时按这个自动归位，省掉一个个点。
   * 顺序很关键：更具体的词要排在前面（handwriting 不能被 hand 抢走）。
   */
  var MATCHERS = [
    { re: /handwriting|nwpen|pen|手写|笔/i, id: 'NWPen' },
    { re: /unavailable|forbidden|\bno\b|不可用|禁止/i, id: 'No' },
    { re: /working_in_background|appstarting|background|后台/i, id: 'AppStarting' },
    { re: /alternate|uparrow|up_arrow|候选/i, id: 'UpArrow' },
    { re: /diagonal.*nwse|nwse|左上右下|对角.*↖/i, id: 'SizeNWSE' },
    { re: /diagonal.*nesw|nesw|右上左下|对角.*↗/i, id: 'SizeNESW' },
    { re: /vertical|size_?ns|垂直/i, id: 'SizeNS' },
    { re: /horizontal|size_?we|水平/i, id: 'SizeWE' },
    { re: /precision|crosshair|cross|精确|准星/i, id: 'Crosshair' },
    { re: /text|ibeam|beam|文本/i, id: 'IBeam' },
    { re: /link|hand|链接|手型|手指/i, id: 'Hand' },
    { re: /location|pin|位置|定位/i, id: 'Pin' },
    { re: /person|人员|人物/i, id: 'Person' },
    { re: /busy|wait|loading|忙碌|转圈|等待/i, id: 'Wait' },
    { re: /move|sizeall|size_all|移动/i, id: 'SizeAll' },
    { re: /help|question|帮助/i, id: 'Help' },
    { re: /normal|arrow|默认|正常|select/i, id: 'Arrow' }
  ];

  /** 猜这个文件名对应哪个槽位；猜不到返回 null */
  function guessSlotFromName(name) {
    var base = String(name || '').replace(/\.[a-z0-9]+$/i, '');
    for (var i = 0; i < MATCHERS.length; i++) {
      if (MATCHERS[i].re.test(base)) return MATCHERS[i].id;
    }
    return null;
  }

  return {
    SLOTS: SLOTS, ORDER: ORDER, ESSENTIAL: ESSENTIAL,
    byId: byId, defaultMapping: defaultMapping, guessSlotFromName: guessSlotFromName
  };
});
