import { createApp } from './app.js'
import { nodeAppOptions, openSqliteDatabase, serveNode } from './platform/node-runtime.js'

const app = createApp({
  db: openSqliteDatabase({ dbPath: '/data/loom.sqlite', migrationsDir: '/app/migrations' }),
  ...nodeAppOptions(),
  setupToken: process.env.LOOM_SETUP_TOKEN,
})

serveNode(app, { port: 3000, staticRoot: '/app/web' })
