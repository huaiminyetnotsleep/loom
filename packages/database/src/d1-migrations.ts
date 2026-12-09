import { sha256Hex } from '@loom/contracts/auth'
import type { SqlValue } from './domains.js'
import { MIGRATIONS_DDL, validateMigrationNames, type Migration } from './migration-shared.js'

export type { Migration }

/**
 * Cloudflare 侧迁移执行器：在 Worker 运行时对 D1 binding 执行迁移，与 Node 侧
 * `applyMigrations` 共用同一约定（`loom_migrations` 表、名称加 SHA-256 校验值——
 * 复用 @loom/contracts 的 sha256Hex、单语句迁移文件、文件内容不允许自带事务语句）。
 *
 * 执行策略：一次 batch 应用全部待执行迁移。D1 的 batch 是单个 SQLite 事务
 * （官方语义：任一语句失败整体回滚），因此失败边界与 Node 执行器完全一致
 * （同一事务内整体回滚，含迁移记录），"记录已写入"必然意味着表结构已变更。
 * 多实例并发冷启动时，一方整体胜出，另一方在写记录撞主键后重读历史：确认对方
 * 写入的正是同一批迁移文件后继续处理剩余部分；没有任何进展时如实抛出原始错误。
 */

/** 迁移执行器需要的最小 D1 语句形状；与真实 D1Database 及本地 Miniflare 兼容。 */
export interface D1MigrationStatement {
  bind(...values: SqlValue[]): D1MigrationStatement
  run(): Promise<unknown>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
}

/** 迁移执行器需要的最小 D1 binding 形状。 */
export interface D1MigrationsBinding {
  prepare(query: string): D1MigrationStatement
  batch(statements: D1MigrationStatement[]): Promise<unknown>
}

interface MigrationRow {
  name: string
  checksum: string
}

/** 带预计算校验值的迁移，避免在校验与写入两处重复计算。 */
type Checksummed = Migration & { checksum: string }

async function readHistory(db: D1MigrationsBinding): Promise<MigrationRow[]> {
  const { results } = await db
    .prepare('SELECT name, checksum FROM loom_migrations ORDER BY name')
    .all<{ name: string; checksum: string }>()
  return results
}

/** 历史必须与迁移文件的前缀逐项一致：检测文件缺失与内容漂移。 */
function verifyPrefix(history: MigrationRow[], migrations: Checksummed[]): void {
  if (history.length > migrations.length) throw new Error('Migration history is missing files')
  for (const [index, row] of history.entries()) {
    const migration = migrations[index]
    if (row.name !== migration.name || row.checksum !== migration.checksum) {
      throw new Error(`Migration history mismatch: ${row.name}`)
    }
  }
}

/** 对 D1 执行未应用的迁移并返回本次执行的迁移名；重复调用是安全的。 */
export async function applyD1Migrations(
  db: D1MigrationsBinding,
  migrations: Migration[],
): Promise<string[]> {
  validateMigrationNames(migrations)
  // 校验值只计算一次；稳态路径（已全部应用）全程只有一次 SELECT 往返。
  const checksummed: Checksummed[] = []
  for (const migration of migrations) {
    checksummed.push({ ...migration, checksum: await sha256Hex(migration.sql) })
  }

  let history: MigrationRow[]
  try {
    history = await readHistory(db)
  } catch {
    // 全新数据库没有历史表：建表后重读。
    await db.prepare(MIGRATIONS_DDL).run()
    history = await readHistory(db)
  }
  verifyPrefix(history, checksummed)

  const applied: string[] = []
  let index = history.length
  for (;;) {
    const pending = checksummed.slice(index)
    if (pending.length === 0) return applied
    try {
      // 记录与表结构在同一个 batch 事务内写入：任一失败整体回滚，已写入即已应用。
      // 单次 batch 语句数为迁移数的 2 倍，受 D1 单批语句数上限约束（官方 D1 Limits）；
      // 迁移数量远超当前规模时需改为分块提交。
      await db.batch([
        ...pending.flatMap((migration) => [
          db
            .prepare('INSERT INTO loom_migrations (name, checksum) VALUES (?, ?)')
            .bind(migration.name, migration.checksum),
          db.prepare(migration.sql),
        ]),
      ])
      applied.push(...pending.map((migration) => migration.name))
      return applied
    } catch (error) {
      // 撞主键说明并发实例刚执行完待执行迁移：重读历史，确认一致后继续处理剩余部分。
      const current = await readHistory(db)
      verifyPrefix(current, checksummed)
      if (current.length === index) throw error
      index = current.length
    }
  }
}
