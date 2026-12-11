import { useEffect, useMemo, useReducer, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listSites, siteListQueryKey } from '@/api'
import { siteListReducer, initialSiteListState, toSiteListParams } from './site-list-query'
import type { SiteActiveFilter } from './site-list-query'

/** 搜索输入停止输入多久后发起请求。 */
const SEARCH_DEBOUNCE_MS = 300

/**
 * 站点列表的查询条件与请求：搜索输入单独保存以便即时回显，
 * 300ms 后才写入查询条件；条件变化重置页码，总数减少时回落到最后一页。
 */
export function useSiteList() {
  const [state, dispatch] = useReducer(siteListReducer, initialSiteListState)
  const [searchInput, setSearchInput] = useState('')

  useEffect(() => {
    const q = searchInput.trim()
    if (q === state.q) return
    const timer = setTimeout(() => dispatch({ type: 'search', q }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, state.q])

  const params = useMemo(() => toSiteListParams(state), [state])
  const query = useQuery({
    queryKey: siteListQueryKey(params),
    queryFn: () => listSites(params),
  })

  useEffect(() => {
    if (!query.data) return
    dispatch({ type: 'clampPage', total: query.data.total, pageSize: query.data.pageSize })
  }, [query.data])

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
