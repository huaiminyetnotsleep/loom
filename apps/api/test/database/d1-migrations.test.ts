import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from '@loom/contracts/auth'
import {
  applyD1Migrations,
  type D1MigrationsBinding,
  type Migration,
} from '@loom/database/d1-migrations'
import { MIGRATIONS_DDL } from '@loom/database/migration-shared'
import type { Database } from '@loom/database/domains'
import { d1Database } from '../../src/platform/adapters.js'
import { createD1Miniflare, MIGRATION_NAMES, readMigration } from '../helpers/database.js'

// 清单由 scripts/gen-d1-migrations.mjs 自动生成；SQL 通过 wrangler 的 Text 规则打包。
const GEN_SCRIPT = fileURLToPath(new URL('../../scripts/gen-d1-migrations.mjs', import.meta.url))

/** 建立一次性本地 D1 并执行回调；结束释放实例。 */
async function withD1(fn: (d1: D1MigrationsBinding, db: Database) => Promise<void>): Promise<void> {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    await fn(d1, d1Database(d1))
  } finally {
    await mf.dispose()
  }
}

const toMigrations = (names: readonly string[]): Migration[] =>
  names.map((name) => ({ name, sql: readMigration(name) }))

describe('D1 运行时迁移执行器', () => {
  it('自动生成的迁移清单与迁移目录一致', () => {
    // --check 模式在清单过期（目录与生成文件不一致）时以非零码退出。
    execFileSync(process.execPath, [GEN_SCRIPT, '--check'])
  })

  it('空库应用全部迁移，表结构与历史记录完整，重复调用是安全的', async () => {
    await withD1(async (d1, db) => {
      const migrations = toMigrations(MIGRATION_NAMES)
      const applied = await applyD1Migrations(d1, migrations)
      expect(applied).toEqual([...MIGRATION_NAMES])
      const tables = await db.all<{ name: string }>(
        "select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name",
      )
      expect(tables.map((row) => row.name)).toEqual([
        'accounts',
        'app_settings',
        'app_user',
        'auth_session',
        'domains',
        'login_rate_limit',
        'loom_migrations',
        'notification_channels',
        'notification_records',
        'operation_log',
        'sites',
        'task_log',
      ])
      const history = await db.all<{ name: string; checksum: string }>(
        'select name, checksum from loom_migrations order by name',
      )
      expect(history.map((row) => row.name)).toEqual([...MIGRATION_NAMES])
      for (const migration of migrations) {
        const row = history.find((entry) => entry.name === migration.name)
        expect(row?.checksum).toBe(await sha256Hex(migration.sql))
      }
      expect(await applyD1Migrations(d1, migrations)).toEqual([])
    })
  })

  it('内容漂移与历史缺失时报错', async () => {
    await withD1(async (d1) => {
      const migrations = toMigrations(MIGRATION_NAMES)
      await applyD1Migrations(d1, migrations)
      const tampered = migrations.map((migration) =>
        migration.name === '0002_notes.sql'
          ? { ...migration, sql: `${migration.sql}\n` }
          : migration,
      )
      await expect(applyD1Migrations(d1, tampered)).rejects.toThrow(/Migration history mismatch/)
      await expect(applyD1Migrations(d1, migrations.slice(0, 5))).rejects.toThrow(
        /Migration history is missing files/,
      )
    })
  })

  it('迁移名不合法或乱序时报错', async () => {
    await withD1(async (d1) => {
      await expect(
        applyD1Migrations(d1, [{ name: '0001_x.SQL', sql: 'select 1' }]),
      ).rejects.toThrow(/Invalid migration name/)
      await expect(
        applyD1Migrations(d1, [
          { name: '0002_a.sql', sql: 'create table t1(a)' },
          { name: '0001_b.sql', sql: 'create table t2(a)' },
        ]),
      ).rejects.toThrow(/ascending order/)
      await expect(
        applyD1Migrations(d1, [
          { name: '0001_a.sql', sql: 'create table t1(a)' },
          { name: '0001_b.sql', sql: 'create table t2(a)' },
        ]),
      ).rejects.toThrow(/numbers must be unique/)
    })
  })

  it('历史记录完整时从记录之后继续', async () => {
    await withD1(async (d1, db) => {
      // 0001 已被"另一实例"完整应用（记录与表结构都在）：执行器应从 0002 继续。
      const migrations = toMigrations(MIGRATION_NAMES)
      await db.run(migrations[0].sql)
      await db.run(MIGRATIONS_DDL)
      await db.run('insert into loom_migrations (name, checksum) values (?, ?)', [
        migrations[0].name,
        await sha256Hex(migrations[0].sql),
      ])
      const applied = await applyD1Migrations(d1, migrations)
      expect(applied).toEqual([...MIGRATION_NAMES].slice(1))
    })
  })

  it('升级已有域名数据：tags 默认空数组且 JSON 有效性受约束', async () => {
    await withD1(async (d1, db) => {
      const migrations = toMigrations(MIGRATION_NAMES)
      // 锚定 0008：先应用它之前的全部迁移，写入旧数据，再应用 0008 本身。
      const tagsIndex = migrations.findIndex(({ name }) => name === '0008_domain_tags.sql')
      expect(tagsIndex).toBeGreaterThan(-1)
      await applyD1Migrations(d1, migrations.slice(0, tagsIndex))
      await db.run('INSERT INTO domains (id, name, expires_on, notes) VALUES (?, ?, ?, ?)', [
        1,
        'legacy.example',
        '2030-01-01',
        '已有备注',
      ])
      const applied = await applyD1Migrations(d1, migrations.slice(0, tagsIndex + 1))
      expect(applied).toEqual([migrations[tagsIndex].name])
      const rows = await db.all<{
        id: number
        name: string
        expires_on: string
        notes: string | null
        tags: string
      }>('SELECT * FROM domains WHERE id = 1')
      expect(rows[0]).toEqual({
        id: 1,
        name: 'legacy.example',
        expires_on: '2030-01-01',
        notes: '已有备注',
        tags: '[]',
      })
      // CHECK 约束拒绝非 JSON 的 tags 值。
      await expect(db.run("UPDATE domains SET tags = 'broken' WHERE id = 1")).rejects.toThrow()
    })
  })

  it('升级已有域名数据：registered_on 默认 NULL 且长度受约束', async () => {
    await withD1(async (d1, db) => {
      const migrations = toMigrations(MIGRATION_NAMES)
      // 锚定 0009：先应用它之前的全部迁移（含 0008），写入旧数据，再应用 0009 本身。
      const registeredIndex = migrations.findIndex(
        ({ name }) => name === '0009_domain_registered_on.sql',
      )
      expect(registeredIndex).toBeGreaterThan(-1)
      await applyD1Migrations(d1, migrations.slice(0, registeredIndex))
      await db.run(
        'INSERT INTO domains (id, name, expires_on, notes, tags) VALUES (?, ?, ?, ?, ?)',
        [1, 'legacy.example', '2030-01-01', '已有备注', '["alpha"]'],
      )
      const applied = await applyD1Migrations(d1, migrations.slice(0, registeredIndex + 1))
      expect(applied).toEqual([migrations[registeredIndex].name])
      const rows = await db.all<{
        id: number
        name: string
        expires_on: string
        notes: string | null
        tags: string
        registered_on: string | null
      }>('SELECT * FROM domains WHERE id = 1')
      expect(rows[0]).toEqual({
        id: 1,
        name: 'legacy.example',
        expires_on: '2030-01-01',
        notes: '已有备注',
        tags: '["alpha"]',
        registered_on: null,
      })
      // CHECK 约束拒绝超过 10 个字符的 registered_on 值。
      await expect(
        db.run("UPDATE domains SET registered_on = '2026-02-301' WHERE id = 1"),
      ).rejects.toThrow()
    })
  })

  it('升级已有域名数据：新建 sites 表且域名行原样保留', async () => {
    await withD1(async (d1, db) => {
      const migrations = toMigrations(MIGRATION_NAMES)
      // 锚定 0010：先应用它之前的全部迁移（含 0009），写入旧数据，再应用 0010 本身。
      const sitesIndex = migrations.findIndex(({ name }) => name === '0010_sites.sql')
      expect(sitesIndex).toBeGreaterThan(-1)
      await applyD1Migrations(d1, migrations.slice(0, sitesIndex))
      await db.run(
        'INSERT INTO domains (id, name, expires_on, notes, tags, registered_on) VALUES (?, ?, ?, ?, ?, ?)',
        [1, 'legacy.example', '2030-01-01', '已有备注', '["alpha"]', '2020-01-01'],
      )
      const applied = await applyD1Migrations(d1, migrations.slice(0, sitesIndex + 1))
      expect(applied).toEqual([migrations[sitesIndex].name])
      // 旧数据原样保留，新表结构不改动 domains 行。
      const rows = await db.all<{
        id: number
        name: string
        expires_on: string
        notes: string | null
        tags: string
        registered_on: string | null
      }>('SELECT * FROM domains WHERE id = 1')
      expect(rows[0]).toEqual({
        id: 1,
        name: 'legacy.example',
        expires_on: '2030-01-01',
        notes: '已有备注',
        tags: '["alpha"]',
        registered_on: '2020-01-01',
      })
      // sites 表可以读写：可空字段缺省为 NULL，启用开关默认为 1。
      await db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
        1,
        '示例站点',
        'https://example.com',
      ])
      const siteRows = await db.all<{
        id: number
        name: string
        url: string
        category: string | null
        icon_url: string | null
        notes: string | null
        is_active: number
      }>('SELECT * FROM sites WHERE id = 1')
      expect(siteRows[0]).toEqual({
        id: 1,
        name: '示例站点',
        url: 'https://example.com',
        category: null,
        icon_url: null,
        notes: null,
        is_active: 1,
      })
      // CHECK 约束：名称唯一（NOCASE，大小写不同也算重复）、空白名称与网址、非 0/1 的开关都被拒绝。
      await expect(
        db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
          2,
          '示例站点',
          'https://other.example',
        ]),
      ).rejects.toThrow()
      await db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
        2,
        'Example',
        'https://other.example',
      ])
      await expect(
        db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
          3,
          'EXAMPLE',
          'https://other.example',
        ]),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [
          4,
          ' ',
          'https://other.example',
        ]),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO sites (id, name, url) VALUES (?, ?, ?)', [5, '空白网址', ' ']),
      ).rejects.toThrow()
      await expect(
        db.run('INSERT INTO sites (id, name, url, is_active) VALUES (?, ?, ?, ?)', [
          6,
          '坏开关',
          'https://other.example',
          2,
        ]),
      ).rejects.toThrow()
    })
  })

  it('只有记录没有表结构时如实报错', async () => {
    await withD1(async (d1, db) => {
      // 伪造认领（只有记录没有表结构）：执行单条迁移缺失下一条迁移的表，如实报错。
      const migrations = toMigrations(MIGRATION_NAMES)
      await db.run(MIGRATIONS_DDL)
      await db.run('insert into loom_migrations (name, checksum) values (?, ?)', [
        migrations[0].name,
        await sha256Hex(migrations[0].sql),
      ])
      await expect(applyD1Migrations(d1, migrations)).rejects.toThrow(/no such table/i)
    })
  })
})
