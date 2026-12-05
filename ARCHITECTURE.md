# 架构 · Cursor Studio v2

目标：**任何图片进来，都能得到一个能用的、好看的 Windows 光标**；过程由 agent 自动决策并解释，
用户可以一句话改稿；不联网也能工作，填了 API key 就用云端视觉模型升级。

## 分层

```
浏览器
├── ui/          纯 DOM 视图，不含算法
├── core/        状态、路由、持久化、DOM 小工具
└── engine/      纯函数为主，可在 Node 里单测
     ├── pixmap.js    位图基础操作（缩放、模糊、形态学、包围盒）
     ├── analyze.js   背景分类、清晰度、对比度、质量门槛
     ├── saliency.js  显著性图 → 主体框 → 焦点
     ├── segment.js   抠图（透明/纯色/渐变/复杂四类背景）与去白边
     ├── stylize.js   把主体渲染成 512 母版：描边、阴影、底板、单色、像素化
     ├── hotspot.js   按槽位类型推热点
     ├── cur.js       .cur / .ani / .zip 编码（v1 保留，已通过 Windows API 验收）
     ├── theme.js     整包主题：Cursors/、scheme.json、install.ps1、install.inf、说明
     ├── agent.js     分析→规划→执行→解释，以及中文改稿
     └── ai.js        可选云端视觉模型（OpenAI 兼容），失败自动降级本地
```

**硬约束**：不引入任何 npm 依赖（这台机器装不了包），全部零依赖、可直接双击 `index.html` 运行。
因此算法一律用 `Uint8ClampedArray` + 手写像素循环，不依赖 canvas 的高级滤镜。

## 位图约定

所有引擎函数吃/吐同一种结构，方便 Node 里跑：

```js
{ w, h, data: Uint8ClampedArray /* RGBA, 非预乘 */ }
```

蒙版是 `Uint8Array(w*h)`，0..255 表示不透明度。所有缩放用**面积平均 + 预乘 alpha**，
否则缩小时透明边缘会发黑（v1 的老问题）。

## 分析结果

```js
AnalyzeResult = {
  ok, issues: [{ level:'error'|'warn', code, message }],
  background: { kind:'transparent'|'solid'|'gradient'|'complex', color:[r,g,b], spread },
  quality: { sharpness, contrast, subjectRatio, palette },
  subject: { x, y, w, h },        // 原图像素坐标
  focal: { u, v }                 // 主体框内 0..1
}
```

## Agent

`agent.plan(asset)` 产出一条**可显示的执行流水线**，每步都有 `title / status / reason`：

1. 校验与规范化（尺寸、格式、EXIF、透明通道）
2. 背景判定 → 选择抠图策略
3. 显著性 → 主体框与焦点
4. 风格决策 → 依据调色板复杂度/边缘密度选预设（`flat` / `photo` / `pixel` / `line`）
5. 热点推断 → 依据槽位类型
6. 槽位编排 → 哪些槽位优先绑定、是否做成动画
7. 生成校验 → 逐尺寸渲染并检查可读性（小尺寸是否糊成一团）

每一步都带 `reason`，直接显示给用户看——这就是"像 agent"的关键：**让人看见它为什么这么决定**。

改稿：`agent.revise(intent)` 接受中文指令，解析成 `{kind, params}` 后套用到状态并回一句话解释。

## 云端模型（可选）

`ai.js` 走 OpenAI 兼容的 `/chat/completions`（可配 baseURL/model），把图片缩到 512 长边后
以 data URL 传入，要求返回严格 JSON：

```json
{ "subject": {"x":0.1,"y":0.2,"w":0.6,"h":0.5}, "removeBackground": true,
  "style": "flat|photo|pixel|line", "palette": ["#fff"], "hotspot": {"u":0.2,"v":0.1},
  "notes": "为什么这么建议" }
```

任何异常（无 key、超时、JSON 不合法）都记录到 agent 步骤里并降级本地，绝不阻塞出图。

## 验收

- `node test/engine.test.js`：引擎纯函数（缩放、抠图、显著性、风格化、编码结构）
- `test/run-all.ps1`：原有四步 + Windows API 真机载入
- `test/cdp-selftest.js`：无头 Chrome 跑真实页面，回收 JS 异常并截图
