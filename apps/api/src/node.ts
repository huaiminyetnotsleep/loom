import { createApp } from './app.js'
import { nodeAppOptions, openSqliteDatabase, serveNode } from './platform/node-runtime.js'

const dbPath = process.env.DATABASE_PATH ?? 'local/loom.sqlite'
const migrationsDir = new URL('../../../packages/database/migrations/', import.meta.url)

const app = createApp({
  db: openSqliteDatabase({ dbPath, migrationsDir, ensureDir: true }),
  ...nodeAppOptions(),
  setupToken: process.env.LOOM_SETUP_TOKEN,
})

serveNode(app, { port: Number(process.env.PORT ?? 3000) })
