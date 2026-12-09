# Cursor Studio · 创意光标

[![CI](https://github.com/IPK-GG/CursorStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/IPK-GG/CursorStudio/actions/workflows/ci.yml)
[![Deploy](https://github.com/IPK-GG/CursorStudio/actions/workflows/deploy.yml/badge.svg)](https://github.com/IPK-GG/CursorStudio/actions/workflows/deploy.yml)
[![在线体验](https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-ipk--gg.github.io-2f8f5b)](https://ipk-gg.github.io/CursorStudio/)

把**任意图片**变成一套能用的 Windows 鼠标光标。不是"上传到服务器跑一下再下载"，
而是一条跑在浏览器里的流水线：**看懂图片 → 抠出主体 → 定风格 → 推热点 → 出一整套主题**，
每一步都告诉你它为什么这么决定；不满意，一句话就能改。

- 纯前端、零依赖：双击 `index.html` 就能用，不需要 Node、不需要构建、不上传图片
- 不填 API key 也完整可用；填了就把云端视觉模型接进来做更聪明的判断（可选，会产生费用）
- 导出 `.cur` / `.ani` / 整套主题 zip，两种安装方式：脚本 或 **右键 `install.inf` 安装**
- **多素材动画帧**：不同素材依次加成帧（素材卡右下角「＋帧」），可切帧、调顺序、删帧，按帧率实时预览，2 帧以上导出即 `.ani`

> 安装方式参考了 [waverlose/NAIWA-cursors](https://github.com/waverlose/NAIWA-cursors) 那种
> "右键 INF → 选方案"的体验；生成、抠图、风格化全部是自己的实现。

---

## 直接用

```text
双击 index.html
```

1. 左栏拖入 / 粘贴 / 选择图片（PNG / JPG / WebP / GIF 首帧 / BMP / AVIF 都收）
2. 它会自动跑完流水线，并把结果绑到「正常选择 / 文本选择 / 链接选择 / 忙碌」四个常用槽位
3. 右侧槽位随便点，中间调风格；不满意就在左下的输入框里说一句
4. 右上角「导出整套主题 .zip」→ 解压 → 双击 `安装.cmd`，或右键 `install.inf` → 安装

想用本地服务器起也行（ES modules 没用，file:// 就够）：

```powershell
python -m http.server 8080
# 打开 http://127.0.0.1:8080
```

---

## 它怎么把「任意图片」变成光标

| 步骤 | 干了什么 | 关键实现 |
| --- | --- | --- |
| 1 看懂图片 | 背景分类（透明 / 纯色 / 渐变 / 复杂）、尺寸限制、清晰度、对比度、调色板 | 边界像素均值与离散度、Laplacian 方差 |
| 2 抠出主体 | 四类背景四条路，失败自动降级 | 纯色走边界洪泛；渐变边比较边生长；复杂背景**先糊纹理再洪泛**，再不行退颜色聚类；小岛/填洞/最大连通域三大清理 |
| 3 找到主体 | 显著性图 → 主体框 → 视觉焦点 | 颜色离差 + 中心先验 + 边缘密度，**从峰值做区域生长**（避免框到整张图） |
| 4 决定风格 | 扁平 / 像素 / 线稿 / 照片 | 颜色数、饱和度、背景复杂度；浅色主体自动换深描边 |
| 5 推算热点 | 箭头放尖端、手型放指尖、其余居中 | 蒙版最左上 / 最上像素，或几何中心 |
| 6 渲染自检 | 512 母版 + 32px 可读性检查 | 描边 = 膨胀蒙版减原蒙版；阴影 = 模糊蒙版偏移；全部纯像素运算 |

细节上比较在意的几处：

- **缩放用预乘 alpha 的面积平均**，透明边缘缩小时不会发黑、白边不会变灰
- **去白边（despill）**：半透明边缘反混合掉底色，白底图做出来不会带一圈灰边
- **填洞**：被主体包住的"白肚子"不会被当背景挖掉，用的是"从边框走不到的区域"判定
- **`.ani` 的尺寸上限**：≥96px 一律用 PNG 条目，因为单帧 DIB 一旦超过 ~132 KB，user32 会拒绝载入整个动画

---

## 「像 agent」在哪

### 决策是可见的

左栏那条流水线不是装饰：每一步都有 `reason` 和 `detail`，比如

> 纯色背景：从四边洪泛 · 前景占比 17%
> 主体框 173×244（占画面 41%），焦点在主体内 46% / 49%
> 色块少（24 种）、边缘硬，适合「像素」风
> 按「正常选择」的策略找左上尖端，落在主体框内 0% / 0%
> 32px 下主体占 38%，尺寸可用

失败也会说人话（图太小 / 太糊 / 长宽比离谱 / 抠完只剩 6% 不透明……），而不是静默出错。

### 一句话改稿

输入框里说中文，规则解析成参数改动，立刻重渲染：

| 说法 | 效果 |
| --- | --- |
| 描边加粗 / 描边变细 / 去掉描边 | 改描边宽度或关掉 |
| 描边改成红色 | 改描边颜色（白/黑/红/黄/蓝/绿/紫/橙/粉都认） |
| 换成像素风 / 线稿 / 照片 / 扁平 | 切风格预设 |
| 主体大一点 / 小一点 | 调主体占位 |
| 热点放左上 / 顶部尖端 / 居中 | 换热点策略 |
| 加底板 / 去掉底板、打开/去掉阴影 | 开关装饰层 |
| 单色 / 黑白 | 单色化 |
| 像素 8 / 像素化 | 改像素块大小 |
| 保留背景 / 重新抠图 | 开关抠图（会重跑流水线） |
| 帧率 12 / 快一点 / 慢一点 | 动画帧率 |
| **应用到全部槽位** + 上面任意一句 | 对已绑定的所有槽位生效 |

预置了 6 个快捷 chip，点一下就等于说那句话。

---

## 云端模型（可选，会产生费用）

设置页填 OpenAI 兼容接口（`baseURL` / `model` / `apiKey`），
只有你点「云端增强」才会发一次请求，把缩小到 512 长边的图传过去，要求它返回严格 JSON：

```json
{ "usable": true, "removeBackground": true,
  "subject": { "x": 0.1, "y": 0.2, "w": 0.6, "h": 0.5 },
  "style": "pixel", "hotspot": { "u": 0.2, "v": 0.1 },
  "palette": ["#f0a12a"], "notes": "为什么这么选", "risks": ["可能的问题"] }
```

解析失败、超时、没配额…… 一律降级回本地结果并在对话里说明，**不会因为云端挂了就出不了图**。
key 只存在这台浏览器的 `localStorage`。

**费用提醒**：每次点「云端增强」= 一次视觉模型调用，按你自己的接口计费。不点就不花钱。

---

## 上传要求：请用「全身图」

光标最终只有 32–256px，半身/头像做出来会变成"半截人"（下半身是空的）。

- 上传后会做**全身校验**：头身比、宽高比、底部覆盖率三个信号
- 不达标会被拦截，并说明原因（例如"宽高比 1.00，更像头像或方图"）
- 设置页可关闭「严格要求全身图」；关闭后只警告、不拦截
- 没图可试？点素材区的「**试试示例角色（全身）**」，用内置示例直接跑通全流程

**32px 真实预览**：舞台标题旁常驻两个 32px 小图（浅底/深底），
你看到的才是安装后的真实大小，而不是 512px 的母版。

## 模板合成：角色 + 标准符号

右栏的「**用模板合成 17 个（角色 + 符号）**」是"模板路线"的第一步：

- 内置 17 个符号：箭头、I 形、手、沙漏、圆环、十字、禁止、双向箭头、铅笔、问号、定位针、人形
- 上传一张角色图（会先自动抠底），点一下就合成 17 个"角色抱着符号"的贴纸风光标
- 白色贴纸边、投影、热点全部自动；导出的 `总览.png` 与 `masters/` 也是合成结果
- 这是纯前端、零成本的版本；换成 AI 按姿势重画（下一步）会共用同一套符号与合成管线

## 批量做一套（每个光标一张图）

默认一张图铺满 17 个槽位；要做成参考仓库那种「每个状态都不一样」，按下面的命名批量导入即可，
文件名里带角色名就会**自动归位**，互不覆盖：

| 文件名包含 | 归到 | | 文件名包含 | 归到 |
| --- | --- | --- | --- | --- |
| `normal` / `arrow` / `正常` | Arrow | | `precision` / `cross` / `精确` | Crosshair |
| `help` / `帮助` | Help | | `text` / `ibeam` / `文本` | IBeam |
| `background` / `后台` | AppStarting | | `link` / `hand` / `链接` | Hand |
| `busy` / `wait` / `忙碌` | Wait | | `move` / `移动` | SizeAll |
| `vertical` / `垂直` | SizeNS | | `horizontal` / `水平` | SizeWE |
| `nwse` / `diagonal…nwse` | SizeNWSE | | `nesw` / `diagonal…nesw` | SizeNESW |
| `handwriting` / `pen` / `手写` | NWPen | | `alternate` / `候选` | UpArrow |
| `unavailable` / `no` / `不可用` | No | | `location` / `pin` / `位置` | Pin |
| `person` / `人员` | Person | | | |

用法：一次把 17 张图拖进来 → 每张按名字进对应槽位 → 调好风格 → 导出。
名字对不上的图只会进素材库，不会覆盖已有绑定。

## 外观：亮色 / 暗色

顶栏右上角 **🌙 / ☀️** 一键切换，选择记在 localStorage；默认跟随系统 `prefers-color-scheme`。
配色全部走 CSS 变量（`html[data-theme="dark"]`），切换带 0.22s 过渡，预览区在暗色下自动换成深色底。

## 界面语言与风格

- 顶栏右上角 **EN / 中文** 一键切换英文界面（词典 + 实时替换，动态文案也会翻）
- 风格预设从 4 个扩到 6 个：扁平 / 照片 / 像素 / 线稿 / **贴纸** / **卡通**
  - 贴纸 = 粗白边 + 柔和投影，接近 AI 出图那种贴纸感
  - 卡通 = 深色描边 + 轻投影

## 本地视觉模型（Ollama，零费用、离线）

「云端增强」可以完全离线跑：视觉模型和图像模型分开配。

```powershell
ollama pull qwen3-vl:4b-instruct        # 约 3.3 GB，8GB 显存够用

$env:AI_VISION_PROVIDER='ollama'
$env:AI_VISION_BASE_URL='http://127.0.0.1:11434'
$env:AI_VISION_MODEL='qwen3-vl:4b-instruct'
$env:AI_API_KEY='ollama'
node server/gateway.js --port 8787 --provider qwen --model qwen-image-2.0-pro-2026-06-22
```

- 图像仍走百炼/其他云（`AI_PROVIDER`），视觉走本机 Ollama，互不影响
- 实测：本地 4B 首次加载约 180s，之后一次分析约 10s，**0 元**
- 显存 8 GB 建议 4B；16 GB 以上可换 `qwen3-vl:8b-instruct`

## 自己运行（不用再找开发者）

双击 `启动.cmd` 就行。它会：

1. 读取 `.secrets/ai.key`（你自己的百炼 Key）
2. 启动网关，并把网页挂在 `http://127.0.0.1:8787/`
3. 自动打开浏览器

然后：**传图 → 点「AI 换姿势（17 次 ≈ ¥8.5）」→ 确认费用 → 等 8–10 分钟 → 导出整套**。
全程不需要命令行、不需要别人帮忙；关掉那个黑窗口就停止服务、也就不会再产生费用。

第一次用之前只要做一次：

```powershell
mkdir .secrets -Force
Set-Content .secrets\ai.key "<你的百炼 Key>" -NoNewline
```

页面上会显示「AI 网关已连接：qwen-image-2.0-pro-2026-06-22 · 已用 3/60」，
每次点按钮前还会弹确认框告诉你**这次要花多少钱**。

## AI 换姿势（需要网关 + key，会产生费用）

这是"角色按 17 个姿势重画"的路线。关键设计：**AI 只重画 6 个姿势，符号由我们自己画**——
箭头/I形/手这些符号永远由 canvas 精确绘制，32px 下不会糊；AI 负责"角色摆姿势"。

```
浏览器 ──POST /api/pose──▶ 网关（server/gateway.js） ──▶ OpenAI / Gemini
   ▲                            │
   └────── 6 张姿势图 ───────────┘   → 前端用 17 个符号分别合成 → 导出整套
```

**零成本先跑通**（原样返回，只验证管线）：

```powershell
node server/gateway.js --port 8787 --provider mock
# 打开 http://127.0.0.1:8787/  → 传图 → 「AI 换姿势」
```

**接真模型**（示例：OpenAI）：

```powershell
$env:AI_PROVIDER='openai'
$env:AI_API_KEY='sk-...'
$env:AI_MODEL='gpt-image-1'
node server/gateway.js --port 8787
```

支持的供应商（`AI_PROVIDER`，模型用 `AI_MODEL` 覆盖，网关地址可用 `AI_BASE_URL` 改）：

| 供应商 | `AI_PROVIDER` | 默认模型 | 参考单价 | 备注 |
| --- | --- | --- | --- | --- |
| 阿里云百炼（通义千问） | `dashscope` / `qwen` | `qwen-image-edit-plus` | 0.2–0.5 元/张 | 国内支付、延迟低；`qwen-image-edit` 0.3、`qwen-image-edit-max` 0.5 |
| 火山方舟（豆包 SeedEdit） | `volc` / `seededit` | `doubao-seededit-3-0-i2i-250628` | 约 0.2–0.3 元/张 | 指令编辑强，国内支付 |
| OpenAI | `openai` | `gpt-image-1` | 约 $0.04/张 | 角色一致性较好，需外币卡 |
| Google Gemini | `gemini` | `gemini-2.5-flash-image` | 约 $0.039/张 | 快、便宜，需外币卡 |
| 本地 mock | `mock` | — | 0 | 原样返回，联调用 |

按一套 6 张算：Qwen ≈ **1.2 元/套**，SeedEdit ≈ 1.2–1.8 元，OpenAI/Gemini ≈ 1.8 元。价格以各家官网当期为准。
- key 只存在网关进程里，前端永远拿不到；网关带**配额**（`--quota`，默认 60 次/进程）与调用日志
- 成本：一套 = 6 次调用。按 1024px 编辑价（约 $0.04/张）算，**一套约 ¥1.5–3**（以供应商当期价格为准）
- 失败会逐姿势降级：某个姿势失败时用 `hold-front` 顶上，不会整套报废
- **17 宫格进度**：AI 生成时舞台下方显示 17 个格子（排队/生成中/完成/失败 + 缩略图），
  一眼看清还剩几张
- **随时取消**：生成中点「取消」立即停止（已完成保留、未开始不调用、不计费）
- **只重跑失败**：有槽位失败时会出现「只重跑失败（N 个，约 ¥X）」按钮，成功的不再重复计费
- **生成完自动下载**：设置里可开关（默认开），省掉手动导出
- **断点续跑**：生成结果按图片指纹存进 IndexedDB，关掉页面/刷新后重新上传同一张图会自动恢复，
  不用重新等、也不用重新花钱
- **每日预算**：网关支持 `AI_DAILY_BUDGET`（元），当天累计超过上限直接拒绝并提示；
  `/health` 返回 `todaySpend` / `dailyBudget`，页面上能看到今日已花多少
- **结果缓存**：同一张图 + 同一个姿势 + 同一个模型重跑会直接命中 `.cache/ai/`，不再调用供应商、不再计费；
  想强制重抽就删掉缓存目录或设 `AI_CACHE=0`

## 导出的东西

| 文件 | 内容 |
| --- | --- |
| `*.cur` | 静态光标，32 / 48 / 64 / 96 / 128 / 192 / 256 七档；≤64 用 DIB，≥128 用 PNG 压缩条目 |
| `*.ani` | 动画光标，RIFF/ACON，32–128 五档，≥96 用 PNG；可调帧率 |
| `主题.zip` | `Cursors/` + `scheme.json` + `install.ps1` + **`install.inf`** + `安装.cmd` / `卸载.cmd` + `使用说明.txt` + **`总览.png`**（17 状态 + 热点红叉）+ **`masters/`**（1024px 母版）+ **`manifest.json`** + **`状态映射表.csv`** |

两种安装方式：

1. **`安装.cmd` / `install.ps1`**：免管理员，文件装到 `%LOCALAPPDATA%\Cursors\<方案名>`，
   装前自动把当前指针设置导出成 `.reg` 备份，`卸载.cmd` 还原最近一次备份
2. **右键 `install.inf` → 安装**：把方案注册进「鼠标 → 指针」下拉框，再去选一次

未绑定的槽位不会乱写，只应用你实际绑定的那些；17 个全绑定时才会注册成完整"方案"。

---

## 目录结构

```
index.html              单页外壳（工作台 / 设置 / 说明三个视图，hash 路由）
styles/app.css          设计系统：纸感浅色 + 琥珀强调色
src/
  cur.js                .cur / .ani / .zip 编码器（v1 保留，已通过 Windows API 验收）
  engine/
    pixmap.js           缩放（预乘 alpha）、模糊、形态学、包围盒、调色板
    analyze.js          背景分类、清晰度、尺寸限制
    saliency.js         显著性图 → 主体框 → 焦点
    segment.js          四类背景的抠图 + 去白边
    stylize.js          512 母版：描边 / 阴影 / 底板 / 单色 / 像素化
    hotspot.js          按槽位类型推热点
    slots.js            17 个槽位定义（顺序必须和注册表一致）
    theme.js            .cur/.ani 组装 + 主题 zip + install.ps1 + install.inf
    agent.js            流水线编排、决策解释、中文改稿解析
    ai.js               可选云端视觉模型（OpenAI 兼容）
    png.js              最小 PNG 编码器（仅测试用，浏览器走 canvas）
  ui/
    dom.js / draw.js    DOM 糖、canvas 绘制
    env.js              运行时环境配置（读 config/env.json，附带环境徽标）
    app.js              工作台控制器：上传、流水线、槽位、改稿、导出、自检
    settings.js         云端凭据、本地偏好、按环境收口设置项
config/env.default.json 环境默认值（file:// 打开时的兜底）
tools/
  env-config.js         四套环境的唯一事实来源
  build.js              零依赖构建：dist/<env> + config/env.json + health.json
  serve.js              零依赖静态服务器
docker/                 Dockerfile + nginx.conf（安全头、gzip、health 探针）
docker-compose.yml      dev/test/staging/prod 四个服务
docs/ENVIRONMENTS.md    环境矩阵、分支模型、晋级与回滚制度
.github/workflows/      ci.yml（4 个 job）、deploy.yml（Pages + 环境审批）
test/                   验收脚本（见下）
```

---

## 环境与发布（企业级流程）

四套环境，**差异只写在 `tools/env-config.js`**，代码里不出现 `if (env === 'prod')`：

| 环境 | 用途 | 自检入口 `?selftest=1` | 云端增强 | 浏览器存 key |
| --- | --- | --- | --- | --- |
| `dev` | 本地开发、调试 | ✅ | ✅ 直连 | ✅ |
| `test` | CI / QA，跑全量自动化 | ✅ | ❌ 禁止计费调用 | ✅ |
| `staging` | 上线前 UAT，贴近线上 | ✅ | ✅ 走网关 | ❌ |
| `prod` | 对外正式服务 | ❌ 关闭 | ✅ 走网关 | ❌ |

页面顶栏会显示当前环境徽标（DEV / TEST / STAGING / PROD），构建产物自带
`config/env.json` 与 `health.json`（含版本号与 git sha）。

```powershell
node tools/serve.js                                  # 本地开发（dev 配置）
node tools/build.js --env prod --out dist/prod       # 构建生产产物
node tools/serve.js --dir dist/prod --port 8080      # 以线上视角验证
docker compose up -d prod                            # 容器部署 → http://127.0.0.1:18080
```

- CI：`.github/workflows/ci.yml`（单元 / Windows 真机 / 浏览器 / 环境矩阵 四个 job）
- 发布：`.github/workflows/deploy.yml` **只在 tag / 手动触发时**跑（develop 只跑 CI，不自动上线）；
  Pages 单站点按 `/`(prod) `/staging/` `/test/` `/dev/` 分发；**prod 部署需 @IPK-GG 在 GitHub Environment 审批**
- 分支与晋级：`feature/* → develop → release/* → staging → tag v* → prod`，
  规则、回滚、验收清单见 [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)



## 验收

```powershell
# 全量（引擎 / 真机 API / 安装脚本 / 环境矩阵）
powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1

# 再加浏览器端到端（页面自检 17 项 + 环境端到端 + 截图）
powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1 -Browser
```

| 步骤 | 脚本 | 验什么 |
| --- | --- | --- |
| 静态检查 | `test/static-check.js` | 16 个脚本存在且顺序正确；59 个 `$('#id')` 引用对得上；关键文件 33 项齐全；**CI/部署工作流满足制度**（prod 必须关自检、关本机 key 存储） |
| 引擎单测 | `test/engine.test.js` | **46 项**：预乘缩放不发黑、四类背景分类（含平滑渐变）、图片限制、显著性框、抠图（纯色/复杂/透明/空洞填充）、描边阴影单色像素化、热点、`.cur`/`.ani`/zip 结构、云端 JSON 解析与越界夹取 |
| 编码器回归 | `test/node-test.js` | v1 的 7 档 DIB、混合 PNG、8 帧 `.ani`、含中文名 zip |
| 端到端导出 | `test/e2e-export.js` | 用**引擎**（不是手写字节）生成真实 `.cur` / `.ani` / 主题 zip 并解包 |
| 环境矩阵 | `test/build.test.js` | **35 项**：四套环境逐个构建，校验 env.json / health.json / 版本 / sha / 开关矩阵 / robots / 网关注入 / 未知环境拒绝构建 |
| 环境端到端 | `test/env-e2e.ps1` | test 产物经 HTTP 服务跑 17 项自检；prod 产物验证「`?selftest=1` 被环境开关挡住」 |
| 真机 API | `test/win-verify-v2.py` | `LoadCursorFromFileW` 载入引擎产物、`GetIconInfo` 热点与目录项逐字节对齐、`LoadImageW` 48–256 各档真的拿到该尺寸、`.ani` 能载入、zip CRC + `install.inf` 方案串 17 段 |
| 编码器真机 | `test/win-verify.py` | v1 编码器的同类验证（回归） |
| 安装脚本 | `test/installer-test.ps1` | 内存桩顶掉注册表写入和 `SPI_SETCURSORS`，真实执行生成的 `install.ps1`：部分安装 3 槽位、全绑定 17 槽位方案串、`Scheme Source=2`、默认值=方案名 |
| 浏览器端到端 | `test/browser.ps1` + `test/cdp-selftest.js` | 无头 Chrome 打开 `?selftest=1`：合成图 → 导入 → 六步流水线 → 绑定 4 槽位 → 母版 512 → 热点范围 → 导出 `.cur` → 主题 zip 三件套 → **4 条中文改稿**（共 17 项）；同时收集页面 JS 异常，并给工作台/设置/说明三个视图各截一张图 |
| 真实感图片演示 | `test/make-fixtures.py` + `test/demo-fixtures.js` | 造 4 张图（渐变底笑脸 / 噪点底星标 / 透明底红心 / 类照片木桌咖啡杯），用 CDP 塞进页面逐张跑，记录 agent 判定的背景类型与预设，截图存 `test/out/demo-*.png` |

`index.html?selftest=1` 会跑上面那套页面自检，结果写进页面底部黑底的 `<pre>`，
标题变成 `SELFTEST-PASS` / `SELFTEST-FAIL`，方便无头验收。

---

## 已知边界

- **没有真·大模型也能用**：复杂背景（影棚照、杂乱场景）抠图会保守，建议开「云端增强」或在右侧微调容差
- 云端链路在这台机器上**没有真实调用过**（没有 key，且按约定不乱花钱）：代码路径、JSON 解析、越界夹取、失败降级都有单测；真实联调需要你自己填一次 key 点一下「测试连接」
- `.ani` 帧数上限 30；尺寸到 128，再大容易整包被 Windows 拒绝载入
- 多帧共用同一套风格参数（描边/阴影/底板等），热点按每帧主体各自换算；想给不同帧不同描边，得分别导出后再合并
- `install.inf` 这条安装路径没有在本机真装过（会改你的光标方案）；`install.ps1` 那条用内存桩实测过全部注册表逻辑
- 部分安装时不会注册"方案"，只直接应用已绑定的槽位；未绑定的保持系统默认
- 素材只在内存里，刷新即失；不写磁盘，也不上传
- 这台机器没有 npm 源，所以刻意做成零依赖；要换框架得先能联网装包

## 隐私

- 不填 key：所有像素处理都在浏览器里，**不出本机**
- 填了 key：只有点「云端增强」时才把你**主动选中的那张图**缩到 512 长边发给**你自己配置的接口**

## 许可

代码 MIT。示例箭头由程序绘制，不含第三方素材。
