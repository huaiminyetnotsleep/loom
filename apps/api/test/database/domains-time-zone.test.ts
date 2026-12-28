import { afterEach, describe, expect, it } from 'vitest'
import { NOTIFICATION_SETTINGS_KEY } from '@loom/contracts/notifications'
import {
  addDays,
  daysUntilExpiry,
  deriveDomainStatus,
  toDomainDto,
  type DomainListDto,
  type DomainStatus,
} from '@loom/contracts/domains'
import { addLocalDays, localDateAt, localDayStart } from '@loom/contracts/time-zone'
import type { Database } from '@loom/database/domains'
import { appSettings } from '@loom/database/notifications'
import { createApp } from '../../src/app.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'
const PASSWORD = 'test-password-123'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const createTestApp = (db: Database, now: () => Date) =>
  createApp({
    db,
    secureCookies: false,
    setupToken: SETUP_TOKEN,
    now,
    operationLogCleanup: disabledCleanup,
    scheduleBackgroundTask: () => undefined,
  })

interface TestClock {
  now: () => Date
  set: (iso: string) => void
}

function createClock(initialIso = '2026-12-28T10:00:00.000Z'): TestClock {
  let current = Date.parse(initialIso)
  return {
    now: () => new Date(current),
    set(iso: string) {
      current = Date.parse(iso)
    },
  }
}

async function setupApp(
  createFixture: () => Promise<Fixture>,
  now: () => Date = createClock().now,
  timeZone = 'UTC',
) {
  const fixture = await createFixture()
  await applyFixtureMigrations(fixture.db)
  const app = createTestApp(fixture.db, now)
  const setup = await post(app, '/api/auth/setup', {
    setupToken: SETUP_TOKEN,
    password: PASSWORD,
    timeZone,
  })
  expect(setup.status).toBe(201)
  return { fixture, app, cookie: cookieOf(setup) }
}

type App = ReturnType<typeof createTestApp>

async function createDomain(
  app: App,
  cookie: string,
  body: { name: string; expires_on: string; registered_on?: string },
) {
  const response = await post(app, '/api/domains', body, cookie)
  expect(response.status).toBe(201)
  return (await response.json()) as {
    id: number
    name: string
    expires_on: string
    registered_on: string | null
    status: DomainStatus
  }
}

async function listDomains(
  app: App,
  cookie: string,
  params: Record<string, string | number> = {},
): Promise<DomainListDto> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) query.set(key, String(value))
  const search = query.toString()
  const response = await send(app, `/api/domains${search ? `?${search}` : ''}`, {}, cookie)
  expect(response.status).toBe(200)
  return (await response.json()) as DomainListDto
}

async function setTimeZone(app: App, cookie: string, timeZone: string) {
  const response = await send(
    app,
    '/api/system-settings',
    { method: 'PUT', body: { timeZone } },
    cookie,
  )
  expect(response.status).toBe(200)
}

async function login(app: App): Promise<string> {
  const response = await post(app, '/api/auth/login', { password: PASSWORD })
  expect(response.status).toBe(200)
  return cookieOf(response)
}

async function setLegacyOffset(db: Database, offsetMinutes: number, nowIso: string) {
  await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
  await appSettings(db).set(
    NOTIFICATION_SETTINGS_KEY,
    JSON.stringify({ tzOffset: offsetMinutes }),
    nowIso,
  )
}

async function countRows(db: Database, table: 'domains' | 'operation_log') {
  return (await db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0
}

describe('domain date contract', () => {
  it('computes expiry days with pure calendar-day difference', () => {
    expect(daysUntilExpiry('2026-12-10', '2026-12-10')).toBe(0)
    expect(daysUntilExpiry('2026-12-05', '2026-12-10')).toBe(-5)
    expect(daysUntilExpiry('2027-01-01', '2026-12-31')).toBe(1)
    expect(daysUntilExpiry('2028-03-01', '2028-02-28')).toBe(2)
    expect(daysUntilExpiry('2028-02-29', '2028-02-28')).toBe(1)
    expect(daysUntilExpiry('2029-01-01', '2028-12-31')).toBe(1)
    expect(daysUntilExpiry('2000-03-01', '2000-02-28')).toBe(2)
    expect(daysUntilExpiry('2100-03-01', '2100-02-28')).toBe(1)
    expect(daysUntilExpiry('2026-02-30', '2026-01-01')).toBeNaN()
    expect(daysUntilExpiry('not-a-date', '2026-01-01')).toBeNaN()
  })

  it('keeps stored extreme dates (including year 0000) finite without NaN or throwing', () => {
    expect(daysUntilExpiry('0000-01-01', '0000-01-01')).toBe(0)
    expect(daysUntilExpiry('0000-03-01', '0000-02-28')).toBe(2)
    expect(daysUntilExpiry('0001-01-01', '0000-12-31')).toBe(1)
    expect(daysUntilExpiry('9999-12-31', '9999-12-30')).toBe(1)
    expect(daysUntilExpiry('2026-12-28', '0000-01-01')).toBe(740343)
    expect(addDays('0000-02-28', 1)).toBe('0000-02-29')
    expect(addDays('0000-12-31', 1)).toBe('0001-01-01')
    expect(deriveDomainStatus('0000-01-01', '2026-12-28')).toBe('expired')
    expect(deriveDomainStatus('9999-12-31', '2026-12-28')).toBe('active')
    expect(deriveDomainStatus('9999-12-31', '9999-12-31')).toBe('expiring_soon')
  })

  it('keeps status thresholds: expiry day and +30 are expiring soon, +31 is active', () => {
    const today = '2026-12-31'
    expect(deriveDomainStatus('2026-12-30', today)).toBe('expired')
    expect(deriveDomainStatus('2026-12-31', today)).toBe('expiring_soon')
    expect(deriveDomainStatus('2027-01-30', today)).toBe('expiring_soon')
    expect(deriveDomainStatus('2027-01-31', today)).toBe('active')
    expect(deriveDomainStatus('2028-02-29', '2028-02-28')).toBe('expiring_soon')
  })

  it('adds pure calendar days across leap years and year boundaries', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(() => addDays('2026-02-30', 1)).toThrow()
  })

  it('derives DTO status from the explicit system day only', () => {
    const dto = toDomainDto(
      {
        id: 1,
        name: 'example.com',
        expires_on: '2026-12-31',
        notes: null,
        tags: [],
        registered_on: null,
        registrar_site_id: null,
        registrar_account_id: null,
        dns_site_id: null,
        dns_account_id: null,
        is_free: false,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
        registrar_site: null,
        registrar_account: null,
        dns_site: null,
        dns_account: null,
      },
      '2027-01-01',
    )
    expect(dto.status).toBe('expired')
  })
})

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(name, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      await fixture?.close()
      fixture = undefined
    })

    const slowTimeout = createFixture === d1Fixture ? 30_000 : undefined

    it(
      'aligns list filters, totals and DTO status with the configured system day across UTC+8 midnight',
      async () => {
        const clock = createClock('2026-12-31T15:59:59.000Z') // Shanghai 2026-12-31 23:59:59
        const setup = await setupApp(createFixture, clock.now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup

        const expired = await createDomain(app, cookie, {
          name: 'expired.example',
          expires_on: '2026-12-30',
          registered_on: '2020-02-29',
        })
        const today = await createDomain(app, cookie, {
          name: 'today.example',
          expires_on: '2026-12-31',
        })
        const boundary = await createDomain(app, cookie, {
          name: 'boundary.example',
          expires_on: '2027-01-30',
        })
        const active = await createDomain(app, cookie, {
          name: 'active.example',
          expires_on: '2027-01-31',
        })
        expect(expired.status).toBe('expired')
        expect(today.status).toBe('expiring_soon')
        expect(boundary.status).toBe('expiring_soon')
        expect(active.status).toBe('active')
        // 纯日期字段原样保存与回读，不发生时区转换或位移。
        expect(expired.expires_on).toBe('2026-12-30')
        expect(expired.registered_on).toBe('2020-02-29')

        const namesFor = async (params: Record<string, string | number> = {}) => {
          const list = await listDomains(app, cookie, params)
          return list.domains.map((domain) => domain.name)
        }
        expect(await namesFor({ status: 'expired' })).toEqual(['expired.example'])
        expect(await namesFor({ status: 'expiring_soon' })).toEqual([
          'today.example',
          'boundary.example',
        ])
        expect(await namesFor({ status: 'active' })).toEqual(['active.example'])

        const expiredList = await listDomains(app, cookie, { status: 'expired' })
        expect(expiredList.total).toBe(1)
        expect(expiredList.today).toBe('2026-12-31')
        expect(expiredList.domains[0]?.status).toBe('expired')
        const soonList = await listDomains(app, cookie, { status: 'expiring_soon' })
        expect(soonList.total).toBe(2)
        expect(soonList.today).toBe('2026-12-31')
        expect(soonList.domains.every((domain) => domain.status === 'expiring_soon')).toBe(true)

        const paged = await listDomains(app, cookie, { page: 2, pageSize: 2 })
        expect(paged.total).toBe(4)
        expect(paged.domains.map((domain) => domain.name)).toEqual([
          'boundary.example',
          'active.example',
        ])

        const single = await send(app, `/api/domains/${today.id}`, {}, cookie)
        expect(single.status).toBe(200)
        expect(await single.json()).toMatchObject({
          name: 'today.example',
          status: 'expiring_soon',
        })

        // 上海零点（UTC 16:00）：同一天整体切到 2027-01-01，不出现筛选与状态混用旧新日期。
        clock.set('2026-12-31T16:00:00.000Z')
        expect(await namesFor({ status: 'expired' })).toEqual(['expired.example', 'today.example'])
        expect(await namesFor({ status: 'expiring_soon' })).toEqual([
          'boundary.example',
          'active.example',
        ])
        expect(await namesFor({ status: 'active' })).toEqual([])
        const afterExpired = await listDomains(app, cookie, { status: 'expired' })
        expect(afterExpired.total).toBe(2)
        expect(afterExpired.today).toBe('2027-01-01')
        expect(afterExpired.domains.every((domain) => domain.status === 'expired')).toBe(true)

        const refreshed = await send(app, `/api/domains/${today.id}`, {}, cookie)
        expect(refreshed.status).toBe(200)
        expect(await refreshed.json()).toMatchObject({ status: 'expired' })

        const patched = await send(
          app,
          `/api/domains/${boundary.id}`,
          { method: 'PATCH', body: { expires_on: '2027-02-01' } },
          cookie,
        )
        expect(patched.status).toBe(200)
        expect(await patched.json()).toMatchObject({ status: 'active' })
        expect(await namesFor({ status: 'active' })).toEqual(['boundary.example'])

        const newDay = await createDomain(app, cookie, {
          name: 'newday.example',
          expires_on: '2027-02-01',
        })
        expect(newDay.status).toBe('active')
      },
      slowTimeout,
    )

    it(
      'returns the shared today snapshot on filtered, paginated and empty list responses',
      async () => {
        const clock = createClock('2026-12-31T15:59:59.000Z') // Shanghai 2026-12-31 23:59:59
        const setup = await setupApp(createFixture, clock.now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup

        const expired = await createDomain(app, cookie, {
          name: 'snapshot-expired.example',
          expires_on: '2026-12-31',
        })
        const soon = await createDomain(app, cookie, {
          name: 'snapshot-soon.example',
          expires_on: '2027-01-30',
        })
        const boundary = await createDomain(app, cookie, {
          name: 'snapshot-boundary.example',
          expires_on: '2027-01-31',
        })
        const active = await createDomain(app, cookie, {
          name: 'snapshot-active.example',
          expires_on: '2027-02-01',
        })
        expect(expired.status).toBe('expiring_soon')
        expect(soon.status).toBe('expiring_soon')
        expect(boundary.status).toBe('active')
        expect(active.status).toBe('active')

        const beforeMidnightExpired = await listDomains(app, cookie, { status: 'expired' })
        expect(beforeMidnightExpired).toMatchObject({
          today: '2026-12-31',
          total: 0,
          domains: [],
          page: 1,
          pageSize: 20,
        })
        const beforeSoon = await listDomains(app, cookie, { status: 'expiring_soon' })
        expect(beforeSoon.today).toBe('2026-12-31')
        expect(beforeSoon.total).toBe(2)
        expect(beforeSoon.domains.map((domain) => domain.name)).toEqual([
          'snapshot-expired.example',
          'snapshot-soon.example',
        ])
        expect(beforeSoon.domains.every((domain) => domain.status === 'expiring_soon')).toBe(true)
        const beforeActive = await listDomains(app, cookie, { status: 'active' })
        expect(beforeActive.today).toBe('2026-12-31')
        expect(beforeActive.total).toBe(2)
        expect(beforeActive.domains.map((domain) => domain.name)).toEqual([
          'snapshot-boundary.example',
          'snapshot-active.example',
        ])

        clock.set('2026-12-31T16:00:00.000Z') // Shanghai 2027-01-01 00:00:00
        const afterExpired = await listDomains(app, cookie, { status: 'expired' })
        expect(afterExpired.today).toBe('2027-01-01')
        expect(afterExpired.total).toBe(1)
        expect(afterExpired.domains[0]).toMatchObject({
          name: 'snapshot-expired.example',
          expires_on: '2026-12-31',
          status: 'expired',
        })
        const afterSoon = await listDomains(app, cookie, { status: 'expiring_soon' })
        expect(afterSoon.today).toBe('2027-01-01')
        expect(afterSoon.total).toBe(2)
        expect(afterSoon.domains.map((domain) => domain.name)).toEqual([
          'snapshot-soon.example',
          'snapshot-boundary.example',
        ])
        expect(afterSoon.domains[1]).toMatchObject({
          name: 'snapshot-boundary.example',
          expires_on: '2027-01-31',
          status: 'expiring_soon',
        })
        const afterActive = await listDomains(app, cookie, { status: 'active' })
        expect(afterActive.today).toBe('2027-01-01')
        expect(afterActive.domains.map((domain) => domain.name)).toEqual([
          'snapshot-active.example',
        ])
        const emptyAfter = await listDomains(app, cookie, { q: 'no-such-domain' })
        expect(emptyAfter).toEqual({
          today: '2027-01-01',
          domains: [],
          total: 0,
          page: 1,
          pageSize: 20,
        })

        // 反向：同一请求的筛选、合计、DTO 与 today 始终来自一个快照。
        clock.set('2026-12-31T15:59:59.000Z')
        const reverseSoon = await listDomains(app, cookie, { status: 'expiring_soon' })
        expect(reverseSoon.today).toBe('2026-12-31')
        expect(reverseSoon.total).toBe(2)
        expect(reverseSoon.domains.every((domain) => domain.status === 'expiring_soon')).toBe(true)
        const reverseExpired = await listDomains(app, cookie, { status: 'expired' })
        expect(reverseExpired).toEqual({
          today: '2026-12-31',
          domains: [],
          total: 0,
          page: 1,
          pageSize: 20,
        })
        const reverseActive = await listDomains(app, cookie, { status: 'active' })
        expect(reverseActive.today).toBe('2026-12-31')
        expect(reverseActive.domains.map((domain) => domain.name)).toEqual([
          'snapshot-boundary.example',
          'snapshot-active.example',
        ])
      },
      slowTimeout,
    )

    it(
      'keeps stored year 0000 and 9999 domain dates readable without NaN in list responses',
      async () => {
        const clock = createClock('2026-12-28T10:00:00.000Z')
        const setup = await setupApp(createFixture, clock.now, 'UTC')
        fixture = setup.fixture
        const { app, cookie } = setup

        const ancient = await createDomain(app, cookie, {
          name: 'ancient.example',
          expires_on: '0000-01-01',
          registered_on: '0000-01-01',
        })
        const future = await createDomain(app, cookie, {
          name: 'future.example',
          expires_on: '9999-12-31',
          registered_on: '0000-02-28',
        })
        expect(ancient).toMatchObject({
          expires_on: '0000-01-01',
          registered_on: '0000-01-01',
          status: 'expired',
        })
        expect(future).toMatchObject({
          expires_on: '9999-12-31',
          registered_on: '0000-02-28',
          status: 'active',
        })
        const listResponse = await send(app, '/api/domains', {}, cookie)
        expect(listResponse.status).toBe(200)
        const text = await listResponse.text()
        expect(text).not.toContain('NaN')
        const list = JSON.parse(text) as DomainListDto
        expect(list.today).toBe('2026-12-28')
        expect(list.domains.map((domain) => [domain.name, domain.status])).toEqual([
          ['ancient.example', 'expired'],
          ['future.example', 'active'],
        ])
      },
      slowTimeout,
    )

    it(
      'keeps UTC midnight stable under UTC+8 and handles negative, +14 and non-hour offsets',
      async () => {
        const clock = createClock('2026-12-31T23:59:59.000Z') // Shanghai 2027-01-01 07:59:59
        const setup = await setupApp(createFixture, clock.now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup

        const expired = await createDomain(app, cookie, {
          name: 'utc-zero-expired.example',
          expires_on: '2026-12-31',
        })
        const soon = await createDomain(app, cookie, {
          name: 'utc-zero-soon.example',
          expires_on: '2027-01-31',
        })
        expect(expired.status).toBe('expired')
        expect(soon.status).toBe('expiring_soon')
        clock.set('2027-01-01T00:00:00.000Z') // 上海 08:00，当地日期仍是 2027-01-01
        const afterUtcMidnight = await listDomains(app, cookie, { q: 'utc-zero' })
        expect(afterUtcMidnight.total).toBe(2)
        expect(afterUtcMidnight.domains.find((d) => d.name === expired.name)?.status).toBe(
          'expired',
        )
        expect(afterUtcMidnight.domains.find((d) => d.name === soon.name)?.status).toBe(
          'expiring_soon',
        )

        const cases = [
          {
            label: 'kolkata',
            zone: 'Asia/Kolkata',
            before: '2026-06-01T18:29:59.000Z',
            after: '2026-06-01T18:30:00.000Z',
            beforeDate: '2026-06-01',
          },
          {
            label: 'kiritimati',
            zone: 'Pacific/Kiritimati',
            before: '2026-05-31T09:59:59.000Z',
            after: '2026-05-31T10:00:00.000Z',
            beforeDate: '2026-05-31',
          },
          {
            label: 'los-angeles',
            zone: 'America/Los_Angeles',
            before: '2026-06-01T06:59:59.000Z',
            after: '2026-06-01T07:00:00.000Z',
            beforeDate: '2026-05-31',
          },
        ] as const

        for (const item of cases) {
          clock.set(item.before)
          expect(localDateAt(Date.parse(item.before), { kind: 'iana', name: item.zone })).toBe(
            item.beforeDate,
          )
          expect(localDateAt(Date.parse(item.after), { kind: 'iana', name: item.zone })).toBe(
            addLocalDays(item.beforeDate, 1),
          )
          await setTimeZone(app, cookie, item.zone)
          const domainName = `offset-${item.label}.example`
          const created = await createDomain(app, cookie, {
            name: domainName,
            expires_on: item.beforeDate,
          })
          expect(created.status, item.label).toBe('expiring_soon')

          clock.set(item.after)
          const single = await send(app, `/api/domains/${created.id}`, {}, cookie)
          expect(single.status, item.label).toBe(200)
          expect((await single.json()).status, item.label).toBe('expired')
          const expiredList = await listDomains(app, cookie, {
            q: domainName,
            status: 'expired',
          })
          expect(expiredList.total, item.label).toBe(1)
          expect(expiredList.domains[0]?.status, item.label).toBe('expired')
          const soonList = await listDomains(app, cookie, {
            q: domainName,
            status: 'expiring_soon',
          })
          expect(soonList.total, item.label).toBe(0)
        }
      },
      slowTimeout,
    )

    it(
      'handles New York 23/25-hour days plus leap-day and year-boundary local dates',
      async () => {
        const clock = createClock('2027-03-15T03:59:59.000Z')
        const setup = await setupApp(createFixture, clock.now, 'America/New_York')
        fixture = setup.fixture
        const { app } = setup
        let cookie = setup.cookie

        const springZone = { kind: 'iana', name: 'America/New_York' } as const
        expect(
          localDayStart('2027-03-15', springZone).getTime() -
            localDayStart('2027-03-14', springZone).getTime(),
        ).toBe(23 * 60 * 60 * 1000)
        expect(
          localDayStart('2027-11-08', springZone).getTime() -
            localDayStart('2027-11-07', springZone).getTime(),
        ).toBe(25 * 60 * 60 * 1000)

        const cases = [
          {
            label: 'spring-forward',
            zone: 'America/New_York',
            before: '2027-03-15T03:59:59.000Z',
            after: '2027-03-15T04:00:00.000Z',
            beforeDate: '2027-03-14',
          },
          {
            label: 'fall-back',
            zone: 'America/New_York',
            before: '2027-11-08T04:59:59.000Z',
            after: '2027-11-08T05:00:00.000Z',
            beforeDate: '2027-11-07',
          },
          {
            label: 'leap-day',
            zone: 'UTC',
            before: '2028-02-29T23:59:59.000Z',
            after: '2028-03-01T00:00:00.000Z',
            beforeDate: '2028-02-29',
          },
          {
            label: 'year-boundary',
            zone: 'UTC',
            before: '2028-12-31T23:59:59.000Z',
            after: '2029-01-01T00:00:00.000Z',
            beforeDate: '2028-12-31',
          },
        ] as const

        for (const item of cases) {
          clock.set(item.before)
          // 会话有效期为 8 小时；跳到下一个（可能相隔数月的）日期后重新登录。
          cookie = await login(app)
          await setTimeZone(app, cookie, item.zone)
          const domainName = `dst-${item.label}.example`
          const created = await createDomain(app, cookie, {
            name: domainName,
            expires_on: item.beforeDate,
          })
          expect(created.status, item.label).toBe('expiring_soon')
          clock.set(item.after)
          const list = await listDomains(app, cookie, { q: domainName, status: 'expired' })
          expect(list.total, item.label).toBe(1)
          expect(list.domains[0]?.status, item.label).toBe('expired')
          const single = await send(app, `/api/domains/${created.id}`, {}, cookie)
          expect(((await single.json()) as { status: string }).status, item.label).toBe('expired')
        }
      },
      slowTimeout,
    )

    it(
      'uses legacy fixed offsets (zero and positive/negative, including non-hour) only as offsets',
      async () => {
        const clock = createClock('2026-12-31T23:59:59.000Z')
        const setup = await setupApp(createFixture, clock.now, 'UTC')
        fixture = setup.fixture
        const { app, cookie } = setup
        const { db } = fixture

        const cases = [
          {
            label: 'zero',
            offset: 0,
            before: '2026-12-31T23:59:59.000Z',
            after: '2027-01-01T00:00:00.000Z',
            beforeDate: '2026-12-31',
          },
          {
            label: 'plus480',
            offset: 480,
            before: '2026-06-01T15:59:59.000Z',
            after: '2026-06-01T16:00:00.000Z',
            beforeDate: '2026-06-01',
          },
          {
            label: 'minus300',
            offset: -300,
            before: '2026-06-01T04:59:59.000Z',
            after: '2026-06-01T05:00:00.000Z',
            beforeDate: '2026-05-31',
          },
          {
            label: 'plus345',
            offset: 345,
            before: '2026-06-01T18:14:59.000Z',
            after: '2026-06-01T18:15:00.000Z',
            beforeDate: '2026-06-01',
          },
        ] as const

        for (const item of cases) {
          clock.set(item.before)
          await setLegacyOffset(db, item.offset, clock.now().toISOString())
          expect(
            localDateAt(Date.parse(item.before), {
              kind: 'fixed-offset',
              offsetMinutes: item.offset,
            }),
            item.label,
          ).toBe(item.beforeDate)
          const domainName = `legacy-${item.label}.example`
          const created = await createDomain(app, cookie, {
            name: domainName,
            expires_on: item.beforeDate,
          })
          expect(created.status, item.label).toBe('expiring_soon')

          clock.set(item.after)
          const list = await listDomains(app, cookie, { q: domainName, status: 'expired' })
          expect(list.total, item.label).toBe(1)
          expect(list.domains[0]?.status, item.label).toBe('expired')
          const single = await send(app, `/api/domains/${created.id}`, {}, cookie)
          expect(((await single.json()) as { status: string }).status, item.label).toBe('expired')
        }
      },
      slowTimeout,
    )

    it(
      'shares one calendar-day snapshot per request when the clock crosses midnight between calls',
      async () => {
        const clock = createClock('2026-12-31T15:59:59.000Z') // Shanghai 2026-12-31 23:59:59
        const sequence: Date[] = []
        const now = () => sequence.shift() ?? clock.now()
        const setup = await setupApp(createFixture, now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup

        const existing = await createDomain(app, cookie, {
          name: 'snapshot.example',
          expires_on: '2026-12-31',
        })
        expect(existing.status).toBe('expiring_soon')

        // 前两次 now() 用于鉴权（列表路径的守卫）；之后给领域服务交替返回零点
        // 前后两个时刻：若筛选边界、total 与 DTO 状态各自调用 now()，结果会矛盾。
        const before = new Date('2026-12-31T15:59:59.000Z')
        const after = new Date('2026-12-31T16:00:00.000Z')
        const alternatingAfterAuth = () => [
          after,
          after,
          ...Array.from({ length: 8 }, (_, index) => (index % 2 === 0 ? after : before)),
        ]

        sequence.push(...alternatingAfterAuth())
        const filtered = await listDomains(app, cookie, { status: 'expired' })
        expect(filtered.total).toBe(1)
        expect(filtered.domains).toHaveLength(1)
        expect(filtered.domains[0]?.status).toBe('expired')

        sequence.length = 0
        sequence.push(...alternatingAfterAuth())
        const created = await createDomain(app, cookie, {
          name: 'snapshot-created.example',
          expires_on: '2026-12-31',
        })
        expect(created.status).toBe('expired')
      },
      slowTimeout,
    )

    it(
      'returns structured redacted errors for a corrupted timezone and never writes through it',
      async () => {
        const clock = createClock('2026-12-30T10:00:00.000Z')
        const setup = await setupApp(createFixture, clock.now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup
        const { db } = fixture

        const patchTarget = await createDomain(app, cookie, {
          name: 'patch-target.example',
          expires_on: '2027-01-10',
        })
        const deleteTarget = await createDomain(app, cookie, {
          name: 'delete-target.example',
          expires_on: '2027-01-10',
        })
        const batchTarget = await createDomain(app, cookie, {
          name: 'batch-target.example',
          expires_on: '2027-01-10',
        })
        const domainsBefore = await countRows(db, 'domains')
        const logsBefore = await countRows(db, 'operation_log')
        const secret = 'SECRET-BROKEN-TIMEZONE'
        const raw = JSON.stringify({ broken: secret })
        await appSettings(db).set(SYSTEM_TIME_ZONE_KEY, raw, clock.now().toISOString())

        const assertCorrupted = async (response: Response) => {
          expect(response.status).toBe(500)
          const text = await response.text()
          expect(JSON.parse(text)).toEqual({ error: 'system_timezone_corrupted' })
          expect(text).not.toContain(secret)
          expect(text).not.toContain('broken')
        }

        await assertCorrupted(await send(app, '/api/domains', {}, cookie))
        await assertCorrupted(await send(app, `/api/domains/${patchTarget.id}`, {}, cookie))
        await assertCorrupted(
          await post(
            app,
            '/api/domains',
            { name: 'blocked.example', expires_on: '2027-01-10' },
            cookie,
          ),
        )
        await assertCorrupted(
          await send(
            app,
            `/api/domains/${patchTarget.id}`,
            { method: 'PATCH', body: { notes: 'should-not-write' } },
            cookie,
          ),
        )

        expect(await countRows(db, 'domains')).toBe(domainsBefore)
        expect(await countRows(db, 'operation_log')).toBe(logsBefore)
        const patchRow = await db.all<{ notes: string | null }>(
          'SELECT notes FROM domains WHERE id = ?',
          [patchTarget.id],
        )
        expect(patchRow[0]?.notes).toBeNull()
        const stored = await db.all<{ value: string }>(
          'SELECT value FROM app_settings WHERE key = ?',
          [SYSTEM_TIME_ZONE_KEY],
        )
        expect(stored[0]?.value).toBe(raw)

        // 不需要时区派生的操作不增加失败条件。
        const deleted = await send(
          app,
          `/api/domains/${deleteTarget.id}`,
          { method: 'DELETE' },
          cookie,
        )
        expect(deleted.status).toBe(204)
        const batchDeleted = await post(
          app,
          '/api/domains/batch-delete',
          { domainIds: [{ id: batchTarget.id, name: batchTarget.name }] },
          cookie,
        )
        expect(batchDeleted.status).toBe(200)
        expect(await batchDeleted.json()).toEqual({ deletedCount: 1 })
        const tags = await send(app, '/api/tags', {}, cookie)
        expect(tags.status).toBe(200)
        const sites = await send(app, '/api/domain-sites', {}, cookie)
        expect(sites.status).toBe(200)
        expect(await countRows(db, 'domains')).toBe(1)
      },
      slowTimeout,
    )

    it(
      'returns structured errors when timezone storage cannot be read, without writing or blocking deletes',
      async () => {
        const clock = createClock('2026-12-30T10:00:00.000Z')
        const setup = await setupApp(createFixture, clock.now, 'Asia/Shanghai')
        fixture = setup.fixture
        const { app, cookie } = setup
        const { db } = fixture

        const patchTarget = await createDomain(app, cookie, {
          name: 'unavailable-patch.example',
          expires_on: '2027-01-10',
        })
        const deleteTarget = await createDomain(app, cookie, {
          name: 'unavailable-delete.example',
          expires_on: '2027-01-10',
        })
        const batchTarget = await createDomain(app, cookie, {
          name: 'unavailable-batch.example',
          expires_on: '2027-01-10',
        })
        const domainsBefore = await countRows(db, 'domains')
        await db.run('DROP TABLE app_settings')

        const assertUnavailable = async (response: Response) => {
          expect(response.status).toBe(500)
          const text = await response.text()
          expect(JSON.parse(text)).toEqual({ error: 'system_timezone_unavailable' })
          expect(text).not.toContain('app_settings')
        }

        await assertUnavailable(await send(app, '/api/domains', {}, cookie))
        await assertUnavailable(await send(app, `/api/domains/${patchTarget.id}`, {}, cookie))
        await assertUnavailable(
          await post(
            app,
            '/api/domains',
            { name: 'blocked.example', expires_on: '2027-01-10' },
            cookie,
          ),
        )
        await assertUnavailable(
          await send(
            app,
            `/api/domains/${patchTarget.id}`,
            { method: 'PATCH', body: { notes: 'should-not-write' } },
            cookie,
          ),
        )
        expect(await countRows(db, 'domains')).toBe(domainsBefore)
        const patchRow = await db.all<{ notes: string | null }>(
          'SELECT notes FROM domains WHERE id = ?',
          [patchTarget.id],
        )
        expect(patchRow[0]?.notes).toBeNull()

        const deleted = await send(
          app,
          `/api/domains/${deleteTarget.id}`,
          { method: 'DELETE' },
          cookie,
        )
        expect(deleted.status).toBe(204)
        const batchDeleted = await post(
          app,
          '/api/domains/batch-delete',
          { domainIds: [{ id: batchTarget.id, name: batchTarget.name }] },
          cookie,
        )
        expect(batchDeleted.status).toBe(200)
        expect(await batchDeleted.json()).toEqual({ deletedCount: 1 })
        expect(await countRows(db, 'domains')).toBe(1)
      },
      slowTimeout,
    )
  })
}
