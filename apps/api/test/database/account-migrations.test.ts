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
  const index = MIGRATION_NAMES.indexOf('0011_accounts.sql')
  expect(index).toBeGreaterThan(0)
  await migrate(migrations.slice(0, index))
  await db.run(
    `INSERT INTO domains (name, expires_on, tags) VALUES ('legacy.example', '2030-01-01', '["keep"]')`,
  )
  await db.run(
    `INSERT INTO sites (name, url, is_active) VALUES ('Legacy', 'https://legacy.example', 0)`,
  )
  await db.run(
    `INSERT INTO app_user (id, password_salt, password_hash, password_iterations, created_at) VALUES (1, 'test-salt', 'test-hash', 1, '2026-01-01T00:00:00.000Z')`,
  )
  await db.run(
    `INSERT INTO auth_session (token_hash, expires_at) VALUES ('test-token-hash', '2030-01-01T00:00:00.000Z')`,
  )
  const existing = () =>
    Promise.all(
      ['domains', 'sites', 'app_user', 'auth_session'].map((table) =>
        db.all(`SELECT * FROM ${table}`),
      ),
    )
  const before = await existing()
  const next = migrations.slice(0, index + 1)
  expect(await migrate(next)).toEqual(['0011_accounts.sql'])
  expect(await migrate(next)).toEqual([])
  expect(await existing()).toEqual(before)
  expect(await db.all('SELECT * FROM accounts')).toEqual([])
  const timestamp = '2030-01-01T00:00:00.000Z'
  const insert = 'INSERT INTO accounts (identifier, created_at, updated_at) VALUES (?, ?, ?)'
  await db.run(insert, ['001', timestamp, timestamp])
  expect(await db.all('SELECT * FROM accounts')).toEqual([
    {
      id: 1,
      name: null,
      identifier: '001',
      email: null,
      tags: '[]',
      password_location: null,
      notes: null,
      is_active: 1,
      created_at: timestamp,
      updated_at: timestamp,
    },
  ])
  await db.run(insert, ['001', timestamp, timestamp])
  for (const identifier of [null, ' ', 'x'.repeat(255)]) {
    await expect(db.run(insert, [identifier, timestamp, timestamp])).rejects.toThrow()
  }
  for (const invalid of ["tags = 'bad'", "tags = '{}'", 'is_active = 2']) {
    await expect(db.run(`UPDATE accounts SET ${invalid}`)).rejects.toThrow()
  }
}

it('upgrades existing SQLite data without altering domains, sites or login state', async () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    await checkUpgrade(sqliteDatabase(sqlite), (migrations) => applyMigrations(sqlite, migrations))
  } finally {
    sqlite.close()
  }
})

it('upgrades existing local D1 data without altering domains, sites or login state', async () => {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    await checkUpgrade(d1Database(d1), (migrations) => applyD1Migrations(d1, migrations))
  } finally {
    await mf.dispose()
  }
})
