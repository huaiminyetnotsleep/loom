/**
 * 操作日志时间展示：按每条记录发生时刻的实际本地时区偏移呈现（历史记录跨夏令时
 * 也使用当时的偏移），详情同时给出时区标签与 UTC 完整时间。
 */

import { formatWallClock, parseInstant, wallClockAt, type WallClockTime } from '@/lib/local-time'

export interface OperationLogTimeDetail {
  /** 本地时间 `YYYY-MM-DD HH:mm:ss`。 */
  local: string
  /** 对应的 UTC 时间；无法解析为 null。 */
  utc: string | null
  /** 该时刻的本地时区偏移文案，如 `UTC+08:00`；无法解析时为「—」。 */
  timezone: string
}

const pad2 = (value: number) => String(value).padStart(2, '0')
const pad4 = (value: number) => String(value).padStart(4, '0')

/** 该时刻的本地偏移（东为正，分钟）：墙上时间与同一时刻 UTC 的差值。 */
function offsetMinutesAt(date: Date, wall: WallClockTime): number {
  const wallAsUtc = new Date(0)
  wallAsUtc.setUTCFullYear(wall.year, wall.month - 1, wall.day)
  wallAsUtc.setUTCHours(wall.hour, wall.minute, wall.second, 0)
  const instantSeconds = Math.floor(date.getTime() / 1000) * 1000
  return Math.round((wallAsUtc.getTime() - instantSeconds) / 60_000)
}

/** 时区偏移文案：UTC+08:00 / UTC-05:00 / UTC+00:00 / UTC+05:30。 */
function formatTimezoneOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60)
  const minutes = absolute % 60
  return `UTC${sign}${pad2(hours)}:${pad2(minutes)}`
}

/** 格式化 UTC 时间 `YYYY-MM-DD HH:mm:ss`；传入的必须是有效时刻。 */
function formatUtcTime(date: Date): string {
  return `${pad4(date.getUTCFullYear())}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`
}

/** 详情中的完整时间信息：该时刻的本地时间、对应 UTC 时间与实际时区偏移。 */
export function describeOperationLogTime(iso: string, timeZone?: string): OperationLogTimeDetail {
  const date = parseInstant(iso)
  if (date === null) {
    return { local: '—', utc: null, timezone: '—' }
  }
  const wall = wallClockAt(date, timeZone)
  return {
    local: formatWallClock(wall),
    utc: formatUtcTime(date),
    timezone: formatTimezoneOffset(offsetMinutesAt(date, wall)),
  }
}
