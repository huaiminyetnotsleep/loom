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

const migrations = [
  '0001_domains.sql',
  '0002_notes.sql',
  '0003_app_user.sql',
  '0004_auth_session.sql',
  '0005_login_attempt.sql',
].map((name) => ({
  name,
  sql: readFileSync(
    new URL(`../../../../packages/database/migrations/${name}`, import.meta.url),
    'utf8',
  ),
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

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, cookie?: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })

const send = (
  app: ReturnType<typeof createApp>,
  path: string,
  init: { method?: string; body?: unknown } = {},
  cookie?: string,
) =>
  app.request(path, {
    method: init.method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })

const applyFixtureMigrations = async (db: Database) => {
  for (const migration of migrations) await db.run(migration.sql)
}

const setupApp = async (createFixture: () => Promise<Fixture>) => {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = createApp({ db: fixture.db, secureCookies: false })
  const setupResponse = await post(app, '/api/auth/setup', { password: 'test-password-123' })
  expect(setupResponse.status).toBe(201)
  const cookie = setupResponse.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error('setup did not return a session cookie')
  return { fixture, app, cookie }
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
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      const created = await post(
        app,
        '/api/domains',
        { name: '  EXAMPLE.COM  ', expires_on: '2030-01-01' },
        cookie,
      )
      expect(created.status).toBe(201)
      const createdBody = (await created.json()) as { id: number; name: string; status: string }
      expect(createdBody).toEqual({
        id: 1,
        name: 'example.com',
        expires_on: '2030-01-01',
        notes: null,
        status: 'active',
      })

      const unauthorized = await post(app, '/api/domains', {
        name: 'no-auth.example',
        expires_on: '2030-01-01',
      })
      expect(unauthorized.status).toBe(401)

      const duplicate = await post(
        app,
        '/api/domains',
        { name: 'example.com', expires_on: '2030-01-01' },
        cookie,
      )
      expect(duplicate.status).toBe(409)

      const invalid = await post(
        app,
        '/api/domains',
        { name: 'not a domain', expires_on: '2030-01-01' },
        cookie,
      )
      expect(invalid.status).toBe(400)

      const listed = await send(app, '/api/domains', {}, cookie)
      expect(listed.status).toBe(200)
      expect(((await listed.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      const fetched = await send(app, '/api/domains/1', {}, cookie)
      expect(fetched.status).toBe(200)
      expect(await fetched.json()).toEqual(createdBody)
      expect((await send(app, '/api/domains/99', {}, cookie)).status).toBe(404)
      expect((await send(app, '/api/domains/abc', {}, cookie)).status).toBe(400)

      const patched = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { expires_on: '2031-06-15' } },
        cookie,
      )
      expect(patched.status).toBe(200)
      expect(((await patched.json()) as { expires_on: string }).expires_on).toBe('2031-06-15')

      const renamed = await send(
        app,
        '/api/domains/1',
        { method: 'PATCH', body: { name: 'renamed.example' } },
        cookie,
      )
      expect(renamed.status).toBe(200)
      expect(((await renamed.json()) as { name: string }).name).toBe('renamed.example')

      const deleted = await send(app, '/api/domains/1', { method: 'DELETE' }, cookie)
      expect(deleted.status).toBe(204)
      expect((await send(app, '/api/domains/1', {}, cookie)).status).toBe(404)
      expect((await send(app, '/api/domains/1', { method: 'DELETE' }, cookie)).status).toBe(404)
    })

    it('derives domain status from the expiry date', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(
        app,
        '/api/domains',
        { name: 'expired.example', expires_on: addDays(today, -1) },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'soon.example', expires_on: addDays(today, 30) },
        cookie,
      )
      await post(
        app,
        '/api/domains',
        { name: 'active.example', expires_on: addDays(today, 31) },
        cookie,
      )

      const listed = await send(app, '/api/domains', {}, cookie)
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
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup

      await post(
        app,
        '/api/domains',
        { name: 'existing.example', expires_on: '2030-01-01', notes: 'keep' },
        cookie,
      )

      const exported = await send(app, '/api/domains/export', {}, cookie)
      expect(exported.status).toBe(200)
      const exportBody = (await exported.json()) as DomainExportPayload
      expect(exportBody.version).toBe(EXPORT_VERSION)
      expect(exportBody.domains).toHaveLength(1)

      const rejectedImport = await post(
        app,
        '/api/domains/import',
        {
          domains: [
            { name: 'new.example', expires_on: '2032-03-04' },
            { name: 'existing.example', expires_on: '2033-05-06' },
            { name: 'bad name', expires_on: '2030-01-01' },
          ],
        },
        cookie,
      )
      expect(rejectedImport.status).toBe(400)
      const beforeImport = await send(app, '/api/domains', {}, cookie)
      expect(((await beforeImport.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      const imported = await post(
        app,
        '/api/domains/import',
        {
          domains: [
            { name: 'new.example', expires_on: '2032-03-04' },
            { name: 'existing.example', expires_on: '2033-05-06' },
          ],
        },
        cookie,
      )
      expect(imported.status).toBe(200)
      expect(await imported.json()).toEqual({ imported: 1, updated: 1 })

      const rows = (await (await send(app, '/api/domains', {}, cookie)).json()) as {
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
