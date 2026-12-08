import { Hono, type Context } from 'hono'
import { domains, type Database } from '@loom/database/domains'
import { createAuth } from './modules/auth/routes.js'
import { createDomainRoutes } from './modules/domains/routes.js'

export interface AppOptions {
  db: Database
  /** True for HTTPS or a trusted proxy announcing HTTPS; per-request when callable. */
  secureCookies?: boolean | ((c: Context) => boolean)
  /** 首次初始化所需令牌；未配置或过短时拒绝初始化。 */
  setupToken?: string
  now?: () => Date
  clientIdentity?: (c: Context) => string | undefined
}

export function createApp(options: AppOptions) {
  const app = new Hono()
  const { db } = options

  app.get('/api/health', async (c) => {
    try {
      await domains(db).count()
      return c.json({ status: 'ok', database: 'ok' })
    } catch {
      return c.json({ status: 'error', database: 'error' }, 503)
    }
  })

  const { routes, requireAuth } = createAuth(db, {
    secureCookies: options.secureCookies ?? true,
    setupToken: options.setupToken,
    now: options.now,
    clientIdentity: options.clientIdentity,
  })
  app.route('/', routes)
  app.route('/', createDomainRoutes(db, requireAuth))

  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404))
  return app
}
