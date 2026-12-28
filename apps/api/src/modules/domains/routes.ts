import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import type { OperationLogClientCollector } from '../operation-logs/client.js'
import type { OperationLogRecordedListener } from '../operation-logs/service.js'
import { createFailure } from '../shared/failure.js'
import { createDomainService, type DomainServiceError } from './service.js'

export interface DomainRouteOptions {
  /** 请求级操作日志客户端采集器（与其它模块共用同一无状态实例）。 */
  operationLogClient: OperationLogClientCollector
  now?: () => Date
  /** 操作日志记录成功后的可选回调（通知入队）；不传时行为不变。 */
  onRecorded?: OperationLogRecordedListener
}

export function createDomainRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  options: DomainRouteOptions,
) {
  const routes = new Hono()
  // 守卫与被保护路由同居一处；新增业务路径自动纳入保护。
  routes.use('/api/domains', requireAuth)
  routes.use('/api/domains/*', requireAuth)
  routes.use('/api/tags', requireAuth)
  routes.use('/api/domain-sites', requireAuth)
  const service = createDomainService(db, options.now, options.onRecorded)
  const logClient = options.operationLogClient
  const failure = createFailure<DomainServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
    duplicate_name: 409,
    // 快照过期（记录被删除或改名）时整批未删：与站点批量删除同一语义。
    batch_conflict: 409,
    // 系统时区损坏或读取失败：与系统设置接口一致的结构化脱敏错误，不静默回退 UTC。
    system_timezone_corrupted: 500,
    system_timezone_unavailable: 500,
  })

  // 域名列表：query 由服务层按共享契约校验，支持状态筛选、搜索、排序与分页。
  routes.get('/api/domains', async (c) => {
    const result = await service.list(c.req.query())
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 按主键查询；非数字 ID 返回 400，不存在返回 404。
  routes.get('/api/domains/:id', async (c) => {
    const result = await service.get(c.req.param('id'))
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 新建域名。名称由 Zod 契约规范化（小写、去空格），重复返回 409。
  routes.post('/api/domains', async (c) => {
    const result = await service.create(
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  // 部分更新：未提供的字段沿用现有值；改名时预检查唯一性。
  routes.patch('/api/domains/:id', async (c) => {
    const result = await service.patch(
      c.req.param('id'),
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 删除域名；不存在返回 404，成功返回 204。
  routes.delete('/api/domains/:id', async (c) => {
    const result = await service.remove(c.req.param('id'), logClient.fromRequest(c))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  // 批量删除：一次请求整批原子删除；快照过期或记录已变化时整批不删并返回 409。
  routes.post('/api/domains/batch-delete', async (c) => {
    const result = await service.batchDelete(
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 标签列表：全库标签计数，按名称排序。
  routes.get('/api/tags', async (c) => {
    const result = await service.listTags()
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 有域名关联的站点列表：注册商或 DNS 至少被一个域名使用的站点及数量。
  routes.get('/api/domain-sites', async (c) => {
    const result = await service.listSites()
    return result.ok ? c.json(result.value) : failure(result)
  })

  return routes
}
