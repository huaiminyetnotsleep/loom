import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseTaskLogOutcomeSummary, parseTaskLogSteps } from '@loom/contracts/task-logs'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING,
  dispatchNotificationsInBatches,
} from '../../src/modules/notifications/dispatcher.js'
import { runScheduledNotificationTickWithDetails } from '../../src/modules/notifications/scheduled.js'
import { createTaskLogService } from '../../src/modules/task-logs/service.js'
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
  HOUR_MS,
  createWebhookChannel,
  insertPendingRecord,
  latestTaskLogRow,
  setNotificationSettings,
  wrapDatabase,
} from '../helpers/automatic.js'

const TARGET_DATE = '2026-12-27'
const STUCK_AT = new Date(AUTOMATIC_NOW_MS - 6 * 60 * 1000).toISOString()
const ORIGINAL_CREATED_AT = new Date(AUTOMATIC_NOW_MS - 25 * HOUR_MS).toISOString()

const originalFetch = globalThis.fetch

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

const paramId = (parameters: SqlValue[] | undefined, index: number): number | null => {
  const value = parameters?.[index]
  return typeof value === 'number' ? value : null
}

const batchKeys = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`)

interface ImmediateBatchRecord {
  key: string
  old?: boolean
}

interface ImmediateBatchScenario {
  name: string
  batchSize: number
  maxTotal: number
  records: readonly ImmediateBatchRecord[]
  claimErrors?: readonly string[]
  expireErrors?: readonly string[]
  expected: {
    sent: readonly string[]
    expired?: readonly string[]
    pending: readonly string[]
    listDueCalls: number
    claimAttempts: readonly string[]
    expireAttempts?: readonly string[]
  }
}

const immediateBatchScenarios: readonly ImmediateBatchScenario[] = [
  {
    name: 'respects the 10x3 budget with 1 claim failure and 30 healthy records (29 healthy sent)',
    batchSize: 10,
    maxTotal: 30,
    records: ['bad', ...batchKeys('healthy-', 30)].map((key) => ({ key })),
    claimErrors: ['bad'],
    expected: {
      sent: batchKeys('healthy-', 29),
      pending: ['bad', 'healthy-30'],
      listDueCalls: 3,
      claimAttempts: ['bad', ...batchKeys('healthy-', 29)],
    },
  },
  {
    name: 'completes all healthy records within a small 2x3 budget around 1 failure',
    batchSize: 2,
    maxTotal: 6,
    records: ['bad', ...batchKeys('healthy-', 3)].map((key) => ({ key })),
    claimErrors: ['bad'],
    expected: {
      sent: batchKeys('healthy-', 3),
      pending: ['bad'],
      listDueCalls: 3,
      claimAttempts: ['bad', ...batchKeys('healthy-', 3)],
    },
  },
  {
    name: 'continues to the total budget after a full first batch of 10 failures (20 of 30 healthy sent)',
    batchSize: 10,
    maxTotal: 30,
    records: [...batchKeys('bad-', 10), ...batchKeys('healthy-', 30)].map((key) => ({ key })),
    claimErrors: batchKeys('bad-', 10),
    expected: {
      sent: batchKeys('healthy-', 20),
      pending: [...batchKeys('bad-', 10), ...batchKeys('healthy-', 30).slice(20)],
      listDueCalls: 3,
      claimAttempts: [...batchKeys('bad-', 10), ...batchKeys('healthy-', 20)],
    },
  },
  {
    name: 'exits boundedly when all records fail across batches',
    batchSize: 2,
    maxTotal: 6,
    records: batchKeys('bad-', 5).map((key) => ({ key })),
    claimErrors: batchKeys('bad-', 5),
    expected: {
      sent: [],
      pending: batchKeys('bad-', 5),
      listDueCalls: 3,
      claimAttempts: batchKeys('bad-', 5),
    },
  },
  {
    name: 'isolates mixed markExpired and claim failures while processing later healthy records',
    batchSize: 2,
    maxTotal: 8,
    records: [
      { key: 'expired-error', old: true },
      { key: 'expired-marked', old: true },
      { key: 'claim-error' },
      { key: 'healthy-1' },
      { key: 'healthy-2' },
    ],
    claimErrors: ['claim-error'],
    expireErrors: ['expired-error'],
    expected: {
      sent: ['healthy-1', 'healthy-2'],
      expired: ['expired-marked'],
      pending: ['expired-error', 'claim-error'],
      listDueCalls: 3,
      claimAttempts: ['claim-error', 'healthy-1', 'healthy-2'],
      expireAttempts: ['expired-error', 'expired-marked'],
    },
  },
  {
    name: 'isolates multiple failures across successive mixed batches without retrying them',
    batchSize: 2,
    maxTotal: 8,
    records: ['bad-1', 'healthy-1', 'bad-2', 'healthy-2', 'bad-3', 'healthy-3'].map((key) => ({
      key,
    })),
    claimErrors: ['bad-1', 'bad-2', 'bad-3'],
    expected: {
      sent: ['healthy-1', 'healthy-2', 'healthy-3'],
      pending: ['bad-1', 'bad-2', 'bad-3'],
      listDueCalls: 4,
      claimAttempts: ['bad-1', 'healthy-1', 'bad-2', 'healthy-2', 'bad-3', 'healthy-3'],
    },
  },
  {
    name: 'preserves the original maxTotal cap when no record fails',
    batchSize: 2,
    maxTotal: 6,
    records: batchKeys('healthy-', 8).map((key) => ({ key })),
    expected: {
      sent: batchKeys('healthy-', 6),
      pending: batchKeys('healthy-', 8).slice(6),
      listDueCalls: 3,
      claimAttempts: batchKeys('healthy-', 6),
    },
  },
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} automatic notification fault statistics`, () => {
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
      await setNotificationSettings(fixture.db)
      return fixture.db
    }

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    const readStatus = async (db: Database, eventKey: string) => {
      const rows = await db.all<{
        status: string
        attempts: number
        last_error: string | null
        sent_at: string | null
        updated_at: string
      }>(
        'SELECT status, attempts, last_error, sent_at, updated_at FROM notification_records WHERE event_key = ?',
        [eventKey],
      )
      return rows[0]
    }

    const listAndDetail = async (db: Database, id: number) => {
      const service = createTaskLogService(db, { now: () => new Date(AUTOMATIC_NOW_MS + 60_000) })
      const listed = await service.list({ range: '7d', pageSize: '100' })
      if (!listed.ok) throw new Error(`list failed: ${listed.error}`)
      const detail = await service.get(String(id))
      if (!detail.ok) throw new Error(`get failed: ${detail.error}`)
      return {
        summary: listed.value.logs.find((log) => log.id === id),
        detail: detail.value,
      }
    }

    it(
      'isolates claim, markExpired, markSent, scheduleRetry and markFailed sync/async exceptions per record without masking the round',
      async () => {
        const db = await setup()
        const okChannel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const retryChannel = await createWebhookChannel(db, 'https://hooks.example.com/retry')
        const badChannel = await createWebhookChannel(db, 'https://hooks.example.com/bad')

        const expireError = await insertPendingRecord(
          db,
          okChannel.id,
          'expire-error',
          ORIGINAL_CREATED_AT,
          AUTOMATIC_NOW,
        )
        await insertPendingRecord(db, okChannel.id, 'expire-ok', ORIGINAL_CREATED_AT, AUTOMATIC_NOW)
        const claimFront = await insertPendingRecord(db, okChannel.id, 'claim-front', AUTOMATIC_NOW)
        await insertPendingRecord(db, okChannel.id, 'ok-middle', AUTOMATIC_NOW)
        const markSentThrow = await insertPendingRecord(
          db,
          okChannel.id,
          'mark-sent-throw',
          AUTOMATIC_NOW,
        )
        const scheduleRetryThrow = await insertPendingRecord(
          db,
          retryChannel.id,
          'schedule-retry-throw',
          AUTOMATIC_NOW,
        )
        const markFailedThrow = await insertPendingRecord(
          db,
          badChannel.id,
          'mark-failed-throw',
          AUTOMATIC_NOW,
        )
        const claimEnd = await insertPendingRecord(db, okChannel.id, 'claim-end', AUTOMATIC_NOW)
        await insertPendingRecord(db, okChannel.id, 'ok-end', AUTOMATIC_NOW)

        const wrapped = wrapDatabase(db, {
          async all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (sql.includes("SET status = 'expired', updated_at = ?")) {
              if (paramId(parameters, 1) === expireError.id) {
                throw new Error('SECRET-MARK-EXPIRED')
              }
            }
            if (sql.includes("SET status = 'sending', attempts = attempts + 1")) {
              const id = paramId(parameters, 1)
              if (id === claimFront.id) throw new Error('SECRET-CLAIM-FRONT')
              if (id === claimEnd.id) return Promise.reject(new Error('SECRET-CLAIM-END'))
            }
            if (sql.includes("SET status = 'sent', sent_at = ?")) {
              if (paramId(parameters, 2) === markSentThrow.id) {
                return Promise.reject(new Error('SECRET-MARK-SENT'))
              }
            }
            if (sql.includes("SET status = 'failed', last_error = ?")) {
              if (paramId(parameters, 2) === markFailedThrow.id) {
                return Promise.reject(new Error('SECRET-MARK-FAILED'))
              }
            }
            if (sql.includes("SET status = 'pending', next_attempt_at = ?")) {
              if (paramId(parameters, 3) === scheduleRetryThrow.id) {
                return Promise.reject(new Error('SECRET-SCHEDULE-RETRY'))
              }
            }
            return next()
          },
        })

        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async (input) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          fetchCalls.push(url)
          if (url.endsWith('/bad')) return new Response('{}', { status: 400 })
          if (url.endsWith('/retry')) return new Response('{}', { status: 500 })
          return new Response('{}', { status: 200 })
        }

        const result = await runRecordedNotificationTick(wrapped, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        // 既有精简返回保持兼容；异常详情写入任务日志。
        expect(result).toMatchObject({
          expiryScan: { status: 'skipped', reason: 'no_due_domains' },
          released: 0,
          dispatch: {
            status: 'completed',
            sent: 2,
            failed: 0,
            retried: 0,
            expired: 1,
            skipped: 0,
          },
        })

        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          result: 'partial',
          error_code: 'storage_error',
        })
        const steps = parseTaskLogSteps('notification_tick', row.steps ?? '')
        expect(steps).toEqual([
          {
            name: 'expiry_scan',
            result: 'skipped',
            error_code: null,
            reason_code: 'no_due_domains',
            stats: { domain_count: 0, inserted: 0 },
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
            error_code: 'storage_error',
            reason_code: null,
            stats: {
              sent: 2,
              failed: 0,
              retried: 0,
              expired: 1,
              skipped: 0,
              processing_errors: 6,
            },
          },
        ])
        const summary = parseTaskLogOutcomeSummary(row.summary ?? '')
        expect(summary).toEqual({
          reason_code: null,
          target_local_date: TARGET_DATE,
          domain_count: 0,
          inserted: 0,
          released: 0,
          exhausted: 0,
          sent: 2,
          failed: 0,
          retried: 0,
          expired: 1,
          skipped: 0,
          processing_errors: 6,
          deleted: null,
          batches: null,
          complete: null,
        })

        expect(fetchCalls).toHaveLength(5)
        expect((await readStatus(db, 'expire-error'))?.status).toBe('pending')
        expect(await readStatus(db, 'expire-ok')).toMatchObject({ status: 'expired', attempts: 0 })
        expect(await readStatus(db, 'claim-front')).toMatchObject({
          status: 'pending',
          attempts: 0,
        })
        expect(await readStatus(db, 'ok-middle')).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: AUTOMATIC_NOW,
        })
        expect(await readStatus(db, 'mark-sent-throw')).toMatchObject({
          status: 'sending',
          attempts: 1,
          sent_at: null,
          last_error: null,
        })
        expect(await readStatus(db, 'schedule-retry-throw')).toMatchObject({
          status: 'sending',
          attempts: 1,
          sent_at: null,
        })
        expect(await readStatus(db, 'mark-failed-throw')).toMatchObject({
          status: 'sending',
          attempts: 1,
          last_error: null,
        })
        expect(await readStatus(db, 'claim-end')).toMatchObject({ status: 'pending', attempts: 0 })
        expect(await readStatus(db, 'ok-end')).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: AUTOMATIC_NOW,
        })

        const warn = vi.mocked(console.warn)
        expect(warn).toHaveBeenCalledWith(NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-')
        expect(JSON.stringify(row)).not.toContain('SECRET-')

        const { summary: listSummary, detail } = await listAndDetail(db, row.id)
        expect(listSummary).toEqual({
          id: row.id,
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'partial',
          error_code: 'storage_error',
          planned_at: AUTOMATIC_NOW,
          started_at: AUTOMATIC_NOW,
          finished_at: AUTOMATIC_NOW,
          duration_ms: 0,
          summary,
        })
        expect(detail).toEqual({
          ...listSummary,
          steps,
          channels: null,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps an externally accepted record in sending on write-back failure and recovers it through release on the next tick',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const record = await insertPendingRecord(db, channel.id, 'write-back-once', AUTOMATIC_NOW)
        let markSentCalls = 0
        const wrapped = wrapDatabase(db, {
          async all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (
              sql.includes("SET status = 'sent', sent_at = ?") &&
              paramId(parameters, 2) === record.id &&
              markSentCalls === 0
            ) {
              markSentCalls += 1
              throw new Error('SECRET-MARK-SENT-RECOVERY')
            }
            return next()
          },
        })
        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async () => {
          fetchCalls.push('ok')
          return new Response('{}', { status: 200 })
        }

        await runRecordedNotificationTick(wrapped, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        expect(fetchCalls).toHaveLength(1)
        expect(await readStatus(db, 'write-back-once')).toEqual({
          status: 'sending',
          attempts: 1,
          last_error: null,
          sent_at: null,
          updated_at: AUTOMATIC_NOW,
        })
        const firstRow = await latestTaskLogRow(db)
        expect(firstRow).toMatchObject({ result: 'failed', error_code: 'storage_error' })
        expect(parseTaskLogSteps('notification_tick', firstRow.steps ?? '')[2]).toEqual({
          name: 'dispatch',
          result: 'failed',
          error_code: 'storage_error',
          reason_code: null,
          stats: {
            sent: 0,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
            processing_errors: 1,
          },
        })

        // 尚未超过卡住阈值时既不会释放也不会再次外呼。
        const nextMs = AUTOMATIC_NOW_MS + 6 * 60 * 1000
        const nextIso = new Date(nextMs).toISOString()
        await runScheduledNotificationTickWithDetails(db, new Date(AUTOMATIC_NOW_MS + 60_000), {
          fetch: fetchImpl,
        })
        expect(fetchCalls).toHaveLength(1)
        expect((await readStatus(db, 'write-back-once'))?.status).toBe('sending')

        const second = await runScheduledNotificationTickWithDetails(db, new Date(nextMs), {
          fetch: fetchImpl,
        })
        expect(second.diagnostics.releaseStuck).toEqual({
          status: 'completed',
          released: 1,
          exhausted: 0,
        })
        expect(second.diagnostics.dispatch).toEqual({
          status: 'completed',
          sent: 1,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
          processing_errors: 0,
        })
        expect(fetchCalls).toHaveLength(2)
        expect(await readStatus(db, 'write-back-once')).toEqual({
          status: 'sent',
          attempts: 2,
          last_error: null,
          sent_at: nextIso,
          updated_at: nextIso,
        })

        const recorded = await runRecordedNotificationTick(db, {
          runtime: 'node',
          plannedAt: nextIso,
          fetch: fetchImpl,
          now: () => new Date(nextMs),
        })
        expect(recorded.released).toBe(0)
        const recoveredRow = await latestTaskLogRow(db)
        expect(recoveredRow).toMatchObject({ result: 'skipped' })
        expect(parseTaskLogSteps('notification_tick', recoveredRow.steps ?? '')[1]).toEqual({
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0, exhausted: 0 },
        })
        expect(parseTaskLogSteps('notification_tick', recoveredRow.steps ?? '')[2]).toEqual({
          name: 'dispatch',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: {
            sent: 0,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
            processing_errors: 0,
          },
        })
      },
      slowTimeout.timeout,
    )

    it(
      'records normal claim competition and conditional update misses as skipped rather than processing errors or real failures',
      async () => {
        const db = await setup()
        const okChannel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const retryChannel = await createWebhookChannel(db, 'https://hooks.example.com/retry')
        const badChannel = await createWebhookChannel(db, 'https://hooks.example.com/bad')
        const competition = await insertPendingRecord(
          db,
          okChannel.id,
          'competition',
          AUTOMATIC_NOW,
        )
        const sentMiss = await insertPendingRecord(db, okChannel.id, 'sent-miss', AUTOMATIC_NOW)
        const retryMiss = await insertPendingRecord(
          db,
          retryChannel.id,
          'retry-miss',
          AUTOMATIC_NOW,
        )
        const failMiss = await insertPendingRecord(db, badChannel.id, 'fail-miss', AUTOMATIC_NOW)

        const wrapped = wrapDatabase(db, {
          async all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (sql.includes("SET status = 'sending', attempts = attempts + 1")) {
              if (paramId(parameters, 1) === competition.id) {
                // 真实并发竞争：另一执行者先完成相同条件的认领，本次认领正常返回 null。
                await db.all(
                  "UPDATE notification_records SET status = 'sending', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending' AND next_attempt_at <= ? AND attempts < 5 RETURNING id",
                  [AUTOMATIC_NOW, competition.id, AUTOMATIC_NOW],
                )
              }
            }
            if (
              sql.includes("SET status = 'sent', sent_at = ?") &&
              paramId(parameters, 2) === sentMiss.id
            ) {
              return []
            }
            if (
              sql.includes("SET status = 'pending', next_attempt_at = ?") &&
              paramId(parameters, 3) === retryMiss.id
            ) {
              return []
            }
            if (
              sql.includes("SET status = 'failed', last_error = ?") &&
              paramId(parameters, 2) === failMiss.id
            ) {
              return []
            }
            return next()
          },
        })

        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async (input) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          fetchCalls.push(url)
          if (url.endsWith('/bad')) return new Response('{}', { status: 400 })
          if (url.endsWith('/retry')) return new Response('{}', { status: 500 })
          return new Response('{}', { status: 200 })
        }

        await runRecordedNotificationTick(wrapped, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        expect(fetchCalls).toHaveLength(3)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'skipped', error_code: null })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')[2]).toEqual({
          name: 'dispatch',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: {
            sent: 0,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 4,
            processing_errors: 0,
          },
        })
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          skipped: 4,
          processing_errors: 0,
          reason_code: 'no_due_domains',
        })
        for (const key of ['competition', 'sent-miss', 'retry-miss', 'fail-miss']) {
          expect(await readStatus(db, key)).toMatchObject({ status: 'sending', attempts: 1 })
        }
        expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('SECRET-')
      },
      slowTimeout.timeout,
    )

    it(
      'bounds immediate multi-batch dispatch after claim failures without retrying the failed record, while later batches continue after write-back errors',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const blocked = await insertPendingRecord(db, channel.id, 'claim-blocked', AUTOMATIC_NOW)
        let claimAttempts = 0
        const wrapped = wrapDatabase(db, {
          async all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (
              sql.includes("SET status = 'sending', attempts = attempts + 1") &&
              paramId(parameters, 1) === blocked.id
            ) {
              claimAttempts += 1
              return Promise.reject(new Error('SECRET-CLAIM-BATCH'))
            }
            return next()
          },
        })
        let listDueCalls = 0
        const countingDb = wrapDatabase(wrapped, {
          all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (
              sql.includes('FROM notification_records AS r') &&
              sql.includes('JOIN notification_channels AS c')
            ) {
              listDueCalls += 1
            }
            return next()
          },
        })
        const fetchImpl: typeof fetch = async () => {
          throw new Error('no external call expected for unclaimed record')
        }
        await dispatchNotificationsInBatches(countingDb, new Date(AUTOMATIC_NOW_MS), {
          batchSize: 1,
          maxTotal: 3,
          fetch: fetchImpl,
        })
        // 首批故障处理完后排除该记录再取一次，取不到即停止；每条故障只尝试一次。
        expect(listDueCalls).toBe(2)
        expect(claimAttempts).toBe(1)
        expect(await readStatus(db, 'claim-blocked')).toMatchObject({
          status: 'pending',
          attempts: 0,
        })

        // 外呼后写回失败会留在 sending，不会在下批重新领取；后续批次仍继续处理其他记录。
        await db.run("DELETE FROM notification_records WHERE event_key = 'claim-blocked'")
        const first = await insertPendingRecord(db, channel.id, 'first-write-back', AUTOMATIC_NOW)
        await insertPendingRecord(db, channel.id, 'second-healthy', AUTOMATIC_NOW)
        let failedOnce = false
        const writeBackDb = wrapDatabase(db, {
          async all<T>(
            sql: string,
            parameters: SqlValue[] | undefined,
            next: () => Promise<T[]>,
          ): Promise<T[]> {
            if (
              sql.includes("SET status = 'sent', sent_at = ?") &&
              paramId(parameters, 2) === first.id &&
              !failedOnce
            ) {
              failedOnce = true
              return Promise.reject(new Error('SECRET-WRITE-BACK-BATCH'))
            }
            return next()
          },
        })
        const laterCalls: string[] = []
        const okFetch: typeof fetch = async () => {
          laterCalls.push('sent')
          return new Response('{}', { status: 200 })
        }
        await dispatchNotificationsInBatches(writeBackDb, new Date(AUTOMATIC_NOW_MS), {
          batchSize: 1,
          maxTotal: 3,
          fetch: okFetch,
        })
        expect(laterCalls).toHaveLength(2)
        expect(await readStatus(db, 'first-write-back')).toMatchObject({
          status: 'sending',
          attempts: 1,
        })
        expect(await readStatus(db, 'second-healthy')).toMatchObject({
          status: 'sent',
          attempts: 1,
        })
        expect(vi.mocked(console.warn)).toHaveBeenCalledWith(
          NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING,
        )
        expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('SECRET-')
      },
      slowTimeout.timeout,
    )

    for (const scenario of immediateBatchScenarios) {
      it(
        scenario.name,
        async () => {
          const db = await setup()
          const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
          const ids = new Map<string, number>()
          for (const item of scenario.records) {
            const record = item.old
              ? await insertPendingRecord(
                  db,
                  channel.id,
                  item.key,
                  ORIGINAL_CREATED_AT,
                  AUTOMATIC_NOW,
                )
              : await insertPendingRecord(db, channel.id, item.key, AUTOMATIC_NOW)
            ids.set(item.key, record.id)
          }
          const idOf = (key: string): number => {
            const id = ids.get(key)
            if (id === undefined) throw new Error(`missing record ${key}`)
            return id
          }
          const claimErrorIds = new Set((scenario.claimErrors ?? []).map(idOf))
          const expireErrorIds = new Set((scenario.expireErrors ?? []).map(idOf))
          let listDueCalls = 0
          const claimAttempts: number[] = []
          const expireAttempts: number[] = []
          const wrapped = wrapDatabase(db, {
            async all<T>(
              sql: string,
              parameters: SqlValue[] | undefined,
              next: () => Promise<T[]>,
            ): Promise<T[]> {
              if (
                sql.includes('FROM notification_records AS r') &&
                sql.includes('JOIN notification_channels AS c')
              ) {
                listDueCalls += 1
              }
              if (sql.includes("SET status = 'sending', attempts = attempts + 1")) {
                const id = paramId(parameters, 1)
                if (id !== null) {
                  claimAttempts.push(id)
                  if (claimErrorIds.has(id)) throw new Error('SECRET-CLAIM-BATCH-SCENARIO')
                }
              }
              if (sql.includes("SET status = 'expired', updated_at = ?")) {
                const id = paramId(parameters, 1)
                if (id !== null) {
                  expireAttempts.push(id)
                  if (expireErrorIds.has(id)) {
                    return Promise.reject(new Error('SECRET-EXPIRE-BATCH-SCENARIO'))
                  }
                }
              }
              return next()
            },
          })
          const sentIds: number[] = []
          const fetchImpl: typeof fetch = async (_input, init) => {
            const webhookId = new Headers(init?.headers).get('webhook-id')
            if (webhookId === null || !webhookId.startsWith('notification-')) {
              throw new Error('missing notification webhook id')
            }
            const id = Number(webhookId.slice('notification-'.length))
            if (!Number.isSafeInteger(id)) throw new Error('invalid notification webhook id')
            sentIds.push(id)
            return new Response('{}', { status: 200 })
          }

          await dispatchNotificationsInBatches(wrapped, new Date(AUTOMATIC_NOW_MS), {
            batchSize: scenario.batchSize,
            maxTotal: scenario.maxTotal,
            fetch: fetchImpl,
          })

          const keyById = new Map<number, string>(
            [...ids].map(([key, id]): [number, string] => [id, key]),
          )
          const keysOf = (values: readonly number[]): string[] =>
            values.map((value) => {
              const key = keyById.get(value)
              if (key === undefined) throw new Error(`unknown notification id ${value}`)
              return key
            })
          expect(sentIds).toHaveLength(scenario.expected.sent.length)
          expect(keysOf(sentIds).sort()).toEqual([...scenario.expected.sent].sort())
          expect(keysOf(claimAttempts)).toEqual(scenario.expected.claimAttempts)
          expect(keysOf(expireAttempts)).toEqual(scenario.expected.expireAttempts ?? [])
          expect(listDueCalls).toBe(scenario.expected.listDueCalls)
          for (const key of scenario.expected.sent) {
            expect(await readStatus(db, key)).toMatchObject({
              status: 'sent',
              attempts: 1,
              sent_at: AUTOMATIC_NOW,
              last_error: null,
            })
          }
          for (const key of scenario.expected.expired ?? []) {
            expect(await readStatus(db, key)).toMatchObject({
              status: 'expired',
              attempts: 0,
              sent_at: null,
              last_error: null,
            })
          }
          for (const key of scenario.expected.pending) {
            expect(await readStatus(db, key)).toMatchObject({
              status: 'pending',
              attempts: 0,
              sent_at: null,
              last_error: null,
            })
          }
          expect(
            vi
              .mocked(console.warn)
              .mock.calls.every(
                ([message]) => message === NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING,
              ),
          ).toBe(true)
          expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('SECRET-')
        },
        slowTimeout.timeout,
      )
    }

    it(
      'reports exhausted stuck records without treating the tick as an empty or fully successful run',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const exhausted = await insertPendingRecord(
          db,
          channel.id,
          'exhausted-stuck',
          AUTOMATIC_NOW,
        )
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 5, updated_at = ? WHERE id = ?",
          [STUCK_AT, exhausted.id],
        )
        const fetchImpl: typeof fetch = async () => {
          throw new Error('no fetch expected for exhausted record')
        }

        const detailed = await runScheduledNotificationTickWithDetails(
          db,
          new Date(AUTOMATIC_NOW_MS),
          { fetch: fetchImpl },
        )
        expect(detailed.result).toMatchObject({
          expiryScan: { status: 'skipped', reason: 'no_due_domains' },
          released: 0,
          dispatch: {
            status: 'completed',
            sent: 0,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        })
        expect(detailed.diagnostics.releaseStuck).toEqual({
          status: 'completed',
          released: 0,
          exhausted: 1,
        })
        expect(await readStatus(db, 'exhausted-stuck')).toMatchObject({
          status: 'failed',
          attempts: 5,
          last_error: 'unknown',
          sent_at: null,
        })

        const again = await insertPendingRecord(db, channel.id, 'exhausted-stuck-2', AUTOMATIC_NOW)
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 5, updated_at = ? WHERE id = ?",
          [STUCK_AT, again.id],
        )
        const recorded = await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        expect(recorded.released).toBe(0)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'partial', error_code: null })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'skipped',
            error_code: null,
            reason_code: 'no_due_domains',
            stats: { domain_count: 0, inserted: 0 },
          },
          {
            name: 'release_stuck',
            result: 'partial',
            error_code: null,
            reason_code: null,
            stats: { released: 0, exhausted: 1 },
          },
          {
            name: 'dispatch',
            result: 'no_work',
            error_code: null,
            reason_code: null,
            stats: {
              sent: 0,
              failed: 0,
              retried: 0,
              expired: 0,
              skipped: 0,
              processing_errors: 0,
            },
          },
        ])
        const summary = parseTaskLogOutcomeSummary(row.summary ?? '')
        expect(summary).toEqual({
          reason_code: null,
          target_local_date: TARGET_DATE,
          domain_count: 0,
          inserted: 0,
          released: 0,
          exhausted: 1,
          sent: 0,
          failed: 0,
          retried: 0,
          expired: 0,
          skipped: 0,
          processing_errors: 0,
          deleted: null,
          batches: null,
          complete: null,
        })
        const { summary: listSummary, detail } = await listAndDetail(db, row.id)
        expect(listSummary?.summary).toEqual(summary)
        expect(detail.summary).toEqual(summary)
        expect(detail.steps).toEqual(parseTaskLogSteps('notification_tick', row.steps ?? ''))
        expect(await readStatus(db, 'exhausted-stuck-2')).toMatchObject({
          status: 'failed',
          attempts: 5,
          last_error: 'unknown',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'counts recovered pending and terminally exhausted stuck records separately and keeps real dispatch results independent',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const recovered = await insertPendingRecord(db, channel.id, 'stuck-recover', AUTOMATIC_NOW)
        const stuckExhausted = await insertPendingRecord(
          db,
          channel.id,
          'stuck-exhausted',
          AUTOMATIC_NOW,
        )
        const pendingExhausted = await insertPendingRecord(
          db,
          channel.id,
          'pending-exhausted',
          AUTOMATIC_NOW,
        )
        await insertPendingRecord(db, channel.id, 'normal-pending', AUTOMATIC_NOW)
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 1, updated_at = ? WHERE id = ?",
          [STUCK_AT, recovered.id],
        )
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 5, updated_at = ? WHERE id = ?",
          [STUCK_AT, stuckExhausted.id],
        )
        await db.run('UPDATE notification_records SET attempts = 5 WHERE id = ?', [
          pendingExhausted.id,
        ])
        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async () => {
          fetchCalls.push('sent')
          return new Response('{}', { status: 200 })
        }

        await runRecordedNotificationTick(db, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        expect(fetchCalls).toHaveLength(2)
        expect(await readStatus(db, 'stuck-recover')).toMatchObject({
          status: 'sent',
          attempts: 2,
        })
        expect(await readStatus(db, 'normal-pending')).toMatchObject({
          status: 'sent',
          attempts: 1,
        })
        for (const key of ['stuck-exhausted', 'pending-exhausted']) {
          expect(await readStatus(db, key)).toMatchObject({
            status: 'failed',
            attempts: 5,
            last_error: 'unknown',
            sent_at: null,
          })
        }
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'partial', error_code: null })
        expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
          {
            name: 'expiry_scan',
            result: 'skipped',
            error_code: null,
            reason_code: 'no_due_domains',
            stats: { domain_count: 0, inserted: 0 },
          },
          {
            name: 'release_stuck',
            result: 'partial',
            error_code: null,
            reason_code: null,
            stats: { released: 1, exhausted: 2 },
          },
          {
            name: 'dispatch',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: {
              sent: 2,
              failed: 0,
              retried: 0,
              expired: 0,
              skipped: 0,
              processing_errors: 0,
            },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          released: 1,
          exhausted: 2,
          sent: 2,
          failed: 0,
          processing_errors: 0,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'keeps new counts in list and detail responses and parses legacy stored summary and steps without those keys',
      async () => {
        const db = await setup()
        const legacyStarted = '2026-12-27T09:00:00.000Z'
        const legacyFinished = '2026-12-27T09:00:01.000Z'
        await db.run(
          `INSERT INTO task_log (task_type, trigger_source, runtime, result, error_code, request_id, planned_at, started_at, finished_at, duration_ms, steps, channels, summary)
           VALUES ('notification_tick', 'schedule', 'node', 'skipped', NULL, NULL, NULL, ?, ?, 1000, ?, NULL, ?)`,
          [
            legacyStarted,
            legacyFinished,
            JSON.stringify([
              {
                name: 'expiry_scan',
                result: 'skipped',
                error_code: null,
                reason_code: 'no_due_domains',
                stats: { domain_count: 0, inserted: 0 },
              },
              {
                name: 'release_stuck',
                result: 'no_work',
                error_code: null,
                reason_code: null,
                stats: { released: 0 },
              },
              {
                name: 'dispatch',
                result: 'no_work',
                error_code: null,
                reason_code: null,
                stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0 },
              },
            ]),
            JSON.stringify({
              reason_code: 'no_due_domains',
              target_local_date: '2026-12-26',
              domain_count: 0,
              inserted: 0,
              released: 0,
              sent: 0,
              failed: 0,
              retried: 0,
              expired: 0,
              skipped: 0,
              deleted: null,
              batches: null,
              complete: null,
            }),
          ],
        )
        const legacyRow = await db.all<{ id: number; summary: string | null }>(
          'SELECT id, summary FROM task_log ORDER BY id DESC LIMIT 1',
        )
        const legacyId = legacyRow[0]?.id
        if (legacyId === undefined) throw new Error('legacy row missing')
        const service = createTaskLogService(db, { now: () => new Date(AUTOMATIC_NOW_MS) })
        const legacyList = await service.list({ range: '7d', pageSize: '100' })
        if (!legacyList.ok) throw new Error(`list failed: ${legacyList.error}`)
        const legacySummary = legacyList.value.logs.find((log) => log.id === legacyId)?.summary
        expect(legacySummary).toMatchObject({
          exhausted: null,
          processing_errors: null,
        })
        expect(legacySummary).toBeDefined()
        const legacyDetail = await service.get(String(legacyId))
        if (!legacyDetail.ok) throw new Error(`get failed: ${legacyDetail.error}`)
        expect(legacyDetail.value.summary).toEqual(legacySummary)
        expect(
          parseTaskLogSteps('notification_tick', JSON.stringify(legacyDetail.value.steps)),
        ).toEqual(legacyDetail.value.steps)
        const legacyStepStats = legacyDetail.value.steps?.[1]?.stats
        expect(legacyStepStats).toEqual({ released: 0 })
        // 再写一条带新计数的记录，列表摘要与详情同步读取同一份计数。
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/ok')
        const record = await insertPendingRecord(db, channel.id, 'new-summary', AUTOMATIC_NOW)
        await db.run(
          "UPDATE notification_records SET status = 'sending', attempts = 5, updated_at = ? WHERE id = ?",
          [STUCK_AT, record.id],
        )
        await runRecordedNotificationTick(db, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: async () => new Response('{}', { status: 200 }),
          now: () => new Date(AUTOMATIC_NOW_MS),
        })
        const newRow = await latestTaskLogRow(db)
        const { summary, detail } = await listAndDetail(db, newRow.id)
        expect(summary?.summary).toEqual(parseTaskLogOutcomeSummary(newRow.summary ?? ''))
        expect(detail.summary).toEqual(summary?.summary)
        expect(detail.steps).toEqual(parseTaskLogSteps('notification_tick', newRow.steps ?? ''))
        expect(detail.steps?.[1]?.stats).toEqual({ released: 0, exhausted: 1 })
        expect(detail.steps?.[2]?.stats).toMatchObject({ processing_errors: 0 })
        expect(JSON.stringify(legacyDetail.value)).not.toContain('SECRET-')
      },
      slowTimeout.timeout,
    )
  })
}
