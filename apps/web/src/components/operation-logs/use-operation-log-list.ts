import { useReducer } from 'react'
import { listOperationLogs, operationLogListQueryKey } from '@/api'
import { useListQuery } from '@/components/shared/use-list-query'
import {
  initialOperationLogListState,
  operationLogListReducer,
  toOperationLogListParams,
} from './operation-log-list-query'

/**
 * 操作日志列表的查询条件与请求：防抖搜索（300ms）、参数序列化、查询与页码回落
 * 沿用 `useListQuery`；条件变化回第一页、模块/操作类型联动由本页 reducer 处理。
 */
export function useOperationLogList() {
  const [state, dispatch] = useReducer(operationLogListReducer, initialOperationLogListState)
  const { searchInput, setSearchInput, setSearchComposing, query } = useListQuery({
    state,
    dispatch,
    toParams: toOperationLogListParams,
    queryKey: operationLogListQueryKey,
    fetcher: listOperationLogs,
  })

  const resetFilters = () => {
    setSearchInput('')
    dispatch({ type: 'resetFilters' })
  }

  return {
    state,
    searchInput,
    setSearchInput,
    setSearchComposing,
    setRange: (range: typeof state.range) => dispatch({ type: 'range', range }),
    setResult: (result: typeof state.result) => dispatch({ type: 'result', result }),
    setModule: (module: typeof state.module) => dispatch({ type: 'module', module }),
    setAction: (action: typeof state.action) => dispatch({ type: 'action', action }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    setPageSize: (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    clearFacetFilters: () => dispatch({ type: 'clearFacetFilters' }),
    clearFilters: resetFilters,
    resetFilters,
    query,
  }
}
