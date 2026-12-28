import { domains, type Database } from '@loom/database/domains'
import { accounts } from '@loom/database/accounts'
import {
  domainBatchDeleteSchema,
  domainCreateSchema,
  domainListQuerySchema,
  domainPatchSchema,
  EXPIRING_SOON_DAYS,
  toDomainDto,
  type DomainBatchDeleteResultDto,
  type DomainCurrency,
  type DomainDto,
  type DomainListDto,
  type DomainRecord,
  type DomainSitesDto,
  type DomainTagsDto,
} from '@loom/contracts/domains'
import { addLocalDays, localDateAt } from '@loom/contracts/time-zone'
import {
  emptyOperationLogClient,
  type OperationLogClientFields,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import {
  clientFieldsOf,
  createOperationLogService,
  type OperationLogRecordedListener,
} from '../operation-logs/service.js'
import {
  readEffectiveTimeZone,
  type SystemTimeZoneFailureError,
} from '../system-settings/service.js'
import {
  hasDuplicateIds,
  parseId,
  zodIssues,
  type ServiceIssues,
  type ServiceResult,
} from '../shared/service-result.js'

/** 两个字符串数组逐位相等（长度不同直接不等）。 */
const sameStringList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index])

/** 新建域名时实际有值的字段名（按白名单顺序；不记录任何字段值）。 */
const domainCreateChangedFields = (record: DomainRecord): string[] => {
  const fields = ['name', 'expires_on']
  if (record.notes !== null) fields.push('notes')
  if (record.tags.length > 0) fields.push('tags')
  if (record.registered_on !== null) fields.push('registered_on')
  if (record.registrar_site_id !== null) fields.push('registrar_site_id')
  if (record.registrar_account_id !== null) fields.push('registrar_account_id')
  if (record.dns_site_id !== null) fields.push('dns_site_id')
  if (record.dns_account_id !== null) fields.push('dns_account_id')
  if (record.is_free) fields.push('is_free')
  if (record.purchase_amount !== null) fields.push('purchase_amount')
  if (record.purchase_currency !== null) fields.push('purchase_currency')
  if (record.renewal_amount !== null) fields.push('renewal_amount')
  if (record.renewal_currency !== null) fields.push('renewal_currency')
  return fields
}

/**
 * 更新域名时按规范化后的前后实际值比较，返回变更字段名（按白名单顺序）。
 * after 必须是本请求合并并实际写入的规范化快照，而不是写入后的回读整行。
 */
const domainChangedFields = (before: DomainRecord, after: Omit<DomainRecord, 'id'>): string[] => {
  const fields: string[] = []
  if (after.name !== before.name) fields.push('name')
  if (after.expires_on !== before.expires_on) fields.push('expires_on')
  if (after.notes !== before.notes) fields.push('notes')
  if (!sameStringList(after.tags, before.tags)) fields.push('tags')
  if (after.registered_on !== before.registered_on) fields.push('registered_on')
  if (after.registrar_site_id !== before.registrar_site_id) fields.push('registrar_site_id')
  if (after.registrar_account_id !== before.registrar_account_id)
    fields.push('registrar_account_id')
  if (after.dns_site_id !== before.dns_site_id) fields.push('dns_site_id')
  if (after.dns_account_id !== before.dns_account_id) fields.push('dns_account_id')
  if (after.is_free !== before.is_free) fields.push('is_free')
  if (after.purchase_amount !== before.purchase_amount) fields.push('purchase_amount')
  if (after.purchase_currency !== before.purchase_currency) fields.push('purchase_currency')
  if (after.renewal_amount !== before.renewal_amount) fields.push('renewal_amount')
  if (after.renewal_currency !== before.renewal_currency) fields.push('renewal_currency')
  return fields
}

export type DomainServiceError =
  | 'invalid_input'
  | 'invalid_id'
  | 'not_found'
  | 'duplicate_name'
  | 'batch_conflict'
  | SystemTimeZoneFailureError

type SystemTodayResult =
  { ok: true; value: string } | { ok: false; error: SystemTimeZoneFailureError }

/**
 * 读取本请求唯一使用的系统日历日快照：按全局生效时区换算注入时刻的当地纯日期。
 * 时区损坏或读取失败按既有可辨别错误返回，绝不回退 UTC 或浏览器时区。
 */
async function resolveSystemToday(db: Database, now: () => Date): Promise<SystemTodayResult> {
  const zone = await readEffectiveTimeZone(db)
  if (!zone.ok) return zone
  try {
    return { ok: true, value: localDateAt(now(), zone.value) }
  } catch {
    return { ok: false, error: 'system_timezone_unavailable' }
  }
}

export type DomainServiceResult<T> = ServiceResult<T, DomainServiceError>

/** 一组域名关联：站点与账号编号及各自在请求体/记录里的字段名。 */
interface LinkGroup {
  siteId: number | null
  siteField: 'registrar_site_id' | 'dns_site_id'
  accountId: number | null
  accountField: 'registrar_account_id' | 'dns_account_id'
}

/** 搭配规则的固定校验文案；details[].message 与之逐字一致。 */
const LINK_MESSAGES = {
  siteMissing: '所选站点不存在',
  accountMissing: '所选账号不存在',
  siteRequired: '请先选择站点',
  accountNotInSite: '该账号不属于所选站点',
} as const

/** 四个关联编号的写入形状（已按创建/编辑语义归一为 null 或具体编号）。 */
interface DomainLinks {
  registrar_site_id: number | null
  registrar_account_id: number | null
  dns_site_id: number | null
  dns_account_id: number | null
}

/** 费用字段的最终状态（创建默认值或编辑合并后的结果），用于跨字段归一与校验。 */
interface DomainPricing {
  is_free: boolean
  purchase_amount: number | null
  purchase_currency: DomainCurrency | null
  renewal_amount: number | null
  renewal_currency: DomainCurrency | null
}

/** 费用跨字段规则不满足时的结果。 */
type PricingResult = { ok: true; value: DomainPricing } | { ok: false; issues: ServiceIssues[] }

/** 跨字段规则的固定校验文案；details[].message 与之逐字一致。 */
const PRICING_MESSAGES = {
  purchaseCurrencyRequired: '填写购买金额后必须选择币种',
  renewalCurrencyRequired: '填写续费金额后必须选择币种',
} as const

/**
 * 费用跨字段规则，按合并后的最终状态判断（新建与更新同一套）：
 * - 最终为免费：四个金额/币种一律归一成 null（无论请求与原有记录是否带金额）；
 * - 最终为付费：购买、续费各自独立，金额为 null 时币种归一成 null（只给币种
 *   会被丢弃），金额有值时必须同时给出币种，否则返回指向币种字段的明细。
 */
const normalizePricing = (pricing: DomainPricing): PricingResult => {
  if (pricing.is_free) {
    return {
      ok: true,
      value: {
        is_free: true,
        purchase_amount: null,
        purchase_currency: null,
        renewal_amount: null,
        renewal_currency: null,
      },
    }
  }
  const issues: ServiceIssues[] = []
  if (pricing.purchase_amount !== null && pricing.purchase_currency === null)
    issues.push({ path: 'purchase_currency', message: PRICING_MESSAGES.purchaseCurrencyRequired })
  if (pricing.renewal_amount !== null && pricing.renewal_currency === null)
    issues.push({ path: 'renewal_currency', message: PRICING_MESSAGES.renewalCurrencyRequired })
  if (issues.length > 0) return { ok: false, issues }
  return {
    ok: true,
    value: {
      is_free: false,
      purchase_amount: pricing.purchase_amount,
      // 金额为 null 时币种已丢弃；金额有值时币种必有（上面已校验）。
      purchase_currency: pricing.purchase_amount === null ? null : pricing.purchase_currency,
      renewal_amount: pricing.renewal_amount,
      renewal_currency: pricing.renewal_amount === null ? null : pricing.renewal_currency,
    },
  }
}

/**
 * 部分更新的字段合并：undefined 表示请求未带该字段、沿用原值；其余值（含显式
 * null）按新值写入。四个关联编号、金额与币种都适用（is_free 在契约层拒绝 null）。
 */
const mergeOptional = <T>(current: T, incoming: T | undefined): T =>
  incoming === undefined ? current : incoming

/**
 * 域名业务服务：校验不通过时返回带错误码的结果，不抛出业务异常。
 */
export function createDomainService(
  db: Database,
  now: () => Date = () => new Date(),
  onRecorded?: OperationLogRecordedListener,
) {
  const repo = domains(db)
  // 只读账号仓储：按编号读取账号挂的站点编号，供搭配规则的归属判断。
  const accountRepo = accounts(db)
  const operationLog = createOperationLogService(db, { now, onRecorded })

  /**
   * 搭配规则：注册商、DNS 两组各自判断，返回第一处不满足的明细（先注册商后
   * DNS，组内按规则顺序）。填了站点必须存在；填了账号必须存在且先填站点；
   * 站点与账号都填了时，账号须挂了该站点，或一个站点都没挂（视为通用账号）。
   */
  const validateLinkGroups = async (links: DomainLinks): Promise<ServiceIssues[]> => {
    const groups: LinkGroup[] = [
      {
        siteId: links.registrar_site_id,
        siteField: 'registrar_site_id',
        accountId: links.registrar_account_id,
        accountField: 'registrar_account_id',
      },
      {
        siteId: links.dns_site_id,
        siteField: 'dns_site_id',
        accountId: links.dns_account_id,
        accountField: 'dns_account_id',
      },
    ]
    for (const group of groups) {
      if (group.siteId !== null && !(await repo.siteExists(group.siteId)))
        return [{ path: group.siteField, message: LINK_MESSAGES.siteMissing }]
      if (group.accountId !== null) {
        const siteIds = await accountRepo.getSiteIds(group.accountId)
        if (siteIds === null)
          return [{ path: group.accountField, message: LINK_MESSAGES.accountMissing }]
        if (group.siteId === null)
          return [{ path: group.accountField, message: LINK_MESSAGES.siteRequired }]
        if (siteIds.length > 0 && !siteIds.includes(group.siteId))
          return [{ path: group.accountField, message: LINK_MESSAGES.accountNotInSite }]
      }
    }
    return []
  }

  /**
   * 搭配规则预检查通过后执行写入；写入抛错时复查一遍搭配规则，确认是预检查与
   * 写入之间引用被并发删除才按 400 返回，其余错误原样抛出。
   */
  const checkLinksAndWrite = async <T>(
    links: DomainLinks,
    write: () => Promise<DomainServiceResult<T>>,
  ): Promise<DomainServiceResult<T>> => {
    const issues = await validateLinkGroups(links)
    if (issues.length > 0) return { ok: false, error: 'invalid_input', issues }
    try {
      return await write()
    } catch (error) {
      // 预检查与写入之间引用被并发删除：重新核对，确实有引用不在了才按 400 处理。
      const rechecked = await validateLinkGroups(links)
      if (rechecked.length > 0) return { ok: false, error: 'invalid_input', issues: rechecked }
      throw error
    }
  }

  return {
    /**
     * 按查询参数筛选、搜索、排序并分页；状态过滤边界、分页 total 与 DTO 状态
     * 共用同一请求快照的系统日历日与 EXPIRING_SOON_DAYS 边界。
     */
    async list(query: Record<string, string>): Promise<DomainServiceResult<DomainListDto>> {
      const parsed = domainListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }

      const todayResult = await resolveSystemToday(db, now)
      if (!todayResult.ok) return todayResult
      const today = todayResult.value
      const { status, q, tag, site, sort, order, page, pageSize } = parsed.data
      const { domains: rows, total } = await repo.listPage({
        status,
        search: q,
        tag,
        site,
        sort,
        order,
        today,
        expiringCutoff: addLocalDays(today, EXPIRING_SOON_DAYS),
        offset: (page - 1) * pageSize,
        limit: pageSize,
      })

      return {
        ok: true,
        value: {
          domains: rows.map((record) => toDomainDto(record, today)),
          total,
          page,
          pageSize,
          today,
        },
      }
    },

    /** 按 ID 查询；非正整数 ID 视为 invalid_id。 */
    async get(rawId: string): Promise<DomainServiceResult<DomainDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const row = await repo.get(id)
      if (!row) return { ok: false, error: 'not_found' }
      const today = await resolveSystemToday(db, now)
      if (!today.ok) return today
      return { ok: true, value: toDomainDto(row, today.value) }
    },

    /**
     * 新建域名：先整体校验，再按默认值合并费用字段并核对跨字段规则，接着查重、
     * 核对两组关联的搭配规则，最后写入；未提供 tags 时按空列表保存，未提供或为
     * null 的关联都存 null，is_free 缺省为 false。
     */
    async create(
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<DomainServiceResult<DomainDto>> {
      const parsed = domainCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const pricing = normalizePricing({
        is_free: parsed.data.is_free ?? false,
        purchase_amount: parsed.data.purchase_amount ?? null,
        purchase_currency: parsed.data.purchase_currency ?? null,
        renewal_amount: parsed.data.renewal_amount ?? null,
        renewal_currency: parsed.data.renewal_currency ?? null,
      })
      if (!pricing.ok) return { ok: false, error: 'invalid_input', issues: pricing.issues }
      if (await repo.findByName(parsed.data.name)) return { ok: false, error: 'duplicate_name' }
      const values = {
        ...parsed.data,
        tags: parsed.data.tags ?? [],
        registered_on: parsed.data.registered_on ?? null,
        registrar_site_id: parsed.data.registrar_site_id ?? null,
        registrar_account_id: parsed.data.registrar_account_id ?? null,
        dns_site_id: parsed.data.dns_site_id ?? null,
        dns_account_id: parsed.data.dns_account_id ?? null,
        ...pricing.value,
      }
      const result = await checkLinksAndWrite(values, async () => {
        const today = await resolveSystemToday(db, now)
        if (!today.ok) return today
        const written = await repo.createWithInserted(values)
        return {
          ok: true,
          value: { row: written.created, inserted: written.inserted, today: today.value },
        }
      })
      if (!result.ok) return result
      const created = toDomainDto(result.value.row, result.value.today)
      // 创建日志只取本次实际插入的规范化数据与插入编号，不从插入后的整行回读推断；
      // 另一请求在插入与回读之间改名或改备注不得算到本次创建。
      const inserted = result.value.inserted
      await operationLog.record({
        module: 'domains',
        action: 'create',
        result: 'success',
        object_id: inserted.id,
        object_name: inserted.name,
        changed_fields: domainCreateChangedFields(inserted),
        ...clientFieldsOf(client),
      })
      return { ok: true, value: created }
    },

    /**
     * 部分更新：先校验 ID，再校验请求体，最后读取现有记录；未提供字段沿用原值，
     * 关联编号与金额/币种以 undefined 区分「未提供」（沿用原值）与显式 null（清空）。
     * 合并后先按最终状态归一/校验费用跨字段规则，再核对唯一性与两组关联的搭配
     * 规则，最后整行写入。
     */
    async patch(
      rawId: string,
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<DomainServiceResult<DomainDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = domainPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const existing = await repo.get(id)
      if (!existing) return { ok: false, error: 'not_found' }
      const pricing = normalizePricing({
        is_free: mergeOptional(existing.is_free, parsed.data.is_free),
        purchase_amount: mergeOptional(existing.purchase_amount, parsed.data.purchase_amount),
        purchase_currency: mergeOptional(existing.purchase_currency, parsed.data.purchase_currency),
        renewal_amount: mergeOptional(existing.renewal_amount, parsed.data.renewal_amount),
        renewal_currency: mergeOptional(existing.renewal_currency, parsed.data.renewal_currency),
      })
      if (!pricing.ok) return { ok: false, error: 'invalid_input', issues: pricing.issues }
      const merged = {
        name: parsed.data.name ?? existing.name,
        expires_on: parsed.data.expires_on ?? existing.expires_on,
        // null 表示清空备注，undefined 表示请求未带该字段而沿用原值，两者不可混淆。
        notes: mergeOptional(existing.notes, parsed.data.notes),
        // 以 undefined 区分「未提供」与「显式清空」（tags: []）。
        tags: mergeOptional(existing.tags, parsed.data.tags),
        // registered_on 与备注同一约定：undefined 不改，null 清空。
        registered_on: mergeOptional(existing.registered_on, parsed.data.registered_on),
        // 四个关联编号与备注同一约定：undefined 不改，null 清空（外键列可空）。
        registrar_site_id: mergeOptional(existing.registrar_site_id, parsed.data.registrar_site_id),
        registrar_account_id: mergeOptional(
          existing.registrar_account_id,
          parsed.data.registrar_account_id,
        ),
        dns_site_id: mergeOptional(existing.dns_site_id, parsed.data.dns_site_id),
        dns_account_id: mergeOptional(existing.dns_account_id, parsed.data.dns_account_id),
        // 费用五个字段按合并后的最终状态归一与校验（上面已算好）。
        ...pricing.value,
      }
      if (merged.name !== existing.name) {
        const conflict = await repo.findByName(merged.name)
        if (conflict && conflict.id !== id) return { ok: false, error: 'duplicate_name' }
      }
      const result = await checkLinksAndWrite(merged, async () => {
        const today = await resolveSystemToday(db, now)
        if (!today.ok) return today
        const row = await repo.update(id, merged)
        if (row === null) return { ok: false, error: 'not_found' }
        return { ok: true, value: { row, today: today.value } }
      })
      if (!result.ok) return result
      const updated = toDomainDto(result.value.row, result.value.today)
      // 日志只归因本请求实际写入的规范化快照（existing → merged），不使用更新后
      // 回读整行：另一请求在 UPDATE 与回读之间修改的字段或名称不得算到本请求。
      const changedFields = domainChangedFields(existing, merged)
      if (changedFields.length > 0) {
        await operationLog.record({
          module: 'domains',
          action: 'update',
          result: 'success',
          object_id: id,
          object_name: merged.name,
          changed_fields: changedFields,
          ...clientFieldsOf(client),
        })
      }
      return { ok: true, value: updated }
    },

    /** 删除域名；不存在时返回 not_found。 */
    async remove(
      rawId: string,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<DomainServiceResult<undefined>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const existing = await repo.get(id)
      if (!existing) return { ok: false, error: 'not_found' }
      const deleted = await repo.delete(id)
      if (deleted !== null) {
        await operationLog.record({
          module: 'domains',
          action: 'delete',
          result: 'success',
          object_id: deleted.id,
          object_name: deleted.name,
          ...clientFieldsOf(client),
        })
      }
      return { ok: true, value: undefined }
    },

    /**
     * 批量删除：请求体携带每条目标的 id 与发起时的名称快照。删除与快照核对在
     * 同一条 DELETE 里完成（整批原子，无部分删除）：任何一条记录已不存在或名称
     * 已变化时整批不删并返回 batch_conflict，客户端刷新后重新选择。只接受逐条
     * 快照，不接受「全部匹配」之类的条件式删除。快照整批绑定为一个 JSON 字符串
     * 参数；最坏载荷约 0.29 MB（1,000 条 × 每条 ≤ 287 字节：`{"id":` + 至多 16
     * 位整数 + `,"name":"` + 至多 253 个单字节 ASCII 域名字符 + `"}` + 逗号），
     * 明显低于 D1 单字符串 2 MB 上限，与站点不同、无需字节兜底（站点网址上限
     * 2,000 字符，最坏载荷可能超限）。
     */
    async batchDelete(
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<DomainServiceResult<DomainBatchDeleteResultDto>> {
      const parsed = domainBatchDeleteSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { domainIds } = parsed.data
      if (hasDuplicateIds(domainIds.map((item) => item.id)))
        return {
          ok: false,
          error: 'invalid_input',
          issues: [{ path: 'domainIds', message: '删除列表中不能出现重复的域名' }],
        }
      const itemsJson = JSON.stringify(domainIds)
      const deleted = await repo.deleteBatch(itemsJson, domainIds.length)
      if (deleted.length !== domainIds.length) return { ok: false, error: 'batch_conflict' }
      const deletedNameById = new Map(deleted.map((row) => [row.id, row.name]))
      const targets: OperationLogTarget[] = []
      for (const item of domainIds) {
        const name = deletedNameById.get(item.id)
        if (name === undefined) break
        targets.push({ type: 'domain', id: item.id, name })
      }
      if (targets.length === domainIds.length) {
        await operationLog.record({
          module: 'domains',
          action: 'batch_delete',
          result: 'success',
          targets,
          ...clientFieldsOf(client),
        })
      }
      return { ok: true, value: { deletedCount: deleted.length } }
    },

    /** 全部标签及使用数量；按名称排序，供筛选界面展示。 */
    async listTags(): Promise<DomainServiceResult<DomainTagsDto>> {
      return { ok: true, value: { tags: await repo.tagCounts() } }
    },

    /** 至少被一个域名当作注册商或 DNS 的站点及数量；按站点名称排序。 */
    async listSites(): Promise<DomainServiceResult<DomainSitesDto>> {
      return { ok: true, value: { sites: await repo.siteCounts() } }
    },
  }
}
