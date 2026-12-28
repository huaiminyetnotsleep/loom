import { createHmac } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExecutionContext } from 'hono'
import { Response as MiniflareResponse, type V4FetchHandler } from 'miniflare'
import { build } from 'tsup'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays } from '@loom/contracts/domains'
import { localDateAt, zonedDateTimeAt, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import { OPERATION_LOG_MAX_WINDOW_MS } from '@loom/contracts/operation-logs'
import { sha256Hex } from '@loom/contracts/auth'
import type { Database, SqlValue } from '@loom/database/domains'
import { MIGRATIONS_DDL } from '@loom/database/migration-shared'
import {
  clearOperationLogs,
  createD1Miniflare,
  MIGRATION_NAMES,
  readMigration,
  sqliteFixture,
} from '../helpers/database.js'
import {
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { NOTIFICATION_SETTINGS_KEY } from '../../src/modules/notifications/service.js'
import { SYSTEM_TIME_ZONE_KEY } from '../../src/modules/system-settings/service.js'
import type { D1Binding, D1Statement } from '../../src/platform/adapters.js'
import { d1Database } from '../../src/platform/adapters.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

const parseJson = <T>(text: string): T => JSON.parse(text)

/** Miniflare 保留的触发入口：模拟无任何 fetch 时的 Cron scheduled 事件。 */
const SCHEDULED_PATH = '/cdn-cgi/local/scheduled'
const triggerScheduled = (mf: ReturnType<typeof createD1Miniflare>, cron = '0 3 * * *') =>
  mf.dispatchFetch(`http://localhost${SCHEDULED_PATH}?cron=${encodeURIComponent(cron)}&format=json`)
/** 不带 cron 查询参数的 scheduled 事件，对应控制器没有 cron 信息的情况。 */
const triggerScheduledWithoutCron = (mf: ReturnType<typeof createD1Miniflare>) =>
  mf.dispatchFetch(`http://localhost${SCHEDULED_PATH}?format=json`)

interface Delivery {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

const createOutboundRecorder = () => {
  const deliveries: Delivery[] = []
  const outboundService: V4FetchHandler = async (request) => {
    const headers: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      headers[key] = value
    })
    deliveries.push({
      url: request.url,
      method: request.method,
      headers,
      body: await request.text(),
    })
    return new MiniflareResponse('{}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { deliveries, outboundService }
}

/** 直接写入启用渠道与启用设置（默认每天 00:00 提醒），避免经由接口触发即时派发。 */
const prepareNotificationChannel = async (
  db: Database,
  config: Record<string, unknown>,
  nowIso: string,
  reminderTime = '00:00',
) => {
  const key = await getOrCreateNotificationConfigKey(db, nowIso)
  if (!key.ok) throw new Error(`config key unavailable: ${key.reason}`)
  const keyResult = await encryptNotificationConfig(config, key.key)
  await db.run(
    `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
     VALUES ('webhook', 'Webhook', ?, '****1234', 1, ?, ?)`,
    [keyResult, nowIso, nowIso],
  )
  const [channel] = await db.all<{ id: number }>(
    'SELECT id FROM notification_channels ORDER BY id LIMIT 1',
  )
  if (!channel) throw new Error('channel not inserted')
  await db.run(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [
      NOTIFICATION_SETTINGS_KEY,
      JSON.stringify({
        enabled: true,
        reminderTime,
        tzOffset: 0,
        categories: { auth: true, domains: true, sites: true, accounts: true },
        siteUrl: null,
      }),
      nowIso,
    ],
  )
  return channel.id
}

/** 绕过 Vite 的模块转换，按 Node 原生模块加载临时目录中的构建产物。 */
const nativeRequire = createRequire(import.meta.url)

describe('Worker scheduled operation log cleanup', () => {
  let directory = ''
  let script = ''

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'loom-worker-cleanup-test-'))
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
  }, 30000)

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  it('declares the daily cleanup and every-five-minute notification cron triggers', () => {
    const config = readFileSync(new URL('../../../../wrangler.jsonc', import.meta.url), 'utf8')
    expect(config).toMatch(
      /"triggers"\s*:\s*\{\s*"crons"\s*:\s*\[\s*"0 3 \* \* \*"\s*,\s*"\*\/5 \* \* \* \*"\s*\]\s*\}/,
    )
  })

  it('migrates before fetch and deletes expired rows on scheduled events without any request', async () => {
    const mf = createD1Miniflare(
      script,
      { LOOM_SETUP_TOKEN: SETUP_TOKEN },
      { cronTriggers: ['0 3 * * *'], unsafeTriggerHandlers: true },
    )
    try {
      // 首次事件就是 scheduled，此前没有任何 fetch：应先由共享迁移机制完成全部迁移。
      const first = await triggerScheduled(mf)
      expect(first.status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const history = await db.all<{ name: string }>(
        'SELECT name FROM loom_migrations ORDER BY name',
      )
      expect(history.map((row) => row.name)).toEqual([...MIGRATION_NAMES])
      const tables = await db.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      expect(tables.map((row) => row.name)).toContain('operation_log')

      const nowMs = Date.now()
      const oldAt = new Date(nowMs - OPERATION_LOG_MAX_WINDOW_MS - DAY_MS).toISOString()
      const freshAt = new Date(nowMs - 29 * DAY_MS).toISOString()
      const insert = (occurredAt: string) =>
        db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
          [occurredAt],
        )
      await insert(oldAt)
      await insert(freshAt)

      const second = await triggerScheduled(mf)
      expect(second.status).toBe(200)
      const remaining = await db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY id',
      )
      expect(remaining.map((row) => row.occurred_at)).toEqual([freshAt])

      // 删除失败只输出固定告警并让本轮失败，不抛出、不改变 scheduled 成功结束；移除故障后下一轮恢复。
      await db.run(
        "CREATE TRIGGER operation_log_fail_cleanup BEFORE DELETE ON operation_log BEGIN SELECT RAISE(ABORT, 'secret-trigger old.example'); END",
      )
      const oldSecond = new Date(nowMs - OPERATION_LOG_MAX_WINDOW_MS - 2 * DAY_MS).toISOString()
      await insert(oldSecond)
      const failedCleanup = await triggerScheduled(mf)
      expect(failedCleanup.status).toBe(200)
      const stillThere = await db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at',
      )
      expect(stillThere.map((row) => row.occurred_at)).toEqual([oldSecond, freshAt])

      await db.run('DROP TRIGGER operation_log_fail_cleanup')
      const recovered = await triggerScheduled(mf)
      expect(recovered.status).toBe(200)
      const recoveredRows = await db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at',
      )
      expect(recoveredRows.map((row) => row.occurred_at)).toEqual([freshAt])
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('keeps interleaved fetch and scheduled cleanup on each event binding across batches', async () => {
    const racePath = join(directory, 'worker-interleave.mjs')
    copyFileSync(join(directory, 'worker.mjs'), racePath)
    const loaded = nativeRequire(racePath) as {
      default: {
        fetch(
          request: Request,
          env: { DB?: D1Binding; LOOM_SETUP_TOKEN?: string },
          context: ExecutionContext,
        ): Promise<Response>
        scheduled(controller: unknown, env: { DB?: D1Binding }): Promise<void>
      }
    }
    const worker = loaded.default
    const password = 'correct-horse-battery'

    const prepareDatabase = async (db: Database) => {
      await db.run(MIGRATIONS_DDL)
      for (const name of MIGRATION_NAMES) {
        const sql = readMigration(name)
        await db.run(sql)
        await db.run('INSERT INTO loom_migrations (name, checksum) VALUES (?, ?)', [
          name,
          await sha256Hex(sql),
        ])
      }
    }

    const makeBinding = (db: Database, onDelete?: (call: number) => Promise<void>) => {
      let deleteCalls = 0
      const binding: D1Binding = {
        prepare(sql) {
          let values: SqlValue[] = []
          const statement: D1Statement = {
            bind(...next) {
              values = next
              return statement
            },
            async run() {
              const result = await db.run(sql, values)
              return {
                meta: {
                  last_row_id: result.lastRowId ?? undefined,
                  changes: result.changes,
                },
              }
            },
            async all<T>() {
              if (sql.startsWith('DELETE FROM operation_log')) {
                deleteCalls += 1
                await onDelete?.(deleteCalls)
              }
              return { results: await db.all<T>(sql, values) }
            },
          }
          return statement
        },
        async batch() {
          throw new Error('unexpected migration batch')
        },
      }
      return { binding, deleteCalls: () => deleteCalls }
    }

    const call = async (binding: D1Binding, path: string, init: RequestInit = {}) => {
      const waited: Promise<unknown>[] = []
      const context: ExecutionContext = {
        props: {},
        waitUntil(promise) {
          waited.push(promise)
        },
        passThroughOnException() {},
      }
      const response = await worker.fetch(
        new Request(`http://localhost${path}`, init),
        { DB: binding, LOOM_SETUP_TOKEN: SETUP_TOKEN },
        context,
      )
      return { response, waited }
    }

    const setupAdmin = async (binding: D1Binding) => {
      const setup = await call(binding, '/api/auth/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ setupToken: SETUP_TOKEN, password }),
      })
      expect(setup.response.status).toBe(201)
      const cookie = setup.response.headers.get('set-cookie')?.split(';')[0]
      if (!cookie) throw new Error('setup did not return a session cookie')
      return cookie
    }

    const fixtureA = await sqliteFixture()
    const fixtureB = await sqliteFixture()
    let releaseFirstDelete: () => void = () => undefined
    const firstDeleteGate = new Promise<void>((resolve) => {
      releaseFirstDelete = resolve
    })
    let markFirstDelete: () => void = () => undefined
    const firstDeleteStarted = new Promise<void>((resolve) => {
      markFirstDelete = resolve
    })
    const a = makeBinding(fixtureA.db, async (callCount) => {
      if (callCount === 1) {
        markFirstDelete()
        await firstDeleteGate
      }
    })
    const b = makeBinding(fixtureB.db)
    let firstWaited: Promise<unknown>[] = []
    let secondWaited: Promise<unknown>[] = []
    try {
      await prepareDatabase(fixtureA.db)
      await prepareDatabase(fixtureB.db)
      const cookieA = await setupAdmin(a.binding)
      const cookieB = await setupAdmin(b.binding)
      // 隔离初始化自动写入的 auth:setup，直接操作底层夹具数据库以免计入 binding 的删除计数。
      await clearOperationLogs(fixtureA.db)
      await clearOperationLogs(fixtureB.db)

      const nowMs = Date.now()
      const expiredAt = new Date(nowMs - OPERATION_LOG_MAX_WINDOW_MS - DAY_MS).toISOString()
      const freshAt = new Date(nowMs - DAY_MS).toISOString()
      await fixtureA.db.run(
        `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 501)
         INSERT INTO operation_log (occurred_at, module, action, result)
         SELECT ?, 'auth', 'login', 'success' FROM seq`,
        [expiredAt],
      )
      await fixtureA.db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [freshAt],
      )
      await fixtureB.db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [expiredAt],
      )
      await fixtureB.db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [freshAt],
      )

      const firstRead = await call(a.binding, '/api/operation-logs', {
        headers: { cookie: cookieA },
      })
      expect(firstRead.response.status).toBe(200)
      firstWaited = firstRead.waited
      expect(firstWaited).toHaveLength(1)
      await firstDeleteStarted

      // 首批暂停期间另一个事件进入同一 isolate；它只共享进行中的一轮，不切换适配器。
      const secondRead = await call(b.binding, '/api/operation-logs', {
        headers: { cookie: cookieB },
      })
      expect(secondRead.response.status).toBe(200)
      secondWaited = secondRead.waited
      expect(secondWaited).toHaveLength(1)

      releaseFirstDelete()
      await Promise.all([...firstWaited, ...secondWaited])
      expect(a.deleteCalls()).toBe(2)
      expect(b.deleteCalls()).toBe(0)
      const remainingA = await fixtureA.db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at',
      )
      expect(remainingA.map((row) => row.occurred_at)).toEqual([freshAt])
      const untouchedB = await fixtureB.db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at',
      )
      expect(untouchedB.map((row) => row.occurred_at)).toEqual([expiredAt, freshAt])

      // 随后的 scheduled 使用自己的事件绑定清理 B，不借用上一次 fetch 的适配器。
      await worker.scheduled(undefined, { DB: b.binding })
      expect(b.deleteCalls()).toBe(1)
      const remainingB = await fixtureB.db.all<{ occurred_at: string }>(
        'SELECT occurred_at FROM operation_log ORDER BY occurred_at',
      )
      expect(remainingB.map((row) => row.occurred_at)).toEqual([freshAt])
    } finally {
      releaseFirstDelete()
      await Promise.allSettled([...firstWaited, ...secondWaited])
      await fixtureA.close()
      await fixtureB.close()
    }
  })

  it('does not swallow migration failures or run cleanup when migrations fail', async () => {
    // 直接加载构建产物（SQL 已内联），用失败 binding 驱动 worker scheduled 处理函数。
    const loaded = nativeRequire(join(directory, 'worker.mjs')) as {
      default: {
        scheduled(controller: unknown, env: { DB?: D1Binding }): Promise<void>
      }
    }
    const worker = loaded.default
    const opened: string[] = []
    let batchAttempts = 0
    const binding: D1Binding = {
      prepare(sql) {
        opened.push(sql)
        const statement: D1Statement = {
          bind: () => statement,
          async run() {
            return { meta: { last_row_id: 1, changes: 0 } }
          },
          async all<T>() {
            return { results: [] as T[] }
          },
        }
        return statement
      },
      async batch() {
        batchAttempts += 1
        throw new Error('migration-batch-failed secret')
      },
    }

    await expect(worker.scheduled(undefined, { DB: binding })).rejects.toThrow(
      'migration-batch-failed secret',
    )
    expect(batchAttempts).toBe(1)
    expect(opened.some((sql) => sql.startsWith('DELETE FROM operation_log'))).toBe(false)
    expect(opened).toContain('SELECT name, checksum FROM loom_migrations ORDER BY name')

    // 迁移失败不被缓存成成功：下一次触发会重新尝试。
    await expect(worker.scheduled(undefined, { DB: binding })).rejects.toThrow(
      'migration-batch-failed secret',
    )
    expect(batchAttempts).toBe(2)

    await expect(worker.scheduled({ cron: '*/5 * * * *' }, { DB: binding })).rejects.toThrow(
      'migration-batch-failed secret',
    )
    expect(batchAttempts).toBe(3)
    expect(opened.some((sql) => sql.startsWith('DELETE FROM operation_log'))).toBe(false)
    expect(opened.some((sql) => sql.includes('FROM notification_records'))).toBe(false)
    expect(opened.some((sql) => sql.includes('FROM notification_channels'))).toBe(false)
    expect(opened.some((sql) => sql.includes('FROM domains'))).toBe(false)

    await expect(worker.scheduled(undefined, {})).rejects.toThrow('database_unavailable')
  })

  it('daily cron also deletes notification records older than 30 days', async () => {
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 3 * * *'], unsafeTriggerHandlers: true },
    )
    try {
      expect((await triggerScheduled(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      await db.run(
        `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
         VALUES ('webhook', 'Webhook', 'v1:AAAA', '****1234', 1, ?, ?)`,
        [nowIso, nowIso],
      )
      const [channel] = await db.all<{ id: number }>(
        'SELECT id FROM notification_channels ORDER BY id LIMIT 1',
      )
      if (!channel) throw new Error('channel missing')
      const payload = JSON.stringify({ title: '记录', lines: [] })
      const insertRecord = (eventKey: string, createdAt: string) =>
        db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, 'operation', ?, ?, 'sent', 1, NULL, NULL, ?, ?, ?)`,
          [channel.id, eventKey, payload, createdAt, createdAt, createdAt],
        )
      await insertRecord('old', new Date(nowMs - 31 * DAY_MS).toISOString())
      await insertRecord('fresh', new Date(nowMs - DAY_MS).toISOString())

      expect((await triggerScheduled(mf)).status).toBe(200)
      const remaining = await db.all<{ event_key: string }>(
        'SELECT event_key FROM notification_records ORDER BY id',
      )
      expect(remaining.map((row) => row.event_key)).toEqual(['fresh'])
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('treats a missing or empty cron as the daily cleanup path', async () => {
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 3 * * *', '*/5 * * * *'], unsafeTriggerHandlers: true },
    )
    try {
      expect((await triggerScheduledWithoutCron(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const oldAt = new Date(nowMs - OPERATION_LOG_MAX_WINDOW_MS - DAY_MS).toISOString()
      await db.run(
        `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
         VALUES ('webhook', 'Webhook', 'v1:AAAA', '****1234', 1, ?, ?)`,
        [nowIso, nowIso],
      )
      const [channel] = await db.all<{ id: number }>(
        'SELECT id FROM notification_channels ORDER BY id LIMIT 1',
      )
      if (!channel) throw new Error('channel missing')
      const insertOldRows = async (occurredAt: string) => {
        await db.run(
          "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
          [occurredAt],
        )
        await db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, 'operation', 'old-missing-cron', ?, 'sent', 1, NULL, NULL, ?, ?, ?)`,
          [
            channel.id,
            JSON.stringify({ title: '记录', lines: [] }),
            occurredAt,
            occurredAt,
            occurredAt,
          ],
        )
      }

      await insertOldRows(oldAt)
      expect((await triggerScheduledWithoutCron(mf)).status).toBe(200)
      expect(await db.all('SELECT occurred_at FROM operation_log')).toEqual([])
      expect(await db.all('SELECT event_key FROM notification_records')).toEqual([])

      await insertOldRows(oldAt)
      expect((await triggerScheduled(mf, '')).status).toBe(200)
      expect(await db.all('SELECT occurred_at FROM operation_log')).toEqual([])
      expect(await db.all('SELECT event_key FROM notification_records')).toEqual([])
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('treats an unknown cron expression as the daily cleanup path', async () => {
    const mf = createD1Miniflare(
      script,
      {},
      { cronTriggers: ['0 3 * * *', '*/5 * * * *'], unsafeTriggerHandlers: true },
    )
    try {
      expect((await triggerScheduled(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const oldAt = new Date(nowMs - OPERATION_LOG_MAX_WINDOW_MS - DAY_MS).toISOString()
      await db.run(
        "INSERT INTO operation_log (occurred_at, module, action, result) VALUES (?, 'auth', 'login', 'success')",
        [oldAt],
      )
      await db.run(
        `INSERT INTO notification_channels (type, name, config_encrypted, hint, enabled, created_at, updated_at)
         VALUES ('webhook', 'Webhook', 'v1:AAAA', '****1234', 1, ?, ?)`,
        [nowIso, nowIso],
      )
      const [channel] = await db.all<{ id: number }>(
        'SELECT id FROM notification_channels ORDER BY id LIMIT 1',
      )
      if (!channel) throw new Error('channel missing')
      const payload = JSON.stringify({ title: '记录', lines: [] })
      const insertRecord = (eventKey: string, status: string, createdAt: string) =>
        db.run(
          `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
           VALUES (?, 'operation', ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
          [
            channel.id,
            eventKey,
            payload,
            status,
            status === 'pending' ? 0 : 1,
            status === 'pending' ? createdAt : null,
            createdAt,
            createdAt,
          ],
        )
      await insertRecord('old', 'sent', new Date(nowMs - 31 * DAY_MS).toISOString())
      await insertRecord('fresh', 'pending', nowIso)

      expect((await triggerScheduled(mf, '15 4 * * *')).status).toBe(200)

      expect(await db.all('SELECT occurred_at FROM operation_log')).toEqual([])
      const records = await db.all<{ event_key: string; status: string; attempts: number }>(
        'SELECT event_key, status, attempts FROM notification_records ORDER BY id',
      )
      expect(records).toEqual([{ event_key: 'fresh', status: 'pending', attempts: 0 }])
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('five-minute cron sends a due webhook notification inside the real Worker runtime', async () => {
    const secret = 'webhook-shared-secret'
    const { deliveries, outboundService } = createOutboundRecorder()
    const mf = createD1Miniflare(
      script,
      {},
      {
        cronTriggers: ['0 3 * * *', '*/5 * * * *'],
        unsafeTriggerHandlers: true,
        outboundService,
      },
    )
    try {
      expect((await triggerScheduled(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowIso = new Date().toISOString()
      await prepareNotificationChannel(
        db,
        { url: 'https://hooks.example.com/notify', secret },
        nowIso,
      )
      const payload = { title: 'Worker 实测', lines: ['从定时触发送出'] }
      await db.run(
        `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
         SELECT id, 'operation', 'worker-send-1', ?, 'pending', 0, ?, NULL, ?, ?, NULL FROM notification_channels ORDER BY id LIMIT 1`,
        [JSON.stringify(payload), nowIso, nowIso, nowIso],
      )
      const [record] = await db.all<{ id: number }>(
        "SELECT id FROM notification_records WHERE event_key = 'worker-send-1'",
      )
      if (!record) throw new Error('record missing')

      expect((await triggerScheduled(mf, '*/5 * * * *')).status).toBe(200)

      expect(deliveries).toHaveLength(1)
      const delivery = deliveries[0]
      if (!delivery) throw new Error('missing delivery')
      expect(delivery.url).toBe('https://hooks.example.com/notify')
      expect(delivery.method).toBe('POST')
      expect(delivery.headers['content-type']).toBe('application/json')
      const eventId = `notification-${record.id}`
      expect(delivery.headers['webhook-id']).toBe(eventId)
      const timestamp = delivery.headers['webhook-timestamp']
      if (timestamp === undefined) throw new Error('missing webhook-timestamp')
      expect(timestamp).toMatch(/^\d+$/)
      expect(Math.abs(Number(timestamp) - Math.floor(Date.now() / 1000))).toBeLessThan(30)
      const expectedSignature = createHmac('sha256', secret)
        .update(`${eventId}.${timestamp}.${delivery.body}`)
        .digest('base64')
      expect(delivery.headers['webhook-signature']).toBe(`v1,${expectedSignature}`)
      expect(JSON.parse(delivery.body)).toEqual({
        id: eventId,
        type: 'operation',
        created_at: nowIso,
        data: payload,
      })

      const [stored] = await db.all<{
        status: string
        attempts: number
        sent_at: string | null
        last_error: string | null
      }>('SELECT status, attempts, sent_at, last_error FROM notification_records WHERE id = ?', [
        record.id,
      ])
      expect(stored).toMatchObject({ status: 'sent', attempts: 1, last_error: null })
      expect(stored?.sent_at).not.toBeNull()
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('five-minute cron reminds on the configured global IANA timezone and uses the local date event key', async () => {
    const { deliveries, outboundService } = createOutboundRecorder()
    const mf = createD1Miniflare(
      script,
      {},
      {
        cronTriggers: ['0 3 * * *', '*/5 * * * *'],
        unsafeTriggerHandlers: true,
        outboundService,
      },
    )
    try {
      expect((await triggerScheduled(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const utcDate = new Date(nowMs).toISOString().slice(0, 10)
      const utcHour = new Date(nowMs).getUTCHours()
      // 选择此刻当地日期必然不同于 UTC 日期的 IANA 地区，证明事件键按系统时区的当地日期生成。
      const zoneName = utcHour >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
      const zone: EffectiveTimeZone = { kind: 'iana', name: zoneName }
      const local = zonedDateTimeAt(nowMs, zone)
      expect(local.localDate).not.toBe(utcDate)
      expect(localDateAt(nowMs, zone)).toBe(local.localDate)
      const reminderTime = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`
      const nowIso = new Date(nowMs).toISOString()
      await prepareNotificationChannel(
        db,
        { url: 'https://hooks.example.com/notify' },
        nowIso,
        reminderTime,
      )
      await db.run(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [SYSTEM_TIME_ZONE_KEY, JSON.stringify(zoneName), nowIso],
      )
      await db.run('INSERT INTO domains (name, expires_on) VALUES (?, ?)', [
        'worker-tz.example',
        addDays(local.localDate, 7),
      ])

      expect((await triggerScheduled(mf, '*/5 * * * *')).status).toBe(200)

      const records = await db.all<{
        event_type: string
        event_key: string
        status: string
        payload: string
      }>('SELECT event_type, event_key, status, payload FROM notification_records ORDER BY id')
      expect(records).toHaveLength(1)
      expect(records[0]).toMatchObject({
        event_type: 'domain_expiry_digest',
        event_key: `expiry:v2:${local.localDate}`,
        status: 'sent',
      })
      const payload = parseJson<{ title: string; lines: string[] }>(records[0]?.payload ?? 'null')
      expect(payload.title).toBe('域名到期提醒（共 1 个）')
      expect(payload.lines).toEqual([expect.stringMatching(/^worker-tz\.example：/)])
      expect(deliveries).toHaveLength(1)
      const delivery = deliveries[0]
      if (!delivery) throw new Error('missing delivery')
      const body = parseJson<{
        type: string
        data: { title: string; lines: string[] }
      }>(delivery.body)
      expect(body.type).toBe('domain_expiry_digest')
      expect(body.data).toEqual(payload)
    } finally {
      await mf.dispose()
    }
  }, 30000)

  it('five-minute cron runs expiry scan, releases stuck records, and dispatches them', async () => {
    const { deliveries, outboundService } = createOutboundRecorder()
    const mf = createD1Miniflare(
      script,
      {},
      {
        cronTriggers: ['0 3 * * *', '*/5 * * * *'],
        unsafeTriggerHandlers: true,
        outboundService,
      },
    )
    try {
      expect((await triggerScheduled(mf)).status).toBe(200)
      const db = d1Database(await mf.getD1Database('DB'))
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const reminderTime = new Date(nowMs).toISOString().slice(11, 16)
      const channelId = await prepareNotificationChannel(
        db,
        { url: 'https://hooks.example.com/notify' },
        nowIso,
        reminderTime,
      )
      const expiresOn = addDays(new Date(nowMs).toISOString().slice(0, 10), 7)
      await db.run('INSERT INTO domains (name, expires_on) VALUES (?, ?)', [
        'worker.example',
        expiresOn,
      ])
      await db.run(
        `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
         VALUES (?, 'operation', 'pending-due', ?, 'pending', 0, ?, NULL, ?, ?, NULL)`,
        [
          channelId,
          JSON.stringify({ title: '待发送', lines: ['立即发送'] }),
          nowIso,
          nowIso,
          nowIso,
        ],
      )
      await db.run(
        `INSERT INTO notification_records (channel_id, event_type, event_key, payload, status, attempts, next_attempt_at, last_error, created_at, updated_at, sent_at)
         VALUES (?, 'operation', 'stuck-sending', ?, 'sending', 1, ?, NULL, ?, ?, NULL)`,
        [
          channelId,
          JSON.stringify({ title: '卡住', lines: ['重新发送'] }),
          nowIso,
          nowIso,
          new Date(nowMs - 6 * 60 * 1000).toISOString(),
        ],
      )

      expect((await triggerScheduled(mf, '*/5 * * * *')).status).toBe(200)

      expect(deliveries).toHaveLength(3)
      const records = await db.all<{
        event_type: string
        event_key: string
        status: string
        attempts: number
        payload: string
      }>(
        'SELECT event_type, event_key, status, attempts, payload FROM notification_records ORDER BY id',
      )
      expect(records).toHaveLength(3)
      for (const record of records) expect(record.status).toBe('sent')
      expect(records.find((record) => record.event_key === 'stuck-sending')).toMatchObject({
        status: 'sent',
        attempts: 2,
      })
      const digest = records.find((record) => record.event_type === 'domain_expiry_digest')
      if (!digest) throw new Error('expiry digest record missing')
      const digestPayload = parseJson<{ title: string; lines: string[] }>(digest.payload)
      expect(digestPayload.title).toBe('域名到期提醒（共 1 个）')
      expect(digestPayload.lines).toHaveLength(1)
      expect(digestPayload.lines[0]).toMatch(/^worker\.example：/)
      const titles = deliveries.map(
        (delivery) => parseJson<{ data: { title: string } }>(delivery.body).data.title,
      )
      expect(titles).toContain('域名到期提醒（共 1 个）')
    } finally {
      await mf.dispose()
    }
  }, 30000)
})
