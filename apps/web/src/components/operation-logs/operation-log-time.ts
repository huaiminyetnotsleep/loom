/**
 * 操作日志时间展示：按每条记录发生时刻的实际本地时区偏移呈现（历史记录跨夏令时
 * 也使用当时的偏移），详情同时给出时区标签与 UTC 完整时间。
 */

export interface OperationLogTimeDetail {
  /** 本地时间 `YYYY-MM-DD HH:mm:ss`。 */
  local: string
  /** 对应的 UTC 时间；无法解析为 null。 */
  utc: string | null
  /** 该时刻的本地时区偏移文案，如 `UTC+08:00`；无法解析时为「—」。 */
  timezone: string
}

interface WallClockTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const pad2 = (value: number) => String(value).padStart(2, '0')
const pad4 = (value: number) => String(value).padStart(4, '0')

/** 解析 ISO 时间；非法输入返回 null，避免页面显示 Invalid Date。 */
function parseInstant(iso: string): Date | null {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * 取某一时刻在目标时区（默认浏览器本地时区）的墙上时间。
 * 偏移由 Intl 按该时刻的夏令时规则计算，不会拿当前时刻的偏移套用到历史记录上。
 */
function wallClockAt(date: Date, timeZone?: string): WallClockTime {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of formatter.formatToParts(date)) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value)
        break
      case 'minute':
        minute = Number(part.value)
        break
      case 'second':
        second = Number(part.value)
        break
    }
  }
  return { year, month, day, hour, minute, second }
}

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

function formatWallClock(wall: WallClockTime): string {
  return `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)} ${pad2(wall.hour)}:${pad2(wall.minute)}:${pad2(wall.second)}`
}

/** 格式化 UTC 时间 `YYYY-MM-DD HH:mm:ss`；传入的必须是有效时刻。 */
function formatUtcTime(date: Date): string {
  return `${pad4(date.getUTCFullYear())}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`
}

/**
 * 按浏览器本地时区（或指定的 IANA 时区）格式化操作时间，偏移取 occurred_at
 * 该时刻的实际值；无效输入返回「—」，不显示原始异常。
 */
export function formatOperationLogLocalTime(iso: string, timeZone?: string): string {
  const date = parseInstant(iso)
  if (date === null) return '—'
  return formatWallClock(wallClockAt(date, timeZone))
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
