export interface SystemDateSyncInput {
  /** 系统时区未就绪/失败，列表不可用。 */
  systemBlocked: boolean
  /** 客户端按系统时区算出的当地日期，只用于驱动查询与重取。 */
  localDate: string | null
  /** 列表响应的系统日历日快照；无有效快照时为 null。 */
  snapshot: string | null
  /**
   * 列表响应实际采用的系统时区稳定标识（如 iana:Asia/Shanghai / fixed:0）；
   * 可选，不提供时只按日期判断（兼容只返回日期的调用方）。
   */
  snapshotTimeZoneKey?: string | null
  /** 生效时区的稳定标识（如 iana:Asia/Shanghai 或 fixed:0）。 */
  timeZoneKey: string | null
  /** 系统设置后台刷新失败、当前沿用旧缓存。 */
  systemStale: boolean
}

export interface SystemDateSyncActions {
  retrySystemDate: () => void
  refetchList: () => void
  /**
   * 延迟复查时的强制重取：不合并/丢弃已在途的旧请求，确保真正发出新请求，
   * 避免唯一一次延迟机会被在途请求吞掉；未提供时退回 refetchList。
   */
  refetchListFresh?: () => void
}

export interface SystemDateSyncTransition {
  recalibrated: boolean
  refreshedForSystem: boolean
}

export interface SystemDateSyncTimerApi {
  set: (callback: () => void, delayMs: number) => unknown
  clear: (handle: unknown) => void
}

export interface SystemDateSyncOptions {
  /**
   * 生效时区变化但当地日期未变时是否显式重取列表。
   * 列表查询键若已包含生效时区、变键会自动重取时可关闭（默认 true）。
   */
  refetchOnTimeZoneChange?: boolean
  /** 服务端日期落后时的延迟复查间隔（毫秒），默认 SYSTEM_DATE_RECHECK_DELAY_MS。 */
  recheckDelayMs?: number
  /** 定时器实现，测试可注入；默认使用全局 setTimeout/clearTimeout。 */
  timers?: SystemDateSyncTimerApi
}

export interface SystemDateSyncController {
  sync: (input: SystemDateSyncInput, actions: SystemDateSyncActions) => SystemDateSyncTransition
  /** 取消尚未触发的延迟复查并释放引用；可重复调用，再次 sync 会重新激活。 */
  dispose: () => void
}

/** 每个客户端日期最多主动重新校准的次数；结果对齐后重置，避免无限重取。 */
export const MAX_SYSTEM_DATE_RECALIBRATIONS = 2

/**
 * 服务端日期落后时的延迟复查间隔：首次不一致立即校准后，再过这段时间验证一次。
 * 默认约 2 秒，可自动吸收「客户端时钟比服务端快、但快不到约 2 秒（扣除请求耗时）」
 * 的短暂偏差；更大的时钟偏差不会被无限重试，仍按服务端快照展示。
 */
export const SYSTEM_DATE_RECHECK_DELAY_MS = 2_000

function createDefaultTimerApi(): SystemDateSyncTimerApi {
  return {
    set(callback, delayMs) {
      return setTimeout(callback, delayMs)
    },
    clear(handle) {
      clearTimeout(handle as ReturnType<typeof setTimeout>)
    },
  }
}

function snapshotZoneMatches(input: SystemDateSyncInput): boolean {
  return (
    input.snapshotTimeZoneKey === undefined ||
    input.snapshotTimeZoneKey === null ||
    input.timeZoneKey === null ||
    input.snapshotTimeZoneKey === input.timeZoneKey
  )
}

function mismatchKey(input: SystemDateSyncInput): string | null {
  if (input.systemBlocked || input.localDate === null || input.snapshot === null) return null
  return `${input.localDate}|${input.snapshot}|${input.snapshotTimeZoneKey ?? ''}`
}

function isAligned(input: SystemDateSyncInput): boolean {
  return (
    !input.systemBlocked &&
    input.localDate !== null &&
    input.snapshot !== null &&
    input.snapshot === input.localDate &&
    snapshotZoneMatches(input)
  )
}

/** 服务端快照日期早于客户端当地日期（典型为客户端时钟略快）。 */
function isServerDateBehind(input: SystemDateSyncInput): boolean {
  return input.localDate !== null && input.snapshot !== null && input.snapshot < input.localDate
}

interface PendingRecheck {
  token: symbol
  key: string
  localDate: string
  timeZoneKey: string | null
  handle: unknown
}

/**
 * 页面日期/时区同步策略（纯状态机，便于确定性测试）：
 * 1. 客户端日期或生效时区与服务端快照不一致（例如客户端刚过零点而响应仍是旧日、
 *    或其它窗口切区后本窗口缓存未更新）时，对同一组不一致快照最多主动重试系统设置
 *    并重取列表两次；对齐后重置计数。
 * 2. 服务端日期落后时保留立即校准，并在短延迟后做一次真正时间驱动的复查：即使页面
 *    无聚焦/点击，也能在服务端过零点后拿到新日期；复查仍计入每日两次上限，不永久轮询。
 * 3. 生效时区变化但客户端当地日期未变（列表查询键可能不变）时重取列表；
 *    系统设置从 stale 恢复且日期未变时也重取列表，避免一直停在旧设置下的结果。
 * 4. 对齐、切区、换日、快照不可用（含切范围/加载/失败）或 dispose 时取消待执行的复查；
 *    同键重复渲染不会重置定时器或预算，延迟复查使用调用方提供的最新动作。
 */
export function createSystemDateSync(
  options: SystemDateSyncOptions = {},
): SystemDateSyncController {
  const refetchOnTimeZoneChange = options.refetchOnTimeZoneChange ?? true
  const recheckDelayMs = options.recheckDelayMs ?? SYSTEM_DATE_RECHECK_DELAY_MS
  const timers = options.timers ?? createDefaultTimerApi()
  let attemptedDate: string | null = null
  let attempts = 0
  let lastAttemptKey: string | null = null
  let previous: SystemDateSyncInput | null = null
  let pending: PendingRecheck | null = null
  let latestActions: SystemDateSyncActions | null = null
  let lastInput: SystemDateSyncInput | null = null
  let disposed = false

  const clearPending = () => {
    if (pending === null) return
    timers.clear(pending.handle)
    pending = null
  }

  const scheduleRecheck = (input: SystemDateSyncInput, key: string) => {
    if (pending !== null || disposed) return
    if (attempts >= MAX_SYSTEM_DATE_RECALIBRATIONS) return
    if (!isServerDateBehind(input) || input.localDate === null) return
    const localDate = input.localDate
    const timeZoneKey = input.timeZoneKey
    const token = Symbol('system-date-recheck')
    const handle = timers.set(() => {
      if (disposed || pending === null || pending.token !== token) return
      pending = null
      const actions = latestActions
      const live = lastInput
      if (actions === null || live === null) return
      if (attempts >= MAX_SYSTEM_DATE_RECALIBRATIONS) return
      if (
        live.systemBlocked ||
        live.localDate !== localDate ||
        live.timeZoneKey !== timeZoneKey ||
        mismatchKey(live) !== key ||
        !isServerDateBehind(live)
      ) {
        return
      }
      attempts += 1
      lastAttemptKey = key
      const refetch = actions.refetchListFresh ?? actions.refetchList
      actions.retrySystemDate()
      refetch()
    }, recheckDelayMs)
    pending = { token, key, localDate, timeZoneKey, handle }
  }

  return {
    sync(input, actions) {
      // StrictMode 清理后重新挂载会再次 sync：重新激活并保留既有校准预算。
      disposed = false
      latestActions = actions
      lastInput = { ...input }

      const key = mismatchKey(input)
      const aligned = isAligned(input)
      const activeMismatch = key !== null && !aligned
      if (pending !== null) {
        if (
          !activeMismatch ||
          pending.key !== key ||
          pending.localDate !== input.localDate ||
          pending.timeZoneKey !== input.timeZoneKey
        ) {
          clearPending()
        }
      }

      if (input.localDate !== null && input.localDate !== attemptedDate) {
        attemptedDate = input.localDate
        attempts = 0
        lastAttemptKey = null
      }

      let recalibrated = false
      if (
        key !== null &&
        !input.systemBlocked &&
        input.localDate !== null &&
        input.snapshot !== null
      ) {
        if (aligned) {
          attempts = 0
          lastAttemptKey = null
          clearPending()
        } else {
          if (attempts < MAX_SYSTEM_DATE_RECALIBRATIONS && lastAttemptKey !== key) {
            attempts += 1
            lastAttemptKey = key
            recalibrated = true
            if (isServerDateBehind(input)) scheduleRecheck(input, key)
            actions.retrySystemDate()
            actions.refetchList()
          } else if (attempts < MAX_SYSTEM_DATE_RECALIBRATIONS && isServerDateBehind(input)) {
            // 例如延迟复查因切筛选/加载/StrictMode 清理被取消后仍处于同一不一致组：
            // 不重复立即校准，只重新排上剩余的延迟复查。
            scheduleRecheck(input, key)
          }
        }
      }

      let refreshedForSystem = false
      if (previous !== null && !input.systemBlocked && input.localDate !== null) {
        const sameDate = previous.localDate === input.localDate
        const zoneChangedSameDate =
          sameDate &&
          refetchOnTimeZoneChange &&
          previous.timeZoneKey !== null &&
          input.timeZoneKey !== null &&
          previous.timeZoneKey !== input.timeZoneKey
        const recoveredStale = sameDate && previous.systemStale && !input.systemStale
        if (!recalibrated && (zoneChangedSameDate || recoveredStale)) {
          refreshedForSystem = true
          actions.refetchList()
        }
      }
      previous = { ...input }
      return { recalibrated, refreshedForSystem }
    },
    dispose() {
      disposed = true
      clearPending()
      latestActions = null
      lastInput = null
    },
  }
}
