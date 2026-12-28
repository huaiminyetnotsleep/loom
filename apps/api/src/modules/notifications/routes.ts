import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createFailure } from '../shared/failure.js'
import {
  createNotificationService,
  type NotificationServiceError,
  type NotificationServiceOptions,
} from './service.js'

/**
 * 通知路由：设置与渠道管理。全部要求已登录；写操作的同源校验由 app 的组合层统一覆盖。
 * DELETE 成功返回 204 且没有响应体。
 */
export function createNotificationRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  options: NotificationServiceOptions = {},
) {
  const routes = new Hono()
  routes.use('/api/notification-settings', requireAuth)
  routes.use('/api/notification-channels', requireAuth)
  routes.use('/api/notification-channels/*', requireAuth)
  const service = createNotificationService(db, options)
  const failure = createFailure<NotificationServiceError>({
    invalid_request: 400,
    channel_not_found: 404,
    channel_limit_reached: 409,
    system_timezone_corrupted: 500,
    system_timezone_unavailable: 500,
  })

  routes.get('/api/notification-settings', async (c) => {
    return c.json(await service.getSettings())
  })

  routes.put('/api/notification-settings', async (c) => {
    const result = await service.updateSettings(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.get('/api/notification-channels', async (c) => {
    const result = await service.listChannels()
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.post('/api/notification-channels', async (c) => {
    const result = await service.createChannel(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  routes.post('/api/notification-channels/test', async (c) => {
    const result = await service.testDraft(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.post('/api/notification-channels/:id/test', async (c) => {
    const result = await service.testSaved(c.req.param('id'))
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.patch('/api/notification-channels/:id', async (c) => {
    const result = await service.patchChannel(
      c.req.param('id'),
      await c.req.json().catch(() => null),
    )
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.delete('/api/notification-channels/:id', async (c) => {
    const result = await service.deleteChannel(c.req.param('id'))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  return routes
}
