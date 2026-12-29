# Loom

Loom 是一个自托管的域名、站点与账号管理工具：记录你持有的域名和到期日期，标出到期状态，避免忘记续费；也收录任意网站，按分类整理，随时停用；还可以集中记录分散在各处的外部账号（登录账号、绑定邮箱、标签、密码库位置等）。单用户密码登录，数据在自己手里，提供 Docker 和 Cloudflare 两种部署方式。

## 目前能做什么

- 域名的增删改查（新建和编辑用同一个表单，可填备注），每个域名可填注册商和 DNS 两组关联，每组选一个站点和一个账号，都是选填；按到期日期自动推导状态：正常 / 即将到期 / 已过期；列表可按站点筛选；支持“以此新建”，复制某条记录的域名、日期与两组关联作为新记录的起点；电脑端表格支持多选与批量删除，并可切换每页条数；
- 站点的增删改查（名称、网址、分类、图标地址、备注，新建和编辑用同一个表单），列表可按分类和启用状态筛选，随时停用或启用某个站点，列表显示每个站点下的账号数量，点开可以查看这个站点下的账号清单；
- 账号的增删改查：记录名称、登录账号、绑定邮箱、所属站点、标签、密码库位置、备注与启停状态，只有登录账号必填；支持搜索、按站点、标签和启停状态筛选、分页，可复制登录账号或邮箱，也可“以此新建”沿用现有账号的登录账号、邮箱、所属站点、标签与密码库位置；窄屏使用卡片列表，筛选可折叠；
- 账号是独立的外部账号清单，不是 Loom 的系统多用户（Loom 仍是单用户密码登录）；密码库位置只用于记录密码存放位置，请勿填写真实密码、令牌等凭据；
- 单用户密码登录：PBKDF2 密码哈希、服务端会话、登录失败限速、首次初始化由令牌保护、跨站请求校验；
- 系统时区：在侧栏「系统 → 系统设置」选择全站共享的地区时区或 UTC，用于域名状态与倒计时、操作日志与任务日志的「今天」和界面时间显示；新安装首次初始化时尝试采用浏览器时区，已有安装升级后沿用旧版固定偏移或 UTC，重新选择并保存即可升级。详见 [系统时区](docs/system-time-zone.md)；
- 到期提醒与通知：在侧栏「系统 → 通知设置」配置通用 Webhook、Telegram、Discord、飞书、钉钉五种渠道；后台每个 UTC 整点扫描一次，每天按系统时区的设定时间汇总发送域名到期提醒，并在登录、新建、删除、启停等关键操作发生时即时通知。详见 [通知](docs/notifications.md)；
- 任务日志与手动触发：在侧栏「系统 → 任务日志」查看通知定时任务、每 24 小时数据清理和手动执行的记录与结果，支持按时间范围、任务类型、来源和结果筛选、分页，并在需要时刷新摘要与详情。页面上的「手动触发」只提供测试通知和本地今日域名到期提醒两种固定类型：选择已启用渠道、逐渠道预览并确认后执行，执行结果写入任务日志并可按原请求查回；它与自动提醒完全独立，不会自动重试或重发历史通知。详见 [任务日志与手动触发](docs/task-log.md)；
- 操作日志：记录登录、新建、删除、启停等关键操作及结果，支持按今天、7 天、14 天、30 天查询；时间按系统时区显示。详见 [操作日志](docs/operation-log.md)；
- Docker 部署（GHCR 镜像）与 Cloudflare 部署（Workers + D1）。

> 账号管理是当前 main 分支新增的功能，尚未包含在已发布的镜像与发行版中。

## 还没有的功能

- 数据导入与导出；
- 多用户：Loom 本身仍是单用户密码登录；账号页管理的是外部账号，不会创建额外的登录用户。

## 快速开始

### Cloudflare（推荐）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huaiminyetnotsleep/loom)

点击按钮，Cloudflare 会把仓库复制到你的 GitHub 账号，自动创建 Worker 与 D1 数据库并完成部署；部署页面会要求填写初始化令牌 `LOOM_SETUP_TOKEN`。完整步骤见 [Cloudflare 部署](docs/cloudflare-deploy.md)。命令行部署与 Deploy 按钮流程均已在真实账号实测通过。

### Docker

镜像已发布到 GHCR：`ghcr.io/huaiminyetnotsleep/loom`，拉取即用。安装、升级与备份步骤见 [Docker 部署](docs/docker-deploy.md)。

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

复制 `.env.example` 为 `.env`，填入初始化令牌：

```bash
cp .env.example .env
```

启动前端和 API：

```bash
pnpm dev
```

打开 `http://localhost:5173`。其他调试方式、停止和清空数据见 [本地开发](docs/local-development.md)。

检查项目：`pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`（Workers 构建使用 dry-run，不会创建云资源）。

## 文档

| 文档                                            | 说明                                       |
| ----------------------------------------------- | ------------------------------------------ |
| [Cloudflare 部署](docs/cloudflare-deploy.md)    | 一键部署、令牌填写、自定义域名、备份与升级 |
| [Docker 部署](docs/docker-deploy.md)            | 安装、升级、备份与恢复                     |
| [本地开发](docs/local-development.md)           | 本地调试命令与数据管理                     |
| [数据库表设计](docs/database-schema.md)         | 每张表的用途与字段约束                     |
| [数据库迁移设计](docs/database-migrations.md)   | 单语句迁移约定与两套执行器                 |
| [数据库兼容性验证](docs/database-validation.md) | SQLite 与 D1 的兼容结论                    |
| [部署验证](docs/deployment-validation.md)       | Docker 与本地 Workers 的验证记录           |
| [登录与会话流程](docs/login-flow.md)            | 认证流程图与安全边界                       |
| [系统时区](docs/system-time-zone.md)            | 时区设置、旧库兼容、各功能口径与验证       |
| [通知设置与到期提醒](docs/notifications.md)     | 通知渠道、提醒时间、去重与排障             |
| [任务日志与手动触发](docs/task-log.md)          | 任务记录、筛选查回、手动预览确认与边界     |
| [操作日志](docs/operation-log.md)               | 日志范围、查询接口、时间显示与保留         |
| [CI 与发版流程](docs/ci-release.md)             | 提交规范、CI 校验与 release-please         |
| [项目设计](docs/project-plan.md)                | 项目结构与技术决策                         |

## 安全

发现问题请通过 [SECURITY.md](SECURITY.md) 中的私密渠道报告，不要公开 issue。请勿把密钥、环境变量文件或本地数据库提交进仓库。

## 许可证

[MIT](LICENSE)
