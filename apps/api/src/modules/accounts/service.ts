import {
  accountCreateSchema,
  accountListQuerySchema,
  accountPatchSchema,
  type AccountEmailsDto,
  type AccountListDto,
  type AccountRecord,
  type AccountSitesDto,
  type AccountTagsDto,
} from '@loom/contracts/accounts'
import { accounts } from '@loom/database/accounts'
import type { Database } from '@loom/database/domains'
import { zodIssues, type ServiceIssues, type ServiceResult } from '../shared/service-result.js'

export type AccountServiceError = 'invalid_input' | 'invalid_id' | 'not_found'
type AccountResult<T> = ServiceResult<T, AccountServiceError>

/** site_ids 里有库里不存在的站点编号时的固定校验明细。 */
const SITES_NOT_FOUND: ServiceIssues = { path: 'site_ids', message: '所选站点不存在' }

/** 账号 id 比共享 parseId 更严：仅接受十进制数字串，且必须落在安全整数范围内。 */
const parseAccountId = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function createAccountService(db: Database, now: () => Date = () => new Date()) {
  const repo = accounts(db)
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

    async create(body: unknown): Promise<AccountResult<AccountRecord>> {
      const parsed = accountCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (!(await ensureSitesExist(parsed.data.site_ids)))
        return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      // 写入语句自带存在性门槛：预检查通过后站点又被并发删除时，写入一行都
      // 不生效，这里按同一明细返回 400，不留下失效编号。
      const created = await repo.create(parsed.data, now().toISOString())
      return created
        ? { ok: true, value: created }
        : { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
    },

    async patch(rawId: string, body: unknown): Promise<AccountResult<AccountRecord>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = accountPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (parsed.data.site_ids && !(await ensureSitesExist(parsed.data.site_ids)))
        return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      const updated = await repo.update(id, parsed.data, now().toISOString())
      if (updated) return { ok: true, value: updated }
      // 更新未生效且本次带 site_ids：先回读账号区分是站点在预检查后又被并发
      // 删除（写入门槛拦下，返回同一明细的 400）还是账号本身不存在。
      if (parsed.data.site_ids !== undefined) {
        const existing = await repo.get(id)
        if (existing) return { ok: false, error: 'invalid_input', issues: [SITES_NOT_FOUND] }
      }
      return { ok: false, error: 'not_found' }
    },

    async remove(rawId: string): Promise<AccountResult<undefined>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.delete(id))) return { ok: false, error: 'not_found' }
      return { ok: true, value: undefined }
    },
  }
}
