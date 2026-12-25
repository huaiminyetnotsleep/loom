import {
  ACCOUNT_SITES_MAX,
  type AccountInput,
  type AccountPatch,
  type AccountRecord,
  type AccountSiteRef,
} from '@loom/contracts/accounts'
import type { Database, SqlValue } from './domains.js'
import { asciiLower, escapeLike, paginatedSelectSql, parseSiteIds, parseTags } from './sql.js'

interface AccountListFilters {
  search?: string
  tag?: string
  site?: number
  email?: string
  active?: boolean
  offset: number
  limit: number
}

/**
 * 数据库中的原始行：site_ids 列是 JSON 文本；sites_json 是同条语句里
 * 按站点表带出的引用 JSON（不是存储列，读取时结构校验后转为引用数组）。
 */
type AccountRaw = Omit<AccountRecord, 'site_ids' | 'sites' | 'tags' | 'is_active'> & {
  tags: string
  site_ids: string
  sites_json: string
  is_active: number
}
type AccountPageRow = Omit<AccountRaw, 'id'> & { id: number | null; total: number }

/** 站点账号名单的预检查行：站点数与「已挂目标站点」标记由语句实时算出。 */
interface RosterAccountRow {
  id: number
  name: string | null
  identifier: string
  site_count: number
  has_site: number
}

/** 站点引用的形状校验：子查询用 json_object 产出 {"id": 正整数, "name": string}。 */
const isSiteRef = (value: unknown): value is AccountSiteRef =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  'name' in value &&
  typeof value.id === 'number' &&
  Number.isSafeInteger(value.id) &&
  typeof value.name === 'string'

/** 解析同条语句由 json_group_array 带出的站点引用；结构异常直接抛错暴露。 */
const parseSiteRefs = (raw: string): AccountSiteRef[] => {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some((ref) => !isSiteRef(ref)))
    throw new Error(`Corrupted sites_json value: ${raw}`)
  return parsed
}

/**
 * 站点引用子查询：内层子查询按 json_each 的 key（即 site_ids 的数组下标）
 * 排序，外层再聚合，保证 sites 的顺序与 site_ids 一致，且不使用聚合内
 * ORDER BY 这类较新 SQLite（3.44+）才支持的写法；聚合空输入返回 NULL，
 * 用 COALESCE 归一为 '[]'，编号在 sites 里不存在的元素被 JOIN 过滤掉。
 */
const sitesJsonSelect =
  "(SELECT COALESCE(json_group_array(json_object('id', ordered.id, 'name', ordered.name)), '[]') FROM (SELECT s.id, s.name FROM json_each(a.site_ids) AS je JOIN sites AS s ON s.id = je.value ORDER BY je.key) AS ordered)"

/**
 * site_ids 存在性门槛：任一编号在写入这一刻不存在于 sites 表时整体不成立。
 * 与写语句拼在同一条 SQL 里（INSERT 的 WHERE / UPDATE 的 AND 条件），使存在性
 * 判断与写入原子——先查后写的预检查只是让普通非法输入免于触发写入的快捷
 * 路径，正确性不依赖它；否则并发删除站点会在两步之间留下失效编号（读取时
 * 被 JOIN 过滤成空引用，且 sites 主键无 AUTOINCREMENT，编号可能被新站点
 * 复用后指向不相干站点）。
 */
const sitesExistGate =
  ' NOT EXISTS (SELECT 1 FROM json_each(?) AS je WHERE je.value NOT IN (SELECT id FROM sites))'

const toAccount = (row: AccountRaw): AccountRecord => ({
  id: row.id,
  name: row.name,
  identifier: row.identifier,
  email: row.email,
  tags: parseTags(row.tags),
  site_ids: parseSiteIds(row.site_ids),
  sites: parseSiteRefs(row.sites_json),
  password_location: row.password_location,
  notes: row.notes,
  is_active: row.is_active === 1,
  created_at: row.created_at,
  updated_at: row.updated_at,
})

export function accounts(db: Database) {
  /** 带站点引用的账号行集合：别名保持 accounts，便于筛选条件里的限定列名。 */
  const withSites = `(SELECT a.*, ${sitesJsonSelect} AS sites_json FROM accounts AS a) AS accounts`

  return {
    /**
     * 插入账号并按主键回读带站点引用的完整记录；写入与回读是各自单独的语句。
     * site_ids 的存在性门槛与写入在同一条 INSERT 里：任一编号不存在时 SELECT
     * 不产出行，整条语句一行都不写（RETURNING 也无行），返回 null 由服务层
     * 映射为 400；请求未带 site_ids 时按空数组处理，门槛对空数组恒成立。
     * `inserted` 是本次实际写入的规范化字段与插入编号，供创建日志使用，
     * 不受插入与回读之间并发修改同一行的影响。
     */
    async createWithInserted(
      input: AccountInput,
      now: string,
    ): Promise<{ created: AccountRecord; inserted: Omit<AccountRecord, 'sites'> } | null> {
      const siteIds = input.site_ids ?? []
      const rows = await db.all<{ id: number }>(
        `INSERT INTO accounts (name, identifier, email, tags, site_ids, password_location, notes, is_active, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE${sitesExistGate}
         RETURNING id`,
        [
          input.name,
          input.identifier,
          input.email,
          JSON.stringify(input.tags),
          JSON.stringify(siteIds),
          input.password_location,
          input.notes,
          input.is_active ? 1 : 0,
          now,
          now,
          JSON.stringify(siteIds),
        ],
      )
      if (rows.length === 0) return null
      const id = rows[0].id
      const created = await this.get(id)
      if (!created) throw new Error('Failed to read back created account')
      return {
        created,
        inserted: {
          id,
          name: input.name ?? null,
          identifier: input.identifier,
          email: input.email ?? null,
          tags: input.tags,
          site_ids: siteIds,
          password_location: input.password_location ?? null,
          notes: input.notes ?? null,
          is_active: input.is_active,
          created_at: now,
          updated_at: now,
        },
      }
    },
    /** 插入账号并返回回读的完整记录；存在性门槛不成立时返回 null。 */
    async create(input: AccountInput, now: string): Promise<AccountRecord | null> {
      return (await this.createWithInserted(input, now))?.created ?? null
    },

    /** 按主键查询带站点引用的记录，不存在返回 null。 */
    async get(id: number) {
      const row = (
        await db.all<AccountRaw>(
          `SELECT a.*, ${sitesJsonSelect} AS sites_json FROM accounts AS a WHERE a.id = ?`,
          [id],
        )
      )[0]
      return row ? toAccount(row) : null
    },

    async listPage(filters: AccountListFilters) {
      const conditions: string[] = []
      const parameters: SqlValue[] = []
      if (filters.search) {
        const pattern = `%${escapeLike(asciiLower(filters.search))}%`
        conditions.push(
          "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(identifier) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\')",
        )
        parameters.push(pattern, pattern, pattern, pattern)
      }
      if (filters.tag) {
        conditions.push('EXISTS (SELECT 1 FROM json_each(accounts.tags) AS je WHERE je.value = ?)')
        parameters.push(filters.tag)
      }
      if (filters.site !== undefined) {
        conditions.push(
          'EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = ?)',
        )
        parameters.push(filters.site)
      }
      // 按邮箱精确匹配（不区分大小写）；email 为 NULL 的行比较结果为 NULL，
      // 天然不会命中任何邮箱筛选，两侧 LOWER 与搜索条件同一口径（只折叠 ASCII）。
      if (filters.email) {
        conditions.push('LOWER(email) = LOWER(?)')
        parameters.push(filters.email)
      }
      if (filters.active !== undefined) {
        conditions.push('is_active = ?')
        parameters.push(filters.active ? 1 : 0)
      }
      const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
      const rows = await db.all<AccountPageRow>(
        paginatedSelectSql(withSites, where, 'created_at DESC, id DESC'),
        [...parameters, filters.limit, filters.offset],
      )
      const page = rows.filter((row): row is AccountPageRow & { id: number } => row.id !== null)
      return { accounts: page.map(toAccount), total: rows[0]?.total ?? 0 }
    },

    async tagCounts() {
      return db.all<{ name: string; count: number }>(
        'SELECT je.value AS name, COUNT(*) AS count FROM accounts AS a, json_each(a.tags) AS je GROUP BY je.value ORDER BY je.value',
      )
    },

    /** 至少挂了一个账号的站点及数量；名称列 NOCASE 使英文排序不区分大小写。 */
    async siteCounts() {
      return db.all<{ id: number; name: string; count: number }>(
        `SELECT s.id AS id, s.name AS name, COUNT(*) AS count
         FROM sites AS s
         JOIN accounts AS a ON EXISTS (SELECT 1 FROM json_each(a.site_ids) AS je WHERE je.value = s.id)
         GROUP BY s.id, s.name
         ORDER BY s.name`,
      )
    },

    /**
     * 出现过的绑定邮箱及数量：按 LOWER(email) 分组使大小写不同的同一邮箱算一个，
     * 显示写法取 MIN(email)（字节序最小，通常是大写开头的原始值）；空邮箱不计入。
     * 排序按邮箱升序并加 COLLATE NOCASE 使英文不区分大小写；标签与站点候选
     * 沿用各自查询的默认二进制序，与此处不同。
     */
    async emailCounts() {
      return db.all<{ email: string; count: number }>(
        `SELECT MIN(email) AS email, COUNT(*) AS count
         FROM accounts
         WHERE email IS NOT NULL AND email != ''
         GROUP BY LOWER(email)
         ORDER BY MIN(email) COLLATE NOCASE`,
      )
    },

    /** 传入编号中真实存在的站点 id；写入前用于校验 site_ids 是否全部有效。 */
    async existingSiteIds(siteIds: number[]) {
      const rows = await db.all<{ id: number }>(
        'SELECT id FROM sites WHERE id IN (SELECT value FROM json_each(?))',
        [JSON.stringify(siteIds)],
      )
      return rows.map((row) => row.id)
    },

    /** 按编号读取账号挂的站点编号（只读）；账号不存在返回 null，域名引用校验用。 */
    async getSiteIds(id: number): Promise<number[] | null> {
      const rows = await db.all<{ site_ids: string }>(
        'SELECT site_ids FROM accounts WHERE id = ?',
        [id],
      )
      return rows[0] ? parseSiteIds(rows[0].site_ids) : null
    },

    // 仅更新明确提供的列，避免切换启停时覆盖并发编辑；列名只来自固定白名单。
    // 本次带 site_ids 时把存在性门槛并入同一条 UPDATE 的 WHERE：门槛不成立时
    // 匹配不到行，整条语句一行都不改，返回 null 由服务层区分站点问题与 not_found。
    async update(id: number, input: AccountPatch, now: string): Promise<AccountRecord | null> {
      const assignments = ['updated_at = ?']
      const parameters: SqlValue[] = [now]
      for (const key of [
        'name',
        'identifier',
        'email',
        'tags',
        'site_ids',
        'password_location',
        'notes',
        'is_active',
      ] as const) {
        const value = input[key]
        if (value === undefined) continue
        assignments.push(`${key} = ?`)
        parameters.push(
          Array.isArray(value)
            ? JSON.stringify(value)
            : typeof value === 'boolean'
              ? Number(value)
              : value,
        )
      }
      const gateParameters: SqlValue[] =
        input.site_ids === undefined ? [] : [JSON.stringify(input.site_ids)]
      const rows = await db.all<{ id: number }>(
        `UPDATE accounts SET ${assignments.join(', ')} WHERE id = ?${
          input.site_ids === undefined ? '' : ` AND${sitesExistGate}`
        } RETURNING id`,
        [...parameters, id, ...gateParameters],
      )
      if (rows.length === 0) return null
      const updated = await this.get(id)
      if (!updated) throw new Error('Failed to read back updated account')
      return updated
    },

    async delete(id: number) {
      const rows = await db.all<{ id: number }>('DELETE FROM accounts WHERE id = ? RETURNING id', [
        id,
      ])
      return rows.length > 0
    },

    /**
     * 站点账号名单的预检查读取：名单编号中真实存在的账号（名称、登录账号、
     * 当前站点数、是否已挂目标站点）。服务层据此给出存在性与 ACCOUNT_SITES_MAX
     * 上限的明确 400 文案；正确性不依赖它，由 removeSiteAccounts / addSiteAccounts
     * 的语句门槛兜底。
     */
    async rosterAccounts(rosterJson: string, siteId: number): Promise<RosterAccountRow[]> {
      return db.all<RosterAccountRow>(
        `SELECT id, name, identifier,
                json_array_length(site_ids) AS site_count,
                EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = ?) AS has_site
         FROM accounts
         WHERE id IN (SELECT value FROM json_each(?))`,
        [siteId, rosterJson],
      )
    },

    /**
     * 站点账号名单写入的两步之一（先移除）：名单外、当前挂着该站点的账号，用
     * json_each 重建数组去掉该站点（与迁移 0014 的删除触发器同一写法，剩余编号
     * 保持原顺序；全移空时 json_group_array 返回 '[]'）。单条 UPDATE 原子执行，
     * 不逐个账号发 UPDATE、不使用事务；名单以单个 JSON 数组参数绑定（json_each
     * 展开，参数不随条数增长）。用 RETURNING 取回本语句实际改动的账号编号，
     * 不受 D1 连带计数影响，供服务层记录真实名单变化。
     */
    async removeSiteAccounts(siteId: number, rosterJson: string, now: string): Promise<number[]> {
      const rows = await db.all<{ id: number }>(
        `UPDATE accounts
         SET site_ids = (SELECT json_group_array(je.value) FROM json_each(accounts.site_ids) AS je WHERE je.value <> ?),
             updated_at = ?
         WHERE EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = ?)
           AND id NOT IN (SELECT value FROM json_each(?))
         RETURNING id`,
        [siteId, now, siteId, rosterJson],
      )
      return rows.map((row) => row.id)
    },

    /**
     * 站点账号名单写入的两步之二（后添加）：名单内、尚未挂该站点的账号，用
     * json_insert '$[#]' 追加到末尾（CAST 让存储值不随驱动把 JS 数字绑成 REAL 还是
     * INTEGER 而变化，始终是 JSON 整数）。WHERE 与写入同语句带四道门槛，正确性不
     * 依赖先查后写：编号在名单里（名单外的编号匹配不到行，即账号真实存在）、站点
     * 仍存在（并发删除时一个悬空编号都不写）、站点数小于 ACCOUNT_SITES_MAX（并发
     * 增长时跳过而不是写超限）、尚未挂该站点（重复请求幂等，不产生重复元素）。
     * 用 RETURNING 取回本语句实际改动的账号编号，供服务层记录真实名单变化；
     * 两条语句之间失败（进程中断、驱动出错）会留下「已移除未添加」的中间状态，
     * 名单比预期短；两条语句都按集合条件幂等，重试同一请求即收敛到正确结果。
     * updated_at 只落在被真正改动的账号上。
     */
    async addSiteAccounts(siteId: number, rosterJson: string, now: string): Promise<number[]> {
      const rows = await db.all<{ id: number }>(
        `UPDATE accounts
         SET site_ids = json_insert(accounts.site_ids, '$[#]', CAST(? AS INTEGER)),
             updated_at = ?
         WHERE id IN (SELECT value FROM json_each(?))
           AND EXISTS (SELECT 1 FROM sites WHERE sites.id = ?)
           AND json_array_length(accounts.site_ids) < ?
           AND NOT EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = ?)
         RETURNING id`,
        [siteId, now, rosterJson, siteId, ACCOUNT_SITES_MAX, siteId],
      )
      return rows.map((row) => row.id)
    },

    /** 当前挂着某站点的账号编号（升序返回）；写入后供服务层核对实际名单。 */
    async accountIdsOfSite(siteId: number): Promise<number[]> {
      const rows = await db.all<{ id: number }>(
        `SELECT id FROM accounts
         WHERE EXISTS (SELECT 1 FROM json_each(accounts.site_ids) AS je WHERE je.value = ?)
         ORDER BY id`,
        [siteId],
      )
      return rows.map((row) => row.id)
    },
  }
}
