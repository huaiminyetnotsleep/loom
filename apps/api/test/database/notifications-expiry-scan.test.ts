import { afterEach, describe, expect, it } from 'vitest'
import { addDays } from '@loom/contracts/domains'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  notificationContentSchema,
  type NotificationContent,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import { domains, type Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
} from '@loom/database/notifications'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { dispatchNotifications } from '../../src/modules/notifications/dispatcher.js'
import { runDomainExpiryScan } from '../../src/modules/notifications/expiry-scan.js'
import {
  createNotificationService,
  NOTIFICATION_SETTINGS_KEY,
} from '../../src/modules/notifications/service.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const T0 = '2026-12-27T00:00:00.000Z'

const settings = (overrides: Partial<NotificationSettings> = {}): NotificationSettings => ({
  ...DEFAULT_NOTIFICATION_SETTINGS,
  enabled: true,
  ...overrides,
})

const setSettings = (db: Database, value: NotificationSettings) =>
  appSettings(db).set(NOTIFICATION_SETTINGS_KEY, JSON.stringify(value), T0)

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

const fixtures: readonly (readonly [string, () => Promise<Fixture>])[] = [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
]
for (const [name, createFixture] of fixtures) {
  describe(`${name} domain expiry scan`, () => {
    let fixture: Fixture

    afterEach(async () => {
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
          expect(row.event_key).toBe('expiry:2026-12-27')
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
        expect(afterLater[0]?.event_key).toBe('expiry:2026-12-27')
      },
      slowTimeout.timeout,
    )

    it(
      'uses the local date for the reminder schedule while days left and event key follow the UTC date of the reminder moment',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // 东八区：UTC 2026-12-26 23:30 已是本地 2026-12-27 07:30。
        await setSettings(fixture.db, settings({ reminderTime: '07:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        // 目标提醒时刻是本地 12-27 07:00（UTC 12-26 23:00），其 UTC 日期 2026-12-26 正好 30 天；
        // 若误用本地日期会变成 29 天而漏发。事件键也使用这个 UTC 日期。
        await addDomain(fixture.db, 'east.example', '2027-01-25')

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
        expect(rows[0].event_key).toBe('expiry:2026-12-26')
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
        // 目标提醒时刻是本地 12-27 09:00（UTC 12-27 14:00），其 UTC 日期 2026-12-27 正好 30 天；
        // 若误用本地日期会变成 31 天而漏发。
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
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:2026-12-27')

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
      'handles a negative eight-hour offset across the local date boundary',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        // UTC-8：UTC 2026-12-27 07:00 是本地 2026-12-26 23:00；UTC 08:00 已是本地 2026-12-27 00:00。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: -480 }))
        await createChannel(fixture.db, '西八区')
        await addDomain(fixture.db, 'west8.example', expiryFor('2026-12-27', 30))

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
        expect(rows[0].event_key).toBe('expiry:2026-12-27')
        expect(payloadOf(rows[0]).lines).toEqual(['west8.example：还有 30 天到期'])

        // 跨过本地午夜进入 2026-12-27 00:00，当天 23:00 还没到：最近提醒仍是前一天 23:00，
        // 但该天已经提醒过，跳过。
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
        expect(row.event_key).toBe('expiry:2026-12-27')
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
      'does not remind the 30-day milestone twice with a positive offset',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '03:00', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 08:00（UTC 2026-12-27 00:00）：目标提醒时刻是本地 12-27 03:00。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T00:00:00.000Z'))
        expect(first).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toEqual([])

        // 本地 2026-12-28 03:00（UTC 2026-12-27 19:00）：准点提醒。
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T19:00:00.000Z'))
        expect(second).toEqual({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:2026-12-27')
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
      'does not remind the 30-day milestone twice across the catch-up window at a half-hour offset',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '00:00', tzOffset: 330 }))
        await createChannel(fixture.db, '半时区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-27 05:30（UTC 2026-12-27 00:00），仍是 12-27 00:00 提醒的补发窗口。
        const first = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T00:00:00.000Z'))
        expect(first).toEqual({ status: 'skipped', reason: 'no_due_domains' })
        expect(await recordsOf(fixture.db)).toEqual([])

        // 本地 2026-12-28 00:00（UTC 2026-12-27 18:30）：下一天的准点提醒。
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T18:30:00.000Z'))
        expect(second).toEqual({
          status: 'completed',
          localDate: '2026-12-28',
          domainCount: 1,
          inserted: 1,
        })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        const row = rows[0]
        if (!row) throw new Error('record missing')
        expect(row.event_key).toBe('expiry:2026-12-27')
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
      'does not remind the 30-day milestone twice when the reminder time moves earlier on the same UTC date',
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
        expect(firstRow.event_key).toBe('expiry:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 同一天把提醒时间改到 00:30：本地 2026-12-28 00:30（UTC 2026-12-27 16:30），
        // 目标提醒时刻的 UTC 日期仍是 2026-12-27，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T16:30:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
        expect(
          rows.filter((item) =>
            payloadOf(item).lines.some((line) => line.includes('还有 30 天到期')),
          ),
        ).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'does not remind the 14-day milestone twice when the reminder time moves earlier on the same UTC date',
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
        expect(firstRow.event_key).toBe('expiry:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 14 天到期'])

        // 同一天把提醒时间改到 00:30：本地 2026-12-28 00:30（UTC 2026-12-27 16:30），
        // 目标提醒时刻的 UTC 日期仍是 2026-12-27，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T16:30:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
        expect(
          rows.filter((item) =>
            payloadOf(item).lines.some((line) => line.includes('还有 14 天到期')),
          ),
        ).toHaveLength(1)
      },
      slowTimeout.timeout,
    )

    it(
      'does not remind the same milestone twice after the timezone offset changes from +480 to 0',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '00:30', tzOffset: 480 }))
        await createChannel(fixture.db, '东八区')
        await addDomain(fixture.db, 'milestone.example', '2027-01-26')

        // 本地 2026-12-28 00:30（UTC 2026-12-27 16:30）：准点提醒。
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
        expect(firstRow.event_key).toBe('expiry:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 时区改成 UTC，提醒时间 23:00：UTC 2026-12-27 23:00 的本地日期是 2026-12-27，
        // 目标提醒时刻的 UTC 日期仍是 2026-12-27，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: 0 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T23:00:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
        const rows = await recordsOf(fixture.db)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toEqual(firstRow)
      },
      slowTimeout.timeout,
    )

    it(
      'does not remind the same milestone twice after the timezone offset changes from +480 to -480',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        await setSettings(fixture.db, settings({ reminderTime: '09:00', tzOffset: 480 }))
        await createChannel(fixture.db, '跨时区')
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
        expect(firstRow.event_key).toBe('expiry:2026-12-27')
        expect(payloadOf(firstRow).lines).toEqual(['milestone.example：还有 30 天到期'])

        // 时区改成 UTC-8，提醒时间 23:00：本地 2026-12-26 23:00（UTC 2026-12-27 07:00），
        // 目标提醒时刻的 UTC 日期仍是 2026-12-27，不该再提醒一次。
        await setSettings(fixture.db, settings({ reminderTime: '23:00', tzOffset: -480 }))
        const second = await runDomainExpiryScan(fixture.db, new Date('2026-12-27T07:00:00.000Z'))
        expect(second).toEqual({ status: 'skipped', reason: 'already_reminded' })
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
        expect(onTimeRow.event_key).toBe('expiry:2026-12-27')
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
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:2026-12-27')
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
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:2026-12-27')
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
        expect(row.event_key).toBe('expiry:2026-12-27')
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
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:2026-12-27')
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
        expect((await recordsOf(fixture.db))[0]?.event_key).toBe('expiry:2026-12-27')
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
          event_key: 'expiry:2026-12-27',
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
