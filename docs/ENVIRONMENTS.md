# 环境与发布制度

本文是 Cursor Studio 的**环境唯一说明**。代码里不允许出现 `if (env === 'prod')` 这类判断，
所有环境差异都写在 `tools/env-config.js`，构建时生成 `config/env.json`。

## 四套环境

| 环境 | 代号 | 用途 | 地址 | 谁能发 |
| --- | --- | --- | --- | --- |
| 开发 | `dev` | 本地写代码、调试、自测 | `node tools/serve.js` → http://127.0.0.1:8080 | 任何人 |
| 测试 | `test` | CI 与 QA，跑全量自动化；**禁止真实计费的云端调用** | CI 构建产物 / `dist/test` | 合并到 `develop` 自动跑 CI（不发布） |
| 预发布 | `staging` | 上线前验收（UAT），贴近线上配置，云端走网关 | GitHub Pages `/staging/` | `release/*` 合入 + 手动触发 |
| 生产 | `prod` | 对外正式服务 | GitHub Pages 根路径 | 打 `v*` 标签 + **@IPK-GG 在 prod 环境审批** |

## 功能开关矩阵

| 开关 | dev | test | staging | prod |
| --- | --- | --- | --- | --- |
| `debugOverlay`（console 详细日志） | ✅ | ✅ | ❌ | ❌ |
| `selftest`（`?selftest=1` 入口） | ✅ | ✅ | ✅ | ❌ |
| `cloudEnhance`（云端增强） | ✅ | ❌ | ✅ | ✅ |
| `localKeyStorage`（浏览器存 key） | ✅ | ✅ | ❌ | ❌ |
| `frameSequence`（多素材做动画帧，未上线） | ❌ | ❌ | ❌ | ❌ |

- 预发布/生产的 `cloudEnhance` 依赖 **网关**：`config/env.json` 的 `ai.gatewayUrl`，
  由 CI 的 environment secret `AI_GATEWAY_URL` 注入，前端永远拿不到模型 key。
- 生产环境关闭 `selftest`：`index.html?selftest=1` 不再自检，避免对外暴露测试入口。

## 审批与放行（prod）

`prod` 环境已配置 **必填审批人：@IPK-GG**（允许本人审批，否则单人仓库无法发布）。

流程：

1. 打标签：`git tag -a vX.Y.Z -m "..." && git push origin vX.Y.Z`
2. Deploy 工作流的 `prepare` 作业停在 `waiting`，页面上显示「Review deployments」
3. @IPK-GG 在 Actions 页面点 **Approve and deploy**（或在 API 里 `POST /actions/runs/{id}/pending_deployments`）
4. `deploy` → `verify` 自动继续，线上 `health.json` 的 sha 应等于该标签提交

命令行审批示例（需要仓库 admin 权限的 token）：

```bash
# 查看待审批环境 id
curl -s -H "Authorization: Bearer $GITHUB_TOKEN" \
  "https://api.github.com/repos/IPK-GG/CursorStudio/actions/runs/<RUN_ID>/pending_deployments"

# 放行（environment_ids 用上一步返回的 id，注意是 64 位整数）
curl -s -X POST -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Content-Type: application/json" \
  "https://api.github.com/repos/IPK-GG/CursorStudio/actions/runs/<RUN_ID>/pending_deployments" \
  -d '{"environment_ids":[29664740226],"state":"approved","comment":"UAT 通过"}'
```

## 分支模型

```
main        生产分支，受保护，只接受来自 release/* 或 hotfix/* 的 PR，必须过 CI + 审批
develop     集成分支，受保护，feature/* 合入这里，自动跑全量 CI（不部署）
feature/*   功能分支，从 develop 切出，命名 feat/<简短描述>
fix/*       普通修复，从 develop 切出
release/*   发布分支，从 develop 切出，冻结合入 staging 验收
hotfix/*    线上紧急修复，从 main 切出，合回 main 与 develop
```

## 晋级流程（不可跳级）

```
feature/* ──PR──▶ develop ──▶ test 环境（自动）
                    │
                    └─ 冻结 ──▶ release/x.y.z ──▶ staging（手动触发 + UAT 通过）
                                        │
                                        └─ 打 tag vX.Y.Z ──▶ prod（环境审批后自动）
```

- 每次晋级都必须：CI 全绿 → 变更说明（CHANGELOG）→ 验收人签字（GitHub Environment 审批）
- 回滚：生产出问题，`git revert` 或重新部署上一个 tag；Pages 保留历史，重跑一次 deploy 即可

## 构建与部署

```powershell
node tools/build.js --env dev     --out dist/dev
node tools/build.js --env test    --out dist/test
node tools/build.js --env staging --out dist/staging --gateway https://ai.example.com/v1
node tools/build.js --env prod    --out dist/prod    --gateway https://ai.example.com/v1

# 本地以"线上视角"验证任意环境
node tools/serve.js --dir dist/prod --port 8080
```

CI 里对应 `.github/workflows/ci.yml`（每个 PR 与 develop/main 推送都跑）；
`.github/workflows/deploy.yml` **只在打 tag 或手动触发时**发布，绝不因为 develop 有新提交就上线。
发布分两段：`prepare`（挂在目标环境，prod 需审批）→ `deploy`（`github-pages` 环境）→ `verify`（线上冒烟）。

## 凭据与密钥

| 名称 | 类型 | 用在哪 | 说明 |
| --- | --- | --- | --- |
| `AI_GATEWAY_URL` | Environment secret | staging / prod | 云端增强网关地址，注入 `config/env.json` |
| `GITHUB_TOKEN` | 内置 | 全部 workflow | 部署 Pages 用，权限最小化 |

**禁止**：把任何模型 key、个人 token 写进仓库、写进 `config/*.json`、写进前端构建产物。
开发环境的 key 只存在使用者浏览器的 localStorage。

## 环境验收清单（每次上线前）

1. CI 四项全绿（单元 / Windows 真机 / 安装脚本 / 浏览器端到端）
2. `dist/<env>/health.json` 的 `sha` 与待发布提交一致
3. 页面顶栏环境徽标显示正确（DEV / TEST / STAGING / PROD）
4. 生产检查：`?selftest=1` 无反应、设置页没有 key 输入框、云端增强按钮走网关
5. 导出一次主题 zip，在本机装一遍，确认指针可用
