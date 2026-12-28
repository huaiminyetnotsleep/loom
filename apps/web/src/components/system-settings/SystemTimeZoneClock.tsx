import { useEffect, useState } from 'react'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { formatZonedClock } from './time-zone-clock'

const CLOCK_TICK_MS = 1000

/** 仅时钟组件使用的每秒更新状态；页面与全站其他组件不随秒重渲染。 */
function useTickingNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const sync = () => setNow(Date.now())
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') sync()
    }
    const timer = setInterval(sync, CLOCK_TICK_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [])
  return now
}

export interface SystemTimeZoneClockProps {
  timeZone: EffectiveTimeZone | null
}

/** 指定生效时区下的当前时间预览；草稿态由外层标注，组件本身不写回任何全局状态。 */
export function SystemTimeZoneClock({ timeZone }: SystemTimeZoneClockProps) {
  const now = useTickingNow()
  if (timeZone === null) return null
  const display = formatZonedClock(now, timeZone)
  if (display === null) {
    return <p className="text-sm text-muted-foreground">无法显示该时区的时间</p>
  }
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <p className="text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
        {display.fullText}
      </p>
      <span className="text-sm text-muted-foreground tabular-nums">{display.offsetLabel}</span>
    </div>
  )
}
