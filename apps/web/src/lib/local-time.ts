/**
 * 本地时间展示工具：按某一时刻的实际本地时区偏移呈现（历史时刻跨夏令时也使用当时的偏移）。
 */

export interface WallClockTime {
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
export function parseInstant(iso: string): Date | null {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * 取某一时刻在目标时区（默认浏览器本地时区）的墙上时间。
 * 偏移由 Intl 按该时刻的夏令时规则计算，不会拿当前时刻的偏移套用到历史记录上。
 */
export function wallClockAt(date: Date, timeZone?: string): WallClockTime {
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

export function formatWallClock(wall: WallClockTime): string {
  return `${pad4(wall.year)}-${pad2(wall.month)}-${pad2(wall.day)} ${pad2(wall.hour)}:${pad2(wall.minute)}:${pad2(wall.second)}`
}

/**
 * 按浏览器本地时区（或指定的 IANA 时区）格式化时间，偏移取传入时刻的实际值；
 * 无效输入返回「—」，不显示原始异常。
 */
export function formatOperationLogLocalTime(iso: string, timeZone?: string): string {
  const date = parseInstant(iso)
  if (date === null) return '—'
  return formatWallClock(wallClockAt(date, timeZone))
}
