import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.js'
import { applyMigrations } from '../../../packages/database/src/node-migrations.js'
import type { Database, SqlValue } from '../../../packages/database/src/domains.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

const dbPath = process.env.DATABASE_PATH ?? '/data/loom.sqlite'
const sqlite = new DatabaseSync(dbPath)
sqlite.exec('PRAGMA foreign_keys = ON')

const migrations = readdirSync('/app/migrations')
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join('/app/migrations', name), 'utf8') }))
applyMigrations(sqlite, migrations)

const db: Database = {
  async run(sql, parameters = []): Promise<{ lastRowId: number | null }> {
    const result = sqlite.prepare(sql).run(...parameters)
    return { lastRowId: Number(result.lastInsertRowid) }
  },
  async all<T>(sql: string, parameters: SqlValue[] = []): Promise<T[]> {
    return sqlite.prepare(sql).all(...parameters) as T[]
  },
}

const app = createApp({ db, secureCookies: process.env.LOOM_SECURE_COOKIES === '1' })
app.get(
  '/*',
  serveStatic({
    root: '/app/web',
    rewriteRequestPath: (path) => (path === '/' ? '/index.html' : path),
  }),
)
app.get('/*', serveStatic({ path: '/app/web/index.html' }))
serve({ fetch: app.fetch, port: 3000 })
