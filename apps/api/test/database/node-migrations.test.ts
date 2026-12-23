import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { domains } from '@loom/database/domains'
import { applyMigrations } from '@loom/database/node-migrations'
import { expect, it } from 'vitest'
import { MIGRATION_NAMES, readMigration, sqliteFixture, type Fixture } from '../helpers/database.js'

const load = (name: string) => ({
  name,
  sql: readFileSync(
    new URL(`../../../../packages/database/migrations/${name}`, import.meta.url),
    'utf8',
  ),
})
const first = load('0001_domains.sql')
const second = load('0002_notes.sql')
const allMigrations = MIGRATION_NAMES.map((name) => ({ name, sql: readMigration(name) }))

it('preserves migrations and domain data after reopening a SQLite file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-sqlite-test-'))
  const path = join(directory, 'domains.sqlite')
  let fixture: Fixture | undefined
  try {
    const sqlite = new DatabaseSync(path)
    try {
      applyMigrations(sqlite, allMigrations)
    } finally {
      sqlite.close()
    }
    fixture = await sqliteFixture(path)
    const repo = domains(fixture.db)
    await repo.create({
      name: 'persist.example',
      expires_on: '2030-01-01',
      notes: null,
      tags: [],
      registered_on: null,
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      is_free: false,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
    })
    await repo.update(1, {
      name: 'updated.example',
      expires_on: '2031-01-01',
      notes: 'persisted',
      tags: ['keep'],
      registered_on: '2020-01-01',
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      is_free: false,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
    })
    await fixture.close()
    fixture = undefined
    fixture = await sqliteFixture(path)
    expect(await domains(fixture.db).get(1)).toEqual({
      id: 1,
      name: 'updated.example',
      expires_on: '2031-01-01',
      notes: 'persisted',
      tags: ['keep'],
      registered_on: '2020-01-01',
      registrar_site_id: null,
      registrar_account_id: null,
      dns_site_id: null,
      dns_account_id: null,
      is_free: false,
      purchase_amount: null,
      purchase_currency: null,
      renewal_amount: null,
      renewal_currency: null,
      registrar_site: null,
      registrar_account: null,
      dns_site: null,
      dns_account: null,
    })
    expect(await fixture.db.all('SELECT name FROM loom_migrations ORDER BY name')).toEqual(
      MIGRATION_NAMES.map((name) => ({ name })),
    )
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

it('upgrades existing rows with an empty tags list and enforces JSON validity', () => {
  const db = new DatabaseSync(':memory:')
  try {
    // 锚定 0008：先应用它之前的全部迁移，再应用 0008 本身。
    const tagsIndex = allMigrations.findIndex(({ name }) => name === '0008_domain_tags.sql')
    expect(tagsIndex).toBeGreaterThan(-1)
    expect(applyMigrations(db, allMigrations.slice(0, tagsIndex))).toEqual(
      allMigrations.slice(0, tagsIndex).map(({ name }) => name),
    )
    db.exec(
      "INSERT INTO domains (id, name, expires_on, notes) VALUES (1, 'legacy.example', '2030-01-01', '已有备注')",
    )
    expect(applyMigrations(db, allMigrations.slice(0, tagsIndex + 1))).toEqual([
      allMigrations[tagsIndex].name,
    ])
    expect(db.prepare('SELECT * FROM domains WHERE id = 1').get()).toEqual({
      id: 1,
      name: 'legacy.example',
      expires_on: '2030-01-01',
      notes: '已有备注',
      tags: '[]',
    })
    // CHECK 约束拒绝非 JSON 的 tags 值。
    expect(() => db.exec("UPDATE domains SET tags = 'broken' WHERE id = 1")).toThrow()
  } finally {
    db.close()
  }
})

it('upgrades existing rows with a null registered_on and enforces the 10-char limit', () => {
  const db = new DatabaseSync(':memory:')
  try {
    // 锚定 0009：先应用它之前的全部迁移（含 0008），再应用 0009 本身。
    const registeredIndex = allMigrations.findIndex(
      ({ name }) => name === '0009_domain_registered_on.sql',
    )
    expect(registeredIndex).toBeGreaterThan(-1)
    expect(applyMigrations(db, allMigrations.slice(0, registeredIndex))).toEqual(
      allMigrations.slice(0, registeredIndex).map(({ name }) => name),
    )
    db.exec(
      "INSERT INTO domains (id, name, expires_on, notes, tags) VALUES (1, 'legacy.example', '2030-01-01', '已有备注', '[\"alpha\"]')",
    )
    expect(applyMigrations(db, allMigrations.slice(0, registeredIndex + 1))).toEqual([
      allMigrations[registeredIndex].name,
    ])
    expect(db.prepare('SELECT * FROM domains WHERE id = 1').get()).toEqual({
      id: 1,
      name: 'legacy.example',
      expires_on: '2030-01-01',
      notes: '已有备注',
      tags: '["alpha"]',
      registered_on: null,
    })
    // CHECK 约束拒绝超过 10 个字符的 registered_on 值。
    expect(() => db.exec("UPDATE domains SET registered_on = '2026-02-301' WHERE id = 1")).toThrow()
  } finally {
    db.close()
  }
})

it('creates the sites table on upgrade and preserves existing domain rows', () => {
  const db = new DatabaseSync(':memory:')
  try {
    // 锚定 0010：先应用它之前的全部迁移（含 0009），写入旧数据，再应用 0010 本身。
    const sitesIndex = allMigrations.findIndex(({ name }) => name === '0010_sites.sql')
    expect(sitesIndex).toBeGreaterThan(-1)
    expect(applyMigrations(db, allMigrations.slice(0, sitesIndex))).toEqual(
      allMigrations.slice(0, sitesIndex).map(({ name }) => name),
    )
    db.exec(
      "INSERT INTO domains (id, name, expires_on, notes, tags, registered_on) VALUES (1, 'legacy.example', '2030-01-01', '已有备注', '[\"alpha\"]', '2020-01-01')",
    )
    expect(applyMigrations(db, allMigrations.slice(0, sitesIndex + 1))).toEqual([
      allMigrations[sitesIndex].name,
    ])
    // 旧数据原样保留，新表结构不改动 domains 行。
    expect(db.prepare('SELECT * FROM domains WHERE id = 1').get()).toEqual({
      id: 1,
      name: 'legacy.example',
      expires_on: '2030-01-01',
      notes: '已有备注',
      tags: '["alpha"]',
      registered_on: '2020-01-01',
    })
    // sites 表可以读写：可空字段缺省为 NULL，启用开关默认为 1。
    db.exec("INSERT INTO sites (id, name, url) VALUES (1, '示例站点', 'https://example.com')")
    expect(db.prepare('SELECT * FROM sites WHERE id = 1').get()).toEqual({
      id: 1,
      name: '示例站点',
      url: 'https://example.com',
      category: null,
      icon_url: null,
      notes: null,
      is_active: 1,
    })
    // CHECK 约束：名称唯一（NOCASE 大小写不同也算重复）、空白名称与网址、非 0/1 的开关都被拒绝。
    expect(() =>
      db.exec("INSERT INTO sites (id, name, url) VALUES (2, '示例站点', 'https://other.example')"),
    ).toThrow()
    expect(() =>
      db.exec("INSERT INTO sites (id, name, url) VALUES (3, 'example', 'https://other.example')"),
    ).not.toThrow()
    expect(() =>
      db.exec("INSERT INTO sites (id, name, url) VALUES (4, 'EXAMPLE', 'https://other.example')"),
    ).toThrow()
    expect(() =>
      db.exec("INSERT INTO sites (id, name, url) VALUES (5, ' ', 'https://other.example')"),
    ).toThrow()
    expect(() => db.exec("INSERT INTO sites (id, name, url) VALUES (6, '空白网址', ' ')")).toThrow()
    expect(() =>
      db.exec(
        "INSERT INTO sites (id, name, url, is_active) VALUES (7, '坏开关', 'https://other.example', 2)",
      ),
    ).toThrow()
  } finally {
    db.close()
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
