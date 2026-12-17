import type { AccountListParams } from '@/api'
import { clampPage } from '@/components/shared/clamp-page'
import { LIST_PAGE_SIZE_OPTIONS, withPageSize } from '@/components/shared/list-pagination'

/** 列表每页条数的默认值，与服务端默认值一致；不持久化，每次进入页面用它。 */
export const ACCOUNTS_DEFAULT_PAGE_SIZE = 20

/** 每页条数的可选项。 */
export const ACCOUNTS_PAGE_SIZE_OPTIONS = LIST_PAGE_SIZE_OPTIONS

/** 启用筛选值：`all` 表示不筛选。 */
export type AccountActiveFilter = 'all' | 'active' | 'inactive'

/** 账号列表的查询条件；页码与每页条数独立于筛选条件管理。 */
export interface AccountListState {
  q: string
  tag: string | null
  /** 按站点筛选的站点编号；null 表示不筛选。 */
  site: number | null
  /** 按邮箱筛选的邮箱（统一小写存储）；null 表示不筛选。 */
  email: string | null
  active: AccountActiveFilter
  page: number
  pageSize: number
}

export const initialAccountListState: AccountListState = {
  q: '',
  tag: null,
  site: null,
  email: null,
  active: 'all',
  page: 1,
  pageSize: ACCOUNTS_DEFAULT_PAGE_SIZE,
}

export type AccountListAction =
  | { type: 'search'; q: string }
  | { type: 'tag'; tag: string | null }
  | { type: 'site'; site: number | null }
  | { type: 'email'; email: string | null }
  | { type: 'active'; active: AccountActiveFilter }
  | { type: 'page'; page: number }
  | { type: 'pageSize'; pageSize: number }
  | { type: 'resetFilters' }
  | { type: 'clampPage'; total: number; pageSize: number }

/** 查询条件变化（搜索、标签、状态）回到第 1 页；仅翻页时保留其他条件。 */
export function accountListReducer(
  state: AccountListState,
  action: AccountListAction,
): AccountListState {
  switch (action.type) {
    case 'search': {
      const q = action.q.trim()
      return q === state.q ? state : { ...state, q, page: 1 }
    }
    case 'tag':
      return action.tag === state.tag ? state : { ...state, tag: action.tag, page: 1 }
    case 'site':
      return action.site === state.site ? state : { ...state, site: action.site, page: 1 }
    case 'email': {
      // 统一小写存储：邮箱筛选在服务端按不区分大小写比较，候选的取值也是小写，
      // 表格/卡片里点击邮箱（原始大小写）与下拉选择（小写取值）走同一形态。
      const email = action.email?.toLowerCase() ?? null
      return email === state.email ? state : { ...state, email, page: 1 }
    }
    case 'active':
      return action.active === state.active ? state : { ...state, active: action.active, page: 1 }
    case 'page': {
      const page = Math.max(1, action.page)
      return page === state.page ? state : { ...state, page }
    }
    case 'pageSize':
      return withPageSize(state, action.pageSize)
    case 'resetFilters':
      return { ...state, q: '', tag: null, site: null, email: null, active: 'all', page: 1 }
    case 'clampPage': {
      const page = clampPage(state.page, action.total, action.pageSize)
      return page === state.page ? state : { ...state, page }
    }
  }
}

/** 是否存在搜索、标签、站点、邮箱或状态筛选；用于区分两类空状态。 */
export function hasActiveFilters(state: AccountListState): boolean {
  return (
    state.q !== '' ||
    state.tag !== null ||
    state.site !== null ||
    state.email !== null ||
    state.active !== 'all'
  )
}

/** 把查询条件转换为请求参数；空筛选值不发送。 */
export function toAccountListParams(state: AccountListState): AccountListParams {
  return {
    q: state.q || undefined,
    tag: state.tag ?? undefined,
    site: state.site ?? undefined,
    email: state.email ?? undefined,
    active: state.active === 'all' ? undefined : state.active === 'active',
    page: state.page,
    pageSize: state.pageSize,
  }
}
