import type { QueryClient } from '@tanstack/react-query'
import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import { parseTimeZoneSetting } from '@loom/contracts/time-zone'
import { systemSettingsQueryKey, updateSystemSettings } from '@/api'
import { useAuthStore } from '@/stores/auth'
import {
  classifySystemSettingsError,
  isFatalSystemSettingsErrorKind,
  StaleSystemSettingsSaveError,
  type SystemSettingsErrorKind,
} from './system-settings-errors'

/** 共享查询的错误记忆：只有同会话的响应才能改变它。 */
export interface SystemSettingsQuerySync {
  /** 记录时的会话代次；界面只在代次与当前会话一致时采信。 */
  readonly epoch: number
  /** 不可退回旧缓存的失败（损坏、非法响应、401、未知），直到成功读取或缓存清除才清空。 */
  readonly fatalErrorKind: SystemSettingsErrorKind | null
  /** 最近一次非取消的读取失败；成功后清空。 */
  readonly lastErrorKind: SystemSettingsErrorKind | null
  /** 当前缓存中的数据属于哪个会话；会话切换后旧缓存不能被当作新会话的有效值。 */
  readonly dataEpoch: number | null
}

/** 共享保存状态：跨实例、跨挂载保留，按会话隔离。 */
export interface SystemSettingsSaveSync {
  /** 当前占用保存锁的会话代次；null 表示没有进行中的保存。 */
  readonly activeEpoch: number | null
  /** 最近一次保存失败的会话代次与类别；开始新保存或切换会话后不再展示。 */
  readonly lastErrorEpoch: number | null
  readonly lastErrorKind: SystemSettingsErrorKind | null
}

export interface SystemSettingsCoordinatorSnapshot {
  readonly query: SystemSettingsQuerySync
  readonly save: SystemSettingsSaveSync
}

/** 同一 QueryClient 共享的系统设置协调器（查询失败记忆 + 保存互斥）。 */
export interface SystemSettingsCoordinator {
  readonly queryClient: QueryClient
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => SystemSettingsCoordinatorSnapshot
}

interface ActiveSave {
  readonly token: number
  readonly epoch: number
}

interface CoordinatorInternals {
  readonly coordinator: SystemSettingsCoordinator
  readonly startSave: (epoch: number) => ActiveSave
  readonly finishSave: (token: number, epoch: number, error: SystemSettingsErrorKind | null) => void
  readonly recordSaveError: (epoch: number, error: SystemSettingsErrorKind) => void
}

const coordinators = new WeakMap<QueryClient, SystemSettingsCoordinator>()
const internals = new WeakMap<QueryClient, CoordinatorInternals>()

function isSystemSettingsQueryKey(queryKey: readonly unknown[]): boolean {
  return (
    queryKey.length === systemSettingsQueryKey.length && queryKey[0] === systemSettingsQueryKey[0]
  )
}

function createCoordinator(queryClient: QueryClient): CoordinatorInternals {
  const listeners = new Set<() => void>()
  let nextToken = 0
  let activeSave: ActiveSave | null = null
  let snapshot: SystemSettingsCoordinatorSnapshot = {
    query: {
      epoch: useAuthStore.getState().sessionEpoch,
      fatalErrorKind: null,
      lastErrorKind: null,
      dataEpoch: null,
    },
    save: { activeEpoch: null, lastErrorEpoch: null, lastErrorKind: null },
  }

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  const setQuerySync = (next: SystemSettingsQuerySync): boolean => {
    if (
      snapshot.query.epoch === next.epoch &&
      snapshot.query.fatalErrorKind === next.fatalErrorKind &&
      snapshot.query.lastErrorKind === next.lastErrorKind &&
      snapshot.query.dataEpoch === next.dataEpoch
    ) {
      return false
    }
    snapshot = { ...snapshot, query: next }
    return true
  }

  const setSaveSync = (next: SystemSettingsSaveSync): boolean => {
    if (
      snapshot.save.activeEpoch === next.activeEpoch &&
      snapshot.save.lastErrorEpoch === next.lastErrorEpoch &&
      snapshot.save.lastErrorKind === next.lastErrorKind
    ) {
      return false
    }
    snapshot = { ...snapshot, save: next }
    return true
  }

  const applyQueryState = (state: {
    status: string
    data: unknown
    error: unknown
  }): SystemSettingsQuerySync | null => {
    const epoch = useAuthStore.getState().sessionEpoch
    const base: SystemSettingsQuerySync =
      snapshot.query.epoch === epoch
        ? snapshot.query
        : { epoch, fatalErrorKind: null, lastErrorKind: null, dataEpoch: null }
    const epochChanged = base.epoch !== snapshot.query.epoch
    if (state.status === 'success') {
      const dataEpoch = state.data !== undefined ? epoch : null
      if (
        !epochChanged &&
        base.fatalErrorKind === null &&
        base.lastErrorKind === null &&
        base.dataEpoch === dataEpoch
      ) {
        return null
      }
      return { epoch, fatalErrorKind: null, lastErrorKind: null, dataEpoch }
    }
    if (state.status !== 'error') {
      return epochChanged ? base : null
    }
    const kind = classifySystemSettingsError(state.error)
    if (kind === 'cancelled') {
      return epochChanged ? base : null
    }
    const fatalErrorKind =
      base.fatalErrorKind ?? (isFatalSystemSettingsErrorKind(kind) ? kind : null)
    if (!epochChanged && fatalErrorKind === base.fatalErrorKind && kind === base.lastErrorKind) {
      return null
    }
    return {
      epoch,
      fatalErrorKind,
      lastErrorKind: kind,
      dataEpoch: base.dataEpoch,
    }
  }

  // 创建时吸收已有缓存状态，避免协调器晚于首次查询失败创建时丢掉失败原因。
  const existing = queryClient.getQueryCache().find({
    queryKey: systemSettingsQueryKey,
    exact: true,
  })
  if (existing) {
    const initial = applyQueryState(existing.state)
    if (initial) snapshot = { ...snapshot, query: initial }
  }

  queryClient.getQueryCache().subscribe((event) => {
    if (!isSystemSettingsQueryKey(event.query.queryKey)) return
    let nextQuery: SystemSettingsQuerySync | null = null
    if (event.type === 'removed') {
      const epoch = useAuthStore.getState().sessionEpoch
      nextQuery =
        snapshot.query.epoch === epoch &&
        snapshot.query.fatalErrorKind === null &&
        snapshot.query.lastErrorKind === null
          ? null
          : { epoch, fatalErrorKind: null, lastErrorKind: null, dataEpoch: null }
    } else if (event.type === 'updated' || event.type === 'added') {
      nextQuery = applyQueryState(event.query.state)
    }
    if (nextQuery !== null && setQuerySync(nextQuery)) notify()
  })

  const coordinator: SystemSettingsCoordinator = {
    queryClient,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      return snapshot
    },
  }

  const startSave = (epoch: number): ActiveSave => {
    const token = ++nextToken
    activeSave = { token, epoch }
    const nextSave: SystemSettingsSaveSync = {
      activeEpoch: epoch,
      lastErrorEpoch: null,
      lastErrorKind: null,
    }
    if (setSaveSync(nextSave)) notify()
    return activeSave
  }

  const finishSave = (token: number, epoch: number, error: SystemSettingsErrorKind | null) => {
    // 只有当前仍持有锁的那次保存可以清理或记录结果；旧会话的迟到完成不触碰新状态。
    if (activeSave?.token !== token) return
    activeSave = null
    const nextSave: SystemSettingsSaveSync =
      error === null
        ? {
            activeEpoch: null,
            lastErrorEpoch: snapshot.save.lastErrorEpoch,
            lastErrorKind: snapshot.save.lastErrorKind,
          }
        : { activeEpoch: null, lastErrorEpoch: epoch, lastErrorKind: error }
    if (setSaveSync(nextSave)) notify()
  }

  const recordSaveError = (epoch: number, error: SystemSettingsErrorKind) => {
    const nextSave: SystemSettingsSaveSync = {
      activeEpoch: snapshot.save.activeEpoch,
      lastErrorEpoch: epoch,
      lastErrorKind: error,
    }
    if (setSaveSync(nextSave)) notify()
  }

  return { coordinator, startSave, finishSave, recordSaveError }
}

/** 获取（并在首次取用时创建）某个 QueryClient 对应的共享协调器。 */
export function getSystemSettingsCoordinator(queryClient: QueryClient): SystemSettingsCoordinator {
  const existing = coordinators.get(queryClient)
  if (existing) return existing
  const created = createCoordinator(queryClient)
  coordinators.set(queryClient, created.coordinator)
  internals.set(queryClient, created)
  return created.coordinator
}

/**
 * 保存系统时区（会话级互斥）：
 * - 同一 QueryClient 与同一会话只能有一个在途保存，重挂载或同 tick 多实例都会共享锁；
 * - 请求体严格只发送规范化后的时区名；每次请求都有界等待；
 * - 成功且会话未变化时，先取消防覆盖的旧 GET，再写入权威缓存；其它查询的失效刷新
 *   不阻塞保存完成，也不产生未处理拒绝；
 * - 迟到响应、旧会话失败和旧锁不会写入缓存、取消新会话 GET 或阻塞新会话；
 * - 不经过 TanStack 离线队列，离线失败会立刻结束保存并允许重试。
 */
export async function saveSystemTimeZone(
  queryClient: QueryClient,
  selection: string,
): Promise<boolean> {
  const authAtStart = useAuthStore.getState()
  if (!authAtStart.isAuthenticated) return false
  const epoch = authAtStart.sessionEpoch
  const coordinator = getSystemSettingsCoordinator(queryClient)
  const state = internals.get(queryClient)
  if (!state) return false
  if (coordinator.getSnapshot().save.activeEpoch === epoch) return false

  const parsed = parseTimeZoneSetting(selection)
  if (parsed === null) {
    // 非法选择不请求；记录固定类别以便界面给出明确提示。
    state.recordSaveError(epoch, 'invalid')
    return false
  }

  const active = state.startSave(epoch)
  try {
    const saved: SystemSettingsDto = await updateSystemSettings({ timeZone: parsed.name })
    const afterPut = useAuthStore.getState()
    if (afterPut.sessionEpoch !== epoch || !afterPut.isAuthenticated) {
      throw new StaleSystemSettingsSaveError()
    }
    // 同步发起取消，确保检查会话与取消之间不会插入新会话；
    // 取消只作用于当前（仍是同一会话的）旧 GET。
    const cancelPending = queryClient.cancelQueries({ queryKey: systemSettingsQueryKey })
    await cancelPending
    const afterCancel = useAuthStore.getState()
    if (afterCancel.sessionEpoch !== epoch || !afterCancel.isAuthenticated) {
      throw new StaleSystemSettingsSaveError()
    }
    queryClient.setQueryData<SystemSettingsDto>(systemSettingsQueryKey, saved)
    try {
      const invalidation = queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== systemSettingsQueryKey[0],
      })
      void Promise.resolve(invalidation).catch(() => {})
    } catch {
      // 权威值已写入缓存；其它查询的二次刷新失败不改变本次保存结果。
    }
    state.finishSave(active.token, epoch, null)
    return true
  } catch (error) {
    const afterFailure = useAuthStore.getState()
    const sessionStillCurrent = afterFailure.sessionEpoch === epoch && afterFailure.isAuthenticated
    let errorKind: SystemSettingsErrorKind | null = null
    if (sessionStillCurrent && !(error instanceof StaleSystemSettingsSaveError)) {
      const kind = classifySystemSettingsError(error)
      errorKind = kind === 'cancelled' ? null : kind
    }
    state.finishSave(active.token, epoch, errorKind)
    return false
  }
}
