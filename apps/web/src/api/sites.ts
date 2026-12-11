import { request } from './client'
import type { SiteCategoriesDto, SiteDto, SiteListDto } from '@loom/contracts/sites'

export type SiteRow = SiteDto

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
  const search = new URLSearchParams()
  if (params.q?.trim()) search.set('q', params.q.trim())
  if (params.category?.trim()) search.set('category', params.category.trim())
  if (params.active !== undefined) search.set('active', String(params.active))
  if (params.page !== undefined) search.set('page', String(params.page))
  if (params.pageSize !== undefined) search.set('pageSize', String(params.pageSize))
  return search
}

export const listSites = (params: SiteListParams = {}) => {
  const search = buildSiteListSearchParams(params).toString()
  return request<SiteListDto>(search ? `/api/sites?${search}` : '/api/sites')
}
