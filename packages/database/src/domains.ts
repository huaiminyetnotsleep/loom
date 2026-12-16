import type { DomainListOrder, DomainListSort, DomainStatus } from '@loom/contracts/domains'
import { asciiLower, escapeLike, paginatedSelectSql, parseTags } from './sql.js'

/**
 * 数据库层的最小共享 SQL 接口。Node SQLite 与 Cloudflare D1 的适配器都实现
 * 这两个方法，业务仓储只依赖该接口，不接触任何平台驱动。
 */
export type SqlValue = string | number | null

export interface Database {
  /** 执行写语句（INSERT/UPDATE/DELETE/DDL）。`changes` 为受影响行数，`lastRowId` 为自增主键回读。 */
  run(sql: string, parameters?: SqlValue[]): Promise<{ lastRowId: number | null; changes: number }>
  /** 执行查询并返回行数组；`T` 由调用方按 SELECT 列声明。 */
  all<T>(sql: string, parameters?: SqlValue[]): Promise<T[]>
}

/** 域名表行结构，对应迁移 0001/0002/0008/0009 中的 `domains` 表。 */
export interface Domain {
  id: number
  /** 已规范化的域名（小写、无首尾空格），全表唯一。 */
  name: string
  /** 到期日期，固定 `YYYY-MM-DD` 格式。 */
  expires_on: string
  /** 备注，可为空。 */
  notes: string | null
  /** 已规范化的标签；入库时序列化为 JSON 字符串数组。 */
  tags: string[]
  /** 注册日期 `YYYY-MM-DD`，可为空。 */
  registered_on: string | null
}

/** 域名列表查询条件；日期边界由服务层按 UTC 计算后传入。 */
export interface DomainListFilters {
  status?: DomainStatus
  /** 已去除首尾空格的关键词，同时匹配域名与备注。 */
  search?: string
  /** 已按标签规则规范化的标签名，精确匹配（存储值同样规范化）。 */
  tag?: string
  sort: DomainListSort
  order: DomainListOrder
  /** 服务器当前 UTC 日期，与状态推导使用同一个值。 */
  today: string
  /** 即将到期的最后一天：today + EXPIRING_SOON_DAYS。 */
  expiringCutoff: string
  offset: number
  limit: number
}

/** 支持排序的列白名单；用户输入只用于查表，不进入 SQL 文本。 */
const SORT_COLUMNS: Record<DomainListSort, string> = {
  id: 'id',
  name: 'name',
  expires_on: 'expires_on',
}

const SORT_DIRECTIONS: Record<DomainListOrder, 'ASC' | 'DESC'> = {
  asc: 'ASC',
  desc: 'DESC',
}

/** 数据库中的原始行：`tags` 列是 JSON 字符串，在仓储边界解析为数组。 */
type DomainRaw = Omit<Domain, 'tags'> & { tags: string }

/** 原始行转为领域对象：解析 tags JSON。逐字段映射，避免分页列（total）混入 DTO。 */
const toDomain = (row: DomainRaw): Domain => ({
  id: row.id,
  name: row.name,
  expires_on: row.expires_on,
  notes: row.notes,
  tags: parseTags(row.tags),
  registered_on: row.registered_on,
})

/** 域名表仓储。名称唯一性由数据库约束兜底，服务端还会先查后插返回 409。 */
export function domains(db: Database) {
  return {
    /**
     * 插入域名（主键自增，tags 序列化为 JSON），并回读完整行返回。
     */
    async create(input: {
      name: string
      expires_on: string
      notes: string | null
      tags: string[]
      registered_on: string | null
    }) {
      const { lastRowId } = await db.run(
        'INSERT INTO domains (name, expires_on, notes, tags, registered_on) VALUES (?, ?, ?, ?, ?)',
        [
          input.name,
          input.expires_on,
          input.notes,
          JSON.stringify(input.tags),
          input.registered_on,
        ],
      )
      const created = await this.get(Number(lastRowId))
      if (!created) throw new Error('Failed to read back created domain')
      return created
    },
    /** 按主键查询，不存在返回 null。 */
    async get(id: number) {
      const row = (await db.all<DomainRaw>('SELECT * FROM domains WHERE id = ?', [id]))[0]
      return row ? toDomain(row) : null
    },
    /** 按规范化名称查询，用于唯一性预检查。 */
    async findByName(name: string) {
      const row = (await db.all<DomainRaw>('SELECT * FROM domains WHERE name = ?', [name]))[0]
      return row ? toDomain(row) : null
    },
    /** 总数，用于健康检查的轻量读。 */
    async count() {
      const rows = await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM domains')
      return rows[0]?.n ?? 0
    },
    /**
     * 筛选后的分页列表与总数在同一条语句中读取，确保快照一致；
     * 排序字段经白名单映射，末尾追加 id ASC 保证分页稳定。
     */
    async listPage(filters: DomainListFilters) {
      const conditions: string[] = []
      const parameters: SqlValue[] = []

      // 与 deriveDomainStatus 同一口径：到期当天仍属即将到期，30 天边界包含在内。
      if (filters.status === 'expired') {
        conditions.push('expires_on < ?')
        parameters.push(filters.today)
      } else if (filters.status === 'expiring_soon') {
        conditions.push('expires_on >= ? AND expires_on <= ?')
        parameters.push(filters.today, filters.expiringCutoff)
      } else if (filters.status === 'active') {
        conditions.push('expires_on > ?')
        parameters.push(filters.expiringCutoff)
      }

      if (filters.search) {
        const pattern = `%${escapeLike(asciiLower(filters.search))}%`
        conditions.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\')")
        parameters.push(pattern, pattern)
      }

      // 存储值与筛选值都经过同一套规范化，等值比较即为精确且大小写不敏感的匹配。
      if (filters.tag) {
        conditions.push('EXISTS (SELECT 1 FROM json_each(domains.tags) AS je WHERE je.value = ?)')
        parameters.push(filters.tag)
      }

      const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
      const orderBy = `${SORT_COLUMNS[filters.sort]} ${SORT_DIRECTIONS[filters.order]}, id ASC`

      const rows = await db.all<Omit<DomainRaw, 'id'> & { id: number | null; total: number }>(
        paginatedSelectSql('domains', where, orderBy),
        [...parameters, filters.limit, filters.offset],
      )
      const pageRows = rows.filter(
        (row): row is Omit<DomainRaw, 'id'> & { id: number; total: number } => row.id !== null,
      )
      return {
        domains: pageRows.map((row) => toDomain(row)),
        total: rows[0]?.total ?? 0,
      }
    },
    /** 全部标签及使用它们的域名数量；空数组不产生行，按名称排序。 */
    async tagCounts() {
      return db.all<{ name: string; count: number }>(
        'SELECT je.value AS name, COUNT(*) AS count FROM domains AS d, json_each(d.tags) AS je GROUP BY je.value ORDER BY name',
      )
    },
    /** 整行更新（五个字段都写入）；调用方负责先合并补全。 */
    async update(
      id: number,
      values: {
        name: string
        expires_on: string
        notes: string | null
        tags: string[]
        registered_on: string | null
      },
    ) {
      await db.run(
        'UPDATE domains SET name = ?, expires_on = ?, notes = ?, tags = ?, registered_on = ? WHERE id = ?',
        [
          values.name,
          values.expires_on,
          values.notes,
          JSON.stringify(values.tags),
          values.registered_on,
          id,
        ],
      )
    },
    /** 按主键删除。 */
    async delete(id: number) {
      await db.run('DELETE FROM domains WHERE id = ?', [id])
    },
    /**
     * 整批删除：目标条目（id + 名称快照）整体绑定为一个 JSON 数组参数（json_each
     * 展开，绑定参数不随条数增长），删除与快照核对在同一条 DELETE 里完成，
     * SQLite 与 D1 都按单语句原子执行，不依赖事务。两个门槛都是整批级别：目标
     * id 必须全部存在（计数相等），且每条记录的名称必须与快照逐字一致。名称比较
     * 显式声明 COLLATE BINARY：domains.name 列本就没有 NOCASE（迁移 0001 为普通
     * TEXT UNIQUE），默认即逐字节比较，写明排序规则可防止未来改列默认排序后
     * 比较悄悄退化为不区分大小写。任一门槛不成立时整批一行都不删——返回受影响
     * 行数，等于条目数说明全部删除，0 说明快照过期或记录已变化，不可能只删一部分。
     */
    async deleteBatch(itemsJson: string, count: number): Promise<number> {
      const { changes } = await db.run(
        `DELETE FROM domains
         WHERE id IN (
             SELECT CAST(json_extract(je.value, '$.id') AS INTEGER) FROM json_each(?) AS je
           )
           AND (SELECT COUNT(*) FROM domains
                WHERE id IN (
                  SELECT CAST(json_extract(je.value, '$.id') AS INTEGER) FROM json_each(?) AS je
                )) = ?
           AND NOT EXISTS (
             SELECT 1
             FROM json_each(?) AS je
             JOIN domains d ON d.id = CAST(json_extract(je.value, '$.id') AS INTEGER)
             WHERE d.name <> (json_extract(je.value, '$.name') COLLATE BINARY)
           )`,
        [itemsJson, itemsJson, count, itemsJson],
      )
      return changes
    },
  }
}
