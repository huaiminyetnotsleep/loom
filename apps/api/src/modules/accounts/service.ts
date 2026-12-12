import {
  accountCreateSchema,
  accountListQuerySchema,
  accountPatchSchema,
  type AccountListDto,
  type AccountRecord,
  type AccountTagsDto,
} from '@loom/contracts/accounts'
import { accounts } from '@loom/database/accounts'
import type { Database } from '@loom/database/domains'
import { zodIssues, type ServiceResult } from '../shared/service-result.js'

export type AccountServiceError = 'invalid_input' | 'invalid_id' | 'not_found'
type AccountResult<T> = ServiceResult<T, AccountServiceError>

/** 账号 id 比共享 parseId 更严：仅接受十进制数字串，且必须落在安全整数范围内。 */
const parseAccountId = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function createAccountService(db: Database, now: () => Date = () => new Date()) {
  const repo = accounts(db)
  return {
    async list(query: Record<string, string>): Promise<AccountResult<AccountListDto>> {
      const parsed = accountListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const { q, tag, active, page, pageSize } = parsed.data
      const result = await repo.listPage({
        search: q,
        tag,
        active,
        offset: (page - 1) * pageSize,
        limit: pageSize,
      })
      return { ok: true, value: { ...result, page, pageSize } }
    },

    async listTags(): Promise<AccountResult<AccountTagsDto>> {
      return { ok: true, value: { tags: await repo.tagCounts() } }
    },

    async create(body: unknown): Promise<AccountResult<AccountRecord>> {
      const parsed = accountCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      return { ok: true, value: await repo.create(parsed.data, now().toISOString()) }
    },

    async patch(rawId: string, body: unknown): Promise<AccountResult<AccountRecord>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = accountPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const updated = await repo.update(id, parsed.data, now().toISOString())
      return updated ? { ok: true, value: updated } : { ok: false, error: 'not_found' }
    },

    async remove(rawId: string): Promise<AccountResult<undefined>> {
      const id = parseAccountId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.delete(id))) return { ok: false, error: 'not_found' }
      return { ok: true, value: undefined }
    },
  }
}
