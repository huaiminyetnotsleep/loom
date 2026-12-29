import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExecutionContext } from 'hono'
import { Response as MiniflareResponse, type V4FetchHandler } from 'miniflare'
import { build } from 'tsup'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sha256Hex } from '@loom/contracts/auth'
import { parseTaskLogOutcomeSummary, parseTaskLogSteps } from '@loom/contracts/task-logs'
import type { SqlValue } from '@loom/database/domains'
import { MIGRATIONS_DDL } from '@loom/database/migration-shared'
import { appSettings } from '@loom/database/notifications'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import { d1Database, type D1Binding, type D1Statement } from '../../src/platform/adapters.js'
import {
  addDomain,
  countTable,
  createWebhookChannel,
  insertPendingRecord,
  latestTaskLogRow,
  listTaskLogRows,
  setNotificationSettings,
} from '../helpers/automatic.js'
import {
  MIGRATION_NAMES,
  createD1Miniflare,
  readMigration,
  sqliteFixture,
} from '../helpers/database.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SCHEDULED_PATH = '/cdn-cgi/local/scheduled'
const triggerScheduled = (mf: ReturnType<typeof createD1Miniflare>, cron: string) =>
  mf.dispatchFetch(`http://localhost${SCHEDULED_PATH}?cron=${encodeURIComponent(cron)}&format=json`)

const originalFetch = globalThis.fetch

interface BuiltWorker {
  fetch(request: Request, env: Record<string, never>, context: ExecutionContext): Promise<Response>
  scheduled(controller: unknown, env: { DB?: D1Binding }, context?: ExecutionContext): Promise<void>
}

const nativeRequire = createRequire(import.meta.url)

describe('Worker scheduled automatic task logs', () => {
  let directory = ''
  let script = ''
  let builtWorker: BuiltWorker

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'loom-worker-task-log-test-'))
    await build({
      entry: ['src/worker.ts'],
      format: ['esm'],
      platform: 'neutral',
      noExternal: ['hono', 'zod', '@loom/database', '@loom/contracts'],
      loader: { '.sql': 'text' },
      outDir: directory,
      outExtension: () => ({ js: '.mjs' }),
      silent: true,
    })
    script = readFileSync(join(directory, 'worker.mjs'), 'utf8')
    const loaded = nativeRequire(join(directory, 'worker.mjs')) as { default: BuiltWorker }
    builtWorker = loaded.default
  }, 30000)

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      throw new Error(`unexpected host outbound fetch: ${url}`)
    }
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('records actual workerd hourly scheduled events on local D1 with runtime worker and controller scheduledTime', async () => {
    const deliveries: string[] = []
    const outboundService: V4FetchHandler = async (request) => {
      deliveries.push(request.url)
      return new MiniflareResponse('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 * * * *'], unsafeTriggerHandlers: true, outboundService },
    )
    try {
      const first = await triggerScheduled(mf, '0 * * * *')
      expect(first.status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const initialRows = await listTaskLogRows(db)
      expect(initialRows).toHaveLength(1)
      const initial = initialRows[0]
      expect(initial).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'skipped',
        error_code: null,
      })
      expect(initial?.planned_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(initial?.finished_at).not.toBeNull()
      expect(Date.parse(initial?.finished_at ?? '')).toBeGreaterThanOrEqual(
        Date.parse(initial?.started_at ?? ''),
      )
      expect(initial?.duration_ms).toBe(
        Date.parse(initial?.finished_at ?? '') - Date.parse(initial?.started_at ?? ''),
      )
      expect(initial?.duration_ms).toBeGreaterThanOrEqual(0)
      expect(parseTaskLogSteps('notification_tick', initial?.steps ?? '')).toEqual([
        {
          name: 'expiry_scan',
          result: 'skipped',
          error_code: null,
          reason_code: 'disabled',
          stats: null,
        },
        {
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0, exhausted: 0 },
        },
        {
          name: 'dispatch',
          result: 'skipped',
          error_code: null,
          reason_code: 'disabled',
          stats: null,
        },
      ])

      const nowMs = Date.now()
      const now = new Date(nowMs)
      const nowIso = now.toISOString()
      const today = nowIso.slice(0, 10)
      const reminderTime = `${String(now.getUTCHours()).padStart(2, '0')}:00`
      await setNotificationSettings(db, { enabled: true, reminderTime, tzOffset: 0 }, nowIso)
      await createWebhookChannel(db, 'https://hooks.example.com/worker', true, nowIso)
      await addDomain(db, 'worker-expiring.example', today)

      const beforeMs = Date.now()
      const second = await triggerScheduled(mf, '0 * * * *')
      const afterMs = Date.now()
      expect(second.status).toBe(200)
      expect(deliveries).toEqual(['https://hooks.example.com/worker'])
      const rows = await listTaskLogRows(db)
      expect(rows).toHaveLength(2)
      const row = rows[1]
      if (!row) throw new Error('missing worker tick row')
      expect(row).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'success',
        error_code: null,
        request_id: null,
        channels: null,
      })
      expect(row.planned_at).not.toBeNull()
      const plannedMs = Date.parse(row.planned_at ?? '')
      expect(Number.isFinite(plannedMs)).toBe(true)
      expect(plannedMs).toBeGreaterThanOrEqual(beforeMs - 1000)
      expect(plannedMs).toBeLessThanOrEqual(afterMs + 1000)
      expect(Date.parse(row.started_at)).toBeGreaterThanOrEqual(plannedMs)
      expect(Date.parse(row.finished_at ?? '')).toBeGreaterThanOrEqual(Date.parse(row.started_at))
      expect(row.duration_ms).toBeGreaterThanOrEqual(0)
      expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
        {
          name: 'expiry_scan',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { domain_count: 1, inserted: 1 },
        },
        {
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0, exhausted: 0 },
        },
        {
          name: 'dispatch',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { sent: 1, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
        },
      ])
      expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
        reason_code: null,
        target_local_date: today,
        domain_count: 1,
        inserted: 1,
        released: 0,
        sent: 1,
        failed: 0,
        retried: 0,
        expired: 0,
        skipped: 0,
        deleted: null,
        batches: null,
        complete: null,
      })
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('records actual workerd daily cleanup on local D1 deleting expired rows while keeping the current round', async () => {
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 3 * * *'], unsafeTriggerHandlers: true },
    )
    try {
      expect((await triggerScheduled(mf, '0 3 * * *')).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const oldIso = new Date(nowMs - 31 * DAY_MS).toISOString()
      const freshIso = new Date(nowMs - DAY_MS).toISOString()
      const channel = await createWebhookChannel(
        db,
        'https://hooks.example.com/worker',
        true,
        nowIso,
      )
      await db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [oldIso],
      )
      await db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [freshIso],
      )
      await insertPendingRecord(db, channel.id, 'old-notification', oldIso, oldIso)
      await insertPendingRecord(db, channel.id, 'fresh-notification', freshIso, freshIso)
      await db.run(
        "INSERT INTO task_log (task_type, trigger_source, runtime, result, started_at) VALUES ('notification_tick', 'schedule', 'worker', 'running', ?)",
        [oldIso],
      )
      await db.run(
        "INSERT INTO task_log (task_type, trigger_source, runtime, result, started_at) VALUES ('notification_tick', 'schedule', 'worker', 'running', ?)",
        [freshIso],
      )

      const cleanupResponse = await triggerScheduled(mf, '0 3 * * *')
      expect(cleanupResponse.status).toBe(200)

      const operationRows = await db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at ASC',
      )
      expect(operationRows.map((item) => item.occurred_at)).toEqual([freshIso])
      const notificationRows = await db.all<{ event_key: string }>(
        'SELECT event_key FROM notification_records ORDER BY event_key ASC',
      )
      expect(notificationRows.map((item) => item.event_key)).toEqual(['fresh-notification'])
      const oldTaskLogs = await db.all<{ id: number }>(
        'SELECT id FROM task_log WHERE started_at = ?',
        [oldIso],
      )
      expect(oldTaskLogs).toHaveLength(0)
      const row = await latestTaskLogRow(db)
      expect(row).toMatchObject({
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'success',
        error_code: null,
        request_id: null,
        channels: null,
      })
      expect(row.planned_at).not.toBeNull()
      expect(parseTaskLogSteps('cleanup', row.steps ?? '')).toEqual([
        {
          name: 'operation_log_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { deleted: 1, batches: 1, complete: true },
        },
        {
          name: 'notification_record_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { deleted: 1, batches: 1, complete: true },
        },
        {
          name: 'task_log_cleanup',
          result: 'success',
          error_code: null,
          reason_code: null,
          stats: { deleted: 1, batches: 1, complete: true },
        },
      ])
      expect(parseTaskLogOutcomeSummary(row.summary ?? '')).toMatchObject({
        deleted: 3,
        batches: 3,
        complete: true,
        reason_code: null,
        target_local_date: null,
      })
      // 当前清理行未被本轮清理删掉。
      expect(await countTable(db, 'task_log')).toBeGreaterThanOrEqual(3)
      const currentRow = await db.all<{ id: number }>('SELECT id FROM task_log WHERE id = ?', [
        row.id,
      ])
      expect(currentRow).toHaveLength(1)
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('distinguishes corrupted timezone from unavailable timezone/settings on actual Worker scheduled ticks', async () => {
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 * * * *'], unsafeTriggerHandlers: true },
    )
    try {
      expect((await triggerScheduled(mf, '0 * * * *')).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowIso = new Date().toISOString()
      await setNotificationSettings(db, { enabled: true, reminderTime: '09:00' }, nowIso)
      await appSettings(db).set(SYSTEM_TIME_ZONE_KEY, '"Mars/Olympus"', nowIso)

      const corrupted = await triggerScheduled(mf, '0 * * * *')
      expect(corrupted.status).toBe(200)
      let row = await latestTaskLogRow(db)
      expect(row).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'failed',
        error_code: 'timezone_corrupted',
      })
      expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
        {
          name: 'expiry_scan',
          result: 'failed',
          error_code: 'timezone_corrupted',
          reason_code: null,
          stats: null,
        },
        {
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0, exhausted: 0 },
        },
        {
          name: 'dispatch',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { sent: 0, failed: 0, retried: 0, expired: 0, skipped: 0, processing_errors: 0 },
        },
      ])

      await db.run('DROP TABLE app_settings')
      const unavailable = await triggerScheduled(mf, '0 * * * *')
      expect(unavailable.status).toBe(200)
      row = await latestTaskLogRow(db)
      expect(row).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        result: 'failed',
        error_code: 'timezone_unavailable',
      })
      expect(parseTaskLogSteps('notification_tick', row.steps ?? '')).toEqual([
        {
          name: 'expiry_scan',
          result: 'failed',
          error_code: 'timezone_unavailable',
          reason_code: null,
          stats: null,
        },
        {
          name: 'release_stuck',
          result: 'no_work',
          error_code: null,
          reason_code: null,
          stats: { released: 0, exhausted: 0 },
        },
        {
          name: 'dispatch',
          result: 'failed',
          error_code: 'settings_unavailable',
          reason_code: null,
          stats: null,
        },
      ])
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('validates scheduledTime, ignores non-whitelisted crons before touching DB or waitUntil, and creates no logs for them', async () => {
    const fixture = await sqliteFixture()
    try {
      await fixture.db.run(MIGRATIONS_DDL)
      for (const name of MIGRATION_NAMES) {
        const sql = readMigration(name)
        await fixture.db.run(sql)
        await fixture.db.run('INSERT INTO loom_migrations (name, checksum) VALUES (?, ?)', [
          name,
          await sha256Hex(sql),
        ])
      }
      let opened = 0
      const makeBinding = (): D1Binding => ({
        prepare(sql) {
          opened += 1
          let values: SqlValue[] = []
          const statement: D1Statement = {
            bind(...next) {
              values = next
              return statement
            },
            async run() {
              const result = await fixture.db.run(sql, values)
              return {
                meta: {
                  last_row_id: result.lastRowId ?? undefined,
                  changes: result.changes,
                },
              }
            },
            async all<T>() {
              return { results: await fixture.db.all<T>(sql, values) }
            },
          }
          return statement
        },
        async batch() {
          throw new Error('migrations already applied')
        },
      })
      const binding = makeBinding()

      const validPlanned = '2026-12-27T11:00:00.000Z'
      await builtWorker.scheduled(
        { cron: '0 * * * *', scheduledTime: Date.parse(validPlanned) },
        { DB: binding },
      )
      let row = await latestTaskLogRow(fixture.db)
      expect(row).toMatchObject({
        task_type: 'notification_tick',
        trigger_source: 'schedule',
        runtime: 'worker',
        planned_at: validPlanned,
      })

      for (const scheduledTime of ['bad', null, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 9e15]) {
        await builtWorker.scheduled({ cron: '0 * * * *', scheduledTime }, { DB: binding })
        row = await latestTaskLogRow(fixture.db)
        expect(row).toMatchObject({
          task_type: 'notification_tick',
          trigger_source: 'schedule',
          runtime: 'worker',
          planned_at: null,
        })
      }
      await builtWorker.scheduled({ cron: '0 * * * *' }, { DB: binding })
      row = await latestTaskLogRow(fixture.db)
      expect(row.planned_at).toBeNull()

      const cleanupPlanned = '2026-12-28T03:00:00.000Z'
      await builtWorker.scheduled(
        { cron: '0 3 * * *', scheduledTime: Date.parse(cleanupPlanned) },
        { DB: binding },
      )
      row = await latestTaskLogRow(fixture.db)
      expect(row).toMatchObject({
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'worker',
        planned_at: cleanupPlanned,
      })
      await builtWorker.scheduled({ cron: '0 3 * * *', scheduledTime: 'bad' }, { DB: binding })
      row = await latestTaskLogRow(fixture.db)
      expect(row).toMatchObject({
        task_type: 'cleanup',
        trigger_source: 'schedule',
        runtime: 'worker',
        planned_at: null,
      })

      const countBefore = await countTable(fixture.db, 'task_log')
      opened = 0
      const waited: Promise<unknown>[] = []
      const context: ExecutionContext = {
        props: {},
        waitUntil(promise) {
          waited.push(promise)
        },
        passThroughOnException() {},
      }
      const throwingBinding: D1Binding = {
        prepare() {
          throw new Error('non-whitelisted cron must not open database')
        },
        async batch() {
          throw new Error('non-whitelisted cron must not migrate')
        },
      }
      const controllers: unknown[] = [
        undefined,
        null,
        {},
        { cron: '' },
        { cron: '15 4 * * *' },
        { cron: '*/5 * * * *' },
        { cron: 123 },
      ]
      for (const controller of controllers) {
        await expect(
          builtWorker.scheduled(controller, { DB: throwingBinding }, context),
        ).resolves.toBeUndefined()
        await expect(
          builtWorker.scheduled(controller, { DB: binding }, context),
        ).resolves.toBeUndefined()
      }
      await expect(
        builtWorker.scheduled({ cron: '*/5 * * * *' }, {}, context),
      ).resolves.toBeUndefined()
      expect(opened).toBe(0)
      expect(waited).toHaveLength(0)
      expect(await countTable(fixture.db, 'task_log')).toBe(countBefore)
    } finally {
      await fixture.close()
    }
  })
})
