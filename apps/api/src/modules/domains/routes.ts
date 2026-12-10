import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createDomainService, type DomainServiceError } from './service.js'

/** 服务层错误到 HTTP 状态与响应体的统一映射。 */
const errorStatus: Record<DomainServiceError, 400 | 404 | 409> = {
  invalid_input: 400,
  invalid_id: 400,
  not_found: 404,
  duplicate_name: 409,
}

export function createDomainRoutes(db: Database, requireAuth: MiddlewareHandler) {
  const routes = new Hono()
  // 守卫与被保护路由同居一处；新增业务路径自动纳入保护。
  routes.use('/api/domains', requireAuth)
  routes.use('/api/domains/*', requireAuth)
  routes.use('/api/tags', requireAuth)
  const service = createDomainService(db)

  const failure = (result: {
    error: DomainServiceError
    issues?: { path: string; message: string }[]
  }) => {
    const body: Record<string, unknown> = { error: result.error }
    if (result.issues) body.details = result.issues
    return Response.json(body, { status: errorStatus[result.error] })
  }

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
    const result = await service.create(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  // 部分更新：未提供的字段沿用现有值；改名时预检查唯一性。
  routes.patch('/api/domains/:id', async (c) => {
    const result = await service.patch(c.req.param('id'), await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  // 删除域名；不存在返回 404，成功返回 204。
  routes.delete('/api/domains/:id', async (c) => {
    const result = await service.remove(c.req.param('id'))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  // 标签列表：全库标签计数，按名称排序。
  routes.get('/api/tags', async (c) => {
    const result = await service.listTags()
    return result.ok ? c.json(result.value) : failure(result)
  })

  return routes
}
