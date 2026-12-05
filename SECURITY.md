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
