import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database, SqlValue } from '@loom/database/domains'
import {
  parseTaskLogChannels,
  parseTaskLogOutcomeSummary,
  parseTaskLogSteps,
  type TaskLogDetailDto,
  type TaskLogListDto,
  type TaskLogStep,
} from '@loom/contracts/task-logs'
import { createApp } from '../../src/app.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  createTaskLogService,
  TASK_LOG_FINISH_FAILURE_WARNING,
  TASK_LOG_START_FAILURE_WARNING,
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
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const NOW = new Date(NOW_MS).toISOString()

const iso = (ms: number) => new Date(ms).toISOString()
const at = (offsetMs: number) => iso(NOW_MS + offsetMs)
const daysAgo = (days: number, extraMs = 0) => iso(NOW_MS - days * DAY_MS - extraMs)
const minutesAgo = (minutes: number) => iso(NOW_MS - minutes * 60 * 1000)

// 任务日志读取不触发任何清理；关闭操作日志读访问兜底，避免测试伪造 SQL 观察。
const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const queryString = (params: Record<string, string | number>) => {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  return query.toString()
}

const autoInput = (overrides: Record<string, unknown> = {}) => ({
  task_type: 'notification_tick',
  trigger_source: 'schedule',
  runtime: 'worker',
  ...overrides,
})

const manualTestInput = (requestId: string, overrides: Record<string, unknown> = {}) => ({
  task_type: 'manual_notification_test',
  trigger_source: 'manual',
  runtime: 'node',
  request_id: requestId,
  ...overrides,
})

const serviceAt = (db: Database, atIso: string) =>
  createTaskLogService(db, { now: () => new Date(atIso) })

const startVia = (db: Database, atIso: string, input: unknown) => serviceAt(db, atIso).start(input)

const startOk = async (db: Database, atIso: string, input: unknown): Promise<number> => {
  const result = await startVia(db, atIso, input)
  if (!result.ok) throw new Error(`expected start ok: ${JSON.stringify(result)}`)
  return result.id
}

const finishVia = (db: Database, atIso: string, id: number, input: unknown) =>
  serviceAt(db, atIso).finish(id, input)

const finishOk = async (db: Database, atIso: string, id: number, input: unknown) => {
  const result = await finishVia(db, atIso, id, input)
  if (!result.ok || !result.updated)
    throw new Error(`expected finish updated: ${JSON.stringify(result)}`)
}

const DEFAULT_TICK_STEPS = [
  {
    name: 'expiry_scan',
    result: 'success',
    stats: { domain_count: 1, inserted: 0 },
  },
] as const

const seedAutoSuccess = async (db: Database, startedAt: string, finishAt = startedAt) =>
  startOk(db, startedAt, autoInput()).then(async (id) => {
    await finishOk(db, finishAt, id, {
      task_type: 'notification_tick',
      result: 'success',
      steps: DEFAULT_TICK_STEPS,
    })
    return id
  })

interface RawTaskLogRow {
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
}

const rawRow = async (db: Database, id: number): Promise<RawTaskLogRow> => {
  const row = (await db.all<RawTaskLogRow>('SELECT * FROM task_log WHERE id = ?', [id]))[0]
  if (!row) throw new Error(`missing task_log row ${id}`)
  return row
}

const countTaskLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM task_log')
  return rows[0]?.count ?? 0
}

const countNotificationRecords = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM notification_records')
  return rows[0]?.count ?? 0
}

interface Harness {
  fixture: Fixture
  db: Database
  app: ReturnType<typeof createApp>
  cookie: string
  clock: { now: () => Date; setMs: (ms: number) => void }
  requestLogs: (params?: Record<string, string | number>) => Promise<Response>
  listLogs: (params?: Record<string, string | number>) => Promise<TaskLogListDto>
  getDetail: (id: number | string) => Promise<Response>
}

async function createHarness(createFixture: () => Promise<Fixture>): Promise<Harness> {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  let currentMs = NOW_MS
  const clock = {
    now: () => new Date(currentMs),
    setMs(ms: number) {
      currentMs = ms
    },
  }
  const app = createApp({
    db: fixture.db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: clock.now,
    operationLogCleanup: disabledCleanup,
    scheduleBackgroundTask: () => undefined,
  })
  const setup = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
  })
  expect(setup.status).toBe(201)
  await clearOperationLogs(fixture.db)
  const cookie = cookieOf(setup)
  const requestLogs = async (params: Record<string, string | number> = {}) => {
    const query = queryString(params)
    return app.request(`/api/task-logs${query ? `?${query}` : ''}`, { headers: { cookie } })
  }
  const listLogs = async (params: Record<string, string | number> = {}) => {
    const response = await requestLogs(params)
    expect(response.status).toBe(200)
    return (await response.json()) as TaskLogListDto
  }
  const getDetail = async (id: number | string) =>
    app.request(`/api/task-logs/${encodeURIComponent(String(id))}`, { headers: { cookie } })
  return {
    fixture,
    db: fixture.db,
    app,
    cookie,
    clock,
    requestLogs,
    listLogs,
    getDetail,
  }
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`task logs on ${name}`, () => {
    let fixture: Fixture | undefined

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('requires auth, exposes no external write endpoints, and reads never write or create task logs', async () => {
      const base = await createFixture()
      fixture = base
      await applyFixtureMigrations(base.db)
      const queries: string[] = []
      let recording = false
      const trackedDb: Database = {
        run(sql, parameters) {
          return base.db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (recording) queries.push(sql)
          return base.db.all<T>(sql, parameters)
        },
      }
      const app = createApp({
        db: trackedDb,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
      })

      for (const path of ['/api/task-logs', '/api/task-logs/1']) {
        const response = await app.request(path)
        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({ error: 'unauthorized' })
      }

      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setup.status).toBe(201)
      await clearOperationLogs(base.db)
      const cookie = cookieOf(setup)

      // 空库读取：不自动创建任何任务日志行，也不写库。
      recording = true
      const emptyResponse = await app.request('/api/task-logs', { headers: { cookie } })
      recording = false
      expect(emptyResponse.status).toBe(200)
      expect(await emptyResponse.json()).toEqual({
        logs: [],
        total: 0,
        page: 1,
        pageSize: 20,
        range: '7d',
        from: daysAgo(7),
        to: NOW,
      })
      expect(await countTaskLogs(base.db)).toBe(0)
      expect(queries.length).toBeGreaterThan(0)
      for (const sql of queries) {
        expect(sql).toMatch(/^(SELECT|WITH)\b/)
        expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/)
      }

      const runningId = await startOk(base.db, NOW, autoInput())
      const manualId = await startOk(base.db, at(-1000), manualTestInput('request-read-001'))
      await finishOk(base.db, at(-500), manualId, {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [{ channel_id: 4, type: 'webhook', status: 'sent' }],
      })
      const beforeCount = await countTaskLogs(base.db)
      const beforeSeq = await base.db.all<{ seq: number }>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'task_log'",
      )

      queries.length = 0
      recording = true
      const listResponse = await app.request('/api/task-logs', { headers: { cookie } })
      const detailResponse = await app.request(`/api/task-logs/${runningId}`, {
        headers: { cookie },
      })
      const manualDetail = await app.request(`/api/task-logs/${manualId}`, {
        headers: { cookie },
      })
      recording = false
      expect(listResponse.status).toBe(200)
      expect(detailResponse.status).toBe(200)
      expect(manualDetail.status).toBe(200)
      expect(((await listResponse.json()) as TaskLogListDto).total).toBe(2)
      expect(queries.length).toBeGreaterThan(0)
      for (const sql of queries) {
        expect(sql).toMatch(/^(SELECT|WITH)\b/)
        expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/)
      }
      expect(await countTaskLogs(base.db)).toBe(beforeCount)
      expect(
        await base.db.all<{ seq: number }>(
          "SELECT seq FROM sqlite_sequence WHERE name = 'task_log'",
        ),
      ).toEqual(beforeSeq)

      const attempts: Array<[string, string]> = [
        ['POST', '/api/task-logs'],
        ['PUT', '/api/task-logs/1'],
        ['PATCH', '/api/task-logs/1'],
        ['DELETE', '/api/task-logs/1'],
      ]
      for (const [method, path] of attempts) {
        const response = await app.request(path, {
          method,
          headers: { cookie, 'content-type': 'application/json' },
          body:
            method === 'DELETE'
              ? undefined
              : JSON.stringify({
                  task_type: 'notification_tick',
                  trigger_source: 'schedule',
                  runtime: 'worker',
                }),
        })
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'not_found' })
      }
      expect(await countTaskLogs(base.db)).toBe(beforeCount)
      expect(await countNotificationRecords(base.db)).toBe(0)

      expect((await post(app, '/api/auth/logout', null, cookie)).status).toBe(200)
      expect((await app.request('/api/task-logs', { headers: { cookie } })).status).toBe(401)
      expect(
        (await app.request(`/api/task-logs/${runningId}`, { headers: { cookie } })).status,
      ).toBe(401)
    })

    it('records automatic task start / finish lifecycle, enforces conditional updates, and derives unknown without blocking late settlement', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, clock, listLogs, getDetail } = harness

      const start = await startVia(db, NOW, {
        ...autoInput({ planned_at: '2026-12-25T12:00:00.000Z' }),
      })
      expect(start).toEqual({ ok: true, id: 1, started_at: NOW })
      if (!start.ok) throw new Error('unreachable')
      expect(await rawRow(db, start.id)).toEqual({
        id: start.id,
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'running',
        error_code: null,
        request_id: null,
        request_intent: null,
        planned_at: '2026-12-25T12:00:00.000Z',
        started_at: NOW,
        finished_at: null,
        duration_ms: null,
        steps: null,
        channels: null,
        summary: null,
      })
      expect(await countNotificationRecords(db)).toBe(0)

      const runningList = await listLogs()
      expect(runningList.logs).toEqual([
        {
          id: start.id,
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          result: 'running',
          error_code: null,
          planned_at: '2026-12-25T12:00:00.000Z',
          started_at: NOW,
          finished_at: null,
          duration_ms: null,
          summary: null,
        },
      ])
      expect(runningList.logs[0]).not.toHaveProperty('steps')
      expect(runningList.logs[0]).not.toHaveProperty('channels')
      expect(runningList.logs[0]).not.toHaveProperty('request_id')
      const firstSummary = runningList.logs[0]
      if (!firstSummary) throw new Error('missing running summary')
      const runningDetail = (await (await getDetail(start.id)).json()) as TaskLogDetailDto
      expect(runningDetail).toEqual({
        ...firstSummary,
        steps: null,
        channels: null,
      })
      expect(runningDetail.summary).toBeNull()

      const steps: TaskLogStep[] = [
        {
          name: 'expiry_scan',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { domain_count: 2, inserted: 1 },
        },
        {
          name: 'dispatch',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { sent: 0 },
        },
      ]
      expect(
        await finishVia(db, at(1500), start.id, {
          task_type: 'notification_tick',
          result: 'success',
          steps: [
            {
              name: 'expiry_scan',
              result: 'success',
              stats: { domain_count: 2, inserted: 1 },
            },
            { name: 'dispatch', result: 'no_work', stats: { sent: 0 } },
          ],
        }),
      ).toEqual({ ok: true, updated: true })
      const finishedRow = await rawRow(db, start.id)
      expect(finishedRow).toMatchObject({
        result: 'success',
        error_code: null,
        finished_at: at(1500),
        duration_ms: 1500,
        channels: null,
      })
      expect(finishedRow.steps).not.toBeNull()
      expect(parseTaskLogSteps('notification_tick', finishedRow.steps ?? '')).toEqual(steps)
      expect(finishedRow.summary).not.toBeNull()
      expect(parseTaskLogOutcomeSummary(finishedRow.summary ?? '')).toEqual({
        reason_code: null,
        target_local_date: null,
        domain_count: 2,
        inserted: 1,
        released: null,
        exhausted: null,
        sent: 0,
        failed: null,
        retried: null,
        expired: null,
        skipped: null,
        processing_errors: null,
        deleted: null,
        batches: null,
        complete: null,
      })

      // 重复结算、任务类型不匹配或不存在都按无操作处理，不覆盖已终态结果。
      expect(
        await finishVia(db, at(9000), start.id, {
          task_type: 'notification_tick',
          result: 'failed',
          error_code: 'network',
        }),
      ).toEqual({ ok: true, updated: false })
      expect(
        await finishVia(db, at(9000), start.id, {
          task_type: 'cleanup',
          result: 'failed',
          error_code: 'network',
        }),
      ).toEqual({ ok: true, updated: false })
      expect(
        await finishVia(db, at(9000), 99999, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toEqual({ ok: true, updated: false })
      expect((await rawRow(db, start.id)).finished_at).toBe(at(1500))
      expect((await rawRow(db, start.id)).result).toBe('success')

      for (const invalidId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) {
        expect(
          await finishVia(db, NOW, invalidId, { task_type: 'cleanup', result: 'success' }),
        ).toEqual({ ok: false, error: 'invalid_id' })
      }

      // 超时未知只影响读取推导；存储仍为 running，迟到结算仍可正常完成。
      const late = await startOk(db, NOW, autoInput())
      clock.setMs(NOW_MS + 2 * HOUR_MS)
      const staleList = await listLogs({ result: 'unknown' })
      expect(staleList.total).toBe(1)
      expect(staleList.logs[0]).toMatchObject({ id: late, result: 'unknown', finished_at: null })
      expect((await listLogs({ result: 'running' })).total).toBe(0)
      const staleDetail = (await (await getDetail(late)).json()) as TaskLogDetailDto
      expect(staleDetail).toMatchObject({ id: late, result: 'unknown', finished_at: null })
      expect((await rawRow(db, late)).result).toBe('running')
      expect(
        await finishVia(db, at(2 * HOUR_MS), late, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toEqual({ ok: true, updated: true })
      const settled = (await (await getDetail(late)).json()) as TaskLogDetailDto
      expect(settled).toMatchObject({
        id: late,
        result: 'success',
        finished_at: at(2 * HOUR_MS),
        duration_ms: 2 * HOUR_MS,
      })
      expect((await rawRow(db, late)).result).toBe('success')
      expect(await countNotificationRecords(db)).toBe(0)

      // 自动任务在同一时刻多实例各自记一行，不去重。
      const sameTimeResults = await Promise.all([
        createTaskLogService(db, { now: () => new Date(NOW_MS) }).start(autoInput()),
        createTaskLogService(db, { now: () => new Date(NOW_MS) }).start(autoInput()),
        createTaskLogService(db, { now: () => new Date(NOW_MS) }).start(autoInput()),
      ])
      expect(sameTimeResults.every((result) => result.ok)).toBe(true)
      const sameTimeIds = sameTimeResults.flatMap((result) => (result.ok ? [result.id] : []))
      expect(new Set(sameTimeIds).size).toBe(3)
      expect((await rawRow(db, sameTimeIds[0])).started_at).toBe(NOW)

      // 响应不暴露内部请求 ID；手动渠道结果只在详情出现。
      const manualId = await startOk(db, NOW, manualTestInput('request-detail-001'))
      await finishOk(db, at(1000), manualId, {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [{ channel_id: 2, type: 'telegram', status: 'sent' }],
      })
      const manualDetailResponse = await getDetail(manualId)
      const manualDetailText = await manualDetailResponse.text()
      expect(manualDetailText).not.toContain('request-detail-001')
      expect(JSON.parse(manualDetailText)).toMatchObject({
        id: manualId,
        channels: [{ channel_id: 2, type: 'telegram', status: 'sent', error_code: null }],
        steps: null,
        summary: {
          target_local_date: null,
          domain_count: null,
          sent: 1,
          failed: 0,
        },
      })
      const manualList = await listLogs()
      const manualItem = manualList.logs.find((log) => log.id === manualId)
      expect(manualItem).toBeDefined()
      expect(manualItem).not.toHaveProperty('channels')
      expect(manualItem).not.toHaveProperty('steps')
      expect(JSON.stringify(manualList)).not.toContain('request-detail-001')
    })

    it('isolates best-effort start / finish failures behind fixed warnings and strict errors without leaking raw exceptions or payloads', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db } = harness
      const service = createTaskLogService(db, { now: () => new Date(NOW_MS) })
      const consoleWarn = vi.mocked(console.warn)

      const validId = await service.startBestEffort(autoInput())
      expect(validId).not.toBeNull()
      expect(consoleWarn).not.toHaveBeenCalled()

      const payloadSecret = 'SECRET_PAYLOAD_TOKEN'
      expect(await service.startBestEffort({ ...autoInput(), token: payloadSecret })).toBeNull()
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_START_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(payloadSecret)
      expect((await service.start({ ...autoInput(), token: payloadSecret })).ok).toBe(false)

      expect(
        await service.finishBestEffort(validId ?? 0, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toBe(true)
      expect(consoleWarn).toHaveBeenCalledTimes(1)

      consoleWarn.mockClear()
      expect(
        await service.finishBestEffort(validId ?? 0, {
          task_type: 'notification_tick',
          result: 'success',
          url: payloadSecret,
        }),
      ).toBe(false)
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_FINISH_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(payloadSecret)
      // 无效完成输入不得修改仍为 running 的行（validId 已在上一步完成，另起一行验证）。
      const stillRunning = await startOk(db, NOW, autoInput())
      expect(
        await service.finishBestEffort(stillRunning, {
          task_type: 'notification_tick',
          result: 'success',
          stack: payloadSecret,
        }),
      ).toBe(false)
      expect((await rawRow(db, stillRunning)).result).toBe('running')

      // 已终态 / 不存在的行在 best-effort 下是普通无操作，不输出告警。
      consoleWarn.mockClear()
      expect(
        await service.finishBestEffort(99999, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toBe(false)
      expect(consoleWarn).not.toHaveBeenCalled()

      // 存储异常：自动任务 best-effort 吞掉异常、返回 null / false 且只输出固定告警。
      const storageSecret = 'SECRET_SQLITE_IOERR_TOKEN'
      let failTable: 'task_log' | 'none' = 'none'
      const failingDb: Database = {
        run(sql, parameters) {
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (failTable === 'task_log' && sql.includes('task_log')) {
            return Promise.reject(new Error(storageSecret))
          }
          return db.all<T>(sql, parameters)
        },
      }
      const failingService = createTaskLogService(failingDb, { now: () => new Date(NOW_MS) })
      consoleWarn.mockClear()

      failTable = 'task_log'
      expect(await failingService.startBestEffort(autoInput())).toBeNull()
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_START_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(storageSecret)
      expect(await failingService.start(autoInput())).toEqual({
        ok: false,
        error: 'storage_error',
      })
      expect(
        await failingService.finishBestEffort(stillRunning, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toBe(false)
      expect(consoleWarn).toHaveBeenCalledTimes(2)
      expect(consoleWarn).toHaveBeenLastCalledWith(TASK_LOG_FINISH_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(storageSecret)
      expect(
        await failingService.finish(stillRunning, {
          task_type: 'notification_tick',
          result: 'success',
          steps: DEFAULT_TICK_STEPS,
        }),
      ).toEqual({ ok: false, error: 'storage_error' })
      failTable = 'none'
      expect((await rawRow(db, stillRunning)).result).toBe('running')

      // 时钟异常同样不外抛、不阻断自动任务。
      const brokenClockService = createTaskLogService(db, {
        now: () => new Date(Number.NaN),
      })
      consoleWarn.mockClear()
      expect(await brokenClockService.startBestEffort(autoInput())).toBeNull()
      expect(consoleWarn).toHaveBeenCalledWith(TASK_LOG_START_FAILURE_WARNING)
      expect(await brokenClockService.start(autoInput())).toEqual({
        ok: false,
        error: 'storage_error',
      })
    })

    it('enforces atomic manual request id placeholders across duplicates and concurrent retries, with server-side lookup', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, clock, listLogs, getDetail } = harness
      const requestId = 'request-hidden-token-001'

      const first = await startVia(db, NOW, manualTestInput(requestId))
      expect(first.ok).toBe(true)
      if (!first.ok) throw new Error('unreachable')
      expect(await rawRow(db, first.id)).toMatchObject({
        task_type: 'manual_notification_test',
        trigger_source: 'manual',
        runtime: 'node',
        result: 'running',
        request_id: requestId,
        error_code: null,
        finished_at: null,
        duration_ms: null,
        steps: null,
        channels: null,
      })
      expect(await countNotificationRecords(db)).toBe(0)
      expect(await countTaskLogs(db)).toBe(1)

      // 重复请求返回已有记录，不覆盖、不新建，也绝不触碰通知记录。
      const duplicate = await startVia(db, at(5000), manualTestInput(requestId))
      expect(duplicate.ok).toBe(false)
      if (!duplicate.ok && duplicate.error === 'duplicate_request') {
        expect(duplicate.existing).toMatchObject({
          id: first.id,
          result: 'running',
          started_at: NOW,
        })
        expect(duplicate.existing).not.toHaveProperty('request_id')
      } else {
        throw new Error('expected duplicate_request')
      }
      expect(await countTaskLogs(db)).toBe(1)
      expect(await rawRow(db, first.id)).toMatchObject({ started_at: NOW, result: 'running' })

      // 并发同请求 ID：服务端唯一索引 + 查回，恰好一条成功，其余都指向同一条占位。
      const concurrentRequestId = 'request-concurrent-002'
      const concurrent = await Promise.all(
        Array.from({ length: 6 }, () =>
          createTaskLogService(db, { now: clock.now }).start(manualTestInput(concurrentRequestId)),
        ),
      )
      const winners = concurrent.filter((result) => result.ok)
      expect(winners).toHaveLength(1)
      const winner = winners[0]
      if (!winner || !winner.ok) throw new Error('unreachable')
      for (const result of concurrent) {
        if (result === winner) continue
        expect(result.ok).toBe(false)
        if (!result.ok) {
          expect(result.error).toBe('duplicate_request')
          if (result.error === 'duplicate_request') {
            expect(result.existing?.id).toBe(winner.id)
          }
        }
      }
      const concurrentRows = await db.all<{ id: number }>(
        'SELECT id FROM task_log WHERE request_id = ?',
        [concurrentRequestId],
      )
      expect(concurrentRows).toEqual([{ id: winner.id }])

      // 不同请求 ID 各自独立且可并发占位（允许多次主动发送），自动任务同刻多行已在生命周期用例覆盖。
      const otherId = await startOk(db, NOW, manualTestInput('request-distinct-003'))
      expect(otherId).not.toBe(winner.id)
      const concurrentDistinct = await Promise.all(
        ['request-other-001', 'request-other-002'].map((requestId) =>
          createTaskLogService(db, { now: clock.now }).start(manualTestInput(requestId)),
        ),
      )
      expect(concurrentDistinct.every((result) => result.ok)).toBe(true)
      const distinctIds = concurrentDistinct.flatMap((result) => (result.ok ? [result.id] : []))
      expect(new Set(distinctIds).size).toBe(2)
      expect(distinctIds).not.toContain(winner.id)
      expect(distinctIds).not.toContain(otherId)

      // 完成占位后，重复请求仍返回现有终态详情（含渠道结果），服务端查回同样可见。
      const channels = [
        {
          channel_id: 7,
          type: 'dingtalk' as const,
          status: 'failed' as const,
          error_code: 'timeout' as const,
        },
      ]
      await finishOk(db, at(2000), winner.id, {
        task_type: 'manual_notification_test',
        result: 'failed',
        error_code: 'timeout',
        channels: [{ channel_id: 7, type: 'dingtalk', status: 'failed', error_code: 'timeout' }],
      })
      const duplicateFinished = await startVia(db, at(6000), manualTestInput(concurrentRequestId))
      expect(duplicateFinished.ok).toBe(false)
      if (!duplicateFinished.ok && duplicateFinished.error === 'duplicate_request') {
        expect(duplicateFinished.existing).toMatchObject({
          id: winner.id,
          result: 'failed',
          error_code: 'timeout',
          finished_at: at(2000),
          duration_ms: 2000,
          channels,
          steps: null,
        })
      } else {
        throw new Error('expected duplicate_request')
      }
      expect(await rawRow(db, winner.id)).toMatchObject({
        result: 'failed',
        error_code: 'timeout',
      })
      expect(
        parseTaskLogChannels(
          'manual_notification_test',
          (await rawRow(db, winner.id)).channels ?? '',
        ),
      ).toEqual(channels)

      const lookedUp = await createTaskLogService(db, {
        now: () => new Date(NOW_MS),
      }).lookupByRequestId(concurrentRequestId)
      expect(lookedUp).toEqual({
        ok: true,
        value: expect.objectContaining({
          id: winner.id,
          result: 'failed',
          channels,
        }),
      })
      const lookUpOther = await createTaskLogService(db, {
        now: () => new Date(NOW_MS),
      }).lookupByRequestId('request-distinct-003')
      expect(lookUpOther).toEqual({
        ok: true,
        value: expect.objectContaining({ id: otherId, result: 'running', started_at: NOW }),
      })
      expect(
        await createTaskLogService(db, { now: () => new Date(NOW_MS) }).lookupByRequestId(
          'request-missing-999',
        ),
      ).toEqual({ ok: true, value: null })

      for (const invalidRequestId of ['short', 'has space', '', null, 12345678, 'a'.repeat(129)]) {
        const result = await createTaskLogService(db, {
          now: () => new Date(NOW_MS),
        }).lookupByRequestId(invalidRequestId)
        expect(result.ok).toBe(false)
        if (!result.ok) {
          expect(result.error).toBe('invalid_input')
          if (result.error === 'invalid_input') {
            expect(result.issues.length).toBeGreaterThan(0)
          }
        }
      }

      // HTTP 列表与详情都不暴露内部请求 ID；手动渠道结果只在详情返回。
      const listResponse = await listLogs()
      expect(listResponse.total).toBe(5)
      const listText = JSON.stringify(listResponse)
      for (const secretId of [
        requestId,
        concurrentRequestId,
        'request-distinct-003',
        'request-other-001',
        'request-other-002',
      ]) {
        expect(listText).not.toContain(secretId)
      }
      for (const item of listResponse.logs) {
        expect(item).not.toHaveProperty('request_id')
        expect(item).not.toHaveProperty('channels')
      }
      const detailResponse = await getDetail(winner.id)
      const detailText = await detailResponse.text()
      expect(detailText).not.toContain(concurrentRequestId)
      expect(JSON.parse(detailText)).toMatchObject({
        id: winner.id,
        result: 'failed',
        channels,
        steps: null,
      })
      expect(await countNotificationRecords(db)).toBe(0)

      // 查回存储失败映射为固定 storage_error，不泄露原始异常；冲突后查回失败仍只返回 duplicate_request。
      const storageSecret = 'SECRET_LOOKUP_FAILURE_TOKEN'
      const failingLookupDb: Database = {
        run(sql, parameters) {
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (sql.includes('WHERE request_id = ?')) {
            return Promise.reject(new Error(storageSecret))
          }
          return db.all<T>(sql, parameters)
        },
      }
      const failingLookupService = createTaskLogService(failingLookupDb, {
        now: () => new Date(NOW_MS),
      })
      expect(await failingLookupService.lookupByRequestId(requestId)).toEqual({
        ok: false,
        error: 'storage_error',
      })
      const duplicateWithoutLookup = await failingLookupService.start(manualTestInput(requestId))
      expect(duplicateWithoutLookup).toEqual({
        ok: false,
        error: 'duplicate_request',
        existing: null,
      })
    })

    it('limits list and detail to the 30-day retention window with rolling ranges, stable descending pagination and today snapshot support', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, listLogs, getDetail } = harness

      const expiredId = await seedAutoSuccess(db, daysAgo(30, 1))
      const boundary30Id = await seedAutoSuccess(db, daysAgo(30))
      const boundary14Id = await seedAutoSuccess(db, daysAgo(14))
      const before7Id = await seedAutoSuccess(db, daysAgo(7, 1))
      const boundary7Id = await seedAutoSuccess(db, daysAgo(7))
      const sameTimeA = await seedAutoSuccess(db, NOW)
      const sameTimeB = await seedAutoSuccess(db, NOW)
      const futureId = await seedAutoSuccess(db, at(1))
      expect(await countTaskLogs(db)).toBe(8)

      const week = await listLogs()
      expect(week).toEqual({
        logs: [
          expect.objectContaining({ id: sameTimeB, started_at: NOW }),
          expect.objectContaining({ id: sameTimeA, started_at: NOW }),
          expect.objectContaining({ id: boundary7Id, started_at: daysAgo(7) }),
        ],
        total: 3,
        page: 1,
        pageSize: 20,
        range: '7d',
        from: daysAgo(7),
        to: NOW,
      })
      expect(week).not.toHaveProperty('today')
      const biweekly = await listLogs({ range: '14d' })
      expect(biweekly.total).toBe(5)
      expect(biweekly.logs.map((log) => log.id)).toEqual([
        sameTimeB,
        sameTimeA,
        boundary7Id,
        before7Id,
        boundary14Id,
      ])
      expect(biweekly).toMatchObject({
        range: '14d',
        from: daysAgo(14),
        to: NOW,
      })

      const month = await listLogs({ range: '30d' })
      expect(month).toMatchObject({
        total: 6,
        page: 1,
        pageSize: 20,
        range: '30d',
        from: daysAgo(30),
        to: NOW,
      })
      expect(month.logs.map((log) => log.id)).toEqual([
        sameTimeB,
        sameTimeA,
        boundary7Id,
        before7Id,
        boundary14Id,
        boundary30Id,
      ])

      // 稳定倒序分页：同一时间按 id 降序，最后一页之后仍携带一致总数。
      const pages = await Promise.all([
        listLogs({ range: '30d', page: 1, pageSize: 2 }),
        listLogs({ range: '30d', page: 2, pageSize: 2 }),
        listLogs({ range: '30d', page: 3, pageSize: 2 }),
        listLogs({ range: '30d', page: 4, pageSize: 2 }),
      ])
      expect(pages.map((page) => page.total)).toEqual([6, 6, 6, 6])
      expect(pages.map((page) => page.logs.map((log) => log.id))).toEqual([
        [sameTimeB, sameTimeA],
        [boundary7Id, before7Id],
        [boundary14Id, boundary30Id],
        [],
      ])
      for (const page of pages) {
        expect(page).toMatchObject({ range: '30d', from: daysAgo(30), to: NOW, pageSize: 2 })
      }

      // 详情同样严格限制 30×24h：边界含两端，过期与未来记录均 404。
      expect((await getDetail(boundary30Id)).status).toBe(200)
      for (const id of [expiredId, futureId]) {
        const response = await getDetail(id)
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'not_found' })
      }

      // 边界外行仍留在库中（读取不删除、不写库）。
      expect(await countTaskLogs(db)).toBe(8)

      // 今日窗口沿用操作日志口径：服务端默认 UTC 生效时区并附带快照。
      const today = await listLogs({ range: 'today' })
      expect(today).toMatchObject({
        total: 2,
        range: 'today',
        from: '2026-12-25T00:00:00.000Z',
        to: NOW,
        today: { timeZone: { kind: 'iana', name: 'UTC' }, localDate: '2026-12-25' },
      })
      expect(today.logs.map((log) => log.id)).toEqual([sameTimeB, sameTimeA])
      expect(today.logs.every((log) => log.started_at >= '2026-12-25T00:00:00.000Z')).toBe(true)
    })

    it('filters independently by result / trigger / type, keeps unknown derivation consistent with filters and detail, and rejects malformed queries and ids', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, listLogs, getDetail, requestLogs } = harness

      const oldRunningId = await startOk(db, daysAgo(8), autoInput())
      const stale2hId = await startOk(db, at(-2 * HOUR_MS), autoInput())
      const stale1h1msId = await startOk(db, at(-HOUR_MS - 1), autoInput())
      const boundaryRunningId = await startOk(db, at(-HOUR_MS), autoInput())
      const recentRunningId = await startOk(db, at(-10 * 60 * 1000), autoInput())
      const successTickId = await seedAutoSuccess(db, minutesAgo(20))
      const failedTickId = await startOk(db, minutesAgo(21), autoInput())
      await finishOk(db, minutesAgo(21), failedTickId, {
        task_type: 'notification_tick',
        result: 'failed',
        error_code: 'network',
      })
      const partialCleanupId = await startOk(db, minutesAgo(22), {
        task_type: 'cleanup',
        trigger_source: 'startup',
        runtime: 'worker',
      })
      await finishOk(db, minutesAgo(22), partialCleanupId, {
        task_type: 'cleanup',
        result: 'partial',
        error_code: 'storage_error',
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'success',
            stats: { deleted: 2, batches: 1, complete: true },
          },
          {
            name: 'notification_record_cleanup',
            result: 'failed',
            error_code: 'storage_error',
          },
        ],
      })
      const successManualId = await startOk(
        db,
        minutesAgo(23),
        manualTestInput('request-filter-001'),
      )
      await finishOk(db, minutesAgo(23), successManualId, {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      })
      const noWorkReminderId = await startOk(
        db,
        minutesAgo(24),
        manualTestInput('request-filter-002', {
          task_type: 'manual_domain_expiry_reminder',
        }),
      )
      await finishOk(db, minutesAgo(24), noWorkReminderId, {
        task_type: 'manual_domain_expiry_reminder',
        result: 'no_work',
      })
      expect(await countTaskLogs(db)).toBe(10)

      // 读时推导边界：严格早于 cutoff（now - 1h）的 running 为 unknown，恰好等于仍 running。
      const running = await listLogs({ result: 'running' })
      expect(running.total).toBe(2)
      expect(running.logs.map((log) => log.id)).toEqual([recentRunningId, boundaryRunningId])
      expect(running.logs.every((log) => log.result === 'running')).toBe(true)

      const unknown = await listLogs({ result: 'unknown' })
      expect(unknown.total).toBe(2)
      expect(unknown.logs.map((log) => log.id)).toEqual([stale1h1msId, stale2hId])
      expect(unknown.logs.every((log) => log.result === 'unknown')).toBe(true)
      for (const log of unknown.logs) {
        expect(log).toMatchObject({ finished_at: null, duration_ms: null, error_code: null })
        expect(log).not.toHaveProperty('steps')
        expect(log).not.toHaveProperty('channels')
      }

      // 存储仍为 running，读取不写库。
      expect((await rawRow(db, stale2hId)).result).toBe('running')

      for (const result of ['success', 'failed', 'partial', 'no_work'] as const) {
        const filtered = await listLogs({ result })
        const expected = {
          success: [successTickId, successManualId],
          failed: [failedTickId],
          partial: [partialCleanupId],
          no_work: [noWorkReminderId],
        }[result]
        expect(filtered.total).toBe(expected.length)
        expect(filtered.logs.map((log) => log.id)).toEqual(expected)
        expect(filtered.logs.every((log) => log.result === result)).toBe(true)
      }
      expect((await listLogs({ result: 'skipped' })).total).toBe(0)

      const all = await listLogs()
      expect(all.total).toBe(9)
      expect(all.logs.map((log) => log.id)).toEqual([
        recentRunningId,
        successTickId,
        failedTickId,
        partialCleanupId,
        successManualId,
        noWorkReminderId,
        boundaryRunningId,
        stale1h1msId,
        stale2hId,
      ])

      expect((await listLogs({ type: 'cleanup' })).logs.map((log) => log.id)).toEqual([
        partialCleanupId,
      ])
      expect(
        (await listLogs({ type: 'manual_notification_test' })).logs.map((log) => log.id),
      ).toEqual([successManualId])
      expect(
        (await listLogs({ type: 'manual_domain_expiry_reminder' })).logs.map((log) => log.id),
      ).toEqual([noWorkReminderId])
      expect((await listLogs({ trigger: 'manual' })).logs.map((log) => log.id)).toEqual([
        successManualId,
        noWorkReminderId,
      ])
      expect((await listLogs({ trigger: 'startup' })).logs.map((log) => log.id)).toEqual([
        partialCleanupId,
      ])
      expect((await listLogs({ trigger: 'schedule' })).total).toBe(6)

      // 独立组合筛选：类型 / 触发 / 结果任意组合，即使语义上无交集也返回空列表而非 400。
      expect(
        (await listLogs({ trigger: 'manual', result: 'success' })).logs.map((log) => log.id),
      ).toEqual([successManualId])
      expect(
        (
          await listLogs({
            type: 'notification_tick',
            trigger: 'schedule',
            result: 'unknown',
          })
        ).logs.map((log) => log.id),
      ).toEqual([stale1h1msId, stale2hId])
      expect((await listLogs({ type: 'cleanup', trigger: 'manual' })).total).toBe(0)
      expect(
        (
          await listLogs({
            type: 'notification_tick',
            trigger: 'schedule',
            result: 'failed',
          })
        ).logs.map((log) => log.id),
      ).toEqual([failedTickId])

      // 发送结果筛选与分页一致。
      const filterPages = await Promise.all([
        listLogs({
          type: 'notification_tick',
          trigger: 'schedule',
          pageSize: 2,
          page: 1,
        }),
        listLogs({
          type: 'notification_tick',
          trigger: 'schedule',
          pageSize: 2,
          page: 2,
        }),
        listLogs({
          type: 'notification_tick',
          trigger: 'schedule',
          pageSize: 2,
          page: 3,
        }),
        listLogs({
          type: 'notification_tick',
          trigger: 'schedule',
          pageSize: 2,
          page: 4,
        }),
      ])
      expect(filterPages.map((page) => page.total)).toEqual([6, 6, 6, 6])
      expect(filterPages.map((page) => page.logs.map((log) => log.id))).toEqual([
        [recentRunningId, successTickId],
        [failedTickId, boundaryRunningId],
        [stale1h1msId, stale2hId],
        [],
      ])

      // 更长滚动窗口里，超出 7 天的旧 running 同样按超时推导为 unknown，并被 unknown / running 筛选正确划分。
      const olderUnknown = await listLogs({ range: '14d', result: 'unknown' })
      expect(olderUnknown.logs.map((log) => log.id)).toEqual([
        stale1h1msId,
        stale2hId,
        oldRunningId,
      ])
      expect((await listLogs({ range: '30d', result: 'running' })).total).toBe(2)

      // 详情同样读时推导，且步骤 / 渠道明细按任务类型返回。
      const staleDetail = (await (await getDetail(stale2hId)).json()) as TaskLogDetailDto
      expect(staleDetail).toMatchObject({ id: stale2hId, result: 'unknown', steps: null })
      const boundaryDetail = (await (await getDetail(boundaryRunningId)).json()) as TaskLogDetailDto
      expect(boundaryDetail).toMatchObject({ id: boundaryRunningId, result: 'running' })
      const oldDetail = (await (await getDetail(oldRunningId)).json()) as TaskLogDetailDto
      expect(oldDetail).toMatchObject({ id: oldRunningId, result: 'unknown' })
      const cleanupDetail = (await (await getDetail(partialCleanupId)).json()) as TaskLogDetailDto
      expect(cleanupDetail).toMatchObject({
        id: partialCleanupId,
        result: 'partial',
        error_code: 'storage_error',
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'success',
            error_code: null,
            stats: { deleted: 2, batches: 1, complete: true },
          },
          {
            name: 'notification_record_cleanup',
            result: 'failed',
            error_code: 'storage_error',
            stats: null,
          },
        ],
        channels: null,
      })

      // 非法 query 返回 400 invalid_input 与字段明细，不泄露出错值之外的内容。
      const invalidQueries: Array<[Record<string, string | number>, string]> = [
        [{ range: '2d' }, 'range'],
        [{ type: 'bad' }, 'type'],
        [{ trigger: 'cron' }, 'trigger'],
        [{ result: 'done' }, 'result'],
        [{ page: 0 }, 'page'],
        [{ pageSize: 101 }, 'pageSize'],
        [{ tzOffset: 841 }, 'tzOffset'],
      ]
      for (const [params, path] of invalidQueries) {
        const response = await requestLogs(params)
        expect(response.status).toBe(400)
        const body = (await response.json()) as {
          error: string
          details: Array<{ path: string; message: string }>
        }
        expect(body.error).toBe('invalid_input')
        expect(body.details.some((issue) => issue.path === path)).toBe(true)
      }

      // 详情 ID 只接受无前导零的十进制安全正整数。
      for (const invalidId of ['0', '-1', '01', '1.5', '1e3', 'abc', '9007199254740992', ' 1']) {
        const response = await getDetail(invalidId)
        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: 'invalid_id' })
      }
      const missing = await getDetail(999999)
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({ error: 'not_found' })
    }, 20_000)

    it('enforces storage check constraints and manual request_id uniqueness directly in the database', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db } = harness

      const columns =
        'task_type, trigger_source, runtime, result, error_code, request_id, planned_at, started_at, finished_at, duration_ms, steps, channels, summary'
      const validSummary = JSON.stringify({ reason_code: null })
      const base: SqlValue[] = [
        'notification_tick',
        'schedule',
        'worker',
        'success',
        null,
        null,
        null,
        NOW,
        NOW,
        0,
        null,
        null,
        validSummary,
      ]
      const insert = (overrides: Partial<Record<number, SqlValue>> = {}) => {
        const values = [...base]
        for (const [key, value] of Object.entries(overrides)) {
          if (value !== undefined) values[Number(key)] = value
        }
        return db.run(
          `INSERT INTO task_log (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          values,
        )
      }
      const manualBase = (overrides: Partial<Record<number, SqlValue>> = {}) =>
        insert({
          0: 'manual_notification_test',
          1: 'manual',
          3: 'success',
          5: 'request-valid-001',
          11: JSON.stringify([{ channel_id: 1 }]),
          ...overrides,
        })
      const runningBase = (overrides: Partial<Record<number, SqlValue>> = {}) =>
        insert({
          3: 'running',
          8: null,
          9: null,
          12: null,
          ...overrides,
        })

      await insert()
      await runningBase()
      await manualBase()
      // 部分完成 / 清理达到上限允许没有错误码。
      await manualBase({ 5: 'request-valid-002', 3: 'partial', 4: null })
      // 新区分的配置损坏 / 时区损坏错误码是合法封闭值。
      await insert({ 3: 'failed', 4: 'settings_corrupted' })
      await insert({ 3: 'failed', 4: 'timezone_corrupted' })

      const invalidCases: Array<Record<number, SqlValue>> = [
        { 0: 'other' },
        { 1: 'startup' },
        { 0: 'cleanup', 1: 'manual' },
        { 2: 'deno' },
        { 3: 'unknown' },
        { 4: 'raw_error' },
        { 6: '2026-12-25T12:00:00Z' },
        { 7: '2026-12-25T12:00:00Z' },
        { 8: '2026-12-25T12:00:00Z' },
        { 9: -1 },
        { 9: Number.MAX_SAFE_INTEGER + 1 },
        { 8: null },
        { 9: null },
        { 3: 'failed' },
        { 3: 'success', 4: 'network' },
        { 3: 'partial', 4: 'raw_error' },
        { 12: null },
        { 12: 'not json' },
        { 12: '[]' },
        { 10: '{"not":"array"}' },
        { 10: 'not json' },
        { 11: '{"not":"array"}' },
        { 11: 'not json' },
        { 5: 'request-0001' },
      ]
      for (const overrides of invalidCases) {
        await expect(insert(overrides)).rejects.toThrow()
      }
      // running 行不得携带完成字段、错误码或摘要；手动行 / 自动行不能互相越界携带步骤 / 渠道。
      await expect(runningBase({ 8: NOW })).rejects.toThrow()
      await expect(runningBase({ 9: 0 })).rejects.toThrow()
      await expect(runningBase({ 4: 'network' })).rejects.toThrow()
      await expect(runningBase({ 10: '[]' })).rejects.toThrow()
      await expect(runningBase({ 11: '[]' })).rejects.toThrow()
      await expect(runningBase({ 12: validSummary })).rejects.toThrow()
      await insert({ 10: '[]' })
      await expect(manualBase({ 5: null })).rejects.toThrow()
      await expect(manualBase({ 1: 'schedule' })).rejects.toThrow()
      await expect(manualBase({ 10: '[]' })).rejects.toThrow()
      await expect(insert({ 11: '[]' })).rejects.toThrow()
      // 手动 request_id 原子唯一；自动 request_id 为 NULL 可重复写入。
      await expect(manualBase()).rejects.toThrow()
      await insert()
      await insert()
      expect(await countTaskLogs(db)).toBe(9)
    })
    it('exposes safe structured summaries for every outcome, persists nominal target dates across clocks/time zones, and keeps bad details from breaking the list', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, clock, listLogs, getDetail } = harness

      // 自动 expiry_scan 的所有受限原因都必须显式记录，不能只是裸 skipped。
      const skipReasons = [
        'disabled',
        'too_late',
        'already_reminded',
        'no_due_domains',
        'no_enabled_channels',
      ] as const
      const skipIds: Array<[number, (typeof skipReasons)[number]]> = []
      for (const [index, reason_code] of skipReasons.entries()) {
        const startedAt = minutesAgo(30 - index)
        const id = await startOk(db, startedAt, autoInput())
        await finishOk(db, startedAt, id, {
          task_type: 'notification_tick',
          result: 'skipped',
          steps: [{ name: 'expiry_scan', result: 'skipped', reason_code }],
        })
        skipIds.push([id, reason_code])
      }

      // 跨午夜后写入前一天的名义日期；后续时钟或时区变化都不能重算它。
      const crossMidnightStart = '2026-12-25T00:10:00.000Z'
      const tickId = await startOk(db, crossMidnightStart, autoInput())
      await finishOk(db, crossMidnightStart, tickId, {
        task_type: 'notification_tick',
        result: 'partial',
        target_local_date: '2026-12-24',
        steps: [
          {
            name: 'expiry_scan',
            result: 'success',
            stats: { domain_count: 3, inserted: 2 },
          },
          { name: 'release_stuck', result: 'success', stats: { released: 1 } },
          {
            name: 'dispatch',
            result: 'partial',
            stats: { sent: 2, failed: 1, retried: 1, expired: 0, skipped: 1 },
          },
        ],
      })

      const manualStart = async (
        requestId: string,
        taskType: 'manual_notification_test' | 'manual_domain_expiry_reminder',
        startedAt = minutesAgo(20),
      ) =>
        startOk(
          db,
          startedAt,
          manualTestInput(requestId, {
            task_type: taskType,
            trigger_source: 'manual',
            runtime: 'node',
          }),
        )

      const reminderSuccessId = await manualStart(
        'request-summary-001',
        'manual_domain_expiry_reminder',
      )
      await finishOk(db, minutesAgo(20), reminderSuccessId, {
        task_type: 'manual_domain_expiry_reminder',
        result: 'success',
        target_local_date: '2026-12-24',
        domain_count: 4,
        channels: [
          { channel_id: 1, type: 'webhook', status: 'sent' },
          { channel_id: 2, type: 'telegram', status: 'sent' },
        ],
      })
      const reminderNoDataId = await manualStart(
        'request-summary-002',
        'manual_domain_expiry_reminder',
      )
      await finishOk(db, minutesAgo(20), reminderNoDataId, {
        task_type: 'manual_domain_expiry_reminder',
        result: 'no_work',
        reason_code: 'no_due_domains',
        target_local_date: '2026-12-24',
        domain_count: 0,
      })
      const reminderNoChannelsId = await manualStart(
        'request-summary-003',
        'manual_domain_expiry_reminder',
      )
      await finishOk(db, minutesAgo(20), reminderNoChannelsId, {
        task_type: 'manual_domain_expiry_reminder',
        result: 'skipped',
        reason_code: 'no_enabled_channels',
        target_local_date: '2026-12-24',
        domain_count: 3,
      })
      const reminderDisabledId = await manualStart(
        'request-summary-004',
        'manual_domain_expiry_reminder',
      )
      await finishOk(db, minutesAgo(20), reminderDisabledId, {
        task_type: 'manual_domain_expiry_reminder',
        result: 'skipped',
        reason_code: 'disabled',
      })
      const testSuccessId = await manualStart('request-summary-005', 'manual_notification_test')
      await finishOk(db, minutesAgo(20), testSuccessId, {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [{ channel_id: 5, type: 'feishu', status: 'sent' }],
      })
      const testPartialId = await manualStart('request-summary-006', 'manual_notification_test')
      await finishOk(db, minutesAgo(20), testPartialId, {
        task_type: 'manual_notification_test',
        result: 'partial',
        channels: [
          { channel_id: 5, type: 'feishu', status: 'sent' },
          {
            channel_id: 6,
            type: 'dingtalk',
            status: 'failed',
            error_code: 'http_error',
          },
        ],
      })

      const cleanupPartialId = await startOk(db, minutesAgo(20), {
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'worker',
      })
      await finishOk(db, minutesAgo(20), cleanupPartialId, {
        task_type: 'cleanup',
        result: 'partial',
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'partial',
            stats: { deleted: 500, batches: 1, complete: false },
          },
        ],
      })
      const cleanupZeroId = await startOk(db, minutesAgo(20), {
        task_type: 'cleanup',
        trigger_source: 'startup',
        runtime: 'worker',
      })
      await finishOk(db, minutesAgo(20), cleanupZeroId, {
        task_type: 'cleanup',
        result: 'success',
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'success',
            stats: { deleted: 0, batches: 1, complete: true },
          },
        ],
      })
      const cleanupFailedId = await startOk(db, minutesAgo(20), {
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'worker',
      })
      await finishOk(db, minutesAgo(20), cleanupFailedId, {
        task_type: 'cleanup',
        result: 'failed',
        error_code: 'storage_error',
        steps: [
          {
            name: 'operation_log_cleanup',
            result: 'failed',
            error_code: 'storage_error',
          },
        ],
      })

      const list = await listLogs({ range: '30d', pageSize: 100 })
      const byId = new Map(list.logs.map((log) => [log.id, log]))
      for (const [id, reason_code] of skipIds) {
        expect(byId.get(id)).toMatchObject({
          result: 'skipped',
          summary: { reason_code },
        })
      }
      expect(byId.get(tickId)?.summary).toEqual({
        reason_code: null,
        target_local_date: '2026-12-24',
        domain_count: 3,
        inserted: 2,
        released: 1,
        exhausted: null,
        sent: 2,
        failed: 1,
        retried: 1,
        expired: 0,
        skipped: 1,
        processing_errors: null,
        deleted: null,
        batches: null,
        complete: null,
      })
      expect(byId.get(reminderSuccessId)?.summary).toMatchObject({
        target_local_date: '2026-12-24',
        domain_count: 4,
        sent: 2,
        failed: 0,
      })
      expect(byId.get(reminderNoDataId)?.summary).toMatchObject({
        reason_code: 'no_due_domains',
        target_local_date: '2026-12-24',
        domain_count: 0,
        sent: null,
        failed: null,
      })
      expect(byId.get(reminderNoChannelsId)?.summary).toMatchObject({
        reason_code: 'no_enabled_channels',
        target_local_date: '2026-12-24',
        domain_count: 3,
      })
      expect(byId.get(reminderDisabledId)?.summary).toMatchObject({
        reason_code: 'disabled',
        target_local_date: null,
        domain_count: null,
      })
      expect(byId.get(testSuccessId)?.summary).toMatchObject({
        target_local_date: null,
        domain_count: null,
        sent: 1,
        failed: 0,
      })
      expect(byId.get(testPartialId)).toMatchObject({
        result: 'partial',
        error_code: null,
        summary: { target_local_date: null, domain_count: null, sent: 1, failed: 1 },
      })
      expect(byId.get(cleanupPartialId)).toMatchObject({
        result: 'partial',
        error_code: null,
        summary: { deleted: 500, batches: 1, complete: false },
      })
      expect(byId.get(cleanupZeroId)?.summary).toMatchObject({
        deleted: 0,
        batches: 1,
        complete: true,
      })
      expect(byId.get(cleanupFailedId)).toMatchObject({
        result: 'failed',
        error_code: 'storage_error',
      })

      // 列表只带结构化摘要，不带步骤 / 渠道明细或原始 JSON 字符串。
      const listText = JSON.stringify(list)
      expect(listText).not.toContain('"channels"')
      expect(listText).not.toContain('"steps"')
      expect(listText).not.toContain('request-summary-')

      // 详情查回持久化的前一日名义日期；时钟推进并切换系统时区后仍不重算。
      const tickDetailResponse = await getDetail(tickId)
      expect(tickDetailResponse.status).toBe(200)
      const tickDetail = (await tickDetailResponse.json()) as TaskLogDetailDto
      expect(tickDetail.summary?.target_local_date).toBe('2026-12-24')
      expect(tickDetail.steps).toEqual([
        {
          name: 'expiry_scan',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { domain_count: 3, inserted: 2 },
        },
        {
          name: 'release_stuck',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { released: 1 },
        },
        {
          name: 'dispatch',
          result: 'partial',
          error_code: null,
          reason_code: null,
          stats: { sent: 2, failed: 1, retried: 1, expired: 0, skipped: 1 },
        },
      ])
      const reminderDetail = (await (await getDetail(reminderSuccessId)).json()) as TaskLogDetailDto
      expect(reminderDetail.summary?.target_local_date).toBe('2026-12-24')
      expect(reminderDetail.channels).toHaveLength(2)
      const partialDetail = (await (await getDetail(testPartialId)).json()) as TaskLogDetailDto
      expect(partialDetail).toMatchObject({
        result: 'partial',
        error_code: null,
        summary: { sent: 1, failed: 1 },
        channels: [
          { channel_id: 5, type: 'feishu', status: 'sent', error_code: null },
          { channel_id: 6, type: 'dingtalk', status: 'failed', error_code: 'http_error' },
        ],
      })

      clock.setMs(NOW_MS + 60 * 1000)
      const laterTick = (await (await getDetail(tickId)).json()) as TaskLogDetailDto
      expect(laterTick.summary?.target_local_date).toBe('2026-12-24')
      const timeZoneSecret = 'SECRET_TIMEZONE_SHIFT_TOKEN'
      await db.run('UPDATE app_settings SET value = ? WHERE key = ?', [
        JSON.stringify('America/New_York'),
        'system.timezone',
      ])
      expect(JSON.stringify(laterTick)).not.toContain(timeZoneSecret)
      const afterZoneShift = (await (await getDetail(tickId)).json()) as TaskLogDetailDto
      expect(afterZoneShift.summary?.target_local_date).toBe('2026-12-24')

      // 详情 JSON 损坏只让该条详情返回结构化 500 storage_error，列表仍完整可读且不泄露原值。
      const corruptSecret = 'SECRET_CORRUPT_CHANNEL_TOKEN'
      await db.run('UPDATE task_log SET channels = ? WHERE id = ?', [
        JSON.stringify([{ channel_id: 5, type: 'feishu', status: 'sent', url: corruptSecret }]),
        testSuccessId,
      ])
      const stillReadableList = await listLogs({ range: '30d', pageSize: 100 })
      expect(stillReadableList.logs.map((log) => log.id)).toContain(testSuccessId)
      expect(JSON.stringify(stillReadableList)).not.toContain(corruptSecret)
      const brokenDetail = await getDetail(testSuccessId)
      expect(brokenDetail.status).toBe(500)
      const brokenText = await brokenDetail.text()
      expect(JSON.parse(brokenText)).toEqual({ error: 'storage_error' })
      expect(brokenText).not.toContain(corruptSecret)
      expect((await getDetail(testPartialId)).status).toBe(200)

      // 摘要列本身损坏时列表 / 详情都返回结构化 500 storage_error，不返回原始内容。
      const summaryCorruptSecret = 'SECRET_CORRUPT_SUMMARY_TOKEN'
      await db.run('UPDATE task_log SET summary = ? WHERE id = ?', [
        JSON.stringify({ reason_code: summaryCorruptSecret }),
        cleanupZeroId,
      ])
      const brokenListResponse = await harness.requestLogs({ range: '30d' })
      expect(brokenListResponse.status).toBe(500)
      const brokenListText = await brokenListResponse.text()
      expect(JSON.parse(brokenListText)).toEqual({ error: 'storage_error' })
      expect(brokenListText).not.toContain(summaryCorruptSecret)
      const summaryBrokenDetail = await getDetail(cleanupZeroId)
      expect(summaryBrokenDetail.status).toBe(500)
      expect(await summaryBrokenDetail.json()).toEqual({ error: 'storage_error' })
    }, 30_000)

    it('applies the 30-day window to request_id lookup and duplicate responses while placeholders keep blocking and cross-type conflicts never leak details', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, listLogs } = harness

      const boundaryRequest = 'request-window-boundary'
      const oldRequest = 'request-window-old'
      const futureRequest = 'request-window-future'
      const sameTypeBoundaryId = await startOk(db, daysAgo(30), manualTestInput(boundaryRequest))
      const oldId = await startOk(db, daysAgo(30, 1), manualTestInput(oldRequest))
      const futureId = await startOk(db, at(1), manualTestInput(futureRequest))
      const beforeBoundaryCount = await countTaskLogs(db)
      const serviceNow = createTaskLogService(db, { now: () => new Date(NOW_MS) })

      // 恰 30 天可查；严格早于截止或未来均不返回记录。
      const boundaryLookup = await serviceNow.lookupByRequestId(boundaryRequest)
      expect(boundaryLookup).toEqual({
        ok: true,
        value: expect.objectContaining({
          id: sameTypeBoundaryId,
          task_type: 'manual_notification_test',
        }),
      })
      expect(await serviceNow.lookupByRequestId(oldRequest)).toEqual({ ok: true, value: null })
      expect(await serviceNow.lookupByRequestId(futureRequest)).toEqual({ ok: true, value: null })
      // 时钟前进 1ms 后原边界记录也超出窗口，不再返回。
      expect(
        await createTaskLogService(db, {
          now: () => new Date(NOW_MS + 1),
        }).lookupByRequestId(boundaryRequest),
      ).toEqual({ ok: true, value: null })

      // 即使查不回记录，唯一占位仍阻止重发；冲突响应不返回窗口外 / 未来记录。
      for (const [requestId, taskType] of [
        [oldRequest, 'manual_notification_test'],
        [futureRequest, 'manual_notification_test'],
      ] as const) {
        const duplicate = await startVia(
          db,
          NOW,
          manualTestInput(requestId, { task_type: taskType }),
        )
        expect(duplicate).toEqual({
          ok: false,
          error: 'duplicate_request',
          existing: null,
        })
      }
      expect(
        await createTaskLogService(db, { now: () => new Date(NOW_MS + 1) }).start(
          manualTestInput(boundaryRequest),
        ),
      ).toEqual({ ok: false, error: 'duplicate_request', existing: null })
      expect(await countTaskLogs(db)).toBe(beforeBoundaryCount)

      // 同 request_id 跨任务类型全局幂等：冲突既不算本次成功，也绝不能返回另一类型详情。
      const originalRequest = 'request-cross-type-001'
      const originalId = await startOk(db, minutesAgo(10), manualTestInput(originalRequest))
      const crossTypeFinish = await finishOk(db, minutesAgo(9), originalId, {
        task_type: 'manual_notification_test',
        result: 'success',
        channels: [{ channel_id: 1, type: 'webhook', status: 'sent' }],
      })
      expect(crossTypeFinish).toBeUndefined()
      const crossTypeAttempt = await startVia(
        db,
        minutesAgo(8),
        manualTestInput(originalRequest, {
          task_type: 'manual_domain_expiry_reminder',
          trigger_source: 'manual',
        }),
      )
      expect(crossTypeAttempt).toEqual({
        ok: false,
        error: 'duplicate_request',
        existing: null,
      })
      const originalAgain = await startVia(db, minutesAgo(7), manualTestInput(originalRequest))
      expect(originalAgain).toEqual({
        ok: false,
        error: 'duplicate_request',
        existing: expect.objectContaining({
          id: originalId,
          task_type: 'manual_notification_test',
        }),
      })
      const crossRows = await db.all<{ id: number; task_type: string }>(
        'SELECT id, task_type FROM task_log WHERE request_id = ?',
        [originalRequest],
      )
      expect(crossRows).toEqual([{ id: originalId, task_type: 'manual_notification_test' }])
      expect(await countTaskLogs(db)).toBe(beforeBoundaryCount + 1)

      // 各类冲突均只留下原占位行，未新增记录。
      const lookups = await createTaskLogService(db, {
        now: () => new Date(NOW_MS),
      }).lookupByRequestId(originalRequest)
      expect(lookups).toEqual({
        ok: true,
        value: expect.objectContaining({ id: originalId, task_type: 'manual_notification_test' }),
      })
      const inWindowIds = (await listLogs({ range: '30d', pageSize: 100 })).logs.map(
        (log) => log.id,
      )
      expect(inWindowIds).toEqual(expect.arrayContaining([sameTypeBoundaryId, originalId]))
      expect(inWindowIds).not.toContain(oldId)
      expect(inWindowIds).not.toContain(futureId)
    }, 30_000)

    it('returns fixed sanitized storage_error for repository / clock / corrupted read failures, and never echoes rejected keys or values', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const { db, cookie, getDetail, requestLogs } = harness
      const service = createTaskLogService(db, { now: () => new Date(NOW_MS) })
      const consoleWarn = vi.mocked(console.warn)

      const validId = await startOk(db, NOW, autoInput())
      await finishOk(db, NOW, validId, {
        task_type: 'notification_tick',
        result: 'success',
        steps: DEFAULT_TICK_STEPS,
      })

      // 校验失败：响应 / 错误明细 / 固定告警都不回显任意未识别键名或测试值（含嵌套字段）。
      const keyName = 'SECRET_UNKNOWN_KEY_NAME'
      const testValue = 'SECRET_UNKNOWN_TEST_VALUE'
      const invalidStart = await service.start({
        ...autoInput(),
        [keyName]: testValue,
      })
      expect(invalidStart.ok).toBe(false)
      if (!invalidStart.ok && invalidStart.error === 'invalid_input') {
        expect(invalidStart.issues.length).toBeGreaterThan(0)
        for (const issue of invalidStart.issues) {
          expect(issue.path).not.toContain(keyName)
          expect(issue.message).not.toContain(keyName)
          expect(issue.message).not.toContain(testValue)
        }
      } else {
        throw new Error('expected invalid_input')
      }
      expect(JSON.stringify(invalidStart)).not.toContain(keyName)
      expect(JSON.stringify(invalidStart)).not.toContain(testValue)

      const badValueStart = await service.start({
        ...autoInput({ runtime: testValue }),
      })
      expect(badValueStart.ok).toBe(false)
      expect(JSON.stringify(badValueStart)).not.toContain(testValue)
      expect(JSON.stringify(badValueStart)).not.toContain(keyName)

      const invalidFinishKey = 'SECRET_NESTED_KEY_NAME'
      const invalidFinish = await service.finish(validId, {
        task_type: 'notification_tick',
        result: 'success',
        steps: [
          {
            name: 'expiry_scan',
            result: 'success',
            [invalidFinishKey]: testValue,
          },
        ],
      })
      expect(invalidFinish.ok).toBe(false)
      expect(JSON.stringify(invalidFinish)).not.toContain(invalidFinishKey)
      expect(JSON.stringify(invalidFinish)).not.toContain(testValue)

      const invalidRequestId = `${testValue}!`
      const invalidLookup = await service.lookupByRequestId(invalidRequestId)
      expect(invalidLookup.ok).toBe(false)
      expect(JSON.stringify(invalidLookup)).not.toContain(invalidRequestId)

      consoleWarn.mockClear()
      expect(await service.startBestEffort({ ...autoInput(), [keyName]: testValue })).toBeNull()
      expect(await service.finishBestEffort(validId, { [keyName]: testValue })).toBe(false)
      expect(consoleWarn).toHaveBeenCalledWith(TASK_LOG_START_FAILURE_WARNING)
      expect(consoleWarn).toHaveBeenCalledWith(TASK_LOG_FINISH_FAILURE_WARNING)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(keyName)
      expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(testValue)

      const badQueryResponse = await requestLogs({ range: testValue })
      expect(badQueryResponse.status).toBe(400)
      const badQueryText = await badQueryResponse.text()
      expect(JSON.parse(badQueryText)).toMatchObject({
        error: 'invalid_input',
        details: [expect.objectContaining({ path: 'range' })],
      })
      expect(badQueryText).not.toContain(testValue)
      expect(badQueryText).not.toContain(keyName)

      // 非法时钟：list / get 都返回结构化 storage_error，不能误判为时区错误或抛原始异常。
      for (const brokenNow of [
        () => new Date(Number.NaN),
        () => {
          throw new Error('SECRET_CLOCK_TOKEN')
        },
      ]) {
        const brokenClockService = createTaskLogService(db, { now: brokenNow })
        expect(await brokenClockService.list({})).toEqual({
          ok: false,
          error: 'storage_error',
        })
        expect(await brokenClockService.get(String(validId))).toEqual({
          ok: false,
          error: 'storage_error',
        })
        expect(JSON.stringify(await brokenClockService.list({ range: 'today' }))).not.toContain(
          'SECRET_CLOCK_TOKEN',
        )
      }

      // 仓储读取异常：列表 / 详情都固定 storage_error 500，不泄露原始异常，也不误判时区。
      const storageSecret = 'SECRET_TASK_LOG_REPOSITORY_TOKEN'
      const failingDb: Database = {
        run(sql, parameters) {
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (sql.includes('FROM task_log')) {
            return Promise.reject(new Error(storageSecret))
          }
          return db.all<T>(sql, parameters)
        },
      }
      const failingApp = createApp({
        db: failingDb,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW_MS),
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
      })
      for (const path of [
        '/api/task-logs',
        '/api/task-logs?range=7d',
        '/api/task-logs?range=30d',
        '/api/task-logs?range=today',
      ]) {
        const response = await failingApp.request(path, { headers: { cookie } })
        expect(response.status).toBe(500)
        const text = await response.text()
        expect(JSON.parse(text)).toEqual({ error: 'storage_error' })
        expect(text).not.toContain(storageSecret)
        expect(text).not.toContain('system_timezone')
      }
      const failingDetail = await failingApp.request(`/api/task-logs/${validId}`, {
        headers: { cookie },
      })
      expect(failingDetail.status).toBe(500)
      const failingDetailText = await failingDetail.text()
      expect(JSON.parse(failingDetailText)).toEqual({ error: 'storage_error' })
      expect(failingDetailText).not.toContain(storageSecret)

      // 有效记录仍可通过正常 app 读取，证明失败未写库。
      expect((await getDetail(validId)).status).toBe(200)
    }, 30_000)

    it('retains exact error paths for processing_errors and exhausted while redacting unknown stat keys and values', async () => {
      const harness = await createHarness(createFixture)
      fixture = harness.fixture
      const service = createTaskLogService(harness.db, { now: () => new Date(NOW_MS) })
      const validId = await startOk(harness.db, NOW, autoInput())

      const invalidCounts = await service.finish(validId, {
        task_type: 'notification_tick',
        result: 'partial',
        steps: [
          { name: 'release_stuck', result: 'no_work', stats: { released: 0, exhausted: -1 } },
          { name: 'dispatch', result: 'no_work', stats: { sent: 0, processing_errors: -1 } },
        ],
      })
      expect(invalidCounts.ok).toBe(false)
      if (!invalidCounts.ok && invalidCounts.error === 'invalid_input') {
        expect(invalidCounts.issues.map((issue) => issue.path)).toEqual(
          expect.arrayContaining(['steps.0.stats.exhausted', 'steps.1.stats.processing_errors']),
        )
        for (const issue of invalidCounts.issues) {
          expect(issue.message).not.toContain('-1')
        }
      } else {
        throw new Error('expected invalid_input')
      }

      const secretValue = 'SECRET_STATS_VALUE'
      const invalidKnownValue = await service.finish(validId, {
        task_type: 'notification_tick',
        result: 'partial',
        steps: [{ name: 'release_stuck', result: 'no_work', stats: { exhausted: secretValue } }],
      })
      expect(invalidKnownValue.ok).toBe(false)
      if (!invalidKnownValue.ok && invalidKnownValue.error === 'invalid_input') {
        expect(invalidKnownValue.issues.map((issue) => issue.path)).toContain(
          'steps.0.stats.exhausted',
        )
      } else {
        throw new Error('expected invalid_input')
      }
      expect(JSON.stringify(invalidKnownValue)).not.toContain(secretValue)

      const secretKey = 'SECRET_STATS_KEY'
      const invalidUnknown = await service.finish(validId, {
        task_type: 'notification_tick',
        result: 'partial',
        steps: [
          {
            name: 'dispatch',
            result: 'no_work',
            stats: { [secretKey]: secretValue, processing_errors: -1 },
          },
        ],
      })
      expect(invalidUnknown.ok).toBe(false)
      if (!invalidUnknown.ok && invalidUnknown.error === 'invalid_input') {
        expect(invalidUnknown.issues.map((issue) => issue.path)).toContain(
          'steps.0.stats.processing_errors',
        )
        for (const issue of invalidUnknown.issues) {
          expect(issue.path).not.toContain(secretKey)
          expect(issue.message).not.toContain(secretKey)
          expect(issue.message).not.toContain(secretValue)
        }
      } else {
        throw new Error('expected invalid_input')
      }
      const invalidUnknownText = JSON.stringify(invalidUnknown)
      expect(invalidUnknownText).not.toContain(secretKey)
      expect(invalidUnknownText).not.toContain(secretValue)
    }, 30_000)
  })
}
