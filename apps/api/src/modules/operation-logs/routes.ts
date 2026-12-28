import { Hono, type Context, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createFailure } from '../shared/failure.js'
import {
  createOperationLogCleanup,
  createOperationLogService,
  type OperationLogCleanupController,
  type OperationLogServiceError,
} from './service.js'

/**
 * 已认证日志读取成功后的后台兜底：控制器内部限频、有界执行且从不抛出；
 * 本轮固定使用当前事件传入的数据库适配器，不等待清理完成，不改变响应；
 * Worker 通过 `waitUntil` 等待后台任务结束。
 */
function triggerAccessCleanup(
  c: Context,
  cleanup: OperationLogCleanupController,
  db: Database,
): void {
  try {
    const task = cleanup.maybeRunOnAccess(db)
    try {
      c.executionCtx.waitUntil(task)
    } catch {
      // Node 或普通 app.request 没有 executionCtx：后台执行不会影响当前响应。
      void task
    }
  } catch {
    // 兜底触发失败不得影响正常读取结果。
  }
}

/**
 * 操作日志只读路由：仅提供已认证的列表与详情查询，不暴露任何外部新增、修改或
 * 删除入口；写入只经服务层安全入口在服务端进行。
 */
export function createOperationLogRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  now?: () => Date,
  cleanup?: OperationLogCleanupController,
) {
  const routes = new Hono()
  routes.use('/api/operation-logs', requireAuth)
  routes.use('/api/operation-logs/*', requireAuth)
  const service = createOperationLogService(db, { now })
  const cleanupController = cleanup ?? createOperationLogCleanup(db, { now })
  const failure = createFailure<OperationLogServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
    system_timezone_corrupted: 500,
    system_timezone_unavailable: 500,
  })

  // 列表：query 由服务层按共享契约校验（时间范围、结果/模块/操作类型/名称筛选、分页）。
  routes.get('/api/operation-logs', async (c) => {
    const result = await service.list(c.req.query())
    if (!result.ok) return failure(result)
    triggerAccessCleanup(c, cleanupController, db)
    return c.json(result.value)
  })

  // 详情：仅最近 30×24 小时内的记录，完整返回目标快照；窗口外或不存在返回 404。
  routes.get('/api/operation-logs/:id', async (c) => {
    const result = await service.get(c.req.param('id'))
    if (!result.ok) return failure(result)
    triggerAccessCleanup(c, cleanupController, db)
    return c.json(result.value)
  })

  return routes
}
