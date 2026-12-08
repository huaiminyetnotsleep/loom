# Loom

Loom 是一个规划中的域名管理项目，目标是在同一套代码中支持 Cloudflare 和 Docker 两种部署方式。

## 项目状态

已有最小骨架、本地数据库与部署验证、域名管理 API，以及单用户密码认证（PBKDF2 哈希、数据库会话、登录失败限速、首次部署初始化设置密码）；尚无业务界面，不能公开部署。API 概览见 `apps/api/src/app.ts`，数据库与部署验证的限制分别见 [数据库兼容性验证](docs/database-validation.md) 和 [部署验证](docs/deployment-validation.md)。

## 规划方向

- 管理域名信息，并根据到期日期提供状态与提醒。
- 支持数据导入与导出，以及后续的账号、DNS 信息和通知管理。
- 提供 Cloudflare 和 Docker 两种部署方式。

以上为规划方向，具体功能范围和实现方式可能随开发调整。

## 技术方向

当前拟评估使用 React、Vite、Hono 和 TypeScript，配合 Cloudflare D1 或 Docker 中的 SQLite 存储。数据库驱动、认证、部署和双平台兼容性仍需通过实际验证，尚未确定最终方案。

Cloudflare 与 Docker 部署默认各自使用独立数据库，不会自动同步数据。

## 本地开发

需要 Node.js 22.12 或更新版本，以及 pnpm 10。安装依赖：

```bash
pnpm install
```

分别启动 API 和前端（前端开发服务器将 `/api` 代理到 Node API 的 3000 端口）：

```bash
pnpm dev:api
```

```bash
pnpm dev:web
```

也可以使用 `pnpm dev:worker` 启动本地 Workers API；默认端口为 8787，与前端代理的 3000 端口不同，直接访问 `http://localhost:8787/api/health` 即可检查。Node API 的健康检查地址为 `http://localhost:3000/api/health`。

执行 `pnpm typecheck`、`pnpm lint`、`pnpm test` 和 `pnpm build` 检查项目。Workers 构建使用 dry-run，不会部署或创建云资源。数据库隔离测试的范围和限制参见 [数据库兼容性验证](docs/database-validation.md)。

### 代码格式化

项目使用 Prettier 统一格式化代码、JSON、文档等文件。运行 `pnpm format` 格式化项目，运行 `pnpm format:check` 检查格式而不修改文件。VS Code 用户安装推荐的 Prettier 扩展后，项目配置会在保存时自动格式化；其他编辑器可配置使用项目本地的 Prettier 和 `.prettierrc.json`。提交前请执行格式检查。

## 开发路线

1. 搭建最小项目结构与开发环境。
2. 验证 D1 和 SQLite 的数据访问及迁移。
3. 分别验证 Cloudflare 和 Docker 部署。
4. 逐步实现认证、域名管理及其他功能。
5. 完善安装、升级、备份和恢复文档。

## 安全提示

请勿将真实密钥、环境变量文件或本地数据库提交至仓库。正式部署前，应完成认证、初始化和备份方案的安全验证。
