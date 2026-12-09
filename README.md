# Loom

Loom 是一个规划中的域名管理项目，目标是在同一套代码中支持 Cloudflare 和 Docker 两种部署方式。

## 项目状态

已有最小骨架、本地数据库与部署验证、域名管理 API，以及单用户密码认证（PBKDF2 哈希、数据库会话、登录失败限速、初始化令牌保护首次设置、Origin 来源校验）；前端已实现登录与域名列表页。尚无编辑/导入导出界面。版本发布时 Docker 镜像自动构建并推送到 GHCR。部署方式见 [Cloudflare 一键部署](#cloudflare-一键部署) 和 [Docker 部署](#docker-部署)。数据库表结构与迁移策略分别见 [数据库表设计](docs/database-schema.md) 和 [数据库迁移设计](docs/database-migrations.md)。

## 规划方向

- 管理域名信息，并根据到期日期提供状态与提醒。
- 支持数据导入与导出，以及后续的账号、DNS 信息和通知管理。
- 提供 Cloudflare 和 Docker 两种部署方式。

以上为规划方向，具体功能范围和实现方式可能随开发调整。

## 技术方向

当前拟评估使用 React、Vite、Hono 和 TypeScript，配合 Cloudflare D1 或 Docker 中的 SQLite 存储。数据库驱动、认证、部署和双平台兼容性仍需通过实际验证，尚未确定最终方案。

Cloudflare 与 Docker 部署默认各自使用独立数据库，不会自动同步数据。

## Cloudflare 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huaiminyetnotsleep/loom)

点击按钮，Cloudflare 会把仓库复制到你的 GitHub 账号，自动创建 Worker 与 D1 数据库并完成部署。部署页面会要求填写初始化令牌 `LOOM_SETUP_TOKEN`（至少 32 个字符，可用 `openssl rand -hex 32` 生成；只在首次设置管理员密码时使用一次）。完整说明见 [Cloudflare 部署](docs/cloudflare-deploy.md)。

## Docker 部署

发布版本时镜像自动构建为多架构（amd64 / arm64）并推送到 GHCR：`ghcr.io/huaiminyetnotsleep/loom`，面向最终用户：

- [安装](docs/install.md)
- [升级](docs/upgrade.md)
- [备份与恢复](docs/backup-restore.md)

compose 参考配置：[deploy/docker/compose.deploy.yaml](deploy/docker/compose.deploy.yaml) 直接使用 GHCR 镜像；[deploy/docker/compose.yaml](deploy/docker/compose.yaml) 是从源码构建的本地验证配置。

## 本地开发

需要 Node.js 22.12 或更新版本，以及 pnpm 10。安装依赖：

```bash
pnpm install
```

首次打开页面时需要设置管理员密码，并填入环境变量 `LOOM_SETUP_TOKEN`（至少 32 个字符，密码设置完成后失效）。全部环境变量示例见 [.env.example](.env.example)：

```bash
export LOOM_SETUP_TOKEN="$(openssl rand -hex 32)"   # 记下这个值，初始化页面要填
```

分别启动 API 和前端（前端开发服务器将 `/api` 代理到 Node API 的 3000 端口）：

```bash
pnpm dev:api
```

```bash
pnpm dev:web
```

也可以用 `pnpm dev:worker` 验证 Cloudflare 这条部署路径：一条命令构建前端并启动本地 Worker，首次访问时应用会自动在本地 D1 上执行数据库迁移；直接在浏览器打开 `http://localhost:8787` 就是完整应用（`/api/health` 可检查数据库状态）。注意两点：前端是构建产物，改完前端要重跑这条命令；本地数据隔离在已被 git 忽略的 `.wrangler/local-dev` 目录。本地 Worker 的初始化令牌从仓库根目录的 `.dev.vars` 读取（复制 [.dev.vars.example](.dev.vars.example) 后填值）。日常前端开发仍用 `pnpm dev:api` + `pnpm dev:web`，此时 Node API 的健康检查地址为 `http://localhost:3000/api/health`。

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

请勿将真实密钥、环境变量文件或本地数据库提交至仓库。初始化与跨站请求防护已就位，备份与恢复流程见[备份文档](docs/backup-restore.md)；正式公开部署前，还应完成生产环境的实际验证。
