import { useReducer } from 'react'
import { listSites, siteListQueryKey } from '@/api'
import { useListQuery } from '@/components/shared/use-list-query'
import { siteListReducer, initialSiteListState, toSiteListParams } from './site-list-query'
import type { SiteActiveFilter } from './site-list-query'

/**
 * 站点列表的查询条件与请求：防抖搜索、参数、查询与页码回落由
 * `useListQuery` 统一处理，这里只提供站点自己的 reducer 与条件 setter。
 * `enabled` 透传给查询：卡片视图不使用服务端分页时暂停本请求，避免重复拉取。
 */
export function useSiteList({ enabled = true }: { enabled?: boolean } = {}) {
  const [state, dispatch] = useReducer(siteListReducer, initialSiteListState)
  const { searchInput, setSearchInput, setSearchComposing, query } = useListQuery({
    state,
    dispatch,
    toParams: toSiteListParams,
    queryKey: siteListQueryKey,
    fetcher: listSites,
    enabled,
  })

  return {
    state,
    searchInput,
    setSearchInput,
    setSearchComposing,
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
