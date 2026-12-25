import type { SiteListItemDto, SiteRecord } from '@loom/contracts/sites'
import type { Database, SqlValue } from './domains.js'
import { asciiLower, escapeLike, paginatedSelectSql } from './sql.js'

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

/** 分页查询返回的行：超出最后一页时 id 为 NULL，用于携带 total。 */
type SitePageRow = Omit<SiteRaw, 'id'> & { id: number | null; total: number; account_count: number }

/** 原始行转为领域对象：0/1 转布尔。逐字段映射，避免分页列（total）混入 DTO。 */
const toSite = (row: SiteRaw): SiteRecord => ({
  id: row.id,
  name: row.name,
  url: row.url,
  category: row.category,
  icon_url: row.icon_url,
  notes: row.notes,
  is_active: row.is_active === 1,
})

/**
 * 实时账号计数子查询：挂在站点 s 下的账号数量（site_ids 用 json_each 展开），
 * 不入库。列表查询用带该列的子查询作行集合（别名保持 sites），筛选与排序
 * 里的裸列名仍然可用。
 */
const withAccountCount =
  '(SELECT s.*, (SELECT COUNT(*) FROM accounts AS a WHERE EXISTS (SELECT 1 FROM json_each(a.site_ids) AS je WHERE je.value = s.id)) AS account_count FROM sites AS s) AS sites'

/** 站点表仓储。名称唯一性由列上的 NOCASE 约束兜底，服务端还会先查后插返回 409。 */
export function sites(db: Database) {
  interface SiteCreateInput {
    name: string
    url: string
    category: string | null
    icon_url: string | null
    notes: string | null
  }
  return {
    /**
     * 插入站点（主键自增，新建一律启用），并回读完整行返回。
     * `inserted` 是本次实际写入的规范化字段（含默认启用）与插入编号，供创建日志使用，
     * 不受插入与回读之间并发修改同一行的影响。
     */
    async createWithInserted(
      input: SiteCreateInput,
    ): Promise<{ created: SiteRecord; inserted: SiteRecord }> {
      const { lastRowId } = await db.run(
        'INSERT INTO sites (name, url, category, icon_url, notes, is_active) VALUES (?, ?, ?, ?, ?, 1)',
        [input.name, input.url, input.category, input.icon_url, input.notes],
      )
      const id = Number(lastRowId)
      const created = await this.get(id)
      if (!created) throw new Error('Failed to read back created site')
      return { created, inserted: { id, ...input, is_active: true } }
    },
    /** 插入站点并返回回读的完整行。 */
    async create(input: SiteCreateInput) {
      return (await this.createWithInserted(input)).created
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
     * 列表项带实时统计的 account_count（行集合见 withAccountCount）。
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

      const rows = await db.all<SitePageRow>(paginatedSelectSql(withAccountCount, where, orderBy), [
        ...parameters,
        filters.limit,
        filters.offset,
      ])
      const pageRows = rows.filter((row): row is SitePageRow & { id: number } => row.id !== null)
      return {
        sites: pageRows.map((row): SiteListItemDto => ({
          ...toSite(row),
          account_count: row.account_count,
        })),
        total: rows[0]?.total ?? 0,
      }
    },
    /** 非空分类及其站点数量；按名称排序，供筛选界面展示。 */
    async categoryCounts() {
      return db.all<{ name: string; count: number }>(
        "SELECT category AS name, COUNT(*) AS count FROM sites WHERE category IS NOT NULL AND category != '' GROUP BY category ORDER BY name",
      )
    },
    /** 常用站点 id：按收藏顺序（favorite_position、id）稳定排序；NULL（未收藏）不出现。 */
    async listFavoriteIds() {
      const rows = await db.all<{ id: number }>(
        'SELECT id FROM sites WHERE favorite_position IS NOT NULL ORDER BY favorite_position, id',
      )
      return rows.map((row) => row.id)
    },
    /**
     * 追加为常用：位置取现有最大值 +1，已是常用时不改变原位置（幂等）。
     * 子查询与更新在同一条语句内，SQLite 与 D1 都按单语句原子执行，不依赖事务。
     */
    async addFavorite(id: number) {
      await db.run(
        'UPDATE sites SET favorite_position = (SELECT COALESCE(MAX(favorite_position), 0) + 1 FROM sites WHERE favorite_position IS NOT NULL) WHERE id = ? AND favorite_position IS NULL',
        [id],
      )
    },
    /** 取消常用：位置置回 NULL；本来就不是常用时同样成功（幂等）。 */
    async removeFavorite(id: number) {
      await db.run('UPDATE sites SET favorite_position = NULL WHERE id = ?', [id])
    },
    /**
     * 常用站点整批重排：目标顺序与预期原顺序各绑定为一个 JSON 数组参数（json_each
     * 展开，绑定参数不随条数增长），并以「当前顺序仍等于预期原顺序」作为写入门槛。
     * 校验读到的顺序与实际写入之间可能并发变化，把门槛放进同一条 UPDATE 后整批写入
     * 在 SQLite 与 D1 都是原子的：预期顺序过期时门槛不成立，一行都不写。
     * 返回受影响行数——等于常用数量说明写入成功，0 说明预期顺序已过期。
     */
    async reorderFavorites(expectedJson: string, orderedJson: string): Promise<number> {
      const { changes } = await db.run(
        `UPDATE sites
         SET favorite_position = (SELECT ord.key + 1 FROM json_each(?) AS ord WHERE ord.value = sites.id)
         WHERE favorite_position IS NOT NULL
           AND (SELECT COALESCE(json_group_array(id), '[]') FROM
                (SELECT id FROM sites WHERE favorite_position IS NOT NULL ORDER BY favorite_position, id)) = ?`,
        [orderedJson, expectedJson],
      )
      return changes
    },
    /** 整行更新（含启用开关）；调用方负责先合并补全。返回是否确实更新到行。 */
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
    ): Promise<boolean> {
      const rows = await db.all<{ id: number }>(
        'UPDATE sites SET name = ?, url = ?, category = ?, icon_url = ?, notes = ?, is_active = ? WHERE id = ? RETURNING id',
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
      return rows.length > 0
    },
    /** 按主键删除并返回实际删除的行（含当时名称）；不存在时返回 null。 */
    async delete(id: number): Promise<{ id: number; name: string } | null> {
      const rows = await db.all<{ id: number; name: string }>(
        'DELETE FROM sites WHERE id = ? RETURNING id, name',
        [id],
      )
      return rows[0] ?? null
    },
    /**
     * 整批删除：目标条目（id + 名称、网址快照）整体绑定为一个 JSON 数组参数
     * （json_each 展开，绑定参数不随条数增长），删除与快照核对在同一条
     * DELETE 里完成，SQLite 与 D1 都按单语句原子执行，不依赖事务。
     * 两个门槛都是整批级别：目标 id 必须全部存在（计数相等），且每条记录的
     * 名称与网址必须与快照逐字一致（名称用 BINARY 比较，不受列上 NOCASE 影响，
     * 大小写不同的改名同样视为已变化）。任一门槛不成立时整批一行都不删——
     * 用 RETURNING 取回实际删除的行（编号与当时名称）来计数与记录目标快照，
     * 等于条目数说明全部删除，空数组说明快照过期或记录已变化，不可能出现只删掉
     * 一部分。
     * 不用 meta.changes：D1 会把触发器与外键连带改动的行计入 changes（
     * sites 上的删除触发器会连带更新账号的 site_ids），Node 不会，行数会对不上。
     */
    async deleteBatch(
      itemsJson: string,
      count: number,
    ): Promise<Array<{ id: number; name: string }>> {
      return db.all<{ id: number; name: string }>(
        `DELETE FROM sites
         WHERE id IN (
             SELECT CAST(json_extract(je.value, '$.id') AS INTEGER) FROM json_each(?) AS je
           )
           AND (SELECT COUNT(*) FROM sites
                WHERE id IN (
                  SELECT CAST(json_extract(je.value, '$.id') AS INTEGER) FROM json_each(?) AS je
                )) = ?
           AND NOT EXISTS (
             SELECT 1
             FROM json_each(?) AS je
             JOIN sites s ON s.id = CAST(json_extract(je.value, '$.id') AS INTEGER)
             WHERE s.name <> (json_extract(je.value, '$.name') COLLATE BINARY)
                OR s.url <> json_extract(je.value, '$.url')
           )
         RETURNING id, name`,
        [itemsJson, itemsJson, count, itemsJson],
      )
    },
  }
}
