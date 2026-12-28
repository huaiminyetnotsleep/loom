import type {
  DomainAccountRef,
  DomainCurrency,
  DomainListOrder,
  DomainListSort,
  DomainRecordWithRefs,
  DomainSiteRef,
  DomainStatus,
} from '@loom/contracts/domains'
import { literalMatchSql, paginatedSelectSql, parseTags } from './sql.js'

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

/**
 * 域名表行结构，对应迁移 0001/0002/0008/0009/0015-0018/0021-0025 中的 `domains` 表。
 * 四个关联列都是可空外键（注册商、DNS 各一对站点与账号），删除被引用的行时
 * 由 `ON DELETE SET NULL` 自动置空。
 */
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
  registrar_site_id: number | null
  registrar_account_id: number | null
  dns_site_id: number | null
  dns_account_id: number | null
  /** 是否免费；入库为 0/1，在仓储边界转布尔。 */
  is_free: boolean
  /** 购买金额（最小货币单位整数），可为空。 */
  purchase_amount: number | null
  /** 购买币种，可为空。 */
  purchase_currency: DomainCurrency | null
  /** 续费金额（最小货币单位整数），可为空。 */
  renewal_amount: number | null
  /** 续费币种，可为空。 */
  renewal_currency: DomainCurrency | null
}

/** 域名列表查询条件；日期边界由服务层按生效系统时区换算的当地日历日传入。 */
export interface DomainListFilters {
  status?: DomainStatus
  /** 已去除首尾空格的关键词，同时匹配域名与备注。 */
  search?: string
  /** 已按标签规则规范化的标签名，精确匹配（存储值同样规范化）。 */
  tag?: string
  /** 站点编号：注册商或 DNS 是该站点的域名都入选。 */
  site?: number
  sort: DomainListSort
  order: DomainListOrder
  /** 请求快照的系统当地日历日，与状态推导使用同一个值。 */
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

/**
 * 数据库中的原始行：`tags` 列是 JSON 字符串，在仓储边界解析为数组；`is_free`
 * 列是 0/1，在仓储边界转为布尔；四个引用概要是行集合 LEFT JOIN 带出的平铺列
 * （id 列来自 domains，名称列来自 sites/accounts）。
 */
type DomainRaw = Omit<Domain, 'tags' | 'is_free'> & {
  tags: string
  is_free: number
  registrar_site_name: string | null
  registrar_account_name: string | null
  registrar_account_identifier: string | null
  dns_site_name: string | null
  dns_account_name: string | null
  dns_account_identifier: string | null
}

/** 外键列与 JOIN 带出的站点名称必须一致地有或没有；不一致说明引用悬空，直接抛错暴露。 */
const toSiteRef = (id: number | null, name: string | null): DomainSiteRef | null => {
  if (id === null && name === null) return null
  if (id !== null && name !== null) return { id, name }
  throw new Error(`Corrupted domain site reference: id=${id}, name=${name}`)
}

/** 外键列与 JOIN 带出的账号信息必须一致地有或没有；identifier 是必填列，作为存在性基准。 */
const toAccountRef = (
  id: number | null,
  name: string | null,
  identifier: string | null,
): DomainAccountRef | null => {
  if (id === null && name === null && identifier === null) return null
  if (id !== null && identifier !== null) return { id, name, identifier }
  throw new Error(`Corrupted domain account reference: id=${id}, identifier=${identifier}`)
}

/** 原始行转为领域对象：解析 tags JSON、0/1 转布尔、校验引用概要。逐字段映射，避免分页列（total）混入 DTO。 */
const toDomain = (row: DomainRaw): DomainRecordWithRefs => ({
  id: row.id,
  name: row.name,
  expires_on: row.expires_on,
  notes: row.notes,
  tags: parseTags(row.tags),
  registered_on: row.registered_on,
  registrar_site_id: row.registrar_site_id,
  registrar_account_id: row.registrar_account_id,
  dns_site_id: row.dns_site_id,
  dns_account_id: row.dns_account_id,
  is_free: row.is_free === 1,
  purchase_amount: row.purchase_amount,
  purchase_currency: row.purchase_currency,
  renewal_amount: row.renewal_amount,
  renewal_currency: row.renewal_currency,
  registrar_site: toSiteRef(row.registrar_site_id, row.registrar_site_name),
  registrar_account: toAccountRef(
    row.registrar_account_id,
    row.registrar_account_name,
    row.registrar_account_identifier,
  ),
  dns_site: toSiteRef(row.dns_site_id, row.dns_site_name),
  dns_account: toAccountRef(row.dns_account_id, row.dns_account_name, row.dns_account_identifier),
})

/**
 * 带引用概要的域名行集合：LEFT JOIN 带出两组引用的名称与登录账号，别名保持
 * domains，筛选与排序里的裸列名（含 domains.tags 的 json_each 等值匹配）仍然可用，
 * 也不会与 sites.name、accounts.name 重名。单条读取与列表共用同一集合。
 */
const withRefs =
  '(SELECT d.*, rs.name AS registrar_site_name, ra.name AS registrar_account_name, ra.identifier AS registrar_account_identifier, ds.name AS dns_site_name, da.name AS dns_account_name, da.identifier AS dns_account_identifier FROM domains AS d LEFT JOIN sites AS rs ON rs.id = d.registrar_site_id LEFT JOIN accounts AS ra ON ra.id = d.registrar_account_id LEFT JOIN sites AS ds ON ds.id = d.dns_site_id LEFT JOIN accounts AS da ON da.id = d.dns_account_id) AS domains'

/** 域名表仓储。名称唯一性由数据库约束兜底，服务端还会先查后插返回 409。 */
export function domains(db: Database) {
  /** 写入时的十四个字段；关联编号与费用字段由服务层校验搭配/归一规则后传入，外键兜底拒绝悬空编号。 */
  interface DomainWrite {
    name: string
    expires_on: string
    notes: string | null
    tags: string[]
    registered_on: string | null
    registrar_site_id: number | null
    registrar_account_id: number | null
    dns_site_id: number | null
    dns_account_id: number | null
    is_free: boolean
    purchase_amount: number | null
    purchase_currency: DomainCurrency | null
    renewal_amount: number | null
    renewal_currency: DomainCurrency | null
  }
  return {
    /**
     * 插入域名（主键自增，tags 序列化为 JSON，is_free 存 0/1，四个关联编号直写
     * 可空外键列），并回读完整行（带引用概要）返回。引用编号悬空时由数据库外键
     * 拒绝写入并抛错。
     * `inserted` 是本次实际写入的规范化字段与插入编号，供创建日志使用，
     * 不受插入与回读之间并发修改同一行的影响。
     */
    async createWithInserted(
      input: DomainWrite,
    ): Promise<{ created: DomainRecordWithRefs; inserted: Domain }> {
      const { lastRowId } = await db.run(
        'INSERT INTO domains (name, expires_on, notes, tags, registered_on, registrar_site_id, registrar_account_id, dns_site_id, dns_account_id, is_free, purchase_amount, purchase_currency, renewal_amount, renewal_currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          input.name,
          input.expires_on,
          input.notes,
          JSON.stringify(input.tags),
          input.registered_on,
          input.registrar_site_id,
          input.registrar_account_id,
          input.dns_site_id,
          input.dns_account_id,
          input.is_free ? 1 : 0,
          input.purchase_amount,
          input.purchase_currency,
          input.renewal_amount,
          input.renewal_currency,
        ],
      )
      const id = Number(lastRowId)
      const created = await this.get(id)
      if (!created) throw new Error('Failed to read back created domain')
      return { created, inserted: { id, ...input } }
    },
    /** 插入域名并返回带回读引用概要的完整行。 */
    async create(input: DomainWrite) {
      return (await this.createWithInserted(input)).created
    },
    /** 按主键查询（带引用概要），不存在返回 null。 */
    async get(id: number) {
      const row = (await db.all<DomainRaw>(`SELECT * FROM ${withRefs} WHERE id = ?`, [id]))[0]
      return row ? toDomain(row) : null
    },
    /** 按规范化名称查询（带引用概要），用于唯一性预检查。 */
    async findByName(name: string) {
      const row = (await db.all<DomainRaw>(`SELECT * FROM ${withRefs} WHERE name = ?`, [name]))[0]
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
        const match = literalMatchSql(['name', 'notes'], filters.search)
        conditions.push(match.condition)
        parameters.push(...match.parameters)
      }

      // 存储值与筛选值都经过同一套规范化，等值比较即为精确且大小写不敏感的匹配。
      if (filters.tag) {
        conditions.push('EXISTS (SELECT 1 FROM json_each(domains.tags) AS je WHERE je.value = ?)')
        parameters.push(filters.tag)
      }

      // 按站点筛选：注册商或 DNS 是该站点的域名都入选。
      if (filters.site !== undefined) {
        conditions.push('(registrar_site_id = ? OR dns_site_id = ?)')
        parameters.push(filters.site, filters.site)
      }

      const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
      const orderBy = `${SORT_COLUMNS[filters.sort]} ${SORT_DIRECTIONS[filters.order]}, id ASC`

      const rows = await db.all<Omit<DomainRaw, 'id'> & { id: number | null; total: number }>(
        paginatedSelectSql(withRefs, where, orderBy),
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
    /**
     * 至少被一个域名当作注册商或 DNS 的站点及域名数量；同一域名把同一站点同时
     * 用在两组时只算一条（COUNT(DISTINCT)），按站点名称排序（NOCASE，英文不区分大小写）。
     */
    async siteCounts() {
      return db.all<{ id: number; name: string; count: number }>(
        `SELECT s.id AS id, s.name AS name, COUNT(DISTINCT d.id) AS count
         FROM sites AS s
         JOIN domains AS d ON d.registrar_site_id = s.id OR d.dns_site_id = s.id
         GROUP BY s.id, s.name
         ORDER BY s.name`,
      )
    },
    /** 按编号判断站点是否存在；域名关联校验用。 */
    async siteExists(id: number) {
      const rows = await db.all<{ id: number }>('SELECT id FROM sites WHERE id = ?', [id])
      return rows.length > 0
    },
    /** 到期提醒扫描用：全部域名的编号、名称与到期日，按编号升序。 */
    async listExpiryCandidates() {
      return db.all<{ id: number; name: string; expires_on: string }>(
        'SELECT id, name, expires_on FROM domains ORDER BY id ASC',
      )
    },
    /**
     * 整行更新（十四个字段都写入）；调用方负责先合并补全，并回读带引用概要的
     * 完整行返回。行在写入与回读之间被并发删除时返回 null。
     */
    async update(id: number, values: DomainWrite) {
      await db.run(
        'UPDATE domains SET name = ?, expires_on = ?, notes = ?, tags = ?, registered_on = ?, registrar_site_id = ?, registrar_account_id = ?, dns_site_id = ?, dns_account_id = ?, is_free = ?, purchase_amount = ?, purchase_currency = ?, renewal_amount = ?, renewal_currency = ? WHERE id = ?',
        [
          values.name,
          values.expires_on,
          values.notes,
          JSON.stringify(values.tags),
          values.registered_on,
          values.registrar_site_id,
          values.registrar_account_id,
          values.dns_site_id,
          values.dns_account_id,
          values.is_free ? 1 : 0,
          values.purchase_amount,
          values.purchase_currency,
          values.renewal_amount,
          values.renewal_currency,
          id,
        ],
      )
      return this.get(id)
    },
    /** 按主键删除并返回实际删除的行（含当时名称）；不存在时返回 null。 */
    async delete(id: number): Promise<{ id: number; name: string } | null> {
      const rows = await db.all<{ id: number; name: string }>(
        'DELETE FROM domains WHERE id = ? RETURNING id, name',
        [id],
      )
      return rows[0] ?? null
    },
    /**
     * 整批删除：目标条目（id + 名称快照）整体绑定为一个 JSON 数组参数（json_each
     * 展开，绑定参数不随条数增长），删除与快照核对在同一条 DELETE 里完成，
     * SQLite 与 D1 都按单语句原子执行，不依赖事务。两个门槛都是整批级别：目标
     * id 必须全部存在（计数相等），且每条记录的名称必须与快照逐字一致。名称比较
     * 显式声明 COLLATE BINARY：domains.name 列本就没有 NOCASE（迁移 0001 为普通
     * TEXT UNIQUE），默认即逐字节比较，写明排序规则可防止未来改列默认排序后
     * 比较悄悄退化为不区分大小写。任一门槛不成立时整批一行都不删——用 RETURNING
     * 取回实际删除的行（编号与当时名称）来计数与记录目标快照，空数组说明快照过期
     * 或记录已变化，不可能出现只删一部分。
     */
    async deleteBatch(
      itemsJson: string,
      count: number,
    ): Promise<Array<{ id: number; name: string }>> {
      return db.all<{ id: number; name: string }>(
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
           )
         RETURNING id, name`,
        [itemsJson, itemsJson, count, itemsJson],
      )
    },
  }
}
