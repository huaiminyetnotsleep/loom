# 数据库兼容性验证

本文记录 SQLite 与 D1 的兼容性结论。双端集成测试仍随 `pnpm test` 运行；早期的一次性验证（Wrangler CLI 迁移、事务语义实验）已经移除，结论保留在本文。

## 运行

执行 `pnpm test`，其中数据库测试使用 Node 内置 SQLite 内存数据库及 Miniflare 本地 D1，每个测试使用独立实例，不访问云资源或本地业务数据。Node 22 需要 `--experimental-sqlite`；API 测试脚本已设置此标志。Node SQLite 仍可能输出实验性警告。

当前自动测试覆盖：

- `api.test.ts` / `auth.test.ts`：同一套 HTTP 集成测试分别在 SQLite 与本地 D1 上运行，覆盖迁移、域名 CRUD、状态推导、认证、会话与登录限速。
- `compat.test.ts`：数据库级唯一、非空与 CHECK 约束在两端表现一致。
- `worker.test.ts`：打包后在真实本地 Worker + D1 binding 中运行，并验证按来源隔离的登录限速。
- `node-migrations.test.ts`：Node 迁移执行器的历史校验、增量升级、文件重开后的持久化与失败回滚。

Node 迁移器使用独立的 `loom_migrations` 和 SHA-256；Cloudflare 侧由 Worker 运行时执行器（[d1-migrations.ts](../packages/database/src/d1-migrations.ts)）使用同名同结构的表，Wrangler CLI 的 `d1_migrations` 已不再使用。迁移器接受已排序的可信 SQL，SQL 不得自行控制事务。Node 将所有待执行迁移放在一个事务中，Cloudflare 侧按迁移文件处理（记录与 SQL 同一个 D1 batch 事务），失败边界不同。不应简单按分号拆分 SQL。

## 结论与限制

- Node 测试驱动采用 `node:sqlite`，未确定生产驱动；原生 `better-sqlite3` 在当前环境中未生成绑定，尚未验证。本机 Node 24.12 和 22.22 已通过测试；最低支持版本 Node 22.12、Linux 和 Docker 尚未验证。
- 本地 D1 通过固定的 Miniflare beta 验证，与真实 Cloudflare D1 不完全等价。尚未验证真实 D1、网络与并发、生产数据库持久化或部署。
- 早期隔离实验已验证 Node SQLite 显式事务回滚和本地 D1 batch 失败回滚，覆盖 DDL 与 DML；对应的一次性测试已移除。两者接口不同，不能假设交互式事务等价，也没有共享事务接口，因此仓储写操作保持为单条语句。
- 迁移中的日期与域名基础校验现在主要在共享契约（`packages/contracts`）中以 Zod 在服务端执行；数据库层仅保留唯一、非空等约束。业务格式校验仍需随需求完善。
- 实际 API 与本地 Worker 入口已通过共享仓储接入数据库（Node SQLite 与本地 D1）；真实 Cloudflare D1 binding 与生产部署仍未验证。数据库访问实现与 Node 驱动必须继续保持隔离。
