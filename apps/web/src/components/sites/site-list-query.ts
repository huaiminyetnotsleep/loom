import type { SiteListParams } from '@/api'
import { clampPage } from '@/components/shared/clamp-page'
import { LIST_PAGE_SIZE_OPTIONS, withPageSize } from '@/components/shared/list-pagination'

/** 列表每页条数的默认值，与服务端默认值一致；不持久化，每次进入页面用它。 */
export const SITES_DEFAULT_PAGE_SIZE = 20

/** 每页条数的可选项。 */
export const SITES_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS

/** 启用筛选值：`all` 表示不筛选。 */
export type SiteActiveFilter = 'all' | 'active' | 'inactive'

/** 站点列表的查询条件；页码与每页条数独立于筛选条件管理。 */
export interface SiteListState {
  q: string
  category: string | null
  active: SiteActiveFilter
  page: number
  pageSize: number
}

export const initialSiteListState: SiteListState = {
  q: '',
  category: null,
  active: 'all',
  page: 1,
  pageSize: SITES_DEFAULT_PAGE_SIZE,
}

export type SiteListAction =
  | { type: 'search'; q: string }
  | { type: 'category'; category: string | null }
  | { type: 'active'; active: SiteActiveFilter }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'resetFilters' }
  | { type: 'clampPage'; total: number; pageSize: number }

/** 查询条件变化（搜索、分类、状态）回到第 1 页；仅翻页时保留其他条件。 */
export function siteListReducer(state: SiteListState, action: SiteListAction): SiteListState {
  switch (action.type) {
    case 'search': {
      const q = action.q.trim()
      return q === state.q ? state : { ...state, q, page: 1 }
    }
    case 'category':
      return action.category === state.category
        ? state
        : { ...state, category: action.category, page: 1 }
    case 'active':
      return action.active === state.active ? state : { ...state, active: action.active, page: 1 }
    case 'page': {
      const page = Math.max(1, action.page)
      return page === state.page ? state : { ...state, page }
    }
    case 'pageSize':
      return withPageSize(state, action.pageSize)
    case 'resetFilters':
      return { ...state, q: '', category: null, active: 'all', page: 1 }
    case 'clampPage': {
      const page = clampPage(state.page, action.total, action.pageSize)
      return page === state.page ? state : { ...state, page }
    }
  }
}

/** 是否存在搜索、分类或状态筛选；用于区分两类空状态。 */
export function hasActiveFilters(state: SiteListState): boolean {
  return state.q !== '' || state.category !== null || state.active !== 'all'
}

/** 卡片视图整表加载使用的筛选部分：不含分页，同一筛选下的全部页面共用一个缓存键。 */
export interface SiteListFilters {
  q?: string
  category?: string
  active?: boolean
}

/** 把查询条件转换为筛选部分；空筛选值不发送。 */
export function toSiteListFilters(
  state: Pick<SiteListState, 'q' | 'category' | 'active'>,
): SiteListFilters {
  return {
    q: state.q || undefined,
    category: state.category ?? undefined,
    active: state.active === 'all' ? undefined : state.active === 'active',
  }
}

/** 把查询条件转换为请求参数；空筛选值不发送。 */
export function toSiteListParams(state: SiteListState): SiteListParams {
  return { ...toSiteListFilters(state), page: state.page, pageSize: state.pageSize }
}
