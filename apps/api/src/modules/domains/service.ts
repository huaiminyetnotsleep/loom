import { domains, type Database } from '@loom/database/domains'
import {
  addDays,
  domainBatchDeleteSchema,
  domainCreateSchema,
  domainListQuerySchema,
  domainPatchSchema,
  EXPIRING_SOON_DAYS,
  toDomainDto,
  todayUtc,
  type DomainBatchDeleteResultDto,
  type DomainDto,
  type DomainListDto,
  type DomainTagsDto,
} from '@loom/contracts/domains'
import {
  hasDuplicateIds,
  parseId,
  zodIssues,
  type ServiceResult,
} from '../shared/service-result.js'

export type DomainServiceError =
  'invalid_input' | 'invalid_id' | 'not_found' | 'duplicate_name' | 'batch_conflict'

export type DomainServiceResult<T> = ServiceResult<T, DomainServiceError>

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
    async batchDelete(body: unknown): Promise<DomainServiceResult<DomainBatchDeleteResultDto>> {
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
      if (deleted !== domainIds.length) return { ok: false, error: 'batch_conflict' }
      return { ok: true, value: { deletedCount: deleted } }
    },

    /** 全部标签及使用数量；按名称排序，供筛选界面展示。 */
    async listTags(): Promise<DomainServiceResult<DomainTagsDto>> {
      return { ok: true, value: { tags: await repo.tagCounts() } }
    },
  }
}
