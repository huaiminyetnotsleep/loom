import { useEffect, useMemo, useReducer } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listTaskLogs, taskLogListQueryKey, type TaskLogListTimeBasis } from '@/api'
import { subscribeBrowserRefresh } from '@/components/system-settings/system-calendar'
import {
  initialTaskLogListState,
  taskLogListReducer,
  toTaskLogListParams,
  type TaskLogListState,
} from './task-log-list-query'

/**
 * 任务日志列表的查询条件与请求：条件变化回第一页、页码回落由本页 reducer 处理。
 * 时间基准未就绪（null）时不发请求；基准写入查询键，跨日或同一天切区都会隔离缓存。
 * 刷新按钮与休眠/恢复等浏览器刷新事件都重取当前条件下的列表。
 */
export function useTaskLogList(timeBasis: TaskLogListTimeBasis | null) {
  const [state, dispatch] = useReducer(taskLogListReducer, initialTaskLogListState)
  const params = useMemo(() => toTaskLogListParams(state), [state])
  const queryKey = useMemo(() => taskLogListQueryKey(params, timeBasis), [params, timeBasis])
  const query = useQuery({
    queryKey,
    queryFn: () => listTaskLogs(params),
    enabled: timeBasis !== null,
  })

  useEffect(() => {
    if (!query.data) return
    dispatch({ type: 'clampPage', total: query.data.total, pageSize: query.data.pageSize })
  }, [query.data])

  // 休眠/恢复、重新可见或往返缓存恢复时复用进行中的请求重取当前时间基准。
  useEffect(() => {
    if (timeBasis === null) return
    return subscribeBrowserRefresh(() => {
      void query.refetch({ cancelRefetch: false })
    })
  }, [timeBasis, query.refetch])

  const resetFilters = () => dispatch({ type: 'resetFilters' })

  return {
    state,
    setRange: (range: TaskLogListState['range']) => dispatch({ type: 'range', range }),
    setType: (taskType: TaskLogListState['type']) => dispatch({ type: 'type', taskType }),
    setTrigger: (trigger: TaskLogListState['trigger']) => dispatch({ type: 'trigger', trigger }),
    setResult: (result: TaskLogListState['result']) => dispatch({ type: 'result', result }),
    setPage: (page: number) => dispatch({ type: 'page', page }),
    setPageSize: (pageSize: number) => dispatch({ type: 'pageSize', pageSize }),
    resetFilters,
    query,
  }
}
