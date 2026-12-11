import type { SiteRecord } from '@loom/contracts/sites'
import type { Database, SqlValue } from './domains.js'
import { asciiLower, escapeLike } from './sql.js'

/** 站点列表查询条件；搜索与筛选值由服务层按契约规范化后传入。 */
export interface SiteListFilters {
  /** 已去除首尾空格的关键词，同时匹配名称、网址与备注。 */
  search?: string
  /** 精确匹配的分类名（保留英文大小写）。 */
  category?: string
  /** 启用状态筛选。 */
  active?: boolean
  offset: number
  limit: number
}

/** 数据库中的原始行：`is_active` 列是 0/1，在仓储边界转为布尔值。 */
type SiteRaw = Omit<SiteRecord, 'is_active'> & { is_active: number }

/** 原始行转为领域对象：0/1 转布尔。 */
const toSite = (row: SiteRaw): SiteRecord => ({ ...row, is_active: row.is_active === 1 })

/** 站点表仓储。名称唯一性由列上的 NOCASE 约束兜底，服务端还会先查后插返回 409。 */
export function sites(db: Database) {
  return {
    /** 插入站点（主键自增，新建一律启用），并回读完整行返回。 */
    async create(input: {
      name: string
      url: string
      category: string | null
      icon_url: string | null
      notes: string | null
    }) {
      const { lastRowId } = await db.run(
        'INSERT INTO sites (name, url, category, icon_url, notes, is_active) VALUES (?, ?, ?, ?, ?, 1)',
        [input.name, input.url, input.category, input.icon_url, input.notes],
      )
      const created = await this.get(Number(lastRowId))
      if (!created) throw new Error('Failed to read back created site')
      return created
    },
    /** 按主键查询，不存在返回 null。 */
    async get(id: number) {
      const row = (await db.all<SiteRaw>('SELECT * FROM sites WHERE id = ?', [id]))[0]
      return row ? toSite(row) : null
    },
    /** 按名称查询；比较依赖列上的 NOCASE，大小写不同也算同一条。 */
    async findByName(name: string) {
      const row = (await db.all<SiteRaw>('SELECT * FROM sites WHERE name = ?', [name]))[0]
      return row ? toSite(row) : null
    },
    /**
     * 筛选后的分页列表与总数在同一条语句中读取，确保快照一致；
     * 排序固定为名称升序（列上的 NOCASE 使英文不区分大小写）、再按 id 升序，
     * 保证分页稳定；超出最后一页时返回空数组与正确的总数。
     */
    async listPage(filters: SiteListFilters) {
      const conditions: string[] = []
      const parameters: SqlValue[] = []

      if (filters.search) {
        // 名称、网址与备注都按 ASCII 不区分大小写的子串匹配。
        const pattern = `%${escapeLike(asciiLower(filters.search))}%`
        conditions.push(
          "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(url) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\')",
        )
        parameters.push(pattern, pattern, pattern)
      }

      // 分类精确相等，不折叠大小写。
      if (filters.category) {
        conditions.push('category = ?')
        parameters.push(filters.category)
      }

      if (filters.active !== undefined) {
        conditions.push('is_active = ?')
        parameters.push(filters.active ? 1 : 0)
      }

      const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
      const orderBy = 'name ASC, id ASC'

      const rows = await db.all<Omit<SiteRaw, 'id'> & { id: number | null; total: number }>(
        `WITH filtered AS (SELECT * FROM sites${where}),
          page AS (SELECT * FROM filtered ORDER BY ${orderBy} LIMIT ? OFFSET ?)
        SELECT page.*, counts.total FROM (SELECT COUNT(*) AS total FROM filtered) AS counts
        LEFT JOIN page ON 1 = 1 ORDER BY ${orderBy}`,
        [...parameters, filters.limit, filters.offset],
      )
      return {
        sites: rows.flatMap((row) =>
          row.id === null
            ? []
            : [
                toSite({
                  id: row.id,
                  name: row.name,
                  url: row.url,
                  category: row.category,
                  icon_url: row.icon_url,
                  notes: row.notes,
                  is_active: row.is_active,
                }),
              ],
        ),
        total: rows[0]?.total ?? 0,
      }
    },
    /** 非空分类及其站点数量；按名称排序，供筛选界面展示。 */
    async categoryCounts() {
      return db.all<{ name: string; count: number }>(
        "SELECT category AS name, COUNT(*) AS count FROM sites WHERE category IS NOT NULL AND category != '' GROUP BY category ORDER BY name",
      )
    },
    /** 整行更新（含启用开关）；调用方负责先合并补全。 */
    async update(
      id: number,
      values: {
        name: string
        url: string
        category: string | null
        icon_url: string | null
        notes: string | null
        is_active: boolean
      },
    ) {
      await db.run(
        'UPDATE sites SET name = ?, url = ?, category = ?, icon_url = ?, notes = ?, is_active = ? WHERE id = ?',
        [
          values.name,
          values.url,
          values.category,
          values.icon_url,
          values.notes,
          values.is_active ? 1 : 0,
          id,
        ],
      )
    },
    /** 按主键删除。 */
    async delete(id: number) {
      await db.run('DELETE FROM sites WHERE id = ?', [id])
    },
  }
}
