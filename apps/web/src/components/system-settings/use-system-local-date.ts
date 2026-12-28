import { useEffect, useState } from 'react'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import {
  createLocalDayRefresh,
  localDateAtSafe,
  subscribeBrowserRefresh,
  type LocalDayRefresh,
} from './system-calendar'
import { effectiveTimeZoneKey } from './time-zone-options'
import { useSystemTimeZone, type SystemTimeZoneState } from './use-system-settings'

interface LocalDateSnapshot {
  key: string
  date: string | null
}

/**
 * 指定生效时区下的系统当地自然日：
 * - 只在挂载、时区变化、下一个当地自然日边界、重新聚焦/页面可见/休眠恢复时重新计算，
 *   不按固定 24 小时循环，也不会每秒更新；
 * - 时区或日期变化时取消旧定时器与事件订阅；
 * - 时区为 null（尚未加载或读取失败）时返回 null，不使用浏览器时区或 UTC 兜底。
 */
export function useLocalCalendarDate(timeZone: EffectiveTimeZone | null): string | null {
  const zoneKey = effectiveTimeZoneKey(timeZone)
  const [snapshot, setSnapshot] = useState<LocalDateSnapshot>(() => ({
    key: zoneKey,
    date: localDateAtSafe(Date.now(), timeZone),
  }))

  const currentDate =
    snapshot.key === zoneKey ? snapshot.date : localDateAtSafe(Date.now(), timeZone)

  useEffect(() => {
    let refreshController: LocalDayRefresh | null = null
    refreshController = createLocalDayRefresh({
      timeZone,
      onChange: (date) => {
        setSnapshot((previous) =>
          previous.key === zoneKey && previous.date === date ? previous : { key: zoneKey, date },
        )
      },
      subscribe: subscribeBrowserRefresh,
    })
    return () => {
      refreshController?.dispose()
    }
    // zoneKey 已唯一表达 timeZone 的值变化；仅此依赖可避免同值新对象重排定时器。
  }, [zoneKey])

  return currentDate
}

export interface SystemLocalDateState extends SystemTimeZoneState {
  /** 系统生效时区下的当地纯日期 `YYYY-MM-DD`；未就绪或失败时为 null。 */
  localDate: string | null
}

/**
 * 后续任务 4/5 接入自然日业务（到期提醒、按天统计等）的统一入口：
 * 同时提供系统生效时区、加载/失败状态、重试与随自然日/时区/休眠恢复刷新的当地日期。
 */
export function useSystemLocalDate(): SystemLocalDateState {
  const system = useSystemTimeZone()
  const localDate = useLocalCalendarDate(system.timeZone)
  return {
    ...system,
    localDate: system.status === 'ready' ? localDate : null,
  }
}
