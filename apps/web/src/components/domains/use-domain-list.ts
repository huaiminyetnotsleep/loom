import { useReducer } from 'react'
import { domainListQueryKey, listDomains } from '@/api'
import type { DomainListOrder, DomainListSort } from '@loom/contracts/domains'
import { useListQuery } from '@/components/shared/use-list-query'
import {
  domainListReducer,
  initialDomainListState,
  toDomainListParams,
  type DomainStatusFilter,
} from './domain-list-query'

/**
 * 域名列表的查询条件与请求：防抖搜索、参数、查询与页码回落由
 * `useListQuery` 统一处理，这里只提供域名自己的 reducer 与条件 setter。
 */
export function useDomainList(localDate: string | null) {
  const [state, dispatch] = useReducer(domainListReducer, initialDomainListState)
  const { searchInput, setSearchInput, setSearchComposing, query } = useListQuery({
    state,
    dispatch,
    toParams: toDomainListParams,
    queryKey: (params) => domainListQueryKey(params, localDate),
    fetcher: listDomains,
    enabled: localDate !== null,
  })

  return {
    state,
    searchInput,
    setSearchInput,
    setSearchComposing,
    setStatus: (status: DomainStatusFilter) => dispatch({ type: 'status', status }),
    setTag: (tag: string | null) => dispatch({ type: 'tag', tag }),
    setSite: (site: number | null) => dispatch({ type: 'site', site }),
    setSort: (sort: DomainListSort, order: DomainListOrder) =>
      dispatch({ type: 'sort', sort, order }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    setPageSize: (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    clearFilters: () => {
      setSearchInput('')
      dispatch({ type: 'resetFilters' })
    },
    query,
  }
}
