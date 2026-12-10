import type { DomainListOrder, DomainListSort, DomainStatus } from '@loom/contracts/domains'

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

/** SQLite 的 LOWER 只折叠 ASCII；JS 侧保持同一口径，避免非 ASCII 被意外匹配。 */
const asciiLower = (value: string) =>
  value.replace(/[A-Z]/g, (character) => character.toLowerCase())

/** 转义 LIKE 的通配符与转义符本身，与 SQL 中的 ESCAPE '\' 配合使用。 */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (character) => `\\${character}`)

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

/** 解析 tags 列；格式损坏的数据直接抛错暴露，不静默降级为空数组。 */
function parseTags(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== 'string'))
    throw new Error(`Corrupted tags column: ${raw}`)
  return parsed
}

/** 原始行转为领域对象：解析 tags JSON。 */
const toDomain = (row: DomainRaw): Domain => ({ ...row, tags: parseTags(row.tags) })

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
        `WITH filtered AS (SELECT * FROM domains${where}),
          page AS (SELECT * FROM filtered ORDER BY ${orderBy} LIMIT ? OFFSET ?)
        SELECT page.*, counts.total FROM (SELECT COUNT(*) AS total FROM filtered) AS counts
        LEFT JOIN page ON 1 = 1 ORDER BY ${orderBy}`,
        [...parameters, filters.limit, filters.offset],
      )
      return {
        domains: rows.flatMap((row) =>
          row.id === null
            ? []
            : [
                toDomain({
                  id: row.id,
                  name: row.name,
                  expires_on: row.expires_on,
                  notes: row.notes,
                  tags: row.tags,
                  registered_on: row.registered_on,
                }),
              ],
        ),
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
  }
}
