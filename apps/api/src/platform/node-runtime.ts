import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from 'hono'
import type { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { applyMigrations } from '@loom/database/node-migrations'
import type { Database } from '@loom/database/domains'
import type { AppOptions } from '../app.js'
import { sqliteDatabase } from './adapters.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

/** 读取目录下按名称排序的单语句迁移文件；目录可以是路径或 file: URL。 */
function readMigrations(directory: string | URL) {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({
      name,
      sql:
        typeof directory === 'string'
          ? readFileSync(join(directory, name), 'utf8')
          : readFileSync(new URL(name, directory), 'utf8'),
    }))
}

/** 打开 SQLite 数据库、执行迁移，并返回共享仓储使用的 `Database`。 */
export function openSqliteDatabase(options: {
  dbPath: string
  migrationsDir: string | URL
  /** 首次启动时自动创建数据库文件所在目录（本地开发）。 */
  ensureDir?: boolean
}): Database {
  if (options.ensureDir) mkdirSync(dirname(options.dbPath), { recursive: true })
  const sqlite = new DatabaseSync(options.dbPath)
  sqlite.exec('PRAGMA foreign_keys = ON')
  applyMigrations(sqlite, readMigrations(options.migrationsDir))
  return sqliteDatabase(sqlite)
}

/** Node 平台适配：从环境读取 Cookie 安全开关，并以直连地址作为可信来源。 */
export function nodeAppOptions(): Pick<AppOptions, 'secureCookies' | 'clientIdentity'> {
  return {
    secureCookies: process.env.LOOM_SECURE_COOKIES === '1',
    clientIdentity: (c: Context) => getConnInfo(c).remote.address,
  }
}

/** 启动 Node HTTP 服务；传入 `staticRoot` 时同时托管 SPA 静态资源。 */
export function serveNode(app: Hono, options: { port: number; staticRoot?: string }) {
  if (options.staticRoot) {
    app.get(
      '/*',
      serveStatic({
        root: options.staticRoot,
        rewriteRequestPath: (path) => (path === '/' ? '/index.html' : path),
      }),
    )
    app.get('/*', serveStatic({ path: join(options.staticRoot, 'index.html') }))
  }
  serve({ fetch: app.fetch, port: options.port }, (info) => {
    console.log(`API listening on http://localhost:${info.port}`)
  })
}
