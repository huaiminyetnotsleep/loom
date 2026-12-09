# Loom

Loom 是一个自托管的域名管理工具：记录你持有的域名和到期日期，标出到期状态，避免忘记续费。单用户密码登录，数据在自己手里，提供 Docker 和 Cloudflare 两种部署方式。

## 目前能做什么

- 域名的增删查（编辑界面还没有），按到期日期自动推导状态：正常 / 即将到期 / 已过期；
- 单用户密码登录：PBKDF2 密码哈希、服务端会话、登录失败限速、首次初始化由令牌保护、跨站请求校验；
- Docker 部署（GHCR 镜像）与 Cloudflare 部署（Workers + D1）。

## 还没有的功能

- 域名编辑界面（目前删了重建）；
- 数据导入与导出；
- 到期提醒与通知；
- 多用户。

## 快速开始

### Cloudflare（推荐）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huaiminyetnotsleep/loom)

点击按钮，Cloudflare 会把仓库复制到你的 GitHub 账号，自动创建 Worker 与 D1 数据库并完成部署；部署页面会要求填写初始化令牌 `LOOM_SETUP_TOKEN`。完整步骤见 [Cloudflare 部署](docs/cloudflare-deploy.md)。命令行部署已在真实账号实测通过；Deploy 按钮流程尚未实测，遇到问题欢迎提 issue。

### Docker

镜像已发布到 GHCR：`ghcr.io/huaiminyetnotsleep/loom`，拉取即用：

- [安装](docs/install.md)
- [升级](docs/upgrade.md)
- [备份与恢复](docs/backup-restore.md)

## 环境变量

| 变量               | 说明                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `LOOM_SETUP_TOKEN` | 首次设置管理员密码时需要填写的初始化令牌，至少 32 个字符（`openssl rand -hex 32` 生成）；密码设置完成后即失效。 |
| `LOOM_TRUST_PROXY` | 仅 Docker/Node 部署使用：部署在可信反向代理之后时设为 `1`，登录限速改按真实访客地址计数。                       |

全部示例见 [.env.example](.env.example)；Cloudflare Workers 本地调试与一键部署页使用 [.dev.vars.example](.dev.vars.example)。

## 本地开发

需要 Node.js 22.12+ 和 pnpm 10：

```bash
pnpm install
```

日常开发分别启动 Node API 与前端（前端开发服务器把 `/api` 代理到 3000 端口）：

```bash
pnpm dev:api
```

```bash
pnpm dev:web
```

用 `pnpm dev:worker` 验证 Cloudflare 部署路径：一条命令构建前端并启动本地 Worker，打开 `http://localhost:8787` 就是完整应用（首次访问自动在本地 D1 上执行迁移；数据隔离在已被忽略的 `.wrangler/local-dev`；初始化令牌从根目录 `.dev.vars` 读取，复制 [.dev.vars.example](.dev.vars.example) 后填值）。

检查项目：`pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`（Workers 构建使用 dry-run，不会创建云资源）。

## 文档

| 文档                                            | 说明                                       |
| ----------------------------------------------- | ------------------------------------------ |
| [Cloudflare 部署](docs/cloudflare-deploy.md)    | 一键部署、令牌填写、自定义域名、备份与升级 |
| [安装（Docker）](docs/install.md)               | 从零启动到首次初始化                       |
| [升级（Docker）](docs/upgrade.md)               | 拉新镜像重建容器                           |
| [备份与恢复（Docker）](docs/backup-restore.md)  | 复制 SQLite 文件备份与恢复                 |
| [数据库表设计](docs/database-schema.md)         | 每张表的用途与字段约束                     |
| [数据库迁移设计](docs/database-migrations.md)   | 单语句迁移约定与两套执行器                 |
| [数据库兼容性验证](docs/database-validation.md) | SQLite 与 D1 的兼容结论                    |
| [部署验证](docs/deployment-validation.md)       | Docker 与本地 Workers 的验证记录           |
| [登录与会话流程](docs/login-flow.md)            | 认证流程图与安全边界                       |
| [CI 与发版流程](docs/ci-release.md)             | 提交规范、CI 校验与 release-please         |
| [项目设计](docs/project-plan.md)                | 项目结构与技术决策                         |

## 安全

发现问题请通过 [SECURITY.md](SECURITY.md) 中的私密渠道报告，不要公开 issue。请勿把密钥、环境变量文件或本地数据库提交进仓库。

## 许可证

[MIT](LICENSE)
