import type { Context, ExecutionContext } from 'hono'
import { createApp, type AppOptions } from './app.js'
import { d1Database, type D1Binding } from './platform/adapters.js'

/**
 * Cloudflare 边缘会覆盖 `CF-Connecting-IP`，可作为登录限速的可信来源。
 * 本地 `wrangler dev` 或非 Cloudflare 运行时缺少该头时返回 undefined，
 * 由服务层落入共享桶；这些环境不应直接暴露到公网。
 */
const clientIdentity = (c: Context): string | undefined =>
  c.req.header('cf-connecting-ip') ?? undefined

export default {
  fetch(
    request: Request,
    env: { DB?: D1Binding; LOOM_SETUP_TOKEN?: string },
    context: ExecutionContext,
  ) {
    const binding = env.DB
    if (!binding) {
      return new Response(JSON.stringify({ error: 'database_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    const app = createApp({
      db: d1Database(binding),
      secureCookies: new URL(request.url).protocol === 'https:',
      setupToken: env.LOOM_SETUP_TOKEN,
      clientIdentity,
    } satisfies AppOptions)
    return app.fetch(request, env, context)
  },
}
