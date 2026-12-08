import type { ExecutionContext } from 'hono'
import { createApp } from './app.js'
import type { Database, SqlValue } from '../../../packages/database/src/domains.js'

interface D1Statement {
  bind(...values: SqlValue[]): D1Statement
  run(): Promise<{ meta?: { last_row_id?: number } }>
  all<T>(): Promise<{ results: T[] }>
}
interface D1Binding {
  prepare(sql: string): D1Statement
}

let appWithDb: ReturnType<typeof createApp> | undefined

export default {
  async fetch(request: Request, env: { DB?: D1Binding }, context: ExecutionContext) {
    const binding = env.DB
    const secureCookies = new URL(request.url).protocol === 'https:'
    if (binding) {
      appWithDb ??= createApp({
        db: {
          async run(sql: string, parameters: SqlValue[] = []) {
            const { meta } = await binding
              .prepare(sql)
              .bind(...parameters)
              .run()
            return { lastRowId: meta?.last_row_id ?? null }
          },
          async all<T>(sql: string, parameters: SqlValue[] = []) {
            return (
              await binding
                .prepare(sql)
                .bind(...parameters)
                .all<T>()
            ).results
          },
        } satisfies Database,
        secureCookies,
      })
      return appWithDb.fetch(request, env, context)
    }
    return createApp({ secureCookies }).fetch(request, env, context)
  },
}
