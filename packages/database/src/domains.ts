/**
 * 数据库层的最小共享 SQL 接口。Node SQLite 与 Cloudflare D1 的适配器都实现
 * 这两个方法，业务仓储只依赖该接口，不接触任何平台驱动。
 */
export type SqlValue = string | number | null

export interface Database {
  /** 执行写语句（INSERT/UPDATE/DELETE/DDL）。`lastRowId` 为自增主键回读。 */
  run(sql: string, parameters?: SqlValue[]): Promise<{ lastRowId: number | null }>
  /** 执行查询并返回行数组；`T` 由调用方按 SELECT 列声明。 */
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]>
}

/** 域名表行结构，对应迁移 0001/0002 中的 `domains` 表。 */
export interface Domain {
  id: number
  /** 已规范化的域名（小写、无首尾空格），全表唯一。 */
  name: string
  /** 到期日期，固定 `YYYY-MM-DD` 格式。 */
  expires_on: string
  /** 备注，可为空。 */
  notes: string | null
}

/** 域名表仓储。名称唯一性由数据库约束兜底，服务端还会先查后插返回 409。 */
export function domains(db: Database) {
  return {
    /** 插入域名（主键自增），并回读完整行返回。 */
    async create(input: { name: string; expires_on: string; notes: string | null }) {
      const { lastRowId } = await db.run(
        'INSERT INTO domains (name, expires_on, notes) VALUES (?, ?, ?)',
        [input.name, input.expires_on, input.notes],
      )
      const created = await this.get(Number(lastRowId))
      if (!created) throw new Error('Failed to read back created domain')
      return created
    },
    /** 按主键查询，不存在返回 null。 */
    async get(id: number) {
      return (await db.all<Domain>('SELECT * FROM domains WHERE id = ?', [id]))[0] ?? null
    },
    /** 按规范化名称查询，用于唯一性预检查。 */
    async findByName(name: string) {
      return (await db.all<Domain>('SELECT * FROM domains WHERE name = ?', [name]))[0] ?? null
    },
    /** 总数，用于健康检查的轻量读。 */
    async count() {
      const rows = await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM domains')
      return rows[0]?.n ?? 0
    },
    /** 全量列表，按主键排序。 */
    async list() {
      return db.all<Domain>('SELECT * FROM domains ORDER BY id')
    },
    /** 整行更新（三个字段都写入）；调用方负责先合并补全。 */
    async update(id: number, name: string, expiresOn: string, notes: string | null) {
      await db.run('UPDATE domains SET name = ?, expires_on = ?, notes = ? WHERE id = ?', [
        name,
        expiresOn,
        notes,
        id,
      ])
    },
    /** 按主键删除。 */
    async delete(id: number) {
      await db.run('DELETE FROM domains WHERE id = ?', [id])
    },
  }
}
