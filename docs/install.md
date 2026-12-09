# 安装（Docker）

Loom 通过 GHCR 发布现成的 Docker 镜像，部署只需要拉取镜像并启动，不需要在本机构建代码。本文覆盖从零启动到首次初始化；升级见[升级](upgrade.md)，备份与恢复见[备份与恢复](backup-restore.md)。

## 前提

- 一台装有 Docker 的机器，`docker compose` 命令可用（Linux 服务器，或 macOS / Windows 桌面版 Docker Desktop 均可）。
- 只在局域网使用时不需要其他准备；要从公网访问，则需要一个反向代理（Nginx、Caddy 等）和域名。

## 第一步：准备目录与配置文件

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
      # 令牌仅用于首次设置管理员密码，设置完成后即可从 .env 删除。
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

`LOOM_SETUP_TOKEN` 是首次初始化的凭证：第一次打开页面设置管理员密码时需要填它，至少 32 个字符。密码设置完成后令牌即失效，之后可以删除这一行。把它抄下来或保留 `.env`，下一步初始化要填。

## 第二步：启动

```bash
docker compose up -d
```

容器启动时会自动执行数据库迁移：首次创建表结构，之后升级时补齐新结构。迁移只向前、不可回退，详见[升级](upgrade.md)。数据全部保存在名为 `loom-data` 的 Docker volume 中，对应容器内的 `/data/loom.sqlite`。

查看状态与日志：

```bash
docker compose ps
```

```bash
docker compose logs
```

`docker compose ps` 的 STATUS 列显示 `(healthy)` 表示健康检查通过。镜像自带健康检查：定期访问容器内的 `/api/health`，数据库不可用时容器会被标记为 `unhealthy`。

## 第三步：首次初始化

在部署机上用浏览器打开 `http://127.0.0.1:3000`，页面会要求输入初始化令牌并设置管理员密码：

1. 填入 `.env` 里的 `LOOM_SETUP_TOKEN`；
2. 设置管理员密码（至少 12 个字符），之后登录只需要密码；
3. 提交后即完成初始化并直接进入应用。

服务部署在远程机器上时，建议先通过 SSH 端口转发再打开页面，避免初始化请求直接走公网明文传输：

```bash
ssh -L 3000:127.0.0.1:3000 用户名@服务器地址
```

然后在本机浏览器打开 `http://127.0.0.1:3000`。

## 端口与反向代理

compose 配置把端口绑定在 `127.0.0.1:3000`，即默认只有部署机本机能访问；`LOOM_TRUST_PROXY` 已预设为 `1`。两种使用场景：

### 场景 A：自己接 Nginx / Caddy（保持预设的 1）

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

### 场景 B：不用代理，仅局域网 HTTP 访问（改成 0）

把 compose 文件中 `LOOM_TRUST_PROXY` 的值改为 `'0'`，并把端口绑定放宽为 `'3000:3000'` 以允许局域网访问。此时 Cookie 不带 `Secure` 标志，登录限速按连接地址计数。HTTP 会明文传输密码，请只在可信的局域网内这样使用。

## 镜像标签

`image:` 一行支持三种标签，换标签后重新 `docker compose up -d` 即可：

| 标签       | 含义                  | 适合                                                 |
| ---------- | --------------------- | ---------------------------------------------------- |
| `latest`   | 最近一次发布的版本    | 想始终跟随最新版（本文的默认）                       |
| `0`        | 主版本 0 内最新的发布 | 想避免 1.0 发布后意外跨大版本升级                    |
| `0.2.1` 等 | 精确的完整版本号      | 想固定版本、便于回滚对照（升级见[升级](upgrade.md)） |
