import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import { createFailure } from '../shared/failure.js'
import {
  createSystemSettingsService,
  type SystemSettingsServiceError,
  type SystemSettingsServiceOptions,
} from './service.js'

/**
 * 系统设置路由：读取生效时区与显式保存全局时区。全部要求已登录；
 * 写操作的同源校验由 app 的组合层统一覆盖；读取无写入副作用。
 */
export function createSystemSettingsRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  options: SystemSettingsServiceOptions = {},
) {
  const routes = new Hono()
  routes.use('/api/system-settings', requireAuth)
  routes.use('/api/system-settings/*', requireAuth)
  const service = createSystemSettingsService(db, options)
  const failure = createFailure<SystemSettingsServiceError>({
    invalid_request: 400,
    system_timezone_corrupted: 500,
    system_timezone_unavailable: 500,
  })

  routes.get('/api/system-settings', async (c) => {
    const result = await service.getSettings()
    return result.ok ? c.json(result.value satisfies SystemSettingsDto) : failure(result)
  })

  routes.put('/api/system-settings', async (c) => {
    const result = await service.updateSettings(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value satisfies SystemSettingsDto) : failure(result)
  })

  return routes
}
