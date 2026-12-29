import { domains, type Database } from '@loom/database/domains'
import { appSettings, notificationRecords } from '@loom/database/notifications'
import { daysUntilExpiry, formatExpiryDays } from '@loom/contracts/domains'
import {
  NOTIFICATION_REMINDER_TIME_PATTERN,
  shouldRemindExpiry,
  type NotificationContent,
} from '@loom/contracts/notifications'
import {
  addLocalDays,
  localDateAt,
  localDayStart,
  resolveLocalDateTime,
  type EffectiveTimeZone,
} from '@loom/contracts/time-zone'
import {
  resolveEffectiveTimeZoneFromRaw,
  SYSTEM_TIME_ZONE_KEY,
  SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING,
} from '../system-settings/service.js'
import { warnFixed } from '../shared/warn.js'
import { notificationContentWithSiteLink } from './content.js'
import { enqueueToEnabledChannelsWithOutcome } from './enqueue.js'
import { NOTIFICATION_SETTINGS_KEY, parseStoredNotificationSettings } from './service.js'

/** 汇总里最多逐行列出的域名数，超出只追加总数量行（发送核心还会按渠道上限再截）。 */
export const EXPIRY_DIGEST_MAX_LISTED = 50
/** 提醒时刻之后允许补发的最长延迟（6 小时）；超过则跳过，不补发。 */
export const EXPIRY_REMINDER_MAX_LATENESS_MS = 6 * 60 * 60 * 1000
/** 到期提醒事件键的独立命名空间；旧版 `expiry:<UTC 日期>` 记录保留且互不影响。 */
export const EXPIRY_EVENT_KEY_PREFIX = 'expiry:v2:'
/** 向前查找最近一个真实提醒时刻的最大回看天数（覆盖整日缺失等极端日历变化）。 */
const MAX_REMINDER_LOOKBACK_DAYS = 32

export type DomainExpiryScanSkipReason =
  'disabled' | 'too_late' | 'already_reminded' | 'no_due_domains'

/** 到期扫描返回：跳过时带原因；执行后带目标提醒的本地日期、命中数与实际插入或复活的条数。 */
export type DomainExpiryScanResult =
  | { status: 'skipped'; reason: DomainExpiryScanSkipReason }
  | { status: 'completed'; localDate: string; domainCount: number; inserted: number }

export interface ResolvedReminderMoment {
  /**
   * 目标提醒时刻所属的名义本地日期（YYYY-MM-DD）。跨午夜跳时缺口保留名义日期；
   * 多个候选落在同一真实时刻时优先实际存在的本地日期。
   */
  localDate: string
  /** 目标提醒时刻对应的真实 UTC 毫秒。 */
  reminderMs: number
}

const expiryLine = (name: string, daysLeft: number): string =>
  `${name}：${formatExpiryDays(daysLeft)}`

/** 到期候选行的最小字段；扫描与手动今日汇总共用同一筛选、排序口径。 */
export interface ExpiryCandidateRow {
  id: number
  name: string
  expires_on: string
}

export interface DueExpiryDomain extends ExpiryCandidateRow {
  daysLeft: number
}

/**
 * 按给定本地日期筛出命中现行 17 个提醒节点的域名，并按剩余天数升序、编号升序排列。
 * 自动到期扫描与手动「域名到期提醒」共用这一份规则；入参为域名表的到期候选行。
 */
export function selectDueExpiryDomains(
  rows: readonly ExpiryCandidateRow[],
  localDate: string,
): DueExpiryDomain[] {
  return rows
    .filter((row) => typeof row.expires_on === 'string' && row.expires_on.length > 0)
    .map((row) => ({ ...row, daysLeft: daysUntilExpiry(row.expires_on, localDate) }))
    .filter((row) => shouldRemindExpiry(row.daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.id - b.id)
}

/**
 * 生成域名到期汇总内容：标题带命中总数，最多逐行列出前 50 个，超出追加总数行，
 * 设置站点地址时末尾附站点首页链接。自动扫描与手动今日汇总共用同一份文案与截断规则。
 */
export function domainExpiryDigestContent(
  due: readonly DueExpiryDomain[],
  siteUrl: string | null,
): NotificationContent {
  const lines = due
    .slice(0, EXPIRY_DIGEST_MAX_LISTED)
    .map((row) => expiryLine(row.name, row.daysLeft))
  if (due.length > EXPIRY_DIGEST_MAX_LISTED) lines.push(`……等共 ${due.length} 个域名`)
  return notificationContentWithSiteLink(`域名到期提醒（共 ${due.length} 个）`, lines, siteUrl)
}

const validateReminderTime = (reminderTime: string): string => {
  if (!NOTIFICATION_REMINDER_TIME_PATTERN.test(reminderTime)) {
    throw new RangeError('Invalid reminder time')
  }
  return reminderTime
}

/**
 * 在生效时区的当地日历上求最近一个不晚于 `nowMs` 的真实提醒时刻：
 * - 从今天的当地日期起向过去逐日解析 `HH:mm`，不按固定 24 小时回减；
 * - 夏令时向前跳过的时刻按缺口长度顺延（重复小时取第一次出现），整日缺失同样顺延；
 * - 跨午夜跳时按名义提醒日期保留所属日，方便后续按目标提醒日计算剩余天数与事件键；
 * - 多个候选映射到同一真实时刻时优先当地实际存在的日期，避免整日被跳过时凭空多出一条汇总。
 */
export function findLatestReminderMoment(
  nowMs: number,
  timeZone: EffectiveTimeZone,
  reminderTime: string,
): ResolvedReminderMoment {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid expiry scan time')
  const localTime = validateReminderTime(reminderTime)
  const today = localDateAt(nowMs, timeZone)

  const existsOnLocalDate = new Map<string, boolean>()
  const hasLocalDate = (localDate: string): boolean => {
    const cached = existsOnLocalDate.get(localDate)
    if (cached !== undefined) return cached
    const exists = localDateAt(localDayStart(localDate, timeZone), timeZone) === localDate
    existsOnLocalDate.set(localDate, exists)
    return exists
  }

  let best: ResolvedReminderMoment | null = null
  let bestExists = false
  for (let offset = 0; offset <= MAX_REMINDER_LOOKBACK_DAYS; offset += 1) {
    const localDate = addLocalDays(today, -offset)
    const reminderMs = resolveLocalDateTime(localDate, localTime, timeZone).getTime()
    if (reminderMs > nowMs) continue
    if (best === null) {
      best = { localDate, reminderMs }
      bestExists = hasLocalDate(localDate)
      continue
    }
    if (reminderMs > best.reminderMs) {
      best = { localDate, reminderMs }
      bestExists = hasLocalDate(localDate)
      continue
    }
    if (reminderMs === best.reminderMs) {
      const exists = hasLocalDate(localDate)
      if (!bestExists && exists) {
        best = { localDate, reminderMs }
        bestExists = exists
      }
      continue
    }
    break
  }
  if (best === null) throw new RangeError('Unable to resolve reminder moment')
  return best
}

export type DomainExpiryScanFailureCode =
  'settings_corrupted' | 'timezone_corrupted' | 'timezone_unavailable' | 'storage_error'

/**
 * 带结构化结果的到期扫描：除公开结果外，保留跳过 / 失败时的目标名义本地日期与已知命中数，
 * 以及已完成时的启用渠道数（区分「没有启用渠道」与并发入队冲突）。不保存异常文本。
 */
export type DomainExpiryScanDetailedResult =
  | { status: 'skipped'; reason: 'disabled' }
  | {
      status: 'skipped'
      reason: Exclude<DomainExpiryScanSkipReason, 'disabled'>
      localDate: string
    }
  | {
      status: 'completed'
      localDate: string
      domainCount: number
      inserted: number
      enabledChannels: number
    }
  | {
      status: 'failed'
      error: DomainExpiryScanFailureCode
      localDate: string | null
      domainCount: number | null
    }

const failureCauses = new WeakMap<object, unknown>()

const failedScan = (
  error: DomainExpiryScanFailureCode,
  localDate: string | null,
  domainCount: number | null,
  cause?: unknown,
): DomainExpiryScanDetailedResult => {
  const result: DomainExpiryScanDetailedResult = {
    status: 'failed',
    error,
    localDate,
    domainCount,
  }
  if (cause !== undefined) failureCauses.set(result, cause)
  return result
}

/**
 * 到期提醒扫描（可被定时任务用注入的当前时间直接调用）：
 * 1. 总开关关闭 → 跳过，不读时区与域名表；
 * 2. 每次扫描只读取一份设置与一份生效时区（全局 IANA/UTC，或只读兼容旧设置的固定偏移）；
 *    设置损坏、时区损坏或暂不可读时返回可辨别失败原因，不猜测时区也不写入；
 * 3. 按配置时区求最近一个不晚于现在的真实提醒时刻；现在比它晚超过 6 小时 → 跳过（太晚了，不补发）；
 * 4. 通知记录里已有目标提醒本地日期的新版事件键（任意渠道，状态
 *    pending/sending/sent/failed）→ 跳过（已经提醒过），不再重算或插入；cancelled 或 expired
 *    的不算，重新入队时由唯一键复活同渠道的旧记录；
 * 5. 剩余天数与汇总内容按目标提醒时刻的系统本地日期计算，用 `shouldRemindExpiry` 筛出该提醒
 *    日期该提醒的域名；按剩余天数升序拼一条汇总，给每个启用渠道插入或复活一条待发送记录。
 *    事件键使用独立命名空间 `expiry:v2:<YYYY-MM-DD>`，与旧版 `expiry:<UTC 日期>` 记录互不影响；
 *    同一本地提醒日期重复扫描（含改提醒时间或地区后仍落在同一提醒日期）由有效记录挡住。
 */
export async function runDomainExpiryScanDetailed(
  db: Database,
  now: Date,
): Promise<DomainExpiryScanDetailedResult> {
  const nowMs = now.getTime()
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid expiry scan time')
  let localDate: string | null = null
  let domainCount: number | null = null
  try {
    // 通知设置与全局时区必须来自同一条 SELECT 的同一快照，避免两次读之间经 API 修改后
    // 混搭从未保存过的旧 HH:mm + 新时区；两个键都缺失时仍能在单次读取里区分。
    let systemRaw: string | null
    let notificationRaw: string | null
    try {
      ;[systemRaw, notificationRaw] = await appSettings(db).getPair(
        SYSTEM_TIME_ZONE_KEY,
        NOTIFICATION_SETTINGS_KEY,
      )
    } catch {
      warnFixed(SYSTEM_TIME_ZONE_STORAGE_FAILURE_WARNING)
      return failedScan('timezone_unavailable', null, null)
    }
    let settings: ReturnType<typeof parseStoredNotificationSettings>
    try {
      settings = parseStoredNotificationSettings(notificationRaw)
    } catch (error) {
      return failedScan('settings_corrupted', null, null, error)
    }
    if (!settings.enabled) return { status: 'skipped', reason: 'disabled' }

    const zoneResult = resolveEffectiveTimeZoneFromRaw(systemRaw, notificationRaw)
    if (!zoneResult.ok) {
      return failedScan(
        zoneResult.error === 'system_timezone_corrupted'
          ? 'timezone_corrupted'
          : 'timezone_unavailable',
        null,
        null,
      )
    }

    let moment: ResolvedReminderMoment
    try {
      moment = findLatestReminderMoment(nowMs, zoneResult.value, settings.reminderTime)
    } catch (error) {
      return failedScan('timezone_unavailable', null, null, error)
    }
    const targetLocalDate = moment.localDate
    localDate = targetLocalDate
    if (nowMs - moment.reminderMs > EXPIRY_REMINDER_MAX_LATENESS_MS) {
      return { status: 'skipped', reason: 'too_late', localDate: targetLocalDate }
    }

    const eventKey = `${EXPIRY_EVENT_KEY_PREFIX}${targetLocalDate}`
    const records = notificationRecords(db)
    if (await records.existsByEvent('domain_expiry_digest', eventKey)) {
      return { status: 'skipped', reason: 'already_reminded', localDate: targetLocalDate }
    }

    const due = selectDueExpiryDomains(await domains(db).listExpiryCandidates(), targetLocalDate)
    if (due.length === 0) {
      return { status: 'skipped', reason: 'no_due_domains', localDate: targetLocalDate }
    }
    domainCount = due.length

    const content = domainExpiryDigestContent(due, settings.siteUrl)

    const nowIso = new Date(nowMs).toISOString()
    const enqueued = await enqueueToEnabledChannelsWithOutcome(
      db,
      'domain_expiry_digest',
      eventKey,
      content,
      nowIso,
    )
    return {
      status: 'completed',
      localDate: targetLocalDate,
      domainCount,
      inserted: enqueued.inserted,
      enabledChannels: enqueued.enabledChannels,
    }
  } catch (error) {
    return failedScan('storage_error', localDate, domainCount, error)
  }
}

/**
 * 到期提醒扫描的既有公开入口：返回精简结果，失败时抛出与既有调用方兼容的固定错误。
 */
export async function runDomainExpiryScan(
  db: Database,
  now: Date,
): Promise<DomainExpiryScanResult> {
  const detailed = await runDomainExpiryScanDetailed(db, now)
  if (detailed.status === 'failed') {
    const cause = failureCauses.get(detailed)
    if (cause !== undefined) throw cause
    if (detailed.error === 'settings_corrupted') {
      throw new Error('notification_settings_corrupted')
    }
    if (detailed.error === 'timezone_corrupted' || detailed.error === 'timezone_unavailable') {
      throw new Error('expiry_scan_timezone_unavailable')
    }
    throw new Error('expiry_scan_storage_error')
  }
  if (detailed.status === 'completed') {
    return {
      status: 'completed',
      localDate: detailed.localDate,
      domainCount: detailed.domainCount,
      inserted: detailed.inserted,
    }
  }
  return { status: 'skipped', reason: detailed.reason }
}
