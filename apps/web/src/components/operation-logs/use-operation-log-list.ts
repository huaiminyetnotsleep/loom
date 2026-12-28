import { useCallback, useEffect, useReducer } from 'react'
import {
  listOperationLogs,
  operationLogListQueryKey,
  type OperationLogListParams,
  type OperationLogListTimeBasis,
} from '@/api'
import { useListQuery } from '@/components/shared/use-list-query'
import { subscribeBrowserRefresh } from '@/components/system-settings/system-calendar'
import {
  initialOperationLogListState,
  operationLogListReducer,
  toOperationLogListParams,
} from './operation-log-list-query'

/**
 * 操作日志列表的查询条件与请求：防抖搜索（300ms）、参数序列化、查询与页码回落
 * 沿用 `useListQuery`；条件变化回第一页、模块/操作类型联动由本页 reducer 处理。
 * 时间基准未就绪（null）时不发请求；基准写入查询键，跨日或同一天切区都会隔离缓存。
 */
export function useOperationLogList(timeBasis: OperationLogListTimeBasis | null) {
  const [state, dispatch] = useReducer(operationLogListReducer, initialOperationLogListState)
  const queryKey = useCallback(
    (params: OperationLogListParams) => operationLogListQueryKey(params, timeBasis),
    [timeBasis],
  )
  const { searchInput, setSearchInput, setSearchComposing, query } = useListQuery({
    state,
    dispatch,
    toParams: toOperationLogListParams,
    queryKey,
    fetcher: listOperationLogs,
    enabled: timeBasis !== null,
  })

  // 休眠/恢复、重新可见或往返缓存恢复时复用进行中的请求重取当前时间基准。
  useEffect(() => {
    if (timeBasis === null) return
    return subscribeBrowserRefresh(() => {
      void query.refetch({ cancelRefetch: false })
    })
  }, [timeBasis, query.refetch])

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
