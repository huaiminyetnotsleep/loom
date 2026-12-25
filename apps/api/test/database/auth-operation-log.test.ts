import type { Context } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Database, SqlValue } from '@loom/database/domains'
import type { OperationLogDetailDto, OperationLogListDto } from '@loom/contracts/operation-logs'
import { createApp } from '../../src/app.js'
import {
  OPERATION_LOG_RECORD_FAILURE_WARNING,
  type OperationLogCleanupController,
} from '../../src/modules/operation-logs/service.js'
import { nodeAppOptions } from '../../src/platform/node-runtime.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const PASSWORD = 'test-password-123'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const NOW_MS = Date.parse('2026-12-25T12:00:00.000Z')
const HOUR_MS = 60 * 60 * 1000

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36'
const DESKTOP_FIREFOX_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

/** 与 worker.ts 相同的平台可信来源：仅 Cloudflare 边缘覆盖的 CF-Connecting-IP。 */
const workerIdentity = (c: Context): string | undefined =>
  c.req.header('cf-connecting-ip') ?? undefined

const makeApp = (
  db: Database,
  options: {
    clientIdentity?: (c: Context) => string | undefined
    now?: () => Date
  } = {},
) =>
  createApp({
    db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: options.now ?? (() => new Date(NOW_MS)),
    operationLogCleanup: disabledCleanup,
    clientIdentity: options.clientIdentity,
  })

const listLogs = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  query = '',
): Promise<OperationLogListDto> => {
  const response = await app.request(`/api/operation-logs${query}`, { headers: { cookie } })
  expect(response.status).toBe(200)
  return (await response.json()) as OperationLogListDto
}

const detailLog = async (
  app: ReturnType<typeof createApp>,
  cookie: string,
  id: number,
): Promise<OperationLogDetailDto> => {
  const response = await app.request(`/api/operation-logs/${id}`, { headers: { cookie } })
  expect(response.status).toBe(200)
  return (await response.json()) as OperationLogDetailDto
}

const countLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
  return rows[0]?.count ?? 0
}

const tokenOfCookie = (cookie: string) => cookie.split('=').slice(1).join('=')

interface LogClientRow {
  id: number
  occurred_at: string
  module: string
  action: string
  result: string
  reason_code: string | null
  client_ip: string | null
  device_type: string | null
  browser: string | null
  browser_version: string | null
  os: string | null
  os_version: string | null
  object_id: number | null
  object_name: string | null
  changed_fields: string | null
  targets: string | null
}

const authRows = (db: Database) =>
  db.all<LogClientRow>('SELECT * FROM operation_log WHERE module = ? ORDER BY id', ['auth'])

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`${name} auth operation logs`, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('records setup, password failures, login success and active logout with closed client fields', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = makeApp(fixture.db, { clientIdentity: workerIdentity })
      const markerUa = `${DESKTOP_CHROME_UA} SecretUA-MARKER`

      // 只读接口、未认证访问与状态查询都不产生日志。
      expect((await app.request('/api/auth/state')).status).toBe(200)
      expect((await app.request('/api/domains')).status).toBe(401)
      expect((await app.request('/api/operation-logs')).status).toBe(401)
      expect(await countLogs(fixture.db)).toBe(0)

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        {
          'cf-connecting-ip': '203.0.113.7',
          'user-agent': markerUa,
          'x-forwarded-for': '198.51.100.66',
          'x-real-ip': '198.51.100.67',
        },
      )
      expect(setup.status).toBe(201)
      const setupCookie = cookieOf(setup)

      // 已初始化、畸形 JSON、畸形输入、跨站 Origin 与无效退出均不记录。
      expect(
        (
          await post(
            app,
            '/api/auth/setup',
            { setupToken: SETUP_TOKEN, password: PASSWORD },
            undefined,
            { 'cf-connecting-ip': '203.0.113.7' },
          )
        ).status,
      ).toBe(409)
      const malformedJson = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
        body: '{',
      })
      expect(malformedJson.status).toBe(400)
      expect(
        (
          await post(app, '/api/auth/login', { password: '' }, undefined, {
            'cf-connecting-ip': '203.0.113.7',
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
            origin: 'https://evil.example',
            'cf-connecting-ip': '203.0.113.99',
          })
        ).status,
      ).toBe(403)
      expect((await post(app, '/api/auth/logout', null)).status).toBe(200)
      expect((await post(app, '/api/auth/logout', null, 'loom_session=invalid-token')).status).toBe(
        200,
      )
      expect(await countLogs(fixture.db)).toBe(1)

      const wrong = await post(app, '/api/auth/login', { password: 'wrong-password' }, undefined, {
        'cf-connecting-ip': '203.0.113.7',
        'user-agent': MOBILE_SAFARI_UA,
      })
      expect(wrong.status).toBe(401)
      expect(await wrong.json()).toEqual({ error: 'invalid_credentials' })

      const login = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        'cf-connecting-ip': '2001:db8::7',
      })
      expect(login.status).toBe(200)
      const loginCookie = cookieOf(login)

      const logout = await post(app, '/api/auth/logout', null, loginCookie, {
        'cf-connecting-ip': '203.0.113.8',
        'user-agent': 'definitely not a user agent',
      })
      expect(logout.status).toBe(200)
      // 重复退出同一令牌不再记录。
      expect(
        (
          await post(app, '/api/auth/logout', null, loginCookie, {
            'cf-connecting-ip': '203.0.113.8',
          })
        ).status,
      ).toBe(200)

      expect((await app.request('/api/domains', { headers: { cookie: loginCookie } })).status).toBe(
        401,
      )
      expect((await app.request('/api/domains', { headers: { cookie: setupCookie } })).status).toBe(
        200,
      )

      const list = await listLogs(app, setupCookie, '?module=auth&range=7d')
      expect(list.total).toBe(4)
      expect(
        list.logs.map((log) => ({
          id: log.id,
          action: log.action,
          result: log.result,
          reason_code: log.reason_code,
          client_ip: log.client_ip,
          device_type: log.device_type,
          browser: log.browser,
          browser_version: log.browser_version,
          os: log.os,
          os_version: log.os_version,
        })),
      ).toEqual([
        {
          id: 4,
          action: 'logout',
          result: 'success',
          reason_code: null,
          client_ip: '203.0.113.8',
          device_type: null,
          browser: null,
          browser_version: null,
          os: null,
          os_version: null,
        },
        {
          id: 3,
          action: 'login',
          result: 'success',
          reason_code: null,
          client_ip: '2001:db8::7',
          device_type: null,
          browser: null,
          browser_version: null,
          os: null,
          os_version: null,
        },
        {
          id: 2,
          action: 'login',
          result: 'failure',
          reason_code: 'invalid_credentials',
          client_ip: '203.0.113.7',
          device_type: 'mobile',
          browser: 'safari',
          browser_version: '17.5',
          os: 'ios',
          os_version: '17.5',
        },
        {
          id: 1,
          action: 'setup',
          result: 'success',
          reason_code: null,
          client_ip: '203.0.113.7',
          device_type: 'desktop',
          browser: 'chrome',
          browser_version: '131.0.6778.86',
          os: 'windows',
          os_version: '10.0',
        },
      ])
      for (const log of list.logs) {
        expect(log.module).toBe('auth')
        expect(log.object_id).toBeNull()
        expect(log.object_name).toBeNull()
        expect(log.changed_fields).toBeNull()
        expect(log.target_count).toBeNull()
      }

      const detail = await detailLog(app, setupCookie, 1)
      expect(detail).toMatchObject({
        id: 1,
        module: 'auth',
        action: 'setup',
        result: 'success',
        reason_code: null,
        client_ip: '203.0.113.7',
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
        os: 'windows',
        os_version: '10.0',
        object_id: null,
        object_name: null,
        changed_fields: null,
        targets: null,
      })
      expect(JSON.stringify({ list, detail })).not.toContain('SecretUA-MARKER')
      expect(JSON.stringify({ list, detail })).not.toContain('definitely not a user agent')

      expect(await countLogs(fixture.db)).toBe(4)
      const rows = await authRows(fixture.db)
      expect(rows).toHaveLength(4)
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
        [
          'id',
          'occurred_at',
          'module',
          'action',
          'result',
          'reason_code',
          'client_ip',
          'device_type',
          'browser',
          'browser_version',
          'os',
          'os_version',
          'object_id',
          'object_name',
          'changed_fields',
          'targets',
        ].sort(),
      )
      const rawText = JSON.stringify(rows)
      for (const secret of [
        PASSWORD,
        'wrong-password',
        'SecretUA-MARKER',
        'definitely not a user agent',
        tokenOfCookie(setupCookie),
        tokenOfCookie(loginCookie),
        'invalid-token',
      ]) {
        expect(rawText).not.toContain(secret)
      }
    }, 20000)

    it('skips setup failures, unauthenticated reads, not-setup and lockout 429 while logging real password checks', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)

      const unconfigured = createApp({
        db: fixture.db,
        secureCookies: false,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
      })
      const missingToken = await post(unconfigured, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(missingToken.status).toBe(503)
      expect(await missingToken.json()).toEqual({ error: 'setup_token_unconfigured' })

      const app = makeApp(fixture.db, { clientIdentity: workerIdentity })
      const headers = { 'cf-connecting-ip': '203.0.113.10' }
      expect(
        (await post(app, '/api/auth/login', { password: PASSWORD }, undefined, headers)).status,
      ).toBe(409)
      expect(
        (
          await post(
            app,
            '/api/auth/setup',
            { setupToken: 'wrong-setup-token', password: PASSWORD },
            undefined,
            headers,
          )
        ).status,
      ).toBe(403)
      expect(
        (
          await post(
            app,
            '/api/auth/setup',
            { setupToken: SETUP_TOKEN, password: 'short' },
            undefined,
            headers,
          )
        ).status,
      ).toBe(400)
      expect(
        (await post(app, '/api/auth/setup', { setupToken: SETUP_TOKEN }, undefined, headers))
          .status,
      ).toBe(400)
      expect(
        (await post(app, '/api/auth/setup', { password: PASSWORD }, undefined, headers)).status,
      ).toBe(403)
      expect((await app.request('/api/operation-logs')).status).toBe(401)
      expect(await countLogs(fixture.db)).toBe(0)

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        headers,
      )
      expect(setup.status).toBe(201)

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const failure = await post(
          app,
          '/api/auth/login',
          { password: 'wrong-password' },
          undefined,
          headers,
        )
        expect(failure.status).toBe(401)
        expect(await failure.json()).toEqual({ error: 'invalid_credentials' })
      }
      const locked = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, headers)
      expect(locked.status).toBe(429)
      expect(await locked.json()).toEqual({ error: 'locked_out' })

      const other = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        'cf-connecting-ip': '203.0.113.11',
      })
      expect(other.status).toBe(200)

      const rows = await fixture.db.all<{
        module: string
        action: string
        result: string
        reason_code: string | null
        client_ip: string | null
      }>('SELECT module, action, result, reason_code, client_ip FROM operation_log ORDER BY id')
      expect(rows).toEqual([
        {
          module: 'auth',
          action: 'setup',
          result: 'success',
          reason_code: null,
          client_ip: '203.0.113.10',
        },
        ...Array.from({ length: 5 }, () => ({
          module: 'auth',
          action: 'login',
          result: 'failure',
          reason_code: 'invalid_credentials',
          client_ip: '203.0.113.10',
        })),
        {
          module: 'auth',
          action: 'login',
          result: 'success',
          reason_code: null,
          client_ip: '203.0.113.11',
        },
      ])
    }, 20000)

    it('records logout only when an unexpired session is actually revoked', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      let clock = new Date(NOW_MS)
      const app = makeApp(fixture.db, {
        clientIdentity: workerIdentity,
        now: () => clock,
      })

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        { 'cf-connecting-ip': '203.0.113.7' },
      )
      expect(setup.status).toBe(201)
      const setupCookie = cookieOf(setup)

      clock = new Date(NOW_MS + 8 * HOUR_MS)
      expect(
        (
          await post(app, '/api/auth/logout', null, setupCookie, {
            'cf-connecting-ip': '203.0.113.8',
          })
        ).status,
      ).toBe(200)
      const sessions = await fixture.db.all<{ count: number }>(
        'SELECT COUNT(*) AS count FROM auth_session',
      )
      expect(sessions[0]?.count).toBe(0)
      expect(await countLogs(fixture.db)).toBe(1)

      const login = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        'cf-connecting-ip': '203.0.113.12',
      })
      expect(login.status).toBe(200)
      const loginCookie = cookieOf(login)

      expect(
        (
          await post(app, '/api/auth/logout', null, loginCookie, {
            'cf-connecting-ip': '203.0.113.13',
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await post(app, '/api/auth/logout', null, loginCookie, {
            'cf-connecting-ip': '203.0.113.13',
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await post(app, '/api/auth/logout', null, 'loom_session=never-issued', {
            'cf-connecting-ip': '203.0.113.14',
          })
        ).status,
      ).toBe(200)
      expect((await post(app, '/api/auth/logout', null)).status).toBe(200)

      const rows = await fixture.db.all<{
        action: string
        result: string
        client_ip: string | null
        occurred_at: string
      }>('SELECT action, result, client_ip, occurred_at FROM operation_log ORDER BY id')
      expect(rows).toEqual([
        {
          action: 'setup',
          result: 'success',
          client_ip: '203.0.113.7',
          occurred_at: new Date(NOW_MS).toISOString(),
        },
        {
          action: 'login',
          result: 'success',
          client_ip: '203.0.113.12',
          occurred_at: new Date(NOW_MS + 8 * HOUR_MS).toISOString(),
        },
        {
          action: 'logout',
          result: 'success',
          client_ip: '203.0.113.13',
          occurred_at: new Date(NOW_MS + 8 * HOUR_MS).toISOString(),
        },
      ])
    }, 20000)

    it('degrades missing, malformed and overlong UA plus invalid trusted IP without dropping events', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = makeApp(fixture.db, {
        clientIdentity: (c) => c.req.header('x-test-ip') ?? undefined,
      })
      const overlongUa = `${DESKTOP_CHROME_UA} ${'x'.repeat(1100)} SecretOverlong`

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        { 'x-test-ip': '203.0.113.50' },
      )
      expect(setup.status).toBe(201)

      const overlong = await post(
        app,
        '/api/auth/login',
        { password: 'wrong-password' },
        undefined,
        { 'x-test-ip': '203.0.113.50', 'user-agent': overlongUa },
      )
      expect(overlong.status).toBe(401)
      const malformed = await post(
        app,
        '/api/auth/login',
        { password: 'wrong-password' },
        undefined,
        { 'x-test-ip': 'not-an-ip', 'user-agent': 'not a user agent' },
      )
      expect(malformed.status).toBe(401)
      const missingIp = await post(
        app,
        '/api/auth/login',
        { password: 'wrong-password' },
        undefined,
        { 'user-agent': DESKTOP_CHROME_UA },
      )
      expect(missingIp.status).toBe(401)

      const rows = await fixture.db.all<{
        action: string
        result: string
        reason_code: string | null
        client_ip: string | null
        device_type: string | null
        browser: string | null
        browser_version: string | null
        os: string | null
        os_version: string | null
      }>(
        'SELECT action, result, reason_code, client_ip, device_type, browser, browser_version, os, os_version FROM operation_log ORDER BY id',
      )
      expect(rows).toEqual([
        {
          action: 'setup',
          result: 'success',
          reason_code: null,
          client_ip: '203.0.113.50',
          device_type: null,
          browser: null,
          browser_version: null,
          os: null,
          os_version: null,
        },
        {
          action: 'login',
          result: 'failure',
          reason_code: 'invalid_credentials',
          client_ip: '203.0.113.50',
          device_type: null,
          browser: null,
          browser_version: null,
          os: null,
          os_version: null,
        },
        {
          action: 'login',
          result: 'failure',
          reason_code: 'invalid_credentials',
          client_ip: null,
          device_type: null,
          browser: null,
          browser_version: null,
          os: null,
          os_version: null,
        },
        {
          action: 'login',
          result: 'failure',
          reason_code: 'invalid_credentials',
          client_ip: null,
          device_type: 'desktop',
          browser: 'chrome',
          browser_version: '131.0.6778.86',
          os: 'windows',
          os_version: '10.0',
        },
      ])
      const rawText = JSON.stringify(await authRows(fixture.db))
      for (const secret of ['SecretOverlong', 'not a user agent', DESKTOP_CHROME_UA]) {
        expect(rawText).not.toContain(secret)
      }
    }, 20000)

    it('ignores forwarding headers when no trusted platform adapter is configured', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = makeApp(fixture.db)

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        {
          'x-forwarded-for': '203.0.113.91',
          'x-real-ip': '203.0.113.92',
          'cf-connecting-ip': '203.0.113.93',
          'user-agent': DESKTOP_CHROME_UA,
        },
      )
      expect(setup.status).toBe(201)
      const [row] = await authRows(fixture.db)
      expect(row).toMatchObject({
        action: 'setup',
        result: 'success',
        client_ip: null,
        device_type: 'desktop',
        browser: 'chrome',
        browser_version: '131.0.6778.86',
        os: 'windows',
        os_version: '10.0',
      })
    }, 20000)

    it('uses Worker CF-Connecting-IP and Node/Docker trust-proxy last hop from the platform adapter', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const workerApp = makeApp(fixture.db, { clientIdentity: workerIdentity })

      const setup = await post(
        workerApp,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        {
          'cf-connecting-ip': '203.0.113.7',
          'x-forwarded-for': '198.51.100.1',
          'user-agent': DESKTOP_CHROME_UA,
        },
      )
      expect(setup.status).toBe(201)

      const { clientIdentity: nodeTrustedIdentity } = nodeAppOptions({
        LOOM_TRUST_PROXY: '1',
      })
      const nodeApp = makeApp(fixture.db, { clientIdentity: nodeTrustedIdentity })
      const login = await post(nodeApp, '/api/auth/login', { password: PASSWORD }, undefined, {
        'x-forwarded-for': '198.51.100.1, 2001:db8::71',
        'cf-connecting-ip': '203.0.113.99',
        'user-agent': MOBILE_SAFARI_UA,
      })
      expect(login.status).toBe(200)

      const rows = await fixture.db.all<{
        action: string
        client_ip: string | null
        device_type: string | null
        browser: string | null
        browser_version: string | null
        os: string | null
        os_version: string | null
      }>(
        'SELECT action, client_ip, device_type, browser, browser_version, os, os_version FROM operation_log ORDER BY id',
      )
      expect(rows).toEqual([
        {
          action: 'setup',
          client_ip: '203.0.113.7',
          device_type: 'desktop',
          browser: 'chrome',
          browser_version: '131.0.6778.86',
          os: 'windows',
          os_version: '10.0',
        },
        {
          action: 'login',
          client_ip: '2001:db8::71',
          device_type: 'mobile',
          browser: 'safari',
          browser_version: '17.5',
          os: 'ios',
          os_version: '17.5',
        },
      ])
    }, 20000)

    it('keeps client IP and device fields isolated across concurrent requests', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = makeApp(fixture.db, { clientIdentity: workerIdentity })
      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setup.status).toBe(201)

      const sources = [
        {
          ip: '203.0.113.31',
          ua: DESKTOP_FIREFOX_UA,
          expected: {
            device_type: 'desktop',
            browser: 'firefox',
            browser_version: '133.0',
            os: 'windows',
            os_version: '10.0',
          },
        },
        {
          ip: '2001:db8::32',
          ua: MOBILE_SAFARI_UA,
          expected: {
            device_type: 'mobile',
            browser: 'safari',
            browser_version: '17.5',
            os: 'ios',
            os_version: '17.5',
          },
        },
      ] as const
      const responses = await Promise.all(
        sources.flatMap((source) =>
          [1, 2, 3].map((attempt) =>
            post(app, '/api/auth/login', { password: `wrong-password-${attempt}` }, undefined, {
              'cf-connecting-ip': source.ip,
              'user-agent': source.ua,
            }),
          ),
        ),
      )
      for (const response of responses) {
        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({ error: 'invalid_credentials' })
      }

      const failures = await fixture.db.all<{
        client_ip: string | null
        device_type: string | null
        browser: string | null
        browser_version: string | null
        os: string | null
        os_version: string | null
      }>(
        "SELECT client_ip, device_type, browser, browser_version, os, os_version FROM operation_log WHERE action = 'login' AND result = 'failure'",
      )
      expect(failures).toHaveLength(6)
      for (const source of sources) {
        const rows = failures.filter((row) => row.client_ip === source.ip)
        expect(rows).toHaveLength(3)
        for (const row of rows) expect(row).toMatchObject(source.expected)
      }
    }, 20000)

    it('keeps authentication working and warns once per failure when log writes throw', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const secretFailure =
        'SQLITE_IOERR secret@example.com password=wrong-password token=secret-token cookie=loom_session ua=SecretUA-FAIL ip=203.0.113.81'
      const failingDb: Database = {
        run: async (sql, parameters) => {
          if (sql.startsWith('INSERT INTO operation_log')) throw new Error(secretFailure)
          return fixture!.db.run(sql, parameters)
        },
        all: <T>(sql: string, parameters?: SqlValue[]) => fixture!.db.all<T>(sql, parameters),
      }
      const app = makeApp(failingDb, { clientIdentity: workerIdentity })
      const ua = `${DESKTOP_CHROME_UA} SecretUA-FAIL`

      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        { 'cf-connecting-ip': '203.0.113.81', 'user-agent': ua },
      )
      expect(setup.status).toBe(201)
      const setupCookie = cookieOf(setup)
      expect((await app.request('/api/domains', { headers: { cookie: setupCookie } })).status).toBe(
        200,
      )

      const wrong = await post(app, '/api/auth/login', { password: 'wrong-password' }, undefined, {
        'cf-connecting-ip': '203.0.113.81',
        'user-agent': ua,
      })
      expect(wrong.status).toBe(401)
      const wrongBody = await wrong.json()
      expect(wrongBody).toEqual({ error: 'invalid_credentials' })

      const login = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        'cf-connecting-ip': '203.0.113.81',
        'user-agent': ua,
      })
      expect(login.status).toBe(200)
      const loginCookie = cookieOf(login)
      expect((await app.request('/api/domains', { headers: { cookie: loginCookie } })).status).toBe(
        200,
      )

      const logout = await post(app, '/api/auth/logout', null, loginCookie, {
        'cf-connecting-ip': '203.0.113.81',
        'user-agent': ua,
      })
      expect(logout.status).toBe(200)
      expect((await app.request('/api/domains', { headers: { cookie: loginCookie } })).status).toBe(
        401,
      )

      expect(warn).toHaveBeenCalledTimes(4)
      for (const call of warn.mock.calls) {
        expect(call).toEqual([OPERATION_LOG_RECORD_FAILURE_WARNING])
      }
      const warningOutput = JSON.stringify(warn.mock.calls)
      for (const secret of [
        'SQLITE_IOERR',
        'secret@example.com',
        'wrong-password',
        PASSWORD,
        'secret-token',
        'loom_session',
        'SecretUA-FAIL',
        '203.0.113.81',
      ]) {
        expect(warningOutput).not.toContain(secret)
      }
      expect(JSON.stringify(wrongBody)).not.toContain('SQLITE_IOERR')
      expect(await countLogs(fixture.db)).toBe(0)
    }, 20000)

    it('degrades runtime non-string trusted identity for logs without affecting login rate limits', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = makeApp(fixture.db, {
        clientIdentity: (() => 123) as unknown as (c: Context) => string | undefined,
      })
      const setup = await post(
        app,
        '/api/auth/setup',
        { setupToken: SETUP_TOKEN, password: PASSWORD },
        undefined,
        { 'user-agent': DESKTOP_CHROME_UA },
      )
      expect(setup.status).toBe(201)

      // 原认证限流仍按适配器给出的来源值分源：同一非字符串来源 5 次失败后锁定。
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const failure = await post(
          app,
          '/api/auth/login',
          { password: 'wrong-password' },
          undefined,
          { 'user-agent': DESKTOP_CHROME_UA },
        )
        expect(failure.status).toBe(401)
        expect(await failure.json()).toEqual({ error: 'invalid_credentials' })
      }
      const locked = await post(app, '/api/auth/login', { password: PASSWORD }, undefined, {
        'user-agent': DESKTOP_CHROME_UA,
      })
      expect(locked.status).toBe(429)
      expect(await locked.json()).toEqual({ error: 'locked_out' })

      // 另一个非字符串来源不受前一来源的锁影响，仍可正常登录。
      const otherApp = makeApp(fixture.db, {
        clientIdentity: (() => 456) as unknown as (c: Context) => string | undefined,
      })
      const otherLogin = await post(
        otherApp,
        '/api/auth/login',
        { password: PASSWORD },
        undefined,
        { 'user-agent': DESKTOP_CHROME_UA },
      )
      expect(otherLogin.status).toBe(200)

      const rows = await fixture.db.all<{
        module: string
        action: string
        result: string
        client_ip: string | null
      }>('SELECT module, action, result, client_ip FROM operation_log ORDER BY id')
      expect(rows).toHaveLength(7)
      expect(rows.map((row) => [row.action, row.result])).toEqual([
        ['setup', 'success'],
        ...Array.from({ length: 5 }, () => ['login', 'failure']),
        ['login', 'success'],
      ])
      for (const row of rows) {
        expect(row.module).toBe('auth')
        expect(row.client_ip).toBeNull()
      }
    }, 20000)
  })
}
