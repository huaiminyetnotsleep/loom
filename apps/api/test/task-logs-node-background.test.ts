import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseTaskLogOutcomeSummary, parseTaskLogSteps } from '@loom/contracts/task-logs'
import { createOperationLogCleanup } from '../src/modules/operation-logs/service.js'
import { startNodeBackgroundTasks } from '../src/node-background.js'
import { startNotificationTick } from '../src/platform/node-runtime.js'
import { applyFixtureMigrations, sqliteFixture } from './helpers/database.js'
import {
  AUTOMATIC_NOW_MS,
  DAY_MS,
  HOUR_MS,
  countTable,
  createWebhookChannel,
  insertPendingRecord,
  listTaskLogRows,
} from './helpers/automatic.js'

const originalFetch = globalThis.fetch
const iso = (ms: number) => new Date(ms).toISOString()

const insertOperationLog = (db: Awaited<ReturnType<typeof sqliteFixture>>['db'], at: string) =>
  db.run(
    "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
    [at],
  )

const insertRawTaskLog = (db: Awaited<ReturnType<typeof sqliteFixture>>['db'], startedAt: string) =>
  db.run(
    "INSERT INTO task_log (task_type, trigger_source, runtime, result, started_at) VALUES ('notification_tick', 'schedule', 'worker', 'running', ?)",
    [startedAt],
  )

describe('Node background automatic task logs', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      throw new Error(`unexpected outbound fetch: ${url}`)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('runs startup and every-24h cleanup plus hourly UTC notification ticks with injected actual clock', async () => {
    const startMs = Date.parse('2026-12-27T10:32:00.000Z')
    const startIso = iso(startMs)
    const startCutoffMs = startMs - 30 * DAY_MS
    vi.useFakeTimers()
    vi.setSystemTime(new Date(startMs))
    const fixture = await sqliteFixture()
    try {
      await applyFixtureMigrations(fixture.db)
      const now = () => new Date(Date.now())
      const channel = await createWebhookChannel(
        fixture.db,
        'https://hooks.example.com/notify',
        true,
        startIso,
      )
      const oldOp = iso(startCutoffMs - 1000)
      const boundaryOp = iso(startCutoffMs)
      const freshOp = iso(startMs - HOUR_MS)
      await insertOperationLog(fixture.db, oldOp)
      await insertOperationLog(fixture.db, boundaryOp)
      await insertOperationLog(fixture.db, freshOp)
      await insertPendingRecord(fixture.db, channel.id, 'old-record', iso(startCutoffMs - 1000))
      await insertPendingRecord(fixture.db, channel.id, 'boundary-record', iso(startCutoffMs))
      await insertPendingRecord(fixture.db, channel.id, 'fresh-record', iso(startMs - HOUR_MS))
      await insertRawTaskLog(fixture.db, iso(startCutoffMs - 1000))
      await insertRawTaskLog(fixture.db, iso(startCutoffMs))
      await insertRawTaskLog(fixture.db, iso(startMs - HOUR_MS))

      const controller = createOperationLogCleanup(fixture.db, { now })
      const guardFetch = vi.fn<typeof fetch>(async () => {
        throw new Error('background task must not call fetch')
      })
      const stop = startNodeBackgroundTasks(fixture.db, controller, {
        now,
        fetch: guardFetch,
      })
      await vi.advanceTimersByTimeAsync(0)

      // 启动立即清理：startup、无计划时间、runtime=node，三步各删一条旧行并保留边界行与本轮行。
      let rows = await listTaskLogRows(fixture.db)
      expect(rows).toHaveLength(3)
      expect(rows[2]).toMatchObject({
        task_type: 'cleanup',
        trigger_source: 'startup',
        runtime: 'node',
        result: 'success',
        error_code: null,
        planned_at: null,
        started_at: startIso,
        finished_at: startIso,
        duration_ms: 0,
      })
      expect(parseTaskLogSteps('cleanup', rows[2]?.steps ?? '')).toEqual([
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
      expect(parseTaskLogOutcomeSummary(rows[2]?.summary ?? '')).toMatchObject({
        deleted: 3,
        batches: 3,
        complete: true,
      })
      expect(
        (
          await fixture.db.all<{ occurred_at: string }>(
            'SELECT occurred_at FROM operation_log ORDER BY occurred_at ASC',
          )
        ).map((row) => row.occurred_at),
      ).toEqual([boundaryOp, freshOp])
      expect(
        (
          await fixture.db.all<{ event_key: string }>(
            'SELECT event_key FROM notification_records ORDER BY event_key ASC',
          )
        ).map((row) => row.event_key),
      ).toEqual(['boundary-record', 'fresh-record'])
      expect(
        (
          await fixture.db.all<{ started_at: string }>(
            'SELECT started_at FROM task_log ORDER BY started_at ASC, id ASC',
          )
        ).map((row) => row.started_at),
      ).toEqual([iso(startCutoffMs), iso(startMs - HOUR_MS), startIso])

      // 启动后先等 3 分钟仍不跑通知（已退役的 5 分钟节拍不再存在），也不多写任务行。
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
      expect(await countTable(fixture.db, 'task_log')).toBe(3)

      // 11:00 UTC 整点：真实 Node 定时器跑一趟通知，按实际时钟与计划整点各记一次。
      await vi.advanceTimersByTimeAsync(25 * 60 * 1000)
      rows = await listTaskLogRows(fixture.db)
      expect(rows).toHaveLength(4)
      expect(rows[3]).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'node',
        result: 'skipped',
        error_code: null,
        planned_at: '2026-12-27T11:00:00.000Z',
        started_at: '2026-12-27T11:00:00.000Z',
        finished_at: '2026-12-27T11:00:00.000Z',
        duration_ms: 0,
      })
      expect(parseTaskLogSteps('notification_tick', rows[3]?.steps ?? '')).toEqual([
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

      // 再走 24 小时 32 分钟到次日 10:32：每小时整点各有一行（共 24 个通知 tick），
      // 并在 10:32 记录第二天的定时清理（planned_at 为按启动时刻排定的名义时刻）。
      await vi.advanceTimersByTimeAsync(23 * HOUR_MS + 32 * 60 * 1000)
      rows = await listTaskLogRows(fixture.db)
      const tickRows = rows.filter(
        (row) => row.task_type === 'notification_tick' && row.runtime === 'node',
      )
      expect(tickRows).toHaveLength(24)
      expect(tickRows.map((row) => row.planned_at)).toEqual(
        Array.from({ length: 24 }, (_, index) =>
          iso(Date.parse('2026-12-27T11:00:00.000Z') + index * HOUR_MS),
        ),
      )
      for (const row of tickRows) {
        expect(row).toMatchObject({
          trigger_source: 'schedule',
          runtime: 'node',
          result: 'skipped',
          error_code: null,
          planned_at: row.started_at,
          finished_at: row.started_at,
          duration_ms: 0,
        })
      }
      const cleanupRows = rows.filter((row) => row.task_type === 'cleanup')
      expect(cleanupRows).toHaveLength(2)
      expect(cleanupRows[1]).toMatchObject({
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'node',
        result: 'success',
        error_code: null,
        planned_at: '2026-12-28T10:32:00.000Z',
        started_at: '2026-12-28T10:32:00.000Z',
        finished_at: '2026-12-28T10:32:00.000Z',
        duration_ms: 0,
      })
      expect(parseTaskLogSteps('cleanup', cleanupRows[1]?.steps ?? '')).toEqual([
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
      expect(guardFetch).not.toHaveBeenCalled()

      stop()
      expect(vi.getTimerCount()).toBe(0)
      const countAfterStop = rows.length
      await vi.advanceTimersByTimeAsync(2 * DAY_MS)
      expect(await countTable(fixture.db, 'task_log')).toBe(countAfterStop)
    } finally {
      await fixture.close()
    }
  })

  it('keeps the planned nominal cleanup time when the timer fires late', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(AUTOMATIC_NOW_MS))
    const fixture = await sqliteFixture()
    try {
      await applyFixtureMigrations(fixture.db)
      let lateByMs = 0
      const now = () => new Date(Date.now() + lateByMs)
      const controller = createOperationLogCleanup(fixture.db, { now })
      const stop = startNodeBackgroundTasks(fixture.db, controller, { now })
      await vi.advanceTimersByTimeAsync(0)
      expect(await countTable(fixture.db, 'task_log')).toBe(1)

      lateByMs = 5 * 60 * 1000
      await vi.advanceTimersByTimeAsync(DAY_MS)
      const cleanupRows = (await listTaskLogRows(fixture.db)).filter(
        (row) => row.task_type === 'cleanup',
      )
      expect(cleanupRows).toHaveLength(2)
      expect(cleanupRows[1]).toMatchObject({
        trigger_source: 'schedule',
        planned_at: '2026-12-28T10:00:00.000Z',
        started_at: '2026-12-28T10:05:00.000Z',
        finished_at: '2026-12-28T10:05:00.000Z',
        duration_ms: 0,
      })
      stop()
    } finally {
      await fixture.close()
    }
  })

  it('onDue receives the planned UTC hour only when actually due and stops cleanly', () => {
    const scheduled: Array<{ callback: () => void; delay: number }> = []
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      callback: () => void,
      delay?: number,
    ) => {
      scheduled.push({ callback, delay: Number(delay) })
      return { unref: vi.fn() } as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout)
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => undefined)
    let nowMs = Date.parse('2026-12-27T10:32:00.000Z')
    const tick = vi.fn()
    const onDue = vi.fn()
    const stop = startNotificationTick(tick, { now: () => new Date(nowMs), onDue })
    expect(scheduled.map((item) => item.delay)).toEqual([28 * 60 * 1000])

    // 提前 1ms 唤醒：未到计划整点，不调用 onDue，并按实际时钟重排剩余 1ms。
    nowMs = Date.parse('2026-12-27T10:59:59.999Z')
    scheduled[0]?.callback()
    expect(onDue).not.toHaveBeenCalled()
    expect(tick).not.toHaveBeenCalled()
    expect(scheduled.map((item) => item.delay)).toEqual([28 * 60 * 1000, 1])

    nowMs = Date.parse('2026-12-27T11:00:00.000Z')
    scheduled[1]?.callback()
    expect(onDue).toHaveBeenCalledTimes(1)
    expect(onDue).toHaveBeenCalledWith(new Date('2026-12-27T11:00:00.000Z'))
    expect(tick).not.toHaveBeenCalled()
    expect(scheduled[2]?.delay).toBe(HOUR_MS)

    stop()
    nowMs = Date.parse('2026-12-27T12:00:00.000Z')
    scheduled[2]?.callback()
    expect(onDue).toHaveBeenCalledTimes(1)
  })
})
