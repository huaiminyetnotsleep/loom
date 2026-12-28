import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '@loom/database/domains'
import {
  OPERATION_LOG_DAY_MS,
  OPERATION_LOG_TARGETS_MAX_BYTES,
  type OperationLogDetailDto,
  type OperationLogListDto,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import { createApp } from '../../src/app.js'
import {
  createOperationLogService,
  OPERATION_LOG_RECORD_FAILURE_WARNING,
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
const NOW = '2026-12-25T12:00:00.000Z'
const NOW_MS = Date.parse(NOW)

// 本文件只验证查询窗口与过滤；过期物理清理及其访问兜底在 operation-log-cleanup.test.ts 中覆盖。
const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const client = {
  client_ip: '203.0.113.7',
  device_type: 'desktop',
  browser: 'chrome',
  browser_version: '131.0.6778.86',
  os: 'macos',
  os_version: '15.1',
} as const

const at = (offsetMs: number) => new Date(NOW_MS + offsetMs).toISOString()
const daysAgo = (days: number, extraMs = 0) => at(-days * OPERATION_LOG_DAY_MS - extraMs)

const queryString = (params: Record<string, string | number>) => {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  return query.toString()
}

const recordAt = (db: Database, occurredAt: string, event: unknown) =>
  createOperationLogService(db, { now: () => new Date(occurredAt) }).record(event)

const recordOk = async (db: Database, occurredAt: string, event: unknown) => {
  expect(await recordAt(db, occurredAt, event)).toBe(true)
}

const authEvent = (
  action: 'setup' | 'login' | 'logout',
  result: 'success' | 'failure',
  reason_code?: string,
) => ({
  module: 'auth',
  action,
  result,
  ...(reason_code ? { reason_code } : {}),
})

const domainUpdateEvent = (id: number, name: string, overrides: Record<string, unknown> = {}) => ({
  module: 'domains',
  action: 'update',
  result: 'success',
  object_id: id,
  object_name: name,
  changed_fields: ['name'],
  ...overrides,
})

const setupApp = async (
  createFixture: () => Promise<Fixture>,
  nowIso = NOW,
  timeZone?: string,
): Promise<{ fixture: Fixture; app: ReturnType<typeof createApp>; cookie: string }> => {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = createApp({
    db: fixture.db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    passwordIterations: 1000,
    now: () => new Date(nowIso),
    operationLogCleanup: disabledCleanup,
  })
  const setup = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
    ...(timeZone ? { timeZone } : {}),
  })
  expect(setup.status).toBe(201)
  // 隔离测试前置的初始化日志，保持本文件只验证显式写入记录与查询行为的基线。
  await clearOperationLogs(fixture.db)
  return { fixture, app, cookie: cookieOf(setup) }
}

const requestLogs = (
  app: ReturnType<typeof createApp>,
  cookie: string | undefined,
  params: Record<string, string | number> = {},
) => {
  const query = queryString(params)
  return app.request(`/api/operation-logs${query ? `?${query}` : ''}`, {
    headers: cookie ? { cookie } : {},
  })
}

const listLogs = async (
  app: ReturnType<typeof createApp>,
  cookie: string | undefined,
  params: Record<string, string | number> = {},
) => {
  const response = await requestLogs(app, cookie, params)
  expect(response.status).toBe(200)
  return (await response.json()) as OperationLogListDto
}

const getDetail = (
  app: ReturnType<typeof createApp>,
  cookie: string | undefined,
  id: number | string,
) =>
  app.request(`/api/operation-logs/${encodeURIComponent(String(id))}`, {
    headers: cookie ? { cookie } : {},
  })

const idOf = async (db: Database, name: string) => {
  const rows = await db.all<{ id: number }>('SELECT id FROM operation_log WHERE object_name = ?', [
    name,
  ])
  const id = rows[0]?.id
  if (id === undefined) throw new Error(`missing operation log for ${name}`)
  return id
}

const latestLogId = async (db: Database) => {
  const rows = await db.all<{ id: number }>('SELECT id FROM operation_log ORDER BY id DESC LIMIT 1')
  const id = rows[0]?.id
  if (id === undefined) throw new Error('operation log is empty')
  return id
}

const accountTargets = (
  change: 'added' | 'removed',
  startId: number,
  count: number,
): OperationLogTarget[] =>
  Array.from({ length: count }, (_, index) => ({
    type: 'account' as const,
    id: startId + index,
    change,
  }))

const countLogs = async (db: Database) => {
  const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
  return rows[0]?.count ?? 0
}

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(name, () => {
    let fixture: Fixture | undefined

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture?.close()
      fixture = undefined
    })

    it('requires authentication for reads and exposes no external write endpoints', async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
      const app = createApp({
        db: fixture.db,
        secureCookies: false,
        setupToken: SETUP_TOKEN,
        passwordIterations: 1000,
        now: () => new Date(NOW),
        operationLogCleanup: disabledCleanup,
      })

      for (const path of ['/api/operation-logs', '/api/operation-logs/1']) {
        const response = await app.request(path)
        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({ error: 'unauthorized' })
      }

      const setup = await post(app, '/api/auth/setup', {
        setupToken: SETUP_TOKEN,
        password: PASSWORD,
      })
      expect(setup.status).toBe(201)
      const cookie = cookieOf(setup)
      // 初始化成功会写一条 auth:setup；清掉前置事件并重置编号，保持本用例空日志基线。
      await clearOperationLogs(fixture.db)

      const empty = await app.request('/api/operation-logs', { headers: { cookie } })
      expect(empty.status).toBe(200)
      expect(await empty.json()).toEqual({
        logs: [],
        total: 0,
        page: 1,
        pageSize: 20,
        range: '7d',
        from: daysAgo(7),
        to: NOW,
      })

      await recordOk(fixture.db, NOW, authEvent('login', 'success'))
      const created = await getDetail(app, cookie, 1)
      expect(created.status).toBe(200)

      const attempts: Array<[string, string]> = [
        ['POST', '/api/operation-logs'],
        ['PUT', '/api/operation-logs/1'],
        ['PATCH', '/api/operation-logs/1'],
        ['DELETE', '/api/operation-logs/1'],
      ]
      for (const [method, path] of attempts) {
        const response = await app.request(path, {
          method,
          headers: { cookie, 'content-type': 'application/json' },
          body:
            method === 'DELETE'
              ? undefined
              : JSON.stringify({ module: 'auth', action: 'login', result: 'success' }),
        })
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'not_found' })
      }
      const rows = await fixture.db.all<{ count: number }>(
        'SELECT COUNT(*) AS count FROM operation_log',
      )
      expect(rows[0]?.count).toBe(1)

      expect((await post(app, '/api/auth/logout', null, cookie)).status).toBe(200)
      expect((await app.request('/api/operation-logs', { headers: { cookie } })).status).toBe(401)
      expect((await getDetail(app, cookie, 1)).status).toBe(401)
    })

    it('applies default 7d, 14d, 30d windows and the 30×24h maximum to lists, totals and detail', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const entries: Array<[string, string]> = [
        [daysAgo(30, 1), 'older30.example'],
        [daysAgo(30), 'boundary30.example'],
        [daysAgo(14, 1), 'older14.example'],
        [daysAgo(14), 'boundary14.example'],
        [daysAgo(7, 1), 'older7.example'],
        [daysAgo(7), 'boundary7.example'],
        [NOW, 'current.example'],
        [at(1), 'future.example'],
      ]
      for (const [index, [occurredAt, domainName]] of entries.entries()) {
        await recordOk(db, occurredAt, domainUpdateEvent(index + 1, domainName))
      }

      const week = await listLogs(app, cookie)
      expect(week).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 20,
        range: '7d',
        from: daysAgo(7),
        to: NOW,
      })
      expect(week.logs.map((log) => log.object_name)).toEqual([
        'current.example',
        'boundary7.example',
      ])

      const fortnight = await listLogs(app, cookie, { range: '14d' })
      expect(fortnight.total).toBe(4)
      expect(fortnight.from).toBe(daysAgo(14))
      expect(fortnight.to).toBe(NOW)
      expect(fortnight.logs.map((log) => log.object_name)).toEqual([
        'current.example',
        'boundary7.example',
        'older7.example',
        'boundary14.example',
      ])

      const month = await listLogs(app, cookie, { range: '30d' })
      expect(month.total).toBe(6)
      expect(month.from).toBe(daysAgo(30))
      expect(month.to).toBe(NOW)
      expect(month.logs.map((log) => log.object_name)).toEqual([
        'current.example',
        'boundary7.example',
        'older7.example',
        'boundary14.example',
        'older14.example',
        'boundary30.example',
      ])

      for (const range of ['365d', '0d', 'all']) {
        const response = await requestLogs(app, cookie, { range })
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }

      const boundary30 = await getDetail(app, cookie, await idOf(db, 'boundary30.example'))
      expect(boundary30.status).toBe(200)
      const boundaryDetail = (await boundary30.json()) as OperationLogDetailDto
      expect(boundaryDetail.object_name).toBe('boundary30.example')
      expect(boundaryDetail.targets).toBeNull()
      expect(boundaryDetail.target_count).toBeNull()

      for (const oldName of ['older30.example', 'future.example']) {
        const response = await getDetail(app, cookie, await idOf(db, oldName))
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'not_found' })
      }
      const missing = await getDetail(app, cookie, 999999)
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({ error: 'not_found' })

      for (const rawId of [
        'abc',
        '0',
        '-1',
        '1.5',
        '01',
        '1e2',
        '0x10',
        '+1',
        ' 1',
        '1 ',
        '9007199254740992',
      ]) {
        const response = await getDetail(app, cookie, rawId)
        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: 'invalid_id' })
      }
      const maxSafeId = await getDetail(app, cookie, '9007199254740991')
      expect(maxSafeId.status).toBe(404)
      expect(await maxSafeId.json()).toEqual({ error: 'not_found' })
    })

    it('computes today from the server system time zone instead of a client offset', async () => {
      const setup = await setupApp(createFixture, NOW, 'Asia/Shanghai')
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      await recordOk(db, '2026-12-24T15:59:59.999Z', domainUpdateEvent(1, 'yesterday.example'))
      await recordOk(db, '2026-12-24T16:00:00.000Z', domainUpdateEvent(2, 'midnight.example'))
      await recordOk(db, NOW, domainUpdateEvent(3, 'now.example'))

      const today = await listLogs(app, cookie, { range: 'today' })
      expect(today.range).toBe('today')
      expect(today.from).toBe('2026-12-24T16:00:00.000Z')
      expect(today.to).toBe(NOW)
      expect(today.today).toEqual({
        timeZone: { kind: 'iana', name: 'Asia/Shanghai' },
        localDate: '2026-12-25',
      })
      expect(today.total).toBe(2)
      expect(today.logs.map((log) => log.object_name)).toEqual(['now.example', 'midnight.example'])

      // 旧客户端传入合法偏移仍接受但被忽略；滚动窗口同样不读取系统时区。
      const conflicted = await listLogs(app, cookie, { range: 'today', tzOffset: -300 })
      expect(conflicted.from).toBe(today.from)
      expect(conflicted.total).toBe(today.total)
      const week = await listLogs(app, cookie, { range: '7d', tzOffset: 480 })
      expect(week.from).toBe(daysAgo(7))
      expect(week.total).toBe(3)
      expect(week).not.toHaveProperty('today')

      const invalidQueries: Record<string, string | number>[] = [
        { range: 'today', tzOffset: 900 },
        { range: 'today', tzOffset: -841 },
        { range: 'today', tzOffset: '480.5' },
        { range: 'today', tzOffset: 'abc' },
      ]
      for (const params of invalidQueries) {
        const response = await requestLogs(app, cookie, params)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }
    })

    it('supports negative system time zones when computing today', async () => {
      const queryNow = '2026-12-25T02:00:00.000Z'
      const setup = await setupApp(createFixture, queryNow, 'America/New_York')
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      await recordOk(db, '2026-12-24T04:59:59.999Z', domainUpdateEvent(1, 'before.example'))
      await recordOk(db, '2026-12-24T05:00:00.000Z', domainUpdateEvent(2, 'start.example'))

      const today = await listLogs(app, cookie, { range: 'today' })
      expect(today.from).toBe('2026-12-24T05:00:00.000Z')
      expect(today.to).toBe(queryNow)
      expect(today.today).toEqual({
        timeZone: { kind: 'iana', name: 'America/New_York' },
        localDate: '2026-12-24',
      })
      expect(today.total).toBe(1)
      expect(today.logs.map((log) => log.object_name)).toEqual(['start.example'])
    })

    it('orders latest first with stable id tie-break and validates pagination', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      for (let index = 0; index < 25; index += 1) {
        await recordOk(db, NOW, authEvent('login', 'success'))
      }
      await recordOk(db, at(-1), authEvent('login', 'success'))

      const first = await listLogs(app, cookie)
      expect(first.total).toBe(26)
      expect(first.page).toBe(1)
      expect(first.pageSize).toBe(20)
      expect(first.logs.map((log) => log.id)).toEqual(
        Array.from({ length: 20 }, (_, index) => 25 - index),
      )

      const second = await listLogs(app, cookie, { page: 2 })
      expect(second.total).toBe(26)
      expect(second.logs.map((log) => log.id)).toEqual([5, 4, 3, 2, 1, 26])

      const page1 = await listLogs(app, cookie, { pageSize: 10 })
      const page2 = await listLogs(app, cookie, { pageSize: 10, page: 2 })
      const page3 = await listLogs(app, cookie, { pageSize: 10, page: 3 })
      expect(page1.logs.map((log) => log.id)).toEqual(
        Array.from({ length: 10 }, (_, index) => 25 - index),
      )
      expect(page2.logs.map((log) => log.id)).toEqual([15, 14, 13, 12, 11, 10, 9, 8, 7, 6])
      expect(page3.logs.map((log) => log.id)).toEqual([5, 4, 3, 2, 1, 26])
      expect(new Set([...page1.logs, ...page2.logs, ...page3.logs].map((log) => log.id)).size).toBe(
        26,
      )

      const beyond = await listLogs(app, cookie, { pageSize: 10, page: 4 })
      expect(beyond.total).toBe(26)
      expect(beyond.logs).toEqual([])

      const invalidQueries: Record<string, string | number>[] = [
        { page: 0 },
        { page: 'abc' },
        { page: '1.5' },
        { pageSize: 0 },
        { pageSize: 101 },
        { pageSize: 'abc' },
        { page: 9007199254740991, pageSize: 100 },
      ]
      for (const params of invalidQueries) {
        const response = await requestLogs(app, cookie, params)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }
    })

    it('filters by result, module, action and name search with accurate filtered totals', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      await recordOk(db, at(-11 * 60_000), authEvent('login', 'success'))
      await recordOk(db, at(-10 * 60_000), authEvent('login', 'failure', 'invalid_credentials'))
      await recordOk(db, at(-9 * 60_000), authEvent('logout', 'success'))
      await recordOk(db, at(-8 * 60_000), domainUpdateEvent(1, 'example.com'))
      await recordOk(db, at(-7 * 60_000), {
        module: 'sites',
        action: 'create',
        result: 'success',
        object_id: 2,
        object_name: '我的站点',
        changed_fields: ['name', 'url'],
      })
      await recordOk(db, at(-6 * 60_000), {
        module: 'sites',
        action: 'batch_delete',
        result: 'success',
        targets: [
          { type: 'site', id: 10, name: 'alpha.example' },
          { type: 'site', id: 11, name: 'Beta%_Example' },
        ],
      })
      await recordOk(db, at(-5 * 60_000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: 2,
        object_name: '我的站点',
        targets: [
          { type: 'account', id: 7, change: 'removed' },
          { type: 'account', id: 3, change: 'added' },
        ],
      })
      await recordOk(db, at(-4 * 60_000), {
        module: 'accounts',
        action: 'toggle_active',
        result: 'success',
        object_id: 4,
        changed_fields: ['is_active'],
      })
      await recordOk(db, at(-3 * 60_000), {
        module: 'sites',
        action: 'toggle_active',
        result: 'success',
        object_id: 5,
        object_name: '100%_site',
        changed_fields: ['is_active'],
      })
      await recordOk(db, at(-2 * 60_000), {
        module: 'domains',
        action: 'batch_delete',
        result: 'failure',
        reason_code: 'batch_conflict',
        targets: [{ type: 'domain', id: 20, name: 'conflict.example' }],
      })
      await recordOk(db, at(-60_000), {
        module: 'domains',
        action: 'batch_delete',
        result: 'success',
        targets: [
          { type: 'domain', id: 21, name: 'gone.example' },
          { type: 'domain', id: 22, name: 'plain.example' },
        ],
      })

      const all = await listLogs(app, cookie)
      expect(all.total).toBe(11)

      const partial = await listLogs(app, cookie, { result: 'partial' })
      expect(partial.total).toBe(1)
      const partialLog = partial.logs[0]
      if (!partialLog) throw new Error('missing partial log')
      expect(partialLog).toMatchObject({
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'partial_completion',
        object_name: '我的站点',
        target_count: 2,
      })
      expect('targets' in partialLog).toBe(false)

      expect((await listLogs(app, cookie, { result: 'failure' })).total).toBe(2)
      expect((await listLogs(app, cookie, { result: 'success' })).total).toBe(8)

      expect((await listLogs(app, cookie, { module: 'auth' })).total).toBe(3)
      expect((await listLogs(app, cookie, { module: 'domains' })).total).toBe(3)
      expect((await listLogs(app, cookie, { module: 'sites' })).total).toBe(4)
      expect((await listLogs(app, cookie, { module: 'accounts' })).total).toBe(1)

      expect((await listLogs(app, cookie, { action: 'batch_delete' })).total).toBe(3)
      expect((await listLogs(app, cookie, { action: 'login' })).total).toBe(2)
      expect((await listLogs(app, cookie, { action: 'toggle_active' })).total).toBe(2)
      expect((await listLogs(app, cookie, { action: 'set_accounts' })).total).toBe(1)
      expect(
        (await listLogs(app, cookie, { module: 'sites', action: 'toggle_active' })).total,
      ).toBe(1)
      expect((await listLogs(app, cookie, { module: 'domains', result: 'failure' })).total).toBe(1)
      expect((await listLogs(app, cookie, { module: 'accounts', result: 'success' })).total).toBe(1)

      expect((await listLogs(app, cookie, { q: 'example' })).total).toBe(4)
      expect((await listLogs(app, cookie, { q: '  EXAMPLE  ' })).total).toBe(4)
      expect((await listLogs(app, cookie, { q: '我的' })).total).toBe(2)
      const beta = await listLogs(app, cookie, { q: 'beta' })
      expect(beta.total).toBe(1)
      expect(beta.logs[0]).toMatchObject({ action: 'batch_delete', target_count: 2 })
      expect((await listLogs(app, cookie, { q: '100%_' })).total).toBe(1)
      expect((await listLogs(app, cookie, { q: '%' })).total).toBe(2)
      expect((await listLogs(app, cookie, { q: '_' })).total).toBe(2)
      expect((await listLogs(app, cookie, { q: '   ' })).total).toBe(11)
      expect((await listLogs(app, cookie, { q: '7' })).total).toBe(0)
      expect((await listLogs(app, cookie, { q: 'example', module: 'domains' })).total).toBe(3)
      expect((await listLogs(app, cookie, { q: 'example', module: 'sites' })).total).toBe(1)
      expect((await listLogs(app, cookie, { q: '我的', result: 'partial' })).total).toBe(1)

      const paged = await listLogs(app, cookie, { module: 'domains', pageSize: 1, page: 2 })
      expect(paged.total).toBe(3)
      expect(paged.logs).toHaveLength(1)

      const invalidQueries: Record<string, string | number>[] = [
        { result: 'ok' },
        { module: 'logs' },
        { action: 'write' },
        { q: 'a'.repeat(254) },
      ]
      for (const params of invalidQueries) {
        const response = await requestLogs(app, cookie, params)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }
    }, 20000)

    it('searches long terms and literal wildcard or backslash characters in objects and batch targets', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const longDomain = `${'x'.repeat(63)}.${'y'.repeat(63)}.${'z'.repeat(63)}.${'w'.repeat(61)}`
      expect(longDomain).toHaveLength(253)
      const domain48 = `${'a'.repeat(48)}.example`
      const domain49 = `${'a'.repeat(49)}.example`
      const percent25 = '%'.repeat(25)

      await recordOk(db, at(-10_000), domainUpdateEvent(1, longDomain))
      await recordOk(db, at(-9_000), domainUpdateEvent(2, domain48))
      await recordOk(db, at(-8_000), {
        module: 'domains',
        action: 'batch_delete',
        result: 'success',
        targets: [
          { type: 'domain', id: 11, name: domain49 },
          { type: 'domain', id: 12, name: longDomain },
        ],
      })
      await recordOk(db, at(-7_000), {
        module: 'sites',
        action: 'toggle_active',
        result: 'success',
        object_id: 4,
        object_name: percent25,
        changed_fields: ['is_active'],
      })
      await recordOk(db, at(-6_000), {
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: 5,
        object_name: 'Alpha_Beta',
        changed_fields: ['name'],
      })
      await recordOk(db, at(-5_000), {
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: 6,
        object_name: 'Gamma\\Delta',
        changed_fields: ['name'],
      })
      await recordOk(db, at(-4_000), {
        module: 'sites',
        action: 'batch_delete',
        result: 'success',
        targets: [
          { type: 'site', id: 21, name: 'site%_\\x' },
          { type: 'site', id: 22, name: 'ordinary-site' },
        ],
      })

      const all = await listLogs(app, cookie)
      expect(all.total).toBe(7)
      const rows = await db.all<{ id: number }>('SELECT id FROM operation_log ORDER BY id')
      const ids = rows.map((row) => row.id)
      expect(ids).toHaveLength(7)
      const idAt = (index: number) => {
        const id = ids[index]
        if (id === undefined) throw new Error('missing operation log id')
        return id
      }
      const r1 = idAt(0)
      const r2 = idAt(1)
      const r3 = idAt(2)
      const r4 = idAt(3)
      const r5 = idAt(4)
      const r6 = idAt(5)
      const r7 = idAt(6)
      expect(new Set(ids).size).toBe(7)

      const expectSearch = async (q: string, expectedIds: number[]) => {
        const response = await requestLogs(app, cookie, { q })
        const body = await response.text()
        expect(response.status, `q=${JSON.stringify(q)} body=${body}`).toBe(200)
        const list = JSON.parse(body) as OperationLogListDto
        expect(list.total, `q=${JSON.stringify(q)}`).toBe(expectedIds.length)
        expect(
          list.logs.map((log) => log.id),
          `q=${JSON.stringify(q)}`,
        ).toEqual(expectedIds)
        return list
      }

      await expectSearch('a'.repeat(48), [r3, r2])
      await expectSearch('a'.repeat(49), [r3])
      await expectSearch('a'.repeat(50), [])
      await expectSearch(longDomain, [r3, r1])
      await expectSearch(longDomain.toUpperCase(), [r3, r1])

      const percentHit = await expectSearch(percent25, [r4])
      expect(percentHit.logs).toMatchObject([
        { module: 'sites', action: 'toggle_active', object_name: percent25 },
      ])
      await expectSearch('%', [r7, r4])
      await expectSearch('_', [r7, r5])
      await expectSearch('\\', [r7, r6])
      const combinedHit = await expectSearch('%_\\', [r7])
      expect(combinedHit.logs).toMatchObject([
        { module: 'sites', action: 'batch_delete', object_name: null, target_count: 2 },
      ])

      await expectSearch('alpha_beta', [r5])
      await expectSearch('ALPHA_BETA', [r5])
      await expectSearch('gamma\\delta', [r6])
      await expectSearch('GAMMA\\DELTA', [r6])
      await expectSearch('site%_\\x', [r7])
      await expectSearch('site%_\\y', [])
      await expectSearch('missing.example', [])

      for (const q of ['a'.repeat(254), `${longDomain}x`]) {
        const response = await requestLogs(app, cookie, { q })
        expect(response.status, `q length=${q.length}`).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_input' })
      }
    }, 20000)

    it('omits batch targets from lists but returns the complete snapshot in detail', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const targets: OperationLogTarget[] = Array.from({ length: 1000 }, (_, index) => ({
        type: 'domain',
        id: index + 1,
        name: `d${index + 1}.example`,
      }))
      await recordOk(db, at(-2000), {
        module: 'domains',
        action: 'batch_delete',
        result: 'success',
        targets,
      })
      const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
      expect(rows[0]?.count).toBe(1)
      const batchId = await latestLogId(db)

      const list = await listLogs(app, cookie)
      expect(list.total).toBe(1)
      const item = list.logs[0]
      if (!item) throw new Error('missing batch log')
      expect('targets' in item).toBe(false)
      expect(item.target_count).toBe(1000)
      expect(item.object_id).toBeNull()
      expect(item.object_name).toBeNull()
      expect(JSON.stringify(list).includes('d999.example')).toBe(false)

      const detailResponse = await getDetail(app, cookie, batchId)
      expect(detailResponse.status).toBe(200)
      const detail = (await detailResponse.json()) as OperationLogDetailDto
      expect(detail.target_count).toBe(1000)
      expect(detail.targets).toEqual(targets)

      const invalidTargets: unknown[] = [
        Array.from({ length: 1001 }, (_, index) => ({
          type: 'domain',
          id: index + 1,
          name: `x${index + 1}.example`,
        })),
        [],
        [{ type: 'site', id: 1, name: 'site' }],
        [
          { type: 'domain', id: 1, name: 'a.example' },
          { type: 'domain', id: 1, name: 'b.example' },
        ],
      ]
      for (const badTargets of invalidTargets) {
        expect(
          await recordAt(db, NOW, {
            module: 'domains',
            action: 'batch_delete',
            result: 'success',
            targets: badTargets,
          }),
        ).toBe(false)
      }
      const afterInvalid = await db.all<{ count: number }>(
        'SELECT COUNT(*) AS count FROM operation_log',
      )
      expect(afterInvalid[0]?.count).toBe(1)

      const siteTargets: OperationLogTarget[] = [
        { type: 'site', id: 5, name: 'beta-site.example' },
        { type: 'site', id: 6, name: 'gamma-site.example' },
      ]
      await recordOk(db, at(-1000), {
        module: 'sites',
        action: 'batch_delete',
        result: 'success',
        targets: siteTargets,
      })
      const searched = await listLogs(app, cookie, { q: 'beta-site' })
      expect(searched.total).toBe(1)
      const searchedItem = searched.logs[0]
      if (!searchedItem) throw new Error('missing searched log')
      expect(searchedItem.target_count).toBe(2)
      expect('targets' in searchedItem).toBe(false)
      const siteDetailResponse = await getDetail(app, cookie, await latestLogId(db))
      expect(siteDetailResponse.status).toBe(200)
      const siteDetail = (await siteDetailResponse.json()) as OperationLogDetailDto
      expect(siteDetail.targets).toEqual(siteTargets)

      await recordOk(db, at(-500), {
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: 5,
        object_name: 'beta-site.example',
        targets: [
          { type: 'account', id: 7, change: 'removed' },
          { type: 'account', id: 3, change: 'added' },
        ],
      })
      const partialList = await listLogs(app, cookie, { result: 'partial' })
      expect(partialList.total).toBe(1)
      const partialItem = partialList.logs[0]
      if (!partialItem) throw new Error('missing partial log')
      expect(partialItem.target_count).toBe(2)
      expect('targets' in partialItem).toBe(false)
      const partialDetailResponse = await getDetail(app, cookie, partialItem.id)
      expect(partialDetailResponse.status).toBe(200)
      const partialDetail = (await partialDetailResponse.json()) as OperationLogDetailDto
      expect(partialDetail.targets).toEqual([
        { type: 'account', id: 7, change: 'removed' },
        { type: 'account', id: 3, change: 'added' },
      ])
      expect(JSON.stringify(partialDetail)).not.toContain('identifier')
      expect(JSON.stringify(partialDetail)).not.toContain('email')
    })

    it('round-trips roster clearing, partial details and rejection of empty changes', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const cleared = accountTargets('removed', 1, 3)
      const partialConfirmed: OperationLogTarget[] = [
        { type: 'account', id: 7, change: 'removed' },
        { type: 'account', id: 8, change: 'added' },
      ]
      await recordOk(db, at(-6000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'success',
        object_id: 2,
        object_name: 'shop.example',
        targets: cleared,
      })
      await recordOk(db, at(-5000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'partial_completion',
        object_id: 2,
        object_name: 'shop.example',
        targets: partialConfirmed,
      })
      await recordOk(db, at(-4000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'partial',
        reason_code: 'internal_error',
        object_id: 2,
        object_name: 'shop.example',
        targets: null,
      })
      await recordOk(db, at(-3000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'failure',
        reason_code: 'invalid_id',
      })

      const before = await countLogs(db)
      expect(before).toBe(4)
      const consoleWarn = vi.mocked(console.warn)
      consoleWarn.mockClear()
      const rejected: unknown[] = [
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'success',
          object_id: 2,
          object_name: 'shop.example',
          targets: [],
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'success',
          object_id: 2,
          object_name: 'shop.example',
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'partial',
          reason_code: 'partial_completion',
          object_id: 2,
          object_name: 'shop.example',
          targets: [],
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'partial',
          reason_code: 'partial_completion',
          object_name: 'shop.example',
          targets: cleared,
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'partial',
          reason_code: 'partial_completion',
          object_id: 2,
          targets: cleared,
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'failure',
          reason_code: 'invalid_input',
          targets: [],
        },
        {
          module: 'sites',
          action: 'set_accounts',
          result: 'partial',
          reason_code: 'invalid_input',
          object_id: 2,
          object_name: 'shop.example',
          targets: cleared,
        },
      ]
      for (const event of rejected) expect(await recordAt(db, at(-2000), event)).toBe(false)
      expect(await countLogs(db)).toBe(before)
      expect(consoleWarn).toHaveBeenCalledTimes(rejected.length)
      for (const call of consoleWarn.mock.calls) {
        expect(call).toEqual([OPERATION_LOG_RECORD_FAILURE_WARNING])
      }

      const list = await listLogs(app, cookie)
      expect(list.total).toBe(4)
      expect(list.logs.map((log) => log.result)).toEqual([
        'failure',
        'partial',
        'partial',
        'success',
      ])
      expect(list.logs.map((log) => log.target_count)).toEqual([null, null, 2, 3])
      for (const log of list.logs) expect('targets' in log).toBe(false)
      expect((await listLogs(app, cookie, { result: 'partial' })).total).toBe(2)
      expect((await listLogs(app, cookie, { q: 'shop' })).total).toBe(3)

      const [failureLog, unknownLog, confirmedLog, clearedLog] = list.logs
      if (!failureLog || !unknownLog || !confirmedLog || !clearedLog) {
        throw new Error('missing roster logs')
      }
      const detailOf = async (id: number) => {
        const response = await getDetail(app, cookie, id)
        expect(response.status).toBe(200)
        return (await response.json()) as OperationLogDetailDto
      }

      const failureDetail = await detailOf(failureLog.id)
      expect(failureDetail).toMatchObject({
        result: 'failure',
        reason_code: 'invalid_id',
        object_id: null,
        object_name: null,
        targets: null,
        target_count: null,
      })
      const unknownDetail = await detailOf(unknownLog.id)
      expect(unknownDetail).toMatchObject({
        result: 'partial',
        reason_code: 'internal_error',
        object_id: 2,
        object_name: 'shop.example',
        targets: null,
        target_count: null,
      })
      const confirmedDetail = await detailOf(confirmedLog.id)
      expect(confirmedDetail.object_id).toBe(2)
      expect(confirmedDetail.object_name).toBe('shop.example')
      expect(confirmedDetail.targets).toEqual(partialConfirmed)
      expect(confirmedDetail.target_count).toBe(2)
      const clearedDetail = await detailOf(clearedLog.id)
      expect(clearedDetail.object_id).toBe(2)
      expect(clearedDetail.object_name).toBe('shop.example')
      expect(clearedDetail.targets).toEqual(cleared)
      expect(clearedDetail.target_count).toBe(3)
    })

    it('keeps 1000-for-1000 and larger legal roster changes in one log and rejects over-limit payloads safely', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const replaced = [
        ...accountTargets('removed', 1, 1000),
        ...accountTargets('added', 1001, 1000),
      ]
      const larger = [
        ...accountTargets('removed', 1, 10000),
        ...accountTargets('added', 10001, 10000),
      ]
      const largerBytes = new TextEncoder().encode(JSON.stringify(larger)).length
      expect(largerBytes).toBeGreaterThan(900_000)
      expect(largerBytes).toBeLessThan(OPERATION_LOG_TARGETS_MAX_BYTES)
      await recordOk(db, at(-3000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'success',
        object_id: 2,
        object_name: 'shop.example',
        targets: replaced,
      })
      await recordOk(db, at(-2000), {
        module: 'sites',
        action: 'set_accounts',
        result: 'success',
        object_id: 2,
        object_name: 'shop.example',
        targets: larger,
      })
      expect(await countLogs(db)).toBe(2)

      const list = await listLogs(app, cookie)
      expect(list.total).toBe(2)
      expect(list.logs.map((log) => log.target_count)).toEqual([20000, 2000])
      const [largerLog, replacedLog] = list.logs
      if (!largerLog || !replacedLog) throw new Error('missing roster logs')
      expect('targets' in largerLog).toBe(false)
      expect(JSON.stringify(list)).not.toContain('"type":"account"')

      const detailOf = async (id: number) => {
        const response = await getDetail(app, cookie, id)
        expect(response.status).toBe(200)
        return (await response.json()) as OperationLogDetailDto
      }
      const largerDetail = await detailOf(largerLog.id)
      expect(largerDetail.target_count).toBe(20000)
      expect(largerDetail.targets).toHaveLength(20000)
      expect(largerDetail.targets).toEqual(larger)
      const replacedDetail = await detailOf(replacedLog.id)
      expect(replacedDetail.target_count).toBe(2000)
      expect(replacedDetail.targets).toHaveLength(2000)
      expect(replacedDetail.targets).toEqual(replaced)

      const tooLarge = accountTargets('added', 1, 25000)
      expect(new TextEncoder().encode(JSON.stringify(tooLarge)).length).toBeGreaterThan(
        OPERATION_LOG_TARGETS_MAX_BYTES,
      )
      const consoleWarn = vi.mocked(console.warn)
      consoleWarn.mockClear()
      await expect(
        recordAt(db, at(-1000), {
          module: 'sites',
          action: 'set_accounts',
          result: 'success',
          object_id: 2,
          object_name: 'shop.example',
          targets: tooLarge,
        }),
      ).resolves.toBe(false)
      expect(await countLogs(db)).toBe(2)
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_RECORD_FAILURE_WARNING)
      const warnOutput = JSON.stringify(consoleWarn.mock.calls)
      expect(warnOutput).not.toContain('25000')
      expect(warnOutput).not.toContain('shop.example')
      expect((await listLogs(app, cookie)).total).toBe(2)
    }, 30000)

    it('warns once with a fixed non-sensitive message on validation and storage failures', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const db = fixture.db
      const consoleWarn = vi.mocked(console.warn)
      consoleWarn.mockClear()

      const service = createOperationLogService(db, { now: () => new Date(NOW) })
      await expect(
        service.record({
          module: 'accounts',
          action: 'update',
          result: 'success',
          object_id: 1,
          changed_fields: ['password'],
          email: 'secret@example.com',
          password: 'super-secret-password',
        }),
      ).resolves.toBe(false)
      await expect(
        service.record({
          module: 'sites',
          action: 'set_accounts',
          result: 'success',
          object_id: 2,
          object_name: 'shop.example',
          targets: [],
        }),
      ).resolves.toBe(false)
      expect(consoleWarn).toHaveBeenCalledTimes(2)
      for (const call of consoleWarn.mock.calls) {
        expect(call).toEqual([OPERATION_LOG_RECORD_FAILURE_WARNING])
      }
      const validationOutput = JSON.stringify(consoleWarn.mock.calls)
      for (const secret of [
        'secret@example.com',
        'super-secret-password',
        'password',
        'shop.example',
      ]) {
        expect(validationOutput).not.toContain(secret)
      }
      expect(await countLogs(db)).toBe(0)

      consoleWarn.mockClear()
      const failingDb: Database = {
        async run() {
          throw new Error('SQLITE_IOERR secret@example.com token=abc123')
        },
        async all<T>() {
          return [] as T[]
        },
      }
      const failingService = createOperationLogService(failingDb, { now: () => new Date(NOW) })
      await expect(
        failingService.record({ module: 'auth', action: 'login', result: 'success' }),
      ).resolves.toBe(false)
      expect(consoleWarn).toHaveBeenCalledTimes(1)
      expect(consoleWarn).toHaveBeenCalledWith(OPERATION_LOG_RECORD_FAILURE_WARNING)
      const storageOutput = JSON.stringify(consoleWarn.mock.calls)
      for (const secret of ['SQLITE_IOERR', 'secret@example.com', 'token=abc123']) {
        expect(storageOutput).not.toContain(secret)
      }
      expect(await countLogs(db)).toBe(0)
    })

    it('keeps history readable after domain, site and account targets are deleted', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      const domainResponse = await post(
        app,
        '/api/domains',
        { name: 'keep-history.example', expires_on: '2030-01-01' },
        cookie,
      )
      expect(domainResponse.status).toBe(201)
      const domain = (await domainResponse.json()) as { id: number }
      const siteResponse = await post(
        app,
        '/api/sites',
        { name: 'keep-site', url: 'https://keep.example' },
        cookie,
      )
      expect(siteResponse.status).toBe(201)
      const site = (await siteResponse.json()) as { id: number }
      const accountResponse = await post(
        app,
        '/api/accounts',
        { identifier: 'keep-login@example.com' },
        cookie,
      )
      expect(accountResponse.status).toBe(201)
      const account = (await accountResponse.json()) as { id: number }

      await recordOk(db, at(-3000), {
        module: 'domains',
        action: 'create',
        result: 'success',
        object_id: domain.id,
        object_name: 'keep-history.example',
        changed_fields: ['name', 'expires_on'],
      })
      await recordOk(db, at(-2000), {
        module: 'sites',
        action: 'update',
        result: 'success',
        object_id: site.id,
        object_name: 'keep-site',
        changed_fields: ['name', 'notes'],
      })
      await recordOk(db, at(-1000), {
        module: 'accounts',
        action: 'toggle_active',
        result: 'success',
        object_id: account.id,
        changed_fields: ['is_active'],
      })

      const deleteOptions = { method: 'DELETE', headers: { cookie } }
      expect((await app.request(`/api/domains/${domain.id}`, deleteOptions)).status).toBe(204)
      expect((await app.request(`/api/sites/${site.id}`, deleteOptions)).status).toBe(204)
      expect((await app.request(`/api/accounts/${account.id}`, deleteOptions)).status).toBe(204)

      const list = await listLogs(app, cookie)
      expect(list.total).toBe(9)
      const historicalLogs = list.logs.filter((log) =>
        [at(-3000), at(-2000), at(-1000)].includes(log.occurred_at),
      )
      expect(historicalLogs.map((log) => log.object_name)).toEqual([
        null,
        'keep-site',
        'keep-history.example',
      ])
      expect(list.logs.map((log) => log.object_name)).toEqual([
        null,
        'keep-site',
        'keep-history.example',
        null,
        'keep-site',
        'keep-history.example',
        null,
        'keep-site',
        'keep-history.example',
      ])

      const domainLog = historicalLogs.find((log) => log.module === 'domains')
      if (!domainLog) throw new Error('missing domain log')
      const domainDetailResponse = await getDetail(app, cookie, domainLog.id)
      expect(domainDetailResponse.status).toBe(200)
      const domainDetail = (await domainDetailResponse.json()) as OperationLogDetailDto
      expect(domainDetail.object_id).toBe(domain.id)
      expect(domainDetail.object_name).toBe('keep-history.example')
      expect(domainDetail.changed_fields).toEqual(['name', 'expires_on'])

      const accountLog = historicalLogs.find((log) => log.module === 'accounts')
      if (!accountLog) throw new Error('missing account log')
      expect(accountLog.object_id).toBe(account.id)
      expect(accountLog.object_name).toBeNull()
    })

    it('stores only closed columns and rejects sensitive or unknown payloads', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const { app, cookie } = setup
      const db = fixture.db

      await recordOk(db, at(-2000), {
        module: 'accounts',
        action: 'update',
        result: 'success',
        object_id: 9,
        changed_fields: ['name', 'identifier', 'email', 'password_location', 'notes'],
        ...client,
      })
      await recordOk(db, at(-1000), authEvent('login', 'success'))

      const rows = await db.all<Record<string, unknown>>('SELECT * FROM operation_log ORDER BY id')
      expect(rows).toHaveLength(2)
      const expectedColumns = [
        'id',
        'occurred_at',
        'module',
        'action',
        'result',
        'reason_code',
        'client_ip',
        'device_type',
        'browser',
        'browser_version',
        'os',
        'os_version',
        'object_id',
        'object_name',
        'changed_fields',
        'targets',
      ]
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual([...expectedColumns].sort())
      expect(rows[0]?.object_name).toBeNull()
      expect(rows[0]?.changed_fields).toBe(
        '["name","identifier","email","password_location","notes"]',
      )
      expect(rows[0]?.client_ip).toBe(client.client_ip)
      expect(rows[0]?.browser_version).toBe(client.browser_version)
      expect(rows[1]?.client_ip).toBeNull()

      const sensitivePayloads = [
        { ...domainUpdateEvent(1, 'example.com'), password: 'super-secret-password' },
        { ...domainUpdateEvent(1, 'example.com'), raw_user_agent: 'Mozilla/5.0 SecretUA' },
        { ...domainUpdateEvent(1, 'example.com'), request_body: '{"notes":"secret note"}' },
        { ...domainUpdateEvent(1, 'example.com'), error: 'Error: secret stack' },
        { ...domainUpdateEvent(1, 'example.com'), cookie: 'loom_session=secret-token' },
        { ...domainUpdateEvent(1, 'example.com'), changed_fields: ['password'] },
        {
          ...domainUpdateEvent(1, 'example.com'),
          module: 'accounts',
          changed_fields: ['email'],
          object_name: 'a@example.com',
        },
        { ...domainUpdateEvent(1, 'example.com'), client_ip: 'Mozilla/5.0 SecretUA' },
        {
          ...domainUpdateEvent(1, 'example.com'),
          browser: 'chrome',
          browser_version: '131.0 secret',
        },
      ]
      for (const payload of sensitivePayloads) {
        expect(await recordAt(db, NOW, payload)).toBe(false)
      }
      const count = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
      expect(count[0]?.count).toBe(2)

      const list = await listLogs(app, cookie)
      const summaryKeys = [
        'id',
        'occurred_at',
        'module',
        'action',
        'result',
        'reason_code',
        'client_ip',
        'device_type',
        'browser',
        'browser_version',
        'os',
        'os_version',
        'object_id',
        'object_name',
        'changed_fields',
        'target_count',
      ]
      expect(Object.keys(list.logs[0] ?? {}).sort()).toEqual([...summaryKeys].sort())
      const detailResponse = await getDetail(app, cookie, list.logs[0]?.id ?? 0)
      expect(detailResponse.status).toBe(200)
      const detail = (await detailResponse.json()) as OperationLogDetailDto
      expect(Object.keys(detail).sort()).toEqual([...summaryKeys, 'targets'].sort())

      const rawText = JSON.stringify(rows)
      const responseText = JSON.stringify({ list, detail })
      for (const text of [rawText, responseText]) {
        expect(text).not.toContain('user_agent')
        expect(text).not.toContain('Mozilla')
        for (const secret of [
          'super-secret-password',
          'SecretUA',
          'secret note',
          'secret stack',
          'secret-token',
        ]) {
          expect(text).not.toContain(secret)
        }
      }
    })

    it('enforces closed storage constraints in both databases', async () => {
      const setup = await setupApp(createFixture)
      fixture = setup.fixture
      const db = fixture.db

      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'unknown', 'login', 'success')",
          [NOW],
        ),
      ).rejects.toThrow()
      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'failure')",
          [NOW],
        ),
      ).rejects.toThrow()
      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result, reason_code) VALUES (?, 'auth', 'login', 'success', 'invalid_credentials')",
          [NOW],
        ),
      ).rejects.toThrow()
      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result, targets) VALUES (?, 'auth', 'login', 'success', 'not-json')",
          [NOW],
        ),
      ).rejects.toThrow()
      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result, browser_version) VALUES (?, 'auth', 'login', 'success', '131.0')",
          [NOW],
        ),
      ).rejects.toThrow()
      await expect(
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'logout', 'success')",
          ['short'],
        ),
      ).rejects.toThrow()

      await db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'logout', 'success')",
        [NOW],
      )
      const rows = await db.all<{ count: number }>('SELECT COUNT(*) AS count FROM operation_log')
      expect(rows[0]?.count).toBe(1)
    })
  })
}
