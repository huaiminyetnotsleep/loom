import type { Database } from '@loom/database/domains'
import {
  runNotificationRecordCleanup,
  runScheduledNotificationTick,
} from './modules/notifications/scheduled.js'
import {
  startNotificationTick,
  startOperationLogCleanup,
  type CleanupRunner,
} from './platform/node-runtime.js'

/**
 * Node/Docker 启动后的后台清理与通知定时接线：
 * - 启动时立即清理一次 30 天前的操作日志与通知记录，此后每 24 小时一次；
 * - 到期扫描与派发对齐到每 5 分钟整倍数（启动时不立即执行）。
 * 返回停止全部定时器的函数（测试或关闭时使用）。
 */
export function startNodeBackgroundTasks(
  db: Database,
  operationLogCleanup: CleanupRunner,
): () => void {
  const stopCleanup = startOperationLogCleanup(operationLogCleanup, {
    afterRun: () => runNotificationRecordCleanup(db, new Date()),
  })
  const stopTick = startNotificationTick(() => runScheduledNotificationTick(db, new Date()))
  return () => {
    stopCleanup()
    stopTick()
  }
}
