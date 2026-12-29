import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database, SqlValue } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { NOTIFICATION_SETTINGS_KEY } from '@loom/contracts/notifications'
import type { TaskLogDetailDto, TaskLogListDto } from '@loom/contracts/task-logs'
import { createApp } from '../../src/app.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import { createTaskLogService } from '../../src/modules/task-logs/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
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
const DAY_MS = 24 * 60 * 60 * 1000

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

const seedAutoSuccess = async (db: Database, startedAt: string) => {
  const service = createTaskLogService(db, { now: () => new Date(startedAt) })
  const started = await service.start({
    task_type: 'notification_tick',
    trigger_source: 'schedule',
    runtime: 'worker',
  })
  if (!started.ok) throw new Error(`start failed: ${JSON.stringify(started)}`)
  const finished = await service.finish(started.id, {
    task_type: 'notification_tick',
    result: 'success',
    steps: [
      {
        name: 'expiry_scan',
        result: 'success',
        stats: { domain_count: 1, inserted: 0 },
      },
    ],
  })
  if (!finished.ok || !finished.updated)
    throw new Error(`finish failed: ${JSON.stringify(finished)}`)
  return started.id
}

const countTaskLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM task_log')
  return rows[0]?.count ?? 0
}

interface Harness {
  fixture: Fixture
  db: Database
  app: ReturnType<typeof createApp>
  cookie: string
  requestLogs: (
    cookie: string | undefined,
    params?: Record<string, string | number>,
  ) => Promise<Response>
  listLogs: (params?: Record<string, string | number>) => Promise<TaskLogListDto>
  getDetail: (id: number | string) => Promise<Response>
}

async function createHarness(
  createFixture: () => Promise<Fixture>,
  nowIso: string,
  timeZone: string,
): Promise<Harness> {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const now = () => new Date(nowIso)
  const app = createApp({
    db: fixture.db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now,
    operationLogCleanup: disabledCleanup,
    scheduleBackgroundTask: () => undefined,
  })
  const setup = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
    timeZone,
  })
  expect(setup.status).toBe(201)
  await clearOperationLogs(fixture.db)
  const initialCookie = cookieOf(setup)
  const requestLogs = async (
    cookie: string | undefined,
    params: Record<string, string | number> = {},
  ) => {
    const query = queryString(params)
    return app.request(`/api/task-logs${query ? `?${query}` : ''}`, {
      headers: cookie ? { cookie } : {},
    })
  }
  const listLogs = async (params: Record<string, string | number> = {}) => {
    const response = await requestLogs(initialCookie, params)
    expect(response.status).toBe(200)
    return (await response.json()) as TaskLogListDto
  }
  const getDetail = async (id: number | string) =>
    app.request(`/api/task-logs/${encodeURIComponent(String(id))}`, {
      headers: { cookie: initialCookie },
    })
  return {
    fixture,
    db: fixture.db,
    app,
    cookie: initialCookie,
    requestLogs,
    listLogs,
    getDetail,
  }
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`task log time windows on ${name}`, () => {
    let fixture: Fixture | undefined

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('computes today from the server system time zone with exact local midnight boundaries and a stable snapshot across pages, ignoring client tzOffset', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const dayStart = '2026-12-24T16:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'Asia/Shanghai')
      fixture = harness.fixture
      const { db, cookie, requestLogs, listLogs, getDetail } = harness

      const beforeMidnight = await seedAutoSuccess(db, '2026-12-24T15:59:59.999Z')
      const atMidnight = await seedAutoSuccess(db, dayStart)
      const afterMidnight = await seedAutoSuccess(db, '2026-12-24T16:00:00.001Z')
      const weekAgo = await seedAutoSuccess(db, '2026-12-18T12:00:00.000Z')
      const current = await seedAutoSuccess(db, now)

      const today = await listLogs({ range: 'today' })
      expect(today).toEqual({
        logs: [
          expect.objectContaining({ id: current, started_at: now }),
          expect.objectContaining({ id: afterMidnight, started_at: '2026-12-24T16:00:00.001Z' }),
          expect.objectContaining({ id: atMidnight, started_at: dayStart }),
        ],
        total: 3,
        page: 1,
        pageSize: 20,
        range: 'today',
        from: dayStart,
        to: now,
        today: {
          timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
          localDate: '2026-12-25',
        },
      })
      expect(today.logs.map((log) => log.id)).not.toContain(beforeMidnight)
      expect(today.logs.map((log) => log.id)).not.toContain(weekAgo)

      // 分页每页使用同一 from/to 与 today 快照，绝不按固定 24 小时或客户端偏移重新切日。
      for (let page = 1; page <= 4; page += 1) {
        const response = await listLogs({ range: 'today', page, pageSize: 1 })
        expect(response).toMatchObject({
          total: 3,
          page,
          pageSize: 1,
          range: 'today',
          from: dayStart,
          to: now,
          today: { timeZone: { kind: 'iana', name: 'Asia/Shanghai' }, localDate: '2026-12-25' },
        })
        expect(response.logs.map((log) => log.id)).toEqual(
          [[current], [afterMidnight], [atMidnight], []][page - 1],
        )
      }

      // 客户端旧参数 tzOffset 仍按边界校验但被忽略；越界直接 400。
      const ignored = await listLogs({ range: 'today', tzOffset: '-480' })
      expect(ignored.from).toBe(dayStart)
      expect(ignored.today).toEqual(today.today)
      const ignoredPositive = await listLogs({ range: 'today', tzOffset: '480' })
      expect(ignoredPositive.from).toBe(dayStart)
      expect(ignoredPositive.today).toEqual(today.today)
      const invalidOffset = await requestLogs(cookie, { range: 'today', tzOffset: '841' })
      expect(invalidOffset.status).toBe(400)
      expect(await invalidOffset.json()).toMatchObject({
        error: 'invalid_input',
        details: [expect.objectContaining({ path: 'tzOffset' })],
      })

      // 滚动范围不依赖系统时区或当地午夜：精确过去 7×24 小时，含前一日本地记录，无 today 快照。
      const week = await listLogs({ range: '7d' })
      expect(week).toMatchObject({
        total: 5,
        range: '7d',
        from: new Date(Date.parse(now) - 7 * DAY_MS).toISOString(),
        to: now,
      })
      expect(week).not.toHaveProperty('today')
      expect(week.logs.map((log) => log.id)).toEqual([
        current,
        afterMidnight,
        atMidnight,
        beforeMidnight,
        weekAgo,
      ])

      // 详情读取同样不依赖 today 时区计算。
      const detail = (await (await getDetail(atMidnight)).json()) as TaskLogDetailDto
      expect(detail).toMatchObject({ id: atMidnight, started_at: dayStart, result: 'success' })
      expect(detail.summary).toMatchObject({
        target_local_date: null,
        domain_count: 1,
        inserted: 0,
      })
    }, 20_000)

    it('computes a DST spring-forward day start and legacy fixed-offset snapshots correctly', async () => {
      const dstNow = '2026-03-08T20:00:00.000Z'
      const dstStart = '2026-03-08T05:00:00.000Z'
      const dstHarness = await createHarness(createFixture, dstNow, 'America/New_York')
      fixture = dstHarness.fixture
      const { db: dstDb, listLogs: listDst } = dstHarness

      const before = await seedAutoSuccess(dstDb, '2026-03-08T04:59:59.999Z')
      const atStart = await seedAutoSuccess(dstDb, dstStart)
      const current = await seedAutoSuccess(dstDb, dstNow)
      const dstToday = await listDst({ range: 'today' })
      expect(dstToday).toMatchObject({
        total: 2,
        from: dstStart,
        to: dstNow,
        today: { timeZone: { kind: 'iana', name: 'America/New_York' }, localDate: '2026-03-08' },
      })
      expect(dstToday.logs.map((log) => log.id)).toEqual([current, atStart])
      expect(dstToday.logs.map((log) => log.id)).not.toContain(before)

      await fixture.close()
      fixture = undefined

      const fixedNow = '2026-12-25T12:00:00.000Z'
      const fixedHarness = await createHarness(createFixture, fixedNow, 'UTC')
      fixture = fixedHarness.fixture
      const { db: fixedDb, listLogs: listFixed } = fixedHarness
      await fixedDb.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])

      const cases = [
        { offsetMinutes: 0, from: '2026-12-25T00:00:00.000Z', localDate: '2026-12-25' },
        { offsetMinutes: 330, from: '2026-12-24T18:30:00.000Z', localDate: '2026-12-25' },
        { offsetMinutes: -300, from: '2026-12-25T05:00:00.000Z', localDate: '2026-12-25' },
        { offsetMinutes: 480, from: '2026-12-24T16:00:00.000Z', localDate: '2026-12-25' },
        { offsetMinutes: -720, from: '2026-12-25T12:00:00.000Z', localDate: '2026-12-25' },
      ]
      for (const testCase of cases) {
        await appSettings(fixedDb).set(
          NOTIFICATION_SETTINGS_KEY,
          JSON.stringify({ tzOffset: testCase.offsetMinutes }),
          fixedNow,
        )
        const response = await listFixed({ range: 'today' })
        expect(response.from, String(testCase.offsetMinutes)).toBe(testCase.from)
        expect(response.to, String(testCase.offsetMinutes)).toBe(fixedNow)
        expect(response.today, String(testCase.offsetMinutes)).toEqual({
          timeZone: { kind: 'fixed-offset', offsetMinutes: testCase.offsetMinutes },
          localDate: testCase.localDate,
        })
        expect(response.logs, String(testCase.offsetMinutes)).toEqual([])
      }
    }, 20_000)

    it('reports sanitized timezone errors only for today while rolling queries, detail reads and storage remain unaffected and readonly', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'Asia/Shanghai')
      fixture = harness.fixture
      const { db, app, cookie, requestLogs, listLogs, getDetail } = harness

      const oldId = await seedAutoSuccess(db, new Date(Date.parse(now) - 31 * DAY_MS).toISOString())
      const recentId = await seedAutoSuccess(db, now)
      expect(await countTaskLogs(db)).toBe(2)
      expect(oldId).not.toBe(recentId)

      await db.run('UPDATE app_settings SET value = ? WHERE key = ?', [
        JSON.stringify('Mars/Olympus_Mons-Red-Secret'),
        SYSTEM_TIME_ZONE_KEY,
      ])

      const corruptedToday = await requestLogs(cookie, { range: 'today' })
      expect(corruptedToday.status).toBe(500)
      const corruptedBody = await corruptedToday.text()
      expect(JSON.parse(corruptedBody)).toEqual({ error: 'system_timezone_corrupted' })
      expect(corruptedBody).not.toContain('Olympus_Mons')
      expect(corruptedBody).not.toContain('SQLITE')

      // 未认证请求先被认证中间件拒绝，不进入时区读取。
      const unauthorized = await app.request('/api/task-logs?range=today')
      expect(unauthorized.status).toBe(401)
      expect(await unauthorized.json()).toEqual({ error: 'unauthorized' })

      // 滚动窗口不读取系统时区、不输出告警，也不触发任何任务日志写入或清理。
      vi.mocked(console.warn).mockClear()
      for (const range of ['7d', '14d', '30d'] as const) {
        const rolling = await listLogs({ range })
        expect(rolling.range).toBe(range)
        expect(rolling).not.toHaveProperty('today')
        expect(rolling.total).toBe(1)
        expect(rolling.logs[0]?.id).toBe(recentId)
      }
      expect(console.warn).not.toHaveBeenCalled()
      const detailResponse = await getDetail(recentId)
      expect(detailResponse.status).toBe(200)
      expect(((await detailResponse.json()) as TaskLogDetailDto).id).toBe(recentId)
      expect(await countTaskLogs(db)).toBe(2)

      // 旧通知设置中的偏移损坏同样结构化返回，不回退客户端偏移。
      await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
      await appSettings(db).set(NOTIFICATION_SETTINGS_KEY, JSON.stringify({ tzOffset: 999 }), now)
      const corruptedLegacy = await requestLogs(cookie, { range: 'today' })
      expect(corruptedLegacy.status).toBe(500)
      expect(await corruptedLegacy.json()).toEqual({ error: 'system_timezone_corrupted' })

      // 读取生效时区的存储异常：只影响 today，返回脱敏结构化错误；滚动与详情仍可用。
      await db.run('UPDATE app_settings SET value = ? WHERE key = ?', [
        JSON.stringify('Asia/Shanghai'),
        SYSTEM_TIME_ZONE_KEY,
      ])
      const storageSecret = 'SECRET_TIMEZONE_STORAGE_ERROR_TOKEN'
      const failingDb: Database = {
        run(sql, parameters) {
          return db.run(sql, parameters)
        },
        all<T>(sql: string, parameters?: SqlValue[]) {
          if (sql.includes('FROM app_settings') && parameters?.[0] === SYSTEM_TIME_ZONE_KEY) {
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
        now: () => new Date(now),
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
      })
      const unavailableToday = await failingApp.request('/api/task-logs?range=today', {
        headers: { cookie },
      })
      expect(unavailableToday.status).toBe(500)
      const unavailableBody = await unavailableToday.text()
      expect(JSON.parse(unavailableBody)).toEqual({ error: 'system_timezone_unavailable' })
      expect(unavailableBody).not.toContain(storageSecret)
      const rollingThroughFailure = await failingApp.request('/api/task-logs?range=7d', {
        headers: { cookie },
      })
      expect(rollingThroughFailure.status).toBe(200)
      const rollingBody = (await rollingThroughFailure.json()) as TaskLogListDto
      expect(rollingBody.total).toBe(1)
      expect(rollingBody.logs[0]?.id).toBe(recentId)
      const detailThroughFailure = await failingApp.request(`/api/task-logs/${recentId}`, {
        headers: { cookie },
      })
      expect(detailThroughFailure.status).toBe(200)
      expect(await countTaskLogs(db)).toBe(2)
    }, 20_000)
  })
}
