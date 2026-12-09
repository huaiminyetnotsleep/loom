# 备份与恢复（Docker）

Loom 的全部数据都在一个 SQLite 文件里：容器内的 `/data/loom.sqlite`，存放于名为 `loom-data` 的 Docker volume。备份就是复制这个文件，恢复就是把它放回去。

建议定期备份，并在每次[升级](upgrade.md)前必做一次。

## 备份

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

**Docker Desktop（macOS / Windows）用户**：volume 不对应可直接访问的宿主机路径，用临时容器复制。在保存备份的目录里执行（文件属主会被改成当前用户）：

```bash
docker run --rm -u root -v loom-data:/data -v "$PWD":/backup \
  ghcr.io/huaiminyetnotsleep/loom:latest \
  sh -c "cp /data/loom.sqlite /backup/loom-$(date +%F).sqlite && chown $(id -u):$(id -g) /backup/loom-*.sqlite"
```

## 恢复

**同一台机器上恢复**（用备份覆盖现有数据）：

```bash
cd /opt/loom
docker compose stop loom
sudo cp /备份目录/loom-2026-01-01.sqlite /var/lib/docker/volumes/loom-data/_data/loom.sqlite
docker compose start loom
```

启动后打开页面，确认数据已回到备份时点、能正常登录。

## 恢复到新机器

新机器按[安装](install.md)准备 compose 文件与 `.env`，但先不启动。手动创建 volume，用临时容器把备份文件放进去，再启动：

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
