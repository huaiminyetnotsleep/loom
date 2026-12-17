import { request, type RequestOptions } from './client'
import { buildSearchParams } from './query'
import type {
  SiteAccountsDto,
  SiteAccountsSetInput,
  SiteBatchDeleteInput,
  SiteBatchDeleteResultDto,
  SiteCategoriesDto,
  SiteDto,
  SiteFavoritesDto,
  SiteInput,
  SiteListItemDto,
  SiteListDto,
} from '@loom/contracts/sites'

export type SiteRow = SiteDto

/** 站点列表行：列表接口返回的记录，在站点信息之上带实时统计的账号数量（不入库）。 */
export type SiteListRow = SiteListItemDto

/** 批量删除的单条目标：id 加发起删除时的名称、网址快照。 */
export type SiteBatchDeleteItem = SiteBatchDeleteInput['siteIds'][number]

export type CreateSiteInput = SiteInput

/**
 * 修改站点的请求体：字段可选（缺省表示不改）；`category`、`icon_url`、`notes`
 * 可以传 null 表示清空；`is_active` 用于切换启用状态。
 */
export interface UpdateSiteInput {
  name?: string
  url?: string
  category?: string | null
  icon_url?: string | null
  notes?: string | null
  is_active?: boolean
}

/** 列表查询参数；未提供或为空的字段不会写入 URL。 */
export interface SiteListParams {
  q?: string
  category?: string
  active?: boolean
  page?: number
  pageSize?: number
}

export type SiteCategory = SiteCategoriesDto['categories'][number]

export const siteCategoriesQueryKey = ['site-categories'] as const

export const listSiteCategories = () => request<SiteCategoriesDto>('/api/site-categories')

/** 站点列表的 React Query 缓存键前缀；增删改后用该前缀失效所有参数组合。 */
export const sitesQueryKey = ['sites'] as const

/** 带参数的列表查询键；参数对象会被 React Query 稳定序列化。 */
export const siteListQueryKey = (params: SiteListParams) => [...sitesQueryKey, params] as const

/** 构造列表查询串：跳过空值，搜索词与分类去首尾空格，启用筛选写成字符串布尔值。 */
export function buildSiteListSearchParams(params: SiteListParams): URLSearchParams {
  return buildSearchParams({
    q: params.q,
    category: params.category,
    active: params.active,
    page: params.page,
    pageSize: params.pageSize,
  })
}

/** 列出站点；options 可透传取消信号等 RequestInit 选项，不影响既有调用方。 */
export const listSites = (params: SiteListParams = {}, options?: RequestOptions) => {
  const search = buildSiteListSearchParams(params).toString()
  return request<SiteListDto>(search ? `/api/sites?${search}` : '/api/sites', options)
}

export const createSite = (input: CreateSiteInput) =>
  request<SiteRow>('/api/sites', { method: 'POST', body: JSON.stringify(input) })

export const updateSite = (id: number, input: UpdateSiteInput) =>
  request<SiteRow>(`/api/sites/${id}`, { method: 'PATCH', body: JSON.stringify(input) })

export const removeSite = (id: number) => request<void>(`/api/sites/${id}`, { method: 'DELETE' })

/**
 * 设置站点账号名单：整份名单一次请求设置（幂等），服务端返回去重保序后的名单。
 * 名单中的账号挂上该站点，名单外、当前挂着的账号去掉该站点。
 */
export const setSiteAccounts = (id: number, input: SiteAccountsSetInput) =>
  request<SiteAccountsDto>(`/api/sites/${id}/accounts`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })

/**
 * 整批删除站点：一次请求携带每条目标的 id 与名称、网址快照，服务端核对通过后
 * 整批原子删除；任何一条已不存在或身份字段已变化时整批不删并返回 409
 * （batch_conflict），由调用方引导刷新后重新选择。
 */
export const batchDeleteSites = (items: SiteBatchDeleteItem[]) =>
  request<SiteBatchDeleteResultDto>('/api/sites/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ siteIds: items }),
  })

export type SiteFavorites = SiteFavoritesDto

/** 常用站点的独立缓存键：星标变更只改写该键，不重新拉取站点列表分页。 */
export const siteFavoritesQueryKey = ['site-favorites'] as const

/** 列出常用站点：按加入顺序稳定排序的站点 id。 */
export const listSiteFavorites = () => request<SiteFavorites>('/api/site-favorites')

/** 加入常用；服务端返回更新后的完整 id 列表。调用方不直接写缓存，以失效重取的最新结果为准。 */
export const addSiteFavorite = (id: number) =>
  request<SiteFavorites>(`/api/sites/${id}/favorite`, { method: 'PUT' })

/** 取消常用；服务端返回更新后的完整 id 列表。调用方不直接写缓存，以失效重取的最新结果为准。 */
export const removeSiteFavorite = (id: number) =>
  request<SiteFavorites>(`/api/sites/${id}/favorite`, { method: 'DELETE' })

/**
 * 整批重排常用站点：`expectedSiteIds` 为发起时的完整原顺序（并发保护），
 * `siteIds` 为完整目标顺序；顺序过期返回 409（favorite_conflict）。
 * 服务端返回更新后的 id 列表，调用方不直接写缓存，以失效重取的最新结果为准。
 */
export const reorderSiteFavorites = (expectedSiteIds: number[], siteIds: number[]) =>
  request<SiteFavorites>('/api/site-favorites/order', {
    method: 'PUT',
    body: JSON.stringify({ expectedSiteIds, siteIds }),
  })
