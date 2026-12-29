# 数据库迁移设计

迁移文件位于 [packages/database/migrations](../packages/database/migrations)，由 Node SQLite 与 Cloudflare D1 共用。表结构本身见[数据库表设计](database-schema.md)。

## 文件约定

- 命名 `NNNN_描述.sql`，按文件名升序执行，编号只增不减。
- **每个文件只包含一条 SQL 语句**。这是硬约定：测试 fixture 与部分工具链按单语句假设执行（node:sqlite 的 `prepare()` 只编译第一条语句），多语句文件必须先拆分再提交。
- 文件内容必须可信：不允许自带事务语句（`BEGIN/COMMIT`），事务由执行器管理。

## 两套执行器

|          | Node（SQLite）                                                              | Cloudflare（D1）                                                                   |
| -------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 工具     | [node-migrations.ts](../packages/database/src/node-migrations.ts)（实验性） | Worker 运行时执行器 [d1-migrations.ts](../packages/database/src/d1-migrations.ts)  |
| 历史表   | `loom_migrations`（含 SHA-256 校验值）                                      | `loom_migrations`（同名同结构，与 Node 各自独立）                                  |
| 校验     | 缺失文件与内容漂移会报错                                                    | 缺失文件与内容漂移会报错                                                           |
| 失败边界 | **同一事务内整体回滚**（含迁移记录）                                        | **同一事务内整体回滚**（全部待执行迁移与记录在同一个 D1 batch 事务，与 Node 一致） |
| 状态     | Node/Docker 入口在启动时自动执行                                            | Worker 在首次请求或定时触发时自动执行；本地已验证，真实 D1 未验证                  |

两个执行器都使用 `loom_migrations` 表，但它们作用于各自平台的数据库，互不相通。Wrangler CLI 的 `d1 migrations` 与其 `d1_migrations` 表已不再使用。

## 已验证行为（本地隔离环境）

- 空库建表、增量升级并保留旧数据（测试以迁移 0001 → 0002 为样本）。
- 重复执行不产生副作用（幂等）。
- 迁移失败时回滚 DDL、数据与迁移记录；修复后重试成功。
- Node 执行器的回滚边界如上表，自动测试见 [node-migrations.test.ts](../apps/api/test/database/node-migrations.test.ts)；Wrangler 的按文件回滚为早期一次性验证结论，记录见[数据库兼容性验证](database-validation.md)。D1 运行时执行器（记录与 SQL 同事务、并发认领、漂移检测）由 [d1-migrations.test.ts](../apps/api/test/database/d1-migrations.test.ts) 覆盖（2026-12-09 起）。

## 执行时机

- **Node/Docker**：`node.ts` / `docker.ts` 入口在启动时自动执行 `applyMigrations`，失败则进程退出；迁移成功后启动每日清理任务（立即清理操作日志、通知记录与任务日志并写一条数据清理任务日志，此后每 24 小时一次）与每小时 UTC 整点的通知定时，见[操作日志](operation-log.md)、[通知](notifications.md)与[任务日志与手动触发](task-log.md)。
- **Cloudflare**：Worker 在首次请求或 Cron 定时触发时自动执行 `applyMigrations`（`scheduled` 与 `fetch` 共用同一迁移就绪检查，首次触发早于任何请求也会先迁移）；无需单独的迁移命令。

## 注意事项

- 真实 Cloudflare D1、生产驱动（`better-sqlite3` 等）与并发迁移场景均未验证，详见[数据库兼容性验证](database-validation.md)。
- 不要用简单按分号切分 SQL 的方式执行迁移文件。
