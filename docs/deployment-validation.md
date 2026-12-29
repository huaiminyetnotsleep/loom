# 部署验证

本文记录的都是开发期验证，全部使用独立测试数据。远程 Cloudflare 的部署链路已实测（见下）；真实 Cloudflare 账号上的定时任务自动触发、备份相关能力（Time Travel 恢复与导出）尚未在真实库上验证，不要在验证环境导入真实数据。

## 本地 Cloudflare Workers

Workers 的部署配置在仓库根目录的 [wrangler.jsonc](../wrangler.jsonc)（本地调试与远程部署共用）：D1 绑定不写 `database_id`，本地调试时 wrangler 自动创建本地库，远程部署时由 Cloudflare 创建。迁移 SQL 随 Worker 打包，由应用在首次请求或定时触发时自动执行（见[数据库迁移设计](database-migrations.md)）。本地验证只需一条命令：

```bash
pnpm dev:worker
```

它会构建前端、启动本地 Worker（数据隔离在 `.wrangler/local-dev`，不创建云资源）。注意：wrangler CLI 迁移时代留下的旧本地库（有业务表但没有 `loom_migrations` 记录）无法被运行时执行器接管，迁移会报 "table already exists"——删除对应的本地状态目录后重跑本命令即可。2026-12-09 在本机验证：空库首次访问自动完成迁移；静态首页、SPA 深链接回退 `index.html`、带 D1 的 `/api/health` 返回数据库正常、初始化/登录/建域名全流程、不存在 API 路由返回 404 而非页面；`pnpm build` 的 dry-run 能用根配置打包 Worker（前端产物必须先存在，`pnpm build` 已按此排序）。缺失数据库绑定时默认健康检查仅表示服务进程可用，并不证明数据库可用。

2026-12-25 新增的自动化测试通过 Miniflare 的 scheduled 触发入口验证：没有任何 fetch 时由 `scheduled` 先完成迁移再清理过期操作日志、删除失败输出固定告警且下一轮恢复、迁移失败不被吞掉；Node/Docker 启动后立即清理与每 24 小时调度、读访问兜底限频用可控时钟与假定时器验证。真实 Cloudflare 账号上的 Cron 触发、D1 清理行为尚未验证。

2026-12-27 的通知功能（旧版 5 分钟节拍，现已被 2026-12-29 的每小时调度取代）沿用同一套 Miniflare scheduled 入口，在本地 Worker 运行时里验证了三条路径：`0 3 * * *` 那条清理 30 天前的通知记录，并清理操作日志；未知 Cron 表达式按每日清理路径处理；`*/5 * * * *` 那条完成到期扫描、释放卡住的记录与派发，并能把一条到期 Webhook 通知真正发出去（请求由本地出站记录器截获，检查了 POST 方法、Standard Webhooks 请求头、`webhook-signature` 的 HMAC 计算、请求体与记录状态变为 `sent`）。Node/Docker 侧的通知 5 分钟定时器（对齐到 5 分钟整倍数、启动不立即跑）与挂在操作日志清理后的 30 天通知记录清理用可控时钟与假定时器验证；所有对外请求都是假 `fetch` 或本地出站记录器，没有访问真实接收端。真实 Cloudflare 账号上的两条 Cron 自动触发、生产 D1 上的定时派发，以及对真实 Telegram / Discord / 飞书 / 钉钉 / 公网 Webhook 接收端的送达仍未验证。

系统时区相关行为在本地自动化测试中覆盖：`system-settings.test.ts` 验证 API 校验与来源保护、首次初始化时区写入与回退、旧库固定偏移/UTC 兼容、损坏与修复、通知保存策略；`domains-time-zone.test.ts`、`operation-logs-time-zone.test.ts`、`notifications-expiry-scan.test.ts` 验证域名日期快照、日志 `today` 与 `tzOffset` 忽略、17 个提醒节点、6 小时补发窗口、夏令时跳时与回拨、跨日切换及旧键独立，这些文件都在 Node SQLite 与本地 D1 双端运行。`worker-time-zone.test.ts` 把时区纯函数打包到本地 workerd/Miniflare 运行，与 Node 的 `Intl` 对比选定操作；前端交互由组件测试覆盖，其中 `system-date-sync.test.ts` 与 `system-date-sync-timing.test.ts` 验证日期/时区校准、约 2 秒延迟复查、次数上限与对齐重置、滚动范围不校准，域名与通知保存对两个时区错误码的中文映射也有测试（不暴露原始错误码，域名表单保留草稿）。**真实 Cloudflare 生产运行时的 `Intl` 时区库与本地 Node/workerd 的差异、真实浏览器中的端到端验收尚未验证**；也没有在真实 Cloudflare 或 Docker 环境重新走系统时区的实际升级演练。

2026-12-29 的通知降频（每小时 UTC 整点执行）在本地自动化测试中验证：Node/Docker 定时器对齐到下一个 UTC 整点、启动不立即扫描、提前唤醒不扫描并按当前时钟重排、运行延迟后按当时时钟重算下一个整点、时钟回拨/无效时钟不忙等且停止时释放；真实 Worker 运行时用 Miniflare 的 scheduled 入口以显式 `0 3 * * *` 与 `0 * * * *` 分别触发，验证每日清理只清过期操作日志与 30 天前通知记录、每小时扫描只扫描/释放/派发且不动旧记录、UTC 03:00 两条表达式不重复派发；缺失、空值、未知与旧 `*/5 * * * *` 表达式在数据库访问、迁移与 `waitUntil` 登记之前无操作返回，预置的过期可删记录、待发送到期记录、卡住记录与到期域名哨兵均原样不变且无外呼；Node SQLite 与本地 D1 双端验证新基础退避 1/2/4/8 小时、最多 5 次、24 小时 TTL 边界（等于 TTL 永久失败、早 1 毫秒仍可重试）、保留已有在途重试时间和写操作即时派发不会提前发送未来重试，以及普通 5xx 与明确 `Retry-After: 3600` 在下一趟整点早 3 毫秒时保持待重试、再下一趟整点才发送的毫秒级时序回归；到期扫描补充验收 Asia/Kathmandu（UTC+5:45）整点扫描、跨 UTC 日期按本地目标日去重以及旧库 `09:15` 分钟值在目标后的首次整点扫描。前端通知设置组件测试覆盖 24 个整点选项、旧 `09:15（旧版时间）` 兼容显示与保留、主动改选整点，以及保存中受控下拉关闭、键盘激活/typeahead 与重复提交拦截，同时放行 Tab/Shift+Tab 保留焦点。真实 Cloudflare 账号上的 Cron 自动触发、真实浏览器手工验收仍未验证（任务日志接入后的清理与日志记录用例见同日下一条）。

2026-12-29 任务日志与手动触发的本地自动化测试覆盖：`apps/api/test/database/` 下的 `task-logs.test.ts`、`task-log-contracts.test.ts`、`task-log-cleanup.test.ts`、`task-logs-automatic-*.test.ts`、`task-logs-negative-paths.test.ts`、`task-logs-time-zone.test.ts`、`task-logs-worker.test.ts`、`task-logs-routes-auth.test.ts` 与 `manual-notifications.test.ts`、`manual-notifications-worker.test.ts`（Node SQLite 与本地 D1 双端，Worker 路径用 Miniflare 的本地 scheduled 入口），以及 `apps/api/test/` 下的纯契约、映射、路由鉴权与 Node 后台编排用例（`task-log-automatic-mapping.test.ts`、`task-log-manual-contracts.test.ts`、`task-log-manual-routes-auth.test.ts`、`task-logs-node-background.test.ts`），覆盖任务日志的形状约束与只读查询、执行中超过 1 小时读取为结果未知与迟到结算、30×24 小时查询窗口与每日有界清理（每批 500 行、每轮最多 20 批、严格截止）、步骤失败/尝试耗尽/处理异常写回失败的映射、自动任务日志写入失败不阻断业务、Cron 非白名单表达式不写日志且不迁移、Node 启动清理与每 24 小时名义计划时间、手动预览只读且不写库、确认令牌与占位去重、同请求 ID 的精确重放/执行中/冲突与查回、预览后渠道变化或跨日/换时区 stale、设置与配置密钥损坏安全失败、每批并发上限与部分/全部失败、渠道结果只存受限字段，以及写入不触碰自动通知队列与去重。前端组件测试覆盖手动弹窗的渠道选择、只读预览与失效、确认发送、执行超时待确认、按原请求 ID 只读查回、发起新任务与结果展示。以上记录的是本地自动化用例的覆盖范围；本次文档整理没有重新运行这些测试，真实 Cloudflare 账号上的 Cron 自动触发、生产 D1 上的任务日志写入与清理、真实通知渠道送达和真实浏览器手工端到端验收仍未验证。

## 真实 Cloudflare 首次部署（2026-12-09）

用命令行 `wrangler deploy` 完成首次真实部署（Worker 与 D1 均名为 loom）。实测结果：

- 部署自动创建 Worker 与 D1（配置不写 `database_id`）；
- 迁移在首次请求或定时触发时自动执行，`/api/health` 直接返回数据库正常，没有手动迁移步骤；
- `LOOM_SETUP_TOKEN` 设置后生效：错误令牌返回 403 `invalid_setup_token` 而非"未配置"；
- 管理员密码设置与登录由用户在浏览器完成。

过程中发现并修复两个只在真实环境暴露的问题：

1. **Workers 的 PBKDF2 迭代上限**：生产运行时限制 PBKDF2 迭代不超过 100,000（本机 miniflare 的 workerd 不强制该上限，本地测试无法复现），默认 310,000 次导致初始化接口 500；修复为 Worker 入口传 100,000（差异说明见[登录与会话流程](login-flow.md)）。
2. **部署会清除 dashboard 上配置的普通变量**：`wrangler deploy` 默认按配置重建绑定，普通变量不在配置即被删除；Secret 类型总是保留（wrangler 源码与官方文档确认）。已在 wrangler.jsonc 配置 `keep_vars: true`。

### Deploy 按钮验收（2026-12-09）

用另一个全新的 Cloudflare 账号完整走通一键部署：部署配置页出现 `LOOM_SETUP_TOKEN` 填写栏；Worker 与数据库名可自定义（默认 loom）；构建与部署命令自动预填、流程与 [cloudflare-deploy.md](cloudflare-deploy.md) 描述一致。填入的令牌以**普通变量**形式落到 Worker（控制台明文可见，非 Secret）。用户删除了命令行部署的实例，以按钮部署的实例取代。

尚未验证：Workers Builds 推送部署、自定义域名、Time Travel 恢复与导出、两条 Cron 的自动触发。

## Docker

Docker 相关文件：[deploy/docker/Dockerfile](../deploy/docker/Dockerfile)、[compose.yaml](../deploy/docker/compose.yaml)（从源码构建的本地验证配置）与 [compose.deploy.yaml](../deploy/docker/compose.deploy.yaml)（面向用户的镜像部署参考配置）；面向用户的部署文档见 [Docker 部署](docker-deploy.md)。

### 源码构建验证

[compose.yaml](../deploy/docker/compose.yaml) 仅绑定 `127.0.0.1:13001`（本机 3001 已被无关进程占用），项目名固定为 `loom-dev`，使用独立命名 volume 和测试数据。它通过 `env_file` 读取仓库根目录的 `.env`：验证前先复制 [.env.example](../.env.example) 为 `.env` 并填好 `LOOM_SETUP_TOKEN`，否则启动后设不了管理员密码。日常调试直接用 [本地开发](local-development.md) 的 `pnpm dev:docker`、`pnpm stop:docker` 与 `pnpm clean:docker`；以下 docker compose 命令与之等价：

```bash
docker compose -f deploy/docker/compose.yaml build
```

```bash
docker compose -f deploy/docker/compose.yaml up -d
```

本机已验证：镜像构建；启动时自动应用迁移后 `/api/health` 返回数据库正常；静态首页、SPA 深链接回退 `index.html`、不存在的 API 路由返回 404 而非页面；向 volume 写入受控测试数据并 `--force-recreate` 重建容器后，数据与迁移历史保留。`docker compose down -v` 会删除该测试 volume。

镜像内通过 `process.getBuiltinModule('node:sqlite')` 加载 SQLite：打包器会把 `node:sqlite` 改写为无效的 `sqlite` 导入（`node:fs` 等可以去掉前缀，`node:sqlite` 不行），运行时获取模块可避免该问题。容器以非 root 用户运行，端口仅绑定本机回环地址。

### 用户部署演练（2026-12-08）

按用户文档从零走了一遍 [compose.deploy.yaml](../deploy/docker/compose.deploy.yaml) 的完整流程，使用一次性测试令牌与测试数据，演练后已删除 volume 与临时文件。本机 3000 端口被开发服务器占用，宿主端口临时改用 13002（文档默认 3000 对最终用户不变）；镜像为同内容构建的本地 tag `ghcr.io/huaiminyetnotsleep/loom:0.0.1`。已验证：

- 镜像带 OCI 标签（title、description、source、licenses）与 HEALTHCHECK（探测 `/api/health`，30 秒间隔）；容器启动后进入 `healthy`，重启策略为 `unless-stopped`。
- `.env` 缺少 `LOOM_SETUP_TOKEN` 时 `docker compose` 启动直接报错提示，不会静默漏配。
- 启动自动迁移后 `/api/health` 返回数据库正常；用令牌完成初始化（增删改请求携带跨站 Origin 被拒 403）、登录、创建并删除域名；重建容器后重新登录，保留的域名还在、已删除的不再出现。
- 备份恢复：停止容器后 `/data` 下只有 `loom.sqlite` 单文件（无 WAL 附属文件）；按文档用临时容器复制并 `chown 1000:1000` 恢复到删空的 volume，启动后数据完整、可正常登录。

### 镜像发布链路

工作流接线见 [CI 与发版流程](ci-release.md)：合并 Release PR 后在同一工作流内构建镜像并推送到 GHCR（完整版本、主版本、`latest` 三个标签）。本地验证（buildx，不推送）：两个目标平台分别构建成功——linux/arm64 本机原生、linux/amd64 经 Rosetta 模拟，amd64 依赖下载在模拟环境内完成。本机 docker 驱动不支持多平台清单合并，该步骤与真实推送只能由 CI 在下次版本发布时完成。

## 远程 Cloudflare

部署链路（自动建库、自动迁移、Secret、初始化与登录）已于 2026-12-09 在真实账号实测，见上文；自定义域名、Workers Builds 推送部署、Time Travel 恢复/导出、定时任务（两条 Cron）在真实账号上的自动触发，真实通知渠道的送达，以及真实 Cloudflare 运行时上的系统时区行为（含生产 `Intl` 时区数据、真实浏览器验收）尚未验证。创建云资源前须取得明确确认。
