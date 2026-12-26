import type { Database } from '@loom/database/domains'
import { accounts } from '@loom/database/accounts'
import { sites } from '@loom/database/sites'
import { ACCOUNT_SITES_MAX } from '@loom/contracts/accounts'
import {
  siteAccountsSetSchema,
  siteBatchDeleteSchema,
  siteCreateSchema,
  siteFavoriteOrderSchema,
  siteListQuerySchema,
  sitePatchSchema,
  type SiteAccountsDto,
  type SiteBatchDeleteResultDto,
  type SiteCategoriesDto,
  type SiteFavoritesDto,
  type SiteListDto,
  type SiteRecord,
} from '@loom/contracts/sites'
import {
  emptyOperationLogClient,
  OPERATION_LOG_TOGGLE_DIRECTIONS,
  type OperationLogClientFields,
  type OperationLogTarget,
} from '@loom/contracts/operation-logs'
import {
  clientFieldsOf,
  createOperationLogService,
  type OperationLogRecordedListener,
} from '../operation-logs/service.js'
import {
  hasDuplicateIds,
  parseId,
  zodIssues,
  type ServiceIssues,
  type ServiceResult,
} from '../shared/service-result.js'

/** 新建站点时实际有值的字段名（按白名单顺序；不记录任何字段值）。 */
const siteCreateChangedFields = (record: SiteRecord): string[] => {
  const fields = ['name', 'url']
  if (record.category !== null) fields.push('category')
  if (record.icon_url !== null) fields.push('icon_url')
  if (record.notes !== null) fields.push('notes')
  if (!record.is_active) fields.push('is_active')
  return fields
}

/** 更新站点时按规范化后的前后实际值比较，返回变更字段名（按白名单顺序）。 */
const siteChangedFields = (before: SiteRecord, after: SiteRecord): string[] => {
  const fields: string[] = []
  if (after.name !== before.name) fields.push('name')
  if (after.url !== before.url) fields.push('url')
  if (after.category !== before.category) fields.push('category')
  if (after.icon_url !== before.icon_url) fields.push('icon_url')
  if (after.notes !== before.notes) fields.push('notes')
  if (after.is_active !== before.is_active) fields.push('is_active')
  return fields
}

/** 站点账号名单的实际增减目标：先列已移除（编号升序），再列已添加（编号升序）。 */
const accountChangeTargets = (removed: readonly number[], added: readonly number[]) => {
  const sortedRemoved = [...removed].sort((a, b) => a - b)
  const sortedAdded = [...added].sort((a, b) => a - b)
  const targets: OperationLogTarget[] = [
    ...sortedRemoved.map((id): OperationLogTarget => ({ type: 'account', id, change: 'removed' })),
    ...sortedAdded.map((id): OperationLogTarget => ({ type: 'account', id, change: 'added' })),
  ]
  return targets
}

export type SiteServiceError =
  | 'invalid_input'
  | 'invalid_id'
  | 'not_found'
  | 'duplicate_name'
  | 'favorite_conflict'
  | 'batch_conflict'
  | 'batch_too_large'

/**
 * 批量删除整份快照绑定后的 JSON 载荷字节上限（保守值，较官方上限留 5% 余量）。
 * deleteBatch 把全部目标绑定为单个 JSON 字符串参数，超过 Cloudflare D1
 * 「Maximum string, BLOB or table row size = 2,000,000 bytes」时整条语句在线上
 * 直接失败，而本地 SQLite 与 Miniflare 都测不出来，必须在绑定前拦截。
 * 来源：https://developers.cloudflare.com/d1/platform/limits/
 */
export const SITE_BATCH_DELETE_MAX_JSON_BYTES = 1_900_000

export type SiteServiceResult<T> = ServiceResult<T, SiteServiceError>

/** 两个顺序逐位相等（长度不同直接不等）。 */
const sameIds = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

/** a 是否恰好是 b 的重新排列（同集合、无增删）。整数排序后逐位比较。 */
const isPermutationOf = (a: readonly number[], b: readonly number[]) => {
  if (a.length !== b.length) return false
  const left = [...a].sort((x, y) => x - y)
  const right = [...b].sort((x, y) => x - y)
  return left.every((id, index) => id === right[index])
}

/**
 * 站点业务服务：校验不通过时返回带错误码的结果，不抛出业务异常。
 */
export function createSiteService(
  db: Database,
  now: () => Date = () => new Date(),
  onRecorded?: OperationLogRecordedListener,
) {
  const repo = sites(db)
  const accountRepo = accounts(db)
  const operationLog = createOperationLogService(db, { now, onRecorded })

  return {
    /** 按查询参数筛选、搜索并分页；`total` 为筛选后总数，每页默认 20 条。 */
    async list(query: Record<string, string>): Promise<SiteServiceResult<SiteListDto>> {
      const parsed = siteListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }

      const { q, category, active, page, pageSize } = parsed.data
      const { sites: rows, total } = await repo.listPage({
        search: q,
        category,
        active,
        offset: (page - 1) * pageSize,
        limit: pageSize,
      })
      return { ok: true, value: { sites: rows, total, page, pageSize } }
    },

    /** 新建站点：先整体校验，再按名称查重（NOCASE），最后写入；新建一律启用。 */
    async create(
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<SiteServiceResult<SiteRecord>> {
      const parsed = siteCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (await repo.findByName(parsed.data.name)) return { ok: false, error: 'duplicate_name' }
      const { created, inserted } = await repo.createWithInserted(parsed.data)
      // 创建日志只取本次实际插入的规范化数据与插入编号，不从插入后的整行回读推断。
      await operationLog.record({
        module: 'sites',
        action: 'create',
        result: 'success',
        object_id: inserted.id,
        object_name: inserted.name,
        changed_fields: siteCreateChangedFields(inserted),
        ...clientFieldsOf(client),
      })
      return { ok: true, value: created }
    },

    /**
     * 部分更新：先校验 ID，再校验请求体，最后读取现有记录。
     * 某字段未带（undefined）沿用原值，带 null 清空；名称变了才查重。
     * 仅实际只改启用状态时记为 toggle_active，其余实际变更记为一次 update。
     */
    async patch(
      rawId: string,
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<SiteServiceResult<SiteRecord>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = sitePatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const existing = await repo.get(id)
      if (!existing) return { ok: false, error: 'not_found' }
      const merged = {
        name: parsed.data.name ?? existing.name,
        // null 表示清空网址之外的可空字段，undefined 表示请求未带该字段而沿用原值。
        url: parsed.data.url ?? existing.url,
        category: parsed.data.category === undefined ? existing.category : parsed.data.category,
        icon_url: parsed.data.icon_url === undefined ? existing.icon_url : parsed.data.icon_url,
        notes: parsed.data.notes === undefined ? existing.notes : parsed.data.notes,
        is_active: parsed.data.is_active ?? existing.is_active,
      }
      if (merged.name !== existing.name) {
        const conflict = await repo.findByName(merged.name)
        if (conflict && conflict.id !== id) return { ok: false, error: 'duplicate_name' }
      }
      const updated = await repo.update(id, merged)
      const result: SiteRecord = { id, ...merged }
      if (updated) {
        const changedFields = siteChangedFields(existing, result)
        if (changedFields.length > 0) {
          const onlyToggle = changedFields.length === 1 && changedFields[0] === 'is_active'
          await operationLog.record({
            module: 'sites',
            action: onlyToggle ? 'toggle_active' : 'update',
            result: 'success',
            object_id: id,
            object_name: result.name,
            changed_fields: onlyToggle
              ? [
                  'is_active',
                  result.is_active
                    ? OPERATION_LOG_TOGGLE_DIRECTIONS[0]
                    : OPERATION_LOG_TOGGLE_DIRECTIONS[1],
                ]
              : changedFields,
            ...clientFieldsOf(client),
          })
        }
      }
      return { ok: true, value: result }
    },

    /** 删除站点；不存在时返回 not_found。 */
    async remove(
      rawId: string,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<SiteServiceResult<undefined>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.get(id))) return { ok: false, error: 'not_found' }
      const deleted = await repo.delete(id)
      if (deleted !== null) {
        await operationLog.record({
          module: 'sites',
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
     * 批量删除：请求体携带每条目标的 id 与发起时的名称、网址快照。删除与快照
     * 核对在同一条 DELETE 里完成（整批原子，无部分删除）：任何一条记录已不存在
     * 或身份字段已变化时整批不删并返回 batch_conflict，客户端刷新后重新选择。
     * 只接受逐条快照，不接受「全部匹配」之类的条件式删除。
     * 快照整批绑定为一个 JSON 字符串参数，绑定前按 UTF-8 字节数做保守校验，
     * 超过 D1 单字符串上限（见 SITE_BATCH_DELETE_MAX_JSON_BYTES）时整批不执行，
     * 返回 batch_too_large——线上 D1 会因超限失败，本地数据库复现不了。
     */
    async batchDelete(
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<SiteServiceResult<SiteBatchDeleteResultDto>> {
      const parsed = siteBatchDeleteSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { siteIds } = parsed.data
      if (hasDuplicateIds(siteIds.map((item) => item.id)))
        return {
          ok: false,
          error: 'invalid_input',
          issues: [{ path: 'siteIds', message: '删除列表中不能出现重复的站点' }],
        }
      const itemsJson = JSON.stringify(siteIds)
      if (new TextEncoder().encode(itemsJson).length > SITE_BATCH_DELETE_MAX_JSON_BYTES)
        return { ok: false, error: 'batch_too_large' }
      const deleted = await repo.deleteBatch(itemsJson, siteIds.length)
      if (deleted.length !== siteIds.length) return { ok: false, error: 'batch_conflict' }
      const deletedNameById = new Map(deleted.map((row) => [row.id, row.name]))
      const targets: OperationLogTarget[] = []
      for (const item of siteIds) {
        const name = deletedNameById.get(item.id)
        if (name === undefined) break
        targets.push({ type: 'site', id: item.id, name })
      }
      if (targets.length === siteIds.length) {
        await operationLog.record({
          module: 'sites',
          action: 'batch_delete',
          result: 'success',
          targets,
          ...clientFieldsOf(client),
        })
      }
      return { ok: true, value: { deletedCount: deleted.length } }
    },

    /**
     * 设置站点账号名单（PUT /api/sites/:id/accounts）：整份名单一次请求设置。
     * 名单内的账号挂上该站点，名单外、当前挂着该站点的账号去掉该站点；账号的
     * 其它站点与别的站点的名单不受影响，重复请求幂等（名单已一致时不写入）。
     * 校验顺序：ID → 请求体 → 站点存在（404）→ 名单中的账号都存在、且不会因
     * 本次添加超过 ACCOUNT_SITES_MAX（400，超限明细指名账号）。预检查只给出
     * 明确文案，正确性由写入语句的门槛与写入后的回读核对兜底：写入后回读实际
     * 名单，与预期不一致（并发改动账号、站点被并发删除）返回 400，不留下
     * 半套名单的 200 响应。
     */
    async setAccounts(
      rawId: string,
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<SiteServiceResult<SiteAccountsDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = siteAccountsSetSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { account_ids: accountIds } = parsed.data
      const site = await repo.get(id)
      if (!site) return { ok: false, error: 'not_found' }

      const rosterJson = JSON.stringify(accountIds)
      const roster = await accountRepo.rosterAccounts(rosterJson, id)
      const issues: ServiceIssues[] = []
      if (roster.length !== accountIds.length) {
        issues.push({ path: 'account_ids', message: '所选账号不存在' })
      }
      for (const account of roster) {
        if (!account.has_site && account.site_count >= ACCOUNT_SITES_MAX) {
          issues.push({
            path: 'account_ids',
            message: `账号「${account.name ?? account.identifier}」已关联 ${ACCOUNT_SITES_MAX} 个站点，无法再添加`,
          })
        }
      }
      if (issues.length > 0) return { ok: false, error: 'invalid_input', issues }

      const recordSetAccounts = async (
        result: 'success' | 'partial',
        removed: readonly number[],
        added: readonly number[],
        reasonCode?: 'partial_completion' | 'internal_error',
      ) => {
        try {
          const targets = accountChangeTargets(removed, added)
          if (targets.length === 0) return
          await operationLog.record({
            module: 'sites',
            action: 'set_accounts',
            result,
            ...(reasonCode === undefined ? {} : { reason_code: reasonCode }),
            object_id: site.id,
            object_name: site.name,
            targets,
            ...clientFieldsOf(client),
          })
        } catch {
          // 记录日志时的任何意外都不得改变或掩盖业务结果与业务异常。
        }
      }

      const stamp = now().toISOString()
      let removed: number[] = []
      let added: number[] = []
      try {
        removed = await accountRepo.removeSiteAccounts(id, rosterJson, stamp)
        added = await accountRepo.addSiteAccounts(id, rosterJson, stamp)
      } catch (error) {
        await recordSetAccounts('partial', removed, added, 'internal_error')
        throw error
      }
      let actual: number[]
      try {
        actual = await accountRepo.accountIdsOfSite(id)
      } catch (error) {
        await recordSetAccounts('partial', removed, added, 'internal_error')
        throw error
      }
      const actualSorted = [...actual].sort((a, b) => a - b)
      const expectedSorted = [...accountIds].sort((a, b) => a - b)
      if (!sameIds(actualSorted, expectedSorted)) {
        await recordSetAccounts('partial', removed, added, 'partial_completion')
        return {
          ok: false,
          error: 'invalid_input',
          issues: [{ path: 'account_ids', message: '部分账号未能按名单设置，请重试' }],
        }
      }
      await recordSetAccounts('success', removed, added)
      return { ok: true, value: { accountIds } }
    },

    /** 非空分类及数量；按名称排序，供筛选界面展示。 */
    async listCategories(): Promise<SiteServiceResult<SiteCategoriesDto>> {
      return { ok: true, value: { categories: await repo.categoryCounts() } }
    },

    /** 常用站点列表：按加入顺序稳定排序的站点 id。 */
    async listFavorites(): Promise<SiteServiceResult<SiteFavoritesDto>> {
      return { ok: true, value: { siteIds: await repo.listFavoriteIds() } }
    },

    /**
     * 加入常用：先校验 ID 并确认站点存在，再按现有最大位置 +1 追加。
     * 已是常用时不改变原顺序（幂等成功）；新建/编辑/启停不经过这里，不会意外改动收藏。
     */
    async addFavorite(rawId: string): Promise<SiteServiceResult<SiteFavoritesDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.get(id))) return { ok: false, error: 'not_found' }
      await repo.addFavorite(id)
      return { ok: true, value: { siteIds: await repo.listFavoriteIds() } }
    },

    /** 取消常用：不存在返回 not_found；本来就不是常用时同样成功（幂等）。 */
    async removeFavorite(rawId: string): Promise<SiteServiceResult<SiteFavoritesDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.get(id))) return { ok: false, error: 'not_found' }
      await repo.removeFavorite(id)
      return { ok: true, value: { siteIds: await repo.listFavoriteIds() } }
    },

    /**
     * 常用站点整批重排：目标顺序必须是预期原顺序的重排（结构问题返回 400），
     * 预期原顺序与服务端当前顺序不一致说明请求过期或已有并发变化（返回 409），
     * 借此也无法增删收藏。目标顺序与当前顺序相同时直接成功（幂等，不写库）；
     * 写入由仓储的单语句门槛保证原子——门槛未成立的写入行数为 0，同样按 409 处理，
     * 已写入的数据不可能只更新一部分。
     */
    async reorderFavorites(body: unknown): Promise<SiteServiceResult<SiteFavoritesDto>> {
      const parsed = siteFavoriteOrderSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { siteIds, expectedSiteIds } = parsed.data
      if (hasDuplicateIds(siteIds) || hasDuplicateIds(expectedSiteIds))
        return {
          ok: false,
          error: 'invalid_input',
          issues: [{ path: 'siteIds', message: '顺序中不能出现重复的站点' }],
        }
      if (!isPermutationOf(siteIds, expectedSiteIds))
        return {
          ok: false,
          error: 'invalid_input',
          issues: [{ path: 'siteIds', message: '目标顺序必须是预期原顺序的重新排列' }],
        }

      const current = await repo.listFavoriteIds()
      // 重复提交同一目标：顺序已是最新时视为成功，不产生写请求。
      if (sameIds(current, siteIds)) return { ok: true, value: { siteIds } }
      if (!sameIds(current, expectedSiteIds)) return { ok: false, error: 'favorite_conflict' }
      const changes = await repo.reorderFavorites(
        JSON.stringify(expectedSiteIds),
        JSON.stringify(siteIds),
      )
      if (changes !== siteIds.length) return { ok: false, error: 'favorite_conflict' }
      return { ok: true, value: { siteIds } }
    },
  }
}
