import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getTaskLog, taskLogDetailQueryKey } from '@/api'
import {
  advanceTaskLogDetailSession,
  isTaskLogDetailSessionDataFresh,
  isTaskLogDetailSessionErrorFresh,
  selectTaskLogDetail,
  shouldRetryTaskLogDetail,
} from './task-log-query'
import type { TaskLogDetailSession } from './task-log-query'

/**
 * 单条任务日志详情的按需查询：只在详情抽屉打开时启用，不带 placeholderData，
 * 切换编号会使用新的查询键；4xx 不自动重试，加载失败留给界面提示/重试。
 * 旧缓存（成功数据与旧错误）在首次打开、关闭重开或切换编号后，新请求写入前一律不展示。
 * `refreshToken` 变化且抽屉打开时强制按当前编号重取一次（复用详情查询，用于刷新执行中任务）。
 */
export function useTaskLogDetail(id: number, enabled: boolean, refreshToken = 0) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: taskLogDetailQueryKey(id),
    queryFn: () => getTaskLog(id),
    enabled,
    retry: shouldRetryTaskLogDetail,
  })
  const subscribe = useCallback(
    (onStoreChange: () => void) => queryClient.getQueryCache().subscribe(() => onStoreChange()),
    [queryClient],
  )
  const getDataUpdateCount = useCallback(
    () => queryClient.getQueryState(taskLogDetailQueryKey(id))?.dataUpdateCount ?? 0,
    [queryClient, id],
  )
  const getErrorUpdateCount = useCallback(
    () => queryClient.getQueryState(taskLogDetailQueryKey(id))?.errorUpdateCount ?? 0,
    [queryClient, id],
  )
  const dataUpdateCount = useSyncExternalStore(subscribe, getDataUpdateCount, getDataUpdateCount)
  const errorUpdateCount = useSyncExternalStore(subscribe, getErrorUpdateCount, getErrorUpdateCount)
  const sessionRef = useRef<TaskLogDetailSession | null>(null)
  const lastRefreshTokenRef = useRef(refreshToken)
  const refetch = query.refetch

  useEffect(() => {
    if (lastRefreshTokenRef.current === refreshToken) return
    lastRefreshTokenRef.current = refreshToken
    if (!enabled) return
    void refetch({ cancelRefetch: true })
  }, [refreshToken, enabled, refetch])

  // 服务端渲染不执行 effect 与请求：只展示已落定成功的缓存；进行中的重验、
  // 自动重试间隔或暂停均按加载中处理，不展示旧 data。
  if (typeof window === 'undefined') {
    const queryState = queryClient.getQueryState(taskLogDetailQueryKey(id))
    const settled = queryState?.status === 'success' && queryState.fetchStatus === 'idle'
    return {
      ...query,
      data: settled ? selectTaskLogDetail(id, query.data) : undefined,
    }
  }

  // 浏览器端：首次打开、关闭重开或切换编号都以当时成功/失败写入次数为基线，
  // 只有本次打开后的新写入才展示数据或错误；旧详情与旧错误不会在首帧、在途、
  // 自动重试或暂停时露出。重试中已确认的新错误仍由 useQueryRetry 保持在界面上。
  sessionRef.current = advanceTaskLogDetailSession(
    sessionRef.current,
    id,
    enabled,
    dataUpdateCount,
    errorUpdateCount,
  )
  const freshData = isTaskLogDetailSessionDataFresh(sessionRef.current, id, dataUpdateCount)
  const freshError = isTaskLogDetailSessionErrorFresh(sessionRef.current, id, errorUpdateCount)
  const showError = freshError && query.isError
  return {
    ...query,
    data: freshData ? selectTaskLogDetail(id, query.data) : undefined,
    isError: showError,
    error: showError ? query.error : null,
  }
}
