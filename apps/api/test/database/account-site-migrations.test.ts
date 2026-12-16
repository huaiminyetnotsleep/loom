import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { applyD1Migrations, type Migration } from '@loom/database/d1-migrations'
import type { Database } from '@loom/database/domains'
import { applyMigrations } from '@loom/database/node-migrations'
import { d1Database, sqliteDatabase } from '../../src/platform/adapters.js'
import { createD1Miniflare, MIGRATION_NAMES, readMigration } from '../helpers/database.js'

async function checkUpgrade(
  db: Database,
  migrate: (migrations: Migration[]) => Promise<string[]> | string[],
) {
  const migrations = MIGRATION_NAMES.map((name) => ({ name, sql: readMigration(name) }))
  const index = MIGRATION_NAMES.indexOf('0013_account_site_ids.sql')
  expect(index).toBeGreaterThan(0)
  // 升级前先写入一条站点与一条账号（0013 之前的结构，还没有 site_ids 列）。
  await migrate(migrations.slice(0, index))
  await db.run(
    `INSERT INTO sites (name, url, is_active) VALUES ('Legacy', 'https://legacy.example', 0)`,
  )
  const timestamp = '2030-01-01T00:00:00.000Z'
  await db.run(`INSERT INTO accounts (identifier, created_at, updated_at) VALUES ('001', ?, ?)`, [
    timestamp,
    timestamp,
  ])

  // 全量迁移补齐剩余两个（执行器要求传入前缀），重复执行无副作用。
  expect(await migrate(migrations)).toEqual([
    '0013_account_site_ids.sql',
    '0014_account_site_ids_cleanup_trigger.sql',
  ])
  expect(await migrate(migrations)).toEqual([])

  // 旧数据原样保留，账号的新列取默认值 '[]'，触发器已创建。
  expect(await db.all('SELECT id, name, url, is_active FROM sites')).toEqual([
    { id: 1, name: 'Legacy', url: 'https://legacy.example', is_active: 0 },
  ])
  expect(await db.all('SELECT identifier, site_ids FROM accounts')).toEqual([
    { identifier: '001', site_ids: '[]' },
  ])
  expect(
    await db.all(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'accounts_remove_deleted_site'",
    ),
  ).toEqual([{ name: 'accounts_remove_deleted_site' }])

  // 列级 CHECK 只约束「合法 JSON 数组」：非数组或非法 JSON 直接被拒，内容校验在服务层。
  for (const invalid of ["site_ids = 'bad'", "site_ids = '{}'"]) {
    await expect(db.run(`UPDATE accounts SET ${invalid}`)).rejects.toThrow()
  }
}

it('upgrades existing SQLite data with site_ids default and cleanup trigger', async () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    await checkUpgrade(sqliteDatabase(sqlite), (migrations) => applyMigrations(sqlite, migrations))
  } finally {
    sqlite.close()
  }
})

it('upgrades existing local D1 data with site_ids default and cleanup trigger', async () => {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    await checkUpgrade(d1Database(d1), (migrations) => applyD1Migrations(d1, migrations))
  } finally {
    await mf.dispose()
  }
})
