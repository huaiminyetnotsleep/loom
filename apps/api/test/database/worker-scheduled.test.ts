import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExecutionContext } from 'hono'
import { build } from 'tsup'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import type { D1Binding, D1Statement } from '../../src/platform/adapters.js'
import { d1Database } from '../../src/platform/adapters.js'

const DAY_MS = 24 * 60 * 60 * 1000
const SETUP_TOKEN = '0123456789abcdef0123456789abcdef'

/** Miniflare 保留的触发入口：模拟无任何 fetch 时的 Cron scheduled 事件。 */
const SCHEDULED_PATH = '/cdn-cgi/local/scheduled'
const triggerScheduled = (mf: ReturnType<typeof createD1Miniflare>) =>
  mf.dispatchFetch(
    `http://localhost${SCHEDULED_PATH}?cron=${encodeURIComponent('0 3 * * *')}&format=json`,
  )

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

  it('declares a built-in daily cron trigger for expiration cleanup', () => {
    const config = readFileSync(new URL('../../../../wrangler.jsonc', import.meta.url), 'utf8')
    expect(config).toMatch(/"triggers"\s*:\s*\{\s*"crons"\s*:\s*\[\s*"0 3 \* \* \*"\s*\]\s*\}/)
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

    await expect(worker.scheduled(undefined, {})).rejects.toThrow('database_unavailable')
  })
})
