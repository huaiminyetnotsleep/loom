# 数据库迁移设计

迁移文件位于 [packages/database/migrations](../packages/database/migrations)，由 Node SQLite 与 Cloudflare D1 共用。表结构本身见[数据库表设计](database-schema.md)。

## 文件约定

- 命名 `NNNN_描述.sql`，按文件名升序执行，编号只增不减。
- **每个文件只包含一条 SQL 语句**。这是硬约定：测试 fixture 与部分工具链按单语句假设执行（node:sqlite 的 `prepare()` 只编译第一条语句），多语句文件必须先拆分再提交。
- 文件内容必须可信：不允许自带事务语句（`BEGIN/COMMIT`），事务由执行器管理。

## 两套执行器

|          | Node（SQLite）                                                              | Cloudflare（D1）                       |
| -------- | --------------------------------------------------------------------------- | -------------------------------------- |
| 工具     | [node-migrations.ts](../packages/database/src/node-migrations.ts)（实验性） | Wrangler CLI（`d1 migrations apply`）  |
| 历史表   | `loom_migrations`（含 SHA-256 校验值）                                      | `d1_migrations`（仅名称）              |
| 校验     | 缺失文件与内容漂移会报错                                                    | 同名文件修改不会被检测                 |
| 失败边界 | **同一事务内整体回滚**（含迁移记录）                                        | **按迁移文件回滚**，之前成功的不受影响 |
| 状态     | Node/Docker 入口在启动时自动执行                                            | 本地验证通过；真实 D1 未验证           |

两套历史表互不相通，同一路径下重复执行 Wrangler 迁移不会认 Node 侧的记录，反之亦然。

## 已验证行为（本地隔离环境）

- 空库建表、增量升级并保留旧数据（测试以迁移 0001 → 0002 为样本）。
- 重复执行不产生副作用（幂等）。
- 迁移失败时回滚 DDL、数据与迁移记录；修复后重试成功。
- Node 执行器的回滚边界如上表，自动测试见 [node-migrations.test.ts](../apps/api/test/database/node-migrations.test.ts)；Wrangler 的按文件回滚为早期一次性验证结论，记录见[数据库兼容性验证](database-validation.md)。

## 执行时机

- **Node/Docker**：`node.ts` / `docker.ts` 入口在启动时自动执行 `applyMigrations`，失败则进程退出。
- **Cloudflare**：部署或本地验证时手动执行 `wrangler d1 migrations apply DB --local --config wrangler.local.jsonc`；远程部署的迁移与执行时机在部署里程碑中再定。

## 注意事项

- 真实 Cloudflare D1、生产驱动（`better-sqlite3` 等）与并发迁移场景均未验证，详见[数据库兼容性验证](database-validation.md)。
- 不要用简单按分号切分 SQL 的方式执行迁移文件。
