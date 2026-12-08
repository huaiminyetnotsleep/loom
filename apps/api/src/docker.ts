import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { applyMigrations } from '../../../packages/database/src/node-migrations.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

const db = new DatabaseSync(process.env.DATABASE_PATH ?? '/data/loom.sqlite')
const migrations = readdirSync('/app/migrations')
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join('/app/migrations', name), 'utf8') }))
applyMigrations(db, migrations)

const app = new Hono()
app.get('/api/health', (c) => {
  try {
    db.prepare('SELECT id FROM domains LIMIT 1').get()
    return c.json({ status: 'ok', database: 'ok' })
  } catch {
    return c.json({ status: 'error', database: 'error' }, 503)
  }
})
app.all('/api/*', (c) => c.notFound())
app.get(
  '/*',
  serveStatic({
    root: '/app/web',
    rewriteRequestPath: (path) => (path === '/' ? '/index.html' : path),
  }),
)
app.get('/*', serveStatic({ path: '/app/web/index.html' }))
serve({ fetch: app.fetch, port: 3000 })
