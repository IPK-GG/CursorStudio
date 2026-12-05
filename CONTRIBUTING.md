# 参与开发

先说结论：**改了就跑验收，绿了再提 PR**。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File test\run-all.ps1 -Browser
```

## 本地起步

```powershell
node tools/serve.js               # http://127.0.0.1:8080（dev 配置）
node tools/build.js --env staging --out dist/staging
node tools/serve.js --dir dist/staging --port 8081
```

不需要 `npm install`：这个项目刻意保持**零依赖**，所有脚本只用 Node 内置模块。

## 分支与提交

- 分支：`feat/xxx`、`fix/xxx`、`release/x.y.z`、`hotfix/x.y.z`（详见 [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)）
- 提交信息用祈使句，说"做了什么"而不是"改了哪一行"：
  - `feat: 支持把当前素材加成动画帧`
  - `fix: 渐变背景被误判为复杂背景`
  - `docs: 补充环境晋级流程`
- 一个 PR 只做一件事；超过 400 行改动请拆开

## 代码约定

| 层 | 规矩 |
| --- | --- |
| `src/engine/**` | **纯函数优先**，只吃 `{w,h,data}` 位图和 `Uint8Array` 蒙版；不许碰 DOM；新算法必须能在 Node 里单测 |
| `src/ui/**` | 只做 DOM 与交互；不许把算法写进 UI |
| `tools/**` | 构建/服务脚本，只用 Node 内置模块 |
| 样式 | 一律走 `styles/app.css` 的变量，不要在 JS 里写内联样式（动态尺寸除外） |
| 文案 | 中文、说人话；错误信息要告诉用户"接下来能做什么" |

## 新增一个环境开关？

1. 在 `tools/env-config.js` 的四套环境里都写一遍（不允许遗漏）
2. 在 `src/ui/env.js` 的 `FALLBACK.features` 里补默认值（file:// 打开时用）
3. 在 `docs/ENVIRONMENTS.md` 的矩阵表里加一行
4. 在代码里用 `CS.env.feature('xxx')` 读取，**不要**直接判断环境名

## 交付标准（Definition of Done）

- [ ] `test/run-all.ps1 -Browser` 全绿（单元 46+ / Windows 真机 / 安装脚本 / 浏览器 17 项）
- [ ] 新增或修改了算法 → 有对应单测；改了 UI → 有截图
- [ ] 导出一次主题 zip，解压后 `安装.cmd` 能跑通
- [ ] 更新 `CHANGELOG.md` 的 Unreleased 段
- [ ] 不引入 npm 依赖；不把密钥写进仓库

## 本地怎么验"线上视角"

```powershell
node tools/build.js --env prod --out dist/prod
node tools/serve.js --dir dist/prod --port 8080
# 打开 http://127.0.0.1:8080/
# 预期：顶栏红色 PROD 徽标、?selftest=1 无反应、设置页没有 key 输入框
```

## 报告问题

用 [Issue 模板](.github/ISSUE_TEMPLATE/bug_report.md)，带上：图片类型/尺寸、背景类型（页面会显示）、
导出的 `.cur` 大小、Windows 版本。安全相关请看 [SECURITY.md](SECURITY.md)。
