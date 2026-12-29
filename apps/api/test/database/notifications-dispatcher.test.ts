import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_RETRY_DELAYS_MS,
  NOTIFICATION_TTL_MS,
  type NotificationChannelType,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationChannelRecord,
  type NotificationRecord,
} from '@loom/database/notifications'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import {
  cleanupOldNotifications,
  dispatchNotifications,
  dispatchNotificationsInBatches,
  NOTIFICATION_DISPATCH_PAYLOAD_FAILURE_WARNING,
  NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING,
  NOTIFICATION_DISPATCH_SEND_FAILURE_WARNING,
  NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING,
  NOTIFICATION_RECORD_CLEANUP_LIMIT,
  NOTIFICATION_RECORD_RETENTION_MS,
  releaseStuckNotifications,
} from '../../src/modules/notifications/dispatcher.js'
import {
  NOTIFICATION_SETTINGS_CORRUPTED_WARNING,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import {
  applyFixtureMigrations,
  createD1Miniflare,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import { d1Database } from '../../src/platform/adapters.js'

const NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')
const NOW = new Date(NOW_MS).toISOString()
const ONE_HOUR_MS = 60 * 60 * 1000
const FIVE_MINUTES_MS = 5 * 60 * 1000

const WEBHOOK_CONFIG = {
  url: 'https://hooks.example.com/notify?token=abcdef123456',
  secret: 'webhook-shared-secret',
}

const CONTENT: NotificationContent = {
  title: 'Loom 关键操作',
  lines: ['新建域名 example.com'],
  url: 'https://loom.example.com/domains',
}

interface FetchCall {
  url: string
  init: RequestInit
}

type FetchResponder = (call: FetchCall, index: number) => Response | Promise<Response>

const createFakeFetch = (responder: FetchResponder) => {
  const calls: FetchCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const call = { url, init: init ?? {} }
    calls.push(call)
    return responder(call, calls.length)
  }
  return { fetch: fetchImpl, calls }
}

const parseJson = <T>(text: string): T => JSON.parse(text)

const createPendingSend = () => {
  let markStarted: () => void = () => undefined
  let release: (response: Response) => void = () => undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const response = new Promise<Response>((resolve) => {
    release = resolve
  })
  const fake = createFakeFetch(() => {
    markStarted()
    return response
  })
  return { fake, started, release }
}

interface WebhookBody {
  id: string
  type: string
  created_at: string
  data: NotificationContent
}

const okResponse = () => new Response('{}', { status: 200 })

const setSettings = (db: Database, overrides: Partial<NotificationSettings> = {}) =>
  appSettings(db).set(
    NOTIFICATION_SETTINGS_KEY,
    JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true, ...overrides }),
    NOW,
  )

const createChannel = async (
  db: Database,
  options: {
    config?: Record<string, unknown>
    type?: NotificationChannelType
    name?: string
    configEncrypted?: string
  } = {},
): Promise<NotificationChannelRecord> => {
  let configEncrypted = options.configEncrypted
  if (configEncrypted === undefined) {
    const key = await getOrCreateNotificationConfigKey(db, NOW)
    if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
    configEncrypted = await encryptNotificationConfig(options.config ?? WEBHOOK_CONFIG, key.key)
  }
  return notificationChannels(db).create(
    {
      type: options.type ?? 'webhook',
      name: options.name ?? 'Webhook 渠道',
      config_encrypted: configEncrypted,
      hint: '****1234',
      enabled: true,
    },
    NOW,
  )
}

interface InsertRecordOptions {
  eventType?: 'operation' | 'domain_expiry_digest'
  content?: NotificationContent
  createdAt?: string
  nextAttemptAt?: string
}

const insertRecord = async (
  db: Database,
  channelId: number,
  eventKey: string,
  options: InsertRecordOptions = {},
): Promise<NotificationRecord> => {
  const createdAt = options.createdAt ?? NOW
  const [record] = await notificationRecords(db).insertMany([
    {
      channel_id: channelId,
      event_type: options.eventType ?? 'operation',
      event_key: eventKey,
      payload: options.content ?? CONTENT,
      next_attempt_at: options.nextAttemptAt ?? NOW,
      created_at: createdAt,
      updated_at: createdAt,
    },
  ])
  if (!record) throw new Error('record not inserted')
  return record
}

interface RecordRow {
  status: string
  attempts: number
  next_attempt_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

const readRecord = async (db: Database, id: number): Promise<RecordRow> => {
  const [row] = await db.all<RecordRow>(
    `SELECT status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at
     FROM notification_records WHERE id = ?`,
    [id],
  )
  if (!row) throw new Error('record missing')
  return row
}

const eventKeysOf = async (db: Database): Promise<string[]> =>
  (
    await db.all<{ event_key: string }>(
      'SELECT event_key FROM notification_records ORDER BY created_at ASC, id ASC',
    )
  ).map((row) => row.event_key)

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} notification dispatcher`, () => {
    let fixture: Fixture

    beforeEach(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture.close()
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    it(
      'sends record fields to the webhook and marks the record as sent',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const createdAt = new Date(NOW_MS - ONE_HOUR_MS).toISOString()
        const record = await insertRecord(db, channel.id, 'event-1', { createdAt })
        const fake = createFakeFetch(() => okResponse())

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        const call = fake.calls[0]
        expect(call?.url).toBe(WEBHOOK_CONFIG.url)
        expect(call?.init.method).toBe('POST')
        const headers = new Headers(call?.init.headers)
        expect(headers.get('content-type')).toBe('application/json')
        expect(headers.get('webhook-id')).toBe(`notification-${record.id}`)
        expect(headers.get('webhook-timestamp')).toBe(String(Math.floor(NOW_MS / 1000)))
        expect(parseJson<WebhookBody>(String(call?.init.body))).toEqual({
          id: `notification-${record.id}`,
          type: 'operation',
          created_at: createdAt,
          data: CONTENT,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'sent',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: null,
          created_at: createdAt,
          updated_at: NOW,
          sent_at: NOW,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'retries with the four configured delays and marks permanent failure on the fifth attempt',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'retry-delays')
        const fake = createFakeFetch(() => new Response('{}', { status: 503 }))
        let currentMs = NOW_MS
        expect(NOTIFICATION_RETRY_DELAYS_MS).toEqual([
          ONE_HOUR_MS,
          2 * ONE_HOUR_MS,
          4 * ONE_HOUR_MS,
          8 * ONE_HOUR_MS,
        ])

        for (let attempt = 1; attempt <= NOTIFICATION_MAX_ATTEMPTS; attempt += 1) {
          const result = await dispatchNotifications(db, new Date(currentMs), {
            limit: 10,
            fetch: fake.fetch,
          })
          if (attempt < NOTIFICATION_MAX_ATTEMPTS) {
            expect(result).toMatchObject({ status: 'completed', retried: 1, failed: 0 })
            expect(NOTIFICATION_RETRY_DELAYS_MS[attempt - 1]).toBe(2 ** (attempt - 1) * ONE_HOUR_MS)
            const nextMs = currentMs + NOTIFICATION_RETRY_DELAYS_MS[attempt - 1]
            expect(await readRecord(db, record.id)).toMatchObject({
              status: 'pending',
              attempts: attempt,
              next_attempt_at: new Date(nextMs).toISOString(),
              last_error: 'http_error',
              updated_at: new Date(currentMs).toISOString(),
            })
            const early = await dispatchNotifications(db, new Date(nextMs - 1), {
              limit: 10,
              fetch: fake.fetch,
            })
            expect(early).toEqual({
              status: 'completed',
              sent: 0,
              failed: 0,
              retried: 0,
              expired: 0,
              skipped: 0,
            })
            expect(fake.calls).toHaveLength(attempt)
            currentMs = nextMs
          } else {
            expect(result).toMatchObject({ status: 'completed', failed: 1, retried: 0 })
            expect(await readRecord(db, record.id)).toMatchObject({
              status: 'failed',
              attempts: NOTIFICATION_MAX_ATTEMPTS,
              last_error: 'http_error',
            })
          }
        }
        expect(fake.calls).toHaveLength(NOTIFICATION_MAX_ATTEMPTS)

        const later = await dispatchNotifications(db, new Date(currentMs + NOTIFICATION_TTL_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(later).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(NOTIFICATION_MAX_ATTEMPTS)
      },
      slowTimeout.timeout,
    )

    it(
      'takes the larger of the base retry delay and the receiver request',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const longChannel = await createChannel(db, {
          name: '长等待',
          config: { url: 'https://hooks.example.com/long' },
        })
        const shortChannel = await createChannel(db, {
          name: '短等待',
          config: { url: 'https://hooks.example.com/short' },
        })
        const longRecord = await insertRecord(db, longChannel.id, 'long-wait')
        const shortRecord = await insertRecord(db, shortChannel.id, 'short-wait')
        const fake = createFakeFetch((call) =>
          call.url.endsWith('/long')
            ? new Response('{}', { status: 429, headers: { 'retry-after': '7200' } })
            : new Response('{}', { status: 429, headers: { 'retry-after': '60' } }),
        )

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toMatchObject({ status: 'completed', retried: 2, failed: 0 })
        expect(await readRecord(db, longRecord.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          next_attempt_at: new Date(NOW_MS + 2 * ONE_HOUR_MS).toISOString(),
          last_error: 'rate_limited',
        })
        expect(await readRecord(db, shortRecord.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          next_attempt_at: new Date(NOW_MS + ONE_HOUR_MS).toISOString(),
          last_error: 'rate_limited',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'uses the current attempt time on retries while keeping the record created time',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const createdAt = new Date(NOW_MS - ONE_HOUR_MS).toISOString()
        const record = await insertRecord(db, channel.id, 'fresh-signature', { createdAt })
        const retryMs = NOW_MS + ONE_HOUR_MS
        const fake = createFakeFetch((_call, index) =>
          index === 1 ? new Response('{}', { status: 500 }) : okResponse(),
        )

        const first = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(first).toMatchObject({ status: 'completed', retried: 1 })
        const second = await dispatchNotifications(db, new Date(retryMs), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(second).toMatchObject({ status: 'completed', sent: 1 })

        expect(fake.calls).toHaveLength(2)
        const firstHeaders = new Headers(fake.calls[0]?.init.headers)
        const secondHeaders = new Headers(fake.calls[1]?.init.headers)
        expect(firstHeaders.get('webhook-timestamp')).toBe(String(Math.floor(NOW_MS / 1000)))
        expect(secondHeaders.get('webhook-timestamp')).toBe(String(Math.floor(retryMs / 1000)))
        const firstBody = parseJson<WebhookBody>(String(fake.calls[0]?.init.body))
        const secondBody = parseJson<WebhookBody>(String(fake.calls[1]?.init.body))
        expect(firstBody.created_at).toBe(createdAt)
        expect(secondBody.created_at).toBe(createdAt)
        expect(secondBody.id).toBe(`notification-${record.id}`)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          last_error: null,
          updated_at: new Date(retryMs).toISOString(),
          sent_at: new Date(retryMs).toISOString(),
        })
      },
      slowTimeout.timeout,
    )

    it(
      'marks non-retryable failures as failed and never picks them up again',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'rejected')
        const fake = createFakeFetch(() => new Response('{}', { status: 400 }))

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'rejected',
        })
        const again = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(again).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'does not retry a retryable failure when the channel was disabled while sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'disabled-in-flight')
        const pending = createPendingSend()
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started
        expect((await readRecord(db, record.id)).status).toBe('sending')

        await notificationChannels(db).update(channel.id, { enabled: false }, NOW)
        pending.release(new Response('{}', { status: 503 }))
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'failed',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: 'http_error',
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })

        await notificationChannels(db).update(channel.id, { enabled: true }, NOW)
        const laterFake = createFakeFetch(() => okResponse())
        const later = await dispatchNotifications(db, new Date(NOW_MS + ONE_HOUR_MS), {
          limit: 10,
          fetch: laterFake.fetch,
        })
        expect(later).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(laterFake.calls).toHaveLength(0)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'http_error',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'does not retry a retryable failure when the master switch was turned off while sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'master-off-in-flight')
        const pending = createPendingSend()
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started
        expect((await readRecord(db, record.id)).status).toBe('sending')

        await setSettings(db, { enabled: false })
        pending.release(new Response('{}', { status: 503 }))
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'failed',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: 'http_error',
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })

        await setSettings(db, { enabled: true })
        const laterFake = createFakeFetch(() => okResponse())
        const later = await dispatchNotifications(db, new Date(NOW_MS + ONE_HOUR_MS), {
          limit: 10,
          fetch: laterFake.fetch,
        })
        expect(later).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(laterFake.calls).toHaveLength(0)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'http_error',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'treats corrupted settings during retry reconsideration as a permanent failure with the fixed warning',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'corrupted-settings-in-flight')
        const pending = createPendingSend()
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started

        await appSettings(db).set(NOTIFICATION_SETTINGS_KEY, '"not-an-object"', NOW)
        pending.release(new Response('{}', { status: 503 }))
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(warn.mock.calls).toEqual([
          [NOTIFICATION_SETTINGS_CORRUPTED_WARNING],
          [NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING],
        ])
        expect(await readRecord(db, record.id)).toEqual({
          status: 'failed',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: 'http_error',
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'schedules the retry normally when nothing changes while sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'unchanged-in-flight')
        const pending = createPendingSend()
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started

        pending.release(new Response('{}', { status: 503 }))
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 1,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'pending',
          attempts: 1,
          next_attempt_at: new Date(NOW_MS + NOTIFICATION_RETRY_DELAYS_MS[0]).toISOString(),
          last_error: 'http_error',
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'marks a successful send as sent even if the channel was disabled while sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'success-disabled-in-flight')
        const pending = createPendingSend()
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started

        await notificationChannels(db).update(channel.id, { enabled: false }, NOW)
        pending.release(okResponse())
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'sent',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: null,
          created_at: NOW,
          updated_at: NOW,
          sent_at: NOW,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'marks a permanent rejection as failed even if the channel was disabled while sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'rejected-disabled-in-flight')
        const pending = createPendingSend()
        const task = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: pending.fake.fetch,
        })
        await pending.started

        await notificationChannels(db).update(channel.id, { enabled: false }, NOW)
        pending.release(new Response('{}', { status: 400 }))
        const result = await task

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(await readRecord(db, record.id)).toEqual({
          status: 'failed',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: 'rejected',
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps query counts unchanged on success and permanent failure and adds two reads before retrying',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const scenarios: readonly {
          eventKey: string
          status: number
          expectedQueries: number
          expected: {
            sent: number
            failed: number
            retried: number
            expired: number
            skipped: number
          }
        }[] = [
          {
            eventKey: 'queries-sent',
            status: 200,
            expectedQueries: 6,
            expected: { sent: 1, failed: 0, retried: 0, expired: 0, skipped: 0 },
          },
          {
            eventKey: 'queries-rejected',
            status: 400,
            expectedQueries: 6,
            expected: { sent: 0, failed: 1, retried: 0, expired: 0, skipped: 0 },
          },
          {
            eventKey: 'queries-retry',
            status: 503,
            expectedQueries: 8,
            expected: { sent: 0, failed: 0, retried: 1, expired: 0, skipped: 0 },
          },
        ]
        for (const scenario of scenarios) {
          await insertRecord(db, channel.id, scenario.eventKey)
          const statements: string[] = []
          const counting: Database = {
            run(sql, parameters) {
              statements.push(sql)
              return db.run(sql, parameters)
            },
            all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
              statements.push(sql)
              return db.all<T>(sql, parameters)
            },
          }
          const fake = createFakeFetch(() => new Response('{}', { status: scenario.status }))
          const result = await dispatchNotifications(counting, new Date(NOW_MS), {
            limit: 10,
            fetch: fake.fetch,
          })
          expect(result, scenario.eventKey).toEqual({ status: 'completed', ...scenario.expected })
          expect(statements, scenario.eventKey).toHaveLength(scenario.expectedQueries)
        }
      },
      slowTimeout.timeout,
    )

    it(
      'marks records older than the 24-hour ttl as expired without claiming or sending',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const createdAt = new Date(NOW_MS - NOTIFICATION_TTL_MS - 1).toISOString()
        const record = await insertRecord(db, channel.id, 'expired', { createdAt })
        const fake = createFakeFetch(() => okResponse())

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 1,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(0)
        expect(await readRecord(db, record.id)).toEqual({
          status: 'expired',
          attempts: 0,
          next_attempt_at: NOW,
          last_error: null,
          created_at: createdAt,
          updated_at: NOW,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'marks permanent failure when the next retry would reach the 24-hour ttl',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const createdAt = new Date(NOW_MS - NOTIFICATION_TTL_MS + ONE_HOUR_MS).toISOString()
        const record = await insertRecord(db, channel.id, 'ttl-boundary', { createdAt })
        const fake = createFakeFetch(() => new Response('{}', { status: 500 }))

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'http_error',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'allows a retry one millisecond before the 24-hour ttl',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const createdAt = new Date(NOW_MS - NOTIFICATION_TTL_MS + ONE_HOUR_MS + 1).toISOString()
        const record = await insertRecord(db, channel.id, 'ttl-before-boundary', { createdAt })
        const fake = createFakeFetch(() => new Response('{}', { status: 500 }))

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 1,
          expired: 0,
          skipped: 0,
        })
        const nextAttemptAt = new Date(NOW_MS + ONE_HOUR_MS).toISOString()
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          next_attempt_at: nextAttemptAt,
          last_error: 'http_error',
        })

        const deliveredFake = createFakeFetch(() => okResponse())
        const delivered = await dispatchNotifications(db, new Date(NOW_MS + ONE_HOUR_MS), {
          limit: 10,
          fetch: deliveredFake.fetch,
        })
        expect(delivered).toMatchObject({ status: 'completed', sent: 1 })
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps an existing pending record due at its stored minute-level retry time',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const oldRetryMs = NOW_MS + FIVE_MINUTES_MS
        const record = await insertRecord(db, channel.id, 'legacy-pending-retry', {
          nextAttemptAt: new Date(oldRetryMs).toISOString(),
        })
        await db.run('UPDATE notification_records SET attempts = 1 WHERE id = ?', [record.id])
        const fake = createFakeFetch(() => okResponse())

        const early = await dispatchNotifications(db, new Date(oldRetryMs - 1), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(early).toMatchObject({ status: 'completed', sent: 0 })
        expect(fake.calls).toHaveLength(0)

        const due = await dispatchNotifications(db, new Date(oldRetryMs), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(due).toMatchObject({ status: 'completed', sent: 1 })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          sent_at: new Date(oldRetryMs).toISOString(),
        })
      },
      slowTimeout.timeout,
    )

    it(
      'isolates a throwing send and a broken channel from the other records in the batch',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const goodChannel = await createChannel(db, { name: '正常渠道' })
        const brokenChannel = await createChannel(db, {
          name: '配置损坏',
          configEncrypted: 'v1:AAAA',
        })
        const goodRecord = await insertRecord(db, goodChannel.id, 'good')
        const brokenRecord = await insertRecord(db, brokenChannel.id, 'broken-config')
        const corrupt = await notificationRecords(db).insertMany([
          {
            channel_id: goodChannel.id,
            event_type: 'operation',
            event_key: 'corrupt-created-at',
            payload: CONTENT,
            next_attempt_at: NOW,
            created_at: NOW,
            updated_at: NOW,
          },
        ])
        await db.run('UPDATE notification_records SET created_at = ? WHERE id = ?', [
          'not-a-timestamp',
          corrupt[0]?.id ?? 0,
        ])
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const fake = createFakeFetch(() => okResponse())

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 1,
          failed: 2,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(parseJson<WebhookBody>(String(fake.calls[0]?.init.body)).id).toBe(
          `notification-${goodRecord.id}`,
        )
        expect(await readRecord(db, goodRecord.id)).toMatchObject({ status: 'sent' })
        expect(await readRecord(db, brokenRecord.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'invalid_config',
        })
        const corruptId = corrupt[0]?.id ?? 0
        expect(await readRecord(db, corruptId)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'unknown',
        })
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_DISPATCH_SEND_FAILURE_WARNING)
      },
      slowTimeout.timeout,
    )

    it(
      'skips everything when the master switch is off',
      async () => {
        const { db } = fixture
        await setSettings(db, { enabled: false })
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'disabled')
        const fake = createFakeFetch(() => okResponse())

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({ status: 'skipped', reason: 'disabled' })
        expect(fake.calls).toHaveLength(0)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 0,
          next_attempt_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'warns and skips everything when stored settings are corrupted',
      async () => {
        const { db } = fixture
        await appSettings(db).set(NOTIFICATION_SETTINGS_KEY, '"not-an-object"', NOW)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'corrupted-settings')
        const fake = createFakeFetch(() => okResponse())
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({ status: 'skipped', reason: 'settings_unavailable' })
        expect(fake.calls).toHaveLength(0)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 0,
          next_attempt_at: NOW,
          updated_at: NOW,
        })
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING)
      },
      slowTimeout.timeout,
    )

    it(
      'warns and leaves the record claimed when handling one record throws, without blocking others',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const failingChannel = await createChannel(db, { name: '渠道甲' })
        const healthyChannel = await createChannel(db, { name: '渠道乙' })
        const failingRecord = await insertRecord(db, failingChannel.id, 'failing-channel')
        const healthyRecord = await insertRecord(db, healthyChannel.id, 'healthy-channel')
        const fake = createFakeFetch(() => okResponse())
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const wrapped: Database = {
          run(sql, parameters) {
            return db.run(sql, parameters)
          },
          all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            if (
              sql.includes('FROM notification_channels WHERE id = ?') &&
              parameters?.[0] === failingChannel.id
            ) {
              return Promise.reject(new Error('SECRET-DB-CHANNEL-FAILURE'))
            }
            return db.all<T>(sql, parameters)
          },
        }

        const result = await dispatchNotifications(wrapped, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, healthyRecord.id)).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: NOW,
        })
        expect(await readRecord(db, failingRecord.id)).toMatchObject({
          status: 'sending',
          attempts: 1,
          sent_at: null,
        })
        expect(warn.mock.calls).toEqual([[NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING]])
        expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-DB-CHANNEL-FAILURE')
      },
      slowTimeout.timeout,
    )

    it(
      'does not issue any update after losing the claim to another dispatcher',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'claimed-elsewhere')
        const fake = createFakeFetch(() => okResponse())
        const statements: string[] = []
        let simulated = false
        const wrapped: Database = {
          run(sql, parameters) {
            statements.push(sql)
            return db.run(sql, parameters)
          },
          async all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            statements.push(sql)
            const rows = await db.all<T>(sql, parameters)
            if (
              !simulated &&
              sql.includes('FROM notification_records AS r') &&
              sql.includes('JOIN notification_channels AS c')
            ) {
              simulated = true
              const first: unknown = rows[0]
              if (
                typeof first !== 'object' ||
                first === null ||
                !('id' in first) ||
                typeof first.id !== 'number'
              ) {
                throw new Error('missing due record id')
              }
              const competitor = await notificationRecords(db).claim(first.id, NOW)
              expect(competitor?.attempts).toBe(1)
            }
            return rows
          },
        }

        const result = await dispatchNotifications(wrapped, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 1,
        })
        expect(fake.calls).toHaveLength(0)
        const updates = statements.filter((sql) =>
          sql.trimStart().startsWith('UPDATE notification_records'),
        )
        expect(updates).toHaveLength(1)
        expect(updates[0]).toContain("status = 'sending'")
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sending',
          attempts: 1,
          sent_at: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'sends each record only once when two dispatchers run concurrently',
      async () => {
        const runTwo = async (first: Database, second: Database) => {
          await setSettings(first)
          const channel = await createChannel(first)
          const firstRecord = await insertRecord(first, channel.id, 'race-1')
          const secondRecord = await insertRecord(first, channel.id, 'race-2')
          const fake = createFakeFetch(() => okResponse())
          let waiting = 0
          let releaseGate: () => void = () => undefined
          const gate = new Promise<void>((resolve) => {
            releaseGate = resolve
          })
          const gated = (database: Database): Database => ({
            run(sql, parameters) {
              return database.run(sql, parameters)
            },
            async all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
              if (
                sql.includes('FROM notification_records AS r') &&
                sql.includes('JOIN notification_channels AS c')
              ) {
                waiting += 1
                if (waiting === 2) releaseGate()
                await gate
              }
              return database.all<T>(sql, parameters)
            },
          })

          const results = await Promise.all([
            dispatchNotifications(gated(first), new Date(NOW_MS), {
              limit: 10,
              fetch: fake.fetch,
            }),
            dispatchNotifications(gated(second), new Date(NOW_MS), {
              limit: 10,
              fetch: fake.fetch,
            }),
          ])

          const sentTotal = results.reduce(
            (total, result) => total + (result.status === 'completed' ? result.sent : 0),
            0,
          )
          expect(sentTotal).toBe(2)
          expect(fake.calls).toHaveLength(2)
          const ids = fake.calls
            .map((call) => parseJson<WebhookBody>(String(call.init.body)).id)
            .sort()
          expect(ids).toEqual(
            [`notification-${firstRecord.id}`, `notification-${secondRecord.id}`].sort(),
          )
          expect(await readRecord(first, firstRecord.id)).toMatchObject({
            status: 'sent',
            attempts: 1,
          })
          expect(await readRecord(first, secondRecord.id)).toMatchObject({
            status: 'sent',
            attempts: 1,
          })
        }

        if (engine === 'local D1') {
          const mf = createD1Miniflare()
          try {
            const d1 = await mf.getD1Database('DB')
            const first = d1Database(d1)
            await applyFixtureMigrations(first)
            await runTwo(first, d1Database(d1))
          } finally {
            await mf.dispose()
          }
        } else {
          await runTwo(fixture.db, fixture.db)
        }
      },
      slowTimeout.timeout,
    )

    it(
      'ignores a late result from an attempt that was released and reclaimed',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'late-result')
        const releasedAt = NOW_MS + 6 * 60 * 1000
        let markFirstStarted: () => void = () => undefined
        const firstStarted = new Promise<void>((resolve) => {
          markFirstStarted = resolve
        })
        let releaseFirstResponse: (response: Response) => void = () => undefined
        const firstResponse = new Promise<Response>((resolve) => {
          releaseFirstResponse = resolve
        })
        const fake = createFakeFetch((_call, index) => {
          if (index === 1) {
            markFirstStarted()
            return firstResponse
          }
          return okResponse()
        })

        const firstTask = dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        await firstStarted
        expect((await readRecord(db, record.id)).status).toBe('sending')

        expect(await releaseStuckNotifications(db, new Date(releasedAt))).toBe(1)
        const secondResult = await dispatchNotifications(db, new Date(releasedAt), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(secondResult).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        releaseFirstResponse(okResponse())
        const firstResult = await firstTask
        expect(firstResult).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 1,
        })
        expect(fake.calls).toHaveLength(2)
        expect(await readRecord(db, record.id)).toEqual({
          status: 'sent',
          attempts: 2,
          next_attempt_at: new Date(releasedAt).toISOString(),
          last_error: null,
          created_at: NOW,
          updated_at: new Date(releasedAt).toISOString(),
          sent_at: new Date(releasedAt).toISOString(),
        })
      },
      slowTimeout.timeout,
    )

    it(
      'marks a record with corrupted payload as failed and still sends the other records',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const good = await insertRecord(db, channel.id, 'good-record')
        const bad = await insertRecord(db, channel.id, 'bad-record')
        await db.run('UPDATE notification_records SET payload = ? WHERE id = ?', [
          JSON.stringify({ title: 123, lines: ['dirty-secret'] }),
          bad.id,
        ])
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const fake = createFakeFetch(() => okResponse())

        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })

        expect(result).toEqual({
          status: 'completed',
          sent: 1,
          failed: 1,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(parseJson<WebhookBody>(String(fake.calls[0]?.init.body)).id).toBe(
          `notification-${good.id}`,
        )
        expect(await readRecord(db, good.id)).toMatchObject({
          status: 'sent',
          attempts: 1,
          last_error: null,
        })
        expect(await readRecord(db, bad.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'unknown',
          sent_at: null,
        })
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_DISPATCH_PAYLOAD_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('dirty-secret')

        const again = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(again).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, bad.id)).toMatchObject({
          status: 'failed',
          attempts: 1,
          last_error: 'unknown',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'fails exhausted pending records in the sweep and still dispatches later records in batches',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const oldAttemptAt = new Date(NOW_MS - 5 * 60 * 1000).toISOString()
        await db.run(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 10)
           INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           SELECT ?, 'operation', 'old-' || n, ?, 'pending', 5, ?, NULL, ?, ?, NULL FROM seq`,
          [channel.id, JSON.stringify(CONTENT), oldAttemptAt, NOW, NOW],
        )
        const freshOne = await insertRecord(db, channel.id, 'fresh-1')
        const freshTwo = await insertRecord(db, channel.id, 'fresh-2')
        const fake = createFakeFetch(() => okResponse())

        expect(await releaseStuckNotifications(db, new Date(NOW_MS))).toBe(0)
        await dispatchNotificationsInBatches(db, new Date(NOW_MS), {
          batchSize: 10,
          maxTotal: 30,
          fetch: fake.fetch,
        })

        expect(fake.calls).toHaveLength(2)
        const oldRows = await db.all<{
          status: string
          attempts: number
          last_error: string | null
          sent_at: string | null
        }>(
          "SELECT status, attempts, last_error, sent_at FROM notification_records WHERE event_key LIKE 'old-%' ORDER BY id",
        )
        expect(oldRows).toHaveLength(10)
        for (const row of oldRows) {
          expect(row).toMatchObject({
            status: 'failed',
            attempts: 5,
            last_error: 'unknown',
            sent_at: null,
          })
        }
        expect(await readRecord(db, freshOne.id)).toMatchObject({ status: 'sent', attempts: 1 })
        expect(await readRecord(db, freshTwo.id)).toMatchObject({ status: 'sent', attempts: 1 })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps dispatching later batches when skipped records do not consume the round budget',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const records = notificationRecords(db)
        const created = []
        for (let index = 1; index <= 12; index += 1) {
          created.push(await insertRecord(db, channel.id, `batch-${index}`))
        }
        const firstBatchIds = created.slice(0, 10).map((record) => record.id)
        let simulated = false
        const wrapped: Database = {
          run(sql, parameters) {
            return db.run(sql, parameters)
          },
          async all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            const rows = await db.all<T>(sql, parameters)
            if (
              !simulated &&
              sql.includes('FROM notification_records AS r') &&
              sql.includes('JOIN notification_channels AS c')
            ) {
              simulated = true
              for (const id of firstBatchIds.slice(0, 6)) {
                const competitor = await records.claim(id, NOW)
                expect(competitor?.attempts).toBe(1)
              }
            }
            return rows
          },
        }
        const fake = createFakeFetch(() => okResponse())

        await dispatchNotificationsInBatches(wrapped, new Date(NOW_MS), {
          batchSize: 10,
          maxTotal: 6,
          fetch: fake.fetch,
        })

        expect(fake.calls).toHaveLength(6)
        for (let index = 0; index < created.length; index += 1) {
          const record = created[index]
          if (!record) throw new Error('record missing')
          expect(await readRecord(db, record.id)).toMatchObject({
            status: index < 6 ? 'sending' : 'sent',
            attempts: 1,
          })
        }
      },
      slowTimeout.timeout,
    )

    it(
      'releases stuck sending records older than five minutes and sends them again',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const stale = await insertRecord(db, channel.id, 'stale-sending')
        const recent = await insertRecord(db, channel.id, 'recent-sending')
        const staleAt = new Date(NOW_MS - 6 * 60 * 1000).toISOString()
        const recentAt = new Date(NOW_MS - 4 * 60 * 1000).toISOString()
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [staleAt, stale.id],
        )
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [recentAt, recent.id],
        )

        expect(await releaseStuckNotifications(db, new Date(NOW_MS))).toBe(1)
        expect(await readRecord(db, stale.id)).toEqual({
          status: 'pending',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: null,
          created_at: NOW,
          updated_at: NOW,
          sent_at: null,
        })
        expect(await readRecord(db, recent.id)).toEqual({
          status: 'sending',
          attempts: 1,
          next_attempt_at: NOW,
          last_error: null,
          created_at: NOW,
          updated_at: recentAt,
          sent_at: null,
        })

        const fake = createFakeFetch(() => okResponse())
        const result = await dispatchNotifications(db, new Date(NOW_MS), {
          limit: 10,
          fetch: fake.fetch,
        })
        expect(result).toMatchObject({ status: 'completed', sent: 1 })
        expect(fake.calls).toHaveLength(1)
        expect(parseJson<WebhookBody>(String(fake.calls[0]?.init.body)).id).toBe(
          `notification-${stale.id}`,
        )
        expect(await readRecord(db, stale.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          sent_at: NOW,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'deletes only records older than 30 days, honoring the batch limit',
      async () => {
        const { db } = fixture
        const channel = await createChannel(db)
        const at = (offsetMs: number) => new Date(NOW_MS + offsetMs).toISOString()
        const day = 24 * ONE_HOUR_MS
        await insertRecord(db, channel.id, 'oldest', {
          createdAt: at(-NOTIFICATION_RECORD_RETENTION_MS - 3 * day),
        })
        await insertRecord(db, channel.id, 'older', {
          createdAt: at(-NOTIFICATION_RECORD_RETENTION_MS - 2 * day),
        })
        await insertRecord(db, channel.id, 'old', {
          createdAt: at(-NOTIFICATION_RECORD_RETENTION_MS - 1),
        })
        await insertRecord(db, channel.id, 'boundary', {
          createdAt: at(-NOTIFICATION_RECORD_RETENTION_MS),
        })
        await insertRecord(db, channel.id, 'fresh', { createdAt: NOW })

        expect(NOTIFICATION_RECORD_CLEANUP_LIMIT).toBe(10_000)
        expect(await cleanupOldNotifications(db, new Date(NOW_MS), 2)).toBe(2)
        expect(await eventKeysOf(db)).toEqual(['old', 'boundary', 'fresh'])
        expect(await cleanupOldNotifications(db, new Date(NOW_MS), 2)).toBe(1)
        expect(await eventKeysOf(db)).toEqual(['boundary', 'fresh'])
        expect(await cleanupOldNotifications(db, new Date(NOW_MS), 2)).toBe(0)
      },
      slowTimeout.timeout,
    )
  })
}
