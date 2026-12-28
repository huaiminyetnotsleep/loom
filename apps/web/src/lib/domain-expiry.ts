import { daysUntilExpiry, formatExpiryDays } from '@loom/contracts/domains'

export { daysUntilExpiry }

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 将 YYYY-MM-DD 格式化为更易读的 YYYY/MM/DD（纯字符串拆分，无时区偏移）。 */
export function formatDomainDate(isoDate: string): string {
  const match = ISO_DATE_PATTERN.exec(isoDate)
  if (!match) return isoDate
  return `${match[1]}/${match[2]}/${match[3]}`
}

/**
 * 生成到期倒计时文案；expiresOn 与 today（系统生效时区的当地日历日）都是纯日期字符串，
 * 必须显式传入 today，绝不读取浏览器本地日期或 UTC 日期兜底。
 */
export function formatExpiryCountdown(expiresOn: string, today: string): string {
  return formatExpiryDays(daysUntilExpiry(expiresOn, today))
}

/**
 * 计算域名在「注册日 → 到期日」周期内的已走进度（0–100）；
 * 三个日期都按纯日历日计算（不做小时换算或时区转换），
 * 缺少注册日、格式异常或区间无效时返回 null（不渲染进度条）。
 */
export function expiryCycleProgress(
  registeredOn: string | null,
  expiresOn: string,
  today: string,
): number | null {
  if (!registeredOn) return null
  const totalDays = daysUntilExpiry(expiresOn, registeredOn)
  const elapsedDays = daysUntilExpiry(today, registeredOn)
  if (!Number.isFinite(totalDays) || !Number.isFinite(elapsedDays) || totalDays <= 0) return null
  const ratio = (elapsedDays / totalDays) * 100
  return Math.min(100, Math.max(0, Math.round(ratio)))
}
