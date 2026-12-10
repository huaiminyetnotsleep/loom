import { todayUtc } from '@loom/contracts/domains'

const DAY_MS = 24 * 60 * 60 * 1000
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 将 YYYY-MM-DD 格式化为更易读的 YYYY/MM/DD（纯字符串拆分，无时区偏移）。 */
export function formatDomainDate(isoDate: string): string {
  const match = ISO_DATE_PATTERN.exec(isoDate)
  if (!match) return isoDate
  return `${match[1]}/${match[2]}/${match[3]}`
}

/** 按 UTC 日历日期计算到期日相对今天的天数：负数表示已过期。 */
export function daysUntilExpiry(expiresOn: string, today: string = todayUtc()): number {
  const expiresAt = Date.parse(`${expiresOn}T00:00:00Z`)
  const todayAt = Date.parse(`${today}T00:00:00Z`)
  return Math.round((expiresAt - todayAt) / DAY_MS)
}

/** 生成到期倒计时文案；日期均按 UTC 计算，与「到期当天不算过期」一致。 */
export function formatExpiryCountdown(expiresOn: string, today: string = todayUtc()): string {
  const days = daysUntilExpiry(expiresOn, today)
  if (days < 0) return `已过期 ${Math.abs(days)} 天`
  if (days === 0) return '今天到期'
  return `还有 ${days} 天到期`
}
