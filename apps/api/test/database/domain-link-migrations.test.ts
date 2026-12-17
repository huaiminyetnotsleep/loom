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
  const index = MIGRATION_NAMES.indexOf('0015_domain_registrar_site.sql')
  expect(index).toBeGreaterThan(0)
  // 升级前先写入一条域名、站点与账号（0015 之前的结构，还没有四个引用列）。
  await migrate(migrations.slice(0, index))
  await db.run(
    `INSERT INTO domains (name, expires_on, tags) VALUES ('legacy.example', '2030-01-01', '["keep"]')`,
  )
  await db.run(
    `INSERT INTO sites (name, url, is_active) VALUES ('Legacy', 'https://legacy.example', 0)`,
  )
  const timestamp = '2030-01-01T00:00:00.000Z'
  await db.run(`INSERT INTO accounts (identifier, created_at, updated_at) VALUES ('001', ?, ?)`, [
    timestamp,
    timestamp,
  ])

  // 全量迁移补齐剩余迁移（执行器要求传入前缀），重复执行无副作用。
  expect(await migrate(migrations)).toEqual(migrations.slice(index).map((item) => item.name))
  expect(await migrate(migrations)).toEqual([])

  // 旧数据原样保留，域名的四个引用列取默认值 NULL。
  expect(await db.all('SELECT id, name, expires_on, tags FROM domains')).toEqual([
    { id: 1, name: 'legacy.example', expires_on: '2030-01-01', tags: '["keep"]' },
  ])
  expect(
    await db.all(
      'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
    ),
  ).toEqual([
    {
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
    },
  ])

  // 外键已生效：往四个列写不存在的站点或账号编号都被拒绝，存在的编号可以写入。
  for (const [column, value] of [
    ['registrar_site_id', 99999],
    ['registrar_account_id', 99999],
    ['dns_site_id', 99999],
    ['dns_account_id', 99999],
  ] as const) {
    await expect(db.run(`UPDATE domains SET ${column} = ?`, [value])).rejects.toThrow()
  }
  await expect(
    db.run('UPDATE domains SET registrar_site_id = 1, dns_site_id = 1'),
  ).resolves.toBeDefined()
  await expect(
    db.run('UPDATE domains SET registrar_account_id = 1, dns_account_id = 1'),
  ).resolves.toBeDefined()

  // 迁移 0019 的触发器已创建且生效：删除站点时，域名上同组的账号一并清空
  //（站点列由外键置空，账号列由触发器清空）。
  expect(
    await db.all(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'domains_clear_deleted_site_accounts'",
    ),
  ).toEqual([{ name: 'domains_clear_deleted_site_accounts' }])
  await db.run('DELETE FROM sites WHERE id = 1')
  expect(
    await db.all(
      'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
    ),
  ).toEqual([
    {
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
    },
  ])

  // 迁移 0020 的触发器已创建且生效：账号改 site_ids 后，域名上不再挂该站点的
  // 组合账号列被清空（站点列保留）；账号一个站点都不挂时按通用账号不清。
  expect(
    await db.all(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'domains_clear_accounts_on_account_sites_change'",
    ),
  ).toEqual([{ name: 'domains_clear_accounts_on_account_sites_change' }])
  // 前面已删掉站点 1：新插入的站点编号从 1 重新起算，用 RETURNING 拿真实编号。
  const guarded = await db.all<{ id: number }>(
    `INSERT INTO sites (name, url, is_active) VALUES ('Guarded', 'https://guarded.example', 1) RETURNING id`,
  )
  const other = await db.all<{ id: number }>(
    `INSERT INTO sites (name, url, is_active) VALUES ('Other', 'https://other.example', 1) RETURNING id`,
  )
  const guardedId = guarded[0]?.id
  const otherId = other[0]?.id
  if (guardedId === undefined || otherId === undefined) throw new Error('site id missing')
  await db.run(
    `UPDATE domains SET registrar_site_id = ${guardedId}, registrar_account_id = 1, dns_site_id = ${otherId}, dns_account_id = 1`,
  )
  // 账号挂着两个站点：两组都合规，不清。
  await db.run(`UPDATE accounts SET site_ids = '[${guardedId},${otherId}]' WHERE id = 1`)
  expect(
    await db.all(
      'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
    ),
  ).toEqual([
    {
      registrar_site_id: guardedId,
      registrar_account_id: 1,
      dns_site_id: otherId,
      dns_account_id: 1,
    },
  ])
  // 账号只挂第二个站点：注册商一组（第一个站点）的账号列被清空，DNS 组与站点列保留。
  await db.run(`UPDATE accounts SET site_ids = '[${otherId}]' WHERE id = 1`)
  expect(
    await db.all(
      'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
    ),
  ).toEqual([
    {
      registrar_site_id: guardedId,
      registrar_account_id: null,
      dns_site_id: otherId,
      dns_account_id: 1,
    },
  ])
  // 账号一个站点都不挂：通用账号，站点不在名单里也不清。
  await db.run('UPDATE domains SET registrar_account_id = 1')
  await db.run(`UPDATE accounts SET site_ids = '[]' WHERE id = 1`)
  expect(
    await db.all(
      'SELECT registrar_site_id, registrar_account_id, dns_site_id, dns_account_id FROM domains',
    ),
  ).toEqual([
    {
      registrar_site_id: guardedId,
      registrar_account_id: 1,
      dns_site_id: otherId,
      dns_account_id: 1,
    },
  ])
}

it('upgrades existing SQLite data with nullable domain link columns and foreign keys', async () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  try {
    await checkUpgrade(sqliteDatabase(sqlite), (migrations) => applyMigrations(sqlite, migrations))
  } finally {
    sqlite.close()
  }
})

it('upgrades existing local D1 data with nullable domain link columns and foreign keys', async () => {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    await checkUpgrade(d1Database(d1), (migrations) => applyD1Migrations(d1, migrations))
  } finally {
    await mf.dispose()
  }
})
