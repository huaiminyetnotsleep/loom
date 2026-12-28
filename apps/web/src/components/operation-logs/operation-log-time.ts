/**
 * 操作日志时间展示：统一按系统生效时区格式化（每条记录按发生时刻在该时区的
 * 实际偏移计算，历史记录跨夏令时也使用当时的偏移；固定偏移不经过地区推断），
 * 详情同时给出偏移标签与 UTC 完整时间；列表只取当地时间；时区缺失或无效时不回退宿主时区。
 */

import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { formatZonedClock } from '@/components/system-settings/time-zone-clock'

export interface OperationLogTimeDetail {
  /** 本地时间 `YYYY-MM-DD HH:mm:ss`。 */
  local: string
  /** 对应的 UTC 时间；无法解析为 null。 */
  utc: string | null
  /** 该时刻的本地时区偏移文案，如 `UTC+08:00`；无法计算时为「—」。 */
  timezone: string
}

const pad2 = (value: number) => String(value).padStart(2, '0')
const pad4 = (value: number) => String(value).padStart(4, '0')

/** 解析 ISO 时间；非法输入返回 null，避免页面显示 Invalid Date。 */
function parseInstant(iso: string): Date | null {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

/** 时区偏移文案：UTC+08:00 / UTC-05:00 / UTC+00:00 / UTC+05:30 / UTC+05:45。 */
export function formatOperationLogOffset(offsetMinutes: number): string {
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

/** 详情中的完整时间信息：该时刻在系统时区下的本地时间、对应 UTC 时间与实际偏移。 */
export function describeOperationLogTime(
  iso: string,
  timeZone: EffectiveTimeZone | null,
): OperationLogTimeDetail {
  const date = parseInstant(iso)
  if (date === null) {
    return { local: '—', utc: null, timezone: '—' }
  }
  const utc = formatUtcTime(date)
  if (timeZone === null) {
    return { local: '—', utc, timezone: '—' }
  }
  const clock = formatZonedClock(date, timeZone)
  if (clock === null) {
    return { local: '—', utc, timezone: '—' }
  }
  return {
    local: clock.fullText,
    utc,
    timezone: formatOperationLogOffset(clock.offsetMinutes),
  }
}

/** 列表、卡片与详情标题中的本地时间文本；时区或时间不可用时显示占位符。 */
export function formatOperationLogTime(iso: string, timeZone: EffectiveTimeZone | null): string {
  if (timeZone === null) return '—'
  const date = parseInstant(iso)
  if (date === null) return '—'
  return formatZonedClock(date, timeZone)?.fullText ?? '—'
}
