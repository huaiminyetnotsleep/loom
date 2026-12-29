import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_NOTIFICATION_SETTINGS } from '@loom/contracts/notifications'
import type { Database, SqlValue } from '@loom/database/domains'
import { createApp } from '../../src/app.js'
import { NOTIFICATION_POST_WRITE_DISPATCH_FAILURE_WARNING } from '../../src/modules/notifications/dispatcher.js'
import { runScheduledNotificationTick } from '../../src/modules/notifications/scheduled.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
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
const NOW_MS = Date.parse('2026-12-27T10:00:00.000Z')
const NOW = new Date(NOW_MS).toISOString()
const WEBHOOK_URL = 'https://hooks.example.com/notify'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

interface FetchCall {
  url: string
  init: RequestInit
}

const createFakeFetch = () => {
  const calls: FetchCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init: init ?? {} })
    return new Response('{}', { status: 200 })
  }
  return { fetch: fetchImpl, calls }
}

const parseJson = <T>(text: string): T => JSON.parse(text)

interface WebhookBody {
  id: string
  type: string
  created_at: string
  data: { title: string; lines: string[]; url?: string }
}

interface RecordRow {
  id: number
  event_type: string
  event_key: string
  status: string
  attempts: number
  sent_at: string | null
  created_at: string
}

const recordsOf = (db: Database) =>
  db.all<RecordRow>(
    `SELECT id, event_type, event_key, status, attempts, sent_at, created_at
     FROM notification_records ORDER BY id ASC`,
  )

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} immediate notification dispatch after writes`, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    interface SetupOptions {
      wrapDb?: (db: Database) => Database
    }

    const setup = async (options: SetupOptions = {}) => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const db = options.wrapDb ? options.wrapDb(fixture.db) : fixture.db
      const tasks: Promise<void>[] = []
      const fake = createFakeFetch()
      const app = createApp({
        db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        notificationFetch: fake.fetch,
        scheduleBackgroundTask: (task) => {
          tasks.push(task())
        },
      })
      const runBackground = async () => {
        const pending = tasks.splice(0)
        await Promise.all(pending)
      }
      const setupResponse = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setupResponse.status).toBe(201)
      const cookie = cookieOf(setupResponse)
      await runBackground()

      const channelResponse = await post(
        app,
        '/api/notification-channels',
        { type: 'webhook', name: 'Webhook', config: { url: WEBHOOK_URL } },
        cookie,
      )
      expect(channelResponse.status).toBe(201)
      await runBackground()

      const settingsResponse = await app.request('/api/notification-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true }),
      })
      expect(settingsResponse.status).toBe(200)
      await runBackground()
      expect(fake.calls).toHaveLength(0)

      return { app, db, cookie, fake, tasks, runBackground }
    }

    it(
      'dispatches a queued notification after a successful create request',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()

        const response = await post(
          app,
          '/api/domains',
          { name: 'new.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(tasks).toHaveLength(1)
        await runBackground()

        expect(fake.calls).toHaveLength(1)
        const call = fake.calls[0]
        expect(call?.url).toBe(WEBHOOK_URL)
        const body = parseJson<WebhookBody>(String(call?.init.body))
        expect(body.type).toBe('operation')
        expect(body.data).toEqual({ title: 'Loom 关键操作', lines: ['新建域名 new.example'] })
        expect(new Headers(call?.init.headers).get('webhook-id')).toBe(body.id)

        const records = await recordsOf(db)
        expect(records).toHaveLength(1)
        expect(records[0]).toMatchObject({
          event_type: 'operation',
          status: 'sent',
          attempts: 1,
          sent_at: NOW,
          created_at: NOW,
        })
        expect(body.id).toBe(`notification-${records[0]?.id}`)
        expect(body.created_at).toBe(records[0]?.created_at)
      },
      slowTimeout.timeout,
    )

    it(
      'triggers only for successful mutating requests, not reads or failures',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()

        const read = await app.request('/api/domains', { headers: { cookie } })
        expect(read.status).toBe(200)
        expect(tasks).toHaveLength(0)

        const invalid = await post(
          app,
          '/api/domains',
          { name: 'not a domain', expires_on: '2030-01-01' },
          cookie,
        )
        expect(invalid.status).toBe(400)
        expect(tasks).toHaveLength(0)
        expect(fake.calls).toHaveLength(0)

        const created = await post(
          app,
          '/api/domains',
          { name: 'mutate.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(created.status).toBe(201)
        const createdDomain = (await created.json()) as { id: number }
        expect(tasks).toHaveLength(1)
        await runBackground()
        expect(fake.calls).toHaveLength(1)

        const patched = await app.request(`/api/domains/${createdDomain.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ notes: '备注' }),
        })
        expect(patched.status).toBe(200)
        expect(tasks).toHaveLength(1)
        await runBackground()
        expect(fake.calls).toHaveLength(1)

        const put = await app.request('/api/notification-settings', {
          method: 'PUT',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true }),
        })
        expect(put.status).toBe(200)
        expect(tasks).toHaveLength(1)
        await runBackground()
        expect(fake.calls).toHaveLength(1)

        const removed = await app.request(`/api/domains/${createdDomain.id}`, {
          method: 'DELETE',
          headers: { cookie },
        })
        expect(removed.status).toBe(204)
        expect(tasks).toHaveLength(1)
        await runBackground()
        expect(fake.calls).toHaveLength(2)

        const records = await recordsOf(db)
        expect(records).toHaveLength(2)
        expect(records.map((record) => record.status)).toEqual(['sent', 'sent'])
      },
      slowTimeout.timeout,
    )

    it(
      'keeps the response intact and warns with a fixed message when background dispatch fails',
      async () => {
        let failDispatch = false
        const setupResult = await setup({
          wrapDb: (base) => ({
            run(sql, parameters) {
              return base.run(sql, parameters)
            },
            all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
              if (failDispatch && sql.includes('FROM notification_records AS r')) {
                return Promise.reject(new Error('dispatch failure secret'))
              }
              return base.all<T>(sql, parameters)
            },
          }),
        })
        const { app, db, cookie, fake, tasks, runBackground } = setupResult
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        failDispatch = true

        const response = await post(
          app,
          '/api/domains',
          { name: 'kept.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(await response.json()).toMatchObject({ name: 'kept.example' })
        expect(tasks).toHaveLength(1)
        await runBackground()

        expect(fake.calls).toHaveLength(0)
        expect(await recordsOf(db)).toMatchObject([{ status: 'pending', attempts: 0 }])
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_POST_WRITE_DISPATCH_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('dispatch failure secret')
      },
      slowTimeout.timeout,
    )

    it(
      'dispatches all 20 queued notifications across multiple batches after one create request',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()
        await db.run(
          `WITH RECURSIVE seq(n) AS (SELECT 2 UNION ALL SELECT n + 1 FROM seq WHERE n < 20)
           INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
           SELECT c.type, 'Webhook ' || seq.n, c.config_encrypted, c.hint, 1, c.created_at, c.updated_at
           FROM notification_channels AS c CROSS JOIN seq
           WHERE c.id = (SELECT MIN(id) FROM notification_channels)`,
        )
        const channels = await db.all<{ count: number }>(
          'SELECT COUNT(*) AS count FROM notification_channels WHERE enabled = 1',
        )
        expect(channels).toEqual([{ count: 20 }])

        const response = await post(
          app,
          '/api/domains',
          { name: 'fanout.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(tasks).toHaveLength(1)
        await runBackground()

        expect(fake.calls).toHaveLength(20)
        const records = await recordsOf(db)
        expect(records).toHaveLength(20)
        expect(records.map((record) => record.status)).toEqual(Array(20).fill('sent'))
        expect(records.map((record) => record.attempts)).toEqual(Array(20).fill(1))
      },
      slowTimeout.timeout,
    )

    it(
      'stops after 30 notifications in one background round and leaves the rest for the scheduled tick',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()
        await db.run(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 35)
           INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           SELECT (SELECT id FROM notification_channels ORDER BY id LIMIT 1), 'operation', 'bulk-' || n,
                  '{"title":"批量","lines":[]}', 'pending', 0, ?, NULL, ?, ?, NULL
           FROM seq`,
          [NOW, NOW, NOW],
        )

        const response = await app.request('/api/notification-settings', {
          method: 'PUT',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true }),
        })
        expect(response.status).toBe(200)
        expect(tasks).toHaveLength(1)
        await runBackground()

        expect(fake.calls).toHaveLength(30)
        const records = await db.all<{ event_key: string; status: string; attempts: number }>(
          "SELECT event_key, status, attempts FROM notification_records WHERE event_key LIKE 'bulk-%' ORDER BY id",
        )
        expect(records).toHaveLength(35)
        expect(records.filter((record) => record.status === 'sent')).toHaveLength(30)
        expect(records.filter((record) => record.status === 'pending')).toHaveLength(5)
        expect(
          records.filter((record) => record.status === 'pending').map((record) => record.attempts),
        ).toEqual([0, 0, 0, 0, 0])
      },
      slowTimeout.timeout,
    )

    it(
      'does not trigger background dispatch for 401, 404, 409, and 500 write responses',
      async () => {
        let failDomainInsert = false
        const { app, db, cookie, fake, tasks, runBackground } = await setup({
          wrapDb: (base) => ({
            run(sql, parameters) {
              if (failDomainInsert && sql.includes('INSERT INTO domains')) {
                return Promise.reject(new Error('server failure secret'))
              }
              return base.run(sql, parameters)
            },
            all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
              return base.all<T>(sql, parameters)
            },
          }),
        })
        vi.spyOn(console, 'error').mockImplementation(() => undefined)

        const unauthorized = await post(app, '/api/domains', {
          name: 'unauthorized.example',
          expires_on: '2030-01-01',
        })
        expect(unauthorized.status).toBe(401)
        expect(tasks).toHaveLength(0)

        const missing = await app.request('/api/domains/999999', {
          method: 'DELETE',
          headers: { cookie },
        })
        expect(missing.status).toBe(404)
        expect(tasks).toHaveLength(0)

        const created = await post(
          app,
          '/api/domains',
          { name: 'duplicate.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(created.status).toBe(201)
        await runBackground()
        fake.calls.length = 0
        tasks.length = 0

        const conflict = await post(
          app,
          '/api/domains',
          { name: 'duplicate.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(conflict.status).toBe(409)
        expect(tasks).toHaveLength(0)

        failDomainInsert = true
        const serverError = await post(
          app,
          '/api/domains',
          { name: 'boom.example', expires_on: '2030-01-01' },
          cookie,
        )
        failDomainInsert = false
        expect(serverError.status).toBe(500)
        expect(tasks).toHaveLength(0)
        expect(fake.calls).toHaveLength(0)
        expect(
          await db.all("SELECT event_key FROM notification_records WHERE event_key LIKE '%boom%'"),
        ).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'sends fresh notifications immediately without pulling a future retry forward',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()
        const retryAt = new Date(NOW_MS + 60 * 60 * 1000).toISOString()
        await db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           SELECT id, 'operation', 'future-retry', ?, 'pending', 1, ?, 'http_error', ?, ?, NULL
           FROM notification_channels ORDER BY id LIMIT 1`,
          [JSON.stringify({ title: '到期重试', lines: ['不应提前发送'] }), retryAt, NOW, NOW],
        )

        const response = await post(
          app,
          '/api/domains',
          { name: 'between-scans.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(tasks).toHaveLength(1)
        await runBackground()

        // 写入后的即时派发只发新通知，还没到 next_attempt_at 的重试不会被提前发送。
        expect(fake.calls).toHaveLength(1)
        expect(parseJson<WebhookBody>(String(fake.calls[0]?.init.body)).data.title).toBe(
          'Loom 关键操作',
        )
        const afterWrite = await recordsOf(db)
        expect(afterWrite).toHaveLength(2)
        expect(afterWrite.find((record) => record.event_key === 'future-retry')).toMatchObject({
          status: 'pending',
          attempts: 1,
          sent_at: null,
        })
        const fresh = afterWrite.find((record) => record.event_key !== 'future-retry')
        expect(fresh).toMatchObject({ status: 'sent', attempts: 1 })

        // 到了重试时间后由下一次定时扫描（或到期后的派发）正常发送，且不会重复。
        const tick = await runScheduledNotificationTick(db, new Date(NOW_MS + 60 * 60 * 1000), {
          fetch: fake.fetch,
        })
        expect(tick.dispatch).toMatchObject({ status: 'completed', sent: 1 })
        expect(fake.calls).toHaveLength(2)
        expect(parseJson<WebhookBody>(String(fake.calls[1]?.init.body)).data.title).toBe('到期重试')
        const retryRecord = (await recordsOf(db)).find(
          (record) => record.event_key === 'future-retry',
        )
        expect(retryRecord).toMatchObject({ status: 'sent', attempts: 2 })

        const again = await runScheduledNotificationTick(db, new Date(NOW_MS + 60 * 60 * 1000), {
          fetch: fake.fetch,
        })
        expect(again.dispatch).toMatchObject({ status: 'completed', sent: 0 })
        expect(fake.calls).toHaveLength(2)
      },
      slowTimeout.timeout,
    )

    it(
      'does not write task-log rows or schedule extra background tasks for channel setup and immediate dispatch',
      async () => {
        const { app, db, cookie, fake, tasks, runBackground } = await setup()
        const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
          throw new Error('old channel setup and immediate dispatch must use injected fetch only')
        })
        const taskLogCount = async () => {
          const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM task_log')
          return rows[0]?.count ?? 0
        }
        // 创建渠道、保存设置等既有接口流程不产生任务日志。
        expect(fake.calls).toHaveLength(0)
        expect(tasks).toHaveLength(0)
        expect(await taskLogCount()).toBe(0)

        const response = await post(
          app,
          '/api/domains',
          { name: 'immediate-no-task-log.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        expect(tasks).toHaveLength(1)
        await runBackground()
        expect(tasks).toHaveLength(0)
        expect(globalFetch).not.toHaveBeenCalled()
        expect(fake.calls).toHaveLength(1)
        const records = await recordsOf(db)
        expect(records).toMatchObject([{ status: 'sent', attempts: 1 }])
        expect(await taskLogCount()).toBe(0)

        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(tasks).toHaveLength(0)
        expect(await taskLogCount()).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'uses the injected notificationFetch instead of a throwing global fetch',
      async () => {
        const { app, db, cookie, fake, runBackground } = await setup()
        const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
          throw new Error('global fetch must not be called')
        })

        const response = await post(
          app,
          '/api/domains',
          { name: 'injected.example', expires_on: '2030-01-01' },
          cookie,
        )
        expect(response.status).toBe(201)
        await runBackground()

        expect(globalFetch).not.toHaveBeenCalled()
        expect(fake.calls).toHaveLength(1)
        const records = await recordsOf(db)
        expect(records).toMatchObject([{ status: 'sent', attempts: 1 }])
      },
      slowTimeout.timeout,
    )
  })
}
