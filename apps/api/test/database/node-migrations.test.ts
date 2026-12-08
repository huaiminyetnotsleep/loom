import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { applyMigrations } from '../../../../packages/database/src/node-migrations.js'

const load = (name: string) => ({
  name,
  sql: readFileSync(
    new URL(`../../../../packages/database/migrations/${name}`, import.meta.url),
    'utf8',
  ),
})
const first = load('0001_domains.sql')
const second = load('0002_notes.sql')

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
