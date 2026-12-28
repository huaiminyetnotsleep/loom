import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { NOTIFICATION_SETTINGS_KEY } from '@loom/contracts/notifications'
import {
  OPERATION_LOG_DAY_MS,
  type OperationLogDetailDto,
  type OperationLogListDto,
} from '@loom/contracts/operation-logs'
import { createApp } from '../../src/app.js'
import {
  createOperationLogCleanup,
  createOperationLogService,
  OPERATION_LOG_RECORD_FAILURE_WARNING,
  type OperationLogCleanupController,
} from '../../src/modules/operation-logs/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import {
  applyFixtureMigrations,
  clearOperationLogs,
  cookieOf,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const PASSWORD = 'test-password-123'
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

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

const domainUpdateEvent = (id: number, name: string, overrides: Record<string, unknown> = {}) => ({
  module: 'domains',
  action: 'update',
  result: 'success',
  object_id: id,
  object_name: name,
  changed_fields: ['name'],
  ...overrides,
})

const recordAt = (db: Database, occurredAt: string, event: unknown) =>
  createOperationLogService(db, { now: () => new Date(occurredAt) }).record(event)

const recordOk = async (db: Database, occurredAt: string, event: unknown) => {
  expect(await recordAt(db, occurredAt, event)).toBe(true)
}

interface Harness {
  fixture: Fixture
  db: Database
  app: ReturnType<typeof createApp>
  cookie: string
  clock: {
    now: () => Date
    set: (iso: string) => void
  }
  requestLogs: (params?: Record<string, string | number>) => Promise<Response>
  listLogs: (params?: Record<string, string | number>) => Promise<OperationLogListDto>
  getDetail: (id: number) => Promise<Response>
  setTimeZone: (timeZone: string) => Promise<void>
  relogin: () => Promise<void>
  countLogs: () => Promise<number>
}

async function createHarness(
  createFixture: () => Promise<Fixture>,
  initialNowIso: string,
  timeZone = 'UTC',
): Promise<Harness> {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  let currentMs = Date.parse(initialNowIso)
  const clock = {
    now: () => new Date(currentMs),
    set(iso: string) {
      currentMs = Date.parse(iso)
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
    timeZone,
  })
  expect(setup.status).toBe(201)
  await clearOperationLogs(fixture.db)
  let cookie = cookieOf(setup)
  const activeApp = app
  const requestLogs = async (params: Record<string, string | number> = {}) => {
    const query = queryString(params)
    return app.request(`/api/operation-logs${query ? `?${query}` : ''}`, {
      headers: { cookie },
    })
  }
  const listLogs = async (params: Record<string, string | number> = {}) => {
    const response = await requestLogs(params)
    expect(response.status).toBe(200)
    return (await response.json()) as OperationLogListDto
  }
  const getDetail = async (id: number) =>
    app.request(`/api/operation-logs/${id}`, { headers: { cookie } })
  const setTimeZone = async (next: string) => {
    const response = await send(
      activeApp,
      '/api/system-settings',
      { method: 'PUT', body: { timeZone: next } },
      cookie,
    )
    expect(response.status).toBe(200)
  }
  const relogin = async () => {
    const response = await post(activeApp, '/api/auth/login', { password: PASSWORD })
    expect(response.status).toBe(200)
    cookie = cookieOf(response)
    await clearOperationLogs(fixture.db)
  }
  const countLogs = async () => {
    const rows = await fixture.db.all<{ count: number }>(
      'SELECT COUNT(*) AS count FROM operation_log',
    )
    return rows[0]?.count ?? 0
  }
  return {
    fixture,
    db: fixture.db,
    app,
    cookie,
    clock,
    requestLogs,
    listLogs,
    getDetail,
    setTimeZone,
    relogin,
    countLogs,
  }
}

async function setLegacyOffset(db: Database, offsetMinutes: number, nowIso: string) {
  await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
  await appSettings(db).set(
    NOTIFICATION_SETTINGS_KEY,
    JSON.stringify({ tzOffset: offsetMinutes }),
    nowIso,
  )
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`${name} operation log system time zone`, () => {
    let fixture: Fixture | undefined

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('computes today in Asia/Shanghai with exact midnight boundaries and ignores client offsets', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'Asia/Shanghai')
      fixture = harness.fixture
      const { db, app, listLogs, requestLogs } = harness

      await recordOk(db, '2026-12-24T15:59:59.999Z', domainUpdateEvent(1, 'before.example'))
      await recordOk(db, '2026-12-24T16:00:00.000Z', domainUpdateEvent(2, 'midnight.example'))
      await recordOk(db, '2026-12-25T03:00:00.000Z', domainUpdateEvent(3, 'later.example'))
      await recordOk(db, '2026-12-25T12:00:00.001Z', domainUpdateEvent(4, 'future.example'))

      const today = await listLogs({ range: 'today' })
      expect(today).toMatchObject({
        range: 'today',
        from: '2026-12-24T16:00:00.000Z',
        to: now,
        total: 2,
        page: 1,
        pageSize: 20,
        today: {
          timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
          localDate: '2026-12-25',
        },
      })
      expect(today.logs.map((log) => log.object_name)).toEqual([
        'later.example',
        'midnight.example',
      ])
      expect(today.logs.map((log) => log.occurred_at)).toEqual([
        '2026-12-25T03:00:00.000Z',
        '2026-12-24T16:00:00.000Z',
      ])

      // 旧客户端提供合法偏移仍可接收，但结果与系统时区完全一致，不受客户端偏移影响。
      for (const tzOffset of [-720, -300, 0, 480, 840, '0']) {
        const conflicted = await listLogs({ range: 'today', tzOffset })
        expect(conflicted).toEqual(today)
      }

      // 非法偏移保留原边界校验，返回结构化错误。
      for (const tzOffset of [900, -841, '480.5', 'abc']) {
        const response = await requestLogs({ range: 'today', tzOffset })
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }

      // 滚动窗口不读取系统时区也不带 today 快照。
      vi.mocked(console.warn).mockClear()
      for (const [range, days] of [
        ['7d', 7],
        ['14d', 14],
        ['30d', 30],
      ] as const) {
        const rolling = await listLogs({ range, tzOffset: -300 })
        expect(rolling.range).toBe(range)
        expect(rolling.from).toBe(
          new Date(Date.parse(now) - days * OPERATION_LOG_DAY_MS).toISOString(),
        )
        expect(rolling.to).toBe(now)
        expect(rolling).not.toHaveProperty('today')
      }
      expect(console.warn).not.toHaveBeenCalled()

      // 未认证访问仍由认证中间件拦截。
      const unauth = await app.request('/api/operation-logs?range=today')
      expect(unauth.status).toBe(401)
      expect(await unauth.json()).toEqual({ error: 'unauthorized' })
    })

    it('keeps UTC system zone on exact UTC midnight in both directions', async () => {
      const harness = await createHarness(createFixture, '2026-12-25T12:00:00.000Z', 'UTC')
      fixture = harness.fixture
      const { db, clock, listLogs } = harness

      await recordOk(db, '2026-12-24T23:59:59.999Z', domainUpdateEvent(1, 'before-utc.example'))
      await recordOk(db, '2026-12-25T00:00:00.000Z', domainUpdateEvent(2, 'utc-midnight.example'))
      await recordOk(db, '2026-12-25T12:00:00.000Z', domainUpdateEvent(3, 'now.example'))

      const afterMidnight = await listLogs({ range: 'today' })
      expect(afterMidnight.from).toBe('2026-12-25T00:00:00.000Z')
      expect(afterMidnight.to).toBe('2026-12-25T12:00:00.000Z')
      expect(afterMidnight.today).toEqual({
        timeZone: { kind: 'iana', name: 'UTC' },
        localDate: '2026-12-25',
      })
      expect(afterMidnight.logs.map((log) => log.object_name)).toEqual([
        'now.example',
        'utc-midnight.example',
      ])

      clock.set('2026-12-24T23:59:59.999Z')
      const beforeMidnight = await listLogs({ range: 'today' })
      expect(beforeMidnight.from).toBe('2026-12-24T00:00:00.000Z')
      expect(beforeMidnight.to).toBe('2026-12-24T23:59:59.999Z')
      expect(beforeMidnight.today).toEqual({
        timeZone: { kind: 'iana', name: 'UTC' },
        localDate: '2026-12-24',
      })
      expect(beforeMidnight.logs.map((log) => log.object_name)).toEqual(['before-utc.example'])

      clock.set('2026-12-25T00:00:00.000Z')
      const atMidnight = await listLogs({ range: 'today' })
      expect(atMidnight.from).toBe('2026-12-25T00:00:00.000Z')
      expect(atMidnight.to).toBe('2026-12-25T00:00:00.000Z')
      expect(atMidnight.today).toEqual({
        timeZone: { kind: 'iana', name: 'UTC' },
        localDate: '2026-12-25',
      })
      expect(atMidnight.logs.map((log) => log.object_name)).toEqual(['utc-midnight.example'])
    })

    it('supports negative and non-whole-hour IANA offsets', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'UTC')
      fixture = harness.fixture
      const { db, listLogs, setTimeZone } = harness

      const cases = [
        {
          timeZone: 'America/St_Johns',
          expectedTimeZone: 'America/St_Johns',
          localDate: '2026-12-25',
          start: '2026-12-25T03:30:00.000Z',
          before: '2026-12-25T03:29:59.999Z',
        },
        {
          timeZone: 'Asia/Kolkata',
          expectedTimeZone: 'Asia/Calcutta',
          localDate: '2026-12-25',
          start: '2026-12-24T18:30:00.000Z',
          before: '2026-12-24T18:29:59.999Z',
        },
        {
          timeZone: 'Asia/Kathmandu',
          expectedTimeZone: 'Asia/Katmandu',
          localDate: '2026-12-25',
          start: '2026-12-24T18:15:00.000Z',
          before: '2026-12-24T18:14:59.999Z',
        },
      ] as const

      for (const testCase of cases) {
        await clearOperationLogs(db)
        await setTimeZone(testCase.timeZone)
        await recordOk(db, testCase.before, domainUpdateEvent(1, 'before.example'))
        await recordOk(db, testCase.start, domainUpdateEvent(2, 'start.example'))
        await recordOk(db, now, domainUpdateEvent(3, 'now.example'))

        const today = await listLogs({ range: 'today' })
        expect(today.from, testCase.timeZone).toBe(testCase.start)
        expect(today.to, testCase.timeZone).toBe(now)
        expect(today.today, testCase.timeZone).toEqual({
          timeZone: { kind: 'iana', name: testCase.expectedTimeZone },
          localDate: testCase.localDate,
        })
        expect(
          today.logs.map((log) => log.object_name),
          testCase.timeZone,
        ).toEqual(['now.example', 'start.example'])
      }
    })

    it('supports legacy fixed offsets including zero and nonzero', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'UTC')
      fixture = harness.fixture
      const { db, listLogs } = harness

      const cases = [
        {
          offsetMinutes: 0,
          localDate: '2026-12-25',
          start: '2026-12-25T00:00:00.000Z',
          before: '2026-12-24T23:59:59.999Z',
        },
        {
          offsetMinutes: 330,
          localDate: '2026-12-25',
          start: '2026-12-24T18:30:00.000Z',
          before: '2026-12-24T18:29:59.999Z',
        },
        {
          offsetMinutes: -300,
          localDate: '2026-12-25',
          start: '2026-12-25T05:00:00.000Z',
          before: '2026-12-25T04:59:59.999Z',
        },
      ] as const

      for (const testCase of cases) {
        await clearOperationLogs(db)
        await setLegacyOffset(db, testCase.offsetMinutes, now)
        await recordOk(db, testCase.before, domainUpdateEvent(1, 'before.example'))
        await recordOk(db, testCase.start, domainUpdateEvent(2, 'start.example'))

        const today = await listLogs({ range: 'today' })
        expect(today.from, String(testCase.offsetMinutes)).toBe(testCase.start)
        expect(today.to, String(testCase.offsetMinutes)).toBe(now)
        expect(today.today, String(testCase.offsetMinutes)).toEqual({
          timeZone: { kind: 'fixed-offset', offsetMinutes: testCase.offsetMinutes },
          localDate: testCase.localDate,
        })
        expect(today.logs.map((log) => log.object_name)).toEqual(['start.example'])
      }
    })

    it('uses pre-transition DST offsets for New York spring and fall day starts and keeps repeated-hour logs distinct', async () => {
      const harness = await createHarness(
        createFixture,
        '2026-03-08T12:00:00.000Z',
        'America/New_York',
      )
      fixture = harness.fixture
      const { db, clock, listLogs } = harness

      await recordOk(db, '2026-03-08T04:59:59.999Z', domainUpdateEvent(1, 'spring-before.example'))
      await recordOk(db, '2026-03-08T05:00:00.000Z', domainUpdateEvent(2, 'spring-start.example'))
      await recordOk(
        db,
        '2026-03-08T07:00:00.000Z',
        domainUpdateEvent(3, 'spring-transition.example'),
      )
      await recordOk(db, '2026-03-08T12:00:00.000Z', domainUpdateEvent(4, 'spring-now.example'))

      const spring = await listLogs({ range: 'today' })
      expect(spring.from).toBe('2026-03-08T05:00:00.000Z')
      expect(spring.to).toBe('2026-03-08T12:00:00.000Z')
      expect(spring.today).toEqual({
        timeZone: { kind: 'iana', name: 'America/New_York' },
        localDate: '2026-03-08',
      })
      expect(spring.logs.map((log) => log.object_name)).toEqual([
        'spring-now.example',
        'spring-transition.example',
        'spring-start.example',
      ])

      await clearOperationLogs(db)
      clock.set('2026-11-01T12:00:00.000Z')
      await harness.relogin()
      await recordOk(db, '2026-11-01T03:59:59.999Z', domainUpdateEvent(10, 'fall-before.example'))
      await recordOk(db, '2026-11-01T04:00:00.000Z', domainUpdateEvent(11, 'fall-start.example'))
      await recordOk(
        db,
        '2026-11-01T05:30:00.000Z',
        domainUpdateEvent(12, 'fall-first-0130.example'),
      )
      await recordOk(
        db,
        '2026-11-01T06:30:00.000Z',
        domainUpdateEvent(13, 'fall-second-0130.example'),
      )
      await recordOk(db, '2026-11-01T07:00:00.000Z', domainUpdateEvent(14, 'fall-0200.example'))

      const fall = await listLogs({ range: 'today' })
      expect(fall.from).toBe('2026-11-01T04:00:00.000Z')
      expect(fall.to).toBe('2026-11-01T12:00:00.000Z')
      expect(fall.today).toEqual({
        timeZone: { kind: 'iana', name: 'America/New_York' },
        localDate: '2026-11-01',
      })
      expect(fall.logs.map((log) => log.object_name)).toEqual([
        'fall-0200.example',
        'fall-second-0130.example',
        'fall-first-0130.example',
        'fall-start.example',
      ])
      const repeated = fall.logs.filter((log) => log.object_name?.includes('0130'))
      expect(repeated.map((log) => log.occurred_at)).toEqual([
        '2026-11-01T06:30:00.000Z',
        '2026-11-01T05:30:00.000Z',
      ])
      expect(new Set(repeated.map((log) => log.id)).size).toBe(2)
      expect(new Set(repeated.map((log) => log.occurred_at)).size).toBe(2)
    })

    it('starts today at the true boundary for midnight gaps and overlaps', async () => {
      const harness = await createHarness(
        createFixture,
        '2018-11-04T12:00:00.000Z',
        'America/Sao_Paulo',
      )
      fixture = harness.fixture
      const { db, clock, listLogs, setTimeZone } = harness

      // 圣保罗 2018-11-04 00:00 跳时到 01:00（-03 → -02），当日第一个真实时刻是 03:00Z。
      await recordOk(db, '2018-11-04T02:59:59.999Z', domainUpdateEvent(1, 'gap-before.example'))
      await recordOk(db, '2018-11-04T03:00:00.000Z', domainUpdateEvent(2, 'gap-start.example'))
      await recordOk(db, '2018-11-04T03:30:00.000Z', domainUpdateEvent(3, 'gap-later.example'))

      const gap = await listLogs({ range: 'today' })
      expect(gap.from).toBe('2018-11-04T03:00:00.000Z')
      expect(gap.to).toBe('2018-11-04T12:00:00.000Z')
      expect(gap.today).toEqual({
        timeZone: { kind: 'iana', name: 'America/Sao_Paulo' },
        localDate: '2018-11-04',
      })
      expect(gap.logs.map((log) => log.object_name)).toEqual([
        'gap-later.example',
        'gap-start.example',
      ])

      // 哈瓦那 2024-11-03 00:00 回拨重复：取第一次出现的 00:00（04:00Z，-04），
      // 重复小时 00:00–01:00 的两条日志都落在今天且可按 occurred_at 区分。
      await clearOperationLogs(db)
      await setTimeZone('America/Havana')
      clock.set('2024-11-03T12:00:00.000Z')
      await harness.relogin()
      await recordOk(
        db,
        '2024-11-03T03:59:59.999Z',
        domainUpdateEvent(10, 'overlap-before.example'),
      )
      await recordOk(db, '2024-11-03T04:00:00.000Z', domainUpdateEvent(11, 'overlap-first.example'))
      await recordOk(
        db,
        '2024-11-03T05:00:00.000Z',
        domainUpdateEvent(12, 'overlap-second.example'),
      )
      await recordOk(db, '2024-11-03T06:30:00.000Z', domainUpdateEvent(13, 'overlap-after.example'))

      const overlap = await listLogs({ range: 'today' })
      expect(overlap.from).toBe('2024-11-03T04:00:00.000Z')
      expect(overlap.to).toBe('2024-11-03T12:00:00.000Z')
      expect(overlap.today).toEqual({
        timeZone: { kind: 'iana', name: 'America/Havana' },
        localDate: '2024-11-03',
      })
      expect(overlap.logs.map((log) => log.object_name)).toEqual([
        'overlap-after.example',
        'overlap-second.example',
        'overlap-first.example',
      ])
      const repeated = overlap.logs.filter((log) => log.object_name?.includes('overlap-'))
      expect(repeated.find((log) => log.object_name === 'overlap-first.example')?.occurred_at).toBe(
        '2024-11-03T04:00:00.000Z',
      )
      expect(
        repeated.find((log) => log.object_name === 'overlap-second.example')?.occurred_at,
      ).toBe('2024-11-03T05:00:00.000Z')
    })

    it('applies combined filters, search, totals and pagination within the same today window', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'Asia/Shanghai')
      fixture = harness.fixture
      const { db, listLogs } = harness

      await recordOk(db, '2026-12-24T15:59:59.999Z', domainUpdateEvent(1, 'example-yesterday.com'))
      await recordOk(db, '2026-12-24T16:00:00.000Z', domainUpdateEvent(2, 'example-one.com'))
      await recordOk(db, '2026-12-24T17:00:00.000Z', domainUpdateEvent(3, 'example-two.com'))
      await recordOk(db, '2026-12-24T18:00:00.000Z', {
        module: 'domains',
        action: 'update',
        result: 'failure',
        reason_code: 'invalid_input',
        object_id: 4,
        object_name: 'example-fail.com',
      })
      await recordOk(db, '2026-12-24T19:00:00.000Z', {
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: 9,
        object_name: 'example-site',
        changed_fields: ['name'],
      })

      const filters = {
        range: 'today',
        module: 'domains',
        result: 'success',
        q: 'example',
      } as const
      const first = await listLogs({ ...filters, pageSize: 1, page: 1 })
      expect(first).toMatchObject({
        from: '2026-12-24T16:00:00.000Z',
        to: now,
        total: 2,
        page: 1,
        pageSize: 1,
        today: {
          timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
          localDate: '2026-12-25',
        },
      })
      expect(first.logs.map((log) => log.object_name)).toEqual(['example-two.com'])

      const second = await listLogs({ ...filters, pageSize: 1, page: 2 })
      expect(second).toMatchObject({
        total: 2,
        page: 2,
        pageSize: 1,
        from: first.from,
        to: first.to,
      })
      expect(second.today).toEqual(first.today)
      expect(second.logs.map((log) => log.object_name)).toEqual(['example-one.com'])

      const beyond = await listLogs({ ...filters, pageSize: 1, page: 3 })
      expect(beyond).toMatchObject({ total: 2, page: 3, logs: [] })
      expect(beyond.today).toEqual(first.today)

      expect((await listLogs({ range: 'today', result: 'failure' })).total).toBe(1)
      expect((await listLogs({ range: 'today', module: 'sites' })).total).toBe(1)
      expect((await listLogs({ range: 'today', q: 'yesterday' })).total).toBe(0)
    })

    it('returns sanitized timezone errors only for today while rolling queries, detail, login, writes and cleanup keep working', async () => {
      const now = '2026-12-25T12:00:00.000Z'
      const harness = await createHarness(createFixture, now, 'Asia/Shanghai')
      fixture = harness.fixture
      const { db, app, cookie, clock, requestLogs, listLogs, getDetail, countLogs } = harness

      const oldOccurredAt = new Date(Date.parse(now) - 31 * OPERATION_LOG_DAY_MS).toISOString()
      await recordOk(db, oldOccurredAt, domainUpdateEvent(1, 'old.example'))
      await recordOk(db, now, domainUpdateEvent(2, 'recent.example'))
      const recentId = 2

      await db.run('UPDATE app_settings SET value = ? WHERE key = ?', [
        JSON.stringify('Mars/Olympus_Mons-Red-Secret'),
        SYSTEM_TIME_ZONE_KEY,
      ])

      const corruptedToday = await requestLogs({ range: 'today' })
      expect(corruptedToday.status).toBe(500)
      const corruptedBody = await corruptedToday.text()
      expect(JSON.parse(corruptedBody)).toEqual({ error: 'system_timezone_corrupted' })
      expect(corruptedBody).not.toContain('Olympus_Mons')
      expect(corruptedBody).not.toContain('SQLITE')

      // 未认证请求先被认证中间件拒绝。
      const unauthorized = await app.request('/api/operation-logs?range=today')
      expect(unauthorized.status).toBe(401)
      expect(await unauthorized.json()).toEqual({ error: 'unauthorized' })

      // 滚动窗口不依赖系统时区，也不读取配置（无损坏告警）。
      vi.mocked(console.warn).mockClear()
      for (const range of ['7d', '14d', '30d'] as const) {
        const rolling = await listLogs({ range })
        expect(rolling.range).toBe(range)
        expect(rolling).not.toHaveProperty('today')
        expect(rolling.total).toBe(1)
      }
      expect(console.warn).not.toHaveBeenCalled()

      // 详情、登录、写入和清理都不依赖系统时区。
      const detailResponse = await getDetail(recentId)
      expect(detailResponse.status).toBe(200)
      expect(((await detailResponse.json()) as OperationLogDetailDto).object_name).toBe(
        'recent.example',
      )
      const beforeLogin = await countLogs()
      const login = await post(app, '/api/auth/login', { password: PASSWORD })
      expect(login.status).toBe(200)
      expect(await countLogs()).toBe(beforeLogin + 1)
      expect(
        await createOperationLogService(db, { now: () => new Date(now) }).record(
          domainUpdateEvent(3, 'written.example'),
        ),
      ).toBe(true)
      expect(await countLogs()).toBe(beforeLogin + 2)

      const beforeCleanup = await countLogs()
      const cleanup = await createOperationLogCleanup(db, {
        now: () => new Date(now),
      }).run()
      expect(cleanup.ok).toBe(true)
      expect(cleanup.deleted).toBe(1)
      expect(await countLogs()).toBe(beforeCleanup - 1)
      expect((await getDetail(recentId)).status).toBe(200)

      // 旧通知设置中的偏移损坏同样结构化返回，不回退客户端参数。
      await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
      await appSettings(db).set(NOTIFICATION_SETTINGS_KEY, JSON.stringify({ tzOffset: 999 }), now)
      const corruptedLegacy = await requestLogs({ range: 'today' })
      expect(corruptedLegacy.status).toBe(500)
      expect(await corruptedLegacy.json()).toEqual({ error: 'system_timezone_corrupted' })

      // 读取存储异常：只影响需要时区的 today 查询，返回脱敏的结构化错误。
      await db.run('UPDATE app_settings SET value = ? WHERE key = ?', [
        JSON.stringify('Asia/Shanghai'),
        SYSTEM_TIME_ZONE_KEY,
      ])
      clock.set(now)
      const storageSecret = 'SECRET_STORAGE_IO_ERROR_TOKEN'
      const failingDb: Database = {
        async run(sql, parameters) {
          return db.run(sql, parameters)
        },
        async all<T>(sql: string, parameters?: Parameters<Database['all']>[1]) {
          if (sql.includes('FROM app_settings') && parameters?.[0] === SYSTEM_TIME_ZONE_KEY) {
            throw new Error(storageSecret)
          }
          return db.all<T>(sql, parameters)
        },
      }
      const failingApp = createApp({
        db: failingDb,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: clock.now,
        operationLogCleanup: disabledCleanup,
        scheduleBackgroundTask: () => undefined,
      })
      const unavailableToday = await failingApp.request('/api/operation-logs?range=today', {
        headers: { cookie },
      })
      expect(unavailableToday.status).toBe(500)
      const unavailableBody = await unavailableToday.text()
      expect(JSON.parse(unavailableBody)).toEqual({ error: 'system_timezone_unavailable' })
      expect(unavailableBody).not.toContain(storageSecret)
      const rollingThroughFailure = await failingApp.request('/api/operation-logs?range=7d', {
        headers: { cookie },
      })
      expect(rollingThroughFailure.status).toBe(200)
      const loginThroughFailure = await post(failingApp, '/api/auth/login', { password: PASSWORD })
      expect(loginThroughFailure.status).toBe(200)
    })
  })
}

describe('operation log write warning stays independent of time zone', () => {
  it('keeps the operation log record warning fixed', () => {
    expect(OPERATION_LOG_RECORD_FAILURE_WARNING).toBe('operation_log 写入失败，事件未记录')
  })
})
