import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../../../packages/database/src/node-migrations.js'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterEach, describe, expect, it } from 'vitest'
import { domains, type Database, type SqlValue } from '../../../../packages/database/src/domains.js'

const migration = (name: string) =>
  readFileSync(new URL(`../../../../packages/database/migrations/${name}`, import.meta.url), 'utf8')
const firstMigration = migration('0001_domains.sql')
const secondMigration = migration('0002_notes.sql')

type Fixture = { db: Database; close: () => Promise<void> }

async function sqliteFixture(path = ':memory:'): Promise<Fixture> {
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  return {
    db: {
      async run(sql, parameters = []) {
        const result = sqlite.prepare(sql).run(...parameters)
        return { lastRowId: Number(result.lastInsertRowid) }
      },
      async all<T>(sql: string, parameters: SqlValue[] = []) {
        return sqlite.prepare(sql).all(...parameters) as T[]
      },
    },
    async close() {
      sqlite.close()
    },
  }
}

async function d1Fixture(): Promise<Fixture> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      compatibilityDate: '2025-04-01',
      d1Databases: ['DB'],
      cf: false,
    }),
  )
  try {
    const d1 = await mf.getD1Database('DB')
    return {
      db: {
        async run(sql, parameters = []) {
          const { meta } = await d1
            .prepare(sql)
            .bind(...parameters)
            .run()
          return { lastRowId: meta?.last_row_id ?? null }
        },
        async all<T>(sql: string, parameters: SqlValue[] = []) {
          const result = await d1
            .prepare(sql)
            .bind(...parameters)
            .all<T>()
          return result.results
        },
      },
      async close() {
        await mf.dispose()
      },
    }
  } catch (error) {
    await mf.dispose()
    throw error
  }
}

it('preserves migrations and CRUD changes after reopening a SQLite file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-sqlite-test-'))
  const path = join(directory, 'domains.sqlite')
  let fixture: Fixture | undefined
  try {
    const sqlite = new DatabaseSync(path)
    try {
      applyMigrations(sqlite, [
        { name: '0001_domains.sql', sql: firstMigration },
        { name: '0002_notes.sql', sql: secondMigration },
      ])
    } finally {
      sqlite.close()
    }
    fixture = await sqliteFixture(path)
    const repo = domains(fixture.db)
    await repo.create({ name: 'persist.example', expires_on: '2030-01-01', notes: null })
    await repo.update(1, 'updated.example', '2031-01-01', 'persisted')
    await fixture.close()
    fixture = undefined
    fixture = await sqliteFixture(path)
    expect(await domains(fixture.db).get(1)).toEqual({
      id: 1,
      name: 'updated.example',
      expires_on: '2031-01-01',
      notes: 'persisted',
    })
    expect(await fixture.db.all('SELECT name FROM loom_migrations ORDER BY name')).toEqual([
      { name: '0001_domains.sql' },
      { name: '0002_notes.sql' },
    ])
    await domains(fixture.db).delete(1)
    await fixture.close()
    fixture = undefined
    fixture = await sqliteFixture(path)
    expect(await domains(fixture.db).get(1)).toBeNull()
  } finally {
    await fixture?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(name, () => {
    let fixture: Fixture | undefined
    afterEach(async () => {
      await fixture?.close()
      fixture = undefined
    })

    it('upgrades an existing database and preserves data', async () => {
      fixture = await createFixture()
      const { db } = fixture
      await db.run(firstMigration)
      await db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
        1,
        'example.com',
        '2030-01-01',
      ])
      await db.run(secondMigration)
      expect(await domains(db).get(1)).toEqual({
        id: 1,
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
      })
    })

    it('supports CRUD and rejects invalid records', async () => {
      fixture = await createFixture()
      const { db } = fixture
      await db.run(firstMigration)
      await db.run(secondMigration)
      const repo = domains(db)
      const created = await repo.create({
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
      })
      expect(created).toEqual({ id: 1, name: 'example.com', expires_on: '2030-01-01', notes: null })
      expect(await repo.get(1)).toEqual(created)
      expect(await repo.get(99)).toBeNull()
      expect(await repo.findByName('example.com')).toEqual(created)
      expect(await repo.count()).toBe(1)
      expect(await repo.list()).toEqual([created])
      await expect(
        repo.create({ name: 'example.com', expires_on: '2030-01-01', notes: null }),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          3,
          '',
          '2030-01-01',
        ]),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          4,
          null,
          '2030-01-01',
        ]),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO domains (id, name, expires_on) VALUES (?, ?, ?)', [
          5,
          'test.example',
          'bad',
        ]),
      ).rejects.toThrow()
      await repo.update(1, 'updated.example', '2031-02-03', 'test')
      expect(await repo.get(1)).toEqual({
        id: 1,
        name: 'updated.example',
        expires_on: '2031-02-03',
        notes: 'test',
      })
      await repo.delete(1)
      expect(await repo.list()).toEqual([])
    })
  })
}
