import type { DomainListOrder, DomainListSort, DomainStatus } from '@loom/contracts/domains'
import type { DomainListParams } from '@/api'
import { clampPage } from '@/components/shared/clamp-page'
import { LIST_PAGE_SIZE_OPTIONS, withPageSize } from '@/components/shared/list-pagination'

/** 列表每页条数的默认值，与服务端默认值一致；不持久化，每次进入页面用它。 */
export const DOMAINS_DEFAULT_PAGE_SIZE = 20

/** 每页条数的可选项。 */
export const DOMAINS_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS

/** 状态筛选值：`all` 表示不筛选。 */
export type DomainStatusFilter = DomainStatus | 'all'

/** 域名列表的查询条件；页码与每页条数独立于筛选条件管理。 */
export interface DomainListState {
  q: string
  status: DomainStatusFilter
  tag: string | null
  /** 按站点筛选（注册商或 DNS）；null 表示不筛选，存站点编号。 */
  site: number | null
  sort: DomainListSort
  order: DomainListOrder
  page: number
  pageSize: number
}

export const initialDomainListState: DomainListState = {
  q: '',
  status: 'all',
  tag: null,
  site: null,
  sort: 'id',
  order: 'asc',
  page: 1,
  pageSize: DOMAINS_DEFAULT_PAGE_SIZE,
}

export type DomainListAction =
  | { type: 'search'; q: string }
  | { type: 'status'; status: DomainStatusFilter }
  | { type: 'tag'; tag: string | null }
  | { type: 'site'; site: number | null }
  | { type: 'sort'; sort: DomainListSort; order: DomainListOrder }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'resetFilters' }
  | { type: 'clampPage'; total: number; pageSize: number }

/** 查询条件变化（搜索、状态、排序）回到第 1 页；仅翻页时保留其他条件。 */
export function domainListReducer(
  state: DomainListState,
  action: DomainListAction,
): DomainListState {
  switch (action.type) {
    case 'search': {
      const q = action.q.trim()
      return q === state.q ? state : { ...state, q, page: 1 }
    }
    case 'status':
      return action.status === state.status ? state : { ...state, status: action.status, page: 1 }
    case 'tag':
      return action.tag === state.tag ? state : { ...state, tag: action.tag, page: 1 }
    case 'site':
      return action.site === state.site ? state : { ...state, site: action.site, page: 1 }
    case 'sort':
      return action.sort === state.sort && action.order === state.order
        ? state
        : { ...state, sort: action.sort, order: action.order, page: 1 }
    case 'page': {
      const page = Math.max(1, action.page)
      return page === state.page ? state : { ...state, page }
    }
    case 'pageSize':
      return withPageSize(state, action.pageSize)
    case 'resetFilters':
      return { ...state, q: '', status: 'all', tag: null, site: null, page: 1 }
    case 'clampPage': {
      const page = clampPage(state.page, action.total, action.pageSize)
      return page === state.page ? state : { ...state, page }
    }
  }
}

/** 是否存在搜索、状态、标签或站点筛选；排序不算筛选，用于区分两类空状态。 */
export function hasActiveFilters(state: DomainListState): boolean {
  return state.q !== '' || state.status !== 'all' || state.tag !== null || state.site !== null
}

/** 把查询条件转换为请求参数；空筛选值不发送。 */
export function toDomainListParams(state: DomainListState): DomainListParams {
  return {
    q: state.q || undefined,
    status: state.status === 'all' ? undefined : state.status,
    tag: state.tag ?? undefined,
    site: state.site ?? undefined,
    sort: state.sort,
    order: state.order,
    page: state.page,
    pageSize: state.pageSize,
  }
}
