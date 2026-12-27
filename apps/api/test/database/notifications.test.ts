import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NOTIFICATION_STUCK_MS, type NotificationContent } from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationChannelInsert,
  type NotificationChannelRecord,
  type NotificationRecordInput,
} from '@loom/database/notifications'
import {
  applyFixtureMigrations,
  createD1Miniflare,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import { d1Database } from '../../src/platform/adapters.js'

const T0 = '2026-12-25T08:00:00.000Z'
const T1 = '2026-12-25T09:00:00.000Z'
const T2 = '2026-12-25T10:00:00.000Z'
const T3 = '2026-12-25T11:00:00.000Z'

/** 所有应被接受的时间写法及归一化后的 `toISOString()` 值。 */
const ACCEPTED_TIMESTAMPS = [
  ['2026-12-25T09:00:00Z', T1],
  ['2026-12-25T09:00:00z', T1],
  ['2026-12-25T17:00:00+08:00', T1],
  ['2026-12-25T04:00:00-05:00', T1],
  ['2026-12-25T09:00:00-00:00', T1],
  ['2026-12-25T09:00:00.5Z', '2026-12-25T09:00:00.500Z'],
  ['2026-12-25T09:00:00.50Z', '2026-12-25T09:00:00.500Z'],
  ['2026-12-25T09:00:00.500Z', '2026-12-25T09:00:00.500Z'],
  ['2026-12-25T09:00:00.123Z', '2026-12-25T09:00:00.123Z'],
  ['2026-12-25T09:00:00.0Z', '2026-12-25T09:00:00.000Z'],
  ['2026-12-25T09:00:00.00Z', '2026-12-25T09:00:00.000Z'],
  ['2024-02-29T00:00:00Z', '2024-02-29T00:00:00.000Z'],
  ['2000-02-29T00:00:00Z', '2000-02-29T00:00:00.000Z'],
  ['1996-02-29T12:34:56Z', '1996-02-29T12:34:56.000Z'],
  ['2023-02-28T23:59:59Z', '2023-02-28T23:59:59.000Z'],
  ['2026-12-31T23:59:59Z', '2026-12-31T23:59:59.000Z'],
  ['0000-01-01T00:00:00Z', '0000-01-01T00:00:00.000Z'],
  ['0000-01-01T00:00:00-05:00', '0000-01-01T05:00:00.000Z'],
  ['0000-01-01T00:30:00+00:30', '0000-01-01T00:00:00.000Z'],
  ['9999-12-31T23:59:59Z', '9999-12-31T23:59:59.000Z'],
  ['9999-12-31T23:59:59+00:00', '9999-12-31T23:59:59.000Z'],
  ['9999-12-31T23:29:59.999-00:30', '9999-12-31T23:59:59.999Z'],
  ['9999-12-31T23:30:00+00:30', '9999-12-31T23:00:00.000Z'],
  ['0000-01-01T00:00:00+00:00', '0000-01-01T00:00:00.000Z'],
  ['0000-01-01T00:00:00-00:00', '0000-01-01T00:00:00.000Z'],
  ['9999-12-31T00:00:00-23:59', '9999-12-31T23:59:00.000Z'],
  ['0000-01-01T23:59:59.999+23:59', '0000-01-01T00:00:59.999Z'],
  ['2026-12-25T09:00:00+23:59', '2026-12-24T09:01:00.000Z'],
  ['2026-12-25T09:00:00-23:59', '2026-12-26T08:59:00.000Z'],
] as const

const payload = (title: string): NotificationContent => ({
  title,
  lines: ['a.example', 'b.example'],
  url: 'https://loom.example.com/domains',
})

const createChannel = (
  db: Database,
  overrides: Partial<Parameters<ReturnType<typeof notificationChannels>['create']>[0]> = {},
  now = T1,
): Promise<NotificationChannelRecord> =>
  notificationChannels(db).create(
    {
      type: 'webhook',
      name: 'Webhook',
      config_encrypted: 'encrypted-config',
      hint: '****1234',
      enabled: true,
      ...overrides,
    },
    now,
  )

const recordInput = (
  channelId: number,
  eventKey: string,
  overrides: Partial<NotificationRecordInput> = {},
): NotificationRecordInput => ({
  channel_id: channelId,
  event_type: 'operation',
  event_key: eventKey,
  payload: payload(`通知 ${eventKey}`),
  next_attempt_at: T1,
  created_at: T1,
  updated_at: T1,
  ...overrides,
})

for (const [name, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`${name} notification repositories`, () => {
    let fixture: Fixture

    beforeEach(async () => {
      fixture = await createFixture()
      await applyFixtureMigrations(fixture.db)
    })

    afterEach(async () => {
      await fixture.close()
    })

    const withTwoDbs = async <T>(
      run: (first: Database, second: Database) => Promise<T>,
    ): Promise<T> => {
      if (name !== 'local D1') return run(fixture.db, fixture.db)
      const mf = createD1Miniflare()
      try {
        const d1 = await mf.getD1Database('DB')
        const first = d1Database(d1)
        await applyFixtureMigrations(first)
        return await run(first, d1Database(d1))
      } finally {
        await mf.dispose()
      }
    }

    it('reads, writes, overwrites and inserts-if-absent settings', async () => {
      const settings = appSettings(fixture.db)
      expect(await settings.get('notification_settings')).toBeNull()

      await settings.set('notification_settings', '{"enabled":true}', T1)
      expect(await settings.get('notification_settings')).toBe('{"enabled":true}')

      await settings.set('notification_settings', '{"enabled":false}', T2)
      expect(await settings.get('notification_settings')).toBe('{"enabled":false}')
      expect(
        await fixture.db.all('SELECT updated_at FROM app_settings WHERE key = ?', [
          'notification_settings',
        ]),
      ).toEqual([{ updated_at: T2 }])

      expect(await settings.insertIfAbsent('encryption_key', '"first"', T1)).toBe(true)
      expect(await settings.insertIfAbsent('encryption_key', '"second"', T2)).toBe(false)
      expect(await settings.get('encryption_key')).toBe('"first"')
      expect(
        await fixture.db.all('SELECT updated_at FROM app_settings WHERE key = ?', [
          'encryption_key',
        ]),
      ).toEqual([{ updated_at: T1 }])

      await expect(settings.set('broken', 'not json', T1)).rejects.toThrow()
      expect(await settings.get('missing')).toBeNull()
    })

    it('creates, reads, lists, updates and deletes channels', async () => {
      const channels = notificationChannels(fixture.db)
      const late = await createChannel(
        fixture.db,
        { name: 'Later', type: 'discord', enabled: false },
        T2,
      )
      const early = await createChannel(
        fixture.db,
        { name: 'Early', config_encrypted: 'enc-1', hint: '****abcd' },
        T1,
      )
      expect(late.id).toBe(1)
      expect(early.id).toBe(2)
      expect(late).toMatchObject({
        type: 'discord',
        name: 'Later',
        enabled: false,
        created_at: T2,
        updated_at: T2,
      })
      expect(early.enabled).toBe(true)

      expect(await channels.get(early.id)).toEqual(early)
      expect(await channels.get(999)).toBeNull()

      const all = await channels.list()
      expect(all.map((channel) => channel.name)).toEqual(['Early', 'Later'])
      expect((await channels.listEnabled()).map((channel) => channel.name)).toEqual(['Early'])

      const updated = await channels.update(
        late.id,
        { name: 'Renamed', enabled: true, config_encrypted: 'enc-2', hint: '****wxyz' },
        T3,
      )
      expect(updated).toMatchObject({
        id: late.id,
        name: 'Renamed',
        enabled: true,
        config_encrypted: 'enc-2',
        hint: '****wxyz',
        created_at: T2,
        updated_at: T3,
      })
      expect(await channels.get(late.id)).toEqual(updated)
      expect(await channels.update(999, { name: 'Nope' }, T3)).toBeNull()

      expect(await channels.delete(999)).toBe(false)
      expect(await channels.delete(early.id)).toBe(true)
      expect(await channels.get(early.id)).toBeNull()
      expect(await channels.delete(early.id)).toBe(false)
    })

    it('enforces the channel limit atomically under concurrent creation', async () => {
      await withTwoDbs(async (firstDb, secondDb) => {
        const first = notificationChannels(firstDb)
        for (let index = 1; index <= 19; index += 1) {
          await createChannel(firstDb, { name: `渠道 ${index}` }, T1)
        }
        const input = (name: string): NotificationChannelInsert => ({
          type: 'webhook',
          name,
          config_encrypted: 'encrypted-config',
          hint: '****1234',
          enabled: true,
        })
        const results = await Promise.all([
          first.createWithinLimit(input('并发一'), T2),
          notificationChannels(secondDb).createWithinLimit(input('并发二'), T2),
        ])
        expect(results.filter((result) => result !== null)).toHaveLength(1)
        expect(results.filter((result) => result === null)).toHaveLength(1)
        const channels = await first.list()
        expect(channels).toHaveLength(20)
        expect(await first.createWithinLimit(input('第 21 个'), T2)).toBeNull()
      })
    })

    it('cascades notification records when a channel is deleted', async () => {
      const channel = await createChannel(fixture.db)
      await notificationRecords(fixture.db).insertMany([
        recordInput(channel.id, 'event-1'),
        recordInput(channel.id, 'event-2'),
      ])
      expect(await fixture.db.all('SELECT id FROM notification_records')).toHaveLength(2)

      expect(await notificationChannels(fixture.db).delete(channel.id)).toBe(true)
      expect(await fixture.db.all('SELECT id FROM notification_records')).toEqual([])
      expect(await notificationRecords(fixture.db).latestPerChannel()).toEqual([])
    })

    it('inserts records in batch, skips duplicate channel+event keys only', async () => {
      const first = await createChannel(fixture.db, { name: 'First' })
      const second = await createChannel(fixture.db, { name: 'Second' }, T2)
      const records = notificationRecords(fixture.db)

      const inserted = await records.insertMany([
        recordInput(first.id, 'event-1'),
        recordInput(first.id, 'event-1'),
        recordInput(second.id, 'event-1'),
        recordInput(first.id, 'event-2', { payload: payload('第二条') }),
      ])
      expect(inserted).toHaveLength(3)
      expect(inserted.map((record) => [record.channel_id, record.event_key])).toEqual([
        [first.id, 'event-1'],
        [second.id, 'event-1'],
        [first.id, 'event-2'],
      ])
      expect(inserted[0]).toMatchObject({
        status: 'pending',
        attempts: 0,
        next_attempt_at: T1,
        last_error: null,
        sent_at: null,
        payload: payload('通知 event-1'),
      })
      expect(inserted[2].payload.title).toBe('第二条')

      expect(await records.insertMany([recordInput(first.id, 'event-1')])).toEqual([])
      expect(await fixture.db.all('SELECT id FROM notification_records')).toHaveLength(3)
    })

    it('claims only pending records whose time has come, atomically', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [due] = await records.insertMany([
        recordInput(channel.id, 'due', { next_attempt_at: T1 }),
      ])
      const [future] = await records.insertMany([
        recordInput(channel.id, 'future', { next_attempt_at: T3 }),
      ])

      expect(await records.claim(due.id, T0)).toBeNull()
      expect(await records.claim(future.id, T2)).toBeNull()
      expect(await records.claim(999, T2)).toBeNull()

      const claimed = await records.claim(due.id, T2)
      expect(claimed).toMatchObject({
        id: due.id,
        status: 'sending',
        attempts: 1,
        next_attempt_at: T1,
        updated_at: T2,
      })
      expect(await records.claim(due.id, T2)).toBeNull()
      expect(await records.claim(future.id, T3)).toMatchObject({ status: 'sending', attempts: 1 })
    })

    it('lets only one caller claim against a stale list of due candidates', async () => {
      const channel = await createChannel(fixture.db)
      const writer = notificationRecords(fixture.db)
      const [first, second] = await writer.insertMany([
        recordInput(channel.id, 'event-1'),
        recordInput(channel.id, 'event-2'),
      ])
      const reader = notificationRecords(fixture.db)
      const other = notificationRecords(fixture.db)

      const candidates = await reader.listDue(T2, 10)
      expect(candidates.map((record) => record.id)).toEqual([first.id, second.id])

      expect(await other.claim(candidates[0].id, T2)).toMatchObject({ status: 'sending' })
      expect(await reader.claim(candidates[0].id, T2)).toBeNull()
      expect(await reader.claim(candidates[1].id, T2)).toMatchObject({
        id: second.id,
        status: 'sending',
        attempts: 1,
      })
    })

    it('schedules retries back to pending with attempts and error preserved', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])

      expect(await records.claim(record.id, T1)).toMatchObject({ status: 'sending', attempts: 1 })
      expect(await records.scheduleRetry(record.id, 1, T3, 'timeout', T2)).toBe(true)
      expect((await records.latestPerChannel())[0]).toMatchObject({
        id: record.id,
        status: 'pending',
        attempts: 1,
        next_attempt_at: T3,
        last_error: 'timeout',
        updated_at: T2,
      })
      expect(await records.claim(record.id, T2)).toBeNull()
      expect(await records.claim(record.id, T3)).toMatchObject({ status: 'sending', attempts: 2 })
    })

    it('marks sent, failed and expired records', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [sent, failed, expired] = await records.insertMany([
        recordInput(channel.id, 'sent'),
        recordInput(channel.id, 'failed'),
        recordInput(channel.id, 'expired'),
      ])

      await records.claim(sent.id, T1)
      await records.claim(failed.id, T1)

      expect(await records.markSent(sent.id, 1, T2)).toBe(true)
      expect(await records.markFailed(failed.id, 1, 'rejected', T2)).toBe(true)
      expect(await records.markExpired(expired.id, T2)).toBe(true)
      expect(await records.markSent(999, 1, T2)).toBe(false)

      const rows = await fixture.db.all<{
        id: number
        status: string
        last_error: string | null
        sent_at: string | null
      }>('SELECT id, status, last_error, sent_at FROM notification_records ORDER BY id')
      expect(rows).toEqual([
        { id: sent.id, status: 'sent', last_error: null, sent_at: T2 },
        { id: failed.id, status: 'failed', last_error: 'rejected', sent_at: null },
        { id: expired.id, status: 'expired', last_error: null, sent_at: null },
      ])
      expect(await records.markFailed(999, 1, 'unknown', T2)).toBe(false)
      expect(await records.markExpired(999, T2)).toBe(false)
      expect(await records.scheduleRetry(999, 1, T3, 'network', T2)).toBe(false)
    })

    it('rejects state transitions from wrong status or attempt number', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [pending, sending, sent] = await records.insertMany([
        recordInput(channel.id, 'pending'),
        recordInput(channel.id, 'sending'),
        recordInput(channel.id, 'sent'),
      ])
      await records.claim(sending.id, T1)
      await records.claim(sent.id, T1)
      expect(await records.markSent(sent.id, 1, T2)).toBe(true)

      expect(await records.markSent(pending.id, 1, T2)).toBe(false)
      expect(await records.markFailed(pending.id, 1, 'rejected', T2)).toBe(false)
      expect(await records.scheduleRetry(pending.id, 1, T3, 'network', T2)).toBe(false)

      expect(await records.markSent(sending.id, 2, T2)).toBe(false)
      expect(await records.markFailed(sending.id, 0, 'rejected', T2)).toBe(false)
      expect(await records.scheduleRetry(sending.id, 2, T3, 'network', T2)).toBe(false)

      expect(await records.scheduleRetry(sent.id, 1, T3, 'network', T2)).toBe(false)
      expect(await records.markFailed(sent.id, 1, 'rejected', T2)).toBe(false)
      expect(await records.markExpired(sent.id, T2)).toBe(false)
      expect(await records.markExpired(sending.id, T2)).toBe(false)

      const unchanged = await fixture.db.all(
        'SELECT id, status, attempts, next_attempt_at, last_error, updated_at, sent_at FROM notification_records ORDER BY id',
      )
      expect(unchanged).toEqual([
        {
          id: pending.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: T1,
          last_error: null,
          updated_at: T1,
          sent_at: null,
        },
        {
          id: sending.id,
          status: 'sending',
          attempts: 1,
          next_attempt_at: T1,
          last_error: null,
          updated_at: T1,
          sent_at: null,
        },
        {
          id: sent.id,
          status: 'sent',
          attempts: 1,
          next_attempt_at: T1,
          last_error: null,
          updated_at: T2,
          sent_at: T2,
        },
      ])

      expect(await records.markExpired(pending.id, T3)).toBe(true)
      expect(
        await fixture.db.all<{ status: string; updated_at: string }>(
          'SELECT status, updated_at FROM notification_records WHERE id = ?',
          [pending.id],
        ),
      ).toEqual([{ status: 'expired', updated_at: T3 }])
    })

    it('cancels pending records for one channel only', async () => {
      const first = await createChannel(fixture.db, { name: 'First' })
      const second = await createChannel(fixture.db, { name: 'Second' }, T2)
      const records = notificationRecords(fixture.db)
      const [due, future, sent, other] = await records.insertMany([
        recordInput(first.id, 'due'),
        recordInput(first.id, 'future', { next_attempt_at: T3 }),
        recordInput(first.id, 'sent'),
        recordInput(second.id, 'other'),
      ])
      await records.claim(sent.id, T1)
      await records.markSent(sent.id, 1, T2)

      expect(await records.cancelPendingByChannel(first.id, T2)).toBe(2)
      expect(await records.cancelPendingByChannel(first.id, T2)).toBe(0)
      const rows = await fixture.db.all<{ id: number; status: string }>(
        'SELECT id, status FROM notification_records ORDER BY id',
      )
      expect(rows).toEqual([
        { id: due.id, status: 'cancelled' },
        { id: future.id, status: 'cancelled' },
        { id: sent.id, status: 'sent' },
        { id: other.id, status: 'pending' },
      ])
    })

    it('cancels all pending records across channels and preserves other states', async () => {
      const first = await createChannel(fixture.db, { name: 'First' })
      const second = await createChannel(fixture.db, { name: 'Second' }, T2)
      const records = notificationRecords(fixture.db)
      const [pendingOne, pendingTwo, sent, failed] = await records.insertMany([
        recordInput(first.id, 'pending-one'),
        recordInput(second.id, 'pending-two'),
        recordInput(first.id, 'sent'),
        recordInput(second.id, 'failed'),
      ])
      await records.claim(sent.id, T1)
      await records.markSent(sent.id, 1, T2)
      await records.claim(failed.id, T1)
      await records.markFailed(failed.id, 1, 'rejected', T2)

      await expect(records.cancelAllPending('not-a-time')).rejects.toThrow(RangeError)
      expect(await records.cancelAllPending('2026-12-25T18:00:00+08:00')).toBe(2)
      expect(await records.cancelAllPending(T3)).toBe(0)
      expect(
        await fixture.db.all(
          'SELECT id, status, updated_at, attempts, next_attempt_at FROM notification_records ORDER BY id',
        ),
      ).toEqual([
        {
          id: pendingOne.id,
          status: 'cancelled',
          updated_at: T2,
          attempts: 0,
          next_attempt_at: T1,
        },
        {
          id: pendingTwo.id,
          status: 'cancelled',
          updated_at: T2,
          attempts: 0,
          next_attempt_at: T1,
        },
        { id: sent.id, status: 'sent', updated_at: T2, attempts: 1, next_attempt_at: T1 },
        { id: failed.id, status: 'failed', updated_at: T2, attempts: 1, next_attempt_at: T1 },
      ])
      expect(await records.listDue(T3, 10)).toEqual([])
    })

    it('lists due records only for enabled channels, ordered and limited', async () => {
      const enabled = await createChannel(fixture.db, { name: 'Enabled' })
      const disabled = await createChannel(fixture.db, { name: 'Disabled', enabled: false }, T1)
      const records = notificationRecords(fixture.db)
      const [second, first, hidden, future] = await records.insertMany([
        recordInput(enabled.id, 'second', { next_attempt_at: T2 }),
        recordInput(enabled.id, 'first', { next_attempt_at: T1 }),
        recordInput(disabled.id, 'hidden', { next_attempt_at: T1 }),
        recordInput(enabled.id, 'future', { next_attempt_at: T3 }),
      ])

      const due = await records.listDue(T2, 10)
      expect(due.map((record) => record.id)).toEqual([first.id, second.id])
      expect(due.map((record) => record.event_key)).not.toContain(hidden.event_key)
      expect(due.map((record) => record.event_key)).not.toContain(future.event_key)
      expect((await records.listDue(T2, 1)).map((record) => record.id)).toEqual([first.id])
      expect(await records.listDue(T0, 10)).toEqual([])
      await expect(records.listDue(T2, 0)).rejects.toThrow(RangeError)
    })

    it('releases stuck sending records back to pending once they pass the threshold', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])
      await records.claim(record.id, T1)

      const atThreshold = new Date(Date.parse(T1) + NOTIFICATION_STUCK_MS).toISOString()
      expect(await records.releaseStuck(atThreshold)).toBe(0)
      expect((await records.latestPerChannel())[0]).toMatchObject({ status: 'sending' })

      const afterThreshold = new Date(Date.parse(T1) + NOTIFICATION_STUCK_MS + 1).toISOString()
      expect(await records.releaseStuck(afterThreshold)).toBe(1)
      expect((await records.latestPerChannel())[0]).toMatchObject({
        id: record.id,
        status: 'pending',
        attempts: 1,
        next_attempt_at: afterThreshold,
        updated_at: afterThreshold,
      })
      expect(await records.releaseStuck(afterThreshold)).toBe(0)
      expect((await records.listDue(afterThreshold, 10)).map((item) => item.id)).toEqual([
        record.id,
      ])
    })

    it('fails stuck records at the attempt limit and releases records below it', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [maxed, third, exhaustedPending] = await records.insertMany([
        recordInput(channel.id, 'maxed'),
        recordInput(channel.id, 'third'),
        recordInput(channel.id, 'exhausted-pending'),
      ])
      await fixture.db.run(
        "UPDATE notification_records SET status = 'sending', attempts = 5, updated_at = ? WHERE id = ?",
        [T1, maxed.id],
      )
      await fixture.db.run(
        "UPDATE notification_records SET status = 'sending', attempts = 3, updated_at = ? WHERE id = ?",
        [T1, third.id],
      )
      await fixture.db.run('UPDATE notification_records SET attempts = 5 WHERE id = ?', [
        exhaustedPending.id,
      ])
      const afterThreshold = new Date(Date.parse(T1) + NOTIFICATION_STUCK_MS + 1).toISOString()

      expect(await records.listDue(afterThreshold, 10)).toEqual([])
      expect(await records.releaseStuck(afterThreshold)).toBe(1)
      expect(
        await fixture.db.all(
          'SELECT status, attempts, last_error, next_attempt_at, updated_at FROM notification_records WHERE id = ?',
          [maxed.id],
        ),
      ).toEqual([
        {
          status: 'failed',
          attempts: 5,
          last_error: 'unknown',
          next_attempt_at: T1,
          updated_at: afterThreshold,
        },
      ])
      expect(
        await fixture.db.all(
          'SELECT status, attempts, last_error, next_attempt_at, updated_at FROM notification_records WHERE id = ?',
          [exhaustedPending.id],
        ),
      ).toEqual([
        {
          status: 'failed',
          attempts: 5,
          last_error: 'unknown',
          next_attempt_at: T1,
          updated_at: afterThreshold,
        },
      ])
      expect(
        await fixture.db.all(
          'SELECT status, attempts, next_attempt_at, updated_at FROM notification_records WHERE id = ?',
          [third.id],
        ),
      ).toEqual([
        {
          status: 'pending',
          attempts: 3,
          next_attempt_at: afterThreshold,
          updated_at: afterThreshold,
        },
      ])
      expect((await records.listDue(afterThreshold, 10)).map((item) => item.id)).toEqual([third.id])
      expect(await records.claim(third.id, afterThreshold)).toMatchObject({
        status: 'sending',
        attempts: 4,
      })
      expect(await records.claim(maxed.id, afterThreshold)).toBeNull()
      expect(await records.claim(exhaustedPending.id, afterThreshold)).toBeNull()
    })

    it('revives cancelled and expired records on insertMany and skips other statuses', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [cancelled] = await records.insertMany([
        recordInput(channel.id, 'cancelled-key', { payload: payload('旧作废') }),
      ])
      expect(await records.cancelPendingByChannel(channel.id, T2)).toBe(1)

      const [revivedCancelled] = await records.insertMany([
        recordInput(channel.id, 'cancelled-key', {
          payload: payload('新作废'),
          next_attempt_at: T3,
          created_at: T3,
          updated_at: T3,
        }),
      ])
      expect(revivedCancelled).toMatchObject({
        id: cancelled.id,
        status: 'pending',
        attempts: 0,
        next_attempt_at: T3,
        last_error: null,
        created_at: T3,
        updated_at: T3,
        sent_at: null,
        payload: payload('新作废'),
      })

      expect(
        await records.insertMany([
          recordInput(channel.id, 'cancelled-key', {
            payload: payload('不应覆盖'),
            created_at: T3,
            updated_at: T3,
          }),
        ]),
      ).toEqual([])
      expect(
        await fixture.db.all('SELECT payload FROM notification_records WHERE id = ?', [
          cancelled.id,
        ]),
      ).toEqual([{ payload: JSON.stringify(payload('新作废')) }])

      const [expired] = await records.insertMany([
        recordInput(channel.id, 'expired-key', { payload: payload('旧过期') }),
      ])
      expect(await records.claim(expired.id, T1)).toMatchObject({ status: 'sending', attempts: 1 })
      expect(await records.scheduleRetry(expired.id, 1, T2, 'network', T1)).toBe(true)
      expect(await records.markExpired(expired.id, T2)).toBe(true)
      const [revivedExpired] = await records.insertMany([
        recordInput(channel.id, 'expired-key', {
          payload: payload('新过期'),
          next_attempt_at: T3,
          created_at: T3,
          updated_at: T3,
        }),
      ])
      expect(revivedExpired).toMatchObject({
        id: expired.id,
        status: 'pending',
        attempts: 0,
        next_attempt_at: T3,
        last_error: null,
        created_at: T3,
        updated_at: T3,
        sent_at: null,
        payload: payload('新过期'),
      })

      const [sending] = await records.insertMany([
        recordInput(channel.id, 'sending-key', { payload: payload('旧发送中') }),
      ])
      expect(await records.claim(sending.id, T1)).toMatchObject({ status: 'sending' })
      const [sent] = await records.insertMany([
        recordInput(channel.id, 'sent-key', { payload: payload('旧已发送') }),
      ])
      expect(await records.claim(sent.id, T1)).toMatchObject({ status: 'sending' })
      expect(await records.markSent(sent.id, 1, T2)).toBe(true)
      const [failed] = await records.insertMany([
        recordInput(channel.id, 'failed-key', { payload: payload('旧失败') }),
      ])
      expect(await records.claim(failed.id, T1)).toMatchObject({ status: 'sending' })
      expect(await records.markFailed(failed.id, 1, 'unknown', T2)).toBe(true)
      const [pending] = await records.insertMany([
        recordInput(channel.id, 'pending-key', { payload: payload('旧待发送') }),
      ])

      expect(
        await records.insertMany([
          recordInput(channel.id, 'sending-key', { payload: payload('不应覆盖') }),
          recordInput(channel.id, 'sent-key', { payload: payload('不应覆盖') }),
          recordInput(channel.id, 'failed-key', { payload: payload('不应覆盖') }),
          recordInput(channel.id, 'pending-key', { payload: payload('不应覆盖') }),
        ]),
      ).toEqual([])
      expect(
        await fixture.db.all(
          'SELECT id, status, attempts, payload FROM notification_records WHERE id IN (?, ?, ?, ?) ORDER BY id',
          [sending.id, sent.id, failed.id, pending.id],
        ),
      ).toEqual([
        {
          id: sending.id,
          status: 'sending',
          attempts: 1,
          payload: JSON.stringify(payload('旧发送中')),
        },
        { id: sent.id, status: 'sent', attempts: 1, payload: JSON.stringify(payload('旧已发送')) },
        {
          id: failed.id,
          status: 'failed',
          attempts: 1,
          payload: JSON.stringify(payload('旧失败')),
        },
        {
          id: pending.id,
          status: 'pending',
          attempts: 0,
          payload: JSON.stringify(payload('旧待发送')),
        },
      ])
    })

    it('returns raw payload text from listDue and claim without failing the whole batch', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [good, bad] = await records.insertMany([
        recordInput(channel.id, 'good'),
        recordInput(channel.id, 'bad'),
      ])
      await fixture.db.run('UPDATE notification_records SET payload = ? WHERE id = ?', [
        '{"title":1}',
        bad.id,
      ])

      const due = await records.listDue(T1, 10)
      expect(due.map((record) => record.id)).toEqual([good.id, bad.id])
      expect(due[0]?.payload).toBe(JSON.stringify(payload('通知 good')))
      expect(due[1]?.payload).toBe('{"title":1}')

      expect(await records.claim(bad.id, T1)).toMatchObject({
        id: bad.id,
        status: 'sending',
        attempts: 1,
        payload: '{"title":1}',
      })
    })

    it('reports whether an event exists only for pending, sending, sent and failed records', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [pendingRecord] = await records.insertMany([
        recordInput(channel.id, 'expiry:2026-12-27', { event_type: 'domain_expiry_digest' }),
      ])

      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-27')).toBe(true)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-28')).toBe(false)
      expect(await records.existsByEvent('operation', 'expiry:2026-12-27')).toBe(false)

      expect(await records.claim(pendingRecord.id, T1)).toMatchObject({ status: 'sending' })
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-27')).toBe(true)
      expect(await records.markSent(pendingRecord.id, 1, T2)).toBe(true)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-27')).toBe(true)

      const [failedRecord] = await records.insertMany([
        recordInput(channel.id, 'expiry:2026-12-29', { event_type: 'domain_expiry_digest' }),
      ])
      expect(await records.claim(failedRecord.id, T1)).toMatchObject({ status: 'sending' })
      expect(await records.markFailed(failedRecord.id, 1, 'unknown', T2)).toBe(true)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-29')).toBe(true)

      const [cancelledRecord] = await records.insertMany([
        recordInput(channel.id, 'expiry:2026-12-30', { event_type: 'domain_expiry_digest' }),
      ])
      expect(await records.cancelPendingByChannel(channel.id, T2)).toBe(1)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-30')).toBe(false)
      expect(
        await fixture.db.all('SELECT status FROM notification_records WHERE id = ?', [
          cancelledRecord.id,
        ]),
      ).toEqual([{ status: 'cancelled' }])

      const [expiredRecord] = await records.insertMany([
        recordInput(channel.id, 'expiry:2026-12-31', { event_type: 'domain_expiry_digest' }),
      ])
      expect(await records.markExpired(expiredRecord.id, T2)).toBe(true)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-31')).toBe(false)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-27')).toBe(true)
      expect(await records.existsByEvent('domain_expiry_digest', 'expiry:2026-12-29')).toBe(true)
    })

    it('deletes old records before the cutoff with a per-call limit', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const cutoff = '2026-12-20T00:00:00.000Z'
      const old1 = '2026-12-18T00:00:00.000Z'
      const old2 = '2026-12-19T00:00:00.000Z'
      const new1 = '2026-12-20T00:00:00.000Z'
      const new2 = '2026-12-21T00:00:00.000Z'
      await records.insertMany([
        recordInput(channel.id, 'new2', { created_at: new2 }),
        recordInput(channel.id, 'old2', { created_at: old2 }),
        recordInput(channel.id, 'old1', { created_at: old1 }),
        recordInput(channel.id, 'new1', { created_at: new1 }),
      ])

      expect(await records.deleteOldBefore(cutoff, 1)).toBe(1)
      expect(
        (
          await fixture.db.all<{ event_key: string }>(
            'SELECT event_key FROM notification_records ORDER BY created_at',
          )
        ).map((row) => row.event_key),
      ).toEqual(['old2', 'new1', 'new2'])
      expect(await records.deleteOldBefore(cutoff, 10)).toBe(1)
      expect(
        (
          await fixture.db.all<{ event_key: string }>(
            'SELECT event_key FROM notification_records ORDER BY created_at',
          )
        ).map((row) => row.event_key),
      ).toEqual(['new1', 'new2'])
      expect(await records.deleteOldBefore(cutoff, 10)).toBe(0)
      await expect(records.deleteOldBefore(cutoff, 0)).rejects.toThrow(RangeError)
    })

    it('returns the latest record per channel', async () => {
      const first = await createChannel(fixture.db, { name: 'First' })
      const second = await createChannel(fixture.db, { name: 'Second' }, T2)
      await createChannel(fixture.db, { name: 'Empty' }, T3)
      const records = notificationRecords(fixture.db)

      // 后插入的记录 created_at 更早：最近一条按 created_at 判断，不按 id。
      const [firstLate] = await records.insertMany([
        recordInput(first.id, 'late', { created_at: T2, payload: payload('late') }),
      ])
      await records.insertMany([
        recordInput(first.id, 'early', { created_at: T1, payload: payload('early') }),
      ])
      const [secondOnly] = await records.insertMany([
        recordInput(second.id, 'only', { created_at: T1, payload: payload('only') }),
      ])
      expect((await records.latestPerChannel()).map((record) => record.id)).toEqual([
        firstLate.id,
        secondOnly.id,
      ])

      // created_at 相同时按 id 取最新。
      const [tie] = await records.insertMany([
        recordInput(first.id, 'tie', { created_at: T2, payload: payload('tie') }),
      ])
      expect((await records.latestPerChannel())[0]).toMatchObject({
        id: tie.id,
        event_key: 'tie',
      })
      expect(await records.latestPerChannel()).toHaveLength(2)
      expect((await records.latestPerChannel())[0].id).toBe(tie.id)
    })

    it('normalizes timestamps on write and comparison', async () => {
      const channels = notificationChannels(fixture.db)
      const channel = await createChannel(fixture.db, {}, '2026-12-25T09:00:00Z')
      expect(channel.created_at).toBe(T1)
      expect(channel.updated_at).toBe(T1)
      expect(
        await channels.update(channel.id, { name: 'Renamed' }, '2026-12-25T18:00:00+08:00'),
      ).toMatchObject({
        updated_at: T2,
      })

      const settings = appSettings(fixture.db)
      await settings.set('normalized', '{}', '2026-12-25T09:00:00Z')
      expect(
        await fixture.db.all('SELECT updated_at FROM app_settings WHERE key = ?', ['normalized']),
      ).toEqual([{ updated_at: T1 }])
      expect(await settings.insertIfAbsent('inserted', '{}', '2026-12-25T18:00:00+08:00')).toBe(
        true,
      )
      expect(
        await fixture.db.all('SELECT updated_at FROM app_settings WHERE key = ?', ['inserted']),
      ).toEqual([{ updated_at: T2 }])

      const records = notificationRecords(fixture.db)
      const [storedNoMs, storedOffset, utcNow, offsetNow, notDue] = await records.insertMany([
        recordInput(channel.id, 'no-ms', {
          next_attempt_at: '2026-12-25T09:00:00Z',
          created_at: '2026-12-25T09:00:00Z',
          updated_at: '2026-12-25T09:00:00Z',
        }),
        recordInput(channel.id, 'stored-offset', {
          next_attempt_at: '2026-12-25T17:00:00+08:00',
        }),
        recordInput(channel.id, 'utc-now'),
        recordInput(channel.id, 'offset-now'),
        recordInput(channel.id, 'not-due'),
      ])
      expect(storedNoMs).toMatchObject({
        next_attempt_at: T1,
        created_at: T1,
        updated_at: T1,
      })
      expect(storedOffset.next_attempt_at).toBe(T1)

      // 存的时候不带毫秒，now 带毫秒：同一时刻，认领成功。
      expect(await records.claim(storedNoMs.id, T1)).toMatchObject({
        status: 'sending',
        attempts: 1,
        updated_at: T1,
      })
      // 存的是带 +08:00 偏移的同一时刻，用 UTC 的 now 认领成功。
      expect(await records.claim(storedOffset.id, T1)).toMatchObject({
        status: 'sending',
        attempts: 1,
        next_attempt_at: T1,
      })
      // now 带 +08:00 偏移与传 UTC 结果相同。
      const byUtc = await records.claim(utcNow.id, T1)
      const byOffset = await records.claim(offsetNow.id, '2026-12-25T17:00:00+08:00')
      expect(byUtc).toMatchObject({
        status: 'sending',
        attempts: 1,
        next_attempt_at: T1,
        updated_at: T1,
      })
      expect(byOffset).toMatchObject({
        status: 'sending',
        attempts: 1,
        next_attempt_at: T1,
        updated_at: T1,
      })
      const timestampsOf = (record: typeof byUtc) =>
        record && {
          channel_id: record.channel_id,
          status: record.status,
          attempts: record.attempts,
          next_attempt_at: record.next_attempt_at,
          last_error: record.last_error,
          created_at: record.created_at,
          updated_at: record.updated_at,
          sent_at: record.sent_at,
        }
      expect(timestampsOf(byOffset)).toEqual(timestampsOf(byUtc))
      // 偏移换算是 08:59:59 UTC，未到 T1，认领失败。
      expect(await records.claim(notDue.id, '2026-12-25T16:59:59+08:00')).toBeNull()
    })

    it('rejects unparseable timestamps with RangeError before writing', async () => {
      const settings = appSettings(fixture.db)
      const channels = notificationChannels(fixture.db)
      const records = notificationRecords(fixture.db)
      const channel = await createChannel(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])

      await expect(settings.set('bad-time', '{}', 'not-a-time')).rejects.toThrow(RangeError)
      await expect(settings.insertIfAbsent('bad-time', '{}', 'not-a-time')).rejects.toThrow(
        RangeError,
      )
      await expect(
        channels.create(
          {
            type: 'webhook',
            name: 'Bad',
            config_encrypted: 'enc',
            hint: '****',
            enabled: true,
          },
          'not-a-time',
        ),
      ).rejects.toThrow(RangeError)
      await expect(channels.update(channel.id, { name: 'Bad' }, 'not-a-time')).rejects.toThrow(
        RangeError,
      )
      await expect(
        records.insertMany([
          recordInput(channel.id, 'bad-next', { next_attempt_at: 'not-a-time' }),
        ]),
      ).rejects.toThrow(RangeError)
      await expect(
        records.insertMany([recordInput(channel.id, 'bad-created', { created_at: 'not-a-time' })]),
      ).rejects.toThrow(RangeError)
      await expect(
        records.insertMany([recordInput(channel.id, 'bad-updated', { updated_at: 'not-a-time' })]),
      ).rejects.toThrow(RangeError)
      await expect(records.claim(record.id, 'not-a-time')).rejects.toThrow(RangeError)
      await expect(records.markSent(record.id, 1, 'not-a-time')).rejects.toThrow(RangeError)
      await expect(records.markFailed(record.id, 1, 'timeout', 'not-a-time')).rejects.toThrow(
        RangeError,
      )
      await expect(
        records.scheduleRetry(record.id, 1, 'not-a-time', 'timeout', T2),
      ).rejects.toThrow(RangeError)
      await expect(
        records.scheduleRetry(record.id, 1, T3, 'timeout', 'not-a-time'),
      ).rejects.toThrow(RangeError)
      await expect(records.markExpired(record.id, 'not-a-time')).rejects.toThrow(RangeError)
      await expect(records.cancelPendingByChannel(channel.id, 'not-a-time')).rejects.toThrow(
        RangeError,
      )
      await expect(records.releaseStuck('not-a-time')).rejects.toThrow(RangeError)
      await expect(records.listDue('not-a-time', 10)).rejects.toThrow(RangeError)
      await expect(records.deleteOldBefore('not-a-time', 10)).rejects.toThrow(RangeError)

      expect(await settings.get('bad-time')).toBeNull()
      expect(await channels.list()).toHaveLength(1)
      expect(
        await fixture.db.all(
          'SELECT id, status, attempts, next_attempt_at, created_at, updated_at FROM notification_records',
        ),
      ).toEqual([
        {
          id: record.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: T1,
          created_at: T1,
          updated_at: T1,
        },
      ])
    })

    it('rejects non-string and timezone-less timestamps with RangeError before writing', async () => {
      const settings = appSettings(fixture.db)
      const channels = notificationChannels(fixture.db)
      const records = notificationRecords(fixture.db)
      const channel = await createChannel(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])
      const invalidValues: unknown[] = [
        0,
        1700000000000,
        undefined,
        null,
        true,
        false,
        new Date(T1),
        [],
        {},
        '2026-12-25T08:00:00',
        '2026-12-25',
        '2026-12-25T08:00:00+0800',
        '2026-12-25T24:00:00Z',
        '2026-12-25T24:00:00+08:00',
        '2026-12-25T24:00:00.000Z',
        '2026-12-25T25:00:00Z',
        '2026-12-25T12:60:00Z',
        '2026-12-25T12:00:60Z',
        '2026-02-30T00:00:00Z',
        '2026-02-29T00:00:00Z',
        '1900-02-29T00:00:00Z',
        '2100-02-29T00:00:00Z',
        '2026-04-31T00:00:00Z',
        '2026-04-00T00:00:00Z',
        '2026-12-25T23:59:60Z',
        '2026-00-10T00:00:00Z',
        '2026-13-10T00:00:00Z',
        '2026-12-00T00:00:00Z',
        '2026-12-32T00:00:00Z',
        '2026-12-25T08:00:00+24:00',
        '2026-12-25T08:00:00-24:00',
        '2026-12-25T08:00:00+08:60',
        '2026-12-25T08:00:00+08:99',
        '2026-12-25T08:00:00.1234Z',
        ['2026-12-25T08:00:00Z'],
        '0000-01-01T00:00:00+08:00',
        '0000-01-01T00:00:00+00:01',
        '0000-01-01T00:00:00.001+00:01',
        '9999-12-31T23:59:59-05:00',
        '9999-12-31T23:59:59-00:01',
        '9999-12-31T23:30:00-00:30',
        '9999-12-31T23:30:00.000-00:30',
        '0000-01-01T00:00:00+23:59',
        '9999-12-31T23:59:59.999-23:59',
        '2026-12-25t08:00:00Z',
        '02026-12-25T08:00:00Z',
        '2026-12-25T08:00:00Z ',
        '',
        '   ',
        'not-a-time',
      ]

      for (const [index, value] of invalidValues.entries()) {
        const timestamp = value as string
        await expect(settings.set('bad-time', '{}', timestamp)).rejects.toThrow(RangeError)
        await expect(settings.insertIfAbsent('bad-time', '{}', timestamp)).rejects.toThrow(
          RangeError,
        )
        await expect(
          channels.create(
            {
              type: 'webhook',
              name: 'Bad',
              config_encrypted: 'enc',
              hint: '****',
              enabled: true,
            },
            timestamp,
          ),
        ).rejects.toThrow(RangeError)
        await expect(channels.update(channel.id, { name: 'Bad' }, timestamp)).rejects.toThrow(
          RangeError,
        )
        await expect(
          records.insertMany([
            recordInput(channel.id, `bad-next-${index}`, { next_attempt_at: timestamp }),
          ]),
        ).rejects.toThrow(RangeError)
        await expect(
          records.insertMany([
            recordInput(channel.id, `bad-created-${index}`, { created_at: timestamp }),
          ]),
        ).rejects.toThrow(RangeError)
        await expect(
          records.insertMany([
            recordInput(channel.id, `bad-updated-${index}`, { updated_at: timestamp }),
          ]),
        ).rejects.toThrow(RangeError)
        await expect(records.claim(record.id, timestamp)).rejects.toThrow(RangeError)
        await expect(records.markSent(record.id, 1, timestamp)).rejects.toThrow(RangeError)
        await expect(records.markFailed(record.id, 1, 'timeout', timestamp)).rejects.toThrow(
          RangeError,
        )
        await expect(records.scheduleRetry(record.id, 1, timestamp, 'timeout', T2)).rejects.toThrow(
          RangeError,
        )
        await expect(records.scheduleRetry(record.id, 1, T3, 'timeout', timestamp)).rejects.toThrow(
          RangeError,
        )
        await expect(records.markExpired(record.id, timestamp)).rejects.toThrow(RangeError)
        await expect(records.cancelPendingByChannel(channel.id, timestamp)).rejects.toThrow(
          RangeError,
        )
        await expect(records.releaseStuck(timestamp)).rejects.toThrow(RangeError)
        await expect(records.listDue(timestamp, 10)).rejects.toThrow(RangeError)
        await expect(records.deleteOldBefore(timestamp, 10)).rejects.toThrow(RangeError)
      }

      expect(await settings.get('bad-time')).toBeNull()
      expect(await fixture.db.all('SELECT key FROM app_settings')).toEqual([])
      expect(await channels.list()).toEqual([channel])
      expect(
        await fixture.db.all(
          'SELECT id, status, attempts, next_attempt_at, created_at, updated_at FROM notification_records',
        ),
      ).toEqual([
        {
          id: record.id,
          status: 'pending',
          attempts: 0,
          next_attempt_at: T1,
          created_at: T1,
          updated_at: T1,
        },
      ])
    })

    it('treats equivalent timezone forms as the same instant', async () => {
      const settings = appSettings(fixture.db)
      const channels = notificationChannels(fixture.db)
      const records = notificationRecords(fixture.db)
      const forms = [
        '2026-12-25T09:00:00Z',
        '2026-12-25T09:00:00z',
        '2026-12-25T17:00:00+08:00',
        '2026-12-25T04:00:00-05:00',
      ]

      for (const [index, form] of forms.entries()) {
        await settings.set(`equivalent-${index}`, '{}', form)
        const channel = await createChannel(fixture.db, { name: `Channel ${index}` }, form)
        expect(channel).toMatchObject({ created_at: T1, updated_at: T1 })
      }
      expect(await settings.get('equivalent-0')).toBe('{}')
      expect(
        await fixture.db.all<{ updated_at: string }>(
          'SELECT updated_at FROM app_settings ORDER BY key',
        ),
      ).toEqual(forms.map(() => ({ updated_at: T1 })))
      expect(
        (await channels.list()).map((channel) => [channel.created_at, channel.updated_at]),
      ).toEqual(forms.map(() => [T1, T1]))

      const [channel] = await channels.list()
      const inserted = []
      for (const [index, form] of forms.entries()) {
        const [stored] = await records.insertMany([
          recordInput(channel.id, `equivalent-${index}`, { next_attempt_at: form }),
        ])
        expect(stored.next_attempt_at).toBe(T1)
        inserted.push(stored)
      }
      for (const [index, stored] of inserted.entries()) {
        const claimForm = forms[(index + 1) % forms.length]
        expect(await records.claim(stored.id, claimForm)).toMatchObject({
          status: 'sending',
          attempts: 1,
          updated_at: T1,
        })
      }

      // 偏移写法按同一时刻比较：08:59:59Z 仍未到 09:00:01Z。
      const [notDue] = await records.insertMany([
        recordInput(channel.id, 'not-due', { next_attempt_at: '2026-12-25T17:00:01+08:00' }),
      ])
      expect(await records.claim(notDue.id, '2026-12-25T03:59:59-05:00')).toBeNull()

      for (const [index, [form, expected]] of ACCEPTED_TIMESTAMPS.entries()) {
        const key = `accepted-${index}`
        await settings.set(key, '{}', form)
        expect(
          await fixture.db.all('SELECT updated_at FROM app_settings WHERE key = ?', [key]),
        ).toEqual([{ updated_at: expected }])
        const [stored] = await records.insertMany([
          recordInput(channel.id, key, { next_attempt_at: form }),
        ])
        expect(stored.next_attempt_at).toBe(expected)
      }

      const leapChannel = await createChannel(
        fixture.db,
        { name: 'Leap 2024' },
        '2024-02-29T00:00:00Z',
      )
      expect(leapChannel).toMatchObject({
        created_at: '2024-02-29T00:00:00.000Z',
        updated_at: '2024-02-29T00:00:00.000Z',
      })
    })

    it('reads back every accepted timestamp form and accepts it unchanged when passed in again', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const inserted = await records.insertMany(
        ACCEPTED_TIMESTAMPS.map(([form], index) =>
          recordInput(channel.id, `idempotent-${index}`, { next_attempt_at: form }),
        ),
      )
      expect(inserted).toHaveLength(ACCEPTED_TIMESTAMPS.length)

      for (const [index, sample] of ACCEPTED_TIMESTAMPS.entries()) {
        const expected = sample[1]
        const [read] = await fixture.db.all<{ next_attempt_at: string }>(
          'SELECT next_attempt_at FROM notification_records WHERE id = ?',
          [inserted[index].id],
        )
        expect(read.next_attempt_at).toBe(expected)
        expect(await records.claim(inserted[index].id, read.next_attempt_at)).toMatchObject({
          status: 'sending',
          attempts: 1,
          next_attempt_at: expected,
          updated_at: expected,
        })
      }
    })

    it('claims at the boundary when stored and compared times use different offsets', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([
        recordInput(channel.id, 'offset-boundary', {
          next_attempt_at: '2026-12-25T17:00:00+08:00',
        }),
      ])
      expect(record.next_attempt_at).toBe(T1)
      expect(await records.claim(record.id, '2026-12-25T03:59:59.999-05:00')).toBeNull()
      expect(await records.claim(record.id, '2026-12-25T04:00:00-05:00')).toMatchObject({
        status: 'sending',
        attempts: 1,
        next_attempt_at: T1,
        updated_at: T1,
      })
    })

    it('writes nothing when a later record in a batch has an invalid time', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      await expect(
        records.insertMany([
          recordInput(channel.id, 'valid-first'),
          recordInput(channel.id, 'invalid-second', { next_attempt_at: '2026-02-30T00:00:00Z' }),
        ]),
      ).rejects.toThrow(RangeError)
      expect(await fixture.db.all('SELECT id FROM notification_records')).toEqual([])
    })

    it('rejects state updates from the loser of a claim race', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])
      const loser = notificationRecords(fixture.db)
      const [candidate] = await loser.listDue(T1, 10)
      expect(candidate.attempts).toBe(0)
      expect(await records.claim(candidate.id, T1)).toMatchObject({
        status: 'sending',
        attempts: 1,
      })
      expect(await loser.claim(candidate.id, T1)).toBeNull()

      expect(await loser.markSent(candidate.id, candidate.attempts, T2)).toBe(false)
      expect(await loser.markFailed(candidate.id, candidate.attempts, 'rejected', T2)).toBe(false)
      expect(await loser.scheduleRetry(candidate.id, candidate.attempts, T3, 'timeout', T2)).toBe(
        false,
      )
      expect(await loser.markExpired(candidate.id, T2)).toBe(false)
      expect(
        await fixture.db.all(
          'SELECT status, attempts, next_attempt_at, last_error, sent_at, updated_at FROM notification_records WHERE id = ?',
          [record.id],
        ),
      ).toEqual([
        {
          status: 'sending',
          attempts: 1,
          next_attempt_at: T1,
          last_error: null,
          sent_at: null,
          updated_at: T1,
        },
      ])
    })

    it('claims when now equals next_attempt_at and refuses one millisecond earlier', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([
        recordInput(channel.id, 'event-1', { next_attempt_at: T1 }),
      ])
      expect(await records.claim(record.id, '2026-12-25T08:59:59.999Z')).toBeNull()
      expect(await records.claim(record.id, '2026-12-25T09:00:00.000Z')).toMatchObject({
        status: 'sending',
        attempts: 1,
        updated_at: T1,
      })
    })

    it('stores normalized timestamps written by state changes', async () => {
      const records = notificationRecords(fixture.db)
      const channel = await createChannel(fixture.db)
      const other = await createChannel(fixture.db, { name: 'Other' }, T2)
      const [retried, expired, sent, stuck, cancelled] = await records.insertMany([
        recordInput(channel.id, 'retried'),
        recordInput(channel.id, 'expired'),
        recordInput(channel.id, 'sent'),
        recordInput(channel.id, 'stuck'),
        recordInput(other.id, 'cancelled'),
      ])

      await records.claim(retried.id, T1)
      expect(
        await records.scheduleRetry(
          retried.id,
          1,
          '2026-12-25T18:00:00+08:00',
          'timeout',
          '2026-12-25T09:00:00Z',
        ),
      ).toBe(true)
      expect(
        await fixture.db.all(
          'SELECT next_attempt_at, updated_at FROM notification_records WHERE id = ?',
          [retried.id],
        ),
      ).toEqual([{ next_attempt_at: T2, updated_at: T1 }])

      await records.claim(retried.id, T2)
      expect(await records.markFailed(retried.id, 2, 'rejected', '2026-12-25T19:00:00+08:00')).toBe(
        true,
      )
      expect(
        await fixture.db.all('SELECT status, updated_at FROM notification_records WHERE id = ?', [
          retried.id,
        ]),
      ).toEqual([{ status: 'failed', updated_at: T3 }])

      expect(await records.markExpired(expired.id, '2026-12-25T19:00:00+08:00')).toBe(true)
      expect(
        await fixture.db.all('SELECT status, updated_at FROM notification_records WHERE id = ?', [
          expired.id,
        ]),
      ).toEqual([{ status: 'expired', updated_at: T3 }])

      await records.claim(sent.id, T1)
      expect(await records.markSent(sent.id, 1, '2026-12-25T19:00:00+08:00')).toBe(true)
      expect(
        await fixture.db.all(
          'SELECT status, sent_at, updated_at FROM notification_records WHERE id = ?',
          [sent.id],
        ),
      ).toEqual([{ status: 'sent', sent_at: T3, updated_at: T3 }])

      expect(await records.cancelPendingByChannel(other.id, '2026-12-25T21:00:00+08:00')).toBe(1)
      expect(
        await fixture.db.all('SELECT status, updated_at FROM notification_records WHERE id = ?', [
          cancelled.id,
        ]),
      ).toEqual([{ status: 'cancelled', updated_at: '2026-12-25T13:00:00.000Z' }])

      await records.claim(stuck.id, T1)
      const releaseAt = '2026-12-25T06:05:00.001-05:00'
      expect(await records.releaseStuck(releaseAt)).toBe(1)
      expect(
        await fixture.db.all(
          'SELECT status, next_attempt_at, updated_at FROM notification_records WHERE id = ?',
          [stuck.id],
        ),
      ).toEqual([
        {
          status: 'pending',
          next_attempt_at: '2026-12-25T11:05:00.001Z',
          updated_at: '2026-12-25T11:05:00.001Z',
        },
      ])
    })

    it('lets exactly one concurrent claim win and increments attempts once', async () => {
      await withTwoDbs(async (firstDb, secondDb) => {
        const channel = await createChannel(firstDb)
        const [record] = await notificationRecords(firstDb).insertMany([
          recordInput(channel.id, 'event-1'),
        ])

        const results = await Promise.all([
          notificationRecords(firstDb).claim(record.id, T1),
          notificationRecords(secondDb).claim(record.id, T1),
        ])
        const winners = results.filter((result) => result !== null)
        expect(winners).toHaveLength(1)
        expect(winners[0]).toMatchObject({ id: record.id, status: 'sending', attempts: 1 })
        expect(
          await firstDb.all('SELECT status, attempts FROM notification_records WHERE id = ?', [
            record.id,
          ]),
        ).toEqual([{ status: 'sending', attempts: 1 }])
      })
    })

    it('lets exactly one concurrent insertIfAbsent win', async () => {
      await withTwoDbs(async (firstDb, secondDb) => {
        const results = await Promise.all([
          appSettings(firstDb).insertIfAbsent('shared-key', '{"from":1}', T1),
          appSettings(secondDb).insertIfAbsent('shared-key', '{"from":2}', T2),
        ])
        expect(results.filter(Boolean)).toHaveLength(1)
        const winner = results[0] ? 0 : 1
        expect(await appSettings(firstDb).get('shared-key')).toBe(
          winner === 0 ? '{"from":1}' : '{"from":2}',
        )
        expect(
          await firstDb.all('SELECT updated_at FROM app_settings WHERE key = ?', ['shared-key']),
        ).toEqual([{ updated_at: winner === 0 ? T1 : T2 }])
      })
    })

    it('ignores an old attempt outcome after the record is released and reclaimed', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])
      expect(await records.claim(record.id, T1)).toMatchObject({ status: 'sending', attempts: 1 })
      const releasedAt = new Date(Date.parse(T1) + NOTIFICATION_STUCK_MS + 1).toISOString()
      expect(await records.releaseStuck(releasedAt)).toBe(1)
      expect(await records.claim(record.id, releasedAt)).toMatchObject({
        status: 'sending',
        attempts: 2,
      })

      // A 迟到的旧尝试结果（attempts=1）全部无效，记录保持 B 认领后的原样。
      expect(await records.markSent(record.id, 1, T3)).toBe(false)
      expect(await records.scheduleRetry(record.id, 1, T3, 'timeout', T3)).toBe(false)
      expect(await records.markFailed(record.id, 1, 'rejected', T3)).toBe(false)
      expect(
        await fixture.db.all(
          'SELECT status, attempts, next_attempt_at, last_error, sent_at, updated_at FROM notification_records WHERE id = ?',
          [record.id],
        ),
      ).toEqual([
        {
          status: 'sending',
          attempts: 2,
          next_attempt_at: releasedAt,
          last_error: null,
          sent_at: null,
          updated_at: releasedAt,
        },
      ])

      expect(await records.markSent(record.id, 2, T3)).toBe(true)
      expect(
        await fixture.db.all(
          'SELECT status, attempts, last_error, sent_at, updated_at FROM notification_records WHERE id = ?',
          [record.id],
        ),
      ).toEqual([{ status: 'sent', attempts: 2, last_error: null, sent_at: T3, updated_at: T3 }])
    })

    it('keeps earlier records when a later insert in the batch fails, and skips them on retry', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const batch = [recordInput(channel.id, 'event-1'), recordInput(999, 'event-2')]

      await expect(records.insertMany(batch)).rejects.toThrow()
      expect(await records.latestPerChannel()).toMatchObject([
        { channel_id: channel.id, event_key: 'event-1', status: 'pending' },
      ])

      await expect(records.insertMany(batch)).rejects.toThrow()
      expect(
        await fixture.db.all<{ event_key: string }>('SELECT event_key FROM notification_records'),
      ).toEqual([{ event_key: 'event-1' }])
    })

    it('returns null when claiming a stale candidate whose channel and record were deleted', async () => {
      const channels = notificationChannels(fixture.db)
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      await records.insertMany([recordInput(channel.id, 'event-1')])
      const [candidate] = await records.listDue(T1, 10)
      expect(candidate).toMatchObject({ channel_id: channel.id, event_key: 'event-1' })

      expect(await channels.delete(channel.id)).toBe(true)
      expect(await records.claim(candidate.id, T1)).toBeNull()
      expect(await fixture.db.all('SELECT id FROM notification_records')).toEqual([])
    })

    it('enforces representative database constraints', async () => {
      const channel = await createChannel(fixture.db)
      const insertRecord = (
        overrides: {
          channel_id?: number
          event_key?: string
          payload?: string
          status?: string
          attempts?: number
          next_attempt_at?: string | null
          last_error?: string | null
        } = {},
      ) =>
        fixture.db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, 'operation', ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            overrides.channel_id ?? channel.id,
            overrides.event_key ?? 'event-1',
            overrides.payload ?? JSON.stringify(payload('ok')),
            overrides.status ?? 'pending',
            overrides.attempts ?? 0,
            overrides.next_attempt_at === undefined ? T1 : overrides.next_attempt_at,
            overrides.last_error === undefined ? null : overrides.last_error,
            T1,
            T1,
          ],
        )

      await expect(
        fixture.db.run(
          `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
           VALUES ('email', 'Bad type', 'enc', '****', 1, ?, ?)`,
          [T1, T1],
        ),
      ).rejects.toThrow()
      await expect(insertRecord({ status: 'unknown' })).rejects.toThrow()
      await expect(insertRecord({ last_error: 'bogus' })).rejects.toThrow()
      await expect(insertRecord({ attempts: 6 })).rejects.toThrow()
      await expect(insertRecord({ next_attempt_at: null })).rejects.toThrow()
      await expect(insertRecord({ payload: 'not json' })).rejects.toThrow()
      await expect(insertRecord({ payload: '[]' })).rejects.toThrow()

      await insertRecord({ event_key: 'unique-event' })
      await expect(insertRecord({ event_key: 'unique-event' })).rejects.toThrow()
    })

    it('clears the previous error code when a retried record is sent', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const [record] = await records.insertMany([recordInput(channel.id, 'event-1')])
      await records.claim(record.id, T1)
      expect(await records.scheduleRetry(record.id, 1, T2, 'timeout', T1)).toBe(true)
      expect((await records.latestPerChannel())[0]).toMatchObject({
        status: 'pending',
        last_error: 'timeout',
      })

      expect(await records.claim(record.id, T2)).toMatchObject({ status: 'sending', attempts: 2 })
      expect((await records.latestPerChannel())[0]).toMatchObject({ last_error: 'timeout' })
      expect(await records.markSent(record.id, 2, T3)).toBe(true)
      expect(
        await fixture.db.all(
          'SELECT status, last_error, sent_at FROM notification_records WHERE id = ?',
          [record.id],
        ),
      ).toEqual([{ status: 'sent', last_error: null, sent_at: T3 }])
    })

    it('orders due records with the same time by id, stably across limits', async () => {
      const channel = await createChannel(fixture.db)
      const records = notificationRecords(fixture.db)
      const inserted = await records.insertMany([
        recordInput(channel.id, 'first', { next_attempt_at: T2 }),
        recordInput(channel.id, 'second', { next_attempt_at: T1 }),
        recordInput(channel.id, 'third', { next_attempt_at: T2 }),
        recordInput(channel.id, 'fourth', { next_attempt_at: T1 }),
        recordInput(channel.id, 'fifth', { next_attempt_at: T2 }),
      ])

      expect((await records.listDue(T2, 10)).map((record) => record.id)).toEqual([
        inserted[1].id,
        inserted[3].id,
        inserted[0].id,
        inserted[2].id,
        inserted[4].id,
      ])
      expect((await records.listDue(T2, 3)).map((record) => record.id)).toEqual([
        inserted[1].id,
        inserted[3].id,
        inserted[0].id,
      ])
    })
  })
}
