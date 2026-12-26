import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Miniflare, convertV4MiniflareOptions, type V4FetchHandler } from 'miniflare'
import type { Database } from '@loom/database/domains'
import type { createApp } from '../../src/app.js'
import { d1Database, sqliteDatabase } from '../../src/platform/adapters.js'

export type Fixture = { db: Database; close: () => Promise<void> }

/** 迁移目录的全部文件名，按执行顺序排列；新增迁移无需同步修改测试。 */
export const MIGRATION_NAMES = readdirSync(
  new URL('../../../../packages/database/migrations/', import.meta.url),
)
  .filter((name) => name.endsWith('.sql'))
  .sort()

/** 读取单个迁移文件的 SQL。 */
export const readMigration = (name: string) =>
  readFileSync(new URL(`../../../../packages/database/migrations/${name}`, import.meta.url), 'utf8')

/** 内存或文件 SQLite 夹具，复用生产适配器。 */
export async function sqliteFixture(path = ':memory:'): Promise<Fixture> {
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  return {
    db: sqliteDatabase(sqlite),
    async close() {
      sqlite.close()
    },
  }
}

/** 启动本地 D1（Miniflare），供夹具与直接访问 D1 的测试共用。 */
export function createD1Miniflare(
  script = 'export default { fetch() { return new Response("ok") } }',
  bindings: Record<string, string> = {},
  options: {
    cronTriggers?: string[]
    unsafeTriggerHandlers?: boolean
    outboundService?: V4FetchHandler
  } = {},
) {
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: '2025-04-01',
      d1Databases: ['DB'],
      cf: false,
      bindings,
      ...(options.cronTriggers ? { cronTriggers: options.cronTriggers } : {}),
      ...(options.unsafeTriggerHandlers ? { unsafeTriggerHandlers: true } : {}),
      ...(options.outboundService ? { outboundService: options.outboundService } : {}),
    }),
  )
}

/** 本地 D1 夹具，复用生产适配器。 */
export async function d1Fixture(): Promise<Fixture> {
  const mf = createD1Miniflare()
  try {
    const d1 = await mf.getD1Database('DB')
    return {
      db: d1Database(d1),
      async close() {
        await mf.dispose()
      },
    }
  } catch (error) {
    await mf.dispose()
    throw error
  }
}

/** 逐文件执行迁移；测试不依赖 D1 batch 的交互式事务。 */
export async function applyFixtureMigrations(db: Database) {
  for (const name of MIGRATION_NAMES) await db.run(readMigration(name))
}

/**
 * 认证初始化/登录成功现在会写入操作日志。需要「空日志」或固定编号基线的既有用例
 * 在完成测试前置的认证请求后调用：清掉前置事件并重置自增序列，保持原有断言不变。
 */
export async function clearOperationLogs(db: Database) {
  await db.run('DELETE FROM operation_log')
  await db.run("DELETE FROM sqlite_sequence WHERE name = 'operation_log'")
}

export const post = (
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify(body),
  })

export const send = (
  app: ReturnType<typeof createApp>,
  path: string,
  init: { method?: string; body?: unknown } = {},
  cookie?: string,
) =>
  app.request(path, {
    method: init.method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })

export const cookieOf = (response: Response): string => {
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  if (!cookie) throw new Error('no session cookie returned')
  return cookie
}
