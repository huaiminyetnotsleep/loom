import type { Database } from '@loom/database/domains'
import {
  plannedAtFromMs,
  runRecordedCleanup,
  runRecordedNotificationTick,
} from './modules/task-logs/automatic.js'
import {
  startNotificationTick,
  startOperationLogCleanup,
  OPERATION_LOG_CLEANUP_INTERVAL_MS,
  type CleanupRunner,
} from './platform/node-runtime.js'

export interface NodeBackgroundTasksOptions {
  now?: () => Date
  fetch?: typeof fetch
}

/**
 * Node/Docker 启动后的后台清理与通知定时接线：
 * - 启动时立即清理一次 30 天前的操作日志、通知记录与任务日志（trigger_source=startup，
 *   无计划时间），此后每 24 小时一次（trigger_source=schedule，计划时间为按启动时刻
 *   排定的名义时刻）；每次实际运行记录一条任务日志，业务时间仍取实际时钟；
 * - 到期扫描、派发、重试与卡住恢复对齐到每个 UTC 整点（每小时一次，启动时不立即执行），
 *   每次真实触发记录一条 notification_tick（runtime=node，planned_at 为计划整点）。
 * 返回停止全部定时器的函数（测试或关闭时使用）。
 */
export function startNodeBackgroundTasks(
  db: Database,
  operationLogCleanup: CleanupRunner,
  options: NodeBackgroundTasksOptions = {},
): () => void {
  const clock = options.now ?? (() => new Date())
  let cleanupRuns = 0
  let cleanupBaseMs: number | null = null

  const cleanupRunner: CleanupRunner = {
    async run() {
      const index = cleanupRuns
      cleanupRuns += 1
      if (index === 0) {
        const baseMs = clock().getTime()
        cleanupBaseMs = Number.isFinite(baseMs) ? baseMs : null
      }
      const plannedAt =
        index === 0 || cleanupBaseMs === null
          ? null
          : plannedAtFromMs(cleanupBaseMs + index * OPERATION_LOG_CLEANUP_INTERVAL_MS)
      await runRecordedCleanup(db, {
        runtime: 'node',
        triggerSource: index === 0 ? 'startup' : 'schedule',
        plannedAt,
        operationLogCleanup,
        now: clock,
      })
    },
  }

  const stopCleanup = startOperationLogCleanup(cleanupRunner)
  const stopTick = startNotificationTick(() => undefined, {
    now: clock,
    onDue: (plannedAt) =>
      runRecordedNotificationTick(db, {
        runtime: 'node',
        plannedAt: plannedAtFromMs(plannedAt.getTime()),
        fetch: options.fetch,
        now: clock,
      }),
  })
  return () => {
    stopCleanup()
    stopTick()
  }
}
