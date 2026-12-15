import type { Database } from '@loom/database/domains'
import { sites } from '@loom/database/sites'
import {
  siteCreateSchema,
  siteFavoriteOrderSchema,
  siteListQuerySchema,
  sitePatchSchema,
  type SiteCategoriesDto,
  type SiteFavoritesDto,
  type SiteListDto,
  type SiteRecord,
} from '@loom/contracts/sites'
import { parseId, zodIssues, type ServiceResult } from '../shared/service-result.js'

export type SiteServiceError =
  'invalid_input' | 'invalid_id' | 'not_found' | 'duplicate_name' | 'favorite_conflict'

export type SiteServiceResult<T> = ServiceResult<T, SiteServiceError>

/** 两个顺序逐位相等（长度不同直接不等）。 */
const sameIds = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

/** 数组内出现重复 id。 */
const hasDuplicateIds = (ids: readonly number[]) => new Set(ids).size !== ids.length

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
