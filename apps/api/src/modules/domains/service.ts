import { domains, type Database } from '@loom/database/domains'
import {
  domainCreateSchema,
  domainPatchSchema,
  toDomainDto,
  todayUtc,
  type DomainDto,
} from '@loom/contracts/domains'

export interface DomainIssues {
  path: string
  message: string
}

export type DomainServiceError = 'invalid_input' | 'invalid_id' | 'not_found' | 'duplicate_name'

export type DomainServiceResult<T> =
  { ok: true; value: T } | { ok: false; error: DomainServiceError; issues?: DomainIssues[] }

const parseId = (raw: string): number | null => {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

const zodIssues = (error: { issues: readonly { path: PropertyKey[]; message: string }[] }) =>
  error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))

/**
 * 域名业务服务：校验不通过时返回带错误码的结果，不抛出业务异常。
 */
export function createDomainService(db: Database) {
  const repo = domains(db)

  return {
    /** 全量列表，状态按当前 UTC 日期推导；同一响应内状态口径一致。 */
    async list(): Promise<DomainDto[]> {
      const today = todayUtc()
      return (await repo.list()).map((record) => toDomainDto(record, today))
    },

    /** 按 ID 查询；非正整数 ID 视为 invalid_id。 */
    async get(rawId: string): Promise<DomainServiceResult<DomainDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const row = await repo.get(id)
      if (!row) return { ok: false, error: 'not_found' }
      return { ok: true, value: toDomainDto(row) }
    },

    /** 新建域名：先整体校验，再查重，最后写入。 */
    async create(body: unknown): Promise<DomainServiceResult<DomainDto>> {
      const parsed = domainCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (await repo.findByName(parsed.data.name)) return { ok: false, error: 'duplicate_name' }
      const created = await repo.create(parsed.data)
      return { ok: true, value: toDomainDto(created) }
    },

    /** 部分更新：先校验 ID，再校验请求体，最后读取现有记录；未提供字段沿用原值。 */
    async patch(rawId: string, body: unknown): Promise<DomainServiceResult<DomainDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const parsed = domainPatchSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      const existing = await repo.get(id)
      if (!existing) return { ok: false, error: 'not_found' }
      const merged = {
        name: parsed.data.name ?? existing.name,
        expires_on: parsed.data.expires_on ?? existing.expires_on,
        // null 表示清空备注，undefined 表示请求未带该字段而沿用原值，两者不可混淆。
        notes: parsed.data.notes === undefined ? existing.notes : parsed.data.notes,
      }
      if (merged.name !== existing.name) {
        const conflict = await repo.findByName(merged.name)
        if (conflict && conflict.id !== id) return { ok: false, error: 'duplicate_name' }
      }
      await repo.update(id, merged.name, merged.expires_on, merged.notes)
      return { ok: true, value: toDomainDto({ ...existing, ...merged }) }
    },

    /** 删除域名；不存在时返回 not_found。 */
    async remove(rawId: string): Promise<DomainServiceResult<undefined>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.get(id))) return { ok: false, error: 'not_found' }
      await repo.delete(id)
      return { ok: true, value: undefined }
    },
  }
}
