import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  TASK_LOG_MAX_WINDOW_MS,
  type TaskLogDetailDto,
  type TaskLogListDto,
} from '@loom/contracts/task-logs'
import { createApp } from '../../src/app.js'
import { createOperationLogService } from '../../src/modules/operation-logs/service.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  createTaskLogService,
  runTaskLogCleanup,
  TASK_LOG_CLEANUP_FAILURE_WARNING,
} from '../../src/modules/task-logs/service.js'
import {
  applyFixtureMigrations,
  clearOperationLogs,
  cookieOf,
  d1Fixture,
  post,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const PASSWORD = 'test-password-123'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const NOW_MS = Date.parse('2026-12-25T12:00:00.000Z')
const NOW = new Date(NOW_MS).toISOString()
const CUTOFF_MS = NOW_MS - TASK_LOG_MAX_WINDOW_MS
const CUTOFF = new Date(CUTOFF_MS).toISOString()
const iso = (ms: number) => new Date(ms).toISOString()

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const startAt = async (db: Database, atIso: string): Promise<number> => {
  const result = await createTaskLogService(db, { now: () => new Date(atIso) }).start({
    task_type: 'notification_tick',
    trigger_source: 'schedule',
    runtime: 'worker',
  })
  if (!result.ok) throw new Error(`start failed: ${JSON.stringify(result)}`)
  return result.id
}

const rowsOf = (db: Database) =>
  db.all<{ id: number; started_at: string; result: string }>(
    'SELECT id, started_at, result FROM task_log ORDER BY started_at ASC, id ASC',
  )

const countTaskLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM task_log')
  return rows[0]?.count ?? 0
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`task log cleanup on ${name}`, () => {
    let fixture: Fixture | undefined
    const dbOf = () => {
      if (!fixture) throw new Error('database fixture is not ready')
      return fixture.db
    }

    beforeEach(async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('selects expired rows through the started_at index and only touches task_log', async () => {
      const db = dbOf()
      const plan = await db.all<{ detail: string }>(
        'EXPLAIN QUERY PLAN DELETE FROM task_log WHERE id IN (SELECT id FROM task_log WHERE started_at < ? ORDER BY started_at ASC, id ASC LIMIT ?) RETURNING id',
        [CUTOFF, 10],
      )
      const details = plan.map((row) => row.detail).join('\n')
      expect(details).toContain('idx_task_log_started_at_id')
      expect(details).not.toMatch(
        /operation_log|notification_records|notification_channels|domains|sites|accounts|app_settings/,
      )

      const expiredId = await startAt(db, iso(CUTOFF_MS - 1))
      const recentId = await startAt(db, iso(CUTOFF_MS))
      expect(
        await createOperationLogService(db, { now: () => new Date(NOW_MS) }).record({
          module: 'domains',
          action: 'update',
          result: 'success',
          object_id: 1,
          object_name: 'untouched.example',
          changed_fields: ['name'],
        }),
      ).toBe(true)

      const executed: string[] = []
      const wrapped: Database = {
        run(sql, parameters) {
          executed.push(sql)
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          executed.push(sql)
          return db.all<T>(sql, parameters)
        },
      }
      const result = await runTaskLogCleanup(wrapped, new Date(NOW_MS), { batchSize: 10 })
      expect(result).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 1,
        batches: 1,
        complete: true,
      })
      expect(executed).toHaveLength(1)
      expect(executed[0]).toMatch(/^DELETE FROM task_log\b/)
      expect(executed[0]).not.toMatch(/operation_log|notification_records|notification_channels/)
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([recentId])
      expect((await rowsOf(db)).map((row) => row.id)).not.toContain(expiredId)
      const operationLogCount = await db.all<{ count: number }>(
        'SELECT COUNT(*) AS count FROM operation_log',
      )
      expect(operationLogCount[0]?.count).toBe(1)
    })

    it('deletes only rows strictly older than the fixed cutoff, honors batch bounds, is idempotent, and tracks later clocks', async () => {
      const db = dbOf()
      const earliest = await startAt(db, iso(CUTOFF_MS - 1000))
      const sameOne = await startAt(db, iso(CUTOFF_MS - 1))
      const sameTwo = await startAt(db, iso(CUTOFF_MS - 1))
      const sameThree = await startAt(db, iso(CUTOFF_MS - 1))
      const boundary = await startAt(db, CUTOFF)
      const after = await startAt(db, iso(CUTOFF_MS + 1))
      const current = await startAt(db, NOW)

      const first = await runTaskLogCleanup(db, new Date(NOW_MS), {
        batchSize: 2,
        maxBatches: 10,
      })
      expect(first).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 4,
        batches: 3,
        complete: true,
      })
      const remainingIds = [boundary, after, current]
      expect((await rowsOf(db)).map((row) => row.id)).toEqual(remainingIds)
      expect((await rowsOf(db)).map((row) => row.started_at)).toEqual([
        iso(CUTOFF_MS),
        iso(CUTOFF_MS + 1),
        NOW,
      ])
      for (const removed of [earliest, sameOne, sameTwo, sameThree]) {
        expect((await rowsOf(db)).map((row) => row.id)).not.toContain(removed)
      }

      const repeated = await runTaskLogCleanup(db, new Date(NOW_MS), {
        batchSize: 2,
        maxBatches: 10,
      })
      expect(repeated).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 1,
        complete: true,
      })
      expect((await rowsOf(db)).map((row) => row.id)).toEqual(remainingIds)

      // 时钟前进 1ms 后截止时间随之前进：原边界行严格更早被删，新边界行保留。
      const later = await runTaskLogCleanup(db, new Date(NOW_MS + 1), {
        batchSize: 2,
        maxBatches: 10,
      })
      expect(later).toEqual({
        ok: true,
        cutoff: iso(CUTOFF_MS + 1),
        deleted: 1,
        batches: 1,
        complete: true,
      })
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([after, current])
      expect((await rowsOf(db)).map((row) => row.started_at)).toEqual([iso(CUTOFF_MS + 1), NOW])
    })

    it('marks a bounded backlog complete=false and catches up over subsequent runs until success-zero', async () => {
      const db = dbOf()
      const expired = new Map<number, number>()
      for (let index = 1; index <= 5; index += 1) {
        const id = await startAt(db, iso(CUTOFF_MS - index * 1000))
        expired.set(index, id)
      }
      const boundary = await startAt(db, CUTOFF)
      const current = await startAt(db, NOW)

      const first = await runTaskLogCleanup(db, new Date(NOW_MS), {
        batchSize: 2,
        maxBatches: 2,
      })
      expect(first).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 4,
        batches: 2,
        complete: false,
      })
      // 最早的两批（index 5、4 与 3、2）被删除；剩最新过期行 + 边界 + 当前。
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([expired.get(1), boundary, current])

      const second = await runTaskLogCleanup(db, new Date(NOW_MS), {
        batchSize: 2,
        maxBatches: 2,
      })
      expect(second).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 1,
        batches: 1,
        complete: true,
      })
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([boundary, current])

      const third = await runTaskLogCleanup(db, new Date(NOW_MS), {
        batchSize: 2,
        maxBatches: 2,
      })
      expect(third).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 1,
        complete: true,
      })
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([boundary, current])
    })

    it('distinguishes failure from success-zero with a fixed warning, preserves partial progress, and never throws', async () => {
      const db = dbOf()
      const expiredIds = [
        await startAt(db, iso(CUTOFF_MS - 3000)),
        await startAt(db, iso(CUTOFF_MS - 2000)),
        await startAt(db, iso(CUTOFF_MS - 1000)),
      ]
      const boundary = await startAt(db, CUTOFF)
      expect(await countTaskLogs(db)).toBe(4)

      let deleteCalls = 0
      let failAfter = 0
      const secret = 'SECRET_SQLITE_IOERR old.example'
      const wrapped: Database = {
        run(sql, parameters) {
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (sql.startsWith('DELETE FROM task_log')) {
            deleteCalls += 1
            if (deleteCalls > failAfter) return Promise.reject(new Error(secret))
          }
          return db.all<T>(sql, parameters)
        },
      }
      const consoleWarn = vi.mocked(console.warn)

      const failed = await runTaskLogCleanup(wrapped, new Date(NOW_MS), { batchSize: 10 })
      expect(failed).toEqual({
        ok: false,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 0,
        complete: false,
      })
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(TASK_LOG_CLEANUP_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain('SQLITE_IOERR')
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain('old.example')
      expect(JSON.stringify(failed)).not.toContain(secret)
      expect(await countTaskLogs(db)).toBe(4)

      // 中途失败：第一批成功删除 1 行，第二批失败时保留已删除计数与批次。
      deleteCalls = 0
      failAfter = 1
      const partiallyFailed = await runTaskLogCleanup(wrapped, new Date(NOW_MS), {
        batchSize: 1,
      })
      expect(partiallyFailed).toEqual({
        ok: false,
        cutoff: CUTOFF,
        deleted: 1,
        batches: 1,
        complete: false,
      })
      expect(consoleWarn).toHaveBeenCalledTimes(2)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_CLEANUP_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(secret)
      expect(JSON.stringify(partiallyFailed)).not.toContain(secret)
      expect(await countTaskLogs(db)).toBe(3)
      expect((await rowsOf(db)).map((row) => row.id)).not.toContain(expiredIds[0])

      // 恢复后继续删除剩余过期行，不重复删除，不再额外告警。
      deleteCalls = 0
      failAfter = Number.POSITIVE_INFINITY
      const recovered = await runTaskLogCleanup(wrapped, new Date(NOW_MS), { batchSize: 10 })
      expect(recovered).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 2,
        batches: 1,
        complete: true,
      })
      expect(await countTaskLogs(db)).toBe(1)
      expect((await rowsOf(db)).map((row) => row.id)).toEqual([boundary])
      expect(consoleWarn).toHaveBeenCalledTimes(2)

      // 非法时钟：固定失败结果与固定告警，不抛错、不删除。
      const invalidClock = await runTaskLogCleanup(db, new Date(Number.NaN))
      expect(invalidClock).toEqual({
        ok: false,
        cutoff: null,
        deleted: 0,
        batches: 0,
        complete: false,
      })
      expect(consoleWarn).toHaveBeenCalledTimes(3)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_CLEANUP_FAILURE_WARNING)
      expect(await countTaskLogs(db)).toBe(1)
    })

    it('keeps expired rows filtered in read APIs without triggering cleanup or writes, and cleans them physically only when cleanup runs', async () => {
      const db = dbOf()
      const app = createApp({
        db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
      })
      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setup.status).toBe(201)
      await clearOperationLogs(db)
      const cookie = cookieOf(setup)

      const expiredId = await startAt(db, iso(CUTOFF_MS - 1))
      const boundaryId = await startAt(db, CUTOFF)
      const recentId = await startAt(db, iso(CUTOFF_MS + 1))
      const currentId = await startAt(db, NOW)
      expect(await countTaskLogs(db)).toBe(4)

      const listResponse = await app.request('/api/task-logs?range=30d', {
        headers: { cookie },
      })
      expect(listResponse.status).toBe(200)
      const month = (await listResponse.json()) as TaskLogListDto
      expect(month.total).toBe(3)
      expect(month.logs.map((log) => log.id)).toEqual([currentId, recentId, boundaryId])
      const weekResponse = await app.request('/api/task-logs', { headers: { cookie } })
      expect(((await weekResponse.json()) as TaskLogListDto).total).toBe(1)

      const expiredDetail = await app.request(`/api/task-logs/${expiredId}`, {
        headers: { cookie },
      })
      expect(expiredDetail.status).toBe(404)
      expect(await expiredDetail.json()).toEqual({ error: 'not_found' })
      const boundaryDetail = await app.request(`/api/task-logs/${boundaryId}`, {
        headers: { cookie },
      })
      expect(boundaryDetail.status).toBe(200)
      expect(((await boundaryDetail.json()) as TaskLogDetailDto).id).toBe(boundaryId)
      // 读取不物理删除，也不新建任务日志。
      expect(await countTaskLogs(db)).toBe(4)

      const cleanup = await runTaskLogCleanup(db, new Date(NOW_MS))
      expect(cleanup).toMatchObject({ ok: true, deleted: 1, complete: true })
      expect(await countTaskLogs(db)).toBe(3)
      const afterList = (await (
        await app.request('/api/task-logs?range=30d', { headers: { cookie } })
      ).json()) as TaskLogListDto
      expect(afterList.logs.map((log) => log.id)).toEqual([currentId, recentId, boundaryId])
      expect(
        (await app.request(`/api/task-logs/${expiredId}`, { headers: { cookie } })).status,
      ).toBe(404)
    })
  })
}
