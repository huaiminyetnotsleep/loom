import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import type { OperationLogClientCollector } from '../operation-logs/client.js'
import type { OperationLogRecordedListener } from '../operation-logs/service.js'
import { createFailure } from '../shared/failure.js'
import { createAccountService, type AccountServiceError } from './service.js'

export interface AccountRouteOptions {
  /** 请求级操作日志客户端采集器（与其它模块共用同一无状态实例）。 */
  operationLogClient: OperationLogClientCollector
  now?: () => Date
  /** 操作日志记录成功后的可选回调（通知入队）；不传时行为不变。 */
  onRecorded?: OperationLogRecordedListener
}

export function createAccountRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  options: AccountRouteOptions,
) {
  const routes = new Hono()
  // Hono 的 /* 同时覆盖集合路径和子路径。
  routes.use('/api/accounts/*', requireAuth)
  const service = createAccountService(db, options.now, options.onRecorded)
  const logClient = options.operationLogClient
  const failure = createFailure<AccountServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
  })

  routes.get('/api/accounts', async (c) => {
    const result = await service.list(c.req.query())
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.get('/api/accounts/tags', async (c) => {
    const result = await service.listTags()
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.get('/api/accounts/sites', async (c) => {
    const result = await service.listSites()
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.get('/api/accounts/emails', async (c) => {
    const result = await service.listEmails()
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.post('/api/accounts', async (c) => {
    const result = await service.create(
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  routes.patch('/api/accounts/:id', async (c) => {
    const result = await service.patch(
      c.req.param('id'),
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.delete('/api/accounts/:id', async (c) => {
    const result = await service.remove(c.req.param('id'), logClient.fromRequest(c))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  return routes
}
