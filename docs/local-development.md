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

命令先构建前端，再启动 Worker。日志显示在终端，按 Ctrl+C 停止。首次请求或命中的定时触发时自动迁移本地数据库。Node/Docker 启动并迁移成功后会自动执行每日清理任务（立即一次、此后每 24 小时；依次清理操作日志、通知记录和任务日志并写一条数据清理任务日志），并运行通知的每小时 UTC 整点定时器（每次触发写一条通知任务日志），见[操作日志](operation-log.md)、[通知](notifications.md)与[任务日志与手动触发](task-log.md)。Worker 的两条 Cron（每日清理 `0 3 * * *` 与每小时 UTC 整点的通知定时 `0 * * * *`）在本地 `wrangler dev` 默认不自动按点触发；命中时会先自动迁移再执行并写任务日志。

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

## 本地试定时任务

`wrangler dev` 不自动触发 Cron；Node/Docker 的定时器要等到下一个 UTC 整点（每小时第 00 分）才会跑。想马上验证定时逻辑，沿用现有测试里的办法，不发真实对外请求：

- **Worker 的 `scheduled` 两条路径**：`apps/api/test/database/worker-scheduled.test.ts` 用 Miniflare 的本地 scheduled 入口 `http://localhost/cdn-cgi/local/scheduled?cron=<表达式>&format=json`（构造 Miniflare 时开 `unsafeTriggerHandlers: true`）分别以显式真实表达式 `0 3 * * *` 与 `0 * * * *` 触发，并验证 UTC 03:00 两条路径互不重复派发且各自写一条任务日志（数据清理、通知任务，运行环境 Worker）、缺失/空值/未知和旧 `*/5 * * * *` 表达式无操作且不迁移、不写任务日志、不改动预置的过期记录与到期通知哨兵；出站请求由本地出站记录器截获并检查。单独运行该文件：`pnpm --filter @loom/api test test/database/worker-scheduled.test.ts`。
- **Node 的通知定时与清理流程**：`apps/api/test/database/notifications-scheduled.test.ts` 直接调用 `runScheduledNotificationTick(db, now)` 与 `runNotificationRecordCleanup(db, now)`；`task-logs-node-background.test.ts` 验证启动清理（无计划时间）、每 24 小时清理的名义计划时间、停机后不逐轮补跑、每小时 UTC 整点通知任务及任务日志记录；`task-logs-automatic-cleanup.test.ts`、`task-log-cleanup.test.ts` 等验证任务日志清理上限、严格截止时间与步骤汇总；`node-runtime.test.ts` 验证 Node 定时器整点对齐、延迟后重算与停止释放；到期扫描、派发和写操作后派发分别另有 `notifications-expiry-scan.test.ts`、`notifications-dispatcher.test.ts`、`notifications-immediate-dispatch.test.ts` 覆盖。这些测试都在 Node SQLite 与本地 D1 上双端运行；手动触发与任务日志 API 的用例见[任务日志与手动触发](task-log.md#实现与验证位置)。
- **在 `pnpm dev` 里实际走一趟**：先在「系统设置」确认系统时区（新初始化的本地库会沿用初始化浏览器时区或 UTC；从旧版本升上来的库先按旧 `tzOffset` 或 UTC 运行，只有旧设置里真实保存了合法 `tzOffset`（含 0）时页面才提示旧版固定偏移，建议重新选择并保存）。然后到「通知设置」查看提醒时间按哪个系统时区解释，在整点下拉里选一个已经过去、仍在 6 小时补发窗口内的整点（或等到下一个目标整点），造一条剩余天数为 30 或 14、或在 -7 到 7 之间的域名并配置一个启用渠道，等下一个 UTC 整点的定时扫描跑完后查看「最近发送」，并在「系统 → 任务日志」查看对应的通知任务记录与步骤统计。到期提醒按目标提醒的当地日期判断和去重（`expiry:v2:<当地日期>`），本地调试跨零点或夏令时以自动化测试为准；注意通用 Webhook 的地址校验拒绝 localhost / 回环地址，本地起接收端时要用局域网地址或容器名（见[通知](notifications.md#安全)）。
- **在任务日志页试手动触发**：`pnpm dev` 下打开「系统 → 任务日志」，点「手动触发」可试测试通知或本地今日域名到期提醒；预览只读，确认后会按当前服务端已保存的已启用渠道真实外呼。本地调试请使用测试数据和本地可控接收端，不要填写真实凭据或将真实通知发到外部；通用 Webhook 的地址限制同上。超时或不确定时按弹窗里的「查询执行结果」使用原请求 ID 只读查回，不要重复点击发送；具体边界见[任务日志与手动触发](task-log.md)。
- **系统时区相关测试**：`system-settings.test.ts`、`domains-time-zone.test.ts`、`operation-logs-time-zone.test.ts`、`task-logs-time-zone.test.ts`、`notifications-expiry-scan.test.ts` 在 Node SQLite 与本地 D1 双端运行；`worker-time-zone.test.ts` 把纯函数打包后在本地 workerd/Miniflare 中运行并与 Node 的 `Intl` 结果对比选定操作。真实 Cloudflare 生产运行时的时区库差异和真实浏览器端到端验收没有在本地自动化中覆盖。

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
- **日期、倒计时、日志时间或提醒时间不符**：先打开侧栏「系统 → 系统设置」检查系统时区，页面会显示当前是 IANA 时区（地区时区或 UTC）、旧版固定偏移（仅旧设置真实保存了合法 `tzOffset` 时）还是已损坏。旧库升级后不会自动迁移旧 `tzOffset`；没有旧偏移时按 UTC 运行且不会显示固定偏移提示。重新选择一个地区时区（或 UTC）并保存即可；服务器和本机浏览器时区不会参与计算。通知提醒时间 `HH:mm` 按系统时区解释，页面用整点下拉选择（旧库分钟值显示为旧版时间并原样保留），改时区后不需要重新保存提醒时间；操作日志与任务日志的「今天」、时间显示和手动今日提醒同样按系统时区解释（见[系统时区](system-time-zone.md)）。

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
