import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_SETTINGS_KEY,
  notificationSettingsSchema,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { SYSTEM_TIME_ZONE_INVALID_MESSAGE } from '@loom/contracts/system-settings'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { createApp } from '../../src/app.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  NOTIFICATION_SETTINGS_CORRUPTED_WARNING,
  readNotificationSettings,
} from '../../src/modules/notifications/service.js'
import {
  INITIAL_SYSTEM_TIME_ZONE_WRITE_FAILURE_WARNING,
  LEGACY_TIME_ZONE_CORRUPTED_WARNING,
  SYSTEM_TIME_ZONE_CORRUPTED_WARNING,
  SYSTEM_TIME_ZONE_KEY,
  SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING,
  createSystemSettingsService,
  readEffectiveTimeZone,
} from '../../src/modules/system-settings/service.js'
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
const NOW_MS = Date.parse('2026-12-28T10:00:00.000Z')
const NOW_ISO = new Date(NOW_MS).toISOString()
const PATH = '/api/system-settings'
const OTHER_SECRET_KEY = 'other.secret'
const OTHER_SECRET_VALUE = '"SECRET-OTHER-APP-SETTING"'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const iana = (name: string): EffectiveTimeZone => ({ kind: 'iana', name })
const fixed = (offsetMinutes: number): EffectiveTimeZone => ({
  kind: 'fixed-offset',
  offsetMinutes,
})
const UTC_ZONE = iana('UTC')

const createTestApp = (db: Database) =>
  createApp({
    db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: () => new Date(NOW_MS),
    operationLogCleanup: disabledCleanup,
    scheduleBackgroundTask: () => undefined,
  })

interface RequestOptions {
  cookie?: string
  body?: unknown
  headers?: Record<string, string>
}

const call = (
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  options: RequestOptions = {},
) =>
  app.request(path, {
    method,
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

const settingRow = async (db: Database, key: string) =>
  (
    await db.all<{ key: string; value: string; updated_at: string }>(
      'SELECT key, value, updated_at FROM app_settings WHERE key = ?',
      [key],
    )
  )[0] ?? null

const allSettingKeys = async (db: Database) =>
  (await db.all<{ key: string }>('SELECT key FROM app_settings ORDER BY key')).map((row) => row.key)

const countRows = async (db: Database, table: 'app_user' | 'auth_session'): Promise<number> =>
  (await db.all<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`))[0]?.count ?? 0

const seedSetting = (db: Database, key: string, raw: string) =>
  appSettings(db).set(key, raw, NOW_ISO)

const seedNotificationSettings = (db: Database, value: unknown) =>
  seedSetting(db, NOTIFICATION_SETTINGS_KEY, JSON.stringify(value))

const seedPendingNotification = async (db: Database): Promise<number> => {
  const [channel] = await db.all<{ id: number }>(
    `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
     VALUES ('webhook', '测试渠道', 'encrypted-config', 'hint', 1, ?, ?)
     RETURNING id`,
    [NOW_ISO, NOW_ISO],
  )
  if (!channel) throw new Error('channel not inserted')
  const [record] = await db.all<{ id: number }>(
    `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
     VALUES (?, 'operation', 'pending-before-save', '{"title":"Loom 关键操作","lines":["待发送"]}', 'pending', 0, ?, NULL, ?, ?, NULL)
     RETURNING id`,
    [channel.id, NOW_ISO, NOW_ISO, NOW_ISO],
  )
  if (!record) throw new Error('record not inserted')
  return record.id
}

const setupAdmin = async (
  app: ReturnType<typeof createApp>,
  body: Record<string, unknown> = {},
): Promise<string> => {
  const response = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
    ...body,
  })
  expect(response.status).toBe(201)
  return cookieOf(response)
}

const withFixture = async (
  createFixture: () => Promise<Fixture>,
  fn: (ctx: { db: Database }) => Promise<void>,
) => {
  const fixture = await createFixture()
  try {
    await applyFixtureMigrations(fixture.db)
    await fn({ db: fixture.db })
  } finally {
    await fixture.close()
  }
}

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} system settings API`, () => {
    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it(
      'requires authentication and same-origin protection for writes',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          for (const [method, body] of [
            ['GET', undefined],
            ['PUT', { timeZone: 'Asia/Shanghai' }],
          ] as const) {
            const response = await call(app, method, PATH, body === undefined ? {} : { body })
            expect(response.status, `${method} without session`).toBe(401)
            expect(await response.json()).toEqual({ error: 'unauthorized' })
          }

          const cookie = await setupAdmin(app)
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(JSON.stringify('UTC'))

          const evil = await call(app, 'PUT', PATH, {
            cookie,
            body: { timeZone: 'Asia/Shanghai' },
            headers: { origin: 'https://evil.example' },
          })
          expect(evil.status).toBe(403)
          expect(await evil.json()).toEqual({ error: 'origin_mismatch' })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(JSON.stringify('UTC'))

          const sameOrigin = await call(app, 'PUT', PATH, {
            cookie,
            body: { timeZone: 'Asia/Shanghai' },
            headers: { origin: 'http://localhost' },
          })
          expect(sameOrigin.status).toBe(200)
          expect(await sameOrigin.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )

          const getWithEvilOrigin = await call(app, 'GET', PATH, {
            cookie,
            headers: { origin: 'https://evil.example' },
          })
          expect(getWithEvilOrigin.status).toBe(200)
          expect(await getWithEvilOrigin.json()).toEqual({
            timeZone: iana('Asia/Shanghai'),
          })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'initializes the timezone from setup and falls back to UTC when missing',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const setup = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(setup.status).toBe(201)
          expect(await setup.json()).toEqual({ ok: true })
          const row = await settingRow(db, SYSTEM_TIME_ZONE_KEY)
          expect(row).toEqual({
            key: SYSTEM_TIME_ZONE_KEY,
            value: JSON.stringify('Asia/Shanghai'),
            updated_at: NOW_ISO,
          })
          const read = await call(app, 'GET', PATH, { cookie: cookieOf(setup) })
          expect(read.status).toBe(200)
          expect(await read.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
        })

        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const setup = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'US/Eastern',
          })
          expect(setup.status).toBe(201)
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('America/New_York'),
          )
          const read = await call(app, 'GET', PATH, { cookie: cookieOf(setup) })
          expect(await read.json()).toEqual({ timeZone: iana('America/New_York') })
        })

        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const setup = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
          })
          expect(setup.status).toBe(201)
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(JSON.stringify('UTC'))
          const read = await call(app, 'GET', PATH, { cookie: cookieOf(setup) })
          expect(await read.json()).toEqual({ timeZone: UTC_ZONE })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'falls back to UTC for invalid or abnormal setup timezone values without failing setup',
      async () => {
        const cases: readonly { label: string; timeZone: unknown }[] = [
          { label: 'null', timeZone: null },
          { label: 'number', timeZone: 480 },
          { label: 'object', timeZone: { kind: 'iana', name: 'UTC' } },
          { label: 'array', timeZone: ['Asia/Shanghai'] },
          { label: 'boolean', timeZone: true },
          { label: 'empty', timeZone: '' },
          { label: 'blank', timeZone: '   ' },
          { label: 'offset', timeZone: '+08:00' },
          { label: 'offset-name', timeZone: 'Etc/GMT+8' },
          { label: 'old-namespace', timeZone: 'SystemV/EST5' },
          { label: 'unknown', timeZone: 'Mars/Olympus' },
          { label: 'overlong', timeZone: `Asia/${'x'.repeat(80)}` },
        ]
        for (const item of cases) {
          await withFixture(createFixture, async ({ db }) => {
            const app = createTestApp(db)
            const response = await post(app, '/api/auth/setup', {
              setupToken: SETUP_TOKEN,
              password: PASSWORD,
              timeZone: item.timeZone,
            })
            expect(response.status, item.label).toBe(201)
            const text = await response.text()
            expect(text, item.label).toBe(JSON.stringify({ ok: true }))
            expect(text).not.toContain(PASSWORD)
            expect(text).not.toContain(SETUP_TOKEN)
            expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value, item.label).toBe(
              JSON.stringify('UTC'),
            )
            const read = await call(app, 'GET', PATH, { cookie: cookieOf(response) })
            expect(read.status, item.label).toBe(200)
            expect(await read.json(), item.label).toEqual({ timeZone: UTC_ZONE })
            expect(await countRows(db, 'app_user'), item.label).toBe(1)
          })
        }
      },
      slowTimeout.timeout,
    )

    it(
      'validates setup token and password before writing any timezone',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const wrongToken = await post(app, '/api/auth/setup', {
            setupToken: 'wrong-setup-token',
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(wrongToken.status).toBe(403)
          expect(await wrongToken.json()).toEqual({ error: 'invalid_setup_token' })
          expect(await allSettingKeys(db)).toEqual([])
          expect(await countRows(db, 'app_user')).toBe(0)

          const missingToken = await post(app, '/api/auth/setup', {
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(missingToken.status).toBe(403)
          expect(await missingToken.json()).toEqual({ error: 'invalid_setup_token' })
          expect(await allSettingKeys(db)).toEqual([])

          const badPassword = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: 'short',
            timeZone: 'Asia/Shanghai',
          })
          expect(badPassword.status).toBe(400)
          expect(await badPassword.json()).toEqual({ error: 'invalid_input' })
          expect(await allSettingKeys(db)).toEqual([])
          expect(await countRows(db, 'app_user')).toBe(0)

          const unconfigured = createApp({
            db,
            secureCookies: false,
            passwordIterations: 1000,
            now: () => new Date(NOW_MS),
            operationLogCleanup: disabledCleanup,
            scheduleBackgroundTask: () => undefined,
          })
          const rejected = await post(unconfigured, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(rejected.status).toBe(503)
          expect(await rejected.json()).toEqual({ error: 'setup_token_unconfigured' })
          expect(await allSettingKeys(db)).toEqual([])
          expect(await countRows(db, 'app_user')).toBe(0)
        })
      },
      slowTimeout.timeout,
    )

    it(
      'does not overwrite an existing global key or write timezone on duplicate setup and logins',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          await seedSetting(db, SYSTEM_TIME_ZONE_KEY, JSON.stringify('Asia/Tokyo'))
          await seedSetting(db, OTHER_SECRET_KEY, OTHER_SECRET_VALUE)
          const app = createTestApp(db)
          const response = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'America/New_York',
          })
          expect(response.status).toBe(201)
          const text = await response.text()
          expect(text).toBe(JSON.stringify({ ok: true }))
          expect(text).not.toContain('SECRET-OTHER-APP-SETTING')
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Tokyo'),
          )
          expect((await settingRow(db, OTHER_SECRET_KEY))?.value).toBe(OTHER_SECRET_VALUE)
          const read = await call(app, 'GET', PATH, { cookie: cookieOf(response) })
          expect(await read.json()).toEqual({ timeZone: iana('Asia/Tokyo') })
        })

        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Shanghai' })
          const duplicate = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: 'another-password-123',
            timeZone: 'America/New_York',
          })
          expect(duplicate.status).toBe(409)
          expect(await duplicate.json()).toEqual({ error: 'already_setup' })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )

          const login = await post(app, '/api/auth/login', {
            password: PASSWORD,
            timeZone: 'Europe/Paris',
          })
          expect(login.status).toBe(200)
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )

          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const loginWithoutKey = await post(app, '/api/auth/login', {
            password: PASSWORD,
            timeZone: 'Europe/Paris',
          })
          expect(loginWithoutKey.status).toBe(200)
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await allSettingKeys(db)).toEqual([])

          const read = await call(app, 'GET', PATH, { cookie })
          expect(await read.json()).toEqual({ timeZone: UTC_ZONE })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps setup succeeding and warns safely when the initial timezone write fails',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const wrapped: Database = {
            run(sql, parameters) {
              return db.run(sql, parameters)
            },
            all(sql, parameters) {
              if (sql.includes('INSERT INTO app_settings')) {
                return Promise.reject(new Error('SECRET-TIMEZONE-WRITE-FAILURE'))
              }
              return db.all(sql, parameters)
            },
          }
          const app = createTestApp(wrapped)
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          const response = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(response.status).toBe(201)
          const text = await response.text()
          expect(text).toBe(JSON.stringify({ ok: true }))
          expect(text).not.toContain('SECRET-TIMEZONE-WRITE-FAILURE')
          expect(text).not.toContain(PASSWORD)
          expect(text).not.toContain(SETUP_TOKEN)
          expect(warn).toHaveBeenCalledWith(INITIAL_SYSTEM_TIME_ZONE_WRITE_FAILURE_WARNING)
          const warnings = warn.mock.calls.flat().join(' ')
          expect(warnings).not.toContain('SECRET-TIMEZONE-WRITE-FAILURE')
          expect(warnings).not.toContain(PASSWORD)
          expect(warnings).not.toContain(SETUP_TOKEN)
          expect(await allSettingKeys(db)).toEqual([])
          expect(await countRows(db, 'app_user')).toBe(1)
          expect(await countRows(db, 'auth_session')).toBe(1)

          const cookie = cookieOf(response)
          const domains = await call(app, 'GET', '/api/domains', { cookie })
          expect(domains.status).toBe(200)
          const read = await call(app, 'GET', PATH, { cookie })
          expect(read.status).toBe(200)
          expect(await read.json()).toEqual({ timeZone: UTC_ZONE })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'does not overwrite a concurrent explicit timezone write during setup',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const service = createSystemSettingsService(db, { now: () => new Date(NOW_MS) })
          let injected = false
          let explicitResult: Awaited<ReturnType<typeof service.updateSettings>> | undefined
          const wrapped: Database = {
            run(sql, parameters) {
              return db.run(sql, parameters)
            },
            async all(sql, parameters) {
              if (
                !injected &&
                sql.includes('INSERT INTO app_settings') &&
                parameters?.[0] === SYSTEM_TIME_ZONE_KEY
              ) {
                injected = true
                explicitResult = await service.updateSettings({ timeZone: 'Europe/Paris' })
              }
              return db.all(sql, parameters)
            },
          }
          const app = createTestApp(wrapped)
          const response = await post(app, '/api/auth/setup', {
            setupToken: SETUP_TOKEN,
            password: PASSWORD,
            timeZone: 'Asia/Shanghai',
          })
          expect(response.status).toBe(201)
          expect(injected).toBe(true)
          expect(explicitResult).toEqual({ ok: true, value: { timeZone: iana('Europe/Paris') } })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Europe/Paris'),
          )
          const read = await call(app, 'GET', PATH, { cookie: cookieOf(response) })
          expect(await read.json()).toEqual({ timeZone: iana('Europe/Paris') })
          expect(await countRows(db, 'app_user')).toBe(1)
        })
      },
      slowTimeout.timeout,
    )

    it(
      'normalizes valid PUT inputs, persists canonical names and leaves other settings untouched',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await seedSetting(db, OTHER_SECRET_KEY, OTHER_SECRET_VALUE)
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            tzOffset: 480,
            siteUrl: 'https://secret-notification.example',
          })
          const otherRowsBefore = await db.all<{ key: string; value: string; updated_at: string }>(
            'SELECT key, value, updated_at FROM app_settings WHERE key != ? ORDER BY key',
            [SYSTEM_TIME_ZONE_KEY],
          )
          const keysBefore = await allSettingKeys(db)

          const cases: readonly (readonly [string, string])[] = [
            ['Asia/Shanghai', 'Asia/Shanghai'],
            ['  asia/shanghai  ', 'Asia/Shanghai'],
            ['US/Eastern', 'America/New_York'],
            ['UTC', 'UTC'],
            ['Etc/UTC', 'UTC'],
            ['GMT', 'UTC'],
            ['Pacific/Auckland', 'Pacific/Auckland'],
          ]
          for (const [input, expected] of cases) {
            const response = await call(app, 'PUT', PATH, {
              cookie,
              body: { timeZone: input },
            })
            expect(response.status, input).toBe(200)
            const text = await response.text()
            expect(text, input).not.toContain('SECRET-OTHER-APP-SETTING')
            expect(text).not.toContain('secret-notification.example')
            const body = JSON.parse(text) as Record<string, unknown>
            expect(body, input).toEqual({ timeZone: iana(expected) })
            expect(Object.keys(body)).toEqual(['timeZone'])
            const row = await settingRow(db, SYSTEM_TIME_ZONE_KEY)
            expect(row, input).toEqual({
              key: SYSTEM_TIME_ZONE_KEY,
              value: JSON.stringify(expected),
              updated_at: NOW_ISO,
            })
            const read = await call(app, 'GET', PATH, { cookie })
            expect(read.status, input).toBe(200)
            expect(await read.json(), input).toEqual({ timeZone: iana(expected) })
            expect(
              await db.all<{ key: string; value: string; updated_at: string }>(
                'SELECT key, value, updated_at FROM app_settings WHERE key != ? ORDER BY key',
                [SYSTEM_TIME_ZONE_KEY],
              ),
              input,
            ).toEqual(otherRowsBefore)
            expect(await allSettingKeys(db), input).toEqual(keysBefore)
          }
        })
      },
      slowTimeout.timeout,
    )

    it(
      'rejects invalid PUT bodies with 400 details and never overwrites or creates a key',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Tokyo' })
          await seedSetting(db, OTHER_SECRET_KEY, OTHER_SECRET_VALUE)
          const invalidCases: readonly { label: string; body: unknown; path?: string }[] = [
            { label: 'null body', body: null },
            { label: 'array body', body: [] },
            { label: 'string body', body: 'Asia/Shanghai' },
            { label: 'number body', body: 42 },
            { label: 'missing field', body: {}, path: 'timeZone' },
            { label: 'null field', body: { timeZone: null }, path: 'timeZone' },
            { label: 'number field', body: { timeZone: 480 }, path: 'timeZone' },
            {
              label: 'object field',
              body: { timeZone: { kind: 'iana', name: 'UTC' } },
              path: 'timeZone',
            },
            { label: 'array field', body: { timeZone: ['UTC'] }, path: 'timeZone' },
            { label: 'boolean field', body: { timeZone: true }, path: 'timeZone' },
            { label: 'empty', body: { timeZone: '' }, path: 'timeZone' },
            { label: 'blank', body: { timeZone: '   ' }, path: 'timeZone' },
            { label: 'positive offset', body: { timeZone: '+08:00' }, path: 'timeZone' },
            { label: 'negative offset', body: { timeZone: '-05:30' }, path: 'timeZone' },
            { label: 'utc offset', body: { timeZone: 'UTC+8' }, path: 'timeZone' },
            { label: 'gmt offset', body: { timeZone: 'GMT-5' }, path: 'timeZone' },
            { label: 'etc gmt', body: { timeZone: 'Etc/GMT+8' }, path: 'timeZone' },
            { label: 'abbreviation', body: { timeZone: 'EST' }, path: 'timeZone' },
            { label: 'systemv', body: { timeZone: 'SystemV/EST5' }, path: 'timeZone' },
            { label: 'systemv lower', body: { timeZone: 'systemv/est5' }, path: 'timeZone' },
            {
              label: 'posix namespace',
              body: { timeZone: 'posix/America/New_York' },
              path: 'timeZone',
            },
            {
              label: 'right namespace',
              body: { timeZone: 'right/America/New_York' },
              path: 'timeZone',
            },
            { label: 'unknown region', body: { timeZone: 'Mars/Olympus' }, path: 'timeZone' },
            {
              label: 'unknown city',
              body: { timeZone: 'America/Not_A_City' },
              path: 'timeZone',
            },
            {
              label: 'path traversal',
              body: { timeZone: 'America/../Shanghai' },
              path: 'timeZone',
            },
            {
              label: 'inner space',
              body: { timeZone: 'America/New York' },
              path: 'timeZone',
            },
            { label: 'overlong', body: { timeZone: 'A'.repeat(65) }, path: 'timeZone' },
            {
              label: 'overlong path',
              body: { timeZone: `Asia/${'x'.repeat(80)}` },
              path: 'timeZone',
            },
            {
              label: 'extra key',
              body: { timeZone: 'Asia/Shanghai', extra: true },
            },
            {
              label: 'extra enabled key',
              body: { timeZone: 'Asia/Shanghai', enabled: true },
            },
          ]

          for (const item of invalidCases) {
            const response = await call(app, 'PUT', PATH, { cookie, body: item.body })
            expect(response.status, item.label).toBe(400)
            const raw = await response.text()
            expect(raw, item.label).not.toContain('SECRET-OTHER-APP-SETTING')
            const body = JSON.parse(raw) as {
              error: string
              details?: { path: string; message: string }[]
            }
            expect(body.error, item.label).toBe('invalid_request')
            expect(body.details?.length ?? 0, item.label).toBeGreaterThan(0)
            if (item.path !== undefined) {
              expect(body.details, item.label).toContainEqual(
                expect.objectContaining({ path: item.path }),
              )
            }
            expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value, item.label).toBe(
              JSON.stringify('Asia/Tokyo'),
            )
            expect((await settingRow(db, OTHER_SECRET_KEY))?.value, item.label).toBe(
              OTHER_SECRET_VALUE,
            )
          }
          const read = await call(app, 'GET', PATH, { cookie })
          expect(await read.json()).toEqual({ timeZone: iana('Asia/Tokyo') })

          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          for (const item of invalidCases) {
            const response = await call(app, 'PUT', PATH, { cookie, body: item.body })
            expect(response.status, item.label).toBe(400)
            expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY), item.label).toBeNull()
            expect(await allSettingKeys(db), item.label).toEqual([OTHER_SECRET_KEY])
          }
          const readWithoutKey = await call(app, 'GET', PATH, { cookie })
          expect(await readWithoutKey.json()).toEqual({ timeZone: UTC_ZONE })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'reads legacy notification offsets as fixed minutes without writing and maps no legacy value to UTC',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])

          for (const offset of [480, -300, 0, 840, -840, 330]) {
            await seedNotificationSettings(db, {
              ...DEFAULT_NOTIFICATION_SETTINGS,
              enabled: true,
              tzOffset: offset,
            })
            const rawBefore = (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value
            const response = await call(app, 'GET', PATH, { cookie })
            expect(response.status, String(offset)).toBe(200)
            expect(await response.json(), String(offset)).toEqual({
              timeZone: fixed(offset),
            })
            expect(await readEffectiveTimeZone(db), String(offset)).toEqual({
              ok: true,
              value: fixed(offset),
            })
            expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY), String(offset)).toBeNull()
            expect(await allSettingKeys(db), String(offset)).toEqual([NOTIFICATION_SETTINGS_KEY])
            expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value).toBe(rawBefore)
          }

          await seedSetting(
            db,
            NOTIFICATION_SETTINGS_KEY,
            JSON.stringify(DEFAULT_NOTIFICATION_SETTINGS).replace('"tzOffset":0', '"tzOffset":-0'),
          )
          const negZero = await call(app, 'GET', PATH, { cookie })
          expect(negZero.status).toBe(200)
          expect(await negZero.json()).toEqual({ timeZone: fixed(0) })

          await db.run('DELETE FROM app_settings WHERE key = ?', [NOTIFICATION_SETTINGS_KEY])
          const empty = await call(app, 'GET', PATH, { cookie })
          expect(empty.status).toBe(200)
          expect(await empty.json()).toEqual({ timeZone: UTC_ZONE })
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await allSettingKeys(db)).toEqual([])

          await seedSetting(db, NOTIFICATION_SETTINGS_KEY, JSON.stringify({ enabled: true }))
          const withoutOffset = await call(app, 'GET', PATH, { cookie })
          expect(withoutOffset.status).toBe(200)
          expect(await withoutOffset.json()).toEqual({ timeZone: UTC_ZONE })
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })
          expect(await allSettingKeys(db)).toEqual([NOTIFICATION_SETTINGS_KEY])
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
        })
      },
      slowTimeout.timeout,
    )

    it(
      'reports corrupted legacy time zones safely and lets an explicit PUT override them',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const corrupted: readonly string[] = [
            'null',
            '[]',
            '42',
            '"not-an-object"',
            JSON.stringify({ tzOffset: 999, secret: 'SECRET-LEGACY-VALUE' }),
            JSON.stringify({ tzOffset: 1.5 }),
            JSON.stringify({ tzOffset: '480' }),
            JSON.stringify({ tzOffset: null }),
            JSON.stringify({ tzOffset: true }),
          ]
          for (const raw of corrupted) {
            await seedSetting(db, NOTIFICATION_SETTINGS_KEY, raw)
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const response = await call(app, 'GET', PATH, { cookie })
            expect(response.status, raw).toBe(500)
            const text = await response.text()
            expect(JSON.parse(text), raw).toEqual({ error: 'system_timezone_corrupted' })
            expect(text, raw).not.toContain('SECRET-LEGACY-VALUE')
            expect(text, raw).not.toContain('tzOffset')
            expect(warn, raw).toHaveBeenCalledWith(LEGACY_TIME_ZONE_CORRUPTED_WARNING)
            const warnings = warn.mock.calls.flat().join(' ')
            expect(warnings, raw).not.toContain('SECRET-LEGACY-VALUE')
            expect(warnings, raw).not.toContain('999')
            expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value, raw).toBe(raw)
            expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY), raw).toBeNull()
            expect(await readEffectiveTimeZone(db), raw).toEqual({
              ok: false,
              error: 'system_timezone_corrupted',
            })
            warn.mockRestore()
          }

          const repaired = await call(app, 'PUT', PATH, {
            cookie,
            body: { timeZone: 'Asia/Shanghai' },
          })
          expect(repaired.status).toBe(200)
          expect(await repaired.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          const read = await call(app, 'GET', PATH, { cookie })
          expect(read.status).toBe(200)
          expect(await read.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
          expect(warn).not.toHaveBeenCalled()
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )
        })
      },
      slowTimeout.timeout,
    )

    it(
      'uses only the saved legacy tzOffset when other notification fields are invalid',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const brokenOffsetRaw = JSON.stringify({
            enabled: true,
            tzOffset: 480,
            reminderTime: '99:99',
            secret: 'SECRET-BROKEN-REMINDER',
          })
          await seedSetting(db, NOTIFICATION_SETTINGS_KEY, brokenOffsetRaw)
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

          const systemWithBrokenOffset = await call(app, 'GET', PATH, { cookie })
          expect(systemWithBrokenOffset.status).toBe(200)
          expect(await systemWithBrokenOffset.json()).toEqual({ timeZone: fixed(480) })
          expect(warn).not.toHaveBeenCalled()
          expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value).toBe(brokenOffsetRaw)
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: fixed(480) })

          // 通知模块自身仍按完整契约校验已存设置，不因时区兼容读取而放松。
          warn.mockClear()
          const corruptNotificationSettings = await call(app, 'GET', '/api/notification-settings', {
            cookie,
          })
          expect(corruptNotificationSettings.status).toBe(500)
          expect(warn).toHaveBeenCalledWith(NOTIFICATION_SETTINGS_CORRUPTED_WARNING)
          expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-BROKEN-REMINDER')
          errorSpy.mockRestore()
          warn.mockClear()

          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({ enabled: true, tzOffset: 480 })
          const stored = JSON.parse(
            (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null',
          ) as Record<string, unknown>
          expect(stored.tzOffset).toBe(480)
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await (await call(app, 'GET', PATH, { cookie })).json()).toEqual({
            timeZone: fixed(480),
          })
          expect(
            await (await call(app, 'GET', '/api/notification-settings', { cookie })).json(),
          ).toMatchObject({ enabled: true, tzOffset: 480 })

          // 非时区字段损坏但没有自身 tzOffset：时区按缺失处理为 IANA UTC。
          const brokenWithoutOffsetRaw = JSON.stringify({
            enabled: 'yes',
            categories: 3,
            secret: 'SECRET-BROKEN-NO-OFFSET',
          })
          await seedSetting(db, NOTIFICATION_SETTINGS_KEY, brokenWithoutOffsetRaw)
          expect(await (await call(app, 'GET', PATH, { cookie })).json()).toEqual({
            timeZone: UTC_ZONE,
          })
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()

          const savedWithoutOffset = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(savedWithoutOffset.status).toBe(200)
          expect(await savedWithoutOffset.json()).toMatchObject({ enabled: true, tzOffset: 0 })
          const storedWithoutOffset = JSON.parse(
            (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null',
          ) as Record<string, unknown>
          expect(storedWithoutOffset).not.toHaveProperty('tzOffset')
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await (await call(app, 'GET', PATH, { cookie })).json()).toEqual({
            timeZone: UTC_ZONE,
          })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'fails notification saves when a legacy timezone cannot be determined, then allows repair',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const pendingRecordId = await seedPendingNotification(db)
          const invalidLegacyRaws = [
            'null',
            '[]',
            '42',
            '"not-an-object"',
            JSON.stringify({ tzOffset: 999, secret: 'SECRET-BAD-LEGACY' }),
            JSON.stringify({ tzOffset: 1.5 }),
            JSON.stringify({ tzOffset: '480' }),
            JSON.stringify({ tzOffset: null }),
            JSON.stringify({ tzOffset: true }),
          ]
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          let lastRaw = ''
          for (const raw of invalidLegacyRaws) {
            lastRaw = raw
            await seedSetting(db, NOTIFICATION_SETTINGS_KEY, raw)
            warn.mockClear()
            const response = await call(app, 'PUT', '/api/notification-settings', {
              cookie,
              body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false, tzOffset: -300 },
            })
            expect(response.status, raw).toBe(500)
            const text = await response.text()
            expect(JSON.parse(text), raw).toEqual({ error: 'system_timezone_corrupted' })
            expect(text, raw).not.toContain('SECRET-BAD-LEGACY')
            expect(warn, raw).toHaveBeenCalledWith(LEGACY_TIME_ZONE_CORRUPTED_WARNING)
            const warnings = warn.mock.calls.flat().join(' ')
            expect(warnings, raw).not.toContain('SECRET-BAD-LEGACY')
            expect(warnings, raw).not.toContain('999')
            expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value, raw).toBe(raw)
            expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY), raw).toBeNull()
            const record = (
              await db.all<{ status: string; updated_at: string }>(
                'SELECT status, updated_at FROM notification_records WHERE id = ?',
                [pendingRecordId],
              )
            )[0]
            expect(record, raw).toEqual({ status: 'pending', updated_at: NOW_ISO })
          }

          // 显式系统时区 PUT 仍可独立覆盖损坏旧值，之后通知保存可覆盖坏旧行且不改全局键。
          warn.mockClear()
          const repaired = await call(app, 'PUT', PATH, {
            cookie,
            body: { timeZone: 'Asia/Shanghai' },
          })
          expect(repaired.status).toBe(200)
          expect(await repaired.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )
          expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value).toBe(lastRaw)
          const retried = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(retried.status).toBe(200)
          expect(await retried.json()).toMatchObject({ enabled: true, tzOffset: -300 })
          expect(
            JSON.parse((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'),
          ).toMatchObject({ enabled: true, tzOffset: -300 })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )
          expect(await (await call(app, 'GET', PATH, { cookie })).json()).toEqual({
            timeZone: iana('Asia/Shanghai'),
          })
          expect(warn).not.toHaveBeenCalled()
        })
      },
      slowTimeout.timeout,
    )

    it(
      'reports corrupted global values safely and repairs them only with an explicit valid PUT',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            tzOffset: 480,
          })
          const corruptedRaws: readonly string[] = [
            JSON.stringify('Mars/SECRET-GLOBAL-VALUE'),
            JSON.stringify('Etc/GMT+8'),
            JSON.stringify('+08:00'),
            '480',
            JSON.stringify({ kind: 'iana', name: 'Asia/Shanghai' }),
            'null',
            JSON.stringify('   '),
          ]
          for (const raw of corruptedRaws) {
            await seedSetting(db, SYSTEM_TIME_ZONE_KEY, raw)
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const response = await call(app, 'GET', PATH, { cookie })
            expect(response.status, raw).toBe(500)
            const text = await response.text()
            expect(JSON.parse(text), raw).toEqual({ error: 'system_timezone_corrupted' })
            expect(text, raw).not.toContain('SECRET-GLOBAL-VALUE')
            expect(warn, raw).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_CORRUPTED_WARNING)
            expect(warn.mock.calls.flat().join(' '), raw).not.toContain('SECRET-GLOBAL-VALUE')
            expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value, raw).toBe(raw)

            const invalidPut = await call(app, 'PUT', PATH, {
              cookie,
              body: { timeZone: '+08:00' },
            })
            expect(invalidPut.status, raw).toBe(400)
            expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value, raw).toBe(raw)

            warn.mockClear()
            const validPut = await call(app, 'PUT', PATH, {
              cookie,
              body: { timeZone: 'Europe/Berlin' },
            })
            expect(validPut.status, raw).toBe(200)
            expect(await validPut.json(), raw).toEqual({
              timeZone: iana('Europe/Berlin'),
            })
            expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value, raw).toBe(
              JSON.stringify('Europe/Berlin'),
            )
            const read = await call(app, 'GET', PATH, { cookie })
            expect(read.status, raw).toBe(200)
            expect(await read.json(), raw).toEqual({ timeZone: iana('Europe/Berlin') })
            expect(warn, raw).not.toHaveBeenCalled()
            warn.mockRestore()
          }
        })
      },
      slowTimeout.timeout,
    )

    it(
      'does not consult legacy notification settings when the global key exists',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Shanghai' })
          await seedSetting(db, NOTIFICATION_SETTINGS_KEY, 'null')
          let forbiddenReads = 0
          const wrapped: Database = {
            run(sql, parameters) {
              return db.run(sql, parameters)
            },
            all(sql, parameters) {
              if (parameters?.includes(NOTIFICATION_SETTINGS_KEY)) {
                forbiddenReads += 1
                return Promise.reject(new Error('SECRET-LEGACY-READ'))
              }
              return db.all(sql, parameters)
            },
          }
          vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          const guarded = createTestApp(wrapped)
          const response = await call(guarded, 'GET', PATH, { cookie })
          expect(response.status).toBe(200)
          expect(await response.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
          expect(await readEffectiveTimeZone(wrapped)).toEqual({
            ok: true,
            value: iana('Asia/Shanghai'),
          })
          const notificationSave = await call(guarded, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(notificationSave.status).toBe(200)
          expect(await notificationSave.json()).toMatchObject({ enabled: true, tzOffset: -300 })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )
          expect(
            JSON.parse((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'),
          ).toMatchObject({ enabled: true, tzOffset: -300 })
          expect(forbiddenReads).toBe(0)
          expect(console.warn).not.toHaveBeenCalled()
        })
      },
      slowTimeout.timeout,
    )

    it(
      'reports read, legacy read and write storage failures without leaking details',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          let failRead = false
          let failLegacyRead = false
          let failWrite = false
          const wrapped: Database = {
            run(sql, parameters) {
              if (failWrite && sql.includes('app_settings')) {
                return Promise.reject(new Error('SECRET-WRITE-FAILURE'))
              }
              return db.run(sql, parameters)
            },
            all(sql, parameters) {
              if (failRead && sql.includes('FROM app_settings')) {
                return Promise.reject(new Error('SECRET-READ-FAILURE'))
              }
              if (
                failLegacyRead &&
                sql.includes('FROM app_settings') &&
                parameters?.includes(NOTIFICATION_SETTINGS_KEY)
              ) {
                return Promise.reject(new Error('SECRET-LEGACY-READ-FAILURE'))
              }
              return db.all(sql, parameters)
            },
          }
          const app = createTestApp(wrapped)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Tokyo' })
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

          failWrite = true
          const failedWrite = await call(app, 'PUT', PATH, {
            cookie,
            body: { timeZone: 'Asia/Shanghai' },
          })
          expect(failedWrite.status).toBe(500)
          const failedWriteText = await failedWrite.text()
          expect(JSON.parse(failedWriteText)).toEqual({ error: 'system_timezone_unavailable' })
          expect(failedWriteText).not.toContain('SECRET-WRITE-FAILURE')
          expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
          expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-WRITE-FAILURE')
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Tokyo'),
          )
          failWrite = false

          warn.mockClear()
          failRead = true
          const failedRead = await call(app, 'GET', PATH, { cookie })
          expect(failedRead.status).toBe(500)
          const failedReadText = await failedRead.text()
          expect(JSON.parse(failedReadText)).toEqual({ error: 'system_timezone_unavailable' })
          expect(failedReadText).not.toContain('SECRET-READ-FAILURE')
          expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
          expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-READ-FAILURE')
          expect(await readEffectiveTimeZone(wrapped)).toEqual({
            ok: false,
            error: 'system_timezone_unavailable',
          })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Tokyo'),
          )
          failRead = false

          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            tzOffset: -300,
          })
          warn.mockClear()
          failLegacyRead = true
          const failedLegacy = await call(app, 'GET', PATH, { cookie })
          expect(failedLegacy.status).toBe(500)
          const failedLegacyText = await failedLegacy.text()
          expect(JSON.parse(failedLegacyText)).toEqual({ error: 'system_timezone_unavailable' })
          expect(failedLegacyText).not.toContain('SECRET-LEGACY-READ-FAILURE')
          expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
          expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-LEGACY-READ-FAILURE')
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value).toBe(
            JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, tzOffset: -300 }),
          )
          failLegacyRead = false
          const legacyRead = await call(app, 'GET', PATH, { cookie })
          expect(legacyRead.status).toBe(200)
          expect(await legacyRead.json()).toEqual({ timeZone: fixed(-300) })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'returns structured errors from notification saves when timezone policy reads fail',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          let failGlobalRead = false
          let failLegacyRead = false
          const wrapped: Database = {
            run(sql, parameters) {
              return db.run(sql, parameters)
            },
            all(sql, parameters) {
              if (failGlobalRead && sql.includes('FROM app_settings')) {
                return Promise.reject(new Error('SECRET-POLICY-GLOBAL-READ-FAILURE'))
              }
              if (
                failLegacyRead &&
                sql.includes('FROM app_settings') &&
                parameters?.includes(NOTIFICATION_SETTINGS_KEY)
              ) {
                return Promise.reject(new Error('SECRET-POLICY-LEGACY-READ-FAILURE'))
              }
              return db.all(sql, parameters)
            },
          }
          const app = createTestApp(wrapped)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const legacyRaw = JSON.stringify({
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            tzOffset: 480,
          })
          await seedSetting(db, NOTIFICATION_SETTINGS_KEY, legacyRaw)
          const pendingRecordId = await seedPendingNotification(db)
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
          const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
          const body = { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false, tzOffset: -300 }

          for (const failure of ['global', 'legacy'] as const) {
            failGlobalRead = failure === 'global'
            failLegacyRead = failure === 'legacy'
            warn.mockClear()
            const response = await call(app, 'PUT', '/api/notification-settings', {
              cookie,
              body,
            })
            expect(response.status, failure).toBe(500)
            const text = await response.text()
            expect(JSON.parse(text), failure).toEqual({ error: 'system_timezone_unavailable' })
            expect(text, failure).not.toContain('SECRET-POLICY-')
            expect(warn, failure).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
            const warnings = warn.mock.calls.flat().join(' ')
            expect(warnings, failure).not.toContain('SECRET-POLICY-')
            expect((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value, failure).toBe(
              legacyRaw,
            )
            expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY), failure).toBeNull()
            expect(await allSettingKeys(db), failure).toEqual([NOTIFICATION_SETTINGS_KEY])
            const record = (
              await db.all<{ status: string; updated_at: string }>(
                'SELECT status, updated_at FROM notification_records WHERE id = ?',
                [pendingRecordId],
              )
            )[0]
            expect(record, failure).toEqual({ status: 'pending', updated_at: NOW_ISO })
          }
          failGlobalRead = false
          failLegacyRead = false
          errorSpy.mockRestore()

          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({ enabled: true, tzOffset: 480 })
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps notification saves from drifting the effective timezone on legacy and upgraded databases',
      async () => {
        // 旧库已有非零偏移：保存通知设置不得改掉生效时区和旧扫描读取的偏移。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            tzOffset: 480,
          })
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({ tzOffset: 480, enabled: true })
          const stored = JSON.parse(
            (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null',
          ) as Record<string, unknown>
          expect(stored.tzOffset).toBe(480)
          expect(notificationSettingsSchema.parse(stored).tzOffset).toBe(480)
          expect((await readNotificationSettings(db)).tzOffset).toBe(480)
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          const system = await call(app, 'GET', PATH, { cookie })
          expect(await system.json()).toEqual({ timeZone: fixed(480) })
        })

        // 旧库已显式保存 0 偏移：同样保留 0，不被浏览器的新偏移覆盖。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            tzOffset: 0,
          })
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: 720 },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({ tzOffset: 0 })
          expect((await readNotificationSettings(db)).tzOffset).toBe(0)
          const system = await call(app, 'GET', PATH, { cookie })
          expect(await system.json()).toEqual({ timeZone: fixed(0) })
        })

        // 旧库没有旧偏移：浏览器保存非零偏移也不能把生效时区改为该偏移。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const first = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: 480 },
          })
          expect(first.status).toBe(200)
          expect(await first.json()).toMatchObject({ tzOffset: 0, enabled: true })
          const storedRaw = (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'
          expect(JSON.parse(storedRaw)).not.toHaveProperty('tzOffset')
          const storedRead = await call(app, 'GET', '/api/notification-settings', { cookie })
          expect(storedRead.status).toBe(200)
          expect(await storedRead.json()).toMatchObject({ tzOffset: 0, enabled: true })
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          const system = await call(app, 'GET', PATH, { cookie })
          expect(await system.json()).toEqual({ timeZone: UTC_ZONE })

          const second = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false, tzOffset: -300 },
          })
          expect(second.status).toBe(200)
          expect(
            JSON.parse((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'),
          ).not.toHaveProperty('tzOffset')
          expect(await (await call(app, 'GET', PATH, { cookie })).json()).toEqual({
            timeZone: UTC_ZONE,
          })
        })

        // 全局键存在时：通知设置按原样读写 tzOffset，且不影响系统时区。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Shanghai' })
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            tzOffset: 480,
          })
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, tzOffset: -300 },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({ tzOffset: -300 })
          expect(
            JSON.parse((await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'),
          ).toMatchObject({ tzOffset: -300 })
          expect((await readNotificationSettings(db)).tzOffset).toBe(-300)
          const system = await call(app, 'GET', PATH, { cookie })
          expect(await system.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'saves web notification settings without tzOffset while preserving reminder time and effective timezone',
      async () => {
        // 已有全局时区：新前端只改分类与站点地址，提醒时间与系统时区不变。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app, { timeZone: 'Asia/Shanghai' })
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            reminderTime: '08:30',
            tzOffset: 480,
            siteUrl: 'https://old.example',
          })
          const categories = { auth: true, domains: false, sites: true, accounts: true }
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: {
              enabled: true,
              reminderTime: '08:30',
              categories,
              siteUrl: 'https://new.example',
            },
          })
          expect(saved.status).toBe(200)
          const body = (await saved.json()) as NotificationSettings
          expect(body).toMatchObject({
            enabled: true,
            reminderTime: '08:30',
            categories,
            siteUrl: 'https://new.example',
          })
          const stored = JSON.parse(
            (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null',
          ) as NotificationSettings
          expect(stored).toMatchObject({
            reminderTime: '08:30',
            categories,
            siteUrl: 'https://new.example',
          })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Asia/Shanghai'),
          )
          expect(await readEffectiveTimeZone(db)).toEqual({
            ok: true,
            value: iana('Asia/Shanghai'),
          })
          const system = await call(app, 'GET', PATH, { cookie })
          expect(await system.json()).toEqual({ timeZone: iana('Asia/Shanghai') })
        })

        // 旧库已有真实偏移：新前端不发送 tzOffset，仍保留旧偏移而不漂移成 UTC 或浏览器值。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            enabled: true,
            reminderTime: '08:30',
            tzOffset: 480,
            siteUrl: 'https://old.example',
          })
          const categories = { auth: true, domains: true, sites: false, accounts: true }
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: {
              enabled: true,
              reminderTime: '08:30',
              categories,
              siteUrl: 'https://new.example',
            },
          })
          expect(saved.status).toBe(200)
          const body = (await saved.json()) as NotificationSettings
          expect(body).toMatchObject({
            reminderTime: '08:30',
            tzOffset: 480,
            categories,
            siteUrl: 'https://new.example',
          })
          const stored = JSON.parse(
            (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null',
          ) as NotificationSettings
          expect(stored.tzOffset).toBe(480)
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await readEffectiveTimeZone(db)).toEqual({
            ok: true,
            value: fixed(480),
          })
        })

        // 旧库原本没有偏移：新前端与旧客户端都不能让它悄悄变成固定 0 或浏览器偏移。
        await withFixture(createFixture, async ({ db }) => {
          const app = createTestApp(db)
          const cookie = await setupAdmin(app)
          await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
          const categories = { auth: true, domains: true, sites: true, accounts: false }
          const saved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: {
              enabled: true,
              reminderTime: '08:30',
              categories,
              siteUrl: 'https://new.example',
            },
          })
          expect(saved.status).toBe(200)
          expect(await saved.json()).toMatchObject({
            reminderTime: '08:30',
            tzOffset: 0,
            categories,
            siteUrl: 'https://new.example',
          })
          const storedRaw = (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'
          expect(JSON.parse(storedRaw)).not.toHaveProperty('tzOffset')
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })

          const legacySaved = await call(app, 'PUT', '/api/notification-settings', {
            cookie,
            body: {
              ...DEFAULT_NOTIFICATION_SETTINGS,
              enabled: true,
              reminderTime: '07:15',
              tzOffset: -300,
              categories,
              siteUrl: 'https://legacy.example',
            },
          })
          expect(legacySaved.status).toBe(200)
          expect(await legacySaved.json()).toMatchObject({
            reminderTime: '07:15',
            tzOffset: 0,
            categories,
            siteUrl: 'https://legacy.example',
          })
          const afterLegacyRaw = (await settingRow(db, NOTIFICATION_SETTINGS_KEY))?.value ?? 'null'
          expect(JSON.parse(afterLegacyRaw)).not.toHaveProperty('tzOffset')
          expect(await settingRow(db, SYSTEM_TIME_ZONE_KEY)).toBeNull()
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })
        })
      },
      slowTimeout.timeout,
    )

    it(
      'exposes consistent service results and converges concurrent explicit writes',
      async () => {
        await withFixture(createFixture, async ({ db }) => {
          const service = createSystemSettingsService(db, { now: () => new Date(NOW_MS) })
          expect(await readEffectiveTimeZone(db)).toEqual({ ok: true, value: UTC_ZONE })
          expect(await service.getSettings()).toEqual({
            ok: true,
            value: { timeZone: UTC_ZONE },
          })

          await seedNotificationSettings(db, {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            tzOffset: -330,
          })
          expect(await readEffectiveTimeZone(db)).toEqual({
            ok: true,
            value: fixed(-330),
          })
          expect(await service.getSettings()).toEqual({
            ok: true,
            value: { timeZone: fixed(-330) },
          })

          const updated = await service.updateSettings({ timeZone: '  europe/berlin  ' })
          expect(updated).toEqual({
            ok: true,
            value: { timeZone: iana('Europe/Berlin') },
          })
          expect(await readEffectiveTimeZone(db)).toEqual({
            ok: true,
            value: iana('Europe/Berlin'),
          })

          const invalid = await service.updateSettings({ timeZone: '+08:00' })
          expect(invalid).toEqual({
            ok: false,
            error: 'invalid_request',
            issues: [{ path: 'timeZone', message: SYSTEM_TIME_ZONE_INVALID_MESSAGE }],
          })
          const extraKey = await service.updateSettings({ timeZone: 'Asia/Shanghai', extra: 1 })
          expect(extraKey).toMatchObject({ ok: false, error: 'invalid_request' })
          if (!extraKey.ok) expect(extraKey.issues?.length ?? 0).toBeGreaterThan(0)
          expect(await service.updateSettings(null)).toMatchObject({
            ok: false,
            error: 'invalid_request',
          })
          expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
            JSON.stringify('Europe/Berlin'),
          )

          const results = await Promise.all([
            service.updateSettings({ timeZone: 'Asia/Tokyo' }),
            service.updateSettings({ timeZone: 'America/Chicago' }),
          ])
          expect(results).toEqual([
            { ok: true, value: { timeZone: iana('Asia/Tokyo') } },
            { ok: true, value: { timeZone: iana('America/Chicago') } },
          ])
          const final = await readEffectiveTimeZone(db)
          expect(final.ok).toBe(true)
          if (final.ok) {
            expect(final.value.kind).toBe('iana')
            if (final.value.kind === 'iana') {
              expect([iana('Asia/Tokyo'), iana('America/Chicago')]).toContainEqual(final.value)
              expect((await settingRow(db, SYSTEM_TIME_ZONE_KEY))?.value).toBe(
                JSON.stringify(final.value.name),
              )
            }
          }
        })
      },
      slowTimeout.timeout,
    )
  })
}
