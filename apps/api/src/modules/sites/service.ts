import type { Database } from '@loom/database/domains'
import { sites } from '@loom/database/sites'
import {
  siteCreateSchema,
  siteListQuerySchema,
  sitePatchSchema,
  type SiteCategoriesDto,
  type SiteListDto,
  type SiteRecord,
} from '@loom/contracts/sites'

export interface SiteIssues {
  path: string
  message: string
}

export type SiteServiceError = 'invalid_input' | 'invalid_id' | 'not_found' | 'duplicate_name'

export type SiteServiceResult<T> =
  { ok: true; value: T } | { ok: false; error: SiteServiceError; issues?: SiteIssues[] }

const parseId = (raw: string): number | null => {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

const zodIssues = (error: { issues: readonly { path: PropertyKey[]; message: string }[] }) =>
  error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))

/**
 * 站点业务服务：校验不通过时返回带错误码的结果，不抛出业务异常。
 */
export function createSiteService(db: Database) {
  const repo = sites(db)

  return {
    /** 按查询参数筛选、搜索并分页；`total` 为筛选后总数，每页默认 50 条。 */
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
    async create(body: unknown): Promise<SiteServiceResult<SiteRecord>> {
      const parsed = siteCreateSchema.safeParse(body)
      if (!parsed.success)
        return { ok: false, error: 'invalid_input', issues: zodIssues(parsed.error) }
      if (await repo.findByName(parsed.data.name)) return { ok: false, error: 'duplicate_name' }
      const created = await repo.create(parsed.data)
      return { ok: true, value: created }
    },

    /**
     * 部分更新：先校验 ID，再校验请求体，最后读取现有记录。
     * 某字段未带（undefined）沿用原值，带 null 清空；名称变了才查重。
     */
    async patch(rawId: string, body: unknown): Promise<SiteServiceResult<SiteRecord>> {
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
      await repo.update(id, merged)
      return { ok: true, value: { id, ...merged } }
    },

    /** 删除站点；不存在时返回 not_found。 */
    async remove(rawId: string): Promise<SiteServiceResult<undefined>> {
      const id = parseId(rawId)
      if (id === null) return { ok: false, error: 'invalid_id' }
      if (!(await repo.get(id))) return { ok: false, error: 'not_found' }
      await repo.delete(id)
      return { ok: true, value: undefined }
    },

    /** 非空分类及数量；按名称排序，供筛选界面展示。 */
    async listCategories(): Promise<SiteServiceResult<SiteCategoriesDto>> {
      return { ok: true, value: { categories: await repo.categoryCounts() } }
    },
  }
}
