import { domains, type Database } from '@loom/database/domains'
import {
  addDays,
  domainCreateSchema,
  domainListQuerySchema,
  domainPatchSchema,
  EXPIRING_SOON_DAYS,
  toDomainDto,
  todayUtc,
  type DomainDto,
  type DomainListDto,
  type DomainTagsDto,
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
    /**
     * 按查询参数筛选、搜索、排序并分页；状态过滤与状态推导共用同一个
     * UTC 日期和 EXPIRING_SOON_DAYS 边界。分页读取 total 为筛选后总数。
     */
    async list(query: Record<string, string>): Promise<DomainServiceResult<DomainListDto>> {
      const parsed = domainListQuerySchema.safeParse(query)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }

      const { status, q, tag, sort, order, page, pageSize } = parsed.data
      const today = todayUtc()
      const { domains: rows, total } = await repo.listPage({
        status,
        search: q,
        tag,
        sort,
        order,
        today,
        expiringCutoff: addDays(today, EXPIRING_SOON_DAYS),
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
        },
      }
    },

    /** 按 ID 查询；非正整数 ID 视为 invalid_id。 */
    async get(rawId: string): Promise<DomainServiceResult<DomainDto>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      const row = await repo.get(id)
      if (!row) return { ok: false, error: 'not_found' }
      return { ok: true, value: toDomainDto(row) }
    },

    /** 新建域名：先整体校验，再查重，最后写入；未提供 tags 时按空列表保存。 */
    async create(body: unknown): Promise<DomainServiceResult<DomainDto>> {
      const parsed = domainCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (await repo.findByName(parsed.data.name)) return { ok: false, error: 'duplicate_name' }
      const created = await repo.create({
        ...parsed.data,
        tags: parsed.data.tags ?? [],
        registered_on: parsed.data.registered_on ?? null,
      })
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
        // 同样以 undefined 区分「未提供」与「显式清空」（tags: []）。
        tags: parsed.data.tags === undefined ? existing.tags : parsed.data.tags,
        // registered_on 与备注同一约定：undefined 不改，null 清空。
        registered_on:
          parsed.data.registered_on === undefined
            ? existing.registered_on
            : parsed.data.registered_on,
      }
      if (merged.name !== existing.name) {
        const conflict = await repo.findByName(merged.name)
        if (conflict && conflict.id !== id) return { ok: false, error: 'duplicate_name' }
      }
      await repo.update(id, merged)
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

    /** 全部标签及使用数量；按名称排序，供筛选界面展示。 */
    async listTags(): Promise<DomainServiceResult<DomainTagsDto>> {
      return { ok: true, value: { tags: await repo.tagCounts() } }
    },
  }
}
