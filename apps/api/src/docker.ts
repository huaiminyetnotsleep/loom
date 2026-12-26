import { createApp } from './app.js'
import {
  runNotificationRecordCleanup,
  runScheduledNotificationTick,
} from './modules/notifications/scheduled.js'
import { createOperationLogCleanup } from './modules/operation-logs/service.js'
import {
  nodeAppOptions,
  openSqliteDatabase,
  serveNode,
  startNotificationTick,
  startOperationLogCleanup,
} from './platform/node-runtime.js'

// openSqliteDatabase 先完成迁移，迁移失败直接抛出退出；成功后才启动过期清理。
const db = openSqliteDatabase({ dbPath: '/data/loom.sqlite', migrationsDir: '/app/migrations' })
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

serveNode(app, { port: 3000, staticRoot: '/app/web' })
