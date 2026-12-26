import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import type { OperationLogClientCollector } from '../operation-logs/client.js'
import type { OperationLogRecordedListener } from '../operation-logs/service.js'
import { createFailure } from '../shared/failure.js'
import { createSiteService, type SiteServiceError } from './service.js'

export interface SiteRouteOptions {
  /** 请求级操作日志客户端采集器（与其它模块共用同一无状态实例）。 */
  operationLogClient: OperationLogClientCollector
  now?: () => Date
  /** 操作日志记录成功后的可选回调（通知入队）；不传时行为不变。 */
  onRecorded?: OperationLogRecordedListener
}

export function createSiteRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  options: SiteRouteOptions,
) {
  const routes = new Hono()
  // 守卫与被保护路由同居一处；新增业务路径自动纳入保护。
  routes.use('/api/sites', requireAuth)
  routes.use('/api/sites/*', requireAuth)
  routes.use('/api/site-categories', requireAuth)
  routes.use('/api/site-favorites', requireAuth)
  routes.use('/api/site-favorites/*', requireAuth)
  const service = createSiteService(db, options.now, options.onRecorded)
  const logClient = options.operationLogClient
  const failure = createFailure<SiteServiceError>({
    invalid_input: 400,
    invalid_id: 400,
    not_found: 404,
    duplicate_name: 409,
    favorite_conflict: 409,
    batch_conflict: 409,
    // 载荷超过 D1 单字符串上限的保守预算：校验类错误，按 400 返回。
    batch_too_large: 400,
  })

  // 站点列表：query 由服务层按共享契约校验，支持搜索、分类与启用筛选及分页。
  routes.get('/api/sites', async (c) => {
    const result = await service.list(c.req.query())
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 新建站点。名称按 NOCASE 查重，重复返回 409；新建一律启用。
  routes.post('/api/sites', async (c) => {
    const result = await service.create(
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  // 部分更新：未提供的字段沿用现有值，null 清空可空字段，含启用开关。
  routes.patch('/api/sites/:id', async (c) => {
    const result = await service.patch(
      c.req.param('id'),
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 删除站点；不存在返回 404，成功返回 204。
  routes.delete('/api/sites/:id', async (c) => {
    const result = await service.remove(c.req.param('id'), logClient.fromRequest(c))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  // 批量删除：一次请求整批原子删除；快照过期或记录已变化时整批不删并返回 409。
  routes.post('/api/sites/batch-delete', async (c) => {
    const result = await service.batchDelete(
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 设置站点账号名单：整份名单一次请求设置（幂等）；站点不存在 404，
  // 名单中有账号不存在或会超过站点上限时返回 400 且一行不写。
  routes.put('/api/sites/:id/accounts', async (c) => {
    const result = await service.setAccounts(
      c.req.param('id'),
      await c.req.json().catch(() => null),
      logClient.fromRequest(c),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 分类列表：非空分类计数，按名称排序。
  routes.get('/api/site-categories', async (c) => {
    const result = await service.listCategories()
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 常用站点列表：按加入顺序稳定排序的站点 id。
  routes.get('/api/site-favorites', async (c) => {
    const result = await service.listFavorites()
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 加入常用：追加到现有顺序末尾；重复添加保持原顺序，站点不存在返回 404。
  routes.put('/api/sites/:id/favorite', async (c) => {
    const result = await service.addFavorite(c.req.param('id'))
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 取消常用；重复取消同样成功，站点不存在返回 404。
  routes.delete('/api/sites/:id/favorite', async (c) => {
    const result = await service.removeFavorite(c.req.param('id'))
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 常用站点整批重排：目标是现有收藏集合的重排；预期原顺序过期返回 409。
  routes.put('/api/site-favorites/order', async (c) => {
    const result = await service.reorderFavorites(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  return routes
}
