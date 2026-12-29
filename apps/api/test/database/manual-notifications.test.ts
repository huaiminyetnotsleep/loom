import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, formatExpiryDays } from '@loom/contracts/domains'
import type { NotificationChannelType, NotificationContent } from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationChannelRecord,
} from '@loom/database/notifications'
import { taskLogs } from '@loom/database/task-logs'
import { createApp } from '../../src/app.js'
import { adaptNotificationContentForPreview } from '../../src/modules/notifications/adapters.js'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
  NOTIFICATION_CONFIG_KEY_SETTING,
} from '../../src/modules/notifications/config-crypto.js'
import { formatNotificationText } from '../../src/modules/notifications/content.js'
import { runDomainExpiryScanDetailed } from '../../src/modules/notifications/expiry-scan.js'
import { NOTIFICATION_SETTINGS_KEY } from '../../src/modules/notifications/service.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import { MANUAL_NOTIFICATION_MAX_CONCURRENCY } from '../../src/modules/task-logs/manual.js'
import {
  addDomain,
  countTable,
  createMutableClock,
  setNotificationSettings,
  wrapDatabase,
} from '../helpers/automatic.js'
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
const TODAY = '2026-12-27'
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const TOKEN_PATTERN = /^v1\.[A-Za-z0-9_-]{43}$/
const originalFetch = globalThis.fetch

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

interface FakeCall {
  url: string
  init: RequestInit
  body: string
}

type FakeHandler = (url: string, init: RequestInit) => Response | Promise<Response>
type FakeBeforeCall = (url: string) => Promise<void> | void

const createFakeFetch = () => {
  const calls: FakeCall[] = []
  let handler: FakeHandler = () => new Response('{"ok":true}', { status: 200 })
  let beforeCall: FakeBeforeCall | undefined
  let active = 0
  let maxActive = 0
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init.body === 'string' ? init.body : ''
    calls.push({ url, init, body })
    active += 1
    if (active > maxActive) maxActive = active
    try {
      if (beforeCall) await beforeCall(url)
      return await handler(url, init)
    } finally {
      active -= 1
    }
  }
  return {
    calls,
    fetch: fetchImpl,
    setHandler(next: FakeHandler) {
      handler = next
    },
    setBeforeCall(next: FakeBeforeCall | undefined) {
      beforeCall = next
    },
    get maxActive() {
      return maxActive
    },
  }
}

const parseJson = <T>(text: string): T => JSON.parse(text) as T

interface WebhookBody {
  id: string
  type: string
  created_at: string
  data: NotificationContent
}

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} manual notification backend`, () => {
    let fixture: Fixture | undefined
    let channelCounter = 0

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      globalThis.fetch = async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        throw new Error(`unexpected outbound fetch: ${url}`)
      }
    })

    afterEach(async () => {
      globalThis.fetch = originalFetch
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 45_000 } : {}

    const setup = async (options: { wrapDb?: (raw: Database) => Database } = {}) => {
      const created = await createFixture()
      fixture = created
      await applyFixtureMigrations(created.db)
      const rawDb = created.db
      const clock = createMutableClock(NOW_MS)
      const fake = createFakeFetch()
      const tasks: Promise<void>[] = []
      const db = options.wrapDb ? options.wrapDb(rawDb) : rawDb
      const app = createApp({
        db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: clock.now,
        operationLogCleanup: disabledCleanup,
        notificationFetch: fake.fetch,
        scheduleBackgroundTask: (task) => {
          tasks.push(task())
        },
      })
      const setupResponse = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setupResponse.status).toBe(201)
      const cookie = cookieOf(setupResponse)
      const runBackground = async () => {
        const pending = tasks.splice(0)
        await Promise.all(pending)
      }
      await runBackground()
      fake.calls.length = 0
      return { rawDb, db, app, clock, fake, tasks, runBackground, cookie }
    }

    type Ctx = Awaited<ReturnType<typeof setup>>

    const setClock = async (ctx: Ctx, ms: number) => {
      ctx.clock.setMs(ms)
      await ctx.rawDb.run('UPDATE auth_session SET expires_at = ?', [
        new Date(ms + 7 * DAY_MS).toISOString(),
      ])
    }

    const makeChannel = async (
      db: Database,
      spec: {
        type?: NotificationChannelType
        config?: unknown
        name?: string
        hint?: string
        enabled?: boolean
      } = {},
    ): Promise<NotificationChannelRecord> => {
      channelCounter += 1
      const type = spec.type ?? 'webhook'
      const config = spec.config ?? {
        url: `https://hooks.example.com/channel-${channelCounter}`,
      }
      const key = await getOrCreateNotificationConfigKey(db, NOW)
      if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
      const encrypted = await encryptNotificationConfig(config, key.key)
      return notificationChannels(db).create(
        {
          type,
          name: spec.name ?? `渠道${channelCounter}`,
          config_encrypted: encrypted,
          hint: spec.hint ?? `****${channelCounter}`,
          enabled: spec.enabled ?? true,
        },
        NOW,
      )
    }

    const setZone = (db: Database, zone = 'UTC') =>
      appSettings(db).set(SYSTEM_TIME_ZONE_KEY, JSON.stringify(zone), NOW)

    const manualPost = (
      ctx: Ctx,
      path: string,
      body: unknown,
      headers: Record<string, string> = {},
    ) => post(ctx.app, path, body, ctx.cookie, headers)

    const preview = async (ctx: Ctx, body: unknown, path = '/api/task-logs/manual/preview') => {
      const response = await manualPost(ctx, path, body)
      return { response, json: await response.json() }
    }

    const execute = async (ctx: Ctx, body: unknown, path = '/api/task-logs/manual/execute') => {
      const response = await manualPost(ctx, path, body)
      return { response, json: await response.json() }
    }

    const lookup = async (ctx: Ctx, requestId: string, trailingSlash = false) => {
      const response = await ctx.app.request(
        `/api/task-logs/manual/requests/${requestId}${trailingSlash ? '/' : ''}`,
        { headers: { cookie: ctx.cookie } },
      )
      return { response, json: await response.json() }
    }

    const taskLogCount = (db: Database) => countTable(db, 'task_log')
    const recordCount = (db: Database) => countTable(db, 'notification_records')
    const recordRows = (db: Database) =>
      db.all<Record<string, unknown>>('SELECT * FROM notification_records ORDER BY id ASC')
    const latestTaskLog = async (db: Database) => {
      const [row] = await db.all<{
        id: number
        task_type: string
        trigger_source: string
        runtime: string
        result: string
        error_code: string | null
        request_id: string | null
        planned_at: string | null
        started_at: string
        finished_at: string | null
        duration_ms: number | null
        steps: string | null
        channels: string | null
        summary: string | null
      }>('SELECT * FROM task_log ORDER BY id DESC LIMIT 1')
      if (!row) throw new Error('missing task_log row')
      return row
    }

    it(
      'preview is read-only, no-store, validates explicit selection and content, and rejects invalid bodies, auth and origin',
      async () => {
        const ctx = await setup()
        const ch1 = await makeChannel(ctx.rawDb, { name: '主 Webhook', hint: '****aaaa' })
        const ch2 = await makeChannel(ctx.rawDb)
        const ch3 = await makeChannel(ctx.rawDb, {
          type: 'telegram',
          config: {
            botToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi',
            chatId: '12345',
          },
          name: 'TG',
        })
        const ch4 = await makeChannel(ctx.rawDb, { enabled: false })
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          siteUrl: 'https://loom.example',
        })
        await setZone(ctx.rawDb)
        const before = {
          settings: await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key'),
          channels: await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id'),
          taskLogs: await taskLogCount(ctx.rawDb),
          records: await recordCount(ctx.rawDb),
        }

        for (const path of ['/api/task-logs/manual/preview', '/api/task-logs/manual/preview/']) {
          const unauth = await post(ctx.app, path, {
            task_type: 'manual_notification_test',
            channel_ids: [ch1.id],
          })
          expect(unauth.status).toBe(401)
          expect(await unauth.json()).toEqual({ error: 'unauthorized' })
        }
        const badOrigin = await manualPost(
          ctx,
          '/api/task-logs/manual/preview',
          { task_type: 'manual_notification_test', channel_ids: [ch1.id] },
          { origin: 'https://evil.example' },
        )
        expect(badOrigin.status).toBe(403)
        expect(await badOrigin.json()).toEqual({ error: 'origin_mismatch' })

        const disabled = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch4.id],
        })
        expect(disabled.response.status).toBe(409)
        expect(disabled.response.headers.get('cache-control')).toBe('no-store')
        expect(disabled.json).toEqual({ error: 'channel_disabled' })

        const missing = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, 999999],
        })
        expect(missing.response.status).toBe(404)
        expect(missing.response.headers.get('cache-control')).toBe('no-store')
        expect(missing.json).toEqual({ error: 'channel_not_found' })

        const selected = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch3.id, ch1.id, ch2.id],
        })
        expect(selected.response.status).toBe(200)
        expect(selected.response.headers.get('cache-control')).toBe('no-store')
        const previewBody = selected.json as {
          task_type: string
          channel_ids: number[]
          channels: {
            id: number
            type: string
            name: string
            hint: string
            content: NotificationContent
          }[]
          target_local_date: string | null
          domain_count: number | null
          skip_reason: string | null
          confirm_token: string
        }
        expect(Object.keys(previewBody).sort()).toEqual([
          'channel_ids',
          'channels',
          'confirm_token',
          'domain_count',
          'skip_reason',
          'target_local_date',
          'task_type',
        ])
        expect(previewBody.task_type).toBe('manual_notification_test')
        expect(previewBody.channel_ids).toEqual([ch1.id, ch2.id, ch3.id])
        expect(previewBody.channels.map((channel) => channel.id)).toEqual([ch1.id, ch2.id, ch3.id])
        for (const channel of previewBody.channels) {
          expect(Object.keys(channel).sort()).toEqual(['content', 'hint', 'id', 'name', 'type'])
        }
        expect(previewBody.channels[0]?.content).toEqual({
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
          url: 'https://loom.example/',
        })
        expect(previewBody.channels[2]?.content).toEqual({
          title: 'Loom 测试消息',
          lines: ['收到这条消息，说明「Telegram」的通知配置可以正常工作'],
          url: 'https://loom.example/',
        })
        expect(previewBody.target_local_date).toBeNull()
        expect(previewBody.domain_count).toBeNull()
        expect(previewBody.skip_reason).toBeNull()
        expect(TOKEN_PATTERN.test(previewBody.confirm_token)).toBe(true)
        const previewText = JSON.stringify(previewBody)
        expect(previewText).not.toContain('hooks.example.com')
        expect(previewText).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
        expect(previewText).not.toContain('config_encrypted')
        expect(previewText).not.toContain('v1:')

        const repeated = await preview(
          ctx,
          { task_type: 'manual_notification_test', channel_ids: [ch1.id, ch2.id, ch3.id] },
          '/api/task-logs/manual/preview/',
        )
        expect(repeated.response.status).toBe(200)
        expect((repeated.json as { confirm_token: string }).confirm_token).toBe(
          previewBody.confirm_token,
        )
        const single = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
        })
        expect(single.response.status).toBe(200)
        expect((single.json as { confirm_token: string }).confirm_token).not.toBe(
          previewBody.confirm_token,
        )

        const secret = 'secret-payload-must-not-echo'
        const invalidPreviews: unknown[] = [
          null,
          {},
          { task_type: 'manual_notification_test' },
          { task_type: 'manual_notification_test', channel_ids: [] },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id, ch1.id] },
          { task_type: 'manual_notification_test', channel_ids: [0] },
          { task_type: 'manual_notification_test', channel_ids: [-1] },
          { task_type: 'manual_notification_test', channel_ids: [1.5] },
          { task_type: 'manual_notification_test', channel_ids: ['1'] },
          {
            task_type: 'manual_notification_test',
            channel_ids: Array.from({ length: 21 }, (_, index) => index + 1),
          },
          { task_type: 'notification_tick', channel_ids: [ch1.id] },
          { task_type: 'cleanup', channel_ids: [ch1.id] },
          { task_type: 'manual_other', channel_ids: [ch1.id] },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id], url: secret },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id], config: { url: secret } },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id], message: secret },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id], date: TODAY },
          { task_type: 'manual_notification_test', channel_ids: [ch1.id], [secret]: secret },
        ]
        for (const body of invalidPreviews) {
          const result = await preview(ctx, body)
          expect(result.response.status).toBe(400)
          expect(result.response.headers.get('cache-control')).toBe('no-store')
          expect(result.json).toMatchObject({ error: 'invalid_input' })
          expect(JSON.stringify(result.json)).not.toContain(secret)
        }

        const testToken = previewBody.confirm_token
        const validExecute = {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-valid-0001',
          confirm_token: testToken,
        }
        const invalidExecutes: unknown[] = [
          { ...validExecute, request_id: undefined },
          { ...validExecute, request_id: 'short' },
          { ...validExecute, request_id: 'a'.repeat(129) },
          { ...validExecute, request_id: 'request 0001' },
          { ...validExecute, confirm_token: undefined },
          { ...validExecute, confirm_token: 'v1.short' },
          { ...validExecute, confirm_token: secret },
          { ...validExecute, url: secret },
          { ...validExecute, message: secret },
          { ...validExecute, target_local_date: TODAY },
          { ...validExecute, channel_ids: [] },
          { ...validExecute, channel_ids: [ch1.id, ch1.id] },
        ]
        for (const body of invalidExecutes) {
          const result = await execute(ctx, body)
          expect(result.response.status).toBe(400)
          expect(result.response.headers.get('cache-control')).toBe('no-store')
          expect(result.json).toMatchObject({ error: 'invalid_input' })
          expect(JSON.stringify(result.json)).not.toContain(secret)
        }
        const malformed = await ctx.app.request('/api/task-logs/manual/preview', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ctx.cookie },
          body: '{',
        })
        expect(malformed.status).toBe(400)
        expect(await malformed.json()).toMatchObject({ error: 'invalid_input' })

        const unauthExecute = await post(ctx.app, '/api/task-logs/manual/execute', validExecute)
        expect(unauthExecute.status).toBe(401)
        const unauthLookup = await ctx.app.request(
          '/api/task-logs/manual/requests/request-valid-0001',
        )
        expect(unauthLookup.status).toBe(401)
        const lookupBadOriginPost = await manualPost(
          ctx,
          '/api/task-logs/manual/execute/',
          validExecute,
          { origin: 'https://evil.example' },
        )
        expect(lookupBadOriginPost.status).toBe(403)

        expect(ctx.tasks).toHaveLength(0)
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(0)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        expect(await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')).toEqual(
          before.settings,
        )
        expect(await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id')).toEqual(
          before.channels,
        )
      },
      slowTimeout.timeout,
    )

    it(
      'executes standard test notifications, stores manual logs, replays exact request ids, and rejects conflicts or expired ids',
      async () => {
        const ctx = await setup()
        const ch1 = await makeChannel(ctx.rawDb)
        const ch2 = await makeChannel(ctx.rawDb)
        // 总开关关闭也不影响测试消息。
        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const previewed = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, ch2.id],
        })
        expect(previewed.response.status).toBe(200)
        const token = (previewed.json as { confirm_token: string }).confirm_token

        const first = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, ch2.id],
          request_id: 'request-test-0001',
          confirm_token: token,
        })
        expect(first.response.status).toBe(200)
        expect(first.response.headers.get('cache-control')).toBe('no-store')
        const firstBody = first.json as {
          task_log: {
            id: number
            task_type: string
            trigger_source: string
            runtime: string
            result: string
            error_code: string | null
            planned_at: string | null
            started_at: string
            finished_at: string | null
            duration_ms: number | null
            steps: unknown
            channels: {
              channel_id: number
              type: string
              status: string
              error_code: string | null
            }[]
            summary: Record<string, unknown>
          }
          replayed: boolean
        }
        expect(firstBody.replayed).toBe(false)
        expect(firstBody.task_log).toMatchObject({
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          result: 'success',
          error_code: null,
          planned_at: null,
          started_at: NOW,
          finished_at: NOW,
          duration_ms: 0,
          steps: null,
        })
        expect(firstBody.task_log.channels).toEqual([
          { channel_id: ch1.id, type: 'webhook', status: 'sent', error_code: null },
          { channel_id: ch2.id, type: 'webhook', status: 'sent', error_code: null },
        ])
        expect(firstBody.task_log.summary).toEqual({
          reason_code: null,
          target_local_date: null,
          domain_count: null,
          inserted: null,
          released: null,
          exhausted: null,
          sent: 2,
          failed: 0,
          retried: null,
          expired: null,
          skipped: null,
          processing_errors: null,
          deleted: null,
          batches: null,
          complete: null,
        })

        expect(ctx.fake.calls).toHaveLength(2)
        expect(ctx.fake.calls.map((call) => call.url).sort()).toEqual(
          [
            `https://hooks.example.com/channel-${channelCounter - 1}`,
            `https://hooks.example.com/channel-${channelCounter}`,
          ].sort(),
        )
        for (const call of ctx.fake.calls) {
          const body = parseJson<WebhookBody>(call.body)
          const channelId = call.url.endsWith(`channel-${channelCounter}`) ? ch2.id : ch1.id
          expect(body.type).toBe('test')
          expect(body.created_at).toBe(NOW)
          expect(body.id).toBe(`manual-${firstBody.task_log.id}-${channelId}`)
          expect(new Headers(call.init.headers).get('webhook-id')).toBe(body.id)
          expect(body.data).toEqual({
            title: 'Loom 测试消息',
            lines: ['收到这条消息，说明「Webhook」的通知配置可以正常工作'],
          })
        }
        expect(ctx.tasks).toHaveLength(0)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        const rawRow = await latestTaskLog(ctx.rawDb)
        expect(rawRow).toMatchObject({
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          result: 'success',
          error_code: null,
          request_id: 'request-test-0001',
          planned_at: null,
          started_at: NOW,
          finished_at: NOW,
          duration_ms: 0,
          steps: null,
        })
        expect(JSON.parse(rawRow.channels ?? '[]')).toEqual(firstBody.task_log.channels)

        const replay = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch2.id, ch1.id],
          request_id: 'request-test-0001',
          confirm_token: token,
        })
        expect(replay.response.status).toBe(200)
        expect((replay.json as { replayed: boolean }).replayed).toBe(true)
        expect((replay.json as { task_log: { id: number } }).task_log.id).toBe(
          firstBody.task_log.id,
        )
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        const fresh = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, ch2.id],
          request_id: 'request-test-0002',
          confirm_token: token,
        })
        expect(fresh.response.status).toBe(200)
        expect((fresh.json as { replayed: boolean }).replayed).toBe(false)
        expect((fresh.json as { task_log: { id: number } }).task_log.id).not.toBe(
          firstBody.task_log.id,
        )
        expect(ctx.fake.calls).toHaveLength(4)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        const singlePreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
        })
        const singleToken = (singlePreview.json as { confirm_token: string }).confirm_token
        const channelConflict = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-test-0001',
          confirm_token: singleToken,
        })
        expect(channelConflict.response.status).toBe(409)
        expect(channelConflict.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(4)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true })
        await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))
        const digestPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id],
        })
        const digestToken = (digestPreview.json as { confirm_token: string }).confirm_token
        const typeConflict = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id],
          request_id: 'request-test-0001',
          confirm_token: digestToken,
        })
        expect(typeConflict.response.status).toBe(409)
        expect(typeConflict.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(4)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        const oldId = await taskLogs(ctx.rawDb).insertStart({
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          planned_at: null,
          request_id: 'request-old-0001',
          started_at: new Date(NOW_MS - 30 * DAY_MS - 1000).toISOString(),
        })
        expect(oldId).not.toBeNull()
        const expiredReuse = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-old-0001',
          confirm_token: singleToken,
        })
        expect(expiredReuse.response.status).toBe(409)
        expect(expiredReuse.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(4)
        expect(await taskLogCount(ctx.rawDb)).toBe(3)
      },
      slowTimeout.timeout,
    )

    it(
      'serializes concurrent executes with the same request id: one winner, one outbound set, in-progress and replay outcomes',
      async () => {
        const ctx = await setup()
        const ch1 = await makeChannel(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const previewed = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
        })
        const token = (previewed.json as { confirm_token: string }).confirm_token

        let reachedResolve!: () => void
        const reached = new Promise<void>((resolve) => {
          reachedResolve = resolve
        })
        let releaseResolve!: () => void
        const gate = new Promise<void>((resolve) => {
          releaseResolve = resolve
        })
        let gateArmed = true
        ctx.fake.setBeforeCall(async () => {
          if (!gateArmed) return
          gateArmed = false
          reachedResolve()
          await gate
        })

        const body = {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-concurrent-01',
          confirm_token: token,
        }
        const firstPromise = manualPost(ctx, '/api/task-logs/manual/execute', body)
        await reached
        expect(ctx.fake.calls).toHaveLength(1)

        const second = await execute(ctx, body)
        expect(second.response.status).toBe(409)
        expect(second.json).toMatchObject({
          error: 'request_in_progress',
          existing_task_log_id: expect.any(Number),
        })
        const existingId = (second.json as { existing_task_log_id: number }).existing_task_log_id
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        ctx.fake.setBeforeCall(undefined)
        releaseResolve()
        const first = await firstPromise
        expect(first.status).toBe(200)
        const firstBody = await first.json()
        expect(firstBody).toMatchObject({
          replayed: false,
          task_log: { id: existingId, result: 'success', trigger_source: 'manual' },
        })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        const replay = await execute(ctx, body, '/api/task-logs/manual/execute/')
        expect(replay.response.status).toBe(200)
        expect(replay.json).toMatchObject({
          replayed: true,
          task_log: { id: existingId, result: 'success' },
        })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(ctx.tasks).toHaveLength(0)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'builds domain expiry digests for server today with the 17 reminder nodes, sorting, truncation and site link, ignoring automatic reminder time',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          reminderTime: '23:59',
          siteUrl: 'https://loom.example',
        })

        const misses = [31, 29, 15, 13, 8, -8]
        for (const daysLeft of misses) {
          await addDomain(ctx.rawDb, `miss-${daysLeft}.example`, addDays(TODAY, daysLeft))
        }
        const nodeOrder = [14, 0, 30, 7, -7, 3, 1, 6, -1, 2, 5, 4, -2, -6, -3, -5, -4]
        const namesByDays = new Map<number, string>()
        for (const daysLeft of nodeOrder) {
          const name = `node-${daysLeft}.example`
          namesByDays.set(daysLeft, name)
          await addDomain(ctx.rawDb, name, addDays(TODAY, daysLeft))
        }

        const firstPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(firstPreview.response.status).toBe(200)
        const firstBody = firstPreview.json as {
          target_local_date: string | null
          domain_count: number | null
          skip_reason: string | null
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(firstBody.target_local_date).toBe(TODAY)
        expect(firstBody.domain_count).toBe(17)
        expect(firstBody.skip_reason).toBeNull()
        expect(firstBody.channels[0]?.content).toEqual({
          title: '域名到期提醒（共 17 个）',
          lines: [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 14, 30].map(
            (daysLeft) => `${namesByDays.get(daysLeft)}：${formatExpiryDays(daysLeft)}`,
          ),
          url: 'https://loom.example/',
        })

        for (let index = 0; index < 35; index += 1) {
          await addDomain(ctx.rawDb, `extra-${index}.example`, addDays(TODAY, 0))
        }
        const truncatedPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(truncatedPreview.response.status).toBe(200)
        const truncatedBody = truncatedPreview.json as {
          domain_count: number | null
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(truncatedBody.domain_count).toBe(52)
        const content = truncatedBody.channels[0]?.content
        expect(content?.title).toBe('域名到期提醒（共 52 个）')
        expect(content?.url).toBe('https://loom.example/')
        expect(content?.lines).toHaveLength(51)
        expect(content?.lines[0]).toBe(`node--7.example：${formatExpiryDays(-7)}`)
        expect(content?.lines[6]).toBe(`node--1.example：${formatExpiryDays(-1)}`)
        expect(content?.lines[7]).toBe(`node-0.example：${formatExpiryDays(0)}`)
        expect(content?.lines[8]).toBe(`extra-0.example：${formatExpiryDays(0)}`)
        expect(content?.lines[42]).toBe(`extra-34.example：${formatExpiryDays(0)}`)
        expect(content?.lines[43]).toBe(`node-1.example：${formatExpiryDays(1)}`)
        expect(content?.lines[49]).toBe(`node-7.example：${formatExpiryDays(7)}`)
        expect(content?.lines[50]).toBe('……等共 52 个域名')
        expect(truncatedBody.confirm_token).not.toBe(firstBody.confirm_token)

        expect(ctx.tasks).toHaveLength(0)
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(0)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'rejects stale confirmations after midnight or timezone changes and records no-work summarization',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true, reminderTime: '09:00' })
        await addDomain(ctx.rawDb, 'day14.example', addDays(TODAY, 14))

        await setClock(ctx, Date.parse('2026-12-27T23:30:00.000Z'))
        const day1 = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(day1.response.status).toBe(200)
        const day1Body = day1.json as {
          target_local_date: string
          domain_count: number
          confirm_token: string
        }
        expect(day1Body.target_local_date).toBe('2026-12-27')
        expect(day1Body.domain_count).toBe(1)

        await setClock(ctx, Date.parse('2026-12-28T00:05:00.000Z'))
        const stale = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-day-stale',
          confirm_token: day1Body.confirm_token,
        })
        expect(stale.response.status).toBe(409)
        expect(stale.json).toEqual({ error: 'confirmation_stale' })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(0)

        const noWorkPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(noWorkPreview.response.status).toBe(200)
        const noWorkBody = noWorkPreview.json as {
          target_local_date: string
          domain_count: number
          skip_reason: string
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(noWorkBody).toMatchObject({
          target_local_date: '2026-12-28',
          domain_count: 0,
          skip_reason: 'no_due_domains',
        })
        expect(noWorkBody.channels[0]?.content).toBeNull()
        const noWork = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-day-nowork',
          confirm_token: noWorkBody.confirm_token,
        })
        expect(noWork.response.status).toBe(200)
        expect(noWork.json).toMatchObject({
          replayed: false,
          task_log: {
            task_type: 'manual_domain_expiry_reminder',
            result: 'no_work',
            error_code: null,
            channels: null,
            summary: {
              reason_code: 'no_due_domains',
              target_local_date: '2026-12-28',
              domain_count: 0,
              sent: null,
              failed: null,
            },
          },
        })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        await addDomain(ctx.rawDb, 'day30.example', addDays('2026-12-28', 30))
        await setClock(ctx, Date.parse('2026-12-28T02:00:00.000Z'))
        const beforeZone = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(beforeZone.response.status).toBe(200)
        const beforeZoneBody = beforeZone.json as {
          target_local_date: string
          domain_count: number
          confirm_token: string
        }
        expect(beforeZoneBody).toMatchObject({
          target_local_date: '2026-12-28',
          domain_count: 1,
        })

        await setZone(ctx.rawDb, 'Asia/Shanghai')
        const zoneStale = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-zone-stale',
          confirm_token: beforeZoneBody.confirm_token,
        })
        expect(zoneStale.response.status).toBe(409)
        expect(zoneStale.json).toEqual({ error: 'confirmation_stale' })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        const afterZone = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(afterZone.response.status).toBe(200)
        const afterZoneBody = afterZone.json as {
          target_local_date: string
          domain_count: number
          confirm_token: string
          channels: { content: NotificationContent | null }[]
        }
        expect(afterZoneBody).toMatchObject({
          target_local_date: '2026-12-28',
          domain_count: 1,
        })
        expect(afterZoneBody.confirm_token).not.toBe(beforeZoneBody.confirm_token)
        expect(afterZoneBody.channels[0]?.content).toEqual({
          title: '域名到期提醒（共 1 个）',
          lines: [`day30.example：${formatExpiryDays(30)}`],
        })
        const sent = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-zone-ok',
          confirm_token: afterZoneBody.confirm_token,
        })
        expect(sent.response.status).toBe(200)
        expect(sent.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'success',
            channels: [{ channel_id: ch.id, type: 'webhook', status: 'sent', error_code: null }],
            summary: {
              target_local_date: '2026-12-28',
              domain_count: 1,
              sent: 1,
              failed: 0,
            },
          },
        })
        expect(ctx.fake.calls).toHaveLength(1)
        const delivered = parseJson<WebhookBody>(ctx.fake.calls[0]?.body ?? '{}')
        expect(delivered.type).toBe('domain_expiry_digest')
        expect(delivered.data).toEqual({
          title: '域名到期提醒（共 1 个）',
          lines: [`day30.example：${formatExpiryDays(30)}`],
        })

        // Asia/Shanghai 的当地日期比 UTC 先进入下一天。
        await setClock(ctx, Date.parse('2026-12-28T17:30:00.000Z'))
        await addDomain(ctx.rawDb, 'local-next-day.example', addDays('2026-12-29', 14))
        const localNextDay = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(localNextDay.response.status).toBe(200)
        const localNextDayBody = localNextDay.json as {
          target_local_date: string
          domain_count: number
          confirm_token: string
          channels: { content: NotificationContent | null }[]
        }
        expect(localNextDayBody).toMatchObject({
          target_local_date: '2026-12-29',
          domain_count: 1,
          skip_reason: null,
        })
        expect(localNextDayBody.channels[0]?.content?.lines).toEqual([
          `local-next-day.example：${formatExpiryDays(14)}`,
        ])
        const localExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-local-day-ok',
          confirm_token: localNextDayBody.confirm_token,
        })
        expect(localExec.response.status).toBe(200)
        expect(localExec.json).toMatchObject({
          task_log: {
            result: 'success',
            summary: { target_local_date: '2026-12-29', domain_count: 1, sent: 1 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'binds domain expiry only to the master switch, ignores critical-operation categories, keeps tests independent, and safely logs corrupt settings or timezone failures',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))
        await appSettings(ctx.rawDb).set(SYSTEM_TIME_ZONE_KEY, JSON.stringify('Mars/Phobos'), NOW)
        await setNotificationSettings(ctx.rawDb, { enabled: false })

        const disabledPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(disabledPreview.response.status).toBe(200)
        const disabledBody = disabledPreview.json as {
          skip_reason: string
          target_local_date: string | null
          domain_count: number | null
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(disabledBody).toMatchObject({
          skip_reason: 'disabled',
          target_local_date: null,
          domain_count: null,
        })
        expect(disabledBody.channels[0]?.content).toBeNull()
        const disabledExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-disabled-01',
          confirm_token: disabledBody.confirm_token,
        })
        expect(disabledExec.response.status).toBe(200)
        expect(disabledExec.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'skipped',
            error_code: null,
            channels: null,
            summary: {
              reason_code: 'disabled',
              target_local_date: null,
              domain_count: null,
              sent: null,
              failed: null,
            },
          },
        })
        expect(ctx.fake.calls).toHaveLength(0)

        // 总开关开启时，即使关键操作通知的 domains 类别关闭，手动到期提醒仍正常预览和执行。
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          categories: { auth: true, domains: false, sites: true, accounts: true },
        })
        const categoryPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(categoryPreview.response.status).toBe(200)
        const categoryBody = categoryPreview.json as {
          skip_reason: string | null
          target_local_date: string | null
          domain_count: number | null
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(categoryBody).toMatchObject({
          skip_reason: null,
          target_local_date: TODAY,
          domain_count: 1,
        })
        expect(categoryBody.channels[0]?.content).toEqual({
          title: '域名到期提醒（共 1 个）',
          lines: [`hit.example：${formatExpiryDays(30)}`],
        })

        // 仅切换关键操作类别不改变确认令牌，也不会使预览后的确认过期。
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          categories: { auth: true, domains: true, sites: true, accounts: true },
        })
        const categoryToggledPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(categoryToggledPreview.response.status).toBe(200)
        const categoryToggledBody = categoryToggledPreview.json as { confirm_token: string }
        expect(categoryToggledBody.confirm_token).toBe(categoryBody.confirm_token)
        const categoryExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-category-ok',
          confirm_token: categoryBody.confirm_token,
        })
        expect(categoryExec.response.status).toBe(200)
        expect(categoryExec.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'success',
            channels: [{ channel_id: ch.id, type: 'webhook', status: 'sent', error_code: null }],
            summary: { target_local_date: TODAY, domain_count: 1, sent: 1, failed: 0 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(1)

        // 总开关仍双向绑定：预览后关闭或开启总开关都使旧确认过期且不写任务、不外呼。
        const masterOnPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(masterOnPreview.response.status).toBe(200)
        const masterOnBody = masterOnPreview.json as { confirm_token: string }
        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const disabledAfterPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(disabledAfterPreview.response.status).toBe(200)
        const disabledAfterBody = disabledAfterPreview.json as {
          skip_reason: string | null
          confirm_token: string
        }
        expect(disabledAfterBody.skip_reason).toBe('disabled')
        expect(disabledAfterBody.confirm_token).not.toBe(masterOnBody.confirm_token)
        const staleAfterDisabled = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-master-off-stale',
          confirm_token: masterOnBody.confirm_token,
        })
        expect(staleAfterDisabled.response.status).toBe(409)
        expect(staleAfterDisabled.json).toEqual({ error: 'confirmation_stale' })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        await setNotificationSettings(ctx.rawDb, { enabled: true })
        const enabledPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(enabledPreview.response.status).toBe(200)
        const enabledBody = enabledPreview.json as { confirm_token: string }
        expect(enabledBody.confirm_token).not.toBe(disabledAfterBody.confirm_token)
        const staleAfterEnabled = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-master-on-stale',
          confirm_token: disabledAfterBody.confirm_token,
        })
        expect(staleAfterEnabled.response.status).toBe(409)
        expect(staleAfterEnabled.json).toEqual({ error: 'confirmation_stale' })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        await setNotificationSettings(ctx.rawDb, {
          enabled: false,
          categories: { auth: false, domains: false, sites: false, accounts: false },
        })
        const testPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        expect(testPreview.response.status).toBe(200)
        const testBody = testPreview.json as {
          skip_reason: string | null
          channels: { content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(testBody.skip_reason).toBeNull()
        expect(testBody.channels[0]?.content?.title).toBe('Loom 测试消息')
        const testExec = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-test-off',
          confirm_token: testBody.confirm_token,
        })
        expect(testExec.response.status).toBe(200)
        expect(testExec.json).toMatchObject({
          task_log: {
            task_type: 'manual_notification_test',
            result: 'success',
            channels: [{ channel_id: ch.id, type: 'webhook', status: 'sent', error_code: null }],
            summary: { target_local_date: null, domain_count: null, sent: 1, failed: 0 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(3)

        await setZone(ctx.rawDb, 'Mars/Phobos')
        await setNotificationSettings(ctx.rawDb, { enabled: true })
        const zonePreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(zonePreview.response.status).toBe(500)
        expect(zonePreview.response.headers.get('cache-control')).toBe('no-store')
        expect(zonePreview.json).toEqual({ error: 'system_timezone_corrupted' })
        const zoneExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-zone-corrupt',
          confirm_token: `v1.${'B'.repeat(43)}`,
        })
        expect(zoneExec.response.status).toBe(500)
        expect(zoneExec.json).toMatchObject({
          error: 'system_timezone_corrupted',
          task_log_id: expect.any(Number),
        })
        const zoneRow = await latestTaskLog(ctx.rawDb)
        expect(zoneRow).toMatchObject({
          task_type: 'manual_domain_expiry_reminder',
          result: 'failed',
          error_code: 'timezone_corrupted',
          channels: null,
        })
        expect(JSON.parse(zoneRow.summary ?? '{}')).toMatchObject({
          reason_code: null,
          target_local_date: null,
          domain_count: null,
          sent: null,
          failed: null,
        })
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(4)

        await appSettings(ctx.rawDb).set(NOTIFICATION_SETTINGS_KEY, '["corrupted"]', NOW)
        const corruptedTest = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        expect(corruptedTest.response.status).toBe(500)
        expect(corruptedTest.json).toEqual({ error: 'settings_corrupted' })
        const corruptedDigest = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(corruptedDigest.response.status).toBe(500)
        expect(corruptedDigest.json).toEqual({ error: 'settings_corrupted' })
        const settingsExec = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-settings-bad',
          confirm_token: testBody.confirm_token,
        })
        expect(settingsExec.response.status).toBe(500)
        expect(settingsExec.json).toMatchObject({
          error: 'settings_corrupted',
          task_log_id: expect.any(Number),
        })
        const settingsRow = await latestTaskLog(ctx.rawDb)
        expect(settingsRow).toMatchObject({
          task_type: 'manual_notification_test',
          result: 'failed',
          error_code: 'settings_corrupted',
          channels: null,
        })
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(5)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'delivers to selected channels with bounded concurrency and records partial and all-failed per-channel results without retries',
      async () => {
        const ctx = await setup()
        const urlA = 'https://hooks.example.com/partial-a'
        const urlB = 'https://hooks.example.com/partial-b'
        const urlD = 'https://hooks.example.com/partial-d'
        const urlE = 'https://hooks.example.com/partial-e'
        const urlF = 'https://hooks.example.com/partial-f'
        const botToken = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'
        const ch1 = await makeChannel(ctx.rawDb, { config: { url: urlA } })
        const ch2 = await makeChannel(ctx.rawDb, { config: { url: urlB } })
        const ch3 = await makeChannel(ctx.rawDb, {
          type: 'telegram',
          config: { botToken, chatId: '12345' },
        })
        const ch4 = await makeChannel(ctx.rawDb, { config: { url: urlD } })
        const ch5 = await makeChannel(ctx.rawDb, { config: { url: urlE } })
        const ch6 = await makeChannel(ctx.rawDb, { config: { url: urlF } })
        await setNotificationSettings(ctx.rawDb, { enabled: false })

        const partialPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch4.id, ch2.id, ch1.id, ch3.id],
        })
        expect(partialPreview.response.status).toBe(200)
        const previewBody = partialPreview.json as {
          channel_ids: number[]
          channels: { id: number; content: NotificationContent }[]
          confirm_token: string
        }
        expect(previewBody.channel_ids).toEqual([ch1.id, ch2.id, ch3.id, ch4.id])
        const expectedContent = new Map(
          previewBody.channels.map((channel) => [channel.id, channel.content]),
        )
        ctx.fake.setHandler((url) => {
          if (url === urlA) return new Response('{"ok":true}', { status: 200 })
          if (url === urlB) return new Response('fail', { status: 500 })
          if (url.includes('api.telegram.org')) {
            return new Response('{"ok":true}', { status: 200 })
          }
          if (url === urlD) return new Response('denied', { status: 403 })
          return new Response('{}', { status: 200 })
        })

        const partial = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch4.id, ch2.id, ch1.id, ch3.id],
          request_id: 'request-partial-01',
          confirm_token: previewBody.confirm_token,
        })
        expect(partial.response.status).toBe(200)
        const partialBody = partial.json as {
          task_log: {
            id: number
            result: string
            error_code: string | null
            channels: {
              channel_id: number
              type: string
              status: string
              error_code: string | null
            }[]
            summary: Record<string, unknown>
          }
        }
        expect(partialBody.task_log).toMatchObject({
          result: 'partial',
          error_code: null,
          channels: [
            { channel_id: ch1.id, type: 'webhook', status: 'sent', error_code: null },
            { channel_id: ch2.id, type: 'webhook', status: 'failed', error_code: 'http_error' },
            { channel_id: ch3.id, type: 'telegram', status: 'sent', error_code: null },
            { channel_id: ch4.id, type: 'webhook', status: 'failed', error_code: 'rejected' },
          ],
          summary: {
            sent: 2,
            failed: 2,
            target_local_date: null,
            domain_count: null,
            reason_code: null,
          },
        })
        expect(ctx.fake.calls).toHaveLength(4)
        expect(ctx.fake.maxActive).toBeLessThanOrEqual(MANUAL_NOTIFICATION_MAX_CONCURRENCY)
        const callsByUrl = new Map(ctx.fake.calls.map((call) => [call.url, call]))
        const webhookCall = callsByUrl.get(urlA)
        expect(webhookCall).toBeDefined()
        const webhookBody = parseJson<WebhookBody>(webhookCall?.body ?? '{}')
        expect(webhookBody.type).toBe('test')
        expect(webhookBody.id).toBe(`manual-${partialBody.task_log.id}-${ch1.id}`)
        expect(webhookBody.data).toEqual(expectedContent.get(ch1.id))
        expect(parseJson<WebhookBody>(callsByUrl.get(urlB)?.body ?? '{}').data).toEqual(
          expectedContent.get(ch2.id),
        )
        expect(parseJson<WebhookBody>(callsByUrl.get(urlD)?.body ?? '{}').data).toEqual(
          expectedContent.get(ch4.id),
        )
        const telegramCall = callsByUrl.get(`https://api.telegram.org/bot${botToken}/sendMessage`)
        expect(telegramCall).toBeDefined()
        const telegramBody = parseJson<{ chat_id: string; text: string }>(
          telegramCall?.body ?? '{}',
        )
        expect(telegramBody.chat_id).toBe('12345')
        expect(telegramBody.text).toContain('Loom 测试消息')
        expect(telegramBody.text).toContain('Telegram')
        expect(ctx.tasks).toHaveLength(0)
        expect(await recordCount(ctx.rawDb)).toBe(0)

        const failPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch6.id, ch4.id, ch5.id, ch2.id],
        })
        expect(failPreview.response.status).toBe(200)
        const failToken = (failPreview.json as { confirm_token: string }).confirm_token
        ctx.fake.setHandler((url) => {
          if (url === urlB) return new Response('fail', { status: 500 })
          if (url === urlD) return new Response('denied', { status: 403 })
          if (url === urlE) throw new TypeError('network down')
          if (url === urlF) return new Response('timeout', { status: 408 })
          return new Response('{}', { status: 200 })
        })
        const failed = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch6.id, ch4.id, ch5.id, ch2.id],
          request_id: 'request-allfail-01',
          confirm_token: failToken,
        })
        expect(failed.response.status).toBe(200)
        expect(failed.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'failed',
            error_code: 'http_error',
            channels: [
              { channel_id: ch2.id, type: 'webhook', status: 'failed', error_code: 'http_error' },
              { channel_id: ch4.id, type: 'webhook', status: 'failed', error_code: 'rejected' },
              { channel_id: ch5.id, type: 'webhook', status: 'failed', error_code: 'network' },
              { channel_id: ch6.id, type: 'webhook', status: 'failed', error_code: 'timeout' },
            ],
            summary: { sent: 0, failed: 4, target_local_date: null, domain_count: null },
          },
        })
        expect(ctx.fake.calls).toHaveLength(8)
        expect(ctx.fake.maxActive).toBeLessThanOrEqual(MANUAL_NOTIFICATION_MAX_CONCURRENCY)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'blocks outbound on log write failure, re-verifies channel state before send, returns result_unknown on settlement failure, and logs safe settings/storage failures',
      async () => {
        const controls = {
          failInsert: false,
          failUpdate: false,
          failPair: false,
          failDomains: false,
          channelGets: 0,
          mutateAt: 0,
        }
        const ctx = await setup({
          wrapDb: (raw) =>
            wrapDatabase(raw, {
              all: async (sql, parameters, next) => {
                if (controls.failInsert && sql.includes('INSERT INTO task_log')) {
                  throw new Error('injected insert failure')
                }
                if (controls.failUpdate && sql.includes('UPDATE task_log')) {
                  throw new Error('injected update failure')
                }
                if (controls.failPair && sql.includes('FROM app_settings WHERE key IN (?, ?)')) {
                  throw new Error('injected settings failure')
                }
                if (controls.failDomains && sql.includes('FROM domains ORDER BY id ASC')) {
                  throw new Error('injected domains failure')
                }
                if (sql.includes('FROM notification_channels WHERE id')) {
                  controls.channelGets += 1
                  if (
                    controls.channelGets === controls.mutateAt &&
                    parameters !== undefined &&
                    typeof parameters[0] === 'number'
                  ) {
                    await raw.run(
                      "UPDATE notification_channels SET hint = 'tampered-hint', updated_at = ? WHERE id = ?",
                      ['2026-12-27T10:00:05.000Z', parameters[0]],
                    )
                  }
                }
                return next()
              },
            }),
        })

        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true })
        await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))

        const logFailPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        const logFailToken = (logFailPreview.json as { confirm_token: string }).confirm_token
        controls.failInsert = true
        const logFail = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-log-fail-01',
          confirm_token: logFailToken,
        })
        expect(logFail.response.status).toBe(500)
        expect(logFail.json).toEqual({ error: 'storage_error' })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(0)
        controls.failInsert = false

        const tamperPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        const tamperToken = (tamperPreview.json as { confirm_token: string }).confirm_token
        controls.channelGets = 0
        controls.mutateAt = 3
        const tampered = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-tamper-01',
          confirm_token: tamperToken,
        })
        expect(controls.channelGets).toBe(3)
        expect(tampered.response.status).toBe(200)
        expect(tampered.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'failed',
            error_code: 'invalid_config',
            channels: [
              {
                channel_id: ch.id,
                type: 'webhook',
                status: 'failed',
                error_code: 'invalid_config',
              },
            ],
            summary: { sent: 0, failed: 1 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        controls.mutateAt = 0

        const settlePreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        const settleToken = (settlePreview.json as { confirm_token: string }).confirm_token
        controls.failUpdate = true
        const settlement = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-settle-01',
          confirm_token: settleToken,
        })
        expect(settlement.response.status).toBe(500)
        expect(settlement.json).toMatchObject({
          error: 'result_unknown',
          task_log_id: expect.any(Number),
        })
        const settleId = (settlement.json as { task_log_id: number }).task_log_id
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)
        const runningRow = await latestTaskLog(ctx.rawDb)
        expect(runningRow).toMatchObject({
          id: settleId,
          result: 'running',
          error_code: null,
          channels: null,
          summary: null,
        })
        const runningLookup = await lookup(ctx, 'request-settle-01')
        expect(runningLookup.response.status).toBe(200)
        expect(runningLookup.response.headers.get('cache-control')).toBe('no-store')
        expect(runningLookup.json).toMatchObject({
          id: settleId,
          result: 'running',
          trigger_source: 'manual',
          runtime: 'node',
          channels: null,
          summary: null,
        })
        const inProgressReplay = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-settle-01',
          confirm_token: settleToken,
        })
        expect(inProgressReplay.response.status).toBe(409)
        expect(inProgressReplay.json).toEqual({
          error: 'request_in_progress',
          existing_task_log_id: settleId,
        })
        expect(ctx.fake.calls).toHaveLength(1)

        ctx.clock.advance(60 * 60 * 1000 + 1)
        const unknownLookup = await lookup(ctx, 'request-settle-01')
        expect(unknownLookup.response.status).toBe(200)
        expect(unknownLookup.json).toMatchObject({
          id: settleId,
          result: 'unknown',
          channels: null,
        })
        const unknownReplay = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-settle-01',
          confirm_token: settleToken,
        })
        expect(unknownReplay.response.status).toBe(409)
        expect(unknownReplay.json).toEqual({
          error: 'request_conflict',
          existing_task_log_id: settleId,
        })
        expect(ctx.fake.calls).toHaveLength(1)
        const stillRunning = await ctx.rawDb.all<{ result: string }>(
          'SELECT result FROM task_log WHERE id = ?',
          [settleId],
        )
        expect(stillRunning[0]?.result).toBe('running')
        controls.failUpdate = false

        controls.failPair = true
        const pairPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(pairPreview.response.status).toBe(500)
        expect(pairPreview.json).toEqual({ error: 'settings_unavailable' })
        const pairExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-settings-unavailable',
          confirm_token: `v1.${'C'.repeat(43)}`,
        })
        expect(pairExec.response.status).toBe(500)
        expect(pairExec.json).toMatchObject({
          error: 'settings_unavailable',
          task_log_id: expect.any(Number),
        })
        expect(await latestTaskLog(ctx.rawDb)).toMatchObject({
          task_type: 'manual_domain_expiry_reminder',
          result: 'failed',
          error_code: 'settings_unavailable',
          channels: null,
        })
        expect(ctx.fake.calls).toHaveLength(1)
        controls.failPair = false

        const domainsPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(domainsPreview.response.status).toBe(200)
        const domainsToken = (domainsPreview.json as { confirm_token: string }).confirm_token
        controls.failDomains = true
        const domainsExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-domains-fail',
          confirm_token: domainsToken,
        })
        expect(domainsExec.response.status).toBe(500)
        expect(domainsExec.json).toMatchObject({
          error: 'storage_error',
          task_log_id: expect.any(Number),
        })
        expect(await latestTaskLog(ctx.rawDb)).toMatchObject({
          task_type: 'manual_domain_expiry_reminder',
          result: 'failed',
          error_code: 'storage_error',
          channels: null,
        })
        expect(ctx.fake.calls).toHaveLength(1)
        controls.failDomains = false

        expect(await taskLogCount(ctx.rawDb)).toBe(4)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        const warnings = vi
          .mocked(console.warn)
          .mock.calls.map((args) => args.map(String).join(' '))
          .join('\n')
        expect(warnings).not.toContain('injected')
        expect(warnings).not.toContain('hooks.example.com')
      },
      slowTimeout.timeout,
    )

    it(
      'exposes safe manual metadata in list, detail and lookup without leaking request ids, content, domains, channel names or config',
      async () => {
        const ctx = await setup()
        const channelName = '机密渠道名'
        const channelHint = '****private999'
        const channelUrl = 'https://hooks.example.com/private-path-999'
        const domainName = 'secret-domain.example'
        const requestId = 'request-privacy-0001'
        const ch = await makeChannel(ctx.rawDb, {
          name: channelName,
          hint: channelHint,
          config: { url: channelUrl },
        })
        await addDomain(ctx.rawDb, domainName, addDays(TODAY, 30))
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          siteUrl: 'https://loom.example',
        })
        const previewed = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        const token = (previewed.json as { confirm_token: string }).confirm_token
        const executed = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: requestId,
          confirm_token: token,
        })
        expect(executed.response.status).toBe(200)
        const executedText = JSON.stringify(executed.json)
        const detail = (executed.json as { task_log: Record<string, unknown> }).task_log
        const forbidden = [
          channelName,
          channelHint,
          channelUrl,
          'hooks.example.com',
          domainName,
          requestId,
          '域名到期提醒',
          'config_encrypted',
          'v1:',
          'loom.example',
        ]
        for (const value of forbidden) expect(executedText).not.toContain(value)
        expect(detail).toMatchObject({
          task_type: 'manual_domain_expiry_reminder',
          trigger_source: 'manual',
          runtime: 'node',
          result: 'success',
          channels: [{ channel_id: ch.id, type: 'webhook', status: 'sent', error_code: null }],
          summary: { target_local_date: TODAY, domain_count: 1, sent: 1, failed: 0 },
        })

        const listResponse = await ctx.app.request(
          `/api/task-logs?trigger=manual&type=manual_domain_expiry_reminder&result=success&range=30d`,
          { headers: { cookie: ctx.cookie } },
        )
        expect(listResponse.status).toBe(200)
        const listText = await listResponse.text()
        for (const value of forbidden) expect(listText).not.toContain(value)
        const listBody = parseJson<{
          logs: { id: number; summary: Record<string, unknown> }[]
          total: number
        }>(listText)
        expect(listBody.total).toBe(1)
        expect(listBody.logs[0]).toMatchObject({
          id: detail.id,
          summary: { target_local_date: TODAY, domain_count: 1, sent: 1, failed: 0 },
        })

        const scheduleOnly = await ctx.app.request('/api/task-logs?trigger=schedule&range=30d', {
          headers: { cookie: ctx.cookie },
        })
        expect(((await scheduleOnly.json()) as { total: number }).total).toBe(0)

        const detailResponse = await ctx.app.request(`/api/task-logs/${String(detail.id)}`, {
          headers: { cookie: ctx.cookie },
        })
        expect(detailResponse.status).toBe(200)
        const detailText = await detailResponse.text()
        for (const value of forbidden) expect(detailText).not.toContain(value)
        expect(parseJson<Record<string, unknown>>(detailText).channels).toEqual(detail.channels)

        const found = await lookup(ctx, requestId)
        expect(found.response.status).toBe(200)
        expect(found.response.headers.get('cache-control')).toBe('no-store')
        const foundText = JSON.stringify(found.json)
        for (const value of forbidden) expect(foundText).not.toContain(value)
        expect(found.json).toMatchObject({
          id: detail.id,
          channels: detail.channels,
          summary: { target_local_date: TODAY, domain_count: 1 },
        })
        const foundSlash = await lookup(ctx, requestId, true)
        expect(foundSlash.response.status).toBe(200)
        expect(foundSlash.json).toEqual(found.json)

        expect(ctx.tasks).toHaveLength(0)
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'never claims or dispatches automatic queue records from manual endpoints, while same-day automatic and manual runs stay independent and normal writes still dispatch',
      async () => {
        const ctx = await setup()
        const ch1 = await makeChannel(ctx.rawDb)
        const ch2 = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true, reminderTime: '09:00' })
        const domain = await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))
        const [sentinel] = await notificationRecords(ctx.rawDb).insertMany([
          {
            channel_id: ch1.id,
            event_type: 'operation',
            event_key: 'sentinel:pending:1',
            payload: { title: 'SENTINEL OPERATION', lines: ['sentinel payload'] },
            next_attempt_at: NOW,
            created_at: NOW,
            updated_at: NOW,
          },
        ])
        expect(sentinel).toBeDefined()
        const sentinelRows = await recordRows(ctx.rawDb)

        const testPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
        })
        expect(testPreview.response.status).toBe(200)
        const testToken = (testPreview.json as { confirm_token: string }).confirm_token
        const testPreviewSlash = await preview(
          ctx,
          { task_type: 'manual_notification_test', channel_ids: [ch1.id] },
          '/api/task-logs/manual/preview/',
        )
        expect(testPreviewSlash.response.status).toBe(200)
        const digestPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id, ch2.id],
        })
        expect(digestPreview.response.status).toBe(200)
        const digestToken = (digestPreview.json as { confirm_token: string }).confirm_token

        expect((await preview(ctx, {})).response.status).toBe(400)
        expect(
          (
            await preview(ctx, {
              task_type: 'manual_notification_test',
              channel_ids: [999999],
            })
          ).response.status,
        ).toBe(404)
        expect((await lookup(ctx, 'request-missing-01')).response.status).toBe(404)
        expect((await lookup(ctx, 'short')).response.status).toBe(400)

        const firstExec = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-sentinel-01',
          confirm_token: testToken,
        })
        expect(firstExec.response.status).toBe(200)
        expect(firstExec.json).toMatchObject({
          replayed: false,
          task_log: { result: 'success' },
        })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(ctx.fake.calls[0]?.body).not.toContain('SENTINEL OPERATION')
        const replaySlash = await execute(
          ctx,
          {
            task_type: 'manual_notification_test',
            channel_ids: [ch1.id],
            request_id: 'request-sentinel-01',
            confirm_token: testToken,
          },
          '/api/task-logs/manual/execute/',
        )
        expect(replaySlash.response.status).toBe(200)
        expect((replaySlash.json as { replayed: boolean }).replayed).toBe(true)
        expect(ctx.fake.calls).toHaveLength(1)

        const pairPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, ch2.id],
        })
        const pairToken = (pairPreview.json as { confirm_token: string }).confirm_token
        const conflict = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id, ch2.id],
          request_id: 'request-sentinel-01',
          confirm_token: pairToken,
        })
        expect(conflict.response.status).toBe(409)
        expect(conflict.json).toMatchObject({ error: 'request_conflict' })
        const stale = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch1.id],
          request_id: 'request-sentinel-stale',
          confirm_token: `v1.${'D'.repeat(43)}`,
        })
        expect(stale.response.status).toBe(409)
        expect(stale.json).toEqual({ error: 'confirmation_stale' })
        const badOrigin = await manualPost(
          ctx,
          '/api/task-logs/manual/execute',
          {
            task_type: 'manual_notification_test',
            channel_ids: [ch1.id],
            request_id: 'request-sentinel-origin',
            confirm_token: testToken,
          },
          { origin: 'https://evil.example' },
        )
        expect(badOrigin.status).toBe(403)
        const found = await lookup(ctx, 'request-sentinel-01', true)
        expect(found.response.status).toBe(200)

        expect(ctx.tasks).toHaveLength(0)
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        expect(await recordRows(ctx.rawDb)).toEqual(sentinelRows)

        const automaticFirst = await runDomainExpiryScanDetailed(ctx.rawDb, ctx.clock.now())
        expect(automaticFirst).toMatchObject({
          status: 'completed',
          localDate: TODAY,
          domainCount: 1,
          inserted: 2,
        })
        const afterAutomatic = await recordRows(ctx.rawDb)
        expect(afterAutomatic).toHaveLength(3)
        expect(await runDomainExpiryScanDetailed(ctx.rawDb, ctx.clock.now())).toMatchObject({
          status: 'skipped',
          reason: 'already_reminded',
        })

        const sameDayManual = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id, ch2.id],
          request_id: 'request-sentinel-02',
          confirm_token: digestToken,
        })
        expect(sameDayManual.response.status).toBe(200)
        expect(sameDayManual.json).toMatchObject({
          replayed: false,
          task_log: {
            result: 'success',
            channels: [
              { channel_id: ch1.id, status: 'sent' },
              { channel_id: ch2.id, status: 'sent' },
            ],
            summary: { target_local_date: TODAY, domain_count: 1, sent: 2, failed: 0 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(3)
        expect(await recordRows(ctx.rawDb)).toEqual(afterAutomatic)
        expect(ctx.tasks).toHaveLength(0)

        const patch = await ctx.app.request(`/api/domains/${String(domain.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: ctx.cookie },
          body: JSON.stringify({ notes: 'updated' }),
        })
        expect(patch.status).toBe(200)
        expect(ctx.tasks).toHaveLength(1)
        await ctx.runBackground()
        expect(ctx.fake.calls).toHaveLength(6)
        expect(ctx.fake.calls.some((call) => call.body.includes('SENTINEL OPERATION'))).toBe(true)
        const dispatchedRows = await ctx.rawDb.all<{ status: string; attempts: number }>(
          'SELECT status, attempts FROM notification_records ORDER BY id ASC',
        )
        expect(dispatchedRows).toEqual([
          { status: 'sent', attempts: 1 },
          { status: 'sent', attempts: 1 },
          { status: 'sent', attempts: 1 },
        ])

        await setClock(ctx, Date.parse('2026-12-28T10:00:00.000Z'))
        await addDomain(ctx.rawDb, 'next-day.example', addDays('2026-12-28', 14))
        const concurrentPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id, ch2.id],
        })
        expect(concurrentPreview.response.status).toBe(200)
        const concurrentBody = concurrentPreview.json as {
          target_local_date: string
          domain_count: number
          confirm_token: string
        }
        expect(concurrentBody).toMatchObject({
          target_local_date: '2026-12-28',
          domain_count: 1,
        })
        let reachedResolve!: () => void
        const reached = new Promise<void>((resolve) => {
          reachedResolve = resolve
        })
        let releaseResolve!: () => void
        const gate = new Promise<void>((resolve) => {
          releaseResolve = resolve
        })
        let gateArmed = true
        ctx.fake.setBeforeCall(async () => {
          if (!gateArmed) return
          gateArmed = false
          reachedResolve()
          await gate
        })
        const concurrentExecPromise = manualPost(ctx, '/api/task-logs/manual/execute', {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch1.id, ch2.id],
          request_id: 'request-concurrent-auto-01',
          confirm_token: concurrentBody.confirm_token,
        })
        await reached
        const automaticConcurrent = await runDomainExpiryScanDetailed(
          ctx.rawDb,
          new Date('2026-12-28T10:00:00.000Z'),
        )
        expect(automaticConcurrent).toMatchObject({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 2,
        })
        ctx.fake.setBeforeCall(undefined)
        releaseResolve()
        const concurrentExec = await concurrentExecPromise
        expect(concurrentExec.status).toBe(200)
        expect(await concurrentExec.json()).toMatchObject({
          replayed: false,
          task_log: {
            result: 'success',
            summary: { target_local_date: '2026-12-28', domain_count: 1, sent: 2, failed: 0 },
          },
        })
        expect(ctx.tasks).toHaveLength(0)
        expect(ctx.fake.calls).toHaveLength(8)
        const allRecords = await ctx.rawDb.all<{ status: string; event_key: string }>(
          'SELECT status, event_key FROM notification_records ORDER BY id ASC',
        )
        expect(allRecords.filter((row) => row.status === 'pending')).toHaveLength(2)
        expect(
          allRecords.filter(
            (row) => row.event_key === 'expiry:v2:2026-12-28' && row.status === 'pending',
          ),
        ).toHaveLength(2)
        expect(
          await runDomainExpiryScanDetailed(ctx.rawDb, new Date('2026-12-28T10:00:00.000Z')),
        ).toMatchObject({ status: 'skipped', reason: 'already_reminded' })
      },
      slowTimeout.timeout,
    )

    it(
      'binds a non-reversible intent marker per request id and distinguishes exact replay from different-intent conflicts without exposing another intent',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await addDomain(ctx.rawDb, 'daily.example', addDays(TODAY, 2))
        await setNotificationSettings(ctx.rawDb, { enabled: true, siteUrl: null })

        const firstPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(firstPreview.response.status).toBe(200)
        const firstToken = (firstPreview.json as { confirm_token: string }).confirm_token
        const first = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-site',
          confirm_token: firstToken,
        })
        expect(first.response.status).toBe(200)
        const firstId = (first.json as { task_log: { id: number } }).task_log.id
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        // 同 request_id 同渠道重新预览不同 siteUrl：确认快照不同，必须判冲突且不回显旧记录 ID。
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          siteUrl: 'https://loom.example',
        })
        const secondPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(secondPreview.response.status).toBe(200)
        const secondToken = (secondPreview.json as { confirm_token: string }).confirm_token
        expect(secondToken).not.toBe(firstToken)
        const changedSite = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-site',
          confirm_token: secondToken,
        })
        expect(changedSite.response.status).toBe(409)
        expect(changedSite.json).toEqual({ error: 'request_conflict' })
        expect(JSON.stringify(changedSite.json)).not.toContain(String(firstId))
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        // 旧令牌在状态变化后仍是过期确认，不重放也不外呼。
        const oldTokenAfterChange = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-site',
          confirm_token: firstToken,
        })
        expect(oldTokenAfterChange.response.status).toBe(409)
        expect(oldTokenAfterChange.json).toEqual({ error: 'confirmation_stale' })
        expect(ctx.fake.calls).toHaveLength(1)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        // 精确同意图重放仍返回 200 且不外呼；新 request_id 仍可再次发送。
        const replayFirst = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-replay',
          confirm_token: secondToken,
        })
        expect(replayFirst.response.status).toBe(200)
        const replayId = (replayFirst.json as { task_log: { id: number } }).task_log.id
        expect(ctx.fake.calls).toHaveLength(2)
        const exactReplay = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-replay',
          confirm_token: secondToken,
        })
        expect(exactReplay.response.status).toBe(200)
        expect(exactReplay.json).toMatchObject({
          replayed: true,
          task_log: { id: replayId, result: 'success' },
        })
        expect(ctx.fake.calls).toHaveLength(2)
        const replayTaskLogs = await taskLogCount(ctx.rawDb)
        expect(replayTaskLogs).toBe(2)

        // 跨日重新预览后同 request_id 目标/正文已不同，必须判冲突。
        const clock = ctx.clock as { setMs: (ms: number) => void }
        clock.setMs(NOW_MS + DAY_MS)
        await ctx.rawDb.run('UPDATE auth_session SET expires_at = ?', [
          new Date(NOW_MS + DAY_MS + 7 * DAY_MS).toISOString(),
        ])
        const nextDayPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(nextDayPreview.response.status).toBe(200)
        const nextDayToken = (nextDayPreview.json as { confirm_token: string }).confirm_token
        expect(nextDayToken).not.toBe(secondToken)
        const nextDayConflict = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-intent-replay',
          confirm_token: nextDayToken,
        })
        expect(nextDayConflict.response.status).toBe(409)
        expect(nextDayConflict.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        // 未来时间行与旧记录无标记都不能证明同一意图：冲突且不暴露 ID、不重发。
        const futureRequestId = 'request-intent-future'
        const futureStartedAt = new Date(NOW_MS + 2 * DAY_MS).toISOString()
        const futureId = await taskLogs(ctx.rawDb).insertStart({
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          planned_at: null,
          request_id: futureRequestId,
          started_at: futureStartedAt,
        })
        expect(futureId).not.toBeNull()
        const testPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        expect(testPreview.response.status).toBe(200)
        const testToken = (testPreview.json as { confirm_token: string }).confirm_token
        const futureConflict = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: futureRequestId,
          confirm_token: testToken,
        })
        expect(futureConflict.response.status).toBe(409)
        expect(futureConflict.json).toEqual({ error: 'request_conflict' })
        expect(JSON.stringify(futureConflict.json)).not.toContain(String(futureId))

        const legacyRequestId = 'request-intent-legacy'
        const legacyId = await taskLogs(ctx.rawDb).insertStart({
          task_type: 'manual_notification_test',
          trigger_source: 'manual',
          runtime: 'node',
          planned_at: null,
          request_id: legacyRequestId,
          started_at: new Date(NOW_MS + DAY_MS).toISOString(),
        })
        expect(legacyId).not.toBeNull()
        const legacyConflict = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: legacyRequestId,
          confirm_token: testToken,
        })
        expect(legacyConflict.response.status).toBe(409)
        expect(legacyConflict.json).toEqual({ error: 'request_conflict' })
        expect(JSON.stringify(legacyConflict.json)).not.toContain(String(legacyId))
        expect(ctx.fake.calls).toHaveLength(2)
        expect(await taskLogCount(ctx.rawDb)).toBe(4)

        // 存储的是定长、不可逆的内部标记，不存原始令牌，且不通过列表/详情/查回暴露。
        const markerRows = await ctx.rawDb.all<{ request_intent: string | null }>(
          'SELECT request_intent FROM task_log WHERE id = ?',
          [firstId],
        )
        const marker = markerRows[0]?.request_intent
        expect(marker).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(marker).not.toBe(firstToken)
        expect(marker).not.toContain('daily')
        const rawRow = await ctx.rawDb.all<Record<string, unknown>>(
          'SELECT * FROM task_log WHERE id = ?',
          [firstId],
        )
        expect(JSON.stringify(rawRow)).not.toContain(firstToken)
        expect(marker).toBeTruthy()
        const detailResponse = await ctx.app.request(`/api/task-logs/${String(firstId)}`, {
          headers: { cookie: ctx.cookie },
        })
        expect(detailResponse.status).toBe(200)
        expect(await detailResponse.text()).not.toContain(marker ?? '')
        const lookupResponse = await lookup(ctx, 'request-intent-site')
        expect(lookupResponse.response.status).toBe(200)
        expect(JSON.stringify(lookupResponse.json)).not.toContain(marker ?? '')
        const listResponse = await ctx.app.request('/api/task-logs?range=30d', {
          headers: { cookie: ctx.cookie },
        })
        expect(listResponse.status).toBe(200)
        expect(await listResponse.text()).not.toContain(marker ?? '')
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'does not replay old no_work or skipped records with channel-less logs after the target changes',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true })

        const noWorkPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(noWorkPreview.response.status).toBe(200)
        const noWorkBody = noWorkPreview.json as {
          skip_reason: string | null
          confirm_token: string
        }
        expect(noWorkBody.skip_reason).toBe('no_due_domains')
        const noWork = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-nowork-01',
          confirm_token: noWorkBody.confirm_token,
        })
        expect(noWork.response.status).toBe(200)
        expect(noWork.json).toMatchObject({
          replayed: false,
          task_log: { result: 'no_work', channels: null },
        })
        expect(await taskLogCount(ctx.rawDb)).toBe(1)

        const noWorkExact = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-nowork-exact',
          confirm_token: noWorkBody.confirm_token,
        })
        expect(noWorkExact.response.status).toBe(200)
        const noWorkReplay = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-nowork-exact',
          confirm_token: noWorkBody.confirm_token,
        })
        expect(noWorkReplay.response.status).toBe(200)
        expect(noWorkReplay.json).toMatchObject({
          replayed: true,
          task_log: { result: 'no_work', channels: null },
        })
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))
        const changedPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(changedPreview.response.status).toBe(200)
        const changedBody = changedPreview.json as {
          skip_reason: string | null
          confirm_token: string
        }
        expect(changedBody.skip_reason).toBeNull()
        expect(changedBody.confirm_token).not.toBe(noWorkBody.confirm_token)
        const changedConflict = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-nowork-01',
          confirm_token: changedBody.confirm_token,
        })
        expect(changedConflict.response.status).toBe(409)
        expect(changedConflict.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)

        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const skippedPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(skippedPreview.response.status).toBe(200)
        const skippedBody = skippedPreview.json as {
          skip_reason: string | null
          confirm_token: string
        }
        expect(skippedBody.skip_reason).toBe('disabled')
        const skipped = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-skipped-01',
          confirm_token: skippedBody.confirm_token,
        })
        expect(skipped.response.status).toBe(200)
        expect(skipped.json).toMatchObject({
          replayed: false,
          task_log: { result: 'skipped', channels: null },
        })
        expect(await taskLogCount(ctx.rawDb)).toBe(3)

        await setNotificationSettings(ctx.rawDb, { enabled: true })
        const enabledPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(enabledPreview.response.status).toBe(200)
        const enabledToken = (enabledPreview.json as { confirm_token: string }).confirm_token
        expect(enabledToken).not.toBe(skippedBody.confirm_token)
        const skippedConflict = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-skipped-01',
          confirm_token: enabledToken,
        })
        expect(skippedConflict.response.status).toBe(409)
        expect(skippedConflict.json).toEqual({ error: 'request_conflict' })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(3)

        // 旧版本留下的无意图标记、无渠道明细 no_work / skipped 行即使目标变化也不得重放。
        const insertLegacyChannelLess = async (
          requestId: string,
          result: 'no_work' | 'skipped',
          reason: 'no_due_domains' | 'disabled',
          target: string | null,
          domainCount: number | null,
        ): Promise<number> => {
          const id = await taskLogs(ctx.rawDb).insertStart({
            task_type: 'manual_domain_expiry_reminder',
            trigger_source: 'manual',
            runtime: 'node',
            planned_at: null,
            request_id: requestId,
            started_at: NOW,
          })
          if (id === null) throw new Error('legacy row insert failed')
          const summary = JSON.stringify({
            reason_code: reason,
            target_local_date: target,
            domain_count: domainCount,
            inserted: null,
            released: null,
            sent: null,
            failed: null,
            retried: null,
            expired: null,
            skipped: null,
            processing_errors: null,
            exhausted: null,
            deleted: null,
            batches: null,
            complete: null,
          })
          await ctx.rawDb.run(
            'UPDATE task_log SET result = ?, finished_at = ?, duration_ms = 0, summary = ? WHERE id = ?',
            [result, NOW, summary, id],
          )
          return id
        }
        const legacyNoWorkId = await insertLegacyChannelLess(
          'request-legacy-nowork',
          'no_work',
          'no_due_domains',
          TODAY,
          0,
        )
        const legacySkippedId = await insertLegacyChannelLess(
          'request-legacy-skipped',
          'skipped',
          'disabled',
          null,
          null,
        )
        for (const [requestId, legacyId] of [
          ['request-legacy-nowork', legacyNoWorkId],
          ['request-legacy-skipped', legacySkippedId],
        ] as const) {
          const legacyConflict = await execute(ctx, {
            task_type: 'manual_domain_expiry_reminder',
            channel_ids: [ch.id],
            request_id: requestId,
            confirm_token: enabledToken,
          })
          expect(legacyConflict.response.status).toBe(409)
          expect(legacyConflict.json).toEqual({ error: 'request_conflict' })
          expect(JSON.stringify(legacyConflict.json)).not.toContain(String(legacyId))
        }
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(5)
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'fails closed with fixed errors and no outbound when the confirmation signing key is missing or corrupt, without creating or overwriting it',
      async () => {
        const ctx = await setup()
        const ch = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true })
        await addDomain(ctx.rawDb, 'hit.example', addDays(TODAY, 30))

        await ctx.rawDb.run('DELETE FROM app_settings WHERE key = ?', [
          NOTIFICATION_CONFIG_KEY_SETTING,
        ])
        const missingSettings = await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')
        const missingChannels = await ctx.rawDb.all(
          'SELECT * FROM notification_channels ORDER BY id',
        )
        const missingPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
        })
        expect(missingPreview.response.status).toBe(500)
        expect(missingPreview.response.headers.get('cache-control')).toBe('no-store')
        expect(missingPreview.json).toEqual({ error: 'settings_unavailable' })
        const missingTestPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        expect(missingTestPreview.response.status).toBe(500)
        expect(missingTestPreview.json).toEqual({ error: 'settings_unavailable' })
        expect(await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')).toEqual(
          missingSettings,
        )
        expect(await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id')).toEqual(
          missingChannels,
        )
        expect(await taskLogCount(ctx.rawDb)).toBe(0)
        expect(ctx.fake.calls).toHaveLength(0)

        const missingExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [ch.id],
          request_id: 'request-nokey-01',
          confirm_token: `v1.${'B'.repeat(43)}`,
        })
        expect(missingExec.response.status).toBe(500)
        expect(missingExec.json).toMatchObject({
          error: 'settings_unavailable',
          task_log_id: expect.any(Number),
        })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        expect(await latestTaskLog(ctx.rawDb)).toMatchObject({
          task_type: 'manual_domain_expiry_reminder',
          result: 'failed',
          error_code: 'settings_unavailable',
          channels: null,
        })
        expect(await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')).toEqual(
          missingSettings,
        )
        expect(await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id')).toEqual(
          missingChannels,
        )

        // 损坏的密钥：固定错误、不覆盖也不重新生成，不发送。
        const corruptValue = JSON.stringify('not-a-valid-32-byte-key')
        await appSettings(ctx.rawDb).set(NOTIFICATION_CONFIG_KEY_SETTING, corruptValue, NOW)
        const corruptSettings = await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')
        const corruptPreview = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
        })
        expect(corruptPreview.response.status).toBe(500)
        expect(corruptPreview.response.headers.get('cache-control')).toBe('no-store')
        expect(corruptPreview.json).toEqual({ error: 'settings_corrupted' })
        expect(await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')).toEqual(
          corruptSettings,
        )
        expect(await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id')).toEqual(
          missingChannels,
        )
        expect(ctx.fake.calls).toHaveLength(0)
        const corruptExec = await execute(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: [ch.id],
          request_id: 'request-badkey-01',
          confirm_token: `v1.${'C'.repeat(43)}`,
        })
        expect(corruptExec.response.status).toBe(500)
        expect(corruptExec.json).toMatchObject({
          error: 'settings_corrupted',
          task_log_id: expect.any(Number),
        })
        expect(ctx.fake.calls).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)
        expect(await latestTaskLog(ctx.rawDb)).toMatchObject({
          task_type: 'manual_notification_test',
          result: 'failed',
          error_code: 'settings_corrupted',
          channels: null,
        })
        expect(await ctx.rawDb.all('SELECT * FROM app_settings ORDER BY key')).toEqual(
          corruptSettings,
        )
        expect(await ctx.rawDb.all('SELECT * FROM notification_channels ORDER BY id')).toEqual(
          missingChannels,
        )
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'previews per-channel adapted content that matches actual delivery for all five channels on short and long digests',
      async () => {
        const ctx = await setup()
        const webhookUrl = 'https://hooks.example.com/preview-webhook'
        const telegramToken = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'
        const discordUrl = 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop'
        const feishuUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890'
        const dingtalkUrl = 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890'
        const channels = [
          await makeChannel(ctx.rawDb, {
            type: 'webhook',
            config: { url: webhookUrl },
            name: 'Webhook',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'telegram',
            config: { botToken: telegramToken, chatId: '12345' },
            name: 'Telegram',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'discord',
            config: { webhookUrl: discordUrl },
            name: 'Discord',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'feishu',
            config: { webhookUrl: feishuUrl, secret: 'feishu-secret' },
            name: '飞书',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'dingtalk',
            config: { webhookUrl: dingtalkUrl, secret: 'SECdingtalksecret' },
            name: '钉钉',
          }),
        ]
        const ids = channels.map((channel) => channel.id)
        const typeById = new Map(channels.map((channel) => [channel.id, channel.type]))
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true, siteUrl: null })
        ctx.fake.setHandler((url) => {
          if (url.includes('open.feishu.cn')) {
            return new Response('{"code":0}', { status: 200 })
          }
          if (url.includes('oapi.dingtalk.com')) {
            return new Response('{"errcode":0}', { status: 200 })
          }
          if (url.includes('api.telegram.org')) {
            return new Response('{"ok":true}', { status: 200 })
          }
          return new Response('{}', { status: 200 })
        })

        const assertDeliveredMatchesPreview = (
          previewBody: {
            channels: { id: number; type: string; content: NotificationContent | null }[]
          },
          startIndex: number,
        ) => {
          const calls = ctx.fake.calls.slice(startIndex)
          expect(calls).toHaveLength(5)
          const byType = new Map<string, FakeCall>()
          for (const call of calls) {
            if (call.url.includes('api.telegram.org')) byType.set('telegram', call)
            else if (call.url.includes('discord.com')) byType.set('discord', call)
            else if (call.url.includes('open.feishu.cn')) byType.set('feishu', call)
            else if (call.url.includes('oapi.dingtalk.com')) byType.set('dingtalk', call)
            else if (call.url.startsWith(webhookUrl)) byType.set('webhook', call)
          }
          for (const channel of previewBody.channels) {
            expect(channel.content).not.toBeNull()
            const content = channel.content
            if (!content) throw new Error('missing preview content')
            const call = byType.get(channel.type)
            expect(call).toBeDefined()
            const body = call?.body ?? '{}'
            if (channel.type === 'webhook') {
              expect(parseJson<WebhookBody>(body).data).toEqual(content)
            } else if (channel.type === 'telegram') {
              expect(parseJson<{ text: string }>(body).text).toBe(formatNotificationText(content))
            } else if (channel.type === 'discord') {
              expect(parseJson<{ content: string }>(body).content).toBe(
                formatNotificationText(content),
              )
            } else if (channel.type === 'feishu') {
              expect(parseJson<{ content: { text: string } }>(body).content.text).toBe(
                formatNotificationText(content),
              )
            } else {
              expect(parseJson<{ text: { content: string } }>(body).text.content).toBe(
                formatNotificationText(content),
              )
            }
          }
        }

        await addDomain(ctx.rawDb, 'short.example', addDays(TODAY, 30))
        const shortPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
        })
        expect(shortPreview.response.status).toBe(200)
        const shortBody = shortPreview.json as {
          channels: { id: number; type: string; content: NotificationContent | null }[]
          confirm_token: string
        }
        const shortRaw: NotificationContent = {
          title: '域名到期提醒（共 1 个）',
          lines: [`short.example：${formatExpiryDays(30)}`],
        }
        for (const channel of shortBody.channels) {
          expect(channel.content).toEqual(shortRaw)
          expect(typeById.get(channel.id)).toBe(channel.type)
        }
        const previewText = JSON.stringify(shortBody)
        for (const forbidden of [
          webhookUrl,
          telegramToken,
          discordUrl,
          feishuUrl,
          dingtalkUrl,
          'feishu-secret',
          'SECdingtalksecret',
        ]) {
          expect(previewText).not.toContain(forbidden)
        }
        const shortExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
          request_id: 'request-preview-short',
          confirm_token: shortBody.confirm_token,
        })
        expect(shortExec.response.status).toBe(200)
        expect(shortExec.json).toMatchObject({
          task_log: {
            result: 'success',
            channels: channels.map((channel) => ({
              channel_id: channel.id,
              type: channel.type,
              status: 'sent',
              error_code: null,
            })),
          },
        })
        assertDeliveredMatchesPreview(shortBody, 0)

        const longNames: string[] = []
        for (let index = 0; index < 19; index += 1) {
          const name = `${String(index).padStart(4, '0')}-${'a'.repeat(234)}.example`
          longNames.push(name)
          await addDomain(ctx.rawDb, name, addDays(TODAY, 30))
        }
        const longPreview = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
        })
        expect(longPreview.response.status).toBe(200)
        const longBody = longPreview.json as {
          domain_count: number | null
          channels: { id: number; type: string; content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(longBody.domain_count).toBe(20)
        expect(longBody.confirm_token).not.toBe(shortBody.confirm_token)
        const contentByType = new Map(
          longBody.channels.map((channel) => [channel.type, channel.content]),
        )
        const webhookContent = contentByType.get('webhook')
        expect(webhookContent).toEqual({
          title: '域名到期提醒（共 20 个）',
          lines: [
            `short.example：${formatExpiryDays(30)}`,
            ...longNames.map((name) => `${name}：${formatExpiryDays(30)}`),
          ],
        })
        const discordContent = contentByType.get('discord')
        const telegramContent = contentByType.get('telegram')
        const feishuContent = contentByType.get('feishu')
        const dingtalkContent = contentByType.get('dingtalk')
        expect(discordContent?.lines.length).toBeLessThan(20)
        expect(telegramContent?.lines.length).toBeLessThan(20)
        expect(discordContent?.lines.some((line) => line.includes('……还有'))).toBe(true)
        expect(telegramContent?.lines.some((line) => line.includes('……还有'))).toBe(true)
        expect(telegramContent?.lines.length ?? 0).toBeGreaterThan(
          discordContent?.lines.length ?? 0,
        )
        expect(feishuContent?.lines).toHaveLength(20)
        expect(dingtalkContent?.lines).toHaveLength(20)
        const longExec = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
          request_id: 'request-preview-long',
          confirm_token: longBody.confirm_token,
        })
        expect(longExec.response.status).toBe(200)
        expect(longExec.json).toMatchObject({
          task_log: {
            result: 'success',
            channels: channels.map((channel) => ({
              channel_id: channel.id,
              type: channel.type,
              status: 'sent',
              error_code: null,
            })),
          },
        })
        assertDeliveredMatchesPreview(longBody, 5)
        expect(ctx.fake.calls).toHaveLength(10)
        expect(ctx.fake.maxActive).toBeLessThanOrEqual(MANUAL_NOTIFICATION_MAX_CONCURRENCY)
        expect(ctx.tasks).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(2)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'keeps preview content equal to actual delivered content for byte-budget channels with long multibyte domains',
      async () => {
        const ctx = await setup()
        const webhookUrl = 'https://hooks.example.com/bytes-webhook'
        const telegramToken = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'
        const discordUrl = 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop'
        const feishuUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456-7890'
        const dingtalkUrl = 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890'
        const channels = [
          await makeChannel(ctx.rawDb, {
            type: 'webhook',
            config: { url: webhookUrl },
            name: 'Webhook',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'telegram',
            config: { botToken: telegramToken, chatId: '12345' },
            name: 'Telegram',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'discord',
            config: { webhookUrl: discordUrl },
            name: 'Discord',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'feishu',
            config: { webhookUrl: feishuUrl, secret: 'feishu-secret' },
            name: '飞书',
          }),
          await makeChannel(ctx.rawDb, {
            type: 'dingtalk',
            config: { webhookUrl: dingtalkUrl, secret: 'SECdingtalksecret' },
            name: '钉钉',
          }),
        ]
        const ids = channels.map((channel) => channel.id)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, {
          enabled: true,
          siteUrl: 'https://loom.example',
        })
        ctx.fake.setHandler((url) => {
          if (url.includes('open.feishu.cn')) {
            return new Response('{"code":0}', { status: 200 })
          }
          if (url.includes('oapi.dingtalk.com')) {
            return new Response('{"errcode":0}', { status: 200 })
          }
          if (url.includes('api.telegram.org')) {
            return new Response('{"ok":true}', { status: 200 })
          }
          return new Response('{}', { status: 200 })
        })
        for (let index = 0; index < 50; index += 1) {
          const name = `${'域'.repeat(600)}-${String(index).padStart(2, '0')}`
          await addDomain(ctx.rawDb, name, addDays(TODAY, 30))
        }
        const previewed = await preview(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
        })
        expect(previewed.response.status).toBe(200)
        const previewBody = previewed.json as {
          domain_count: number | null
          channels: { id: number; type: string; content: NotificationContent | null }[]
          confirm_token: string
        }
        expect(previewBody.domain_count).toBe(50)
        const contentByType = new Map(
          previewBody.channels.map((channel) => [channel.type, channel.content]),
        )
        for (const type of ['webhook', 'telegram', 'discord', 'feishu', 'dingtalk']) {
          const content = contentByType.get(type)
          expect(content?.lines.length ?? 0).toBeLessThan(50)
          expect(content?.lines.some((line) => line.includes('……还有'))).toBe(true)
          expect(content?.url).toBe('https://loom.example/')
        }
        const executed = await execute(ctx, {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
          request_id: 'request-preview-bytes',
          confirm_token: previewBody.confirm_token,
        })
        expect(executed.response.status).toBe(200)
        expect(executed.json).toMatchObject({
          task_log: {
            result: 'success',
            channels: channels.map((channel) => ({
              channel_id: channel.id,
              type: channel.type,
              status: 'sent',
              error_code: null,
            })),
          },
        })
        expect(ctx.fake.calls).toHaveLength(5)
        const utf8 = new TextEncoder()
        for (const channel of previewBody.channels) {
          const content = channel.content
          if (!content) throw new Error('missing preview content')
          let call: FakeCall | undefined
          if (channel.type === 'webhook') {
            call = ctx.fake.calls.find((entry) => entry.url === webhookUrl)
          } else if (channel.type === 'telegram') {
            call = ctx.fake.calls.find((entry) => entry.url.includes('api.telegram.org'))
          } else if (channel.type === 'discord') {
            call = ctx.fake.calls.find((entry) => entry.url.includes('discord.com'))
          } else if (channel.type === 'feishu') {
            call = ctx.fake.calls.find((entry) => entry.url.includes('open.feishu.cn'))
          } else {
            call = ctx.fake.calls.find((entry) => entry.url.includes('oapi.dingtalk.com'))
          }
          expect(call).toBeDefined()
          const body = call?.body ?? '{}'
          if (channel.type === 'webhook') {
            expect(utf8.encode(body).byteLength).toBeLessThanOrEqual(65_536)
            expect(parseJson<WebhookBody>(body).data).toEqual(content)
          } else if (channel.type === 'telegram') {
            const text = parseJson<{ text: string }>(body).text
            expect(text).toBe(formatNotificationText(content))
            expect(text.length).toBeLessThanOrEqual(4096)
            expect(Array.from(text).length).toBeLessThanOrEqual(4096)
          } else if (channel.type === 'discord') {
            const text = parseJson<{ content: string }>(body).content
            expect(text).toBe(formatNotificationText(content))
            expect(text.length).toBeLessThanOrEqual(2000)
          } else if (channel.type === 'feishu') {
            expect(utf8.encode(body).byteLength).toBeLessThanOrEqual(20_480)
            expect(parseJson<{ content: { text: string } }>(body).content.text).toBe(
              formatNotificationText(content),
            )
          } else {
            expect(utf8.encode(body).byteLength).toBeLessThanOrEqual(20_000)
            expect(parseJson<{ text: { content: string } }>(body).text.content).toBe(
              formatNotificationText(content),
            )
          }
        }
        expect(ctx.tasks).toHaveLength(0)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        expect(await recordCount(ctx.rawDb)).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'revalidates channels per bounded batch so channels disabled or retargeted while the first batch is in flight never receive any outbound',
      async () => {
        const ctx = await setup()
        const urls = Array.from(
          { length: 7 },
          (_, index) => `https://hooks.example.com/batch-${index + 1}`,
        )
        const channels = []
        for (const url of urls) {
          channels.push(await makeChannel(ctx.rawDb, { config: { url } }))
        }
        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const previewed = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: channels.map((channel) => channel.id),
        })
        expect(previewed.response.status).toBe(200)
        const token = (previewed.json as { confirm_token: string }).confirm_token
        let reachedResolve!: () => void
        const reached = new Promise<void>((resolve) => {
          reachedResolve = resolve
        })
        let releaseResolve!: () => void
        const gate = new Promise<void>((resolve) => {
          releaseResolve = resolve
        })
        let gateActive = true
        ctx.fake.setBeforeCall(async () => {
          if (!gateActive) return
          if (ctx.fake.calls.length === 5) reachedResolve()
          await gate
        })
        const pending = manualPost(ctx, '/api/task-logs/manual/execute', {
          task_type: 'manual_notification_test',
          channel_ids: channels.map((channel) => channel.id),
          request_id: 'request-batches-01',
          confirm_token: token,
        })
        await reached
        expect(ctx.fake.calls).toHaveLength(5)
        expect(ctx.fake.maxActive).toBe(5)
        const channel6 = channels[5]!
        const channel7 = channels[6]!
        await ctx.rawDb.run(
          'UPDATE notification_channels SET enabled = 0, updated_at = ? WHERE id = ?',
          ['2026-12-27T10:00:05.000Z', channel6.id],
        )
        const key = await getOrCreateNotificationConfigKey(ctx.rawDb, NOW)
        if (!key.ok) throw new Error('config key unavailable')
        const newUrl7 = 'https://hooks.example.com/batch-7-new'
        const encryptedNew = await encryptNotificationConfig({ url: newUrl7 }, key.key)
        await notificationChannels(ctx.rawDb).update(
          channel7.id,
          { config_encrypted: encryptedNew, hint: '****new7' },
          '2026-12-27T10:00:05.000Z',
        )
        gateActive = false
        releaseResolve()
        const response = await pending
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
          replayed: false,
          task_log: {
            result: 'partial',
            error_code: null,
            channels: [
              ...channels.slice(0, 5).map((channel) => ({
                channel_id: channel.id,
                type: 'webhook',
                status: 'sent',
                error_code: null,
              })),
              {
                channel_id: channel6.id,
                type: 'webhook',
                status: 'failed',
                error_code: 'invalid_config',
              },
              {
                channel_id: channel7.id,
                type: 'webhook',
                status: 'failed',
                error_code: 'invalid_config',
              },
            ],
            summary: { sent: 5, failed: 2 },
          },
        })
        expect(ctx.fake.calls).toHaveLength(5)
        const calledUrls = ctx.fake.calls.map((call) => call.url).sort()
        expect(calledUrls).toEqual(urls.slice(0, 5).sort())
        expect(ctx.fake.calls.some((call) => call.url.includes('batch-7-new'))).toBe(false)
        expect(ctx.fake.calls.some((call) => call.url === urls[6])).toBe(false)
        expect(ctx.fake.calls.some((call) => call.url === urls[5])).toBe(false)
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
        expect(await recordCount(ctx.rawDb)).toBe(0)
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )

    it(
      'revalidates the signing key per bounded batch and does not send to later batches after the key is removed',
      async () => {
        const ctx = await setup()
        const urls = Array.from(
          { length: 6 },
          (_, index) => `https://hooks.example.com/key-batch-${index + 1}`,
        )
        const channels = []
        for (const url of urls) {
          channels.push(await makeChannel(ctx.rawDb, { config: { url } }))
        }
        await setNotificationSettings(ctx.rawDb, { enabled: false })
        const previewed = await preview(ctx, {
          task_type: 'manual_notification_test',
          channel_ids: channels.map((channel) => channel.id),
        })
        expect(previewed.response.status).toBe(200)
        const token = (previewed.json as { confirm_token: string }).confirm_token
        let reachedResolve!: () => void
        const reached = new Promise<void>((resolve) => {
          reachedResolve = resolve
        })
        let releaseResolve!: () => void
        const gate = new Promise<void>((resolve) => {
          releaseResolve = resolve
        })
        let gateActive = true
        ctx.fake.setBeforeCall(async () => {
          if (!gateActive) return
          if (ctx.fake.calls.length === 5) reachedResolve()
          await gate
        })
        const pending = manualPost(ctx, '/api/task-logs/manual/execute', {
          task_type: 'manual_notification_test',
          channel_ids: channels.map((channel) => channel.id),
          request_id: 'request-key-batches-01',
          confirm_token: token,
        })
        await reached
        expect(ctx.fake.calls).toHaveLength(5)
        await ctx.rawDb.run('DELETE FROM app_settings WHERE key = ?', [
          NOTIFICATION_CONFIG_KEY_SETTING,
        ])
        gateActive = false
        releaseResolve()
        const response = await pending
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
          replayed: false,
          task_log: {
            result: 'partial',
            channels: [
              ...channels.slice(0, 5).map((channel) => ({
                channel_id: channel.id,
                type: 'webhook',
                status: 'sent',
                error_code: null,
              })),
              {
                channel_id: channels[5]!.id,
                type: 'webhook',
                status: 'failed',
                error_code: 'invalid_config',
              },
            ],
          },
        })
        expect(ctx.fake.calls).toHaveLength(5)
        expect(ctx.fake.calls.some((call) => call.url === urls[5])).toBe(false)
        const keyRows = await ctx.rawDb.all<{ key: string }>(
          'SELECT key FROM app_settings WHERE key = ?',
          [NOTIFICATION_CONFIG_KEY_SETTING],
        )
        expect(keyRows).toEqual([])
        expect(await taskLogCount(ctx.rawDb)).toBe(1)
      },
      slowTimeout.timeout,
    )

    it(
      'keeps manual execute, preview and replay database statement counts within small constants for 1 and 20 channels',
      async () => {
        const queryLog: string[] = []
        const ctx = await setup({
          wrapDb: (raw) =>
            wrapDatabase(raw, {
              all: async (sql, _parameters, next) => {
                queryLog.push(sql)
                return next()
              },
              run: async (sql, _parameters, next) => {
                queryLog.push(sql)
                return next()
              },
            }),
        })
        const measure = async <T extends { response: Response }>(
          operation: () => Promise<T>,
        ): Promise<{ result: T; count: number }> => {
          queryLog.length = 0
          const result = await operation()
          return { result, count: queryLog.length }
        }
        const first = await makeChannel(ctx.rawDb)
        await setZone(ctx.rawDb)
        await setNotificationSettings(ctx.rawDb, { enabled: true })
        await addDomain(ctx.rawDb, 'count.example', addDays(TODAY, 30))

        const previewOne = await measure(() =>
          preview(ctx, {
            task_type: 'manual_domain_expiry_reminder',
            channel_ids: [first.id],
          }),
        )
        expect(previewOne.result.response.status).toBe(200)
        const tokenOne = (previewOne.result.json as { confirm_token: string }).confirm_token
        const executeBodyOne = {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: [first.id],
          request_id: 'request-count-01',
          confirm_token: tokenOne,
        }
        const executeOne = await measure(() => execute(ctx, executeBodyOne))
        expect(executeOne.result.response.status).toBe(200)
        expect(ctx.fake.calls).toHaveLength(1)
        const replayOne = await measure(() => execute(ctx, executeBodyOne))
        expect(replayOne.result.response.status).toBe(200)
        expect(replayOne.result.json).toMatchObject({ replayed: true })
        expect(ctx.fake.calls).toHaveLength(1)

        const channels = [first]
        for (let index = 0; index < 19; index += 1) {
          channels.push(await makeChannel(ctx.rawDb))
        }
        const ids = channels.map((channel) => channel.id)
        const previewTwenty = await measure(() =>
          preview(ctx, {
            task_type: 'manual_domain_expiry_reminder',
            channel_ids: ids,
          }),
        )
        expect(previewTwenty.result.response.status).toBe(200)
        const tokenTwenty = (previewTwenty.result.json as { confirm_token: string }).confirm_token
        const executeBodyTwenty = {
          task_type: 'manual_domain_expiry_reminder',
          channel_ids: ids,
          request_id: 'request-count-20',
          confirm_token: tokenTwenty,
        }
        const executeTwenty = await measure(() => execute(ctx, executeBodyTwenty))
        expect(executeTwenty.result.response.status).toBe(200)
        expect(executeTwenty.result.json).toMatchObject({
          replayed: false,
          task_log: { result: 'success', summary: { sent: 20, failed: 0 } },
        })
        expect(ctx.fake.calls).toHaveLength(21)
        const replayTwenty = await measure(() => execute(ctx, executeBodyTwenty))
        expect(replayTwenty.result.response.status).toBe(200)
        expect(replayTwenty.result.json).toMatchObject({ replayed: true })
        expect(ctx.fake.calls).toHaveLength(21)

        const counts = {
          one: {
            preview: previewOne.count,
            execute: executeOne.count,
            replay: replayOne.count,
          },
          twenty: {
            preview: previewTwenty.count,
            execute: executeTwenty.count,
            replay: replayTwenty.count,
          },
        }
        console.info(`manual notification query counts (${engine}): ${JSON.stringify(counts)}`)
        expect(counts.one.preview).toBeLessThanOrEqual(6)
        expect(counts.twenty.preview).toBeLessThanOrEqual(6)
        expect(counts.one.execute).toBeLessThanOrEqual(20)
        expect(counts.twenty.execute).toBeLessThanOrEqual(25)
        expect(counts.one.replay).toBeLessThanOrEqual(10)
        expect(counts.twenty.replay).toBeLessThanOrEqual(10)
        expect(ctx.tasks).toHaveLength(0)
      },
      slowTimeout.timeout,
    )
  })
}

describe('manual notification preview adapter budgets', () => {
  const previewEventId = `manual-${'9'.repeat(19)}-${'9'.repeat(19)}`
  const previewCreatedAt = '2000-01-01T00:00:00.000Z'
  const utf8 = new TextEncoder()

  const measureBodyBytes = (
    type: NotificationChannelType,
    content: NotificationContent,
    feishuSigned: boolean,
  ): number => {
    const text = formatNotificationText(content)
    if (type === 'feishu') {
      return utf8.encode(
        JSON.stringify({
          msg_type: 'text',
          content: { text },
          ...(feishuSigned ? { timestamp: '0000000000', sign: 'A'.repeat(44) } : {}),
        }),
      ).byteLength
    }
    if (type === 'dingtalk') {
      return utf8.encode(JSON.stringify({ msgtype: 'text', text: { content: text } })).byteLength
    }
    return utf8.encode(
      JSON.stringify({
        id: previewEventId,
        type: 'domain_expiry_digest',
        created_at: previewCreatedAt,
        data: content,
      }),
    ).byteLength
  }

  const measureBudget = (
    type: NotificationChannelType,
    content: NotificationContent,
    feishuSigned: boolean,
  ): number => {
    if (type === 'telegram' || type === 'discord') {
      const text = formatNotificationText(content)
      return Math.max(text.length, Array.from(text).length)
    }
    return measureBodyBytes(type, content, feishuSigned)
  }

  const exactBudgetContent = (
    type: NotificationChannelType,
    limit: number,
    feishuSigned: boolean,
  ): NotificationContent => {
    for (let lineCount = 1; lineCount <= 300; lineCount += 1) {
      const prefixLines = Array.from({ length: lineCount - 1 }, () => 'a'.repeat(1000))
      const base: NotificationContent = { title: 'T', lines: [...prefixLines, ''] }
      const delta = limit - measureBudget(type, base, feishuSigned)
      if (delta < 0) break
      if (delta <= 1199) {
        const extraTitleChars = Math.min(199, Math.max(0, delta - 1000))
        const content: NotificationContent = {
          title: 'T'.repeat(1 + extraTitleChars),
          lines: [...prefixLines, 'a'.repeat(delta - extraTitleChars)],
        }
        if (measureBudget(type, content, feishuSigned) !== limit) {
          throw new Error(`Exact budget mismatch for ${type}`)
        }
        return content
      }
    }
    throw new Error(`Could not construct exact budget content for ${type}`)
  }

  const cases: {
    type: NotificationChannelType
    limit: number
    feishuSigned: boolean
  }[] = [
    { type: 'telegram', limit: 4096, feishuSigned: false },
    { type: 'discord', limit: 2000, feishuSigned: false },
    { type: 'feishu', limit: 20_480, feishuSigned: true },
    { type: 'feishu', limit: 20_480, feishuSigned: false },
    { type: 'dingtalk', limit: 20_000, feishuSigned: false },
    { type: 'webhook', limit: 65_536, feishuSigned: false },
  ]

  for (const testCase of cases) {
    const name = `${testCase.type}${testCase.type === 'feishu' ? (testCase.feishuSigned ? ' signed' : ' unsigned') : ''}`

    it(`keeps exact-budget ${name} content and truncates one item over with a fitting hint`, () => {
      const adapted = (content: NotificationContent) =>
        adaptNotificationContentForPreview(testCase.type, content, {
          eventType: 'domain_expiry_digest',
          ...(testCase.type === 'feishu' ? { feishuSigned: testCase.feishuSigned } : {}),
        })
      const exact = exactBudgetContent(testCase.type, testCase.limit, testCase.feishuSigned)
      expect(measureBudget(testCase.type, exact, testCase.feishuSigned)).toBe(testCase.limit)
      expect(adapted(exact)).toEqual(exact)

      const over: NotificationContent = {
        title: exact.title,
        lines: [...exact.lines, 'b'],
      }
      expect(measureBudget(testCase.type, over, testCase.feishuSigned)).toBeGreaterThan(
        testCase.limit,
      )
      const trunc = adapted(over)
      expect(trunc).not.toEqual(over)
      expect(trunc.title).toBe(over.title)
      expect(trunc.url).toBeUndefined()
      expect(measureBudget(testCase.type, trunc, testCase.feishuSigned)).toBeLessThanOrEqual(
        testCase.limit,
      )
      const hint = trunc.lines[trunc.lines.length - 1]
      const match = /^……还有 (\d+) 项未显示$/.exec(hint ?? '')
      expect(match).not.toBeNull()
      const shown = trunc.lines.length - 1
      expect(shown).toBeLessThan(over.lines.length)
      expect(Number(match?.[1])).toBe(over.lines.length - shown)
      expect(trunc.lines.slice(0, shown)).toEqual(over.lines.slice(0, shown))
    })
  }
})
