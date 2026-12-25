import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { applyD1Migrations, type Migration } from '@loom/database/d1-migrations'
import type { Database } from '@loom/database/domains'
import { applyMigrations } from '@loom/database/node-migrations'
import { d1Database, sqliteDatabase } from '../../src/platform/adapters.js'
import { createD1Miniflare, MIGRATION_NAMES, readMigration } from '../helpers/database.js'

const PRICING_MIGRATIONS = [
  '0021_domain_is_free.sql',
  '0022_domain_purchase_amount.sql',
  '0023_domain_purchase_currency.sql',
  '0024_domain_renewal_amount.sql',
  '0025_domain_renewal_currency.sql',
]

async function checkUpgrade(
  db: Database,
  migrate: (migrations: Migration[]) => Promise<string[]> | string[],
) {
  const migrations = MIGRATION_NAMES.map((name) => ({ name, sql: readMigration(name) }))
  const index = MIGRATION_NAMES.indexOf(PRICING_MIGRATIONS[0])
  expect(index).toBeGreaterThan(0)
  // 升级前先写入一条域名（0020 之前的结构，还没有费用列）。
  await migrate(migrations.slice(0, index))
  await db.run(
    `INSERT INTO domains (id, name, expires_on, notes, tags, registered_on) VALUES (1, 'legacy.example', '2030-01-01', '旧备注', '["keep"]', '2020-01-01')`,
  )

  // 全量迁移补齐剩余迁移，重复执行无副作用。
  expect(await migrate(migrations)).toEqual(MIGRATION_NAMES.slice(index))
  expect(await migrate(migrations)).toEqual([])

  // 旧数据原样保留，新列取默认值：is_free 为 0，四个金额/币种为 NULL。
  expect(
    await db.all('SELECT id, name, expires_on, notes, tags, registered_on FROM domains'),
  ).toEqual([
    {
      id: 1,
      name: 'legacy.example',
      expires_on: '2030-01-01',
      notes: '旧备注',
      tags: '["keep"]',
      registered_on: '2020-01-01',
    },
  ])
  expect(
    await db.all(
      'SELECT is_free, purchase_amount, purchase_currency, renewal_amount, renewal_currency FROM domains',
    ),
  ).toEqual([
    {
      is_free: 0,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
    },
  ])

  // 合法边界值可以写入并读回（0 与上限、三位币种代码）。
  await db.run(
    `UPDATE domains SET is_free = 0, purchase_amount = 0, purchase_currency = 'CNY', renewal_amount = 10000000000, renewal_currency = 'JPY' WHERE id = 1`,
  )
  expect(
    await db.all(
      'SELECT is_free, purchase_amount, purchase_currency, renewal_amount, renewal_currency FROM domains',
    ),
  ).toEqual([
    {
      is_free: 0,
      purchase_amount: 0,
      purchase_currency: 'CNY',
      renewal_amount: 10000000000,
      renewal_currency: 'JPY',
    },
  ])

  // CHECK 约束：is_free 只接受 0/1 且非空；金额拒绝负数与超上限；币种只约束为三位。
  for (const sql of [
    'UPDATE domains SET is_free = 2 WHERE id = 1',
    'UPDATE domains SET is_free = NULL WHERE id = 1',
    'UPDATE domains SET purchase_amount = -1 WHERE id = 1',
    'UPDATE domains SET purchase_amount = 10000000001 WHERE id = 1',
    "UPDATE domains SET purchase_currency = 'US' WHERE id = 1",
    'UPDATE domains SET renewal_amount = -1 WHERE id = 1',
    'UPDATE domains SET renewal_amount = 10000000001 WHERE id = 1',
    "UPDATE domains SET renewal_currency = 'USDD' WHERE id = 1",
  ]) {
    await expect(db.run(sql)).rejects.toThrow()
  }
}

it('upgrades existing SQLite data with default pricing columns and check constraints', async () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  try {
    await checkUpgrade(sqliteDatabase(sqlite), (migrations) => applyMigrations(sqlite, migrations))
  } finally {
    sqlite.close()
  }
})

it('upgrades existing local D1 data with default pricing columns and check constraints', async () => {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    await checkUpgrade(d1Database(d1), (migrations) => applyD1Migrations(d1, migrations))
  } finally {
    await mf.dispose()
  }
})
