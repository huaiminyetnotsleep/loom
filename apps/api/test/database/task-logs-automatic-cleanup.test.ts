import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseTaskLogOutcomeSummary, parseTaskLogSteps } from '@loom/contracts/task-logs'
import type { Database } from '@loom/database/domains'
import { createOperationLogCleanup } from '../../src/modules/operation-logs/service.js'
import { runRecordedCleanup } from '../../src/modules/task-logs/automatic.js'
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
  countTable,
  countWhere,
  createMutableClock,
  createWebhookChannel,
  insertPendingRecord,
  latestTaskLogRow,
  listTaskLogRows,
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

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]

for (const [engine, createFixture] of fixtures) {
  describe(`${engine} automatic cleanup task logs`, () => {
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
      'runs all three cleanup steps in one row, deletes strictly expired rows and keeps the current round',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/notify')
        const boundary = iso(CUTOFF_MS)
        const fresh = iso(AUTOMATIC_NOW_MS - DAY_MS)
        await insertOperationLog(db, iso(CUTOFF_MS - 1))
        await insertOperationLog(db, boundary)
        await insertOperationLog(db, fresh)
        await insertPendingRecord(db, channel.id, 'notification-old', iso(CUTOFF_MS - 1))
        await insertPendingRecord(db, channel.id, 'notification-boundary', boundary)
        await insertPendingRecord(db, channel.id, 'notification-fresh', fresh)
        await insertRawTaskLog(db, iso(CUTOFF_MS - 1))
        await insertRawTaskLog(db, boundary)
        await insertRawTaskLog(db, fresh)

        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        await runRecordedCleanup(db, {
          runtime: 'worker',
          triggerSource: 'schedule',
          plannedAt: AUTOMATIC_NOW,
          operationLogCleanup: createOperationLogCleanup(db, { now: clock.now }),
          now: clock.now,
        })

        const operationRows = await db.all<{ occurred_at: string }>(
          'SELECT occurred_at FROM operation_log ORDER BY occurred_at ASC',
        )
        expect(operationRows.map((row) => row.occurred_at)).toEqual([boundary, fresh])
        const notificationRows = await db.all<{ event_key: string }>(
          'SELECT event_key FROM notification_records ORDER BY event_key ASC',
        )
        expect(notificationRows.map((row) => row.event_key)).toEqual([
          'notification-boundary',
          'notification-fresh',
        ])
        expect(await countWhere(db, 'task_log', 'started_at < ?', [boundary])).toBe(0)
        expect(await countWhere(db, 'task_log', 'started_at = ?', [boundary])).toBe(1)
        expect(await countWhere(db, 'task_log', 'started_at = ?', [fresh])).toBe(1)
        expect(await countTable(db, 'task_log')).toBe(3)

        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'cleanup',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'success',
          error_code: null,
          request_id: null,
          planned_at: AUTOMATIC_NOW,
          started_at: AUTOMATIC_NOW,
          finished_at: AUTOMATIC_NOW,
          duration_ms: 0,
          channels: null,
        })
        expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'notification_record_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'task_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toEqual({
          reason_code: null,
          target_local_date: null,
          domain_count: null,
          inserted: null,
          released: null,
          exhausted: null,
          sent: null,
          failed: null,
          retried: null,
          expired: null,
          skipped: null,
          processing_errors: null,
          deleted: 3,
          batches: 3,
          complete: true,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'reports complete:false as an incomplete partial without fabricating an error and keeps startup planned_at empty',
      async () => {
        const db = await setup()
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        await insertOperationLog(db, iso(CUTOFF_MS - 2000))
        await insertOperationLog(db, iso(CUTOFF_MS - 1000))
        const controller = createOperationLogCleanup(db, {
          now: clock.now,
          batchSize: 1,
          maxBatches: 1,
        })
        await runRecordedCleanup(db, {
          runtime: 'node',
          triggerSource: 'startup',
          plannedAt: null,
          operationLogCleanup: controller,
          now: clock.now,
        })
        expect(await countTable(db, 'operation_log')).toBe(1)
        const row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'cleanup',
          trigger_source: 'startup',
          runtime: 'node',
          result: 'partial',
          error_code: null,
          planned_at: null,
        })
        const steps = parseTaskLogSteps('cleanup', row.steps ?? '')
        expect(steps).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'partial',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: false },
          },
          {
            name: 'notification_record_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 0, batches: 1, complete: true },
          },
          {
            name: 'task_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 0, batches: 1, complete: true },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toEqual({
          reason_code: null,
          target_local_date: null,
          domain_count: null,
          inserted: null,
          released: null,
          exhausted: null,
          sent: null,
          failed: null,
          retried: null,
          expired: null,
          skipped: null,
          processing_errors: null,
          deleted: 1,
          batches: 3,
          complete: false,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'isolates each cleanup step failure, preserves other steps and counts, and reports all-failed rounds as failed',
      async () => {
        const db = await setup()
        const channel = await createWebhookChannel(db, 'https://hooks.example.com/notify')
        const clock = createMutableClock(AUTOMATIC_NOW_MS)
        const warn = vi.mocked(console.warn)
        const run = () =>
          runRecordedCleanup(db, {
            runtime: 'worker',
            triggerSource: 'schedule',
            plannedAt: AUTOMATIC_NOW,
            operationLogCleanup: createOperationLogCleanup(db, { now: clock.now }),
            now: clock.now,
          })
        const clearLeftoverOldRows = async () => {
          await db.run('DELETE FROM operation_log WHERE occurred_at < ?', [iso(CUTOFF_MS)])
          await db.run('DELETE FROM notification_records WHERE created_at < ?', [iso(CUTOFF_MS)])
          await db.run('DELETE FROM task_log WHERE started_at < ?', [iso(CUTOFF_MS)])
        }

        // 1) 仅操作日志清理失败：通知记录与任务日志步骤仍成功。
        await db.run(
          "CREATE TRIGGER fail_op_cleanup BEFORE DELETE ON operation_log BEGIN SELECT RAISE(ABORT, 'secret-op-trigger'); END",
        )
        await seedExpiredRows(db, channel.id, 'op-fail')
        await run()
        expect(await countWhere(db, 'operation_log', 'occurred_at < ?', [iso(CUTOFF_MS)])).toBe(1)
        expect(
          await countWhere(db, 'notification_records', 'created_at < ?', [iso(CUTOFF_MS)]),
        ).toBe(0)
        expect(await countWhere(db, 'task_log', 'started_at < ?', [iso(CUTOFF_MS)])).toBe(0)
        let row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'partial', error_code: 'storage_error' })
        expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
          {
            name: 'notification_record_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'task_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          deleted: 2,
          batches: 2,
          complete: false,
        })
        await db.run('DROP TRIGGER fail_op_cleanup')
        await clearLeftoverOldRows()

        // 2) 仅通知记录清理失败。
        await db.run(
          "CREATE TRIGGER fail_notification_cleanup BEFORE DELETE ON notification_records BEGIN SELECT RAISE(ABORT, 'secret-notification-trigger'); END",
        )
        await seedExpiredRows(db, channel.id, 'notification-fail')
        await run()
        expect(await countWhere(db, 'operation_log', 'occurred_at < ?', [iso(CUTOFF_MS)])).toBe(0)
        expect(
          await countWhere(db, 'notification_records', 'created_at < ?', [iso(CUTOFF_MS)]),
        ).toBe(1)
        expect(await countWhere(db, 'task_log', 'started_at < ?', [iso(CUTOFF_MS)])).toBe(0)
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'partial', error_code: 'storage_error' })
        expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'notification_record_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
          {
            name: 'task_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          deleted: 2,
          batches: 2,
          complete: false,
        })
        await db.run('DROP TRIGGER fail_notification_cleanup')
        await clearLeftoverOldRows()

        // 3) 仅任务日志清理失败。
        await db.run(
          "CREATE TRIGGER fail_task_log_cleanup BEFORE DELETE ON task_log BEGIN SELECT RAISE(ABORT, 'secret-task-trigger'); END",
        )
        await seedExpiredRows(db, channel.id, 'task-fail')
        await run()
        expect(await countWhere(db, 'operation_log', 'occurred_at < ?', [iso(CUTOFF_MS)])).toBe(0)
        expect(
          await countWhere(db, 'notification_records', 'created_at < ?', [iso(CUTOFF_MS)]),
        ).toBe(0)
        expect(await countWhere(db, 'task_log', 'started_at < ?', [iso(CUTOFF_MS)])).toBe(1)
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({ result: 'partial', error_code: 'storage_error' })
        expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'notification_record_cleanup',
            result: 'success',
            error_code: null,
            reason_code: null,
            stats: { deleted: 1, batches: 1, complete: true },
          },
          {
            name: 'task_log_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          deleted: 2,
          batches: 2,
          complete: false,
        })
        await db.run('DROP TRIGGER fail_task_log_cleanup')
        await clearLeftoverOldRows()

        // 4) 三步同时失败：整轮 failed，仍保留可追踪的步骤与统计。
        await db.run(
          "CREATE TRIGGER fail_op_cleanup BEFORE DELETE ON operation_log BEGIN SELECT RAISE(ABORT, 'secret-op-trigger'); END",
        )
        await db.run(
          "CREATE TRIGGER fail_notification_cleanup BEFORE DELETE ON notification_records BEGIN SELECT RAISE(ABORT, 'secret-notification-trigger'); END",
        )
        await db.run(
          "CREATE TRIGGER fail_task_log_cleanup BEFORE DELETE ON task_log BEGIN SELECT RAISE(ABORT, 'secret-task-trigger'); END",
        )
        await seedExpiredRows(db, channel.id, 'all-fail')
        await run()
        row = await latestTaskLogRow(db)
        expect(row).toMatchObject({
          task_type: 'cleanup',
          result: 'failed',
          error_code: 'storage_error',
          planned_at: AUTOMATIC_NOW,
        })
        expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
          {
            name: 'operation_log_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
          {
            name: 'notification_record_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
          {
            name: 'task_log_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            reason_code: null,
            stats: { deleted: 0, batches: 0, complete: false },
          },
        ])
        expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
          deleted: 0,
          batches: 0,
          complete: false,
        })
        const rows = await listTaskLogRows(db)
        // 前三轮各留一条本轮行；最后一轮三步都失败，其当前行与未被删除的旧行都保留。
        expect(rows).toHaveLength(5)
        expect(rows.filter((item) => item.started_at < iso(CUTOFF_MS))).toHaveLength(1)
        const serialized = JSON.stringify({ rows, warnings: warn.mock.calls })
        expect(serialized).not.toContain('secret-op-trigger')
        expect(serialized).not.toContain('secret-notification-trigger')
        expect(serialized).not.toContain('secret-task-trigger')
      },
      slowTimeout.timeout,
    )
  })
}
