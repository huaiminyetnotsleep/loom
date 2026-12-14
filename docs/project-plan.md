# Loom 项目设计与开发交接

## 项目目标

Loom 是自托管的域名与站点管理工具，开发时参考了同级 `domains-manage` 项目的产品思路，使用一个代码仓库支持两种独立部署：

- Cloudflare Workers + D1。
- Docker + Node.js + 本地 SQLite，使用持久化 volume。

两种部署默认使用各自独立的数据，不包含数据同步。是否保留或迁移现有 Supabase 数据尚未决定。

## 当前状态

- Loom Git 仓库和 `main` 分支已初始化，已有远程仓库和初始提交。
- README 和 `.gitignore` 已编写；开始新工作前先检查 Git 状态，保留现有未提交修改。
- 已完成最小骨架、数据库验证、部署验证与基础业务：pnpm workspace、域名 CRUD、单用户密码认证（含初始化令牌保护）、Secure Cookie 自动判断、登录限速代理适配、Origin 来源校验和 React 管理界面；Node SQLite、本地 D1、本地 Workers 与 Docker 均已通过验证。CI 与 release-please 发版流程已配置并发布 v0.1.0，Docker 镜像自动发布到 GHCR。Cloudflare 命令行和 Deploy 按钮部署已在真实账号验证（见 deployment-validation.md）；导入导出尚未实现。
- 现有 `domains-manage` 使用 Next.js 和 Supabase，可用作需求、界面和业务规则参考；Loom 不需要沿用其架构或复制所有功能。

## 技术选型

| 层次              | 选型                         | 用途与选择理由                                                                                                    |
| ----------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 语言              | TypeScript                   | 前后端共享类型，减少跨运行时维护成本。                                                                            |
| 前端框架          | React                        | 构建登录后的管理界面，可参考现有项目组件。                                                                        |
| 前端构建          | Vite                         | 本地开发及生成可在两端托管的静态资源。                                                                            |
| 前端路由          | React Router                 | SPA 页面路由。                                                                                                    |
| UI 和样式         | shadcn/ui + Tailwind CSS     | 复用基础组件，保持界面一致。                                                                                      |
| 服务端状态        | TanStack Query               | API 请求状态、缓存和刷新。                                                                                        |
| 表单              | React Hook Form              | 表单状态管理，配合 Zod 校验。                                                                                     |
| 参数校验          | Zod                          | 共享请求和表单契约；服务端仍需独立验证。                                                                          |
| 图表              | Recharts                     | 后续仪表盘和统计图表。                                                                                            |
| API               | Hono                         | 共享路由和业务，使用独立入口适配 Workers 与 Node.js。                                                             |
| 数据访问          | 原生 SQL 仓储                | 在 `packages/database` 中按功能提供仓储，D1 与 node:sqlite 共用同一组语句；未采用 ORM。                           |
| Cloudflare 数据库 | D1                           | 通过 Worker binding 访问托管数据库。                                                                              |
| Docker 数据库     | SQLite                       | 评估 Node SQLite 驱动，数据库文件放入持久化 volume。                                                              |
| Cloudflare 部署   | Workers + Wrangler           | 托管 API 和静态资源，使用 Cron Triggers 调度任务。                                                                |
| Docker 部署       | Node.js + Docker Compose     | 运行应用；调度器单独配置，避免多实例重复执行。                                                                    |
| 邮件              | HTTP 邮件服务适配器（待选）  | 优先选择两端都能访问的服务；如需 SMTP 须单独验证。                                                                |
| 认证              | 单用户密码 + 服务端会话      | PBKDF2-SHA256、初始化令牌（LOOM_SETUP_TOKEN）、HttpOnly Cookie、8 小时会话、按来源限速；多用户与 Passkey 未实现。 |
| 包管理            | pnpm workspace               | 管理前端、API 与共享包。                                                                                          |
| 测试              | Vitest + Playwright          | 单元、集成测试及关键浏览器流程；D1 和 SQLite 共用业务测试。                                                       |
| 工程质量          | ESLint + TypeScript 类型检查 | 基础代码规范和静态检查，后续接入 CI。                                                                             |

表中标注为已落地的选型已通过双端验证，明细见各验证文档；图表、邮件和 Cron 调度仍属后续方向，尚未安装或验证。不必为未来功能预先创建空模块。

## 项目结构

以下为当前仓库的实际结构。业务规则与平台依赖分离；Node 专用模块不得进入 Worker 路径。

```text
Loom/
├── apps/
│   ├── api/                        # 共享 Hono API 与服务端入口
│   │   ├── src/
│   │   │   ├── app.ts              # 组合根：健康检查、挂载模块路由
│   │   │   ├── modules/            # 按功能拆分的 routes / service
│   │   │   ├── platform/           # 平台适配：Database 适配器与 Node 运行时
│   │   │   ├── node.ts             # Node 开发与独立运行入口
│   │   │   ├── docker.ts           # Docker 运行入口
│   │   │   └── worker.ts           # Cloudflare Workers 入口
│   │   ├── test/                   # 冒烟与双端集成测试
│   │   ├── local/                  # 本地 SQLite 文件（运行时生成，不提交）
│   │   ├── tsup.config.ts          # Node 入口打包
│   │   └── tsup.docker.config.ts   # Docker 入口打包
│   └── web/                        # React + Vite 前端
│       ├── src/
│       │   ├── api/                # API 调用层
│       │   ├── components/         # ui 基础组件与业务组件
│       │   ├── pages/              # 页面
│       │   ├── routes/             # 路由表与路径常量
│       │   ├── stores/             # Zustand 状态
│       │   ├── lib/                # 工具与共享客户端
│       │   ├── main.tsx            # 应用引导
│       │   ├── App.tsx             # 根组件
│       │   └── style.css           # Tailwind 与主题变量
│       ├── components.json         # shadcn CLI 配置
│       └── vite.config.ts
├── packages/
│   ├── contracts/                  # 前后端共享契约
│   └── database/                   # SQL 仓储与迁移
├── deploy/docker/                  # Dockerfile 与 Compose
├── docs/                           # 设计与验证文档
├── scripts/                        # 本地数据清理脚本与测试
├── .env.example                    # Node 与 Docker 环境变量示例
├── .vscode/                        # 编辑器共享设置
├── CLAUDE.md                       # 项目协作规范
├── README.md
├── package.json                    # 根脚本与共享开发依赖
├── wrangler.jsonc                  # Workers 部署配置（本地调试与远程部署共用）
├── .dev.vars.example               # Worker 变量示例（wrangler dev 与一键部署页共用）
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── tsconfig.base.json
├── eslint.config.js
├── .prettierrc.json / .prettierignore
├── .npmrc
├── .gitignore / .dockerignore
└── .claude/launch.json             # 本机预览配置（已忽略）
```

### 根目录

| 文件                           | 作用                                                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                 | 根清单与脚本：dev、dev:web、dev:api、dev:worker、dev:docker、stop:docker、clean 系列、build、typecheck、lint、format、test；`cloudflare.bindings` 描述一键部署页的待填项。 |
| `wrangler.jsonc`               | Workers 部署配置：入口、静态资源、D1 绑定（不写 `database_id`，部署时自动创建）与 `.sql` 文本规则；本地调试与远程部署共用。                                                |
| `.env.example`                 | Node 和 Docker 本地环境变量示例。                                                                                                                                          |
| `scripts/clean-local-data.mjs` | 按调试方式清理本地数据。                                                                                                                                                   |
| `.dev.vars.example`            | Worker 本地变量示例（`LOOM_SETUP_TOKEN`）；wrangler dev 与一键部署页共用。                                                                                                 |
| `pnpm-workspace.yaml`          | 工作区范围：`apps/*`、`packages/*`。                                                                                                                                       |
| `pnpm-lock.yaml`               | 依赖锁定；Docker 构建使用冻结锁文件。                                                                                                                                      |
| `tsconfig.base.json`           | 各包继承的严格 TypeScript 编译选项。                                                                                                                                       |
| `eslint.config.js`             | ESLint 9 扁平配置，忽略 `dist`、`node_modules`、`.wrangler`。                                                                                                              |
| `.prettierrc.json`             | 统一格式规则。                                                                                                                                                             |
| `.prettierignore`              | 格式化忽略范围。                                                                                                                                                           |
| `.npmrc`                       | `engine-strict=true`，强制 Node 版本要求。                                                                                                                                 |
| `.gitignore`                   | 忽略依赖、构建产物、本地数据库、密钥和 Wrangler 本地状态。                                                                                                                 |
| `.dockerignore`                | 缩小 Docker 构建上下文。                                                                                                                                                   |
| `CLAUDE.md`                    | 项目协作规范：分层约定、迁移单语句约定、验证与提交要求。                                                                                                                   |
| `README.md`                    | 快速开始、常用命令与当前项目状态。                                                                                                                                         |
| `.vscode/extensions.json`      | 推荐的编辑器扩展。                                                                                                                                                         |
| `.vscode/settings.json`        | 保存时格式化等共享设置。                                                                                                                                                   |
| `.claude/launch.json`          | 本机浏览器预览启动配置，已被忽略，不进入仓库。                                                                                                                             |

### apps/api —— 服务端

| 路径                                    | 作用                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/app.ts`                            | 组合根：健康检查、挂载认证、域名与站点路由、`/api/*` 404 兜底；不实现业务逻辑。                                    |
| `src/modules/auth/routes.ts`            | 认证 HTTP 层：读取 Cookie、映射状态码，并导出 `requireAuth` 守卫。                                                 |
| `src/modules/auth/service.ts`           | 认证业务：首次设置密码、登录、原子限速预扣、会话创建/校验/撤销。                                                   |
| `src/modules/domains/routes.ts`         | 域名 HTTP 层：注册路由、内置认证守卫（含 `/api/tags`），把服务错误映射为状态码与 `details`。                       |
| `src/modules/domains/service.ts`        | 域名业务：Zod 校验（含标签规范化）、名称查重、按到期日期推导状态，以及列表筛选/搜索/标签筛选/排序/分页与标签计数。 |
| `src/modules/sites/routes.ts`           | 站点 HTTP 层：注册路由、内置认证守卫（含 `/api/site-categories`），把服务错误映射为状态码与 `details`。            |
| `src/modules/sites/service.ts`          | 站点业务：Zod 校验、名称查重（NOCASE）、列表搜索/分类与启用筛选/分页与分类计数。                                   |
| `src/platform/adapters.ts`              | 把 `node:sqlite` 与 D1 binding 适配为共享仓储使用的 `Database`，生产与测试同源。                                   |
| `src/platform/d1-migrations.ts`         | Worker 侧迁移入口：调用运行时执行器；清单 `d1-migrations.generated.ts` 由脚本自动生成。                            |
| `src/platform/node-runtime.ts`          | Node 运行时：读取环境文件、打开 SQLite、执行迁移、组装平台选项并启动 HTTP 服务。                                   |
| `src/node.ts`                           | Node 开发入口：读取根目录 `.env`，配置数据库路径与端口并启动服务。                                                 |
| `src/docker.ts`                         | Docker 入口：SQLite 固定在 `/data`，由 Node 托管 `/app/web` 下的前端静态资源。                                     |
| `src/worker.ts`                         | Workers 入口：按请求用 D1 适配器创建应用，按协议决定 Cookie 安全标志；不缓存首个请求。                             |
| `test/node-runtime.test.ts`             | Node 运行时和环境文件读取测试。                                                                                    |
| `test/database/d1-migrations.test.ts`   | D1 迁移执行器测试。                                                                                                |
| `test/helpers/database.ts`              | 共享测试夹具：SQLite/D1 适配、迁移执行、Miniflare 构造与 HTTP 请求辅助。                                           |
| `test/database/compat.test.ts`          | 数据库级唯一、非空与 CHECK 约束在 SQLite 与本地 D1 上的一致性。                                                    |
| `test/database/api.test.ts`             | 经 HTTP 的双端域名 CRUD、列表筛选/搜索/标签筛选/排序/分页、标签计数、健康检查、404 与状态推导。                    |
| `test/database/sites.test.ts`           | 经 HTTP 的双端站点 CRUD、名称查重与大小写不敏感、搜索/分类与启用筛选/分页、分类计数与校验错误。                    |
| `test/database/auth.test.ts`            | 双端认证：初始化、登录、会话撤销、并发限速、8 小时过期。                                                           |
| `test/database/node-migrations.test.ts` | Node 迁移执行器：记录、漂移检测、重复执行、持久化与失败回滚。                                                      |
| `test/database/worker.test.ts`          | 在真实本地 Worker + D1 binding 中运行共享仓储。                                                                    |
| `tsup.config.ts`                        | 打包 Node 入口；`noExternal` 保证 workspace 源码被打进产物。                                                       |
| `tsup.docker.config.ts`                 | 打包 Docker 入口，复用同一 `noExternal` 列表。                                                                     |
| `package.json`                          | API 包脚本（dev:node、build、gen:d1-migrations、test）与依赖；Workers 配置统一在仓库根目录的 wrangler.jsonc。      |
| `tsconfig.json`                         | API 包类型检查配置，继承根基础配置。                                                                               |
| `local/loom.sqlite`                     | 本地开发数据库，运行时生成，已被忽略。                                                                             |

### apps/web —— 前端

| 路径                                                                | 作用                                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.html`                                                        | Vite HTML 入口，挂载 `#root`，内联防闪烁主题脚本。                                                                                                                       |
| `src/main.tsx`                                                      | 应用引导：注册 401 处理、启动时拉取认证状态、挂载 QueryClient、Router 与 ThemeProvider。                                                                                 |
| `src/App.tsx`                                                       | 根组件，渲染路由、全局加载层与 toast 容器。                                                                                                                              |
| `src/style.css`                                                     | Tailwind v4 引入与 shadcn 明暗主题变量。                                                                                                                                 |
| `src/vite-env.d.ts`                                                 | Vite 客户端类型引用。                                                                                                                                                    |
| `src/api/client.ts`                                                 | `fetch` 封装：JSON 处理、`ApiError`、401 统一登出、`authExempt` 跳过凭据类请求。                                                                                         |
| `src/api/auth.ts`                                                   | 认证请求函数：`authState`、`setupAuth`、`login`、`logout`。                                                                                                              |
| `src/api/domains.ts`                                                | 域名的增删改查与并发批量删除请求函数、列表查询参数与 `domainsQueryKey`。                                                                                                 |
| `src/api/__tests__/domains.test.ts`                                 | 列表查询参数构造、缓存键前缀与并发删除（404 视为已删除）的单元测试。                                                                                                     |
| `src/api/sites.ts`                                                  | 站点的增删改查与列表、分类请求函数、列表查询参数与 `sitesQueryKey`。                                                                                                     |
| `src/api/__tests__/sites.test.ts`                                   | 站点列表查询参数构造、查询键、请求路径与增删改请求体的单元测试。                                                                                                         |
| `src/api/index.ts`                                                  | API 模块汇总导出（client、domains、sites）。                                                                                                                             |
| `src/components/ui/*.tsx`                                           | shadcn/ui 基础组件（alert-dialog、badge、button、card、checkbox、dialog、dropdown-menu、input、label、select、sheet、switch、table、textarea、tooltip），只放通用样式。  |
| `src/components/ui/sonner.tsx`                                      | 全局 toast 容器：主题接入 ThemeProvider，配色沿用 popover 变量，位置为右下角。                                                                                           |
| `src/components/auth/AuthForm.tsx`                                  | 登录与首次设置密码共用表单：隐藏用户名、自动填充语义、各密码字段独立的显示/隐藏，提交时从 `FormData` 读取真实值。                                                        |
| `src/components/auth/auth-form.ts`                                  | 登录表单固定用户名与从 `FormData` 读取提交值，兜住浏览器自动填充不触发 `onChange` 的情况。                                                                               |
| `src/components/auth/__tests__/auth-form.test.ts`                   | 表单取值、缺字段与固定用户名的单元测试。                                                                                                                                 |
| `src/components/auth/PasswordInput.tsx`                             | 密码类输入框：右侧幽灵按钮切换明文/掩码，按钮不提交表单，可访问名称与 `aria-pressed` 随字段生成。                                                                        |
| `src/components/auth/__tests__/PasswordInput.test.tsx`              | 掩码/明文渲染与切换按钮可访问属性的组件测试。                                                                                                                            |
| `src/components/auth/__tests__/AuthForm.test.tsx`                   | 登录/初始化两种模式的隐藏用户名、自动填充属性与切换按钮的组件测试。                                                                                                      |
| `src/components/auth/auth-background.ts`                            | 登录页背景基础纯逻辑：网格尺寸、坐标换算网格与指针事件过滤。                                                                                                             |
| `src/components/auth/__tests__/auth-background.test.ts`             | 背景基础纯逻辑的单元测试。                                                                                                                                               |
| `src/components/auth/auth-snake.ts`                                 | 登录页贪吃蛇引擎纯函数：网格规模换算、卡片遮挡区换算与绕行、初始摆放、高亮点刷新、BFS 方向选择、步进、点击放点与视口适配。                                               |
| `src/components/auth/__tests__/auth-snake.test.ts`                  | 贪吃蛇引擎的确定性单元测试（含 200 步连续游动模拟）。                                                                                                                    |
| `src/components/auth/AuthBackground.tsx`                            | 登录页背景容器：静态网格、指针跟随高亮与柔光、贪吃蛇动画（自动游动吃高亮点、点击空白背景放点）、登录成功庆典（蛇吃品牌 icon 收缩爆炸后跳转）、光晕装饰与右上角操作槽位。 |
| `src/components/auth/__tests__/AuthBackground.test.tsx`             | 背景容器的结构组件测试。                                                                                                                                                 |
| `src/components/domains/DomainBatchBar.tsx`                         | 桌面端批量操作栏：有勾选时底部居中悬浮（z-30），显示已选条数，提供删除与取消选择。                                                                                       |
| `src/components/domains/__tests__/DomainBatchBar.test.tsx`          | 操作栏条数播报、按钮与悬浮定位的组件测试。                                                                                                                               |
| `src/components/domains/DomainBatchDeleteDialog.tsx`                | 批量删除确认框：列出待删域名，404 视为已删除，部分失败时确认框保留失败项并可重试。                                                                                       |
| `src/components/domains/__tests__/DomainBatchDeleteDialog.test.tsx` | 批量确认框文案组合、并发删除与缓存失效的组件测试。                                                                                                                       |
| `src/components/domains/DomainCardList.tsx`                         | 窄于 1024px 时显示域名卡片与操作按钮（“更多操作”菜单含“以此新建”），备注截断并提供完整内容提示；显示到期倒计时与筛选空状态。                                             |
| `src/components/domains/DomainDeleteDialog.tsx`                     | 应用内删除确认对话框。                                                                                                                                                   |
| `src/components/domains/DomainEmptyState.tsx`                       | 域名列表空状态：区分「还没有域名」与筛选无结果，并提供清除筛选。                                                                                                         |
| `src/components/domains/DomainFormDialog.tsx`                       | 新建与编辑共用的弹窗表单，新建时可带模板（“以此新建”）。                                                                                                                 |
| `src/components/domains/DomainTable.tsx`                            | 1024px 及以上显示域名表格：勾选列（全选本页、半选）、备注预览与查看（关闭后恢复焦点）、到期倒计时、状态与行操作（以此新建 / 编辑 / 删除）。                              |
| `src/components/domains/__tests__/DomainTable.test.tsx`             | 表格备注预览、倒计时、以此新建入口与两类空状态的组件测试。                                                                                                               |
| `src/components/domains/DomainToolbar.tsx`                          | 域名页顶部工具栏：搜索、状态筛选、排序与新建域名按钮。                                                                                                                   |
| `src/components/domains/__tests__/DomainToolbar.test.tsx`           | 工具栏可访问名称与清除搜索按钮的组件测试。                                                                                                                               |
| `src/components/domains/domain-list-query.ts`                       | 列表查询条件 reducer、每页条数状态（默认 20，可选 20/50/100）、页码边界、筛选判断与请求参数转换。                                                                        |
| `src/components/domains/__tests__/domain-list-query.test.ts`        | 查询条件重置、每页条数切换、页码边界与参数转换的单元测试。                                                                                                               |
| `src/components/domains/use-domain-list.ts`                         | 域名列表查询状态：搜索防抖、条件变化重置页码、切换每页条数、保留上一页数据与总数回落。                                                                                   |
| `src/components/domains/domain-selection.ts`                        | 勾选状态纯逻辑：勾选与查询条件绑定（改条件即失效，翻页与改每页条数保留）、单条增删、当前页全选/取消与表头三态。                                                          |
| `src/components/domains/__tests__/domain-selection.test.ts`         | 勾选增删、跨页保留、条件失效与表头三态的单元测试。                                                                                                                       |
| `src/components/domains/domain-form.ts`                             | 表单值转请求体（备注去首尾空格、为空时传 null）与表单初始值计算（编辑取原值、新建可带模板）。                                                                            |
| `src/components/domains/__tests__/domain-form.test.ts`              | 表单值转换与表单初始值的单元测试。                                                                                                                                       |
| `src/components/domains/domain-toast.ts`                            | 域名新建、编辑、删除与批量删除成功的 toast 文案。                                                                                                                        |
| `src/components/domains/__tests__/domain-toast.test.ts`             | 域名成功提示的文案与时长单元测试。                                                                                                                                       |
| `src/components/domains/StatusBadge.tsx`                            | 到期状态徽标（正常/即将到期/已过期）。                                                                                                                                   |
| `src/components/shared/Pagination.tsx`                              | 列表分页通用组件：上一页/下一页、首尾页禁用与页范围播报；`<nav>` 的读屏名称由调用方传入；同时传入可选条数与回调时显示「每页 N 条」下拉（窄屏隐藏）。                     |
| `src/components/shared/__tests__/Pagination.test.tsx`               | 分页读屏名称、页范围、首尾页状态与每页条数下拉的组件测试。                                                                                                               |
| `src/components/shared/ListEmptyState.tsx`                          | 列表空状态通用组件：区分「还没有内容」与筛选无结果，文案、图标与清除筛选动作由调用方传入。                                                                               |
| `src/components/shared/__tests__/ListEmptyState.test.tsx`           | 空状态两类文案与清除筛选按钮的组件测试。                                                                                                                                 |
| `src/components/shared/NotesDialog.tsx`                             | 只读备注弹窗通用组件：标题、读屏描述与内容由调用方传入，保留换行、弹窗内滚动；关闭动画期间保留最后一次打开的内容。                                                       |
| `src/components/shared/__tests__/NotesDialog.test.tsx`              | 备注弹窗标题、读屏描述与内容传递的组件测试。                                                                                                                             |
| `src/components/shared/clamp-page.ts`                               | 页码边界纯函数：把页码限制在 1 到最后一页之间，空结果保留第 1 页。                                                                                                       |
| `src/components/shared/app-toast.ts`                                | 应用级 toast 约定：成功提示停留 4 秒、失败提示停留 6 秒；域名与站点模块只负责拼文案。                                                                                    |
| `src/components/shared/__tests__/app-toast.test.ts`                 | 应用级 toast 的 severity、时长与失败原因传递的单元测试。                                                                                                                 |
| `src/components/sites/site-list-query.ts`                           | 站点列表查询条件 reducer、每页条数状态（默认 50，可选 20/50/100）、筛选判断与请求参数转换。                                                                              |
| `src/components/sites/__tests__/site-list-query.test.ts`            | 查询条件重置、每页条数切换、页码边界与参数转换的单元测试。                                                                                                               |
| `src/components/sites/use-site-list.ts`                             | 站点列表查询状态：搜索防抖、条件变化重置页码、切换每页条数、保留上一页数据与总数回落。                                                                                   |
| `src/components/sites/__tests__/use-site-list.test.tsx`             | 列表查询不保留上一页数据的单元测试。                                                                                                                                     |
| `src/components/sites/SiteToolbar.tsx`                              | 站点页顶部工具栏：搜索、分类筛选（带数量与失败重试）、启用筛选与新建站点按钮。                                                                                           |
| `src/components/sites/__tests__/SiteToolbar.test.tsx`               | 工具栏可访问名称、清除搜索按钮与新建入口的组件测试。                                                                                                                     |
| `src/components/sites/site-errors.ts`                               | 站点接口的错误码文案（重名、校验失败），其余沿用全局文案表。                                                                                                             |
| `src/components/sites/__tests__/site-errors.test.ts`                | 错误码到文案映射与回退的单元测试。                                                                                                                                       |
| `src/components/sites/site-form.ts`                                 | 表单值类型与初始值（编辑取原值）、字段校验（与后端契约共用长度常量与网址规则）与新建请求体转换（空可选字段传 null）。                                                    |
| `src/components/sites/__tests__/site-form.test.ts`                  | 表单校验（localhost、内网 IP 与非法网址）、空值转 null 与初始值的单元测试。                                                                                              |
| `src/components/sites/site-toast.ts`                                | 站点启用切换、新建、编辑、删除的 toast 文案。                                                                                                                            |
| `src/components/sites/__tests__/site-toast.test.ts`                 | 站点成功与失败 toast 的文案与时长单元测试。                                                                                                                              |
| `src/components/sites/SiteFormDialog.tsx`                           | 新建与编辑共用的弹窗表单：字段级校验与焦点管理、分类快捷按钮（打开时请求）、图标预览防抖（停止输入且网址合法才更新预览）。                                               |
| `src/components/sites/__tests__/SiteFormDialog.test.tsx`            | 表单弹窗的标题、字段、分类快捷按钮与请求体的组件测试。                                                                                                                   |
| `src/components/sites/SiteDeleteDialog.tsx`                         | 删除确认对话框：进行中禁止 Esc、失败显示错误、成功后等列表刷新再关闭。                                                                                                   |
| `src/components/sites/__tests__/SiteDeleteDialog.test.tsx`          | 删除确认文案与缓存失效的组件测试。                                                                                                                                       |
| `src/components/sites/site-icon.ts`                                 | favicon 地址推导（http/https 且可解析）与名称首字提取（按字符取、ASCII 转大写）。                                                                                        |
| `src/components/sites/__tests__/site-icon.test.ts`                  | favicon 推导边界与首字提取的单元测试。                                                                                                                                   |
| `src/components/sites/SiteIcon.tsx`                                 | 站点图标：圆角方块显示名称首字，叠加 `icon_url` 或源站 favicon，加载失败不重试、无破图。                                                                                 |
| `src/components/sites/__tests__/SiteIcon.test.tsx`                  | 图标来源优先级、降级与图片属性的组件测试。                                                                                                                               |
| `src/components/sites/SiteEmptyState.tsx`                           | 站点列表空状态：区分「还没有站点」与筛选无结果，并提供清除筛选。                                                                                                         |
| `src/components/sites/SiteTable.tsx`                                | 站点表格：名称新标签页链接、网址小字、分类小块、备注预览与弹窗查看（关闭后恢复焦点）、启用开关（请求进行中不可重复切换）与编辑、删除操作；容器内横向滚动。               |
| `src/components/sites/__tests__/SiteTable.test.tsx`                 | 表头顺序、链接属性、占位符、启用开关、行操作与两类空状态的组件测试。                                                                                                     |
| `src/components/sites/SiteCardList.tsx`                             | 窄于 1024px 的站点卡片：图标、名称链接、分类、网址、备注预览与全文弹窗、启用开关、编辑与删除。                                                                           |
| `src/components/sites/__tests__/SiteCardList.test.tsx`              | 卡片内容、开关状态、行操作与空状态的组件测试。                                                                                                                           |
| `src/components/layout/AppLayout.tsx`                               | 路由布局兼应用外壳：侧栏、header（主题切换、登出）与内容区，含手机导航抽屉。                                                                                             |
| `src/components/layout/LogoutButton.tsx`                            | header 右侧的退出登录按钮。                                                                                                                                              |
| `src/components/layout/SidebarNav.tsx`                              | 侧栏导航菜单与当前项高亮，支持折叠态与导航回调。                                                                                                                         |
| `src/components/layout/nav-links.ts`                                | 菜单数据与当前项匹配逻辑。                                                                                                                                               |
| `src/components/layout/nav-links.test.ts`                           | 菜单数据与匹配逻辑的单元测试。                                                                                                                                           |
| `src/components/theme/ThemeProvider.tsx`                            | 主题上下文：读取持久化主题、跟随系统偏好并应用到 `<html>`。                                                                                                              |
| `src/components/theme/ThemeToggle.tsx`                              | header 右侧的主题切换下拉菜单。                                                                                                                                          |
| `src/components/theme/theme.ts`                                     | 主题纯逻辑：选项常量、存储值解析、深色判定与 `dark` 类应用。                                                                                                             |
| `src/components/theme/theme.test.ts`                                | 主题逻辑单元测试。                                                                                                                                                       |
| `src/pages/LoginPage.tsx`                                           | 登录/初始化页面容器。                                                                                                                                                    |
| `src/pages/__tests__/LoginPage.test.tsx`                            | 登录/初始化两种模式下的页面接线组件测试。                                                                                                                                |
| `src/pages/DomainsPage.tsx`                                         | 域名管理主页：组合筛选、分页、卡片/表格列表、勾选状态与新建/编辑弹窗、单条/批量删除确认及焦点恢复。                                                                      |
| `src/pages/SitesPage.tsx`                                           | 站点管理主页：组合筛选、分页、卡片与表格按 1024px 切换、新建/编辑弹窗、删除确认、启用开关（统一发请求、读屏播报、失败提示与焦点恢复）。                                  |
| `src/pages/__tests__/SitesPage.test.tsx`                            | 列表加载失败、翻页加载态、数据就绪与弹窗接线的组件测试。                                                                                                                 |
| `src/routes/index.tsx`                                              | 路由表：`RequireAuth` 门控与嵌套布局路由。                                                                                                                               |
| `src/routes/paths.ts`                                               | 路由路径常量。                                                                                                                                                           |
| `src/stores/auth.ts`                                                | Zustand 认证状态与动作（refresh/login/setup/logout/expire）。                                                                                                            |
| `src/stores/auth.test.ts`                                           | 认证 store 单元测试。                                                                                                                                                    |
| `src/lib/api-errors.ts`                                             | 将 `ApiError` 映射为用户可读文案。                                                                                                                                       |
| `src/lib/clipboard.ts`                                              | 复制文本到剪贴板：优先 Clipboard API，不可用时回退到 DOM。                                                                                                               |
| `src/lib/clipboard.test.ts`                                         | 剪贴板复制的单元测试。                                                                                                                                                   |
| `src/lib/domain-expiry.ts`                                          | 按 UTC 日期计算到期天数与「已过期 / 今天到期 / 还有 N 天」文案。                                                                                                         |
| `src/lib/domain-expiry.test.ts`                                     | 到期倒计时的单元测试，覆盖当天、跨月/跨年与闰日。                                                                                                                        |
| `src/lib/focus.ts`                                                  | 焦点恢复选择：跳过断开或不可见的候选元素，返回是否成功聚焦。                                                                                                             |
| `src/lib/focus.test.ts`                                             | 焦点恢复选择的单元测试：原触发按钮、断开/隐藏时兜底与全部不可用。                                                                                                        |
| `src/lib/query-client.ts`                                           | 共享 TanStack QueryClient。                                                                                                                                              |
| `src/lib/storage.ts`                                                | localStorage 读写封装：不可用或失败时按无数据处理。                                                                                                                      |
| `src/lib/storage.test.ts`                                           | storage 封装的单元测试。                                                                                                                                                 |
| `src/lib/utils.ts`                                                  | shadcn 的 `cn` 类名合并工具。                                                                                                                                            |
| `components.json`                                                   | shadcn CLI 配置（radix-nova、别名、CSS 变量）。                                                                                                                          |
| `vite.config.ts`                                                    | React/Tailwind 插件、`@` 别名与 `/api` 开发代理。                                                                                                                        |
| `tsconfig.json`                                                     | Web 包类型检查配置。                                                                                                                                                     |
| `package.json`                                                      | Web 包脚本与依赖。                                                                                                                                                       |

### packages/contracts —— 共享契约

| 路径             | 作用                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `src/domains.ts` | 域名创建/更新/列表查询 schema（含标签规范化与上限）、记录与 DTO 类型、状态推导和日期工具。 |
| `src/sites.ts`   | 站点创建/更新/列表查询 schema、记录与 DTO 类型与长度上限常量。                             |
| `src/auth.ts`    | 密码哈希参数、会话时长与 Cookie 格式、`AuthState` 等共享认证契约。                         |
| `package.json`   | 子路径导出（`./domains`、`./sites`、`./auth`），避免 barrel 把无关模块带入 Worker。        |

### packages/database —— 数据访问

| 路径                                       | 作用                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `migrations/0001_domains.sql`              | 域名表：唯一名称与到期日期约束。                                                                         |
| `migrations/0002_notes.sql`                | 为域名表增加备注列。                                                                                     |
| `migrations/0003_app_user.sql`             | 单用户密码凭据（盐、哈希、迭代次数）。                                                                   |
| `migrations/0004_auth_session.sql`         | 服务端会话：令牌哈希与过期时间。                                                                         |
| `migrations/0005_login_attempt.sql`        | 旧版单行限速表，已废弃；由 `0007` 删除。                                                                 |
| `migrations/0006_login_rate_limit.sql`     | 按来源分桶的登录限速表。                                                                                 |
| `migrations/0007_drop_login_attempt.sql`   | 删除废弃的 `login_attempt` 表。                                                                          |
| `migrations/0008_domain_tags.sql`          | 为域名表增加 JSON 标签列（默认空数组，CHECK 保证合法 JSON）。                                            |
| `migrations/0009_domain_registered_on.sql` | 为域名表增加可空注册日期列（长度必须为 10）。                                                            |
| `migrations/0010_sites.sql`                | 站点表：NOCASE 唯一名称、必填网址、可空分类/图标/备注与启用开关。                                        |
| `src/domains.ts`                           | `Database` 最小 SQL 接口与域名仓储（CRUD、按名称查询、计数、筛选/搜索/标签筛选排序分页列表、标签计数）。 |
| `src/sites.ts`                             | 站点仓储（CRUD、按名称查询、搜索/分类与启用筛选排序分页列表、分类计数）。                                |
| `src/sql.ts`                               | 仓储共享的 SQL 辅助函数：ASCII 小写折叠与 LIKE 转义。                                                    |
| `src/auth.ts`                              | 认证仓储：用户凭据、会话查询/删除、限速原子预扣。                                                        |
| `src/node-migrations.ts`                   | Node 迁移执行器：校验和记录、漂移检测、单事务回滚。                                                      |
| `src/d1-migrations.ts`                     | D1 运行时迁移执行器：单 batch 事务（失败边界与 Node 一致）、并发安全、漂移检测。                         |
| `package.json`                             | 子路径导出与依赖声明。                                                                                   |

### deploy/docker —— 容器部署

| 路径                  | 作用                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------- |
| `Dockerfile`          | 两阶段构建：安装依赖并打包前端与 Docker 服务端；运行阶段非 root，数据库位于 `/data`。 |
| `compose.yaml`        | 本地源码构建：绑定 `127.0.0.1:13001`，读取根目录 `.env`，独立 volume 保存数据。       |
| `compose.deploy.yaml` | 使用 GHCR 镜像的部署配置。                                                            |

### docs —— 文档

| 路径                       | 作用                                                      |
| -------------------------- | --------------------------------------------------------- |
| `project-plan.md`          | 项目目标、当前状态、技术方向、结构与里程碑（本文件）。    |
| `local-development.md`     | 三种本地调试方式及清理命令。                              |
| `docker-deploy.md`         | Docker 安装、升级、备份与恢复。                           |
| `database-schema.md`       | 表结构、字段含义与状态推导。                              |
| `database-migrations.md`   | 迁移策略：单语句约定、双端执行方式与废弃说明。            |
| `database-validation.md`   | 数据库验证的结论与两端差异记录。                          |
| `deployment-validation.md` | Docker 与本地 Workers 的验证记录和限制。                  |
| `cloudflare-deploy.md`     | Cloudflare 部署：一键部署、自定义域名、备份与升级。       |
| `login-flow.md`            | 登录流程图（Mermaid）与安全边界。                         |
| `ci-release.md`            | CI 与发版流程：本地钩子、CI 任务、Release PR 与分支保护。 |

运行时生成、不进入仓库的内容：`*.sqlite` 本地数据库、`dist/` 构建产物、`.wrangler/` 本地状态。

## 开发里程碑

1. **最小骨架**：搭建 workspace、React 前端、Hono API、Node 和 Workers 入口，先用健康检查验证，不做业务；设置类型检查、lint、测试和构建。
2. **数据库验证**：以独立测试数据完成 D1 和本地 SQLite 域名 CRUD、约束、迁移及同一组集成测试，明确驱动加载与事务差异。
3. **部署验证**：Docker 镜像和 SQLite volume 持久化；Workers 静态资源、API、D1 binding 与真实测试环境验证。创建云资源或产生费用前先确认。
4. **基础业务**：确认数据模型及认证策略，逐步实现域名管理；服务端重新校验所有输入。状态从到期日期推导。
5. **后续功能**：根据优先级补充 DNS、账号、仪表盘、Passkey、到期巡检和通知。
6. **发布运维**：基础 CI、安装升级、备份恢复和部署说明；数据库迁移与应用回滚分别规划。

日常可用 Node + SQLite 开发，但每完成涉及数据库或运行时的功能，应同时验证本地 D1 和 Worker 构建；里程碑再测试 Docker 和真实 Cloudflare。

## Cloudflare 一键部署方向

仓库根目录统一 Wrangler 配置、`dev:worker` 脚本、Deploy 按钮与中文部署文档（[cloudflare-deploy.md](cloudflare-deploy.md)）。命令行和按钮部署已在真实账号验证，数据库迁移在首次访问时自动执行；Workers Builds 推送部署等未验证事项见部署验证记录。

## 下一步建议

先完成里程碑 1：建立最小可运行结构，并验证 Node 和本地 Workers 的健康检查。不要在此阶段引入生产资源、迁移真实数据、实现完整业务或配置自动生产部署。保留现有仓库修改；不自动提交或推送。
