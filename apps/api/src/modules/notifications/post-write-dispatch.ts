import type { Context, MiddlewareHandler } from 'hono'
import { isManualNotificationPath } from '@loom/contracts/task-logs'
import type { Database } from '@loom/database/domains'
import { warnFixed } from '../shared/warn.js'
import {
  dispatchNotificationsInBatches,
  NOTIFICATION_POST_WRITE_DISPATCH_FAILURE_WARNING,
  NOTIFICATION_POST_WRITE_DISPATCH_LIMIT,
  NOTIFICATION_POST_WRITE_DISPATCH_MAX_TOTAL,
} from './dispatcher.js'

export interface PostWriteNotificationDispatchOptions {
  db: Database
  now: () => Date
  /** 发通知用的 fetch；缺省用全局 fetch（测试可注入假的）。 */
  fetch?: typeof fetch
  /**
   * 写操作成功后的后台通知派发调度器。缺省在 Workers 上把任务交给 executionCtx.waitUntil，
   * 没有执行上下文时直接运行；测试可注入以接住任务、等待完成再断言。
   */
  scheduleBackgroundTask?: (task: () => Promise<void>, c: Context) => void
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'DELETE', 'PUT'])

const defaultScheduleBackgroundTask = (task: () => Promise<void>, c: Context): void => {
  const running = task()
  try {
    c.executionCtx.waitUntil(running)
  } catch {
    // Node 或普通 app.request 没有 executionCtx：后台执行不会影响当前响应。
    void running
  }
}

/**
 * 写操作成功后在后台分批派发到期通知（每批最多 10 条、整轮最多 30 条）：
 * 只对 POST/PATCH/DELETE/PUT 且返回 2xx 的请求触发，不等待、不改变响应；失败与读取请求不触发。
 */
export function createPostWriteNotificationDispatch(
  options: PostWriteNotificationDispatchOptions,
): MiddlewareHandler {
  return async (c, next) => {
    await next()
    if (!MUTATING_METHODS.has(c.req.method)) return
    if (c.res.status < 200 || c.res.status >= 300) return
    // 手动触发通知端点自身直接发送，与自动队列完全隔离：成功时不触发写后派发。
    if (isManualNotificationPath(new URL(c.req.url).pathname)) return
    const task = async (): Promise<void> => {
      try {
        await dispatchNotificationsInBatches(options.db, options.now(), {
          batchSize: NOTIFICATION_POST_WRITE_DISPATCH_LIMIT,
          maxTotal: NOTIFICATION_POST_WRITE_DISPATCH_MAX_TOTAL,
          fetch: options.fetch,
        })
      } catch {
        warnFixed(NOTIFICATION_POST_WRITE_DISPATCH_FAILURE_WARNING)
      }
    }
    const schedule = options.scheduleBackgroundTask ?? defaultScheduleBackgroundTask
    try {
      schedule(task, c)
    } catch {
      // 调度后台任务失败不得影响已成功的响应
    }
  }
}
