import type { ExecutionContext } from 'hono'
import { app } from './app.js'
import { domains, type Database, type SqlValue } from '../../../packages/database/src/domains.js'

interface D1Statement {
  bind(...values: SqlValue[]): D1Statement
  run(): Promise<unknown>
  all<T>(): Promise<{ results: T[] }>
}
interface D1Binding {
  prepare(sql: string): D1Statement
}

export default {
  async fetch(request: Request, env: { DB?: D1Binding }, context: ExecutionContext) {
    if (new URL(request.url).pathname === '/api/health' && env.DB) {
      const binding = env.DB
      const db: Database = {
        async run(sql, parameters = []) {
          await binding
            .prepare(sql)
            .bind(...parameters)
            .run()
        },
        async all<T>(sql: string, parameters: SqlValue[] = []) {
          return (
            await binding
              .prepare(sql)
              .bind(...parameters)
              .all<T>()
          ).results
        },
      }
      try {
        await domains(db).list()
        return Response.json({ status: 'ok', database: 'ok' })
      } catch {
        return Response.json({ status: 'error', database: 'error' }, { status: 503 })
      }
    }
    return app.fetch(request, env, context)
  },
}
