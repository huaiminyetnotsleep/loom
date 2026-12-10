import { useEffect, useMemo, useReducer, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { domainListQueryKey, listDomains } from '@/api'
import type { DomainListOrder, DomainListSort } from '@loom/contracts/domains'
import {
  domainListReducer,
  initialDomainListState,
  toDomainListParams,
  type DomainStatusFilter,
} from './domain-list-query'

/** 搜索输入停止输入多久后发起请求。 */
const SEARCH_DEBOUNCE_MS = 300

/**
 * 域名列表的查询条件与请求：搜索输入单独保存以便即时回显，
 * 300ms 后才写入查询条件；条件变化重置页码，总数减少时回落到最后一页。
 */
export function useDomainList() {
  const [state, dispatch] = useReducer(domainListReducer, initialDomainListState)
  const [searchInput, setSearchInput] = useState('')

  useEffect(() => {
    const q = searchInput.trim()
    if (q === state.q) return
    const timer = setTimeout(() => dispatch({ type: 'search', q }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, state.q])

  const params = useMemo(() => toDomainListParams(state), [state])
  const query = useQuery({
    queryKey: domainListQueryKey(params),
    queryFn: () => listDomains(params),
    // 翻页时保留上一页数据，避免列表闪空或高度跳动。
    placeholderData: keepPreviousData,
  })

  useEffect(() => {
    if (!query.data) return
    dispatch({ type: 'clampPage', total: query.data.total, pageSize: query.data.pageSize })
  }, [query.data])

  return {
    state,
    searchInput,
    setSearchInput,
    setStatus: (status: DomainStatusFilter) => dispatch({ type: 'status', status }),
    setTag: (tag: string | null) => dispatch({ type: 'tag', tag }),
    setSort: (sort: DomainListSort, order: DomainListOrder) =>
      dispatch({ type: 'sort', sort, order }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    clearFilters: () => {
      setSearchInput('')
      dispatch({ type: 'resetFilters' })
    },
    query,
  }
}
