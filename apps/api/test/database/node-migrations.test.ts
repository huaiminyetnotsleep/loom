import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { domains } from '@loom/database/domains'
import { applyMigrations } from '@loom/database/node-migrations'
import { expect, it } from 'vitest'
import { sqliteFixture, type Fixture } from '../helpers/database.js'

const load = (name: string) => ({
  name,
  sql: readFileSync(
    new URL(`../../../../packages/database/migrations/${name}`, import.meta.url),
    'utf8',
  ),
})
const first = load('0001_domains.sql')
const second = load('0002_notes.sql')

it('preserves migrations and domain data after reopening a SQLite file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-sqlite-test-'))
  const path = join(directory, 'domains.sqlite')
  let fixture: Fixture | undefined
  try {
    const sqlite = new DatabaseSync(path)
    try {
      applyMigrations(sqlite, [first, second])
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

it('records migrations, upgrades existing data, detects drift, and is repeatable', () => {
  const db = new DatabaseSync(':memory:')
  try {
    expect(applyMigrations(db, [first])).toEqual([first.name])
    db.exec("INSERT INTO domains (id, name, expires_on) VALUES (1, 'example.com', '2030-01-01')")
    expect(applyMigrations(db, [first, second])).toEqual([second.name])
    expect(applyMigrations(db, [first, second])).toEqual([])
    expect(db.prepare('SELECT * FROM domains').get()).toEqual({
      id: 1,
      name: 'example.com',
      expires_on: '2030-01-01',
      notes: null,
    })
    expect(db.prepare('SELECT name FROM loom_migrations ORDER BY name').all()).toEqual([
      { name: first.name },
      { name: second.name },
    ])
    expect(() => applyMigrations(db, [first])).toThrow('missing files')
    expect(() => applyMigrations(db, [{ ...first, sql: `${first.sql} ` }, second])).toThrow(
      'history mismatch',
    )
    expect(() => applyMigrations(db, [second, first])).toThrow('ascending order')
  } finally {
    db.close()
  }
})

it('rolls back pending migrations and history together on failure', () => {
  const db = new DatabaseSync(':memory:')
  try {
    applyMigrations(db, [first])
    db.exec("INSERT INTO domains (id, name, expires_on) VALUES (1, 'example.com', '2030-01-01')")
    const bad = {
      name: '0003_failure.sql',
      sql: "CREATE TABLE probe(id INTEGER); INSERT INTO domains(id,name,expires_on) VALUES(1,'duplicate','2030-01-01');",
    }
    expect(() => applyMigrations(db, [first, second, bad])).toThrow()
    expect(db.prepare('SELECT name FROM loom_migrations').all()).toEqual([{ name: first.name }])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'probe'").all()).toEqual([])
    expect(
      db
        .prepare('PRAGMA table_info(domains)')
        .all()
        .some((column) => column.name === 'notes'),
    ).toBe(false)
    expect(db.prepare('SELECT name FROM domains').get()).toEqual({ name: 'example.com' })
    expect(applyMigrations(db, [first, second])).toEqual([second.name])
  } finally {
    db.close()
  }
})
