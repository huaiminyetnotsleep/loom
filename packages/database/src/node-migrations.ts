import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

/** 单个迁移文件的内容；`name` 必须是 `NNNN_描述.sql` 形式且按序递增。 */
export interface Migration {
  name: string
  sql: string
}

/**
 * Node 侧实验性迁移执行器（不用于 Cloudflare，D1 迁移走 Wrangler）。
 *
 * 行为约定：
 * - `loom_migrations` 表记录迁移名与 SQL 的 SHA-256 校验值；
 * - 已应用部分做名称与校验值比对，检测文件缺失与内容漂移；
 * - 所有待执行迁移放在同一个 `BEGIN IMMEDIATE` 事务中，任一失败整体回滚
 *   （注意：失败边界与 Wrangler 按文件回滚不同）；
 * - 入参必须可信：文件内容不允许自带事务语句，也不做语句级校验。
 *
 * 返回本次实际执行的迁移名列表。
 */
export function applyMigrations(db: DatabaseSync, migrations: Migration[]): string[] {
  const names = migrations.map((migration) => migration.name)
  if (names.some((name) => !/^\d+_[a-z0-9_-]+\.sql$/.test(name))) {
    throw new Error('Invalid migration name')
  }
  if (
    new Set(names).size !== names.length ||
    names.some((name, index) => index > 0 && names[index - 1] >= name)
  ) {
    throw new Error('Migrations must have unique names in ascending order')
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS loom_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)',
    )
    const history = db.prepare('SELECT name, checksum FROM loom_migrations ORDER BY name').all()
    if (history.length > migrations.length) throw new Error('Migration history is missing files')
    const checksum = (sql: string) => createHash('sha256').update(sql).digest('hex')
    for (const [index, row] of history.entries()) {
      const migration = migrations[index]
      if (row.name !== migration.name || row.checksum !== checksum(migration.sql)) {
        throw new Error(`Migration history mismatch: ${String(row.name)}`)
      }
    }
    const applied: string[] = []
    for (const migration of migrations.slice(history.length)) {
      db.exec(migration.sql)
      db.prepare('INSERT INTO loom_migrations (name, checksum) VALUES (?, ?)').run(
        migration.name,
        checksum(migration.sql),
      )
      applied.push(migration.name)
    }
    db.exec('COMMIT')
    return applied
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
