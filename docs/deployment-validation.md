# 部署验证

当前仅用于开发验证，没有认证和生产部署方案，不要公开部署或导入真实数据。

## 本地 Cloudflare Workers

`apps/api/wrangler.local.jsonc` 仅供本地验证，数据库 ID 是占位值，不能用于远程部署。以下命令仅操作本地隔离的 `.wrangler/deploy-validation` 目录，不创建云资源：

```bash
pnpm --filter @loom/web build
```

```bash
pnpm --filter @loom/api exec wrangler d1 migrations apply DB --local --config wrangler.local.jsonc --persist-to .wrangler/deploy-validation --force
```

```bash
pnpm --filter @loom/api exec wrangler dev --local --config wrangler.local.jsonc --persist-to .wrangler/deploy-validation
```

本机已验证静态首页、SPA 深链接、带 D1 的 `/api/health` 和不存在 API 路由的 404。缺失数据库绑定时默认健康检查仅表示服务进程可用，并不证明数据库可用。

## Docker

Docker 验证配置使用 [deploy/docker/Dockerfile](../deploy/docker/Dockerfile) 和 [compose.yaml](../deploy/docker/compose.yaml)，仅绑定 `127.0.0.1:13001`（本机 3001 已被无关进程占用），使用独立命名 volume 和测试数据。构建命令：

```bash
docker compose -f deploy/docker/compose.yaml build
```

```bash
docker compose -f deploy/docker/compose.yaml up -d
```

本机已验证：镜像构建；启动时自动应用迁移后 `/api/health` 返回数据库正常；静态首页、SPA 深链接回退 `index.html`、不存在的 API 路由返回 404 而非页面；向 volume 写入受控测试数据并 `--force-recreate` 重建容器后，数据与迁移历史保留。`docker compose down -v` 会删除该测试 volume。

镜像内通过 `process.getBuiltinModule('node:sqlite')` 加载 SQLite：打包器会把 `node:sqlite` 改写为无效的 `sqlite` 导入（`node:fs` 等可以去掉前缀，`node:sqlite` 不行），运行时获取模块可避免该问题。容器以非 root 用户运行，端口仅绑定本机回环地址；该配置仍无认证和备份方案，不应用于生产或真实数据。

## 远程 Cloudflare

真实 Cloudflare Worker、D1、权限、费用和部署尚未验证；创建云资源前须取得明确确认。
