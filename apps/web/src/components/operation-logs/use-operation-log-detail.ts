import { useCallback, useRef, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getOperationLog, operationLogDetailQueryKey } from '@/api'
import {
  advanceOperationLogDetailSession,
  isOperationLogDetailSessionFresh,
  selectOperationLogDetail,
  shouldRetryOperationLogDetail,
} from './operation-log-query'
import type { OperationLogDetailSession } from './operation-log-query'

/**
 * 单条操作日志详情的按需查询：只在详情抽屉打开时启用，不带 placeholderData，
 * 切换编号会使用新的查询键；4xx 不自动重试，加载失败留给界面提示/重试。
 * 旧缓存（成功或错误的 data）在关闭重开、切换编号后的新请求成功前一律不展示。
 */
export function useOperationLogDetail(id: number, enabled: boolean) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: operationLogDetailQueryKey(id),
    queryFn: () => getOperationLog(id),
    enabled,
    retry: shouldRetryOperationLogDetail,
  })
  const subscribe = useCallback(
    (onStoreChange: () => void) => queryClient.getQueryCache().subscribe(() => onStoreChange()),
    [queryClient],
  )
  const getDataUpdateCount = useCallback(
    () => queryClient.getQueryState(operationLogDetailQueryKey(id))?.dataUpdateCount ?? 0,
    [queryClient, id],
  )
  const dataUpdateCount = useSyncExternalStore(subscribe, getDataUpdateCount, getDataUpdateCount)
  const sessionRef = useRef<OperationLogDetailSession | null>(null)

  // 服务端渲染不执行 effect 与请求：只展示已落定成功的缓存；进行中的重验、
  // 自动重试间隔或暂停均按加载中处理，不展示旧 data。
  if (typeof window === 'undefined') {
    const queryState = queryClient.getQueryState(operationLogDetailQueryKey(id))
    const settled = queryState?.status === 'success' && queryState.fetchStatus === 'idle'
    return {
      ...query,
      data: settled ? selectOperationLogDetail(id, query.data) : undefined,
    }
  }

  // 浏览器端：首次打开、关闭重开或切换编号都以当时成功写入次数为基线，
  // 只有本次打开后的新成功才展示数据；旧详情不会在首帧、在途、自动重试或暂停时露出。
  sessionRef.current = advanceOperationLogDetailSession(
    sessionRef.current,
    id,
    enabled,
    dataUpdateCount,
  )
  const fresh = isOperationLogDetailSessionFresh(sessionRef.current, id, dataUpdateCount)
  return {
    ...query,
    data: fresh ? selectOperationLogDetail(id, query.data) : undefined,
  }
}
