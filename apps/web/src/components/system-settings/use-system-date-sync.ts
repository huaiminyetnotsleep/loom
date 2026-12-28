import { useEffect, useRef } from 'react'
import { createSystemDateSync, type SystemDateSyncController } from './system-date-sync'

export type SystemDateSyncRefetch = (options?: { cancelRefetch?: boolean }) => unknown

export interface UseSystemDateSyncOptions {
  systemBlocked: boolean
  localDate: string | null
  snapshot: string | null
  snapshotTimeZoneKey?: string | null
  timeZoneKey: string | null
  systemStale: boolean
  retrySystemDate: () => void
  refetchList: SystemDateSyncRefetch
  refetchOnTimeZoneChange?: boolean
}

/**
 * 页面日期/时区同步接线：复用共享控制器并在卸载（含 StrictMode 清理）时取消待执行复查。
 * 立即校准沿用 cancelRefetch: false；延迟复查使用 cancelRefetch: true，确保在途旧请求
 * 不会吞掉唯一一次延迟机会。
 */
export function useSystemDateSync(options: UseSystemDateSyncOptions): void {
  const controllerRef = useRef<SystemDateSyncController | null>(null)
  if (controllerRef.current === null) {
    controllerRef.current = createSystemDateSync({
      refetchOnTimeZoneChange: options.refetchOnTimeZoneChange,
    })
  }
  const controller = controllerRef.current
  const {
    systemBlocked,
    localDate,
    snapshot,
    snapshotTimeZoneKey,
    timeZoneKey,
    systemStale,
    retrySystemDate,
    refetchList,
  } = options

  useEffect(() => {
    controller.sync(
      {
        systemBlocked,
        localDate,
        snapshot,
        snapshotTimeZoneKey,
        timeZoneKey,
        systemStale,
      },
      {
        retrySystemDate,
        refetchList: () => {
          void refetchList({ cancelRefetch: false })
        },
        refetchListFresh: () => {
          void refetchList({ cancelRefetch: true })
        },
      },
    )
  }, [
    controller,
    systemBlocked,
    localDate,
    snapshot,
    snapshotTimeZoneKey,
    timeZoneKey,
    systemStale,
    retrySystemDate,
    refetchList,
  ])

  useEffect(() => () => controller.dispose(), [controller])
}
