import { afterEach, describe, expect, it } from 'vitest'
import type { AuthState } from '../../src/modules/auth/service.js'
import { createApp } from '../../src/app.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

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
      expect((await app.request('/api/domains/1')).status).toBe(401)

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

    it('limits concurrent attempts per trusted source without locking other sources', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const appA = createApp({
        db: fixture.db,
        secureCookies: false,
        clientIdentity: () => 'source-a',
      })
      const appB = createApp({
        db: fixture.db,
        secureCookies: false,
        clientIdentity: () => 'source-b',
      })
      expect((await post(appA, '/api/auth/setup', { password: PASSWORD })).status).toBe(201)
      const attempts = await Promise.all(
        Array.from({ length: 10 }, () =>
          post(appA, '/api/auth/login', { password: 'wrong-password' }),
        ),
      )
      expect(attempts.filter((response) => response.status === 401)).toHaveLength(5)
      expect(attempts.filter((response) => response.status === 429)).toHaveLength(5)
      expect((await post(appB, '/api/auth/login', { password: PASSWORD })).status).toBe(200)
    })

    it('expires setup and login sessions after eight hours', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      let clock = new Date('2030-01-01T00:00:00.000Z')
      const app = createApp({ db: fixture.db, secureCookies: false, now: () => clock })
      const setup = await post(app, '/api/auth/setup', { password: PASSWORD })
      expect(setup.headers.get('set-cookie')).toContain('Max-Age=28800')
      expect(setup.headers.get('set-cookie')).toContain('Expires=Tue, 01 Jan 2030 08:00:00 GMT')
      const setupCookie = cookieOf(setup)
      const login = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(login.headers.get('set-cookie')).toContain('Max-Age=28800')
      const loginCookie = cookieOf(login)
      clock = new Date('2030-01-01T07:59:59.999Z')
      expect((await app.request('/api/domains', { headers: { cookie: setupCookie } })).status).toBe(
        200,
      )
      expect((await app.request('/api/domains', { headers: { cookie: loginCookie } })).status).toBe(
        200,
      )
      clock = new Date('2030-01-01T08:00:00.000Z')
      expect((await app.request('/api/domains', { headers: { cookie: setupCookie } })).status).toBe(
        401,
      )
      expect((await app.request('/api/domains', { headers: { cookie: loginCookie } })).status).toBe(
        401,
      )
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
      const { sha256Hex } = await import('@loom/contracts/auth')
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
      expect(
        await fixture.db.all('SELECT token_hash FROM auth_session WHERE token_hash = ?', [
          await sha256Hex(expiredToken),
        ]),
      ).toHaveLength(1)
      expect((await post(app, '/api/auth/login', { password: 'wrong-password' })).status).toBe(401)
      expect(
        await fixture.db.all('SELECT token_hash FROM auth_session WHERE token_hash = ?', [
          await sha256Hex(expiredToken),
        ]),
      ).toHaveLength(1)
      const login = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(login.status).toBe(200)
      expect(
        await fixture.db.all('SELECT token_hash FROM auth_session WHERE token_hash = ?', [
          await sha256Hex(expiredToken),
        ]),
      ).toHaveLength(0)
      expect((await app.request('/api/domains', { headers: { cookie } })).status).toBe(200)
    })
  })
}
