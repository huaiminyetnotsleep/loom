# 本地开发

本文面向修改 Loom 代码的开发者。正式部署请看 [Docker 部署](docker-deploy.md)或 [Cloudflare 部署](cloudflare-deploy.md)。三种方式的数据相互独立，不会同步。

## 选择调试方式

| 方式   | 用途与命令                          | 地址                   | 更新代码                         | 数据位置                                      |
| ------ | ----------------------------------- | ---------------------- | -------------------------------- | --------------------------------------------- |
| Node   | 日常开发：`pnpm dev`                | http://localhost:5173  | 前端热更新，API 自动重启         | `apps/api/local/loom.sqlite`                  |
| Worker | 验证 Cloudflare：`pnpm dev:worker`  | http://localhost:8787  | 后端自动重载；前端需重启重新构建 | `.wrangler/local-dev/`                        |
| Docker | 验证源码构建镜像：`pnpm dev:docker` | http://127.0.0.1:13001 | 无热更新，重新运行命令构建       | Docker 数据卷 `loom-dev_loom-validation-data` |

## 首次准备

需要 Node.js 22.12+ 和 pnpm 10，Docker 调试还需要启动 Docker Desktop 或 Docker 服务。

```bash
pnpm install
```

Node 和 Docker 调试使用根目录 `.env`：

```bash
cp .env.example .env
```

Worker 调试使用根目录 `.dev.vars`：

```bash
cp .dev.vars.example .dev.vars
```

在需要的文件中填写 `LOOM_SETUP_TOKEN`，至少 32 个字符，可用 `openssl rand -hex 32` 生成。两个文件可用相同或不同令牌，均已被 Git 忽略。已有环境变量优先于 Node 的 `.env`；Worker 没有 `.dev.vars` 时 Wrangler 可能使用 `.env`。

## 启动、停止和日志

### Node

```bash
pnpm dev
```

终端中同时显示前后端日志，按 Ctrl+C 停止。也可分别运行 `pnpm dev:api` 和 `pnpm dev:web`，在两个终端查看日志。

### Worker

```bash
pnpm dev:worker
```

命令先构建前端，再启动 Worker。日志显示在终端，按 Ctrl+C 停止。首次请求或定时触发时自动迁移本地数据库。Node/Docker 启动并迁移成功后会自动清理操作日志（立即一次、此后每日，见[操作日志](operation-log.md)）；Worker 的每日 Cron 在本地 `wrangler dev` 默认不自动按点触发。

### Docker

```bash
pnpm dev:docker
```

命令构建本地源码并输出日志，按 Ctrl+C 停止容器。移除调试容器但保留数据：

```bash
pnpm stop:docker
```

查看日志：

```bash
docker compose -f deploy/docker/compose.yaml logs -f
```

## 清空本地数据

**先停止对应服务。清空会删除密码和所有域名记录，不能撤销。** 自定义 `DATABASE_PATH` 不会被清理。

| 命令                | 删除范围                                   |
| ------------------- | ------------------------------------------ |
| `pnpm clean:node`   | `apps/api/local/` 中被 Git 忽略的文件      |
| `pnpm clean:worker` | `.wrangler/local-dev/` 中被 Git 忽略的文件 |
| `pnpm clean:docker` | 调试容器、网络与数据卷，不删除镜像         |
| `pnpm clean`        | 以上三种数据                               |

Docker 命令需要 Docker 服务运行及根目录 `.env` 存在。所有 Loom 仓库副本默认共用名为 `loom-dev` 的 Docker 调试项目和数据卷；清理任意副本会删除共用数据，请先确认其他副本不再使用。清空后重新用令牌设置密码。

## 常见问题

- **端口被占用**：检查 3000、5173、8787 或 13001；Vite 可能自动选择下一个端口，请以终端输出为准。Node 前端代理固定指向 3000。
- **提示未配置令牌**：检查对应 `.env` 或 `.dev.vars` 是否填写至少 32 个字符，修改后重启。
- **忘记密码**：没有找回功能，清空对应数据后重新初始化；所有域名记录也会丢失。
- **登录被限速**：本地请求通常共用来源，15 分钟内最多 5 次登录尝试，成功也计数。等待窗口结束；清空数据也会重置限速，但会删除全部数据。
- **Docker 无法连接**：确认 Docker Desktop 或 Docker 服务已启动。

## 检查和测试

```bash
pnpm format:check
```

```bash
pnpm lint
```

```bash
pnpm typecheck
```

```bash
pnpm test
```

```bash
pnpm build
```
