import { useReducer } from 'react'
import { listSites, siteListQueryKey } from '@/api'
import { useListQuery } from '@/components/shared/use-list-query'
import { siteListReducer, initialSiteListState, toSiteListParams } from './site-list-query'
import type { SiteActiveFilter } from './site-list-query'

/**
 * 站点列表的查询条件与请求：防抖搜索、参数、查询与页码回落由
 * `useListQuery` 统一处理，这里只提供站点自己的 reducer 与条件 setter。
 */
export function useSiteList() {
  const [state, dispatch] = useReducer(siteListReducer, initialSiteListState)
  const { searchInput, setSearchInput, query } = useListQuery({
    state,
    dispatch,
    toParams: toSiteListParams,
    queryKey: siteListQueryKey,
    fetcher: listSites,
  })

  return {
    state,
    searchInput,
    setSearchInput,
    setCategory: (category: string | null) => dispatch({ type: 'category', category }),
    setActive: (active: SiteActiveFilter) => dispatch({ type: 'active', active }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    setPageSize: (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    clearFilters: () => {
      setSearchInput('')
      dispatch({ type: 'resetFilters' })
    },
    query,
  }
}
