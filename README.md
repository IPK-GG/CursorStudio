# Cursor Studio · 创意光标

把任意图片变成 Windows 鼠标光标。**纯前端、零依赖、全程本地**——图片不上传，生成的
`.cur` / `.ani` 是 Windows 原生格式，装完不需要任何常驻软件。

## 直接用

双击 `index.html` 就能用（File 协议即可，不需要起服务器）。

1. 左上角「＋ 添加图片」，或把图片拖进左栏
2. 点一张素材把它拿起来 → 点右边任意槽位贴上去（拖拽也行）
3. 拖预览画布上的十字，调热点（鼠标的"点击位置"）
4. 右侧「下载整套主题 .zip」，解压后双击 `安装.cmd`

## 它能做什么

- 17 个 Windows 光标槽位：Arrow / Help / AppStarting / Wait / Crosshair / IBeam /
  NWPen / No / SizeNS / SizeWE / SizeNWSE / SizeNESW / SizeAll / UpArrow / Hand /
  Pin / Person
- 静态光标打包 **32–256 七档**尺寸，高 DPI 和缩放都不糊
- 多张素材串成动画帧，导出 `.ani`；帧率可调，导出时按帧率写成 RIFF 的 `rate`
- 自动抠背景：只抠**和图像边缘连通**的底色，白色肚子、眼睛不会被误伤；边缘羽化 +
  反混合消掉白边
- 自动热点：箭头类找最靠左上的不透明像素，手型找指尖，其余居中
- 右侧「试一下」区把当前槽位实时做成 CSS cursor，鼠标移上去就能感受

## 生成的是什么

| 文件 | 说明 |
| --- | --- |
| `*.cur` | 静态光标。≤64 用 DIB（BITMAPINFOHEADER + XOR 图 + AND 掩码），≥128 用 PNG 压缩条目（Vista+ 支持，体积小十倍） |
| `*.ani` | 动画光标。RIFF/ACON，5 档尺寸 32/48/64/96/128，≥96 用 PNG。DIB 单帧一旦超过 ~132 KB，user32 会拒绝载入整个 `.ani`，所以大尺寸一律走 PNG |
| 主题 zip | `Cursors/*.cur|ani` + `scheme.json` + `install.ps1` + `安装.cmd` / `卸载.cmd` + `使用说明.txt` |

安装脚本写 `HKCU\Control Panel\Cursors`，文件装在 `%LOCALAPPDATA%\Cursors\<方案名>`，
**不需要管理员权限**，安装前会把当前指针设置导出成 `.reg` 备份到
`%LOCALAPPDATA%\Cursors\_backup`，「卸载.cmd」会还原最近一次备份。

## 目录结构

```
index.html        界面骨架（三栏：素材库 / 槽位+编辑器 / 试一下+导出）
style.css         全部样式，深色主题，1100px 以下单栏
src/cur.js        .cur / .ani / .zip 编码器（无 DOM 依赖，浏览器和 Node 都能用）
src/app.js        界面逻辑：图片处理、抠底、热点、渲染、导出、自检
test/             验收脚本（见下）
```

## 验收

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1
```

四步全过才算通过；加 `-Browser` 会多跑一步浏览器自检（需要本机 Chrome，且不能在受限沙箱里跑）：

| 步骤 | 脚本 | 验什么 |
| --- | --- | --- |
| 静态检查 | `test/static-check.js` | 从 `app.js` 抽出 `INSTALL_PS1` 落盘；交叉检查 HTML 的 id 与 `$('#..')` 引用，缺一个就报错 |
| 编码 | `test/node-test.js` | 生成 7 档 DIB / 混合 PNG 的 `.cur`、8 帧 `.ani`、含中文名的 zip |
| 真机 API | `test/win-verify.py` | `LoadCursorFromFileW` 能否载入、`GetIconInfo` 读回的热点对不对、`LoadImageW` 指定 48–256 是否真拿到该尺寸（验证 PNG 条目没被忽略）、zip CRC |
| 安装脚本 | `test/installer-test.ps1` | 用内存桩顶掉注册表读写和 `SPI_SETCURSORS`，真实执行生成的 `install.ps1`：3 槽位的部分安装、17 槽位全绑定时的方案串（17 段、绝对路径、无空段、`Scheme Source=2`、默认值=方案名） |
| 浏览器 | `test/cdp-selftest.js` | 通过 DevTools 协议驱动无头 Chrome 打开 `index.html?selftest=1`，等页面自检跑完并回收 JS 异常；顺带截 `ui.png`（整页）和 `frames-ui.png`（动画帧那块） |

`index.html?selftest=1` 会在浏览器里跑一遍完整链路（导入 → 抠底 → 热点 →
`.cur`/`.ani`/zip 结构），结果写进页面顶部黑底的 `<pre>`，标题变成
`SELFTEST-PASS` / `SELFTEST-FAIL`，方便无头浏览器验收。

`test/ani-bisect*.js` 是当初定位「`.ani` 多大 Windows 才肯载入」的探针脚本，产物在
`test/out/variants*`，留作记录。

## 已知边界

- `.ani` 帧数上限 30；尺寸到 128 为止，再大 Windows 容易整包拒绝载入
- 部分安装（未绑满 17 个槽位）时不会注册 Windows 指针"方案"，只直接应用已绑定的槽位；
  没绑的槽位保持系统默认
- 抠背景假设底色是四角附近的纯色；渐变背景需要手动关掉「自动抠背景」
