# 数据库兼容性验证

当前代码仅是隔离的兼容性实验，不是最终数据模型、生产迁移工具或业务 API。

## 运行

执行 `pnpm test`，其中数据库测试使用 Node 内置 SQLite 内存数据库及 Miniflare 本地 D1，每个测试使用独立实例，不访问云资源或本地业务数据。Node 22 需要 `--experimental-sqlite`；API 测试脚本已设置此标志。Node SQLite 仍可能输出实验性警告。

共享契约测试逐个执行 `packages/database/migrations` 中的两个单语句 SQL 文件，覆盖空库建表、已有数据升级、CRUD、唯一、非空和简单 CHECK 约束。Wrangler 本地 CLI 测试使用临时目录验证增量迁移、迁移记录、重复执行和失败回滚；测试结束后清理临时目录。Node 实验迁移器验证了历史校验、增量升级和回滚，使用独立的 `loom_migrations` 和 SHA-256，不与 Wrangler 的 `d1_migrations` 共享历史。它接受已排序的可信 SQL，不加载文件，也未接入应用；SQL 不得自行控制事务。当前 Node 将所有待执行迁移放在一个事务中，Wrangler 按迁移文件处理，失败边界不同。不应简单按分号拆分 SQL。

## 结论与限制

- Node 测试驱动采用 `node:sqlite`，未确定生产驱动；原生 `better-sqlite3` 在当前环境中未生成绑定，尚未验证。本机 Node 24.12 和 22.22 已通过测试；最低支持版本 Node 22.12、Linux 和 Docker 尚未验证。
- 本地 D1 通过固定的 Miniflare beta 和 Wrangler 本地 CLI 测试，与真实 Cloudflare D1 不完全等价。尚未验证真实 D1、网络与并发、生产数据库持久化或部署。
- 已分别验证 Node SQLite 显式事务回滚和本地 D1 batch 失败回滚，覆盖 DDL 与 DML；两者接口不同，不能假设交互式事务等价，也没有共享事务接口。
- 测试表中的日期只检查长度，域名也没有完整格式或大小写规范化校验，不能作为业务校验或最终 schema。实际业务需要服务端验证和独立设计。
- 本地 workerd 使用实际 Worker 入口和测试 D1 binding，验证健康检查能够读取共享仓储并在表缺失时返回错误；正式部署的 D1 binding、迁移和业务 API 尚未配置。数据库访问实现与 Node 驱动必须继续保持隔离。
