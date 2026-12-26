import { createApp } from './app.js'
import {
  runNotificationRecordCleanup,
  runScheduledNotificationTick,
} from './modules/notifications/scheduled.js'
import { createOperationLogCleanup } from './modules/operation-logs/service.js'
import {
  loadDotEnv,
  nodeAppOptions,
  openSqliteDatabase,
  serveNode,
  startNotificationTick,
  startOperationLogCleanup,
} from './platform/node-runtime.js'

const loaded = loadDotEnv(new URL('../../../.env', import.meta.url))
if (loaded.length) console.log(`已从根目录 .env 读取环境变量：${loaded.join(', ')}`)

const dbPath = process.env.DATABASE_PATH ?? 'local/loom.sqlite'
const migrationsDir = new URL('../../../packages/database/migrations/', import.meta.url)

// openSqliteDatabase 先完成迁移，迁移失败直接抛出退出；成功后才启动过期清理。
const db = openSqliteDatabase({ dbPath, migrationsDir, ensureDir: true })
const operationLogCleanup = createOperationLogCleanup(db)
startOperationLogCleanup(operationLogCleanup, {
  afterRun: () => runNotificationRecordCleanup(db, new Date()),
})
startNotificationTick(() => runScheduledNotificationTick(db, new Date()))

const app = createApp({
  db,
  operationLogCleanup,
  ...nodeAppOptions(),
  setupToken: process.env.LOOM_SETUP_TOKEN,
})

serveNode(app, { port: Number(process.env.PORT ?? 3000) })
