# 安全说明

## 报告问题

发现安全问题请**不要**开公开 issue，直接发邮件到仓库维护者邮箱（见 GitHub 个人主页），
或用 GitHub 的「Report a vulnerability」私密通道。我们会在 72 小时内回复。

请说明：影响范围、复现步骤、是否需要用户交互、你观察到的现象。

## 这个项目的信任边界

| 数据 | 存在哪 | 会不会离开本机 |
| --- | --- | --- |
| 用户上传的图片 | 浏览器内存（不落盘、不写 IndexedDB） | 默认**不会**；只有用户点「云端增强」时才把缩小图发给用户自己配置的接口 |
| 模型 API Key（开发环境） | 浏览器 `localStorage` | 只发给用户填的 baseURL；预发布/生产环境不允许前端持有 key |
| 主题名称、偏好 | `localStorage` | 不会 |
| 导出产物 | 用户下载目录 | 不会 |

预发布/生产环境通过 `config/env.json` 的 `ai.gatewayUrl` 走**部署方网关**：
前端不接触 key，网关负责鉴权、限流与计费。

## 仓库与 CI 的硬规矩

- 禁止提交任何密钥、token、`.env`；`config/*.json` 里只放非敏感配置
- CI 使用 Environment secret `AI_GATEWAY_URL`，只在 staging/prod 的部署 job 注入
- GitHub Actions 最小权限：`permissions: contents: read` 起步，只有部署 job 才提权到 `pages: write`
- 依赖零外部包（只有 Node 内置模块），攻击面主要是浏览器端自身

## 已知的安全相关限制

- `install.ps1` / `install.inf` 会写 `HKCU` 下的指针设置；安装脚本会先备份，卸载可还原
- 本站是纯静态站点，没有后端；任何"服务端校验"都必须在网关里做
- XSS 面：界面文案全部走 `textContent`；主题名称在导出时做了文件名字符过滤

## 网关安全加固（2.12.0）

| 项 | 现状 |
| --- | --- |
| 静态服务黑名单 | `.secrets`、`.git`、`.cache`、`test/out`、`dist`、`config/env.json` 一律 403 |
| 路径穿越 | 改用 `path.relative` 校验；编码穿越（`%2e%2e`）同样 403 |
| CORS | 只对同源 / `file://` / `AI_ALLOWED_ORIGINS` 白名单返回 CORS 头，跨站页面无法调用你的网关 |
| 访问令牌 | `AI_GATEWAY_TOKEN`；不带或带错令牌的 `/api/*` 返回 401；前端设置页可填 |
| 限速 | 默认每 IP 60 次/分钟（`AI_RATE_LIMIT`） |
| 监听地址 | 默认 `127.0.0.1`；对外暴露务必同时开启令牌 + 反向代理 + 防火墙 + HTTPS |
| 内容审核 | `AI_MODERATION_URL` 可选钩子，生成前先审 |

**公共静态站（GitHub Pages）无法自定义响应头**，所以 CSP 只在 Docker/nginx 部署里生效；
Pages 上也没有任何密钥或 AI 能力，这是有意的隔离。

**已知剩余风险**：本地网关若被设成 `0.0.0.0` 且没设令牌，同网段的人可以消耗你的额度；
Windows 下 `.secrets/ai.key` 是普通文件权限，建议只给当前用户读。
## 本密钥与 CI 供应链（2.13.0）

- `tools/secure-secrets.ps1`：把 `.secrets` 的 ACL 收紧到只有当前用户（`icacls /inheritance:r`），
  `启动.cmd` 每次启动前都会执行；也可以手动跑一次
- GitHub Actions 全部**钉到 commit SHA**（注释保留原版本号），防止上游 tag 被移动导致投毒