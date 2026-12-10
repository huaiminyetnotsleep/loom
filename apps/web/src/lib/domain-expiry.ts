const DAY_MS = 24 * 60 * 60 * 1000

/** 返回当前 UTC 日期，格式 YYYY-MM-DD；与后端状态推导使用同一口径。 */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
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
