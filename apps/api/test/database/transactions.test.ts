import { DatabaseSync } from 'node:sqlite'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { expect, it } from 'vitest'

it('rolls back a failed Node SQLite transaction including DDL and DML', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY); INSERT INTO items VALUES (1)')
    db.exec('BEGIN IMMEDIATE')
    expect(() => {
      db.exec(
        'CREATE TABLE probe (id INTEGER); INSERT INTO items VALUES (2); INSERT INTO items VALUES (1)',
      )
    }).toThrow()
    db.exec('ROLLBACK')
    expect(db.prepare('SELECT id FROM items').all()).toEqual([{ id: 1 }])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'probe'").all()).toEqual([])
  } finally {
    db.close()
  }
})

it('rolls back a failed D1 batch including DDL and DML', async () => {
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
    const db = await mf.getD1Database('DB')
    await db.prepare('CREATE TABLE items (id INTEGER PRIMARY KEY)').run()
    await db.prepare('INSERT INTO items VALUES (1)').run()
    await expect(
      db.batch([
        db.prepare('CREATE TABLE probe (id INTEGER)'),
        db.prepare('INSERT INTO items VALUES (2)'),
        db.prepare('INSERT INTO items VALUES (1)'),
      ]),
    ).rejects.toThrow()
    expect((await db.prepare('SELECT id FROM items').all()).results).toEqual([{ id: 1 }])
    expect(
      (await db.prepare("SELECT name FROM sqlite_master WHERE name = 'probe'").all()).results,
    ).toEqual([])
  } finally {
    await mf.dispose()
  }
})
