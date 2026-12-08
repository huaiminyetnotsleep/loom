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
import { isSecureRequest } from '../../src/platform/node-runtime.js'

const PASSWORD = 'correct-horse-battery'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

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
      const app = createApp({ db: fixture.db, secureCookies: false, setupToken: SETUP_TOKEN })

      const initialState = await app.request('/api/auth/state')
      expect(await initialState.json()).toEqual({
        isSetup: false,
        isAuthenticated: false,
      } satisfies AuthState)
      expect((await app.request('/api/domains')).status).toBe(401)
      expect((await app.request('/api/domains/1')).status).toBe(401)

      const weak = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: 'short',
      })
      expect(weak.status).toBe(400)
      expect((await post(app, '/api/auth/login', { password: PASSWORD })).status).toBe(409)

      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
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
      const app = createApp({ db: fixture.db, secureCookies: false, setupToken: SETUP_TOKEN })
      expect(
        (await post(app, '/api/auth/setup', { setupToken: SETUP_TOKEN, password: PASSWORD }))
          .status,
      ).toBe(201)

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
        setupToken: SETUP_TOKEN,
      })
      const appB = createApp({
        db: fixture.db,
        secureCookies: false,
        clientIdentity: () => 'source-b',
        setupToken: SETUP_TOKEN,
      })
      expect(
        (await post(appA, '/api/auth/setup', { setupToken: SETUP_TOKEN, password: PASSWORD }))
          .status,
      ).toBe(201)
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
      const app = createApp({
        db: fixture.db,
        secureCookies: false,
        now: () => clock,
        setupToken: SETUP_TOKEN,
      })
      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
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
      const app = createApp({ db: fixture.db, secureCookies: false, setupToken: SETUP_TOKEN })
      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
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

    it('requires a configured setup token to initialize', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const unconfigured = createApp({ db: fixture.db, secureCookies: false })
      const missing = await post(unconfigured, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(missing.status).toBe(503)
      expect(await missing.json()).toEqual({ error: 'setup_token_unconfigured' })

      const short = createApp({ db: fixture.db, secureCookies: false, setupToken: 'too-short' })
      const rejected = await post(short, '/api/auth/setup', {
        setupToken: 'too-short',
        password: PASSWORD,
      })
      expect(rejected.status).toBe(503)
      expect(await rejected.json()).toEqual({ error: 'setup_token_unconfigured' })
    })

    it('rejects setup with a missing or wrong token', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({ db: fixture.db, secureCookies: false, setupToken: SETUP_TOKEN })

      const absent = await post(app, '/api/auth/setup', { password: PASSWORD })
      expect(absent.status).toBe(403)
      expect(await absent.json()).toEqual({ error: 'invalid_setup_token' })

      const wrong = await post(app, '/api/auth/setup', {
        setupToken: 'definitely-not-the-token',
        password: PASSWORD,
      })
      expect(wrong.status).toBe(403)
      expect(await wrong.json()).toEqual({ error: 'invalid_setup_token' })

      // 令牌正确但密码不合格，仍按输入错误返回。
      const badPassword = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: 'short',
      })
      expect(badPassword.status).toBe(400)

      // 未完成初始化前，业务接口保持 401。
      expect((await app.request('/api/domains')).status).toBe(401)
    })

    it('marks session cookies secure when the request announces HTTPS', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({
        db: fixture.db,
        secureCookies: isSecureRequest,
        setupToken: SETUP_TOKEN,
      })

      const secure = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        { 'x-forwarded-proto': 'https' },
      )
      expect(secure.status).toBe(201)
      expect(secure.headers.get('set-cookie')).toContain('Secure')

      const plain = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(plain.status).toBe(200)
      expect(plain.headers.get('set-cookie')).not.toContain('Secure')
    })

    it('rejects cross-site mutating requests by origin', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({
        db: fixture.db,
        secureCookies: isSecureRequest,
        setupToken: SETUP_TOKEN,
      })

      // 无 Origin 的非浏览器客户端不受影响。
      const noOrigin = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(noOrigin.status).toBe(201)

      // 跨站伪造的请求被拒绝，且不消耗登录限速配额（中间件先于认证执行）。
      const evil = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        origin: 'https://evil.example',
      })
      expect(evil.status).toBe(403)
      expect(await evil.json()).toEqual({ error: 'origin_mismatch' })

      const matching = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        origin: 'http://localhost',
      })
      expect(matching.status).toBe(200)

      // 代理声明 HTTPS 后，同站 HTTPS Origin 也应放行。
      const viaProxy = await post(app, '/api/auth/logout', null, undefined, {
        origin: 'https://localhost',
        'x-forwarded-proto': 'https',
      })
      expect(viaProxy.status).toBe(200)

      // GET 请求不校验来源。
      const health = await app.request('/api/health', {
        headers: { origin: 'https://evil.example' },
      })
      expect(health.status).toBe(200)
    })
  })
}
