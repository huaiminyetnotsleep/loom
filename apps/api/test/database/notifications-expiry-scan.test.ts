import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '@loom/contracts/domains'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  notificationContentSchema,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { domains, type Database, type SqlValue } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
} from '@loom/database/notifications'
import { createApp } from '../../src/app.js'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { dispatchNotifications } from '../../src/modules/notifications/dispatcher.js'
import {
  findLatestReminderMoment,
  runDomainExpiryScan,
} from '../../src/modules/notifications/expiry-scan.js'
import {
  createNotificationService,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import {
  SYSTEM_TIME_ZONE_CORRUPTED_WARNING,
  SYSTEM_TIME_ZONE_KEY,
} from '../../src/modules/system-settings/service.js'
import type { OperationLogCleanupController } from '../../src/modules/operation-logs/service.js'
import {
  applyFixtureMigrations,
  cookieOf,
  d1Fixture,
  post,
  send,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const T0 = '2026-12-27T00:00:00.000Z'
const TEST_PASSWORD = 'test-password-123'
const TEST_SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

const disabledCleanup: OperationLogCleanupController = {
  async run() {
    return { ok: true, cutoff: null, deleted: 0, batches: 0, complete: true }
  },
  async maybeRunOnAccess() {
    return null
  },
}

const settings = (overrides: Partial<NotificationSettings> = {}): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  enabled: true,
  ...overrides,
})

const setSettings = (db: Database, value: NotificationSettings) =>
  appSettings(db).set(NOTIFICATION_SETTINGS_KEY, JSON.stringify(value), T0)

const setSystemTimeZone = (db: Database, name: string) =>
  appSettings(db).set(SYSTEM_TIME_ZONE_KEY, JSON.stringify(name), T0)

const createChannel = (
  db: Database,
  name: string,
  enabled = true,
  type: 'webhook' | 'telegram' = 'webhook',
) =>
  notificationChannels(db).create(
    {
      type,
      name,
      config_encrypted: 'encrypted-config',
      hint: '****1234',
      enabled,
    },
    T0,
  )

const createWebhookChannel = async (db: Database, name = 'Webhook 渠道') => {
  const key = await getOrCreateNotificationConfigKey(db, T0)
  if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
  const encrypted = await encryptNotificationConfig(
    { url: 'https://hooks.example.com/notify' },
    key.key,
  )
  return notificationChannels(db).create(
    {
      type: 'webhook',
      name,
      config_encrypted: encrypted,
      hint: '****1234',
      enabled: true,
    },
    T0,
  )
}

interface FetchCall {
  url: string
  init: RequestInit
}

const createFakeFetch = () => {
  const calls: FetchCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init: init ?? {} })
    return new Response('{}', { status: 200 })
  }
  return { fetch: fetchImpl, calls }
}

const addDomain = (db: Database, name: string, expiresOn: string) =>
  domains(db).create({
    name,
    expires_on: expiresOn,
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
  })

interface RecordRow {
  id: number
  channel_id: number
  event_type: string
  event_key: string
  payload: string
  status: string
  attempts: number
  next_attempt_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
  sent_at: string | null
}

const recordsOf = (db: Database) =>
  db.all<RecordRow>(
    'SELECT id, channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at FROM notification_records ORDER BY id',
  )

const parseJson = <T>(text: string): T => JSON.parse(text)

const payloadOf = (row: RecordRow): NotificationContent =>
  notificationContentSchema.parse(JSON.parse(row.payload))

/** 以 today 为基准，生成剩余 daysLeft 天的到期日。 */
const expiryFor = (today: string, daysLeft: number) => addDays(today, daysLeft)

const ianaZone = (name: string): EffectiveTimeZone => ({ kind: 'iana', name })
const fixedZone = (offsetMinutes: number): EffectiveTimeZone => ({
  kind: 'fixed-offset',
  offsetMinutes,
})

const reminderAt = (nowIso: string, timeZone: EffectiveTimeZone, reminderTime: string) => {
  const moment = findLatestReminderMoment(Date.parse(nowIso), timeZone, reminderTime)
  return { localDate: moment.localDate, reminder: new Date(moment.reminderMs).toISOString() }
}

describe('findLatestReminderMoment', () => {
  it('shifts New York spring-forward gaps and picks the first occurrence in the fall overlap', () => {
    const newYork = ianaZone('America/New_York')
    expect(reminderAt('2026-03-08T07:30:00.000Z', newYork, '02:30')).toEqual({
      localDate: '2026-03-08',
      reminder: '2026-03-08T07:30:00.000Z',
    })
    expect(reminderAt('2026-03-08T07:29:59.999Z', newYork, '02:30')).toEqual({
      localDate: '2026-03-07',
      reminder: '2026-03-07T07:30:00.000Z',
    })
    expect(reminderAt('2026-11-01T06:30:00.000Z', newYork, '01:30')).toEqual({
      localDate: '2026-11-01',
      reminder: '2026-11-01T05:30:00.000Z',
    })
    expect(reminderAt('2026-11-01T05:29:59.999Z', newYork, '01:30')).toEqual({
      localDate: '2026-10-31',
      reminder: '2026-10-31T05:30:00.000Z',
    })
  })

  it('shifts a 30-minute Lord Howe gap forward and uses the first fall occurrence', () => {
    const lordHowe = ianaZone('Australia/Lord_Howe')
    expect(reminderAt('2024-10-05T15:45:00.000Z', lordHowe, '02:15')).toEqual({
      localDate: '2024-10-06',
      reminder: '2024-10-05T15:45:00.000Z',
    })
    expect(reminderAt('2024-10-05T15:44:59.999Z', lordHowe, '02:15')).toEqual({
      localDate: '2024-10-05',
      reminder: '2024-10-04T15:45:00.000Z',
    })
    expect(reminderAt('2024-04-06T15:30:00.000Z', lordHowe, '01:45')).toEqual({
      localDate: '2024-04-07',
      reminder: '2024-04-06T14:45:00.000Z',
    })
  })

  it('preserves the nominal date across a midnight gap and prefers a real local day to a skipped day', () => {
    const toronto = ianaZone('America/Toronto')
    expect(reminderAt('1919-03-31T04:44:00.000Z', toronto, '23:45')).toEqual({
      localDate: '1919-03-29',
      reminder: '1919-03-30T04:45:00.000Z',
    })
    expect(reminderAt('1919-03-31T04:45:00.000Z', toronto, '23:45')).toEqual({
      localDate: '1919-03-30',
      reminder: '1919-03-31T04:45:00.000Z',
    })

    const apia = ianaZone('Pacific/Apia')
    expect(reminderAt('2011-12-30T18:59:59.999Z', apia, '09:00')).toEqual({
      localDate: '2011-12-29',
      reminder: '2011-12-29T19:00:00.000Z',
    })
    expect(reminderAt('2011-12-30T19:00:00.000Z', apia, '09:00')).toEqual({
      localDate: '2011-12-31',
      reminder: '2011-12-30T19:00:00.000Z',
    })
  })

  it('resolves fixed offsets including zero and 45 minutes without timezone lookup', () => {
    expect(reminderAt('2026-12-27T03:15:00.000Z', fixedZone(345), '09:00')).toEqual({
      localDate: '2026-12-27',
      reminder: '2026-12-27T03:15:00.000Z',
    })
    expect(reminderAt('2026-12-27T03:14:59.999Z', fixedZone(345), '09:00')).toEqual({
      localDate: '2026-12-26',
      reminder: '2026-12-26T03:15:00.000Z',
    })
    expect(reminderAt('2026-12-27T00:00:00.000Z', fixedZone(0), '00:00')).toEqual({
      localDate: '2026-12-27',
      reminder: '2026-12-27T00:00:00.000Z',
    })
    expect(() =>
      findLatestReminderMoment(Date.parse('2026-12-27T00:00:00.000Z'), fixedZone(0), '24:00'),
    ).toThrow(RangeError)
  })
})

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]
for (const [name, createFixture] of fixtures) {
  describe(`${name} domain expiry scan`, () => {
    let fixture: Fixture

    afterEach(async () => {
      vi.restoreAllMocks()
      await fixture.close()
    })

    const slowTimeout = createFixture === d1Fixture ? { timeout: 30_000 } : {}

    it(
      'skips when the master switch is off',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ enabled: false }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result).toEqual({ status: 'skipped', reason: 'disabled' })
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'rejects an invalid scan time',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await expect(runDomainExpiryScan(fixture.db, new Date(Number.NaN))).rejects.toThrow(
          RangeError,
        )
      },
      slowTimeout.timeout,
    )

    it(
      'skips before the reminder time as too late and runs exactly at it',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T08:59:59.999Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const exact = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))
        expect(exact).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
      },
      slowTimeout.timeout,
    )

    it(
      'builds the digest ordered by days left for enabled channels only',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(
          fixture.db,
          settings({ reminderTime: '09:00', tzOffset: 0, siteUrl: 'https://loom.example' }),
        )
        const first = await createChannel(fixture.db, '启用的 Webhook')
        const second = await createChannel(fixture.db, '启用的 Telegram', true, 'telegram')
        await createChannel(fixture.db, '停用的渠道', false)

        await addDomain(fixture.db, 'far.example', expiryFor('2026-12-27', 31))
        await addDomain(fixture.db, 'soon.example', expiryFor('2026-12-27', 3))
        await addDomain(fixture.db, 'today.example', expiryFor('2026-12-27', 0))
        await addDomain(fixture.db, 'overdue.example', expiryFor('2026-12-27', -2))
        await addDomain(fixture.db, 'tomorrow.example', expiryFor('2026-12-27', 1))
        await addDomain(fixture.db, 'edge.example', expiryFor('2026-12-27', 14))

        const now = new Date('2026-12-27T10:00:00.000Z')
        const result = await runDomainExpiryScan(fixture.db, now)
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 5,
          inserted: 2,
        })

        const expected: NotificationContent = {
          title: '域名到期提醒（共 5 个）',
          lines: [
            'overdue.example：已过期 2 天',
            'today.example：今天到期',
            'tomorrow.example：还有 1 天到期',
            'soon.example：还有 3 天到期',
            'edge.example：还有 14 天到期',
          ],
          url: 'https://loom.example/',
        }
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.channel_id)).toEqual([first.id, second.id])
        for (const row of rows) {
          expect(row.event_type).toBe('domain_expiry_digest')
          expect(row.event_key).toBe('expiry:v2:2026-12-27')
          expect(row.status).toBe('pending')
          expect(row.attempts).toBe(0)
          expect(row.next_attempt_at).toBe(now.toISOString())
          expect(row.created_at).toBe(now.toISOString())
          expect(row.updated_at).toBe(now.toISOString())
          expect(payloadOf(row)).toEqual(expected)
          expect(row.payload).toBe(JSON.stringify(expected))
        }
      },
      slowTimeout.timeout,
    )

    it(
      'omits the link when no site url is configured',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', siteUrl: null }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'today.example', expiryFor('2026-12-27', 0))

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result.status).toBe('completed')
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(JSON.parse(rows[0].payload)).not.toHaveProperty('url')
        expect(payloadOf(rows[0])).toEqual({
          title: '域名到期提醒（共 1 个）',
          lines: ['today.example：今天到期'],
        })
        expect(rows[0].payload).toBe(
          JSON.stringify({
            title: '域名到期提醒（共 1 个）',
            lines: ['today.example：今天到期'],
          }),
        )
      },
      slowTimeout.timeout,
    )

    it(
      'reminds exactly on the contract milestone and daily-window boundaries',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        const today = '2026-12-27'
        const days = [31, 30, 15, 14, 8, 7, 0, -1, -7, -8]
        for (const daysLeft of days) {
          await addDomain(
            fixture.db,
            `d${daysLeft < 0 ? `m${-daysLeft}` : `${daysLeft}`}.example`,
            expiryFor(today, daysLeft),
          )
        }

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 6,
          inserted: 1,
        })
        const content = payloadOf((await recordsOf(fixture.db))[0])
        expect(content.title).toBe('域名到期提醒（共 6 个）')
        expect(content.lines).toEqual([
          'dm7.example：已过期 7 天',
          'dm1.example：已过期 1 天',
          'd0.example：今天到期',
          'd7.example：还有 7 天到期',
          'd14.example：还有 14 天到期',
          'd30.example：还有 30 天到期',
        ])
      },
      slowTimeout.timeout,
    )

    it(
      'skips when no domain is due today',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        const today = '2026-12-27'
        for (const daysLeft of [31, 15, 8, -8]) {
          await addDomain(fixture.db, `none${daysLeft}.example`, expiryFor(today, daysLeft))
        }

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'is idempotent within the catch-up window and reports already reminded',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        const channel = await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const morning = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T08:00:00.000Z'))
        expect(morning).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const afterFirst = await recordsOf(fixture.db)

        const again = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))
        expect(again).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const later = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T14:00:00.000Z'))
        expect(later).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const afterLater = await recordsOf(fixture.db)
        expect(afterLater).toHaveLength(1)
        expect(afterLater[0]).toEqual(afterFirst[0])
        expect(afterLater[0]?.channel_id).toBe(channel.id)
        expect(afterLater[0]?.created_at).toBe('2026-12-27T09:00:00.000Z')
        expect(afterLater[0]?.updated_at).toBe('2026-12-27T09:00:00.000Z')
        expect(afterLater[0]?.event_key).toBe('expiry:v2:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'uses the configured timezone local reminder date for days left and the v2 event key',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // 东八区：UTC 2026-12-26 23:30 已是本地 2026-12-27 07:30。
        await setSettings(fixture.db, settings({ reminderTime: '07:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        // 目标提醒时刻是本地 12-27 07:00（UTC 12-26 23:00）；按本地提醒日期 12-27 计算正好 30 天，
        // 若误用 UTC 日期会变成 31 天而漏发；事件键也使用本地提醒日期。
        await addDomain(fixture.db, 'east.example', '2027-01-26')

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-26T22:50:00.000Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-26T23:30:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows[0].event_key).toBe('expiry:v2:2026-12-27')
        expect(rows[0].event_key).not.toBe('expiry:2026-12-26')
        expect(payloadOf(rows[0]).lines).toEqual(['east.example：还有 30 天到期'])
      },
      slowTimeout.timeout,
    )
    it(
      'handles negative offsets across the UTC date boundary',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // UTC-5：UTC 2026-12-27 04:00 是本地 2026-12-26 23:00；UTC 13:59 是本地 08:59。
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: -300 }))
        await createChannel(fixture.db, '西五区')
        // 目标提醒时刻是本地 12-27 09:00（UTC 12-27 14:00），按本地提醒日期正好 30 天。
        await addDomain(fixture.db, 'west.example', '2027-01-26')

        const before = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T13:59:00.000Z'))
        expect(before).toEqual({ status: 'skipped', reason: 'too_late' })

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T14:00:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:v2:2026-12-27')

        // 本地 2026-12-27 21:00 已超过当天 09:00 提醒时刻 12 小时：太晚，不补发。
        await fixture.db.run('DELETE FROM notification_records')
        await addDomain(fixture.db, 'next.example', '2027-01-27')
        const late = await runDomainExpiryScan(fixture.db, new Date('2026-12-28T02:00:00.000Z'))
        expect(late).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'handles a negative eight-hour offset and keys the digest by local reminder date',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // UTC-8：UTC 2026-12-27 07:00 是本地 2026-12-26 23:00；UTC 08:00 已是本地 2026-12-27 00:00。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: -480 }))
        await createChannel(fixture.db, '西八区')
        await addDomain(fixture.db, 'west8.example', expiryFor('2026-12-26', 30))

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T06:59:59.999Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const exact = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T07:00:00.000Z'))
        expect(exact).toEqual({
          status: 'completed',
          localDate: '2026-12-26',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0].event_key).toBe('expiry:v2:2026-12-26')
        expect(rows[0].event_key).not.toBe('expiry:2026-12-27')
        expect(payloadOf(rows[0]).lines).toEqual(['west8.example：还有 30 天到期'])

        // 跨过本地午夜进入 2026-12-27 00:00，当天 23:00 还没到：最近提醒仍是前一天 23:00，
        // 但该本地日期已经提醒过，跳过。
        const nextDay = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T08:00:00.000Z'))
        expect(nextDay).toEqual({ status: 'skipped', reason: 'already_reminded' })
        expect(await recordsOf(fixture.db)).toHaveLength(1)
      },
      slowTimeout.timeout,
    )
    it(
      'reminds the 30-day milestone only once around local midnight',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '23:55', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        const dayBefore = await runDomainExpiryScan(
          fixture.db,
          new Date('2026-12-26T23:55:00.000Z'),
        )
        expect(dayBefore).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const afterMidnight = await runDomainExpiryScan(
          fixture.db,
          new Date('2026-12-27T00:00:00.000Z'),
        )
        expect(afterMidnight).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const due = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:55:00.000Z'))
        expect(due).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(row).lines).toEqual(['milestone.example：还有 30 天到期'])
        expect(
          rows.filter((item) =>
            payloadOf(item).lines.some((line) => line.includes('还有 30 天到期')),
          ),
        ).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'keys the 30-day milestone by positive-offset local date and does not repeat it on the next local day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '03:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 08:00（UTC 2026-12-27 00:00），目标提醒是本地 12-27 03:00（UTC 12-26 19:00），
        // 剩余天数按本地 12-27 计算正好 30（若按 UTC 12-26 会是 31 而漏发），处于 6 小时补发窗口内。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T00:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(row).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 本地 2026-12-28 03:00（UTC 2026-12-27 19:00），目标提醒属于新的本地日期 12-28：
        // 剩余 29 天不在提醒节点与每日窗口内，不再提醒。
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T19:00:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toHaveLength(1)
        expect(
          (await recordsOf(fixture.db)).filter((item) =>
            payloadOf(item).lines.some((line) => line.includes('还有 30 天到期')),
          ),
        ).toHaveLength(1)
      },
      slowTimeout.timeout,
    )
    it(
      'keys the 30-day milestone by a half-hour offset local date and applies the window on the next day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '00:00', tzOffset: 330 }))
        await createChannel(fixture.db, '半时区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 05:30（UTC 2026-12-27 00:00），目标提醒是本地 12-27 00:00（UTC 12-26 18:30），
        // 按本地日期计算正好 30 天，在补发窗口内。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T00:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(row).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 本地 2026-12-28 00:00（UTC 2026-12-27 18:30），目标提醒属于新的本地日期 12-28，
        // 剩余 29 天不满足提醒规则。
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T18:30:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toHaveLength(1)
      },
      slowTimeout.timeout,
    )
    it(
      'does not remind the 30-day milestone twice when the reminder time changes on the same local day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 09:00（UTC 2026-12-27 01:00）：准点提醒。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows).toHaveLength(1)
        const firstRow = firstRows[0]
        if (!firstRow) throw new Error('record missing')
        expect(firstRow.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 同一提醒日期把时间改早到 08:00：本地 2026-12-27 09:05 的最近提醒仍是 12-27 08:00，
        // 目标提醒日期和有效汇总都存在，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '08:00', tzOffset: 480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:05:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
      },
      slowTimeout.timeout,
    )
    it(
      'does not remind the 14-day milestone twice when the reminder time changes on the same local day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-10')

        // 本地 2026-12-27 09:00（UTC 2026-12-27 01:00）：准点提醒。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows).toHaveLength(1)
        const firstRow = firstRows[0]
        if (!firstRow) throw new Error('record missing')
        expect(firstRow.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 14 天到期'])

        // 同一提醒日期把时间改早到 08:00：本地 2026-12-27 09:05 仍对应 12-27，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '08:00', tzOffset: 480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:05:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
      },
      slowTimeout.timeout,
    )
    it(
      'applies the new local date and window when the reminder time crosses to another day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '跨日')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')
        await addDomain(fixture.db, 'daily.example', '2027-01-03')

        // 本地 2026-12-27 09:00（UTC 2026-12-27 01:00）：30 天里程碑与 7 天每日窗口都命中。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 2,
          inserted: 1,
        })
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows[0]?.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(firstRows[0]).lines).toEqual([
          'daily.example：还有 7 天到期',
          'milestone.example：还有 30 天到期',
        ])

        // 把提醒时间改到 00:30，本地 2026-12-28 00:30（UTC 2026-12-27 16:30）属于新的提醒日期：
        // 每日窗口命中 6 天，30 天里程碑剩余 29 天不再命中，生成新日期的汇总。
        await setSettings(fixture.db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T16:30:00.000Z'))
        expect(second).toEqual({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-12-27',
          'expiry:v2:2026-12-28',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['daily.example：还有 6 天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'crosses to the new local reminder date and applies its window after switching from +480 to UTC',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        await createChannel(fixture.db, '跨时区')
        await addDomain(fixture.db, 'daily.example', '2027-01-03')

        // 本地 2026-12-28 00:30（UTC 2026-12-27 16:30）：按本地日期 12-28 还剩 6 天，落在每日窗口。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T16:30:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows).toHaveLength(1)
        const firstRow = firstRows[0]
        if (!firstRow) throw new Error('record missing')
        expect(firstRow.event_key).toBe('expiry:v2:2026-12-28')
        expect(payloadOf(firstRow).lines).toEqual(['daily.example：还有 6 天到期'])

        // 时区改成 UTC，提醒时间 23:00：UTC 2026-12-27 23:00 的本地日期是 12-27，
        // 属于另一个提醒日期；按新日期还剩 7 天仍在窗口内，应生成 12-27 的新汇总。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: 0 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:00:00.000Z'))
        expect(second).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-12-28',
          'expiry:v2:2026-12-27',
        ])
        expect(rows[0]).toEqual(firstRow)
        expect(payloadOf(rows[1]).lines).toEqual(['daily.example：还有 7 天到期'])
      },
      slowTimeout.timeout,
    )
    it(
      'treats the timezone-switch result as the new local reminder date and applies its window',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '跨时区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 09:00（UTC 2026-12-27 01:00）：准点提醒 30 天里程碑。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:00:00.000Z'))
        expect(first).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows).toHaveLength(1)
        const firstRow = firstRows[0]
        if (!firstRow) throw new Error('record missing')
        expect(firstRow.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 时区改成 UTC-8，提醒时间 23:00：本地 2026-12-26 23:00（UTC 2026-12-27 07:00），
        // 新的本地提醒日期 12-26 距到期还有 31 天，不在里程碑或每日窗口，跳过且不复用旧日期记录。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: -480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T07:00:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
      },
      slowTimeout.timeout,
    )
    it(
      'builds the same digest for a catch-up run as for an on-time run',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '23:55', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'catchup.example', '2027-01-03')

        const onTime = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:55:00.000Z'))
        expect(onTime).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const onTimeRows = await recordsOf(fixture.db)
        expect(onTimeRows).toHaveLength(1)
        const onTimeRow = onTimeRows[0]
        if (!onTimeRow) throw new Error('record missing')
        expect(onTimeRow.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(onTimeRow).lines).toEqual(['catchup.example：还有 7 天到期'])

        await fixture.db.run('DELETE FROM notification_records')
        const catchUp = await runDomainExpiryScan(fixture.db, new Date('2026-12-28T00:30:00.000Z'))
        expect(catchUp).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const catchUpRows = await recordsOf(fixture.db)
        expect(catchUpRows).toHaveLength(1)
        const catchUpRow = catchUpRows[0]
        if (!catchUpRow) throw new Error('record missing')
        expect(catchUpRow.event_key).toBe(onTimeRow.event_key)
        expect(catchUpRow.payload).toBe(onTimeRow.payload)
        expect(payloadOf(catchUpRow)).toEqual(payloadOf(onTimeRow))
      },
      slowTimeout.timeout,
    )

    it(
      'caps the listed lines at 50 and appends the total count line',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        const today = '2026-12-27'
        for (let index = 1; index <= 55; index += 1) {
          const label = String(index).padStart(2, '0')
          await addDomain(fixture.db, `d${label}.example`, expiryFor(today, 7))
        }

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 55,
          inserted: 1,
        })
        const content = payloadOf((await recordsOf(fixture.db))[0])
        expect(content.title).toBe('域名到期提醒（共 55 个）')
        expect(content.lines).toHaveLength(51)
        expect(content.lines[0]).toBe('d01.example：还有 7 天到期')
        expect(content.lines[49]).toBe('d50.example：还有 7 天到期')
        expect(content.lines[50]).toBe('……等共 55 个域名')
      },
      createFixture === d1Fixture ? 60_000 : undefined,
    )

    it(
      'produces no records when no channel is enabled',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '停用一', false)
        await createChannel(fixture.db, '停用二', false, 'telegram')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 0,
        })
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'handles a 09:30 reminder: skips at 09:25 and sends at 09:30',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:30', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:25:00.000Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const due = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:30:00.000Z'))
        expect(due).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:v2:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'handles a 23:30 reminder: skips at 23:25 and sends at 23:30',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '23:30', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:25:00.000Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const due = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:30:00.000Z'))
        expect(due).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:v2:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'sends the previous day reminder after midnight and skips once it is over six hours late',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '23:55', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'midnight.example', expiryFor('2026-12-28', 3))

        const afterMidnight = await runDomainExpiryScan(
          fixture.db,
          new Date('2026-12-28T00:00:00.000Z'),
        )
        expect(afterMidnight).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(row).title).toBe('域名到期提醒（共 1 个）')

        const tooLate = await runDomainExpiryScan(fixture.db, new Date('2026-12-28T06:01:00.000Z'))
        expect(tooLate).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'catches up when the first run is exactly six hours after the 09:00 reminder',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'catchup.example', expiryFor('2026-12-27', 3))

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T15:00:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:v2:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'skips when the first run is twenty hours after the 09:00 reminder',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'late.example', expiryFor('2026-12-27', 3))

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T20:00:00.000Z'))
        expect(result).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    it(
      'handles a +05:30 offset: skips at local 08:55 and sends at local 09:00',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 330 }))
        await createChannel(fixture.db, '半时区')
        await addDomain(fixture.db, 'half.example', expiryFor('2026-12-27', 3))

        const early = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T03:25:00.000Z'))
        expect(early).toEqual({ status: 'skipped', reason: 'too_late' })
        expect(await recordsOf(fixture.db)).toEqual([])

        const result = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T03:30:00.000Z'))
        expect(result).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:v2:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'revives and sends a cancelled digest after the master switch is turned off and back on',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        const channel = await createWebhookChannel(db)
        await addDomain(db, 'due.example', expiryFor('2026-12-27', 3))

        const firstScanAt = new Date('2026-12-27T09:05:00.000Z')
        expect(await runDomainExpiryScan(db, firstScanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(db)
        expect(firstRows[0]).toMatchObject({
          status: 'pending',
          created_at: firstScanAt.toISOString(),
        })

        await setSettings(db, settings({ enabled: false, reminderTime: '09:00', tzOffset: 0 }))
        expect(await notificationRecords(db).cancelAllPending('2026-12-27T09:06:00.000Z')).toBe(1)
        expect((await recordsOf(db))[0]).toMatchObject({
          status: 'cancelled',
          created_at: firstScanAt.toISOString(),
        })
        await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))

        const rescanAt = new Date('2026-12-27T09:15:00.000Z')
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const revivedRows = await recordsOf(db)
        expect(revivedRows).toHaveLength(1)
        expect(revivedRows[0]).toMatchObject({
          id: firstRows[0]?.id,
          channel_id: channel.id,
          event_key: 'expiry:v2:2026-12-27',
          status: 'pending',
          attempts: 0,
          next_attempt_at: rescanAt.toISOString(),
          last_error: null,
          created_at: rescanAt.toISOString(),
          updated_at: rescanAt.toISOString(),
          sent_at: null,
        })

        const fake = createFakeFetch()
        expect(await dispatchNotifications(db, rescanAt, { limit: 10, fetch: fake.fetch })).toEqual(
          {
            status: 'completed',
            sent: 1,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        )
        expect(fake.calls).toHaveLength(1)
        expect(fake.calls[0]?.url).toBe('https://hooks.example.com/notify')
        expect((await recordsOf(db))[0]).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: rescanAt.toISOString(),
        })
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'skipped',
          reason: 'already_reminded',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'revives and sends a digest cancelled by a channel disable after the channel is re-enabled',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        const channel = await createWebhookChannel(db)
        await addDomain(db, 'due.example', expiryFor('2026-12-27', 3))

        const firstScanAt = new Date('2026-12-27T09:05:00.000Z')
        expect(await runDomainExpiryScan(db, firstScanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(db)
        const disableAt = '2026-12-27T09:06:00.000Z'
        expect(await notificationRecords(db).cancelPendingByChannel(channel.id, disableAt)).toBe(1)
        expect(
          await notificationChannels(db).update(channel.id, { enabled: false }, disableAt),
        ).toMatchObject({ enabled: false })
        expect((await recordsOf(db))[0]).toMatchObject({ status: 'cancelled' })
        expect(
          await notificationChannels(db).update(
            channel.id,
            { enabled: true },
            '2026-12-27T09:10:00.000Z',
          ),
        ).toMatchObject({ enabled: true })

        const rescanAt = new Date('2026-12-27T09:15:00.000Z')
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(db))[0]).toMatchObject({
          id: firstRows[0]?.id,
          status: 'pending',
          attempts: 0,
          created_at: rescanAt.toISOString(),
          updated_at: rescanAt.toISOString(),
        })

        const fake = createFakeFetch()
        expect(await dispatchNotifications(db, rescanAt, { limit: 10, fetch: fake.fetch })).toEqual(
          {
            status: 'completed',
            sent: 1,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        )
        expect(fake.calls).toHaveLength(1)
        expect((await recordsOf(db))[0]).toMatchObject({ status: 'sent', attempts: 1 })
      },
      slowTimeout.timeout,
    )

    it(
      'revives a cancelled digest through the settings service flow',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        let clockMs = Date.parse('2026-12-27T08:00:00.000Z')
        const service = createNotificationService(db, { now: () => new Date(clockMs) })
        const created = await service.createChannel({
          type: 'webhook',
          name: 'Webhook 渠道',
          config: { url: 'https://hooks.example.com/notify' },
        })
        expect(created.ok).toBe(true)
        const enabled = await service.updateSettings(
          settings({ reminderTime: '09:00', tzOffset: 0 }),
        )
        expect(enabled.ok).toBe(true)
        await addDomain(db, 'due.example', expiryFor('2026-12-27', 3))

        const firstScanAt = new Date('2026-12-27T09:05:00.000Z')
        expect(await runDomainExpiryScan(db, firstScanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRow = (await recordsOf(db))[0]
        if (!firstRow) throw new Error('record missing')

        clockMs = Date.parse('2026-12-27T09:06:00.000Z')
        const off = await service.updateSettings(
          settings({ enabled: false, reminderTime: '09:00', tzOffset: 0 }),
        )
        expect(off.ok).toBe(true)
        expect((await recordsOf(db))[0]).toMatchObject({ status: 'cancelled' })

        clockMs = Date.parse('2026-12-27T09:10:00.000Z')
        const backOn = await service.updateSettings(
          settings({ reminderTime: '09:00', tzOffset: 0 }),
        )
        expect(backOn.ok).toBe(true)
        expect((await recordsOf(db))[0]).toMatchObject({ status: 'cancelled' })

        const rescanAt = new Date('2026-12-27T09:15:00.000Z')
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(db))[0]).toMatchObject({
          id: firstRow.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: rescanAt.toISOString(),
          created_at: rescanAt.toISOString(),
          updated_at: rescanAt.toISOString(),
        })

        const fake = createFakeFetch()
        expect(await dispatchNotifications(db, rescanAt, { limit: 10, fetch: fake.fetch })).toEqual(
          {
            status: 'completed',
            sent: 1,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        )
        expect(fake.calls).toHaveLength(1)
        expect((await recordsOf(db))[0]).toMatchObject({ status: 'sent', attempts: 1 })
      },
      slowTimeout.timeout,
    )

    it(
      'revives a digest cancelled by disabling and re-enabling the channel through the service flow',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        let clockMs = Date.parse('2026-12-27T08:00:00.000Z')
        const service = createNotificationService(db, { now: () => new Date(clockMs) })
        const created = await service.createChannel({
          type: 'webhook',
          name: 'Webhook 渠道',
          config: { url: 'https://hooks.example.com/notify' },
        })
        if (!created.ok) throw new Error('channel create failed')
        const channelId = created.value.id
        const enabled = await service.updateSettings(
          settings({ reminderTime: '09:00', tzOffset: 0 }),
        )
        expect(enabled.ok).toBe(true)
        await addDomain(db, 'due.example', expiryFor('2026-12-27', 3))

        const firstScanAt = new Date('2026-12-27T09:05:00.000Z')
        expect(await runDomainExpiryScan(db, firstScanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRow = (await recordsOf(db))[0]
        if (!firstRow) throw new Error('record missing')

        clockMs = Date.parse('2026-12-27T09:06:00.000Z')
        const disabled = await service.patchChannel(String(channelId), { enabled: false })
        expect(disabled.ok).toBe(true)
        const afterDisable = await recordsOf(db)
        expect(afterDisable).toHaveLength(1)
        expect(afterDisable[0]).toMatchObject({ id: firstRow.id, status: 'cancelled' })

        clockMs = Date.parse('2026-12-27T09:10:00.000Z')
        const reEnabled = await service.patchChannel(String(channelId), { enabled: true })
        expect(reEnabled.ok).toBe(true)
        const beforeRescan = await recordsOf(db)
        expect(beforeRescan.map((row) => row.status)).toEqual(['cancelled', 'pending'])

        const rescanAt = new Date('2026-12-27T09:15:00.000Z')
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const revived = (await recordsOf(db)).filter(
          (row) => row.event_type === 'domain_expiry_digest',
        )
        expect(revived).toHaveLength(1)
        expect(revived[0]).toMatchObject({
          id: firstRow.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: rescanAt.toISOString(),
          created_at: rescanAt.toISOString(),
          updated_at: rescanAt.toISOString(),
        })

        const fake = createFakeFetch()
        expect(await dispatchNotifications(db, rescanAt, { limit: 10, fetch: fake.fetch })).toEqual(
          {
            status: 'completed',
            sent: 2,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        )
        expect(fake.calls).toHaveLength(2)
        const titles = fake.calls.map(
          (call) => parseJson<{ data: NotificationContent }>(String(call.init.body)).data.title,
        )
        expect(titles).toContain('域名到期提醒（共 1 个）')
        expect((await recordsOf(db)).every((row) => row.status === 'sent')).toBe(true)
      },
      slowTimeout.timeout,
    )

    it(
      'revives and sends an expired digest within the same reminder day',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        const channel = await createWebhookChannel(db)
        await addDomain(db, 'due.example', expiryFor('2026-12-27', 3))

        const firstScanAt = new Date('2026-12-27T09:05:00.000Z')
        expect(await runDomainExpiryScan(db, firstScanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        const firstRows = await recordsOf(db)
        const firstRow = firstRows[0]
        if (!firstRow) throw new Error('record missing')
        await db.run(
          "UPDATE notification_records SET attempts = 2, last_error = 'network' WHERE id = ?",
          [firstRow.id],
        )
        expect(
          await notificationRecords(db).markExpired(firstRow.id, '2026-12-27T09:06:00.000Z'),
        ).toBe(true)
        expect((await recordsOf(db))[0]).toMatchObject({
          status: 'expired',
          attempts: 2,
          last_error: 'network',
        })

        const rescanAt = new Date('2026-12-27T09:15:00.000Z')
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'completed',
          localDate: '2026-12-27',
          domainCount: 1,
          inserted: 1,
        })
        expect((await recordsOf(db))[0]).toMatchObject({
          id: firstRow.id,
          channel_id: channel.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: rescanAt.toISOString(),
          last_error: null,
          created_at: rescanAt.toISOString(),
          updated_at: rescanAt.toISOString(),
          sent_at: null,
        })

        const fake = createFakeFetch()
        expect(await dispatchNotifications(db, rescanAt, { limit: 10, fetch: fake.fetch })).toEqual(
          {
            status: 'completed',
            sent: 1,
            failed: 0,
            retried: 0,
            expired: 0,
            skipped: 0,
          },
        )
        expect(fake.calls).toHaveLength(1)
        expect((await recordsOf(db))[0]).toMatchObject({
          status: 'sent',
          attempts: 1,
          sent_at: rescanAt.toISOString(),
        })
        expect(await runDomainExpiryScan(db, rescanAt)).toEqual({
          status: 'skipped',
          reason: 'already_reminded',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'follows fixed settings from 40 days before expiry to 10 days after with 17 digests',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '渠道')
        const expiresOn = '2027-02-17'
        await addDomain(fixture.db, 'timeline.example', expiresOn)
        const shouldRemind = (daysLeft: number) =>
          daysLeft === 30 || daysLeft === 14 || (daysLeft >= -7 && daysLeft <= 7)
        const expectedLines = new Map<string, string>()

        for (let daysLeft = 40; daysLeft >= -10; daysLeft -= 1) {
          const localDate = addDays(expiresOn, -daysLeft)
          // 旧版固定 UTC+8 设置：本地 09:00 对应 UTC 01:00。
          const now = new Date(`${localDate}T01:00:00.000Z`)
          const result = await runDomainExpiryScan(fixture.db, now)
          if (shouldRemind(daysLeft)) {
            expect(result).toEqual({
              status: 'completed',
              localDate,
              domainCount: 1,
              inserted: 1,
            })
            const remaining =
              daysLeft === 0
                ? '今天到期'
                : daysLeft > 0
                  ? `还有 ${daysLeft} 天到期`
                  : `已过期 ${-daysLeft} 天`
            expectedLines.set(`expiry:v2:${localDate}`, `timeline.example：${remaining}`)
          } else {
            expect(result).toEqual({ status: 'skipped', reason: 'no_due_domains' })
          }
        }

        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(17)
        expect(rows.map((row) => row.event_key)).toEqual([...expectedLines.keys()])
        for (const row of rows) {
          expect(payloadOf(row)).toEqual({
            title: '域名到期提醒（共 1 个）',
            lines: [expectedLines.get(row.event_key)],
          })
        }
      },
      slowTimeout.timeout,
    )

    it(
      'supports fixed offset zero and a 45-minute legacy offset',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await createChannel(fixture.db, '渠道')
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await addDomain(fixture.db, 'zero.example', '2027-01-26')

        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T08:59:59.999Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-27',
            domainCount: 1,
            inserted: 1,
          },
        )

        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 345 }))
        await addDomain(fixture.db, 'nepal.example', '2027-02-01')
        expect(await runDomainExpiryScan(fixture.db, new Date('2027-01-02T03:14:59.999Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2027-01-02T03:15:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2027-01-02',
            domainCount: 1,
            inserted: 1,
          },
        )
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-12-27',
          'expiry:v2:2027-01-02',
        ])
        expect(payloadOf(rows[0]).lines).toEqual(['zero.example：还有 30 天到期'])
        expect(payloadOf(rows[1]).lines).toEqual(['nepal.example：还有 30 天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'follows configured IANA spring-forward and fall-back wall clock rules',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // 旧版偏移故意与纽约不同，验证读取的是全局系统时区而不是旧偏移。
        await setSettings(fixture.db, settings({ reminderTime: '02:30', tzOffset: 480 }))
        await setSystemTimeZone(fixture.db, 'America/New_York')
        await createChannel(fixture.db, '纽约')
        await addDomain(fixture.db, 'spring-normal.example', addDays('2026-03-07', 30))
        await addDomain(fixture.db, 'spring-gap.example', addDays('2026-03-08', 30))

        expect(await runDomainExpiryScan(fixture.db, new Date('2026-03-07T07:30:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-03-07',
            domainCount: 1,
            inserted: 1,
          },
        )
        let rows = await recordsOf(fixture.db)
        expect(rows[0]?.event_key).toBe('expiry:v2:2026-03-07')
        expect(payloadOf(rows[0]).lines).toEqual(['spring-normal.example：还有 30 天到期'])

        // 2026-03-08 02:30 不存在，顺延到 03:30 EDT（07:30Z）；07:29:59.999Z 之前的最近提醒已超 6 小时。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-03-08T07:29:59.999Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-03-08T07:30:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-03-08',
            domainCount: 1,
            inserted: 1,
          },
        )
        rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-03-07',
          'expiry:v2:2026-03-08',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['spring-gap.example：还有 30 天到期'])

        await setSettings(fixture.db, settings({ reminderTime: '01:30', tzOffset: 480 }))
        await addDomain(fixture.db, 'fall-normal.example', addDays('2026-10-31', 30))
        await addDomain(fixture.db, 'fall-overlap.example', addDays('2026-11-01', 30))

        expect(await runDomainExpiryScan(fixture.db, new Date('2026-10-31T05:30:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-10-31',
            domainCount: 1,
            inserted: 1,
          },
        )
        rows = await recordsOf(fixture.db)
        expect(rows[2]?.event_key).toBe('expiry:v2:2026-10-31')
        expect(payloadOf(rows[2]).lines).toEqual(['fall-normal.example：还有 30 天到期'])

        // 2026-11-01 01:30 重复出现，取第一次（05:30Z）；06:30Z 补发时仍按第一次的真实经过时长算在 6 小时内。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-11-01T05:29:59.999Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-11-01T06:30:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-11-01',
            domainCount: 1,
            inserted: 1,
          },
        )
        rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-03-07',
          'expiry:v2:2026-03-08',
          'expiry:v2:2026-10-31',
          'expiry:v2:2026-11-01',
        ])
        expect(payloadOf(rows[3]).lines).toEqual(['fall-overlap.example：还有 30 天到期'])
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-11-01T06:45:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'already_reminded' },
        )
      },
      slowTimeout.timeout,
    )

    it(
      'preserves the nominal reminder date across a midnight gap and favors a real day to a skipped day',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '23:45', tzOffset: 0 }))
        await setSystemTimeZone(fixture.db, 'America/Toronto')
        await createChannel(fixture.db, '历史时区')
        await addDomain(fixture.db, 'midnight-gap.example', addDays('1919-03-30', 30))

        // 1919-03-30 23:45 落在跨越午夜的缺口内，顺延到 03-31 00:45（04:45Z），名义日期仍为 03-30。
        expect(await runDomainExpiryScan(fixture.db, new Date('1919-03-31T04:44:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('1919-03-31T04:45:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '1919-03-30',
            domainCount: 1,
            inserted: 1,
          },
        )
        let rows = await recordsOf(fixture.db)
        expect(rows[0]?.event_key).toBe('expiry:v2:1919-03-30')
        expect(payloadOf(rows[0]).lines).toEqual(['midnight-gap.example：还有 30 天到期'])

        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await setSystemTimeZone(fixture.db, 'Pacific/Apia')
        await addDomain(fixture.db, 'apia-skipped.example', addDays('2011-12-30', 30))
        await addDomain(fixture.db, 'apia-real.example', addDays('2011-12-31', 30))

        // 2011-12-30 整日缺失：12-31 09:00 与缺失的 12-30 09:00 映射到同一真实时刻，优先真实存在的 12-31。
        expect(await runDomainExpiryScan(fixture.db, new Date('2011-12-30T19:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2011-12-31',
            domainCount: 1,
            inserted: 1,
          },
        )
        rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:1919-03-30',
          'expiry:v2:2011-12-31',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['apia-real.example：还有 30 天到期'])
        expect(rows.some((row) => row.event_key === 'expiry:v2:2011-12-30')).toBe(false)
      },
      slowTimeout.timeout,
    )

    it(
      'uses the global system timezone rather than legacy tzOffset and keeps the reminder hour when the region changes',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: -480 }))
        await setSystemTimeZone(fixture.db, 'Asia/Shanghai')
        await createChannel(fixture.db, '全局时区')
        await addDomain(fixture.db, 'global.example', '2027-01-26')

        // 全局上海 09:00（01:00Z）：旧偏移 -480 此时已晚 8 小时，只有使用全局时区才能命中。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-27',
            domainCount: 1,
            inserted: 1,
          },
        )
        const firstRows = await recordsOf(fixture.db)
        expect(firstRows[0]?.event_key).toBe('expiry:v2:2026-12-27')
        expect(payloadOf(firstRows[0]).lines).toEqual(['global.example：还有 30 天到期'])

        // 改地区为东京，HH:mm 仍为 09:00；同一提醒日期 12-27 已有有效汇总，不重发。
        await setSystemTimeZone(fixture.db, 'Asia/Tokyo')
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T01:05:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'already_reminded' },
        )
        expect(await recordsOf(fixture.db)).toEqual(firstRows)

        // 下一提醒日期仍按东京当地 09:00（00:00Z）准点触发，而不是沿用上海时刻（01:00Z）。
        await addDomain(fixture.db, 'next-day.example', addDays('2026-12-29', 30))
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-28T23:59:59.999Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-29T00:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-29',
            domainCount: 1,
            inserted: 1,
          },
        )
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-12-27',
          'expiry:v2:2026-12-29',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['next-day.example：还有 30 天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'scans a quarter-hour offset IANA timezone at the first UTC whole hour after the target',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await setSystemTimeZone(fixture.db, 'Asia/Kathmandu')
        await createChannel(fixture.db, '加德满都')
        await addDomain(fixture.db, 'kathmandu.example', addDays('2026-12-27', 30))

        // 加德满都 UTC+5:45：12-27 09:00 对应 03:15Z。整点扫描在 03:00Z 仍早于目标，
        // 最近一次提醒是前一天的 09:00，已超过 6 小时补发窗口。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T03:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )

        // 目标后的首次整点扫描（04:00Z，迟到 45 分钟）正常提醒，本地目标日按加德满都日历算。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T04:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-27',
            domainCount: 1,
            inserted: 1,
          },
        )
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual(['expiry:v2:2026-12-27'])
        expect(payloadOf(rows[0]).lines).toEqual(['kathmandu.example：还有 30 天到期'])

        // 下一个 UTC 整点仍是同一本地提醒日，按事件键去重。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T05:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'already_reminded' },
        )
        expect(await recordsOf(fixture.db)).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'dedups a Kathmandu midnight reminder across UTC date boundaries',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '00:00', tzOffset: 0 }))
        await setSystemTimeZone(fixture.db, 'Asia/Kathmandu')
        await createChannel(fixture.db, '加德满都')
        await addDomain(fixture.db, 'kathmandu-first.example', addDays('2026-12-28', 30))
        await addDomain(fixture.db, 'kathmandu-second.example', addDays('2026-12-29', 30))

        // 加德满都 12-28 00:00 对应 12-27 18:15Z：目标的本地日期与 UTC 日期不是同一天。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T18:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T19:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-28',
            domainCount: 1,
            inserted: 1,
          },
        )
        let rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual(['expiry:v2:2026-12-28'])
        expect(payloadOf(rows[0]).lines).toEqual(['kathmandu-first.example：还有 30 天到期'])

        // UTC 日期已跨到 12-28，但加德满都仍是 12-28 清晨：本地目标日还是 12-28，不重发。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-28T00:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'already_reminded' },
        )
        // 12-28 18:00Z 早于下一个本地午夜（18:15Z），最近提醒仍是 12-28 00:00，已超 6 小时。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-28T18:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-28T19:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-29',
            domainCount: 1,
            inserted: 1,
          },
        )
        rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:v2:2026-12-28',
          'expiry:v2:2026-12-29',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['kathmandu-second.example：还有 30 天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'keeps a legacy minute-level reminder time working on the hourly scan',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:15', tzOffset: 0 }))
        await createChannel(fixture.db, '旧时间')
        await addDomain(fixture.db, 'legacy-minute.example', addDays('2026-12-27', 30))

        // 旧库里的 09:15 不被舍入：09:00Z 仍早于目标，目标后的首次整点 10:00Z 提醒。
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'too_late' },
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T10:00:00.000Z'))).toEqual(
          {
            status: 'completed',
            localDate: '2026-12-27',
            domainCount: 1,
            inserted: 1,
          },
        )
        const rows = await recordsOf(fixture.db)
        expect(rows.map((row) => row.event_key)).toEqual(['expiry:v2:2026-12-27'])
        expect(payloadOf(rows[0]).lines).toEqual(['legacy-minute.example：还有 30 天到期'])
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T11:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'already_reminded' },
        )
      },
      slowTimeout.timeout,
    )

    it(
      'keeps legacy expiry records independent across UTC+8 early morning and UTC-8 late night',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        await setSettings(db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        const channel = await createChannel(db, '旧记录通道')
        const oldAt = '2026-12-27T00:00:00.000Z'
        const [insertedOld] = await notificationRecords(db).insertMany([
          {
            channel_id: channel.id,
            event_type: 'domain_expiry_digest',
            event_key: 'expiry:2026-12-27',
            payload: { title: '旧版汇总', lines: ['legacy.example：今天到期'] },
            next_attempt_at: oldAt,
            created_at: oldAt,
            updated_at: oldAt,
          },
        ])
        if (!insertedOld) throw new Error('legacy record missing')
        await db.run(
          "UPDATE notification_records SET status = 'sent', attempts = 1, sent_at = ?, updated_at = ? WHERE id = ?",
          [oldAt, oldAt, insertedOld.id],
        )
        const oldBefore = (await recordsOf(db)).find((row) => row.id === insertedOld.id)
        if (!oldBefore) throw new Error('legacy record snapshot missing')

        // UTC+8 00:30：本地 12-28 00:30 的 UTC 日期是 12-27（已有旧键 expiry:2026-12-27），
        // 新版事件键使用本地日期 12-28，独立插入且不改动旧记录。
        await addDomain(db, 'utc8.example', expiryFor('2026-12-28', 30))
        expect(await runDomainExpiryScan(db, new Date('2026-12-27T16:30:00.000Z'))).toEqual({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 1,
        })

        // UTC-8 23:00：本地 12-26 23:00 的 UTC 日期也是 12-27（共享同一个旧键），
        // 新版事件键使用本地日期 12-26，同样不被旧键吞掉。
        await setSettings(db, settings({ reminderTime: '23:00', tzOffset: -480 }))
        await addDomain(db, 'utc8-night.example', expiryFor('2026-12-26', 30))
        expect(await runDomainExpiryScan(db, new Date('2026-12-27T07:00:00.000Z'))).toEqual({
          status: 'completed',
          localDate: '2026-12-26',
          domainCount: 1,
          inserted: 1,
        })

        const rows = await recordsOf(db)
        expect(rows).toHaveLength(3)
        expect(rows.find((row) => row.id === insertedOld.id)).toEqual(oldBefore)
        expect(rows.map((row) => row.event_key)).toEqual([
          'expiry:2026-12-27',
          'expiry:v2:2026-12-28',
          'expiry:v2:2026-12-26',
        ])
        expect(payloadOf(rows[1]).lines).toEqual(['utc8.example：还有 30 天到期'])
        expect(payloadOf(rows[2]).lines).toEqual(['utc8-night.example：还有 30 天到期'])
      },
      slowTimeout.timeout,
    )

    it(
      'deduplicates by status, revives only cancelled or expired records, and keeps concurrency safe',
      async () => {
        fixture = await createFixture()
        const { db } = fixture
        await applyFixtureMigrations(db)
        await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        const channel = await createChannel(db, '并发通道')
        await addDomain(db, 'concurrent.example', expiryFor('2026-12-27', 3))
        const [seeded] = await notificationRecords(db).insertMany([
          {
            channel_id: channel.id,
            event_type: 'domain_expiry_digest',
            event_key: 'expiry:v2:2026-12-27',
            payload: { title: '已有汇总', lines: ['seeded.example：今天到期'] },
            next_attempt_at: '2026-12-27T09:00:00.000Z',
            created_at: '2026-12-27T09:00:00.000Z',
            updated_at: '2026-12-27T09:00:00.000Z',
          },
        ])
        if (!seeded) throw new Error('seeded record missing')

        for (const status of ['pending', 'sending', 'sent', 'failed'] as const) {
          await db.run(
            'UPDATE notification_records SET status = ?, attempts = ?, sent_at = ?, last_error = ? WHERE id = ?',
            [
              status,
              status === 'pending' ? 0 : 1,
              status === 'sent' ? '2026-12-27T09:01:00.000Z' : null,
              status === 'failed' ? 'network' : null,
              seeded.id,
            ],
          )
          const before = await recordsOf(db)
          expect(await runDomainExpiryScan(db, new Date('2026-12-27T09:05:00.000Z'))).toEqual({
            status: 'skipped',
            reason: 'already_reminded',
          })
          expect(await recordsOf(db)).toEqual(before)
        }

        for (const status of ['cancelled', 'expired'] as const) {
          await db.run('UPDATE notification_records SET status = ?, attempts = 2 WHERE id = ?', [
            status,
            seeded.id,
          ])
          expect(await runDomainExpiryScan(db, new Date('2026-12-27T09:10:00.000Z'))).toEqual({
            status: 'completed',
            localDate: '2026-12-27',
            domainCount: 1,
            inserted: 1,
          })
          const rows = await recordsOf(db)
          expect(rows).toHaveLength(1)
          expect(rows[0]).toMatchObject({
            id: seeded.id,
            channel_id: channel.id,
            event_key: 'expiry:v2:2026-12-27',
            status: 'pending',
            attempts: 0,
            last_error: null,
            next_attempt_at: '2026-12-27T09:10:00.000Z',
            created_at: '2026-12-27T09:10:00.000Z',
            updated_at: '2026-12-27T09:10:00.000Z',
          })
        }

        await db.run('DELETE FROM notification_records')
        const concurrentAt = new Date('2026-12-27T09:20:00.000Z')
        const results = await Promise.all([
          runDomainExpiryScan(db, concurrentAt),
          runDomainExpiryScan(db, concurrentAt),
        ])
        let inserted = 0
        for (const result of results) {
          if (result.status === 'completed') {
            expect(result).toMatchObject({ localDate: '2026-12-27', domainCount: 1 })
            inserted += result.inserted
          } else {
            expect(result).toEqual({ status: 'skipped', reason: 'already_reminded' })
          }
        }
        expect(inserted).toBe(1)
        const rows = await recordsOf(db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
          channel_id: channel.id,
          event_type: 'domain_expiry_digest',
          event_key: 'expiry:v2:2026-12-27',
          status: 'pending',
        })
      },
      slowTimeout.timeout,
    )

    it(
      'fails safely on corrupted system timezone without writing and still skips when notifications are disabled',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 0 }))
        await createChannel(fixture.db, '渠道')
        await addDomain(fixture.db, 'due.example', expiryFor('2026-12-27', 3))
        await appSettings(fixture.db).set(SYSTEM_TIME_ZONE_KEY, '"Mars/Olympus"', T0)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        await expect(
          runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z')),
        ).rejects.toThrow('expiry_scan_timezone_unavailable')
        expect(await recordsOf(fixture.db)).toEqual([])
        expect(warn).toHaveBeenCalledWith(SYSTEM_TIME_ZONE_CORRUPTED_WARNING)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('Mars/Olympus')

        warn.mockClear()
        await setSettings(
          fixture.db,
          settings({ enabled: false, reminderTime: '09:00', tzOffset: 0 }),
        )
        expect(await runDomainExpiryScan(fixture.db, new Date('2026-12-27T09:00:00.000Z'))).toEqual(
          { status: 'skipped', reason: 'disabled' },
        )
        expect(warn).not.toHaveBeenCalled()
        expect(await recordsOf(fixture.db)).toEqual([])
      },
      slowTimeout.timeout,
    )

    for (const keyMode of ['global', 'legacy'] as const) {
      for (const interleave of ['before', 'after'] as const) {
        it(
          `keeps reminder settings and system timezone from one snapshot during API writes (${keyMode} key, writes ${interleave} first read)`,
          async () => {
            fixture = await createFixture()
            const { db } = fixture
            await applyFixtureMigrations(db)
            const app = createApp({
              db,
              secureCookies: false,
              setupToken: TEST_SETUP_TOKEN,
              passwordIterations: 1000,
              now: () => new Date('2026-12-28T01:00:00.000Z'),
              operationLogCleanup: disabledCleanup,
              scheduleBackgroundTask: () => undefined,
            })
            const setup = await post(app, '/api/auth/setup', {
              setupToken: TEST_SETUP_TOKEN,
              password: TEST_PASSWORD,
              timeZone: 'UTC',
            })
            expect(setup.status).toBe(201)
            const cookie = cookieOf(setup)
            if (keyMode === 'legacy') {
              await db.run('DELETE FROM app_settings WHERE key = ?', [SYSTEM_TIME_ZONE_KEY])
            }
            expect(await appSettings(db).get(SYSTEM_TIME_ZONE_KEY)).toBe(
              keyMode === 'global' ? JSON.stringify('UTC') : null,
            )
            await setSettings(db, settings({ reminderTime: '09:00', tzOffset: 0 }))
            await createChannel(db, '交错渠道')
            await addDomain(db, 'interleave.example', '2027-01-04')

            let notificationPutDone = false
            let timezonePutDone = false
            let hookCalls = 0
            const interleaveWrites = async () => {
              hookCalls += 1
              const notificationResponse = await send(
                app,
                '/api/notification-settings',
                {
                  method: 'PUT',
                  body: {
                    enabled: true,
                    reminderTime: '10:00',
                    categories: DEFAULT_NOTIFICATION_SETTINGS.categories,
                    siteUrl: null,
                  },
                },
                cookie,
              )
              expect(notificationResponse.status).toBe(200)
              expect(await notificationResponse.json()).toMatchObject({
                enabled: true,
                reminderTime: '10:00',
              })
              notificationPutDone = true
              const timezoneResponse = await send(
                app,
                '/api/system-settings',
                { method: 'PUT', body: { timeZone: 'Asia/Shanghai' } },
                cookie,
              )
              expect(timezoneResponse.status).toBe(200)
              expect(await timezoneResponse.json()).toEqual({
                timeZone: ianaZone('Asia/Shanghai'),
              })
              timezonePutDone = true
            }

            let reads = 0
            let interleaved = false
            const wrapped: Database = {
              run(sql, parameters) {
                return db.run(sql, parameters)
              },
              async all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]> {
                reads += 1
                if (!interleaved) {
                  interleaved = true
                  if (interleave === 'before') {
                    await interleaveWrites()
                    return db.all<T>(sql, parameters)
                  }
                  const rows = await db.all<T>(sql, parameters)
                  await interleaveWrites()
                  return rows
                }
                return db.all<T>(sql, parameters)
              },
            }

            const first = await runDomainExpiryScan(wrapped, new Date('2026-12-28T01:00:00.000Z'))
            expect(hookCalls).toBe(1)
            expect(notificationPutDone).toBe(true)
            expect(timezonePutDone).toBe(true)
            expect(await recordsOf(db)).toHaveLength(0)
            expect(first).toEqual({ status: 'skipped', reason: 'too_late' })
            expect(reads).toBe(1)

            const storedSettings = JSON.parse(
              (await appSettings(db).get(NOTIFICATION_SETTINGS_KEY)) ?? 'null',
            ) as NotificationSettings
            expect(storedSettings).toMatchObject({ enabled: true, reminderTime: '10:00' })
            expect(await appSettings(db).get(SYSTEM_TIME_ZONE_KEY)).toBe(
              JSON.stringify('Asia/Shanghai'),
            )

            const dueAt = new Date('2026-12-28T02:00:00.000Z')
            const results = await Promise.all([
              runDomainExpiryScan(db, dueAt),
              runDomainExpiryScan(db, dueAt),
            ])
            let inserted = 0
            for (const result of results) {
              if (result.status === 'completed') {
                expect(result).toMatchObject({ localDate: '2026-12-28', domainCount: 1 })
                inserted += result.inserted
              } else {
                expect(result).toEqual({ status: 'skipped', reason: 'already_reminded' })
              }
            }
            expect(inserted).toBe(1)
            const rows = await recordsOf(db)
            expect(rows).toHaveLength(1)
            const [record] = rows
            if (!record) throw new Error('digest record missing')
            expect(record).toMatchObject({
              event_type: 'domain_expiry_digest',
              event_key: 'expiry:v2:2026-12-28',
              status: 'pending',
              next_attempt_at: '2026-12-28T02:00:00.000Z',
              created_at: '2026-12-28T02:00:00.000Z',
              updated_at: '2026-12-28T02:00:00.000Z',
            })
            expect(payloadOf(record)).toEqual({
              title: '域名到期提醒（共 1 个）',
              lines: ['interleave.example：还有 7 天到期'],
            })
            expect(await runDomainExpiryScan(db, new Date('2026-12-28T02:05:00.000Z'))).toEqual({
              status: 'skipped',
              reason: 'already_reminded',
            })
            expect(await recordsOf(db)).toHaveLength(1)
          },
          slowTimeout.timeout,
        )
      }
    }

    it(
      'lists expiry candidates from the domain repository ordered by id',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const first = await addDomain(fixture.db, 'b.example', '2027-01-02')
        const second = await addDomain(fixture.db, 'a.example', '2026-12-28')

        const rows = await domains(fixture.db).listExpiryCandidates()
        expect(rows).toEqual([
          { id: first.id, name: 'b.example', expires_on: '2027-01-02' },
          { id: second.id, name: 'a.example', expires_on: '2026-12-28' },
        ])
      },
      slowTimeout.timeout,
    )
  })
}
