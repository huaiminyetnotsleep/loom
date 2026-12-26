import { useReducer } from 'react'
import { listAccounts, accountListQueryKey } from '@/api'
import { useListQuery } from '@/components/shared/use-list-query'
import {
  accountListReducer,
  initialAccountListState,
  toAccountListParams,
} from './account-list-query'
import type { AccountActiveFilter } from './account-list-query'

/**
 * 账号列表的查询条件与请求：防抖搜索、参数、查询与页码回落由
 * `useListQuery` 统一处理，这里只提供账号自己的 reducer 与条件 setter。
 */
export function useAccountList() {
  const [state, dispatch] = useReducer(accountListReducer, initialAccountListState)
  const { searchInput, setSearchInput, setSearchComposing, query } = useListQuery({
    state,
    dispatch,
    toParams: toAccountListParams,
    queryKey: accountListQueryKey,
    fetcher: listAccounts,
  })

  return {
    state,
    searchInput,
    setSearchInput,
    setSearchComposing,
    setTag: (tag: string | null) => dispatch({ type: 'tag', tag }),
    setSite: (site: number | null) => dispatch({ type: 'site', site }),
    setEmail: (email: string | null) => dispatch({ type: 'email', email }),
    setActive: (active: AccountActiveFilter) => dispatch({ type: 'active', active }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    setPageSize: (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    clearFilters: () => {
      setSearchInput('')
      dispatch({ type: 'resetFilters' })
    },
    query,
  }
}
