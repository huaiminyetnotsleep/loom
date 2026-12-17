import { Hono, type MiddlewareHandler } from 'hono'
import type { Database } from '@loom/database/domains'
import { createFailure } from '../shared/failure.js'
import { createAccountService, type AccountServiceError } from './service.js'

export function createAccountRoutes(
  db: Database,
  requireAuth: MiddlewareHandler,
  now?: () => Date,
) {
  const routes = new Hono()
  // Hono 的 /* 同时覆盖集合路径和子路径。
  routes.use('/api/accounts/*', requireAuth)
  const service = createAccountService(db, now)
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
    const result = await service.create(await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value, 201) : failure(result)
  })

  routes.patch('/api/accounts/:id', async (c) => {
    const result = await service.patch(c.req.param('id'), await c.req.json().catch(() => null))
    return result.ok ? c.json(result.value) : failure(result)
  })

  routes.delete('/api/accounts/:id', async (c) => {
    const result = await service.remove(c.req.param('id'))
    return result.ok ? c.body(null, 204) : failure(result)
  })

  return routes
}
