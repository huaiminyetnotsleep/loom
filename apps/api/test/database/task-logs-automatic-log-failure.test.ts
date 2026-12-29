import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '@loom/database/domains'
import { createOperationLogCleanup } from '../../src/modules/operation-logs/service.js'
import {
  runRecordedCleanup,
  runRecordedNotificationTick,
} from '../../src/modules/task-logs/automatic.js'
import {
  TASK_LOG_FINISH_FAILURE_WARNING,
  TASK_LOG_START_FAILURE_WARNING,
} from '../../src/modules/task-logs/service.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import {
  AUTOMATIC_NOW,
  AUTOMATIC_NOW_MS,
  DAY_MS,
  addDomain,
  countTable,
  createMutableClock,
  createWebhookChannel,
  insertPendingRecord,
  latestTaskLogRow,
  setNotificationSettings,
  wrapDatabase,
} from '../helpers/automatic.js'

const CUTOFF_MS = AUTOMATIC_NOW_MS - 30 * DAY_MS
const iso = (ms: number) => new Date(ms).toISOString()

const insertOperationLog = (db: Database, occurredAt: string) =>
  db.run(
    "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
    [occurredAt],
  )

const insertRawTaskLog = (db: Database, startedAt: string) =>
  db.run(
    "INSERT INTO task_log (task_type, trigger_source, runtime, result, started_at) VALUES ('notification_tick', 'schedule', 'worker', 'running', ?)",
    [startedAt],
  )

const seedExpiredRows = async (db: Database, channelId: number, label: string) => {
  const old = iso(CUTOFF_MS - 1000)
  await insertOperationLog(db, old)
  await insertPendingRecord(db, channelId, `old-notification-${label}`, old, old)
  await insertRawTaskLog(db, old)
}

const failOnSql = (db: Database, fragment: string, message: string): Database =>
  wrapDatabase(db, {
    all: async (sql, _parameters, next) => {
      if (sql.includes(fragment)) throw new Error(message)
      return next()
    },
  })

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} task log write failure isolation`, () => {
    let fixture: Fixture | undefined

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(async () => {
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
      'keeps all three cleanup steps working when task log start or finish writes fail',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/notify')
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const warn = vi.mocked(console.warn)

        await seedExpiredRows(db, channel.id, 'start-fail')
        const startFailDb = failOnSql(db, 'INSERT INTO task_log', 'secret-start-failure')
        await runRecordedCleanup(startFailDb, {
          runtime: 'worker',
          triggerSource: 'schedule',
          plannedAt: AUTOMATIC_NOW,
          operationLogCleanup: createOperationLogCleanup(startFailDb, { now: clock.now }),
          now: clock.now,
        })
        expect(await countTable(db, 'operation_log')).toBe(0)
        expect(await countTable(db, 'notification_records')).toBe(0)
        expect(await countTable(db, 'task_log')).toBe(0)
        expect(warn.mock.calls).toContainEqual([TASK_LOG_START_FAILURE_WARNING])
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-start-failure')

        warn.mockClear()
        await seedExpiredRows(db, channel.id, 'finish-fail')
        const finishFailDb = failOnSql(db, 'UPDATE task_log', 'secret-finish-failure')
        await runRecordedCleanup(finishFailDb, {
          runtime: 'node',
          triggerSource: 'startup',
          plannedAt: null,
          operationLogCleanup: createOperationLogCleanup(finishFailDb, { now: clock.now }),
          now: clock.now,
        })
        expect(await countTable(db, 'operation_log')).toBe(0)
        expect(await countTable(db, 'notification_records')).toBe(0)
        expect(await countTable(db, 'task_log')).toBe(1)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'cleanup',
          trigger_source: 'startup',
          runtime: 'node',
          result: 'running',
          error_code: null,
          planned_at: null,
          started_at: AUTOMATIC_NOW,
          finished_at: null,
          duration_ms: null,
          steps: null,
          summary: null,
        })
        expect(warn.mock.calls).toContainEqual([TASK_LOG_FINISH_FAILURE_WARNING])
        const warnings = JSON.stringify(warn.mock.calls)
        expect(warnings).not.toContain('secret-finish-failure')
        expect(JSON.stringify(await latestTaskLogRow(db))).not.toContain('secret-finish-failure')
      },
      slowTimeout.timeout,
    )

    it(
      'keeps the notification tick business result and side effects when task log start or finish writes fail',
      async () => {
        const db = await setup()
        await setNotificationSettings(db)
        await createWebhookChannel(db, 'https://hooks.example.com/notify')
        await addDomain(db, 'expiring.example', '2026-12-27')
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const warn = vi.mocked(console.warn)
        const fetchCalls: string[] = []
        const fetchImpl: typeof fetch = async (input) => {
          fetchCalls.push(
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
          )
          return new Response('{}', { status: 200 })
        }

        const startFailDb = failOnSql(db, 'INSERT INTO task_log', 'secret-tick-start')
        const first = await runRecordedNotificationTick(startFailDb, {
          runtime: 'worker',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: clock.now,
        })
        expect(first).toMatchObject({
          expiryScan: { status: 'completed', localDate: '2026-12-27', domainCount: 1, inserted: 1 },
          released: 0,
          dispatch: { status: 'completed', sent: 1, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        expect(fetchCalls).toHaveLength(1)
        expect(await countTable(db, 'notification_records')).toBe(1)
        expect(await countTable(db, 'task_log')).toBe(0)
        expect(warn.mock.calls).toContainEqual([TASK_LOG_START_FAILURE_WARNING])
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-tick-start')

        // 清空上一轮通知记录后再次运行：任务日志完成写失败不影响业务成功与通知发送。
        warn.mockClear()
        await db.run('DELETE FROM notification_records')
        const finishFailDb = failOnSql(db, 'UPDATE task_log', 'secret-tick-finish')
        const second = await runRecordedNotificationTick(finishFailDb, {
          runtime: 'node',
          plannedAt: AUTOMATIC_NOW,
          fetch: fetchImpl,
          now: clock.now,
        })
        expect(second).toMatchObject({
          expiryScan: { status: 'completed', localDate: '2026-12-27', domainCount: 1, inserted: 1 },
          released: 0,
          dispatch: { status: 'completed', sent: 1, failed: 0, retried: 0, expired: 0, skipped: 0 },
        })
        expect(fetchCalls).toHaveLength(2)
        expect(await countTable(db, 'notification_records')).toBe(1)
        const statusRows = await db.all<{ status: string }>(
          'SELECT status FROM notification_records',
        )
        expect(statusRows).toEqual([{ status: 'sent' }])
        expect(await countTable(db, 'task_log')).toBe(1)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'node',
          result: 'running',
          error_code: null,
          planned_at: AUTOMATIC_NOW,
          finished_at: null,
          duration_ms: null,
          steps: null,
          summary: null,
        })
        expect(warn.mock.calls).toContainEqual([TASK_LOG_FINISH_FAILURE_WARNING])
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-tick-finish')
        expect(JSON.stringify(row)).not.toContain('secret-tick-finish')
      },
      slowTimeout.timeout,
    )
  })
}
