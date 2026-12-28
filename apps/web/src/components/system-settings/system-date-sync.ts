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
}

export interface SystemDateSyncTransition {
  recalibrated: boolean
  refreshedForSystem: boolean
}

export interface SystemDateSyncOptions {
  /**
   * 生效时区变化但当地日期未变时是否显式重取列表。
   * 列表查询键若已包含生效时区、变键会自动重取时可关闭（默认 true）。
   */
  refetchOnTimeZoneChange?: boolean
}

export interface SystemDateSyncController {
  sync: (input: SystemDateSyncInput, actions: SystemDateSyncActions) => SystemDateSyncTransition
}

/** 每个客户端日期最多主动重新校准的次数；结果对齐后重置，避免无限重取。 */
export const MAX_SYSTEM_DATE_RECALIBRATIONS = 2

/**
 * 页面日期/时区同步策略（纯状态机，便于确定性测试）：
 * 1. 客户端日期或生效时区与服务端快照不一致（例如客户端刚过零点而响应仍是旧日、
 *    或其它窗口切区后本窗口缓存未更新）时，对同一组不一致快照最多主动重试系统设置
 *    并重取列表两次；对齐后重置计数。
 * 2. 生效时区变化但客户端当地日期未变（列表查询键可能不变）时重取列表；
 *    系统设置从 stale 恢复且日期未变时也重取列表，避免一直停在旧设置下的结果。
 * 3. 所有重取都是有界的；React Query 自身的聚焦/重连刷新仍可继续校准。
 */
export function createSystemDateSync(
  options: SystemDateSyncOptions = {},
): SystemDateSyncController {
  const refetchOnTimeZoneChange = options.refetchOnTimeZoneChange ?? true
  let attemptedDate: string | null = null
  let attempts = 0
  let lastAttemptKey: string | null = null
  let previous: SystemDateSyncInput | null = null

  return {
    sync(input, actions) {
      let recalibrated = false
      if (!input.systemBlocked && input.localDate !== null && input.snapshot !== null) {
        if (input.localDate !== attemptedDate) {
          attemptedDate = input.localDate
          attempts = 0
          lastAttemptKey = null
        }
        const snapshotZoneMatches =
          input.snapshotTimeZoneKey === undefined ||
          input.snapshotTimeZoneKey === null ||
          input.timeZoneKey === null ||
          input.snapshotTimeZoneKey === input.timeZoneKey
        if (input.snapshot === input.localDate && snapshotZoneMatches) {
          attempts = 0
          lastAttemptKey = null
        } else {
          const key = `${input.localDate}|${input.snapshot}|${input.snapshotTimeZoneKey ?? ''}`
          if (attempts < MAX_SYSTEM_DATE_RECALIBRATIONS && lastAttemptKey !== key) {
            attempts += 1
            lastAttemptKey = key
            recalibrated = true
            actions.retrySystemDate()
            actions.refetchList()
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
  }
}
