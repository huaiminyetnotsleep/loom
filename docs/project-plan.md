# Loom 项目设计与开发交接

## 项目目标

Loom 是规划中的域名管理平台，参考同级 `domains-manage` 项目的产品思路，使用一个代码仓库支持两种独立部署：

- Cloudflare Workers + D1。
- Docker + Node.js + 本地 SQLite，使用持久化 volume。

两种部署默认使用各自独立的数据，不包含数据同步。是否保留或迁移现有 Supabase 数据尚未决定。

## 当前状态

- Loom Git 仓库和 `main` 分支已初始化，已有远程仓库和初始提交。
- README 和 `.gitignore` 已编写；开始新工作前先检查 Git 状态，保留现有未提交修改。
- 目前没有应用骨架、业务功能、数据库、部署配置或 CI。Cloudflare 和 Docker 的实际兼容性均未验证。
- 现有 `domains-manage` 使用 Next.js 和 Supabase，可用作需求、界面和业务规则参考；Loom 不需要沿用其架构或复制所有功能。

## 拟议技术方向（待验证）

| 层次              | 推荐选型                     | 用途与选择理由                                                                   |
| ----------------- | ---------------------------- | -------------------------------------------------------------------------------- |
| 语言              | TypeScript                   | 前后端共享类型，减少跨运行时维护成本。                                           |
| 前端框架          | React                        | 构建登录后的管理界面，可参考现有项目组件。                                       |
| 前端构建          | Vite                         | 本地开发及生成可在两端托管的静态资源。                                           |
| 前端路由          | React Router                 | SPA 页面路由。                                                                   |
| UI 和样式         | shadcn/ui + Tailwind CSS     | 复用基础组件，保持界面一致。                                                     |
| 服务端状态        | TanStack Query               | API 请求状态、缓存和刷新。                                                       |
| 表单              | React Hook Form              | 表单状态管理，配合 Zod 校验。                                                    |
| 参数校验          | Zod                          | 共享请求和表单契约；服务端仍需独立验证。                                         |
| 图表              | Recharts                     | 后续仪表盘和统计图表。                                                           |
| API               | Hono                         | 共享路由和业务，使用独立入口适配 Workers 与 Node.js。                            |
| 数据访问          | Drizzle ORM（待验证）        | 评估共享 SQLite 模型、查询与迁移的可行性。                                       |
| Cloudflare 数据库 | D1                           | 通过 Worker binding 访问托管数据库。                                             |
| Docker 数据库     | SQLite                       | 评估 Node SQLite 驱动，数据库文件放入持久化 volume。                             |
| Cloudflare 部署   | Workers + Wrangler           | 托管 API 和静态资源，使用 Cron Triggers 调度任务。                               |
| Docker 部署       | Node.js + Docker Compose     | 运行应用；调度器单独配置，避免多实例重复执行。                                   |
| 邮件              | HTTP 邮件服务适配器（待选）  | 优先选择两端都能访问的服务；如需 SMTP 须单独验证。                               |
| 认证              | 待选                         | 根据单用户、多用户和 Passkey 需求验证两端兼容性，不自行实现密码或 Passkey 协议。 |
| 包管理            | pnpm workspace               | 管理前端、API 与共享包。                                                         |
| 测试              | Vitest + Playwright          | 单元、集成测试及关键浏览器流程；D1 和 SQLite 共用业务测试。                      |
| 工程质量          | ESLint + TypeScript 类型检查 | 基础代码规范和静态检查，后续接入 CI。                                            |

选型是推荐方向，不是已验证或已安装的依赖。具体版本、Node SQLite 驱动、认证与邮件方案须按实际双端兼容测试确定；不必为未来功能预先创建空模块。

## 建议结构

```text
Loom/
├── apps/
│   ├── web/                 # 前端
│   └── api/                 # 共享 Hono API 与平台入口
├── packages/
│   ├── contracts/           # 前后端共享校验与契约，不含服务端密钥
│   └── database/            # 数据模型、迁移与平台连接
├── deploy/
│   ├── cloudflare/          # Workers / D1 配置
│   └── docker/              # Docker 配置
├── docs/
└── tests/
```

目录只是方向。业务规则与平台依赖分离；Node SQLite 原生驱动不能被意外打包到 Worker。D1 的批量事务与本地 SQLite 的交互式事务不能假定等价。

## 开发里程碑

1. **最小骨架**：搭建 workspace、React 前端、Hono API、Node 和 Workers 入口，先用健康检查验证，不做业务；设置类型检查、lint、测试和构建。
2. **数据库验证**：以独立测试数据完成 D1 和本地 SQLite 域名 CRUD、约束、迁移及同一组集成测试，明确驱动加载与事务差异。
3. **部署验证**：Docker 镜像和 SQLite volume 持久化；Workers 静态资源、API、D1 binding 与真实测试环境验证。创建云资源或产生费用前先确认。
4. **基础业务**：确认数据模型及认证策略，逐步实现域名管理和导入导出；服务端重新校验所有输入。状态从到期日期推导。
5. **后续功能**：根据优先级补充 DNS、账号、仪表盘、Passkey、到期巡检和通知。
6. **发布运维**：基础 CI、安装升级、备份恢复和部署说明；数据库迁移与应用回滚分别规划。

日常可用 Node + SQLite 开发，但每完成涉及数据库或运行时的功能，应同时验证本地 D1 和 Worker 构建；里程碑再测试 Docker 和真实 Cloudflare。

## Cloudflare 一键部署方向

评估 Deploy to Cloudflare 按钮、Workers Builds、D1 创建与绑定、迁移及安全的管理员初始化。授权、密钥输入和费用确认可能需要人工操作；数据库创建不等于迁移已经执行。以上只是调研方向，尚未在测试账户实测，不要将其表述为已实现。

## 下一步建议

先完成里程碑 1：建立最小可运行结构，并验证 Node 和本地 Workers 的健康检查。不要在此阶段引入生产资源、迁移真实数据、实现完整业务或配置自动生产部署。保留现有仓库修改；不自动提交或推送。
