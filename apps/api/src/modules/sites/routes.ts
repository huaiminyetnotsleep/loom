import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createSiteService, type SiteServiceError } from './service.js'

/** 服务层错误到 HTTP 状态与响应体的统一映射。 */
const errorStatus: Record<SiteServiceError, 400 | 404 | 409> = {
  invalid_input: 400,
  invalid_id: 400,
  not_found: 404,
  duplicate_name: 409,
}

export function createSiteRoutes(db: Database, requireAuth: MiddlewareHandler) {
  const routes = new Hono()
  // 守卫与被保护路由同居一处；新增业务路径自动纳入保护。
  routes.use('/api/sites', requireAuth)
  routes.use('/api/sites/*', requireAuth)
  routes.use('/api/site-categories', requireAuth)
  const service = createSiteService(db)

  const failure = (result: {
    error: SiteServiceError
    issues?: { path: string; message: string }[]
  }) => {
    const body: Record<string, unknown> = { error: result.error }
    if (result.issues) body.details = result.issues
    return Response.json(body, { status: errorStatus[result.error] })
  }

  // 站点列表：query 由服务层按共享契约校验，支持搜索、分类与启用筛选及分页。
  routes.get('/api/sites', async (c) => {
    const result = await service.list(c.req.query())
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 新建站点。名称按 NOCASE 查重，重复返回 409；新建一律启用。
  routes.post('/api/sites', async (c) => {
    const result = await service.create(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  // 部分更新：未提供的字段沿用现有值，null 清空可空字段，含启用开关。
  routes.patch('/api/sites/:id', async (c) => {
    const result = await service.patch(c.req.param('id'), await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 删除站点；不存在返回 404，成功返回 204。
  routes.delete('/api/sites/:id', async (c) => {
    const result = await service.remove(c.req.param('id'))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  // 分类列表：非空分类计数，按名称排序。
  routes.get('/api/site-categories', async (c) => {
    const result = await service.listCategories()
    return result.ok ? c.json(result.value) : failure(result)
  })

  return routes
}
