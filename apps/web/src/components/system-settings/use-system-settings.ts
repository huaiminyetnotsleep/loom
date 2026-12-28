import { useCallback, useSyncExternalStore } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSystemSettings, systemSettingsQueryKey } from '@/api'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { useAuthStore } from '@/stores/auth'
import {
  describeSystemTimeZoneSaveError,
  type SystemSettingsErrorKind,
} from './system-settings-errors'
import {
  getSystemSettingsCoordinator,
  saveSystemTimeZone,
  type SystemSettingsCoordinator,
  type SystemSettingsCoordinatorSnapshot,
} from './system-settings-coordinator'
import {
  deriveSystemTimeZoneState,
  type DerivedSystemTimeZoneState,
} from './system-time-zone-state'

export type { SystemTimeZoneStatus } from './system-time-zone-state'

/**
 * 窗口重新聚焦/页面可见时是否自动重新校准：
 * 无缓存的错误状态不自动重拉，避免重试把修复表单换成骨架或抢走焦点；
 * 成功、加载中以及有缓存的后台刷新仍可重新校准。
 */
export function shouldRefetchSystemSettingsOnFocus(query: {
  state: { data: unknown; status: string }
}): boolean {
  return query.state.data !== undefined || query.state.status !== 'error'
}

/**
 * 系统设置共享查询配置（TanStack Query 单一来源）：
 * - 只在已登录时启用，未登录页不发请求，也不把任何浏览器时区存入 localStorage；
 * - `networkMode: 'always'` 确保离线/暂停状态下仍真正发起带 10 秒上限的读取，
 *   而不是停在 paused 等网络恢复；
 * - 不禁用自动刷新：窗口重新聚焦/网络恢复时重新校准，后台刷新不直接写界面草稿；
 * - 关闭自动重试，失败后由界面提供显式重试，避免无限等待与查询循环；
 * - 不修改全局 QueryClient 默认值，仅本查询使用这些配置。
 */
export function systemSettingsQueryOptions(isAuthenticated: boolean) {
  return queryOptions({
    queryKey: systemSettingsQueryKey,
    queryFn: ({ signal }: { signal: AbortSignal }) => getSystemSettings(signal),
    enabled: isAuthenticated,
    retry: false,
    staleTime: 0,
    networkMode: 'always',
    refetchOnWindowFocus: shouldRefetchSystemSettingsOnFocus,
    refetchOnReconnect: true,
  })
}

export function useSystemSettingsQuery() {
  const queryClient = useQueryClient()
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated)
  // 首次读取（门控挂载）前就创建共享协调器，确保失败记忆与数据归属从第一次请求开始记录。
  getSystemSettingsCoordinator(queryClient)
  return useQuery(systemSettingsQueryOptions(isAuthenticated))
}

export function useSystemSettingsCoordinator(
  queryClient: ReturnType<typeof useQueryClient>,
): SystemSettingsCoordinatorSnapshot {
  const coordinator: SystemSettingsCoordinator = getSystemSettingsCoordinator(queryClient)
  const subscribe = useCallback(
    (listener: () => void) => coordinator.subscribe(listener),
    [coordinator],
  )
  const getSnapshot = useCallback(() => coordinator.getSnapshot(), [coordinator])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export interface SystemTimeZoneState extends DerivedSystemTimeZoneState {
  retry: () => void
}

/**
 * 供页面与后续模块（任务 4/5/6）读取系统生效时区的统一接口：
 * 区分 loading / ready / error，错误时 timeZone 为 null 且提供手动重试；
 * 后台刷新失败时保留上次成功值并以 stale / refreshErrorKind 明示，不透传异常原文。
 */
export function useSystemTimeZone(): SystemTimeZoneState {
  const query = useSystemSettingsQuery()
  const queryClient = useQueryClient()
  const retryController = useQueryRetry(query)
  const snapshot = useSystemSettingsCoordinator(queryClient)
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch)
  const derived = deriveSystemTimeZoneState({
    query,
    sync: snapshot.query,
    sessionEpoch,
    manualRetrying: retryController.retrying,
  })
  return { ...derived, retry: retryController.retry }
}

export interface UpdateSystemTimeZoneState {
  /** 保存成功返回 true；失败、重复提交或会话已变化返回 false。 */
  save: (selection: string) => Promise<boolean>
  saving: boolean
  errorKind: SystemSettingsErrorKind | null
  errorMessage: string | null
}

/**
 * 保存系统时区：
 * - 保存锁与保存状态由同一 QueryClient/会话共享，跨组件实例与重新挂载仍生效；
 * - 边界处校验选择值，PUT 请求体严格只发送规范化后的 IANA 名称或 UTC 字符串；
 * - 保存成功后写入共享缓存并刷新其它查询，不等待其它查询刷新结束才解除保存中状态；
 * - 会话在请求返回前已退出或切换时丢弃结果，避免迟到响应污染新会话缓存。
 */
export function useUpdateSystemTimeZone(): UpdateSystemTimeZoneState {
  const queryClient = useQueryClient()
  const snapshot = useSystemSettingsCoordinator(queryClient)
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated)
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch)
  const save = useCallback(
    (selection: string) => saveSystemTimeZone(queryClient, selection),
    [queryClient],
  )
  const saving = isAuthenticated && snapshot.save.activeEpoch === sessionEpoch
  const errorKind =
    !saving && snapshot.save.lastErrorEpoch === sessionEpoch ? snapshot.save.lastErrorKind : null
  return {
    save,
    saving,
    errorKind,
    errorMessage: errorKind === null ? null : describeSystemTimeZoneSaveError(errorKind),
  }
}
