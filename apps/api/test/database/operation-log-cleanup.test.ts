import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionContext } from 'hono'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  OPERATION_LOG_MAX_WINDOW_MS,
  type OperationLogDetailDto,
  type OperationLogListDto,
} from '@loom/contracts/operation-logs'
import { createApp } from '../../src/app.js'
import {
  createOperationLogCleanup,
  createOperationLogService,
  OPERATION_LOG_CLEANUP_ACCESS_MIN_INTERVAL_MS,
  OPERATION_LOG_CLEANUP_FAILURE_WARNING,
  type OperationLogCleanupController,
} from '../../src/modules/operation-logs/service.js'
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
const CUTOFF_MS = NOW_MS - OPERATION_LOG_MAX_WINDOW_MS
const iso = (ms: number) => new Date(ms).toISOString()
const NOW = iso(NOW_MS)
const CUTOFF = iso(CUTOFF_MS)

const recordAt = async (db: Database, occurredAt: string, name: string, id: number) => {
  const ok = await createOperationLogService(db, { now: () => new Date(occurredAt) }).record({
    module: 'domains',
    action: 'update',
    result: 'success',
    object_id: id,
    object_name: name,
    changed_fields: ['name'],
  })
  expect(ok).toBe(true)
}

interface LogRow {
  id: number
  occurred_at: string
  object_name: string | null
}

const logRows = (db: Database) =>
  db.all<LogRow>('SELECT id, occurred_at, object_name FROM operation_log ORDER BY id')

const namesOf = async (db: Database) =>
  (await logRows(db)).map((row) => row.object_name).filter((name): name is string => name !== null)

const idOf = async (db: Database, name: string) => {
  const row = (await logRows(db)).find((entry) => entry.object_name === name)
  if (!row) throw new Error(`missing operation log for ${name}`)
  return row.id
}

const noopCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const setupApp = async (
  db: Database,
  options: { now?: () => Date; cleanup?: OperationLogCleanupController } = {},
) => {
  const app = createApp({
    db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: options.now ?? (() => new Date(NOW_MS)),
    operationLogCleanup: options.cleanup,
  })
  const setup = await post(app, '/api/auth/setup', { setupToken: SETUP_TOKEN, password: PASSWORD })
  expect(setup.status).toBe(201)
  // 隔离初始化自动写入的 auth:setup，避免与本文件显式构造的清理数据混淆。
  await clearOperationLogs(db)
  return { app, cookie: cookieOf(setup) }
}

const fetchWithContext = async (
  app: ReturnType<typeof createApp>,
  path: string,
  cookie?: string,
) => {
  const waited: Promise<unknown>[] = []
  const context: ExecutionContext = {
    props: {},
    waitUntil(promise) {
      waited.push(promise)
    },
    passThroughOnException() {},
  }
  const headers: Record<string, string> = cookie ? { cookie } : {}
  const response = await app.fetch(new Request(`http://localhost${path}`, { headers }), {}, context)
  return { response, waited }
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`operation log cleanup on ${name}`, () => {
    let fixture: Fixture | undefined
    const dbOf = () => {
      if (!fixture) throw new Error('database fixture is not ready')
      return fixture.db
    }

    beforeAll(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
    }, 30000)

    afterAll(async () => {
      await fixture?.close()
      fixture = undefined
    })

    beforeEach(async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      // 复用同一实例：清空上一用例写入的数据，避免为每个用例重启本地 D1。
      const db = dbOf()
      for (const table of ['operation_log', 'auth_session', 'app_user', 'login_rate_limit']) {
        await db.run(`DELETE FROM ${table}`)
      }
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('selects expired rows through the occurred_at index and only touches operation_log', async () => {
      const db = dbOf()

      const plan = await db.all<{ detail: string }>(
        'EXPLAIN QUERY PLAN DELETE FROM operation_log WHERE id IN (SELECT id FROM operation_log WHERE occurred_at < ? ORDER BY occurred_at ASC, id ASC LIMIT ?) RETURNING id',
        [CUTOFF, 10],
      )
      const details = plan.map((row) => row.detail).join('\n')
      expect(details).toContain('idx_operation_log_occurred_at_id')
      expect(details).not.toMatch(/domains|sites|accounts|auth_session|app_user/)
    })

    it('deletes only rows strictly older than the fixed cutoff, across equal-timestamp batches, idempotently', async () => {
      const db = dbOf()

      await recordAt(db, iso(CUTOFF_MS - 1000), 'old-earlier.example', 1)
      await recordAt(db, iso(CUTOFF_MS - 1), 'old-same-1.example', 2)
      await recordAt(db, iso(CUTOFF_MS - 1), 'old-same-2.example', 3)
      await recordAt(db, iso(CUTOFF_MS - 1), 'old-same-3.example', 4)
      await recordAt(db, iso(CUTOFF_MS), 'boundary.example', 5)
      await recordAt(db, iso(CUTOFF_MS + 1), 'after.example', 6)
      await recordAt(db, iso(NOW_MS), 'current.example', 7)

      const cleanup = createOperationLogCleanup(db, {
        now: () => new Date(NOW_MS),
        batchSize: 2,
        maxBatches: 10,
      })
      const first = await cleanup.run()
      expect(first).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 4,
        batches: 3,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['boundary.example', 'after.example', 'current.example'])

      const repeated = await cleanup.run()
      expect(repeated).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 1,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['boundary.example', 'after.example', 'current.example'])

      // 时钟前进 1ms 后截止时间随之前进 1ms：原边界行变为严格更早被删，新边界行保留。
      const laterNow = NOW_MS + 1
      const laterCleanup = createOperationLogCleanup(db, {
        now: () => new Date(laterNow),
        batchSize: 2,
        maxBatches: 10,
      })
      const next = await laterCleanup.run()
      expect(next).toEqual({
        ok: true,
        cutoff: iso(CUTOFF_MS + 1),
        deleted: 1,
        batches: 1,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['after.example', 'current.example'])
      expect((await logRows(db)).map((row) => row.occurred_at)).toEqual([iso(CUTOFF_MS + 1), NOW])
    })

    it('bounds each run and catches up a backlog over subsequent runs', async () => {
      const db = dbOf()

      for (let index = 1; index <= 5; index += 1) {
        await recordAt(db, iso(CUTOFF_MS - index * 1000), `old-${index}.example`, index)
      }
      await recordAt(db, iso(CUTOFF_MS), 'boundary.example', 6)
      await recordAt(db, iso(NOW_MS), 'current.example', 7)

      const cleanup = createOperationLogCleanup(db, {
        now: () => new Date(NOW_MS),
        batchSize: 2,
        maxBatches: 2,
      })

      const first = await cleanup.run()
      expect(first).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 4,
        batches: 2,
        complete: false,
      })
      expect(await namesOf(db)).toEqual(['old-1.example', 'boundary.example', 'current.example'])

      const second = await cleanup.run()
      expect(second).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 1,
        batches: 1,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['boundary.example', 'current.example'])

      const third = await cleanup.run()
      expect(third).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 1,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['boundary.example', 'current.example'])
    })

    it('warns once with a fixed message on failure and recovers on the next run', async () => {
      const db = dbOf()

      for (let index = 1; index <= 3; index += 1) {
        await recordAt(db, iso(CUTOFF_MS - index * 1000), `old-${index}.example`, index)
      }
      await recordAt(db, iso(CUTOFF_MS), 'boundary.example', 4)

      let failDeletes = true
      const wrapped: Database = {
        run: (sql, parameters) => db.run(sql, parameters),
        async all<T>(sql: string, parameters?: SqlValue[]) {
          if (failDeletes && sql.startsWith('DELETE FROM operation_log')) {
            throw new Error('SQLITE_IOERR secret-token old-1.example')
          }
          return db.all<T>(sql, parameters)
        },
      }
      const cleanup = createOperationLogCleanup(wrapped, {
        now: () => new Date(NOW_MS),
        batchSize: 10,
      })
      const consoleWarn = vi.mocked(console.warn)

      const failed = await cleanup.run()
      expect(failed).toEqual({
        ok: false,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 0,
        complete: false,
      })
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_CLEANUP_FAILURE_WARNING)
      const warningOutput = JSON.stringify(consoleWarn.mock.calls)
      for (const secret of ['SQLITE_IOERR', 'secret-token', 'old-1.example']) {
        expect(warningOutput).not.toContain(secret)
      }
      expect(await namesOf(db)).toEqual([
        'old-1.example',
        'old-2.example',
        'old-3.example',
        'boundary.example',
      ])

      failDeletes = false
      const recovered = await cleanup.run()
      expect(recovered).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 3,
        batches: 1,
        complete: true,
      })
      expect(await namesOf(db)).toEqual(['boundary.example'])
      expect(consoleWarn).toHaveBeenCalledTimes(1)
    })

    it('keeps filtering expired rows in read APIs even when nothing has been cleaned', async () => {
      const db = dbOf()
      const { app, cookie } = await setupApp(db, { cleanup: noopCleanup })

      await recordAt(db, iso(CUTOFF_MS - 1), 'expired.example', 1)
      await recordAt(db, iso(CUTOFF_MS), 'boundary.example', 2)
      await recordAt(db, iso(CUTOFF_MS + 1), 'recent.example', 3)
      await recordAt(db, iso(NOW_MS), 'current.example', 4)
      await recordAt(db, iso(NOW_MS + 1), 'future.example', 5)

      const response = await app.request('/api/operation-logs?range=30d', {
        headers: { cookie },
      })
      expect(response.status).toBe(200)
      const month = (await response.json()) as OperationLogListDto
      expect(month.total).toBe(3)
      expect(month.logs.map((log) => log.object_name)).toEqual([
        'current.example',
        'recent.example',
        'boundary.example',
      ])

      const week = (await (
        await app.request('/api/operation-logs', { headers: { cookie } })
      ).json()) as OperationLogListDto
      expect(week.total).toBe(1)
      expect(week.logs.map((log) => log.object_name)).toEqual(['current.example'])

      const expiredDetail = await app.request(
        `/api/operation-logs/${await idOf(db, 'expired.example')}`,
        { headers: { cookie } },
      )
      expect(expiredDetail.status).toBe(404)
      expect(await expiredDetail.json()).toEqual({ error: 'not_found' })

      const boundaryDetail = await app.request(
        `/api/operation-logs/${await idOf(db, 'boundary.example')}`,
        { headers: { cookie } },
      )
      expect(boundaryDetail.status).toBe(200)
      expect(((await boundaryDetail.json()) as OperationLogDetailDto).object_name).toBe(
        'boundary.example',
      )

      const futureDetail = await app.request(
        `/api/operation-logs/${await idOf(db, 'future.example')}`,
        { headers: { cookie } },
      )
      expect(futureDetail.status).toBe(404)

      // 读取过滤不依赖物理删除：所有行仍在库中。
      expect(await logRows(db)).toHaveLength(5)
    })

    it('triggers bounded access cleanup only on authenticated log reads, throttled and isolated', async () => {
      const db = dbOf()

      let nowMs = NOW_MS
      let deleteAttempts = 0
      let failDeletes = false
      const wrapped: Database = {
        run: (sql, parameters) => db.run(sql, parameters),
        async all<T>(sql: string, parameters?: SqlValue[]) {
          if (sql.startsWith('DELETE FROM operation_log')) {
            deleteAttempts += 1
            if (failDeletes) throw new Error('SQLITE_BUSY secret old-3.example')
          }
          return db.all<T>(sql, parameters)
        },
      }
      const { app, cookie } = await setupApp(wrapped, { now: () => new Date(nowMs) })
      expect(deleteAttempts).toBe(0)

      await recordAt(db, iso(CUTOFF_MS - 1), 'old-1.example', 1)
      await recordAt(db, iso(CUTOFF_MS - 2), 'old-2.example', 2)
      await recordAt(db, iso(NOW_MS), 'current.example', 3)

      const unauthorized = await fetchWithContext(app, '/api/operation-logs')
      expect(unauthorized.response.status).toBe(401)
      expect(unauthorized.waited).toHaveLength(0)
      expect(deleteAttempts).toBe(0)

      const first = await fetchWithContext(app, '/api/operation-logs', cookie)
      expect(first.response.status).toBe(200)
      const firstBody = (await first.response.json()) as OperationLogListDto
      expect(firstBody.total).toBe(1)
      expect(firstBody.logs.map((log) => log.object_name)).toEqual(['current.example'])
      expect(first.waited).toHaveLength(1)
      await Promise.all(first.waited)
      expect(deleteAttempts).toBe(1)
      expect(await logRows(db)).toHaveLength(1)

      await recordAt(db, iso(CUTOFF_MS - 5), 'old-3.example', 4)
      failDeletes = true

      // 间隔内重复访问不查库。
      const throttled = await fetchWithContext(app, '/api/operation-logs', cookie)
      expect(throttled.response.status).toBe(200)
      expect(((await throttled.response.json()) as OperationLogListDto).total).toBe(1)
      expect(throttled.waited).toHaveLength(1)
      expect(await Promise.all(throttled.waited)).toEqual([null])
      expect(deleteAttempts).toBe(1)

      nowMs += OPERATION_LOG_CLEANUP_ACCESS_MIN_INTERVAL_MS - 1
      const almost = await fetchWithContext(app, '/api/operation-logs', cookie)
      expect(almost.response.status).toBe(200)
      expect(almost.waited).toHaveLength(1)
      expect(await Promise.all(almost.waited)).toEqual([null])
      expect(deleteAttempts).toBe(1)

      nowMs += 1
      const failing = await fetchWithContext(app, '/api/operation-logs', cookie)
      expect(failing.response.status).toBe(200)
      expect(((await failing.response.json()) as OperationLogListDto).total).toBe(1)
      expect(failing.waited).toHaveLength(1)
      await Promise.all(failing.waited)
      expect(deleteAttempts).toBe(2)
      const consoleWarn = vi.mocked(console.warn)
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_CLEANUP_FAILURE_WARNING)
      const warningOutput = JSON.stringify(consoleWarn.mock.calls)
      for (const secret of ['SQLITE_BUSY', 'secret', 'old-3.example']) {
        expect(warningOutput).not.toContain(secret)
      }
      expect(await namesOf(db)).toEqual(['current.example', 'old-3.example'])

      failDeletes = false
      nowMs += OPERATION_LOG_CLEANUP_ACCESS_MIN_INTERVAL_MS
      const detail = await fetchWithContext(
        app,
        `/api/operation-logs/${await idOf(db, 'current.example')}`,
        cookie,
      )
      expect(detail.response.status).toBe(200)
      expect(((await detail.response.json()) as OperationLogDetailDto).object_name).toBe(
        'current.example',
      )
      expect(detail.waited).toHaveLength(1)
      await Promise.all(detail.waited)
      expect(deleteAttempts).toBe(3)
      expect(await namesOf(db)).toEqual(['current.example'])
      expect(consoleWarn).toHaveBeenCalledTimes(1)
    })
  })
}

describe('operation log cleanup controller', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fixes the cutoff once per run even if the clock advances between batches', async () => {
    let currentMs = NOW_MS
    const deleteParameters: SqlValue[][] = []
    const removedSequence = [1, 1, 0]
    const fakeDb: Database = {
      async run() {
        return { lastRowId: null, changes: 0 }
      },
      async all<T>(_sql: string, parameters: SqlValue[] = []) {
        deleteParameters.push(parameters)
        const removed = removedSequence[deleteParameters.length - 1] ?? 0
        currentMs += OPERATION_LOG_MAX_WINDOW_MS
        return Array.from({ length: removed }, (_, index) => ({ id: index + 1 })) as T[]
      },
    }
    const cleanup = createOperationLogCleanup(fakeDb, {
      now: () => new Date(currentMs),
      batchSize: 1,
      maxBatches: 5,
    })

    const result = await cleanup.run()
    expect(result).toEqual({
      ok: true,
      cutoff: CUTOFF,
      deleted: 2,
      batches: 3,
      complete: true,
    })
    expect(deleteParameters).toHaveLength(3)
    for (const parameters of deleteParameters) {
      expect(parameters).toEqual([CUTOFF, 1])
    }
  })

  it('coalesces concurrent runs into one database loop and resumes afterwards', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let deleteCalls = 0
    const fakeDb: Database = {
      async run() {
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        deleteCalls += 1
        await gate
        return [] as T[]
      },
    }
    const cleanup = createOperationLogCleanup(fakeDb, {
      now: () => new Date(NOW_MS),
      batchSize: 2,
      maxBatches: 3,
      accessMinIntervalMs: 1000,
    })

    const first = cleanup.run()
    const second = cleanup.run()
    const third = cleanup.maybeRunOnAccess()
    expect(deleteCalls).toBe(1)
    expect(second).toBe(first)

    release()
    const [a, b, c] = await Promise.all([first, second, third])
    expect(deleteCalls).toBe(1)
    expect(b).toEqual(a)
    expect(c).toEqual(a)
    expect(a).toEqual({
      ok: true,
      cutoff: CUTOFF,
      deleted: 0,
      batches: 1,
      complete: true,
    })

    const next = await cleanup.run()
    expect(deleteCalls).toBe(2)
    expect(next.ok).toBe(true)
  })

  it('pins each run to the adapter it started with across batches while another adapter enters', async () => {
    let markFirstBatch!: () => void
    const firstBatchStarted = new Promise<void>((resolve) => {
      markFirstBatch = resolve
    })
    let releaseFirstBatch!: () => void
    const firstBatchGate = new Promise<void>((resolve) => {
      releaseFirstBatch = resolve
    })
    const calls = { a: 0, b: 0 }
    const dbA: Database = {
      async run() {
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        calls.a += 1
        if (calls.a === 1) {
          markFirstBatch()
          await firstBatchGate
          return [{ id: 1 }, { id: 2 }] as T[]
        }
        return [] as T[]
      },
    }
    const dbB: Database = {
      async run() {
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        calls.b += 1
        return [] as T[]
      },
    }
    const cleanup = createOperationLogCleanup(undefined, {
      now: () => new Date(NOW_MS),
      batchSize: 2,
      maxBatches: 5,
    })
    try {
      const first = cleanup.run(dbA)
      await firstBatchStarted
      const joinedByRun = cleanup.run(dbB)
      const joinedByAccess = cleanup.maybeRunOnAccess(dbB)
      expect(joinedByRun).toBe(first)
      expect(calls.b).toBe(0)

      releaseFirstBatch()
      const [a, b, c] = await Promise.all([first, joinedByRun, joinedByAccess])
      expect(calls.a).toBe(2)
      expect(calls.b).toBe(0)
      expect(a).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 2,
        batches: 2,
        complete: true,
      })
      expect(b).toEqual(a)
      expect(c).toEqual(a)

      const next = await cleanup.run(dbB)
      expect(calls.b).toBe(1)
      expect(next).toEqual({
        ok: true,
        cutoff: CUTOFF,
        deleted: 0,
        batches: 1,
        complete: true,
      })
    } finally {
      releaseFirstBatch()
    }
  })

  it('throttles access fallback by the controller clock without querying every access', async () => {
    let currentMs = NOW_MS
    let deleteCalls = 0
    const fakeDb: Database = {
      async run() {
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        deleteCalls += 1
        return [] as T[]
      },
    }
    const cleanup = createOperationLogCleanup(fakeDb, {
      now: () => new Date(currentMs),
      accessMinIntervalMs: 60_000,
    })

    expect(await cleanup.maybeRunOnAccess()).toMatchObject({ ok: true, deleted: 0 })
    expect(deleteCalls).toBe(1)
    expect(await cleanup.maybeRunOnAccess()).toBeNull()
    expect(deleteCalls).toBe(1)

    currentMs += 59_999
    expect(await cleanup.maybeRunOnAccess()).toBeNull()
    expect(deleteCalls).toBe(1)

    currentMs += 1
    expect(await cleanup.maybeRunOnAccess()).toMatchObject({ ok: true, deleted: 0 })
    expect(deleteCalls).toBe(2)
  })

  it('fails safely with a fixed warning when the clock throws or returns an invalid date', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let dbCalls = 0
    const fakeDb: Database = {
      async run() {
        dbCalls += 1
        return { lastRowId: null, changes: 0 }
      },
      async all<T>() {
        dbCalls += 1
        return [] as T[]
      },
    }
    const throwingClock = createOperationLogCleanup(fakeDb, {
      now: () => {
        throw new Error('clock secret')
      },
    })
    expect(await throwingClock.run()).toEqual({
      ok: false,
      cutoff: null,
      deleted: 0,
      batches: 0,
      complete: false,
    })
    expect(await throwingClock.maybeRunOnAccess()).toBeNull()

    const invalidClock = createOperationLogCleanup(fakeDb, {
      now: () => new Date(Number.NaN),
    })
    expect(await invalidClock.run()).toEqual({
      ok: false,
      cutoff: null,
      deleted: 0,
      batches: 0,
      complete: false,
    })
    expect(await invalidClock.maybeRunOnAccess()).toBeNull()

    expect(dbCalls).toBe(0)
    expect(consoleWarn).toHaveBeenCalledTimes(4)
    for (const call of consoleWarn.mock.calls) {
      expect(call).toEqual([OPERATION_LOG_CLEANUP_FAILURE_WARNING])
    }
    expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain('clock secret')
  })

  it('hands access fallback to waitUntil without blocking the read response or invalid requests', async () => {
    const fixture = await sqliteFixture()
    try {
      await applyFixtureMigrations(fixture.db)
      let release: () => void = () => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let triggered = 0
      const cleanup: OperationLogCleanupController = {
        async run() {
          return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
        },
        maybeRunOnAccess() {
          triggered += 1
          return gate.then(() => ({
            ok: true,
            cutoff: null,
            deleted: 0,
            batches: 0,
            complete: true,
          }))
        },
      }
      const { app, cookie } = await setupApp(fixture.db, { cleanup })
      const invalid = await app.request('/api/operation-logs?range=bad', { headers: { cookie } })
      expect(invalid.status).toBe(400)
      const unauthorized = await app.request('/api/operation-logs')
      expect(unauthorized.status).toBe(401)
      expect(triggered).toBe(0)

      const waited: Promise<unknown>[] = []
      const context: ExecutionContext = {
        props: {},
        waitUntil(promise) {
          waited.push(promise)
        },
        passThroughOnException() {},
      }
      const response = await app.fetch(
        new Request('http://localhost/api/operation-logs', { headers: { cookie } }),
        {},
        context,
      )
      expect(response.status).toBe(200)
      expect(triggered).toBe(1)
      expect(waited).toHaveLength(1)
      release()
      await Promise.all(waited)
    } finally {
      await fixture.close()
    }
  })
})
