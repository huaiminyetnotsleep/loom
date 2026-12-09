# Loom 项目协作规范

## 项目与架构

- 使用 pnpm workspace、TypeScript、React + Vite 和 Hono；详细规划参见 `docs/project-plan.md`，其中尚未验证的选型只是建议。
- `apps/web` 为前端，`apps/api` 为共享 API 和 Node、Workers 入口。业务逻辑与平台依赖分离，避免将 Node 专用模块引入 Worker。
- Cloudflare D1 与 Docker SQLite 是独立数据源，不假定数据同步或事务行为相同。未验证的数据库、认证和部署方案不要当作已实现。
- `packages/database/migrations` 中每个迁移文件只包含一条 SQL 语句；测试 fixture 与两个迁移执行器（Node、Worker）依赖该约定。Worker 侧清单由 scripts/gen-d1-migrations.mjs 自动生成，勿手改，新增迁移无需登记。
- 前端分层约定：UI 一律使用 shadcn/ui 组件（`src/components/ui`）；可复用业务组件、样式与 API 调用必须抽离，不写在页面内；API 按模块组织在 `src/api`，路由集中定义在 `src/routes`。新增页面遵循现有分层。
- API 分层约定（参照 Hono 官方最佳实践）：`apps/api/src/app.ts` 只作组合根，按功能模块拆分在 `src/modules/<feature>/`，每个模块分 `routes.ts`（仅 HTTP 解析、Cookie 与状态码映射）与 `service.ts`（业务逻辑与校验，结果用可辨别联合表示错误）；仓储与 SQL 保持在 `packages/database`。新增业务模块遵循该分层。
- 按实际需求增加模块和依赖，不为未来功能预建空目录或引入不必要的包。

## 代码和格式

- 以 `.prettierrc.json` 和 ESLint 配置为准，不另行制定与工具冲突的格式规则。修改代码或配置后格式化涉及的文件；`pnpm format` 可格式化整个项目，`pnpm format:check` 用于检查。
- 保持 TypeScript 严格类型检查，避免用 `any`、类型断言或忽略错误来掩盖问题；在边界处验证不可信输入。
- 优先沿用现有目录和命名习惯，保持变更聚焦；涉及行为变更时添加或更新相应测试。
- 不提交真实密钥、环境文件、本地数据库或生成的构建产物。

## 验证和操作

- 完成变更后，根据影响运行 `pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test` 和必要的 `pnpm build`；未运行或失败的检查应明确说明。
- 涉及数据库或运行时的功能，同时验证本地 D1 和 Worker 构建；数据库阶段使用独立测试数据，不使用真实数据。
- 操作前保留用户已有未提交修改。未经用户明确要求，不提交或推送；创建云资源或可能产生费用的操作先取得确认。
