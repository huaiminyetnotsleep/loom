import { domains, type Database } from '@loom/database/domains'
import { notificationChannels, notificationRecords } from '@loom/database/notifications'
import { daysUntilExpiry } from '@loom/contracts/domains'
import { shouldRemindExpiry, type NotificationContent } from '@loom/contracts/notifications'
import { readNotificationSettings, siteHomeLink } from './service.js'

/** 汇总里最多逐行列出的域名数，超出只追加总数量行（发送核心还会按渠道上限再截）。 */
export const EXPIRY_DIGEST_MAX_LISTED = 50
/** 提醒时刻之后允许补发的最长延迟（6 小时）；超过则跳过，不补发。 */
export const EXPIRY_REMINDER_MAX_LATENESS_MS = 6 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export type DomainExpiryScanSkipReason =
  'disabled' | 'too_late' | 'already_reminded' | 'no_due_domains'

/** 到期扫描返回：跳过时带原因；执行后带提醒所属本地日期、命中数与实际插入或复活的条数。 */
export type DomainExpiryScanResult =
  | { status: 'skipped'; reason: DomainExpiryScanSkipReason }
  | { status: 'completed'; localDate: string; domainCount: number; inserted: number }

const expiryLine = (name: string, daysLeft: number): string => {
  if (daysLeft > 0) return `${name}：还有 ${daysLeft} 天到期`
  if (daysLeft === 0) return `${name}：今天到期`
  return `${name}：已过期 ${-daysLeft} 天`
}

/**
 * 求最近一个不晚于现在的本地提醒时刻：现在的本地时间已过今天的提醒时刻就是今天的，
 * 还没到就是昨天的。返回该提醒时刻所属的本地日期（YYYY-MM-DD）对应的 UTC 时刻。
 */
const latestReminderMoment = (
  nowMs: number,
  tzOffsetMinutes: number,
  reminderHour: number,
  reminderMinute: number,
): { localDate: string; reminderMs: number } => {
  const offsetMs = tzOffsetMinutes * 60_000
  const localMs = nowMs + offsetMs
  const local = new Date(localMs)
  const localDayStartMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  const reminderMinutes = reminderHour * 60 + reminderMinute
  const todayReminderLocalMs = localDayStartMs + reminderMinutes * 60_000
  const targetDayStartLocalMs =
    localMs >= todayReminderLocalMs ? localDayStartMs : localDayStartMs - DAY_MS
  return {
    localDate: new Date(targetDayStartLocalMs).toISOString().slice(0, 10),
    reminderMs: targetDayStartLocalMs + reminderMinutes * 60_000 - offsetMs,
  }
}

/**
 * 到期提醒扫描（可被定时任务用注入的当前时间直接调用）：
 * 1. 总开关关闭 → 跳过，不读域名表；
 * 2. 取最近一个不晚于现在的本地提醒时刻；现在比它晚超过 6 小时 → 跳过（太晚了，不补发）；
 * 3. 通知记录里已有目标提醒时刻所属 UTC 日期的有效汇总（任意渠道，状态
 *    pending/sending/sent/failed）→ 跳过（已经提醒过），不再重算或插入；cancelled 或 expired
 *    的不算，重新入队时由唯一键复活同渠道的旧记录；
 * 4. 剩余天数按目标提醒时刻的 UTC 日期与契约 `daysUntilExpiry` 计算，用 `shouldRemindExpiry`
 *    筛出该提醒日期该提醒的域名；按剩余天数升序拼一条汇总，给每个启用渠道插入或复活一条
 *    待发送记录；事件键同样用目标提醒时刻的 UTC 日期（`expiry:<YYYY-MM-DD>`），同一 UTC 日期
 *    重复扫描（包括改提醒时间或时区后仍落在同一 UTC 日期）由有效记录挡住。准点运行与之后
 *    补发得到同一份内容，每个提醒日期对应唯一的 UTC 日期。
 */
export async function runDomainExpiryScan(
  db: Database,
  now: Date,
): Promise<DomainExpiryScanResult> {
  const nowMs = now.getTime()
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid expiry scan time')
  const settings = await readNotificationSettings(db)
  if (!settings.enabled) return { status: 'skipped', reason: 'disabled' }

  const [reminderHour, reminderMinute] = settings.reminderTime.split(':').map(Number)
  const { localDate, reminderMs } = latestReminderMoment(
    nowMs,
    settings.tzOffset,
    reminderHour,
    reminderMinute,
  )
  if (nowMs - reminderMs > EXPIRY_REMINDER_MAX_LATENESS_MS) {
    return { status: 'skipped', reason: 'too_late' }
  }

  const reminderDate = new Date(reminderMs).toISOString().slice(0, 10)
  const eventKey = `expiry:${reminderDate}`
  const records = notificationRecords(db)
  if (await records.existsByEvent('domain_expiry_digest', eventKey)) {
    return { status: 'skipped', reason: 'already_reminded' }
  }

  const due = (await domains(db).listExpiryCandidates())
    .filter((row) => typeof row.expires_on === 'string' && row.expires_on.length > 0)
    .map((row) => ({ ...row, daysLeft: daysUntilExpiry(row.expires_on, reminderDate) }))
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
  const enabled = await notificationChannels(db).listEnabled()
  const inserted = await records.insertMany(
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
