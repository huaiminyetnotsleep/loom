import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterEach, describe, expect, it } from 'vitest'
import {
  EXPORT_VERSION,
  addDays,
  todayUtc,
  type DomainExportPayload,
} from '../../../../packages/contracts/src/domains.js'
import type { Database, SqlValue } from '../../../../packages/database/src/domains.js'
import { createApp } from '../../src/app.js'

const migration = (name: string) =>
  readFileSync(new URL(`../../../../packages/database/migrations/${name}`, import.meta.url), 'utf8')
const migrations = ['0001_domains.sql', '0002_notes.sql'].map((name) => ({
  name,
  sql: migration(name),
}))

type Fixture = { db: Database; close: () => Promise<void> }

async function sqliteFixture(): Promise<Fixture> {
  const sqlite = new DatabaseSync(':memory:')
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
          return (
            await d1
              .prepare(sql)
              .bind(...parameters)
              .all<T>()
          ).results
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

const today = todayUtc()

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const applyFixtureMigrations = async (db: Database) => {
  for (const migration of migrations) await db.run(migration.sql)
}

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

    it('creates, reads, updates and deletes domains through the API', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp(fixture.db)

      const created = await post(app, '/api/domains', {
        name: '  EXAMPLE.COM  ',
        expires_on: '2030-01-01',
      })
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as {
        id: number
        name: string
        notes: string | null
        status: string
      }
      expect(createdBody).toEqual({
        id: 1,
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
        status: 'active',
      })

      const duplicate = await post(app, '/api/domains', {
        name: 'example.com',
        expires_on: '2030-01-01',
      })
      expect(duplicate.status).toBe(409)

      const invalid = await post(app, '/api/domains', {
        name: 'not a domain',
        expires_on: '2030-01-01',
      })
      expect(invalid.status).toBe(400)

      const listed = await app.request('/api/domains')
      expect(listed.status).toBe(200)
      expect(((await listed.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      const fetched = await app.request('/api/domains/1')
      expect(fetched.status).toBe(200)
      expect(await fetched.json()).toEqual(createdBody)
      expect((await app.request('/api/domains/99')).status).toBe(404)
      expect((await app.request('/api/domains/abc')).status).toBe(400)

      const patched = await app.request('/api/domains/1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expires_on: '2031-06-15' }),
      })
      expect(patched.status).toBe(200)
      expect(((await patched.json()) as { expires_on: string }).expires_on).toBe('2031-06-15')

      const renamed = await app.request('/api/domains/1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'renamed.example' }),
      })
      expect(renamed.status).toBe(200)
      expect(((await renamed.json()) as { name: string }).name).toBe('renamed.example')

      const deleted = await app.request('/api/domains/1', { method: 'DELETE' })
      expect(deleted.status).toBe(204)
      expect((await app.request('/api/domains/1')).status).toBe(404)
      expect((await app.request('/api/domains/1', { method: 'DELETE' })).status).toBe(404)
    })

    it('derives domain status from the expiry date', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp(fixture.db)

      await post(app, '/api/domains', { name: 'expired.example', expires_on: addDays(today, -1) })
      await post(app, '/api/domains', { name: 'soon.example', expires_on: addDays(today, 30) })
      await post(app, '/api/domains', { name: 'active.example', expires_on: addDays(today, 31) })

      const listed = await app.request('/api/domains')
      const statuses = Object.fromEntries(
        ((await listed.json()) as { domains: { name: string; status: string }[] }).domains.map(
          (domain) => [domain.name, domain.status],
        ),
      )
      expect(statuses).toEqual({
        'expired.example': 'expired',
        'soon.example': 'expiring_soon',
        'active.example': 'active',
      })
    })

    it('exports and imports domains', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp(fixture.db)

      await post(app, '/api/domains', {
        name: 'existing.example',
        expires_on: '2030-01-01',
        notes: 'keep',
      })

      const exported = await app.request('/api/domains/export')
      expect(exported.status).toBe(200)
      const exportBody = (await exported.json()) as DomainExportPayload
      expect(exportBody.version).toBe(EXPORT_VERSION)
      expect(exportBody.domains).toHaveLength(1)

      const imported = await post(app, '/api/domains/import', {
        domains: [
          { name: 'new.example', expires_on: '2032-03-04' },
          { name: 'existing.example', expires_on: '2033-05-06' },
          { name: 'bad name', expires_on: '2030-01-01' },
        ],
      })
      expect(imported.status).toBe(400)
      const created = await app.request('/api/domains')
      expect(((await created.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      const validImport = await post(app, '/api/domains/import', {
        domains: [
          { name: 'new.example', expires_on: '2032-03-04' },
          { name: 'existing.example', expires_on: '2033-05-06' },
        ],
      })
      expect(validImport.status).toBe(200)
      expect(await validImport.json()).toEqual({ imported: 1, updated: 1 })

      const rows = (await (await app.request('/api/domains')).json()) as {
        domains: { name: string; expires_on: string; notes: string | null }[]
      }
      expect(rows.domains.find((domain) => domain.name === 'new.example')?.expires_on).toBe(
        '2032-03-04',
      )
      const existing = rows.domains.find((domain) => domain.name === 'existing.example')
      expect(existing?.expires_on).toBe('2033-05-06')
      expect(existing?.notes).toBe('keep')
    })
  })
}
