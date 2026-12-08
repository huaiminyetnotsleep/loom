import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuthState } from '../../src/auth.js'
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

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, cookie?: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })

const cookieOf = (response: Response): string => {
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error('no session cookie returned')
  return cookie
}

const applyFixtureMigrations = async (db: Database) => {
  for (const migration of migrations) await db.run(migration.sql)
}

const PASSWORD = 'correct-horse-battery'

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

    it('protects domains until setup, then authenticates and revokes sessions', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({ db: fixture.db, secureCookies: false })

      const initialState = await app.request('/api/auth/state')
      expect(await initialState.json()).toEqual({
        isSetup: false,
        isAuthenticated: false,
      } satisfies AuthState)
      expect((await app.request('/api/domains')).status).toBe(401)
      expect((await app.request('/api/domains/export')).status).toBe(401)

      const weak = await post(app, '/api/auth/setup', { password: 'short' })
      expect(weak.status).toBe(400)
      expect((await post(app, '/api/auth/login', { password: PASSWORD })).status).toBe(409)

      const setup = await post(app, '/api/auth/setup', { password: PASSWORD })
      expect(setup.status).toBe(201)
      expect((await post(app, '/api/auth/setup', { password: 'another-password' })).status).toBe(
        409,
      )

      const state = await app.request('/api/auth/state')
      expect(await state.json()).toEqual({ isSetup: true, isAuthenticated: false })

      const created = await post(
        app,
        '/api/domains',
        { name: 'auth.example', expires_on: '2030-01-01' },
        cookieOf(setup),
      )
      expect(created.status).toBe(201)

      const wrong = await post(app, '/api/auth/login', { password: 'wrong-password' })
      expect(wrong.status).toBe(401)

      const login = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(login.status).toBe(200)
      const secondCookie = cookieOf(login)

      const second = await app.request('/api/domains', { headers: { cookie: secondCookie } })
      expect(second.status).toBe(200)
      expect(((await second.json()) as { domains: unknown[] }).domains).toHaveLength(1)

      expect((await post(app, '/api/auth/logout', null, secondCookie)).status).toBe(200)
      expect(
        (await app.request('/api/domains', { headers: { cookie: secondCookie } })).status,
      ).toBe(401)

      const finalState = await app.request('/api/auth/state', {
        headers: { cookie: cookieOf(setup) },
      })
      expect(await finalState.json()).toEqual({ isSetup: true, isAuthenticated: true })
    })

    it('locks out repeated failed logins', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({ db: fixture.db, secureCookies: false })
      expect((await post(app, '/api/auth/setup', { password: PASSWORD })).status).toBe(201)

      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect((await post(app, '/api/auth/login', { password: 'wrong-password' })).status).toBe(
          401,
        )
      }
      const locked = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(locked.status).toBe(429)
      expect(await locked.json()).toEqual({ error: 'locked_out' })

      const after = await app.request('/api/auth/state')
      expect(((await after.json()) as AuthState).isAuthenticated).toBe(false)
    })

    it('rejects expired sessions', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({ db: fixture.db, secureCookies: false })
      const setup = await post(app, '/api/auth/setup', { password: PASSWORD })
      const cookie = cookieOf(setup)
      expect((await app.request('/api/domains', { headers: { cookie } })).status).toBe(200)

      const past = new Date(Date.now() - 1000).toISOString()
      await fixture.db.run(
        "INSERT INTO auth_session (token_hash, expires_at) VALUES ('expired-hash', ?)",
        [past],
      )
      const expiredToken = 'expired-token'
      const { sha256Hex } = await import('../../../../packages/contracts/src/auth.js')
      expect(await sha256Hex(expiredToken)).not.toBe('expired-hash')

      await fixture.db.run('UPDATE auth_session SET token_hash = ? WHERE token_hash = ?', [
        await sha256Hex(expiredToken),
        'expired-hash',
      ])
      expect(
        (await app.request('/api/domains', { headers: { cookie: `loom_session=${expiredToken}` } }))
          .status,
      ).toBe(401)
      expect((await app.request('/api/domains', { headers: { cookie } })).status).toBe(200)
    })
  })
}
