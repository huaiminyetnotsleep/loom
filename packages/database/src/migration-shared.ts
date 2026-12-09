import type { Migration } from './node-migrations.js'

export type { Migration }

/**
 * 两套迁移执行器（Node、Worker）共用的约定。
 * 只含平台无关的常量与纯函数，不得引入 Node 专用模块（Worker 会打包本文件）。
 */

/** 迁移历史表 DDL：两套执行器与测试夹具共用，保证同名同结构（见 docs/database-migrations.md）。 */
export const MIGRATIONS_DDL =
  'CREATE TABLE IF NOT EXISTS loom_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)'

/** 校验迁移命名约定：`NNNN_描述.sql`、按文件名严格升序（严格递增同时保证无重名）、编号唯一。 */
export function validateMigrationNames(migrations: Migration[]): void {
  const names = migrations.map((migration) => migration.name)
  if (names.some((name) => !/^\d+_[a-z0-9_-]+\.sql$/.test(name))) {
    throw new Error('Invalid migration name')
  }
  if (names.some((name, index) => index > 0 && names[index - 1] >= name)) {
    throw new Error('Migrations must have unique names in ascending order')
  }
  const numbers = new Set(names.map((name) => name.slice(0, name.indexOf('_'))))
  if (numbers.size !== names.length) {
    throw new Error('Migration numbers must be unique')
  }
}
