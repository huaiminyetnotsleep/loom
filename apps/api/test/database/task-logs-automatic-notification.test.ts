import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseTaskLogOutcomeSummary, parseTaskLogSteps } from '@loom/contracts/task-logs'
import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING } from '../../src/modules/notifications/dispatcher.js'
import { NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING } from '../../src/modules/notifications/scheduled.js'
import {
  NOTIFICATION_SETTINGS_CORRUPTED_WARNING,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import { runRecordedNotificationTick } from '../../src/modules/task-logs/automatic.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import {
  AUTOMATIC_NOW,
  AUTOMATIC_NOW_MS,
  addDomain,
  countTable,
  createMutableClock,
  createWebhookChannel,
  insertPendingRecord,
  latestTaskLogRow,
  listTaskLogRows,
  setNotificationSettings,
  wrapDatabase,
} from '../helpers/automatic.js'

const TARGET_DATE = '2026-12-27'

const originalFetch = globalThis.fetch

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} automatic notification tick task logs`, () => {
    let fixture: Fixture | undefined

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

    const setup = async (): Promise<Database> => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      return fixture.db
    }

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    it(
      'records one start/finish row per actual tick with runtime, planned time, duration, target date and everyday stats',
      async () => {
        const db = await setup()
        await setNotificationSettings(db)
        await createWebhookChannel(db)
        await addDomain(db, 'expiring.example', TARGET_DATE)

        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async (input) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          fetchCalls.push(url)
          clock.advance(250)
          return new Response('{}', { status: 200 })
        }

        const plannedAt = '2026-12-27T10:00:00.000Z'
        const result = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt,
          fetch: fetchImpl,
          now: clock.now,
        })

        expect(result).toEqual({
          expiryScan: {
            status: 'completed',
            localDate: TARGET_DATE,
            domainCount: 1,
            inserted: 1,
          },
          released: 0,
          dispatch: {
            status: 'completed',
            sent: 1,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        })
        expect(fetchCalls).toEqual(['https://hooks.example.com/notify'])
        expect(await countTable(db, 'notification_records')).toBe(1)
        expect(await countTable(db, 'task_log')).toBe(1)

        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'success',
          error_code: null,
          request_id: null,
          planned_at: plannedAt,
          started_at: AUTOMATIC_NOW,
          finished_at: new Date(AUTOMATIC_NOW_MS + 250).toISOString(),
          duration_ms: 250,
          channels: null,
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { domain_count: 1, inserted: 1 },
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { sent: 1, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toEqual({
          reason_code: null,
          target_local_date: TARGET_DATE,
          domain_count: 1,
          inserted: 1,
          released: 0,
          exhausted: 0,
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
          processing_errors: 0,
          deleted: null,
          batches: null,
          complete: null,
        })

        // 同一名义日再次实际运行仍单独记录一行，并按原因真实标记为 already_reminded。
        clock.setMs(AUTOMATIC_NOW_MS)
        const repeated = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt,
          fetch: fetchImpl,
          now: clock.now,
        })
        expect(repeated).toMatchObject({
          expiryScan: { status: 'skipped', reason: 'already_reminded' },
          released: 0,
          dispatch: { status: 'completed', sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        expect(fetchCalls).toHaveLength(1)
        expect(await countTable(db, 'task_log')).toBe(2)
        const second = (await listTaskLogRows(db))[1]
        if (!second) throw new Error('missing second task log')
        expect(second).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'skipped',
          error_code: null,
          planned_at: plannedAt,
          started_at: AUTOMATIC_NOW,
          finished_at: AUTOMATIC_NOW,
          duration_ms: 0,
        })
        expect(parseTaskLogSteps('notification_tick', second.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'skipped',
            error_code: null,
            reason_code: 'already_reminded',
            stats: null,
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
          },
        ])
        expect(parseTaskLogOutcomeSummary(second.summary ?? '')).toMatchObject({
          reason_code: 'already_reminded',
          target_local_date: TARGET_DATE,
          domain_count: null,
          inserted: null,
          released: 0,
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'records disabled, no_due_domains and genuine no_enabled_channels skips without guessing',
      async () => {
        const db = await setup()
        await setNotificationSettings(db, { enabled: false })
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const guardFetch: typeof fetch = async () => {
          throw new Error('no channel should send')
        }

        const disabled = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(disabled).toEqual({
          expiryScan: { status: 'skipped', reason: 'disabled' },
          released: 0,
          dispatch: { status: 'skipped', reason: 'disabled' },
        })
        let row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'skipped',
          error_code: null,
          planned_at: AUTOMATIC_NOW,
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'skipped',
            error_code: null,
            reason_code: 'disabled',
            stats: null,
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'skipped',
            error_code: null,
            reason_code: 'disabled',
            stats: null,
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          reason_code: 'disabled',
          target_local_date: null,
          domain_count: null,
          inserted: null,
          released: 0,
        })

        // 打开设置但没有任何命中域名：no_due_domains 优先于渠道判断，目标名义日仍保留。
        await setNotificationSettings(db)
        await addDomain(db, 'far-away.example', '2030-01-01')
        const noDue = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(noDue).toMatchObject({
          expiryScan: { status: 'skipped', reason: 'no_due_domains' },
          released: 0,
          dispatch: { status: 'completed', sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'skipped', error_code: null })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')[0]).toEqual({
          name: 'expiry_scan',
          result: 'skipped',
          error_code: null,
          reason_code: 'no_due_domains',
          stats: { domain_count: 0, inserted: 0 },
        })
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          reason_code: 'no_due_domains',
          target_local_date: TARGET_DATE,
          domain_count: 0,
          inserted: 0,
          released: 0,
          sent: 0,
        })

        // 确有命中域名但确实没有启用渠道：才是 no_enabled_channels。
        await addDomain(db, 'due.example', TARGET_DATE)
        const noChannels = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(noChannels).toMatchObject({
          expiryScan: {
            status: 'completed',
            localDate: TARGET_DATE,
            domainCount: 1,
            inserted: 0,
          },
          released: 0,
          dispatch: { status: 'completed', sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'skipped', error_code: null })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')[0]).toEqual({
          name: 'expiry_scan',
          result: 'skipped',
          error_code: null,
          reason_code: 'no_enabled_channels',
          stats: { domain_count: 1, inserted: 0 },
        })
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          reason_code: 'no_enabled_channels',
          target_local_date: TARGET_DATE,
          domain_count: 1,
          inserted: 0,
          released: 0,
          sent: 0,
        })
        expect(await countTable(db, 'notification_records')).toBe(0)
      },
      slowTimeout.timeout,
    )

    it(
      'keeps the nominal target local date across midnight when skipping as too_late',
      async () => {
        const db = await setup()
        await setNotificationSettings(db, { reminderTime: '23:00', tzOffset: 0 })
        const now = new Date('2026-12-28T06:00:00.000Z')
        const clock = createMutableClock(now.getTime())
        const result = await runRecordedNotificationTick(db, {
          runtime: 'node',
          plannedAt: now.toISOString(),
          fetch: async () => {
            throw new Error('no fetch expected')
          },
          now: clock.now,
        })
        expect(result).toMatchObject({
          expiryScan: { status: 'skipped', reason: 'too_late' },
          released: 0,
          dispatch: { status: 'completed', sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'node',
          result: 'skipped',
          error_code: null,
          planned_at: '2026-12-28T06:00:00.000Z',
          started_at: '2026-12-28T06:00:00.000Z',
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')[0]).toEqual({
          name: 'expiry_scan',
          result: 'skipped',
          error_code: null,
          reason_code: 'too_late',
          stats: null,
        })
        const summary = parseTaskLogOutcomeSummary(row.summary ?? '')
        expect(summary).toMatchObject({
          reason_code: 'too_late',
          target_local_date: '2026-12-27',
          domain_count: null,
          inserted: null,
          released: 0,
          sent: 0,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'isolates corrupted settings, corrupted timezone and unavailable settings/timezone with distinct codes',
      async () => {
        const db = await setup()
        const warn = vi.mocked(console.warn)
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const guardFetch: typeof fetch = async () => {
          throw new Error('no fetch expected')
        }

        await appSettings(db).set(
          NOTIFICATION_SETTINGS_KEY,
          '{"enabled":"secret-settings-value"}',
          AUTOMATIC_NOW,
        )
        const corrupted = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(corrupted).toMatchObject({
          expiryScan: null,
          released: 0,
          dispatch: { status: 'skipped', reason: 'settings_unavailable' },
        })
        let row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'failed',
          error_code: 'settings_corrupted',
          runtime: 'worker',
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'failed',
            error_code: 'settings_corrupted',
            reason_code: null,
            stats: null,
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'failed',
            error_code: 'settings_corrupted',
            reason_code: null,
            stats: null,
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          target_local_date: null,
          domain_count: null,
          released: 0,
        })
        const corruptedWarnings = JSON.stringify(warn.mock.calls)
        expect(corruptedWarnings).toContain(NOTIFICATION_SETTINGS_CORRUPTED_WARNING)
        expect(corruptedWarnings).toContain(NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING)
        expect(corruptedWarnings).toContain(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
        expect(JSON.stringify(row)).not.toContain('secret-settings-value')

        await setNotificationSettings(db)
        await appSettings(db).set(SYSTEM_TIME_ZONE_KEY, '"Mars/Olympus"', AUTOMATIC_NOW)
        const badZone = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(badZone).toMatchObject({
          expiryScan: null,
          released: 0,
          dispatch: { status: 'completed', sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'failed',
          error_code: 'timezone_corrupted',
          runtime: 'worker',
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'failed',
            error_code: 'timezone_corrupted',
            reason_code: null,
            stats: null,
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
          },
        ])

        // 设置/时区读取抛存储错误：与损坏区分，派发读到的是 settings_unavailable。
        warn.mockClear()
        const unavailableDb = wrapDatabase(db, {
          all: async (sql, _parameters, next) => {
            if (sql.includes('FROM app_settings')) throw new Error('secret-db-unavailable')
            return next()
          },
        })
        const unavailable = await runRecordedNotificationTick(unavailableDb, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: guardFetch,
          now: clock.now,
        })
        expect(unavailable).toMatchObject({
          expiryScan: null,
          released: 0,
          dispatch: { status: 'skipped', reason: 'settings_unavailable' },
        })
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'failed',
          error_code: 'timezone_unavailable',
          runtime: 'worker',
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'failed',
            error_code: 'timezone_unavailable',
            reason_code: null,
            stats: null,
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'failed',
            error_code: 'settings_unavailable',
            reason_code: null,
            stats: null,
          },
        ])
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-db-unavailable')
        expect(JSON.stringify(row)).not.toContain('secret-db-unavailable')
      },
      slowTimeout.timeout,
    )

    it(
      'preserves target date and hit count when expiry enqueue fails with a sanitized storage error',
      async () => {
        const db = await setup()
        await setNotificationSettings(db)
        await createWebhookChannel(db)
        await addDomain(db, 'expiring.example', TARGET_DATE)
        await db.run(
          "CREATE TRIGGER fail_notification_insert BEFORE INSERT ON notification_records BEGIN SELECT RAISE(ABORT, 'secret-insert-detail'); END",
        )
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const result = await runRecordedNotificationTick(db, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: async () => {
            throw new Error('no fetch expected')
          },
          now: clock.now,
        })
        expect(result).toMatchObject({ expiryScan: null, released: 0 })
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'failed',
          error_code: 'storage_error',
          runtime: 'node',
          planned_at: AUTOMATIC_NOW,
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { domain_count: 1 },
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          target_local_date: TARGET_DATE,
          domain_count: 1,
          inserted: null,
          released: 0,
          sent: 0,
        })
        expect(JSON.stringify(row)).not.toContain('secret-insert-detail')
        expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
          'secret-insert-detail',
        )
      },
      slowTimeout.timeout,
    )

    it(
      'records sent/failed/retried/expired/skipped dispatch counts and reports partial when deliveries fail or retry',
      async () => {
        const db = await setup()
        await setNotificationSettings(db)
        const okChannel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        await createWebhookChannel(db, 'https://hooks.example.com/fail')
        await createWebhookChannel(db, 'https://hooks.example.com/retry')
        await addDomain(db, 'expiring.example', TARGET_DATE)
        await insertPendingRecord(
          db,
          okChannel.id,
          'old-expired-record',
          new Date(AUTOMATIC_NOW_MS - 25 * 60 * 60 * 1000).toISOString(),
          AUTOMATIC_NOW,
        )

        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async (input) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          fetchCalls.push(url)
          if (url.endsWith('/ok')) return new Response('{}', { status: 200 })
          if (url.endsWith('/fail')) return new Response('{}', { status: 400 })
          return new Response('{}', { status: 500 })
        }

        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const result = await runRecordedNotificationTick(db, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: clock.now,
        })
        expect(result).toMatchObject({
          expiryScan: {
            status: 'completed',
            localDate: TARGET_DATE,
            domainCount: 1,
            inserted: 3,
          },
          released: 0,
          dispatch: {
            status: 'completed',
            sent: 1,
            failed: 1,
            retried: 1,
            expired: 1,
            skipped: 0,
          },
        })
        expect(fetchCalls).toHaveLength(3)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'partial',
          error_code: null,
          planned_at: AUTOMATIC_NOW,
          runtime: 'node',
        })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { domain_count: 1, inserted: 3 },
          },
          {
            name: 'release_stuck',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 0 },
          },
          {
            name: 'dispatch',
            result: 'partial',
            error_code: null,
            reason_code: null,
            stats: { sent: 1, failed: 1, retried: 1, expired: 1, skipped: 0, processing_errors: 0 },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toEqual({
          reason_code: null,
          target_local_date: TARGET_DATE,
          domain_count: 1,
          inserted: 3,
          released: 0,
          exhausted: 0,
          sent: 1,
          failed: 1,
          retried: 1,
          expired: 1,
          skipped: 0,
          processing_errors: 0,
          deleted: null,
          batches: null,
          complete: null,
        })
        const statuses = await db.all<{ event_key: string; status: string; attempts: number }>(
          'SELECT event_key, status, attempts FROM notification_records ORDER BY id ASC',
        )
        expect(statuses.map((item) => [item.event_key, item.status, item.attempts])).toEqual([
          ['old-expired-record', 'expired', 0],
          ['expiry:v2:2026-12-27', 'sent', 1],
          ['expiry:v2:2026-12-27', 'failed', 1],
          ['expiry:v2:2026-12-27', 'pending', 1],
        ])
      },
      slowTimeout.timeout,
    )
  })
}
