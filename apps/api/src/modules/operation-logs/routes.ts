import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createFailure } from '../shared/failure.js'
import { createOperationLogService, type OperationLogServiceError } from './service.js'

/**
 * 操作日志只读路由：仅提供已认证的列表与详情查询，不暴露任何外部新增、修改或
 * 删除入口；写入只经服务层安全入口在服务端进行。
 */
export function createOperationLogRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  now?: () => Date,
) {
  const routes = new Hono()
  routes.use('/api/operation-logs', requireAuth)
  routes.use('/api/operation-logs/*', requireAuth)
  const service = createOperationLogService(db, { now })
  const failure = createFailure<OperationLogServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
  })

  // 列表：query 由服务层按共享契约校验（时间范围、结果/模块/操作类型/名称筛选、分页）。
  routes.get('/api/operation-logs', async (c) => {
    const result = await service.list(c.req.query())
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 详情：仅最近 30×24 小时内的记录，完整返回目标快照；窗口外或不存在返回 404。
  routes.get('/api/operation-logs/:id', async (c) => {
    const result = await service.get(c.req.param('id'))
    return result.ok ? c.json(result.value) : failure(result)
  })

  return routes
}
