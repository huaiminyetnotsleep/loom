import { zonedDateTimeAt, type EffectiveTimeZone } from '@loom/contracts/time-zone'
import { formatUtcOffset } from './time-zone-options'

export interface ZonedClockDisplay {
  readonly localDate: string
  readonly timeText: string
  readonly fullText: string
  readonly offsetMinutes: number
  readonly offsetLabel: string
}

const pad2 = (value: number) => String(value).padStart(2, '0')

/**
 * 把真实时刻格式化为生效时区下的墙钟显示（`YYYY-MM-DD HH:mm:ss` 与 UTC 偏移）。
 * 按实际时刻处理夏令时；固定偏移不经过地区推断。无法计算时返回 null。
 */
export function formatZonedClock(
  instant: Date | number,
  timeZone: EffectiveTimeZone,
): ZonedClockDisplay | null {
  try {
    const parts = zonedDateTimeAt(instant, timeZone)
    const timeText = `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`
    return {
      localDate: parts.localDate,
      timeText,
      fullText: `${parts.localDate} ${timeText}`,
      offsetMinutes: parts.offsetMinutes,
      offsetLabel: formatUtcOffset(parts.offsetMinutes),
    }
  } catch {
    return null
  }
}
