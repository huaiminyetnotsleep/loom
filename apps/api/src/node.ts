import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from './app.js'
import { applyMigrations } from '../../../packages/database/src/node-migrations.js'
import type { Database, SqlValue } from '../../../packages/database/src/domains.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

const dbPath = process.env.DATABASE_PATH ?? 'local/loom.sqlite'
mkdirSync(dirname(dbPath), { recursive: true })
const sqlite = new DatabaseSync(dbPath)
sqlite.exec('PRAGMA foreign_keys = ON')

const migrationsDir = new URL('../../../packages/database/migrations/', import.meta.url)
const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(new URL(name, migrationsDir), 'utf8') }))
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

const port = Number(process.env.PORT ?? 3000)
const secureCookies = process.env.LOOM_SECURE_COOKIES === '1'
serve({ fetch: createApp({ db, secureCookies }).fetch, port }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})
