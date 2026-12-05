/*!
 * theme.js —— 光标文件组装 + 整套主题打包（含 install.inf 右键安装）
 *
 * 环境无关：PNG 条目编码由调用方注入 encodePng(pixmap) → Uint8Array（可异步）。
 * 浏览器传 canvas 编码，Node 传 png.js。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../cur.js'), require('./pixmap.js'), require('./slots.js'));
  } else {
    root.CS = root.CS || {};
    root.CS.theme = factory(root.CS.cur, root.CS.pixmap, root.CS.slots);
  }
})(typeof self !== 'undefined' ? self : this, function (F, P, S) {
  'use strict';

  var SIZES_STATIC = [32, 48, 64, 96, 128, 192, 256];
  var SIZES_ANIM = [32, 48, 64, 96, 128];
  var PNG_FROM_STATIC = 128;
  var PNG_FROM_ANIM = 96;

  /* -------------------------------------------------------- 光标组装 */

  /**
   * master: {w,h,data} 512 母版；hotspot: {x,y} 母版像素
   * 返回 entries 供 cur.buildCur 用。
   */
  function buildEntries(master, hotspot, opts) {
    var o = opts || {};
    var sizes = o.sizes || SIZES_STATIC;
    var pngFrom = o.pngFrom == null ? PNG_FROM_STATIC : o.pngFrom;
    var encodePng = o.encodePng;

    return Promise.all(sizes.map(function (s) {
      var small = P.resize(master, s, s);
      var k = s / master.w;
      var hx = Math.min(s - 1, Math.max(0, Math.round(hotspot.x * k)));
      var hy = Math.min(s - 1, Math.max(0, Math.round(hotspot.y * k)));
      if (s >= pngFrom && encodePng) {
        return Promise.resolve(encodePng(small)).then(function (png) {
          return { w: s, h: s, hx: hx, hy: hy, data: png };
        });
      }
      return { w: s, h: s, hx: hx, hy: hy, data: F.buildDib(small.data, s, s) };
    })).then(function (list) {
      return F.buildCur(list);
    });
  }

  function buildAni(frames, opts) {
    var o = opts || {};
    var jiffy = Math.max(1, Math.round(60 / (o.fps || 8)));
    return F.buildAni(frames, {
      jiffy: jiffy,
      name: o.name || 'Cursor Studio',
      author: o.author || 'Cursor Studio'
    });
  }

  /* ------------------------------------------------------------ 安装 */

  var SLOT_ORDER_TEXT = "'" + S.ORDER.join("','") + "'";

  function installPs1(schemeName, slotMap) {
    return [
      '# Cursor Studio 生成的主题 —— 安装 / 卸载脚本',
      '# 用法：右键「使用 PowerShell 运行」，或双击 安装.cmd',
      '#      卸载：install.ps1 -Uninstall',
      '#      另一种装法：右键 install.inf → 安装（会在「指针」方案里多出一套）',
      'param([switch]$Uninstall)',
      "$ErrorActionPreference = 'Stop'",
      '',
      '$here = Split-Path -Parent $MyInvocation.MyCommand.Path',
      '$meta = Get-Content (Join-Path $here "scheme.json") -Raw -Encoding UTF8 | ConvertFrom-Json',
      'if (-not $meta.name) { $meta.name = "我的光标" }',
      '',
      "$root = 'HKCU:\\Control Panel\\Cursors'",
      '$dest = Join-Path $env:LOCALAPPDATA ("Cursors\\" + $meta.name)',
      "$bk = Join-Path $env:LOCALAPPDATA 'Cursors\\_backup'",
      '',
      'Add-Type -Namespace CursorStudio -Name Native -MemberDefinition @"',
      '  [System.Runtime.InteropServices.DllImport("user32.dll")]',
      '  public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);',
      '"@ -ErrorAction SilentlyContinue',
      'function Apply-Cursors { [void][CursorStudio.Native]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 0) }',
      '',
      'if ($Uninstall) {',
      '  $f = Get-ChildItem $bk -Filter "cursors-*.reg" -ErrorAction SilentlyContinue |',
      '       Sort-Object LastWriteTime -Descending | Select-Object -First 1',
      '  if ($f) { & reg.exe import $f.FullName | Out-Null; Write-Host "已还原安装前的指针设置" }',
      '  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }',
      '  $sk = Join-Path $root "Schemes"',
      '  if (Test-Path $sk) { Remove-ItemProperty -Path $sk -Name $meta.name -ErrorAction SilentlyContinue }',
      '  Apply-Cursors',
      '  Write-Host "已卸载。"',
      '  exit 0',
      '}',
      '',
      '# 1. 备份当前指针设置（每次安装留一份，卸载取最近一份）',
      'New-Item -ItemType Directory -Force -Path $bk | Out-Null',
      '$stamp = Get-Date -Format "yyyyMMdd-HHmmss"',
      '& reg.exe export "HKCU\\Control Panel\\Cursors" (Join-Path $bk "cursors-$stamp.reg") /y | Out-Null',
      '',
      '# 2. 复制光标文件',
      'New-Item -ItemType Directory -Force -Path $dest | Out-Null',
      'Get-ChildItem (Join-Path $here "Cursors") -File | Copy-Item -Destination $dest -Force',
      'Write-Host ("已复制 " + (Get-ChildItem $dest -File).Count + " 个光标")',
      '',
      '# 3. 写注册表：每个槽位一个值，再拼「方案」串',
      '$order = @(' + SLOT_ORDER_TEXT + ')',
      '$list = @()',
      '$bound = 0',
      'foreach ($k in $order) {',
      '  $file = $meta.slots.$k',
      '  if ($file) {',
      '    $val = Join-Path $dest $file',
      '    New-ItemProperty -Path $root -Name $k -Value $val -PropertyType ExpandString -Force | Out-Null',
      '    $list += $val',
      '    $bound++',
      '  } else { $list += "" }',
      '}',
      '',
      'if ($bound -eq $order.Count) {',
      '  $sk = Join-Path $root "Schemes"',
      '  if (-not (Test-Path $sk)) { New-Item -Path $sk -Force | Out-Null }',
      '  New-ItemProperty -Path $sk -Name $meta.name -Value ($list -join ",") -PropertyType String -Force | Out-Null',
      '  # 注册表的「默认值」只能用 (default) 写；传空字符串 PowerShell 会直接拒绝',
      "  New-ItemProperty -Path $root -Name '(default)' -Value $meta.name -PropertyType String -Force | Out-Null",
      '  New-ItemProperty -Path $root -Name "Scheme Source" -Value 2 -PropertyType DWord -Force | Out-Null',
      '} else {',
      '  Write-Host ("有 " + ($order.Count - $bound) + " 个槽位未绑定，跳过「方案」注册，只应用已绑定的 " + $bound + " 个")',
      '}',
      '',
      'Apply-Cursors',
      'Write-Host "装好了，动一下鼠标看看。"'
    ].join('\n');
  }

  function installInf(schemeName, slotMap) {
    var safe = String(schemeName).replace(/"/g, '');
    var files = [];
    var list = [];
    S.ORDER.forEach(function (id) {
      var f = slotMap[id];
      if (f) files.push(f);
      list.push(f ? '%10%\\%CUR_DIR%\\' + f : '');
    });
    return [
      '; Cursor Studio 生成 —— 右键本文件 → 安装',
      '[Version]',
      'signature="$CHICAGO$"',
      '',
      '[DefaultInstall]',
      'CopyFiles=Scheme.Cursors,Scheme.Docs',
      'AddReg=Scheme.Reg',
      '',
      '[DefaultInstall.Services]',
      '',
      '[DefaultUninstall]',
      'DelFiles=Scheme.Cursors,Scheme.Docs',
      'DelReg=Scheme.Reg',
      '',
      '[DestinationDirs]',
      'Scheme.Cursors=10,"%CUR_DIR%"',
      'Scheme.Docs=10,"%CUR_DIR%"',
      '',
      '[Scheme.Cursors]',
      files.join('\r\n'),
      '',
      '[Scheme.Docs]',
      '使用说明.txt',
      '',
      '[Scheme.Reg]',
      'HKCU,"Control Panel\\Cursors\\Schemes","' + safe + '",0x00020000,"' + list.join(',') + '"',
      '',
      '[Scheme.Reg.Del]',
      'HKCU,"Control Panel\\Cursors\\Schemes","' + safe + '"',
      '',
      '[Strings]',
      'CUR_DIR="Cursors\\' + safe + '"',
      ''
    ].join('\r\n');
  }

  function cmdFiles() {
    return {
      install: '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"\r\necho.\r\npause\r\n',
      uninstall: '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall\r\necho.\r\npause\r\n'
    };
  }

  function readmeText(schemeName, boundCount, total) {
    return [
      'Cursor Studio 导出的光标主题：' + schemeName,
      '',
      '包含：',
      '  Cursors\\      光标文件（.cur 静态 / .ani 动画）',
      '  scheme.json   槽位对照表，安装脚本靠它工作',
      '  install.inf   右键「安装」用（把方案注册进「指针」下拉框）',
      '  masters\\      1024px 母版（已套用当前样式，方便二次修改）',
      '  总览.png      17 个状态与热点位置一览（红叉＝热点）',
      '  manifest.json 规格与热点表',
      '  状态映射表.csv 可直接用 Excel 打开',
      '',
      '安装（任选一种）：',
      '  A. 双击「安装.cmd」，或在 PowerShell 里运行 install.ps1',
      '     · 不需要管理员权限，文件装在 %LOCALAPPDATA%\\Cursors\\' + schemeName,
      '     · 装之前自动把当前指针设置备份到 %LOCALAPPDATA%\\Cursors\\_backup',
      '     · 装完立即生效，不用注销',
      '  B. 右键 install.inf → 安装（可能弹 UAC），',
      '     然后：控制面板 → 鼠标 → 指针 → 方案下拉框里选「' + schemeName + '」',
      '',
      '卸载：双击「卸载.cmd」（会还原最近一次备份的指针设置）',
      '',
      '手动安装：',
      '  控制面板 → 鼠标 → 指针 → 浏览，逐个槽位指到 Cursors 目录里对应的文件，另存为方案。',
      '',
      '本次绑定 ' + boundCount + ' / ' + total + ' 个槽位；未绑定的槽位保持系统默认。',
      ''
    ].join('\r\n');
  }

  function utf8Bom(str) {
    var body = new TextEncoder().encode(str);
    var out = new Uint8Array(body.length + 3);
    out[0] = 0xef; out[1] = 0xbb; out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  function utf8(str) {
    return new TextEncoder().encode(str);
  }

  /**
   * 打包整套主题。
   * items: [{ id, frames: [masterPixmap], hotspot: {x,y}, fps }]
   * 返回 { bytes, files }
   */
  function buildThemeZip(schemeName, items, opts) {
    var o = opts || {};
    var encodePng = o.encodePng;
    var files = [];
    var slotMap = {};

    var chain = Promise.resolve();
    items.forEach(function (item) {
      chain = chain.then(function () {
        var animated = item.frames.length > 1;
        var sizes = animated ? SIZES_ANIM : SIZES_STATIC;
        var pngFrom = animated ? PNG_FROM_ANIM : PNG_FROM_STATIC;
        var ext = animated ? '.ani' : '.cur';
        var name = item.id + ext;

        var one = buildEntries(item.frames[0], item.hotspot, {
          sizes: sizes, pngFrom: pngFrom, encodePng: encodePng
        });
        if (!animated) {
          return one.then(function (bytes) {
            files.push({ name: 'Cursors/' + name, data: bytes });
            slotMap[item.id] = name;
          });
        }
        var rest = item.frames.slice(1).map(function (m) {
          return buildEntries(m, item.hotspot, { sizes: sizes, pngFrom: pngFrom, encodePng: encodePng });
        });
        return Promise.all([one].concat(rest)).then(function (curs) {
          var ani = buildAni(curs, { fps: item.fps || 8, name: schemeName });
          files.push({ name: 'Cursors/' + name, data: ani });
          slotMap[item.id] = name;
        });
      });
    });

    return chain.then(function () {
      var json = JSON.stringify({ name: schemeName, slots: slotMap }, null, 2);
      files.push({ name: 'scheme.json', data: utf8(json) });
      files.push({ name: 'install.ps1', data: utf8Bom(installPs1(schemeName, slotMap)) });
      files.push({ name: 'install.inf', data: utf8Bom(installInf(schemeName, slotMap)) });
      var cmd = cmdFiles();
      files.push({ name: '安装.cmd', data: utf8(cmd.install) });
      files.push({ name: '卸载.cmd', data: utf8(cmd.uninstall) });
      files.push({
        name: '使用说明.txt',
        data: utf8Bom(readmeText(schemeName, Object.keys(slotMap).length, S.SLOTS.length))
      });
      // 调用方可追加配套文件（总览图 / 1024 母版 / manifest / 状态映射表）
      (o.extraFiles || []).forEach(function (f) { files.push(f); });
      return { bytes: F.buildZip(files), files: files };
    });
  }

  return {
    SIZES_STATIC: SIZES_STATIC,
    SIZES_ANIM: SIZES_ANIM,
    PNG_FROM_STATIC: PNG_FROM_STATIC,
    PNG_FROM_ANIM: PNG_FROM_ANIM,
    buildEntries: buildEntries,
    buildAni: buildAni,
    installPs1: installPs1,
    installInf: installInf,
    readmeText: readmeText,
    buildThemeZip: buildThemeZip
  };
});
