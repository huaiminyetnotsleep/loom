# Docker 部署

## 安装

Loom 通过 GHCR 发布现成的 Docker 镜像，部署只需要拉取镜像并启动，不需要在本机构建代码。本文覆盖安装、升级、备份与恢复。

### 前提

- 一台装有 Docker 的机器，`docker compose` 命令可用（Linux 服务器，或 macOS / Windows 桌面版 Docker Desktop 均可）。
- 只在局域网使用时不需要其他准备；要从公网访问，则需要一个反向代理（Nginx、Caddy 等）和域名。

### 第一步：准备目录与配置文件

在部署机上创建一个目录（下文以 `/opt/loom` 为例，可换成任意目录），放入 compose 文件（与仓库 [deploy/docker/compose.deploy.yaml](../deploy/docker/compose.deploy.yaml) 内容相同）：

```yaml
services:
  loom:
    image: ghcr.io/huaiminyetnotsleep/loom:latest
    ports:
      # 仅绑定本机回环地址：3000 端口不直接暴露到公网，对外访问交给反向代理。
      - '127.0.0.1:3000:3000'
    environment:
      # 预设开启：假定部署在可信反向代理（Nginx、Caddy 等）之后，登录限速按
      # 真实访客地址计数。未使用反向代理、仅局域网 HTTP 访问时改为 '0'，
      # 两种场景的说明见下文「端口与反向代理」。
      LOOM_TRUST_PROXY: '1'
      # 从同目录 .env 读取初始化令牌；缺失时启动直接报错，避免静默漏配。
      # 令牌仅用于首次设置管理员密码；本配置仍要求重建时变量非空。
      LOOM_SETUP_TOKEN: ${LOOM_SETUP_TOKEN:?请先在同目录 .env 中填写 LOOM_SETUP_TOKEN}
    volumes:
      - loom-data:/data
    restart: unless-stopped

volumes:
  loom-data:
    # 固定 volume 名称，不随 compose 项目名（目录名）变化，方便备份时定位。
    name: loom-data
```

再在同目录创建 `.env` 文件，写入初始化令牌。下面这条一次性命令会生成随机令牌并直接写入 `.env`：

```bash
cd /opt/loom && printf 'LOOM_SETUP_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env
```

`LOOM_SETUP_TOKEN` 是首次初始化的凭证：第一次打开页面设置管理员密码时需要填它，至少 32 个字符。密码设置完成后令牌即失效；但当前 Compose 配置要求该变量非空，重建容器前仍需保留这一行，或先调整 Compose 配置。把它抄下来或保留 `.env`，下一步初始化要填。

### 第二步：启动

```bash
docker compose up -d
```

容器启动时会自动执行数据库迁移：首次创建表结构，之后升级时补齐新结构。迁移只向前、不可回退，详见[升级](#升级)。数据全部保存在名为 `loom-data` 的 Docker volume 中，对应容器内的 `/data/loom.sqlite`。

查看状态与日志：

```bash
docker compose ps
```

```bash
docker compose logs
```

`docker compose ps` 的 STATUS 列显示 `(healthy)` 表示健康检查通过。镜像自带健康检查：定期访问容器内的 `/api/health`，数据库不可用时容器会被标记为 `unhealthy`。

### 第三步：首次初始化

在部署机上用浏览器打开 `http://127.0.0.1:3000`，页面会要求输入初始化令牌并设置管理员密码：

1. 填入 `.env` 里的 `LOOM_SETUP_TOKEN`；
2. 设置管理员密码（至少 12 个字符），之后登录只需要密码；
3. 提交后即完成初始化并直接进入应用。

初始化时前端会尝试读取一次当前浏览器时区并作为系统时区写入；缺失、无效或写入失败会回退为 `UTC`，不影响初始化成功。之后可在侧栏「系统 → 系统设置」修改。系统时区保存在数据库的 `app_settings` 表中，不需要在 Compose 里设置 `TZ`、修改宿主时区或重新构建镜像；时区数据来自 Node 运行时内置的 ICU。已有安装升级后先沿用旧版固定偏移或 UTC，在系统设置重新选择并保存即可升级，详见[系统时区](system-time-zone.md)。

服务部署在远程机器上时，建议先通过 SSH 端口转发再打开页面，避免初始化请求直接走公网明文传输：

```bash
ssh -L 3000:127.0.0.1:3000 用户名@服务器地址
```

然后在本机浏览器打开 `http://127.0.0.1:3000`。

### 端口与反向代理

compose 配置把端口绑定在 `127.0.0.1:3000`，即默认只有部署机本机能访问；`LOOM_TRUST_PROXY` 已预设为 `1`。两种使用场景：

#### 场景 A：自己接 Nginx / Caddy（保持预设的 1）

反向代理对外提供 HTTPS，把请求转发到 `127.0.0.1:3000`，并带上 `X-Forwarded-For` 与 `X-Forwarded-Proto: https` 头（Caddy 反向代理默认自动带；Nginx 需要按下例显式配置）。Loom 据此做两件事：会话 Cookie 加 `Secure` 标志；登录失败限速按真实访客地址计数，而不是把所有访客算成同一个来源。

Nginx 站点配置的最小示例：

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

如果反向代理本身也跑在 Docker 容器里，它访问不到宿主机的 `127.0.0.1`；需要把两个容器放进同一 Docker 网络并去掉回环绑定，按所选代理的文档操作即可，Loom 侧无需改其他配置。

#### 场景 B：不用代理，仅局域网 HTTP 访问（改成 0）

把 compose 文件中 `LOOM_TRUST_PROXY` 的值改为 `'0'`，并把端口绑定放宽为 `'3000:3000'` 以允许局域网访问。此时 Cookie 不带 `Secure` 标志，登录限速按连接地址计数。HTTP 会明文传输密码，请只在可信的局域网内这样使用。

### 镜像标签

`image:` 一行支持三种标签，换标签后重新 `docker compose up -d` 即可：

| 标签       | 含义                  | 适合                                            |
| ---------- | --------------------- | ----------------------------------------------- |
| `latest`   | 最近一次发布的版本    | 想始终跟随最新版（本文的默认）                  |
| `0`        | 主版本 0 内最新的发布 | 想避免 1.0 发布后意外跨大版本升级               |
| `0.2.1` 等 | 精确的完整版本号      | 想固定版本、便于回滚对照（升级见[升级](#升级)） |

## 升级

升级只需要拉取新镜像并重建容器，数据存放在 volume 中，不受重建影响。升级前先做一次备份，步骤见[备份与恢复](#备份与恢复)。

### 升级步骤

进入部署目录（compose 文件与 `.env` 所在目录）。

**跟随 `latest` 标签**（安装文档的默认方式）：

```bash
docker compose pull
docker compose up -d
```

**固定版本标签**：把 compose 文件中 `image:` 的标签改成目标版本号（例如 `ghcr.io/huaiminyetnotsleep/loom:0.0.2`），然后：

```bash
docker compose up -d
```

`up -d` 检测到镜像变化会自动重建容器。完成后确认状态：

```bash
docker compose ps
```

新容器 STATUS 显示 `(healthy)` 后，打开页面确认能正常登录、原有数据都在。

### 迁移与回滚

容器每次启动都会自动执行数据库迁移：新版本带来的表结构变化在启动瞬间完成，不需要手动执行迁移命令。任务日志使用迁移 0035–0038（`task_log` 表及索引），同样随启动自动应用。系统时区功能没有新增迁移；旧库升级后先在系统设置里确认或重新保存时区即可，历史时间戳不会被改写。

**迁移只向前、不可回退。** 这一点决定了回滚的正确做法：

- 直接换回旧版本镜像标签，数据库结构不会跟着回退；若新版本的迁移改变了表结构，旧版本代码可能无法在新结构上正常运行。
- 因此回滚的正确手段是恢复升级前做的备份：停止容器、用旧版本备份恢复数据库文件、再以旧版本镜像启动，完整步骤见[备份与恢复](#备份与恢复)。

这也是每次升级前都要先备份的原因：备份是唯一的可靠回滚路径。

### 常见问题

- **`docker compose pull` 后没有新版本**：固定了完整版本号标签时，`pull` 只会重新拉取该标签；想跟随最新版就把标签改回 `latest`。
- **升级后容器 `unhealthy`**：先看 `docker compose logs` 里的迁移或数据库报错；无法解决时按备份文档恢复到升级前状态。
- **日期、日志时间或提醒时间不对**：先到「系统 → 系统设置」确认系统时区；旧库升级后若看到「旧版固定偏移设置」提示，重新选择地区时区（或 UTC）并保存即可。容器宿主时区或 `TZ` 不需要改，也不影响 Loom。

## 定时任务与清理

Loom 在容器进程内自带定时器，不需要额外配置 cron 或外部调度器。

- **每日清理任务**：容器进程在每次启动且数据库迁移成功后立即执行一轮清理（触发方式「服务启动」，无计划时间），此后每 24 小时一次（触发方式「定时」，计划时间为按启动时刻排定的名义时刻，业务截止时间仍取实际触发时刻）；每轮依次清理操作日志、通知记录和任务日志，并写一条「数据清理」任务日志，三步互不影响，定时器不阻止进程退出。停机期间错过的清理轮次只在重启时立即补跑一轮，不会按停机时长追补多轮。
- **操作日志清理**：操作日志查询只返回最近 30×24 小时内的记录（默认 7×24 小时）；更早的记录从查询窗口划出时起就立即不可见，不依赖物理删除是否已经完成。每轮只删除严格早于「本轮开始时刻 − 30×24 小时」的行（恰在边界保留），按时间索引分批：每批最多 500 行、每轮最多 20 批（10,000 行）。已认证且成功读取操作日志接口时，如果同一进程内距上次清理已至少间隔 1 小时，会在响应之外后台触发一轮同样有界的兜底清理，不阻塞正常请求；兜底清理只清理操作日志，不写任务日志，也不触发通知记录或任务日志清理。
- **通知定时器**：进程内另有一个按 UTC 整点触发的定时器（启动后对齐到下一个 UTC 整点，启动时不立即扫描；回调先核对实际时钟，提前唤醒不扫描并按当前时钟重排，每趟结束后也按当时时钟重新计算下一个整点，停止时清除未触发的定时器），每小时执行一次到期扫描、释放卡住的发送中记录，并派发最多 20 条待发送通知，同时写一条「通知任务」日志（计划时间为目标 UTC 整点，实际开始为触发时刻），详见[通知](notifications.md)与[任务日志](task-log.md)。定时器不阻止进程退出。扫描间隔（每 UTC 整点）、6 小时补发窗口、重试间隔（1/2/4/8 小时，最多 5 次）、24 小时发送有效期、记录保留时长与任务日志 30 天保留都是固定真实时长，不随系统时区或夏令时改变；到期提醒时间的 `HH:mm` 与目标日期按[系统时区](system-time-zone.md)解释，容器本地时区和 `TZ` 环境变量不参与计算。通知设置页提供整点下拉；接口仍兼容完整 `HH:mm` 和旧库分钟值。
- **通知记录与任务日志清理**：随每日清理任务执行（启动时一次、此后每 24 小时一次）。通知记录删除创建时间严格早于 30 天前的记录，单次最多 10,000 条；任务日志删除开始时间严格早于「本轮开始时刻 − 30×24 小时」的行（恰在边界保留），每批 500 行、每轮最多 20 批（10,000 行），达到上限或异常时记为未完成/失败，积压留给下一轮；本轮清理自己的日志不会被删。查询窗口独立生效：超过 30×24 小时的任务日志从查询窗口划出时起就读不到，读取任务日志不触发清理。
- **停机期间**：容器未运行时不会提醒、不会重试，也不会清理；重启后对齐到下一个 UTC 整点继续新的通知节拍并立即补跑一轮清理。仍在 6 小时补发窗口内的到期提醒会被补发，超过 6 小时的跳过；未过期（创建不满 24 小时）且到期的待发送记录会继续派发，满 24 小时的标为过期；停机期间错过的通知多趟不会逐趟补跑。
- 固定告警：操作日志清理失败输出「operation_log 过期清理失败，稍后重试」，通知记录清理失败输出「通知记录过期清理失败，稍后重试」，任务日志清理失败输出「task_log 过期清理失败，稍后重试」，自动任务日志写入失败输出「task_log 写入失败，任务未记录」或「task_log 写入失败，完成状态未记录」（不含原始异常或敏感数据）；这些失败不阻断同轮其他步骤与正常请求。启动时迁移失败仍会直接失败退出。详见[操作日志](operation-log.md)与[任务日志与手动触发](task-log.md#固定告警)。
- 清理只删除当前 SQLite 文件中过期的日志行、通知记录与任务日志，不会擦除已有备份或其它数据库副本中的历史数据，也未必让数据库文件立即变小。

## 备份与恢复

Loom 的全部数据都在一个 SQLite 文件里：容器内的 `/data/loom.sqlite`，存放于名为 `loom-data` 的 Docker volume。备份就是复制这个文件，恢复就是把它放回去。

建议定期备份，并在每次[升级](#升级)前必做一次。

### 备份

**先停止容器再复制**：SQLite 运行中直接复制可能得到损坏的副本；Loom 是单用户工具，停机几秒没有影响。

```bash
cd /opt/loom
docker compose stop loom
sudo cp /var/lib/docker/volumes/loom-data/_data/loom.sqlite /备份目录/loom-$(date +%F).sqlite
docker compose start loom
```

volume 在宿主机上的实际路径用下面命令查（通常就是 `/var/lib/docker/volumes/loom-data/_data`）：

```bash
docker volume inspect loom-data --format '{{.Mountpoint}}'
```

复制 volume 目录需要 root 或 docker 组权限。`/data` 下若还有 `loom.sqlite-wal`、`loom.sqlite-shm` 文件（正常停止容器后不会存在），一并复制。

备份完成后建议记下备份对应的 Loom 版本号（升级后数据库结构可能变化，旧备份配旧版本镜像才能直接使用）。

**Docker Desktop（macOS / Windows）用户**：volume 不对应可直接访问的宿主机路径，用临时容器复制。先在部署目录执行 `docker compose stop loom`，再在保存备份的目录里执行下面的命令，最后回到部署目录执行 `docker compose start loom`（文件属主会被改成当前用户）：

```bash
docker run --rm -u root -v loom-data:/data -v "$PWD":/backup \
  ghcr.io/huaiminyetnotsleep/loom:latest \
  sh -c "cp /data/loom.sqlite /backup/loom-$(date +%F).sqlite && chown $(id -u):$(id -g) /backup/loom-*.sqlite"
```

### 恢复

**同一台机器上恢复**（用备份覆盖现有数据）：

恢复会覆盖现有数据库，先另行备份当前数据。若 volume 中存在旧的 `loom.sqlite-wal`、`loom.sqlite-shm`，停止容器后应移除，避免与恢复的数据库混用；若备份包含对应的 WAL 和 SHM 文件，应将它们与数据库一同恢复。确保恢复文件可由容器内 uid 1000 的用户读写。回滚时应先将镜像标签切回备份对应的版本，再启动，避免自动迁移将数据库升级。

```bash
cd /opt/loom
docker compose stop loom
sudo cp /备份目录/loom-2026-01-01.sqlite /var/lib/docker/volumes/loom-data/_data/loom.sqlite
docker compose start loom
```

启动后打开页面，确认数据已回到备份时点、能正常登录。

### 恢复到新机器

新机器按[安装](#安装)准备 compose 文件与 `.env`，但先不启动。手动创建 volume，用临时容器把备份文件放进去，再启动：

```bash
cd /opt/loom
docker volume create loom-data
docker run --rm -u root -v loom-data:/data -v "$PWD":/backup \
  ghcr.io/huaiminyetnotsleep/loom:latest \
  sh -c 'cp /backup/loom-2026-01-01.sqlite /data/loom.sqlite && chown 1000:1000 /data/loom.sqlite'
docker compose up -d
```

两点说明：

- 容器内的程序以 uid 1000（`node` 用户）运行，数据库文件属主必须是它，所以复制后要 `chown 1000:1000`。
- 启动时的自动迁移会读取数据库里记录的迁移历史，已执行过的迁移不会重复执行，因此可以放心从旧版本备份恢复后直接用新版本镜像启动。

## 部署验证

验证记录见 [部署验证](deployment-validation.md)。
