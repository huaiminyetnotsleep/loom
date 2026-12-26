import { domains, type Database } from '@loom/database/domains'
import { notificationChannels, notificationRecords } from '@loom/database/notifications'
import { daysUntilExpiry } from '@loom/contracts/domains'
import { shouldRemindExpiry, type NotificationContent } from '@loom/contracts/notifications'
import { readNotificationSettings, siteHomeLink } from './service.js'

/** 汇总里最多逐行列出的域名数，超出只追加总数量行（发送核心还会按渠道上限再截）。 */
export const EXPIRY_DIGEST_MAX_LISTED = 50

/** 到期扫描返回：跳过时带原因；执行后带本地日期、命中数与实际插入（未被唯一键跳过）的条数。 */
export type DomainExpiryScanResult =
  | { status: 'skipped'; reason: 'disabled' | 'before_reminder_time' | 'no_due_domains' }
  | { status: 'completed'; localDate: string; domainCount: number; inserted: number }

const expiryLine = (name: string, daysLeft: number): string => {
  if (daysLeft > 0) return `${name}：还有 ${daysLeft} 天到期`
  if (daysLeft === 0) return `${name}：今天到期`
  return `${name}：已过期 ${-daysLeft} 天`
}

/**
 * 每日到期提醒扫描（可被定时任务用注入的当前时间直接调用）：
 * 1. 总开关关闭 → 跳过；
 * 2. 按设置的时区偏移把 `now` 换成本地日期与时分（UTC 取法），未到提醒时间 → 跳过；
 * 3. 剩余天数按 `now` 的 UTC 日期与契约 `daysUntilExpiry` 计算，用 `shouldRemindExpiry`
 *    筛出今天该提醒的域名；
 * 4. 按剩余天数升序拼一条汇总，给每个启用的渠道插一条待发送记录；同一天重复扫描由
 *    `(channel_id, event_key)` 唯一键去重，不会重复发送。
 */
export async function runDomainExpiryScan(
  db: Database,
  now: Date,
): Promise<DomainExpiryScanResult> {
  const nowMs = now.getTime()
  if (Number.isNaN(nowMs)) throw new RangeError('Invalid expiry scan time')
  const settings = await readNotificationSettings(db)
  if (!settings.enabled) return { status: 'skipped', reason: 'disabled' }

  const local = new Date(nowMs + settings.tzOffset * 60_000)
  const localDate = local.toISOString().slice(0, 10)
  const [reminderHour, reminderMinute] = settings.reminderTime.split(':').map(Number)
  const localMinutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  if (localMinutes < reminderHour * 60 + reminderMinute)
    return { status: 'skipped', reason: 'before_reminder_time' }

  const today = now.toISOString().slice(0, 10)
  const due = (await domains(db).listExpiryCandidates())
    .filter((row) => typeof row.expires_on === 'string' && row.expires_on.length > 0)
    .map((row) => ({ ...row, daysLeft: daysUntilExpiry(row.expires_on, today) }))
    .filter((row) => shouldRemindExpiry(row.daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.id - b.id)
  if (due.length === 0) return { status: 'skipped', reason: 'no_due_domains' }

  const lines = due
    .slice(0, EXPIRY_DIGEST_MAX_LISTED)
    .map((row) => expiryLine(row.name, row.daysLeft))
  if (due.length > EXPIRY_DIGEST_MAX_LISTED) lines.push(`……等共 ${due.length} 个域名`)
  const homeLink = siteHomeLink(settings.siteUrl)
  const content: NotificationContent = {
    title: `域名到期提醒（共 ${due.length} 个）`,
    lines,
    ...(homeLink === null ? {} : { url: homeLink }),
  }

  const nowIso = new Date(nowMs).toISOString()
  const eventKey = `expiry:${localDate}`
  const enabled = await notificationChannels(db).listEnabled()
  const inserted = await notificationRecords(db).insertMany(
    enabled.map((channel) => ({
      channel_id: channel.id,
      event_type: 'domain_expiry_digest',
      event_key: eventKey,
      payload: content,
      next_attempt_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })),
  )
  return { status: 'completed', localDate, domainCount: due.length, inserted: inserted.length }
}
