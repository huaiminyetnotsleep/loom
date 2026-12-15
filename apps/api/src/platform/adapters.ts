import type { DatabaseSync } from 'node:sqlite'
import type { Database, SqlValue } from '@loom/database/domains'

/** D1 binding 的最小结构类型，避免引入 Cloudflare 专用类型包。 */
export interface D1Statement {
  bind(...values: SqlValue[]): D1Statement
  run(): Promise<{ meta?: { last_row_id?: number; changes?: number } }>
  all<T>(): Promise<{ results: T[] }>
}

export interface D1Binding {
  prepare(sql: string): D1Statement
  batch(statements: D1Statement[]): Promise<unknown>
}

/** 把 Node `node:sqlite` 连接适配为共享仓储使用的 `Database`。 */
export function sqliteDatabase(sqlite: DatabaseSync): Database {
  return {
    async run(sql, parameters = []) {
      const result = sqlite.prepare(sql).run(...parameters)
      return { lastRowId: Number(result.lastInsertRowid), changes: Number(result.changes) }
    },
    async all<T>(sql: string, parameters: SqlValue[] = []) {
      return sqlite.prepare(sql).all(...parameters) as T[]
    },
  }
}

/** 把 Cloudflare D1 binding 适配为共享仓储使用的 `Database`。 */
export function d1Database(binding: D1Binding): Database {
  return {
    async run(sql, parameters = []) {
      const { meta } = await binding
        .prepare(sql)
        .bind(...parameters)
        .run()
      return { lastRowId: meta?.last_row_id ?? null, changes: meta?.changes ?? 0 }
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
}
