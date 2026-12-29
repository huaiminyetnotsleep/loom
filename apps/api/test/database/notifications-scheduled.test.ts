import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { domains, type Database, type SqlValue } from '@loom/database/domains'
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
  NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING,
  NOTIFICATION_RECORD_RETENTION_MS,
} from '../../src/modules/notifications/dispatcher.js'
import {
  NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING,
  NOTIFICATION_TICK_DISPATCH_FAILURE_WARNING,
  NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING,
  NOTIFICATION_TICK_RELEASE_FAILURE_WARNING,
  runNotificationRecordCleanup,
  runScheduledNotificationTick,
} from '../../src/modules/notifications/scheduled.js'
import { NOTIFICATION_SETTINGS_KEY } from '../../src/modules/notifications/service.js'
import {
  SYSTEM_TIME_ZONE_CORRUPTED_WARNING,
  SYSTEM_TIME_ZONE_KEY,
  SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING,
} from '../../src/modules/system-settings/service.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')
const NOW = new Date(NOW_MS).toISOString()
const SIX_MINUTES_MS = 6 * 60 * 1000
const WEBHOOK_URL = 'https://hooks.example.com/notify'

const CONTENT: NotificationContent = {
  title: 'Loom 关键操作',
  lines: ['新建域名 scheduled.example'],
}

interface FetchCall {
  url: string
  init: RequestInit
}

const createFakeFetch = (responder: () => Response = () => new Response('{}', { status: 200 })) => {
  const calls: FetchCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init: init ?? {} })
    return responder()
  }
  return { fetch: fetchImpl, calls }
}

const parseJson = <T>(text: string): T => JSON.parse(text)

const setSettings = (db: Database, overrides: Partial<NotificationSettings> = {}) =>
  appSettings(db).set(
    NOTIFICATION_SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      enabled: true,
      reminderTime: '09:00',
      ...overrides,
    }),
    NOW,
  )

const createChannel = async (db: Database): Promise<NotificationChannelRecord> => {
  const key = await getOrCreateNotificationConfigKey(db, NOW)
  if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
  const encrypted = await encryptNotificationConfig({ url: WEBHOOK_URL }, key.key)
  return notificationChannels(db).create(
    {
      type: 'webhook',
      name: 'Webhook 渠道',
      config_encrypted: encrypted,
      hint: '****1234',
      enabled: true,
    },
    NOW,
  )
}

const insertRecord = async (
  db: Database,
  channelId: number,
  eventKey: string,
  eventType: 'operation' | 'domain_expiry_digest' = 'operation',
): Promise<NotificationRecord> => {
  const [record] = await notificationRecords(db).insertMany([
    {
      channel_id: channelId,
      event_type: eventType,
      event_key: eventKey,
      payload: CONTENT,
      next_attempt_at: NOW,
      created_at: NOW,
      updated_at: NOW,
    },
  ])
  if (!record) throw new Error('record not inserted')
  return record
}

interface RecordRow {
  status: string
  attempts: number
  last_error: string | null
  sent_at: string | null
  next_attempt_at: string
  payload: string
}

const readRecord = async (db: Database, id: number): Promise<RecordRow> => {
  const [row] = await db.all<RecordRow>(
    `SELECT status, attempts, last_error, sent_at, next_attempt_at, payload FROM notification_records WHERE id = ?`,
    [id],
  )
  if (!row) throw new Error('record missing')
  return row
}

const addDomain = (db: Database, name: string, expiresOn: string) =>
  domains(db).create({
    name,
    expires_on: expiresOn,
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

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} scheduled notification tick and cleanup`, () => {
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
      'runs expiry scan, releases stuck records, then dispatches in one tick',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        await addDomain(db, 'expiring.example', '2026-12-27')
        const pending = await insertRecord(db, channel.id, 'pending-due')
        const stuck = await insertRecord(db, channel.id, 'stuck-sending')
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [new Date(NOW_MS - SIX_MINUTES_MS).toISOString(), stuck.id],
        )
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(db, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect(result.released).toBe(1)
        expect(result.dispatch).toEqual({
          status: 'completed',
          sent: 3,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(3)
        expect(await readRecord(db, pending.id)).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: NOW,
        })
        expect(await readRecord(db, stuck.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          sent_at: NOW,
        })
        const [digest] = await db.all<RecordRow & { id: number }>(
          "SELECT id, status, attempts, last_error, sent_at, payload FROM notification_records WHERE event_type = 'domain_expiry_digest'",
        )
        expect(digest).toMatchObject({ status: 'sent', attempts: 1, sent_at: NOW })
        if (!digest) throw new Error('digest record missing')
        const payload = parseJson<NotificationContent>(digest.payload)
        expect(payload.title).toBe('域名到期提醒（共 1 个）')
        expect(payload.lines).toEqual(['expiring.example：今天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'fails exhausted pending records and dispatches the remaining due records in one tick',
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
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(db, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(result.released).toBe(0)
        expect(result.dispatch).toEqual({
          status: 'completed',
          sent: 2,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(2)
        const oldRows = await db.all<{
          status: string
          attempts: number
          last_error: string | null
          sent_at: string | null
        }>(
          "SELECT status, attempts, last_error, sent_at FROM notification_records WHERE event_key LIKE 'old-%'",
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
      'continues with release and dispatch when the expiry scan fails',
      async () => {
        const { db } = fixture
        await appSettings(db).set(NOTIFICATION_SETTINGS_KEY, '"not-an-object"', NOW)
        const channel = await createChannel(db)
        const stuck = await insertRecord(db, channel.id, 'stuck')
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [new Date(NOW_MS - SIX_MINUTES_MS).toISOString(), stuck.id],
        )
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(db, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toBeNull()
        expect(result.released).toBe(1)
        expect(result.dispatch).toEqual({ status: 'skipped', reason: 'settings_unavailable' })
        expect(fake.calls).toHaveLength(0)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING)
        expect(await readRecord(db, stuck.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'continues releasing and dispatching when the configured system timezone is corrupted',
      async () => {
        const { db } = fixture
        await setSettings(db, { reminderTime: '09:00', tzOffset: 0 })
        await appSettings(db).set(SYSTEM_TIME_ZONE_KEY, '"Mars/Olympus"', NOW)
        const channel = await createChannel(db)
        await addDomain(db, 'due.example', '2026-12-27')
        const pending = await insertRecord(db, channel.id, 'operation-pending')
        const stuck = await insertRecord(db, channel.id, 'operation-stuck')
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [new Date(NOW_MS - SIX_MINUTES_MS).toISOString(), stuck.id],
        )
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(db, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toBeNull()
        expect(result.released).toBe(1)
        expect(result.dispatch).toEqual({
          status: 'completed',
          sent: 2,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(2)
        expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_CORRUPTED_WARNING)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('Mars/Olympus')
        const rows = await db.all<{ event_key: string; status: string }>(
          'SELECT event_key, status FROM notification_records ORDER BY id',
        )
        expect(rows.find((row) => row.event_key.startsWith('expiry:'))).toBeUndefined()
        expect(await readRecord(db, pending.id)).toMatchObject({ status: 'sent', attempts: 1 })
        expect(await readRecord(db, stuck.id)).toMatchObject({ status: 'sent', attempts: 2 })
      },
      slowTimeout.timeout,
    )

    it(
      'continues releasing and dispatching when reading the settings snapshot fails',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        await addDomain(db, 'due.example', '2026-12-27')
        const pending = await insertRecord(db, channel.id, 'operation-pending')
        const stuck = await insertRecord(db, channel.id, 'operation-stuck')
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [new Date(NOW_MS - SIX_MINUTES_MS).toISOString(), stuck.id],
        )
        let failFirstRead = true
        const failingSnapshot: Database = {
          run(sql, parameters) {
            return db.run(sql, parameters)
          },
          all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            if (failFirstRead) {
              failFirstRead = false
              return Promise.reject(new Error('SECRET-SNAPSHOT-READ-FAILURE'))
            }
            return db.all<T>(sql, parameters)
          },
        }
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(failingSnapshot, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toBeNull()
        expect(result.released).toBe(1)
        expect(result.dispatch).toEqual({
          status: 'completed',
          sent: 2,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(2)
        expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-SNAPSHOT-READ-FAILURE')
        const rows = await db.all<{ event_key: string; status: string }>(
          'SELECT event_key, status FROM notification_records ORDER BY id',
        )
        expect(rows.find((row) => row.event_key.startsWith('expiry:'))).toBeUndefined()
        expect(await readRecord(db, pending.id)).toMatchObject({ status: 'sent', attempts: 1 })
        expect(await readRecord(db, stuck.id)).toMatchObject({ status: 'sent', attempts: 2 })
      },
      slowTimeout.timeout,
    )

    it(
      'still dispatches when releasing stuck records fails',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const pending = await insertRecord(db, channel.id, 'pending')
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const failingRelease: Database = {
          run(sql, parameters) {
            return db.run(sql, parameters)
          },
          all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            if (sql.includes('RETURNING id, status')) {
              return Promise.reject(new Error('release failure secret'))
            }
            return db.all<T>(sql, parameters)
          },
        }
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(failingRelease, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(result.released).toBeNull()
        expect(result.dispatch).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_TICK_RELEASE_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('release failure secret')
        expect(await readRecord(db, pending.id)).toMatchObject({ status: 'sent', attempts: 1 })
      },
      slowTimeout.timeout,
    )

    it(
      'warns and reports dispatch failure without blocking the tick result',
      async () => {
        const { db } = fixture
        await setSettings(db)
        await createChannel(db)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const failingDispatch: Database = {
          run(sql, parameters) {
            return db.run(sql, parameters)
          },
          all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            if (sql.includes('FROM notification_records AS r')) {
              return Promise.reject(new Error('dispatch failure secret'))
            }
            return db.all<T>(sql, parameters)
          },
        }
        const fake = createFakeFetch()

        const result = await runScheduledNotificationTick(failingDispatch, new Date(NOW_MS), {
          fetch: fake.fetch,
        })

        expect(result.expiryScan).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(result.released).toBe(0)
        expect(result.dispatch).toBeNull()
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_TICK_DISPATCH_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('dispatch failure secret')
      },
      slowTimeout.timeout,
    )

    it(
      'retries a failed notification on the first hourly scan after the 1h backoff is due',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'retry-hourly')
        let failFirst = true
        const fake = createFakeFetch(() => {
          const response = failFirst
            ? new Response('{}', { status: 503 })
            : new Response('{}', { status: 200 })
          failFirst = false
          return response
        })

        const first = await runScheduledNotificationTick(db, new Date(NOW_MS), {
          fetch: fake.fetch,
        })
        expect(first.dispatch).toMatchObject({ status: 'completed', retried: 1 })
        expect(fake.calls).toHaveLength(1)
        const [pending] = await db.all<{ next_attempt_at: string; attempts: number }>(
          'SELECT next_attempt_at, attempts FROM notification_records WHERE id = ?',
          [record.id],
        )
        expect(pending).toEqual({
          next_attempt_at: new Date(NOW_MS + 60 * 60 * 1000).toISOString(),
          attempts: 1,
        })

        const beforeDue = await runScheduledNotificationTick(
          db,
          new Date(NOW_MS + 59 * 60 * 1000),
          { fetch: fake.fetch },
        )
        expect(beforeDue.dispatch).toMatchObject({ sent: 0, failed: 0, retried: 0 })
        expect(fake.calls).toHaveLength(1)

        const due = await runScheduledNotificationTick(db, new Date(NOW_MS + 60 * 60 * 1000), {
          fetch: fake.fetch,
        })
        expect(due.dispatch).toMatchObject({ status: 'completed', sent: 1 })
        expect(fake.calls).toHaveLength(2)
        expect(await readRecord(db, record.id)).toMatchObject({ status: 'sent', attempts: 2 })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps an ordinary 5xx retry pending when the next hourly scan is a few milliseconds early',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'retry-5xx-milliseconds')
        const firstTickAt = new Date('2026-12-27T10:00:00.005Z')
        const nextAttemptAt = '2026-12-27T11:00:00.005Z'
        const earlyScanAt = new Date('2026-12-27T11:00:00.002Z')
        const retryAt = new Date('2026-12-27T12:00:00.000Z')
        let failFirst = true
        const fake = createFakeFetch(() => {
          const response = failFirst
            ? new Response('{}', { status: 503 })
            : new Response('{}', { status: 200 })
          failFirst = false
          return response
        })

        const first = await runScheduledNotificationTick(db, firstTickAt, {
          fetch: fake.fetch,
        })
        expect(first.dispatch).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 1,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          last_error: 'http_error',
          sent_at: null,
          next_attempt_at: nextAttemptAt,
        })

        // 下一趟整点扫描比 next_attempt_at 早 3ms，严格按保存时间处理，不提前发送。
        const earlyScan = await runScheduledNotificationTick(db, earlyScanAt, {
          fetch: fake.fetch,
        })
        expect(earlyScan.dispatch).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          last_error: 'http_error',
          sent_at: null,
          next_attempt_at: nextAttemptAt,
        })

        // 再下一趟整点扫描才到期并真正重试成功。
        const due = await runScheduledNotificationTick(db, retryAt, {
          fetch: fake.fetch,
        })
        expect(due.dispatch).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(2)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          last_error: null,
          sent_at: retryAt.toISOString(),
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps an explicit Retry-After 3600 retry pending when the next hourly scan is early',
      async () => {
        const { db } = fixture
        await setSettings(db)
        const channel = await createChannel(db)
        const record = await insertRecord(db, channel.id, 'retry-after-hour')
        const firstTickAt = new Date('2026-12-27T10:00:00.005Z')
        const nextAttemptAt = '2026-12-27T11:00:00.005Z'
        const earlyScanAt = new Date('2026-12-27T11:00:00.002Z')
        const retryAt = new Date('2026-12-27T12:00:00.000Z')
        let failFirst = true
        const fake = createFakeFetch(() => {
          const response = failFirst
            ? new Response('{}', { status: 429, headers: { 'retry-after': '3600' } })
            : new Response('{}', { status: 200 })
          failFirst = false
          return response
        })

        const first = await runScheduledNotificationTick(db, firstTickAt, {
          fetch: fake.fetch,
        })
        expect(first.dispatch).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 1,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          last_error: 'rate_limited',
          sent_at: null,
          next_attempt_at: nextAttemptAt,
        })

        const earlyScan = await runScheduledNotificationTick(db, earlyScanAt, {
          fetch: fake.fetch,
        })
        expect(earlyScan.dispatch).toEqual({
          status: 'completed',
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(1)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'pending',
          attempts: 1,
          last_error: 'rate_limited',
          sent_at: null,
          next_attempt_at: nextAttemptAt,
        })

        const due = await runScheduledNotificationTick(db, retryAt, {
          fetch: fake.fetch,
        })
        expect(due.dispatch).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
        expect(fake.calls).toHaveLength(2)
        expect(await readRecord(db, record.id)).toMatchObject({
          status: 'sent',
          attempts: 2,
          last_error: null,
          sent_at: retryAt.toISOString(),
        })
      },
      slowTimeout.timeout,
    )

    it(
      'cleans notification records older than 30 days and catches cleanup failures',
      async () => {
        const { db } = fixture
        const channel = await createChannel(db)
        const oldAt = new Date(NOW_MS - NOTIFICATION_RECORD_RETENTION_MS - 1).toISOString()
        const freshAt = NOW
        await notificationRecords(db).insertMany([
          {
            channel_id: channel.id,
            event_type: 'operation',
            event_key: 'old',
            payload: CONTENT,
            next_attempt_at: NOW,
            created_at: oldAt,
            updated_at: oldAt,
          },
          {
            channel_id: channel.id,
            event_type: 'operation',
            event_key: 'fresh',
            payload: CONTENT,
            next_attempt_at: NOW,
            created_at: freshAt,
            updated_at: freshAt,
          },
        ])

        expect(await runNotificationRecordCleanup(db, new Date(NOW_MS))).toBe(1)
        const remaining = await db.all<{ event_key: string }>(
          'SELECT event_key FROM notification_records ORDER BY id',
        )
        expect(remaining.map((row) => row.event_key)).toEqual(['fresh'])

        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const failing: Database = {
          run(sql, parameters) {
            if (sql.startsWith('DELETE FROM notification_records')) {
              return Promise.reject(new Error('delete failure secret'))
            }
            return db.run(sql, parameters)
          },
          all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
            if (sql.startsWith('DELETE FROM notification_records')) {
              return Promise.reject(new Error('delete failure secret'))
            }
            return db.all<T>(sql, parameters)
          },
        }
        await expect(runNotificationRecordCleanup(failing, new Date(NOW_MS))).resolves.toBe(0)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('delete failure secret')
      },
      slowTimeout.timeout,
    )
  })
}
