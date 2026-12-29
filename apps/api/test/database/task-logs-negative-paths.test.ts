import { afterEach, describe, expect, it } from 'vitest'
import { createOperationLogCleanup } from '../../src/modules/operation-logs/service.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'
import {
  AUTOMATIC_NOW_MS,
  countTable,
  createWebhookChannel,
  insertPendingRecord,
} from '../helpers/automatic.js'

const DAY_MS = 24 * 60 * 60 * 1000
const iso = (ms: number) => new Date(ms).toISOString()

for (const [engine, createFixture] of [
  ['SQLite', sqliteFixture],
  ['local D1', d1Fixture],
] as const) {
  describe(`${engine} operation-log read fallback does not create automatic task logs`, () => {
    let fixture: Fixture | undefined

    afterEach(async () => {
      await fixture?.close()
      fixture = undefined
    })

    it(
      'deletes expired operation logs through maybeRunOnAccess without task_log rows or extra notifications',
      async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const db = fixture.db
        const oldOperationAt = iso(AUTOMATIC_NOW_MS - 31 * DAY_MS)
        const freshOperationAt = iso(AUTOMATIC_NOW_MS - DAY_MS)
        await db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
          [oldOperationAt],
        )
        await db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
          [freshOperationAt],
        )
        const channel = await createWebhookChannel(
          db,
          'https://hooks.example.com/notify',
          true,
          iso(AUTOMATIC_NOW_MS),
        )
        await insertPendingRecord(db, channel.id, 'untouched-record', iso(AUTOMATIC_NOW_MS))
        const cleanup = createOperationLogCleanup(db, {
          now: () => new Date(AUTOMATIC_NOW_MS),
          accessMinIntervalMs: 0,
        })
        const result = await cleanup.maybeRunOnAccess(db)
        expect(result).toMatchObject({ ok: true, deleted: 1, complete: true })
        const remaining = await db.all<{ occurred_at: string }>(
          'SELECT occurred_at FROM operation_log ORDER BY occurred_at ASC',
        )
        expect(remaining.map((row) => row.occurred_at)).toEqual([freshOperationAt])
        expect(await countTable(db, 'task_log')).toBe(0)
        expect(await countTable(db, 'notification_records')).toBe(1)
      },
      engine === 'local D1' ? 30_000 : undefined,
    )
  })
}
