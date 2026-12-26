import {
  accountCreateSchema,
  accountListQuerySchema,
  accountPatchSchema,
  type AccountEmailsDto,
  type AccountListDto,
  type AccountPatch,
  type AccountRecord,
  type AccountSitesDto,
  type AccountTagsDto,
} from '@loom/contracts/accounts'
import { accounts } from '@loom/database/accounts'
import type { Database } from '@loom/database/domains'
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
import { zodIssues, type ServiceIssues, type ServiceResult } from '../shared/service-result.js'

export type AccountServiceError = 'invalid_input' | 'invalid_id' | 'not_found'
type AccountResult<T> = ServiceResult<T, AccountServiceError>

/** 两个数组逐位相等（长度不同直接不等）。 */
const sameIdList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

/** 新建账号时实际有值的字段名（按白名单顺序；不记录任何字段值）。 */
const accountCreateChangedFields = (
  record: Pick<
    AccountRecord,
    | 'name'
    | 'identifier'
    | 'email'
    | 'tags'
    | 'site_ids'
    | 'password_location'
    | 'notes'
    | 'is_active'
  >,
): string[] => {
  const fields: string[] = []
  if (record.name !== null) fields.push('name')
  fields.push('identifier')
  if (record.email !== null) fields.push('email')
  if (record.tags.length > 0) fields.push('tags')
  if (record.site_ids.length > 0) fields.push('site_ids')
  if (record.password_location !== null) fields.push('password_location')
  if (record.notes !== null) fields.push('notes')
  if (!record.is_active) fields.push('is_active')
  return fields
}

/**
 * 更新账号时只比较本请求实际写入的规范化字段（undefined 表示未提供，null 表示
 * 显式清空），返回变更字段名（按白名单顺序）；不从更新后回读的整行推断变化。
 */
const accountChangedFields = (before: AccountRecord, input: AccountPatch): string[] => {
  const fields: string[] = []
  if (input.name !== undefined && input.name !== before.name) fields.push('name')
  if (input.identifier !== undefined && input.identifier !== before.identifier)
    fields.push('identifier')
  if (input.email !== undefined && input.email !== before.email) fields.push('email')
  if (input.tags !== undefined && !sameIdList(input.tags, before.tags)) fields.push('tags')
  if (input.site_ids !== undefined && !sameIdList(input.site_ids, before.site_ids))
    fields.push('site_ids')
  if (input.password_location !== undefined && input.password_location !== before.password_location)
    fields.push('password_location')
  if (input.notes !== undefined && input.notes !== before.notes) fields.push('notes')
  if (input.is_active !== undefined && input.is_active !== before.is_active)
    fields.push('is_active')
  return fields
}

/** 本请求写入的 site_ids 相对更新前实际移除 / 新增的站点编号目标（先移除后新增，各升序）。 */
const accountSiteLinkTargets = (
  before: readonly number[],
  after: readonly number[],
): OperationLogTarget[] => {
  const removed = before.filter((siteId) => !after.includes(siteId)).sort((a, b) => a - b)
  const added = after.filter((siteId) => !before.includes(siteId)).sort((a, b) => a - b)
  return [
    ...removed.map((siteId): OperationLogTarget => ({
      type: 'site',
      id: siteId,
      change: 'removed',
    })),
    ...added.map((siteId): OperationLogTarget => ({ type: 'site', id: siteId, change: 'added' })),
  ]
}

/**
 * 更新前状态读取失败（或缺失）但业务写入成功、无法判断实际差异时的固定脱敏告警；
 * 不包含账号编号、请求内容、原始异常或任何敏感值。此时不写入事件，也不重复告警。
 */
export const OPERATION_LOG_ACCOUNT_DIFF_UNAVAILABLE_WARNING =
  'operation_log 账号更新前状态读取失败，变更未记录'

const warnAccountDiffUnavailable = () => {
  try {
    console.warn(OPERATION_LOG_ACCOUNT_DIFF_UNAVAILABLE_WARNING)
  } catch {
    // 告警输出本身失败也不能影响已成功的业务结果
  }
}

/** site_ids 里有库里不存在的站点编号时的固定校验明细。 */
const SITES_NOT_FOUND: ServiceIssues = { path: 'site_ids', message: '所选站点不存在' }

/** 账号 id 比共享 parseId 更严：仅接受十进制数字串，且必须落在安全整数范围内。 */
const parseAccountId = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function createAccountService(
  db: Database,
  now: () => Date = () => new Date(),
  onRecorded?: OperationLogRecordedListener,
) {
  const repo = accounts(db)
  const operationLog = createOperationLogService(db, { now, onRecorded })
  /** site_ids 已规范化去重：存在的编号数与总数相等即全部有效；空数组直接通过。 */
  const ensureSitesExist = async (siteIds: number[]) => {
    if (siteIds.length === 0) return true
    const existing = await repo.existingSiteIds(siteIds)
    return existing.length === siteIds.length
  }

  return {
    async list(query: Record<string, string>): Promise<AccountResult<AccountListDto>> {
      const parsed = accountListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { q, tag, site, email, active, page, pageSize } = parsed.data
      const result = await repo.listPage({
        search: q,
        tag,
        site,
        email,
        active,
        offset: (page - 1) * pageSize,
        limit: pageSize,
      })
      return { ok: true, value: { ...result, page, pageSize } }
    },

    async listTags(): Promise<AccountResult<AccountTagsDto>> {
      return { ok: true, value: { tags: await repo.tagCounts() } }
    },

    /** 至少挂了一个账号的站点及数量；按站点名称排序。 */
    async listSites(): Promise<AccountResult<AccountSitesDto>> {
      return { ok: true, value: { sites: await repo.siteCounts() } }
    },

    /** 出现过的绑定邮箱及账号数量；按邮箱排序（不区分大小写）。 */
    async listEmails(): Promise<AccountResult<AccountEmailsDto>> {
      return { ok: true, value: { emails: await repo.emailCounts() } }
    },

    async create(
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<AccountResult<AccountRecord>> {
      const parsed = accountCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (!(await ensureSitesExist(parsed.data.site_ids)))
        return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      // 写入语句自带存在性门槛：预检查通过后站点又被并发删除时，写入一行都
      // 不生效，这里按同一明细返回 400，不留下失效编号。
      const stored = await repo.createWithInserted(parsed.data, now().toISOString())
      if (!stored) return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      const { created, inserted } = stored
      // 创建日志只取本次实际插入的规范化数据与插入编号，不从插入后的整行回读推断；
      // 账号事件只记编号，不记名称。
      await operationLog.record({
        module: 'accounts',
        action: 'create',
        result: 'success',
        object_id: inserted.id,
        changed_fields: accountCreateChangedFields(inserted),
        ...clientFieldsOf(client),
      })
      return { ok: true, value: created }
    },

    async patch(
      rawId: string,
      body: unknown,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<AccountResult<AccountRecord>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = accountPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (parsed.data.site_ids && !(await ensureSitesExist(parsed.data.site_ids)))
        return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      // 读取更新前状态只用于计算本请求实际写入的字段差异；读取失败不影响业务写入与结果。
      let existing: AccountRecord | null
      try {
        existing = await repo.get(id)
      } catch {
        existing = null
      }
      const updated = await repo.update(id, parsed.data, now().toISOString())
      if (updated) {
        if (existing) {
          const changedFields = accountChangedFields(existing, parsed.data)
          if (changedFields.length > 0) {
            const onlyToggle = changedFields.length === 1 && changedFields[0] === 'is_active'
            const targets =
              parsed.data.site_ids !== undefined && changedFields.includes('site_ids')
                ? accountSiteLinkTargets(existing.site_ids, parsed.data.site_ids)
                : []
            await operationLog.record({
              module: 'accounts',
              action: onlyToggle ? 'toggle_active' : 'update',
              result: 'success',
              object_id: updated.id,
              changed_fields: onlyToggle
                ? [
                    'is_active',
                    parsed.data.is_active
                      ? OPERATION_LOG_TOGGLE_DIRECTIONS[0]
                      : OPERATION_LOG_TOGGLE_DIRECTIONS[1],
                  ]
                : changedFields,
              ...(targets.length > 0 ? { targets } : {}),
              ...clientFieldsOf(client),
            })
          }
        } else {
          // 写入已成功却拿不到更新前状态：不伪造变更、不写事件，只输出一条固定告警。
          warnAccountDiffUnavailable()
        }
        return { ok: true, value: updated }
      }
      // 更新未生效且本次带 site_ids：先回读账号区分是站点在预检查后又被并发
      // 删除（写入门槛拦下，返回同一明细的 400）还是账号本身不存在。
      if (parsed.data.site_ids !== undefined) {
        const current = await repo.get(id)
        if (current) return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      }
      return { ok: false, error: 'not_found' }
    },

    async remove(
      rawId: string,
      client: OperationLogClientFields = emptyOperationLogClient(),
    ): Promise<AccountResult<undefined>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.delete(id))) return { ok: false, error: 'not_found' }
      await operationLog.record({
        module: 'accounts',
        action: 'delete',
        result: 'success',
        object_id: id,
        ...clientFieldsOf(client),
      })
      return { ok: true, value: undefined }
    },
  }
}
