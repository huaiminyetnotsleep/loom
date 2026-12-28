import type { SystemSettingsDto } from '@loom/contracts/system-settings'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import type { SystemSettingsQuerySync } from './system-settings-coordinator'
import {
  classifySystemSettingsError,
  isFatalSystemSettingsErrorKind,
  isRecoverableRefreshErrorKind,
  type SystemSettingsErrorKind,
  type SystemSettingsRefreshErrorKind,
} from './system-settings-errors'

export type SystemTimeZoneStatus = 'loading' | 'ready' | 'error'

/** 供派生函数使用的真实 QueryObserver/查询状态子集。 */
export interface SystemTimeZoneQuerySnapshot {
  readonly status: 'pending' | 'error' | 'success'
  readonly data: SystemSettingsDto | undefined
  readonly error: unknown
  readonly fetchStatus: 'fetching' | 'paused' | 'idle'
  readonly dataUpdatedAt: number
}

export interface DeriveSystemTimeZoneStateInput {
  readonly query: SystemTimeZoneQuerySnapshot
  readonly sync: SystemSettingsQuerySync | null
  readonly sessionEpoch: number
  /** 现有手动重试控制器是否正在执行一轮重试。 */
  readonly manualRetrying: boolean
}

export interface DerivedSystemTimeZoneState {
  readonly status: SystemTimeZoneStatus
  /** 仅当存在可作为生效值的成功读取（含可保留的旧缓存）时非空；失败不回退 UTC 或浏览器时区。 */
  readonly timeZone: EffectiveTimeZone | null
  readonly errorKind: SystemSettingsErrorKind | null
  /** 有缓存但后台刷新失败：继续展示上次成功值，同时明确标注不是最新同步。 */
  readonly stale: boolean
  readonly refreshErrorKind: SystemSettingsRefreshErrorKind | null
  /** 最近一次成功数据的时间戳（毫秒）；不可用时为 null。 */
  readonly updatedAt: number | null
  readonly retrying: boolean
  readonly showError: boolean
}

/**
 * 派生系统时区的共享状态：
 * - 不可退回旧缓存的失败（损坏、非法/不可识别响应、401、未知）一旦发生，直到成功读取前
 *   都展示错误/修复入口，不被重试中的 pending 或后续网络错误抹掉；
 * - 有缓存时的普通网络错误、超时或暂时不可用保留上次成功时区，但标记 stale 与
 *   refreshErrorKind，绝不伪装成刚同步；
 * - 无数据错误重试期间保持错误类别与界面结构，用于保留修复表单与输入焦点。
 */
export function deriveSystemTimeZoneState(
  input: DeriveSystemTimeZoneStateInput,
): DerivedSystemTimeZoneState {
  const { query, sync, sessionEpoch, manualRetrying } = input
  if (sync !== null && sync.epoch !== sessionEpoch) {
    // 协调器尚未观察到新会话的任何查询状态：旧会话的缓存与错误都不能当作当前结果。
    return {
      status: 'loading',
      timeZone: null,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: false,
      showError: false,
    }
  }
  const dataTrusted = sync === null || sync.dataEpoch === sessionEpoch
  const isSuccess = query.status === 'success'
  const currentErrorKind =
    query.status === 'error' && query.error !== null && query.error !== undefined
      ? classifySystemSettingsError(query.error)
      : null
  const currentKind = currentErrorKind === 'cancelled' || isSuccess ? null : currentErrorKind
  const syncFatal = isSuccess || sync === null ? null : sync.fatalErrorKind
  const syncLast = isSuccess || sync === null ? null : sync.lastErrorKind
  const fatalErrorKind =
    syncFatal ??
    (currentKind !== null && isFatalSystemSettingsErrorKind(currentKind) ? currentKind : null)
  const lastErrorKind = currentKind ?? syncLast
  const fetching = query.fetchStatus === 'fetching'

  if (fatalErrorKind !== null) {
    return {
      status: 'error',
      timeZone: null,
      errorKind: fatalErrorKind,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: manualRetrying || fetching,
      showError: true,
    }
  }

  if (dataTrusted && query.data !== undefined) {
    const timeZone = query.data.timeZone
    const updatedAt = query.dataUpdatedAt > 0 ? query.dataUpdatedAt : null
    if (lastErrorKind !== null && isRecoverableRefreshErrorKind(lastErrorKind)) {
      return {
        status: 'ready',
        timeZone,
        errorKind: null,
        stale: true,
        refreshErrorKind: lastErrorKind,
        updatedAt,
        retrying: manualRetrying || fetching,
        showError: true,
      }
    }
    return {
      status: 'ready',
      timeZone,
      errorKind: null,
      stale: false,
      refreshErrorKind: null,
      updatedAt,
      retrying: manualRetrying || (fetching && lastErrorKind !== null),
      showError: false,
    }
  }

  if (lastErrorKind !== null) {
    return {
      status: 'error',
      timeZone: null,
      errorKind: lastErrorKind,
      stale: false,
      refreshErrorKind: null,
      updatedAt: null,
      retrying: manualRetrying || fetching,
      showError: true,
    }
  }

  return {
    status: 'loading',
    timeZone: null,
    errorKind: null,
    stale: false,
    refreshErrorKind: null,
    updatedAt: null,
    retrying: manualRetrying,
    showError: false,
  }
}
