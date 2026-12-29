import {
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_RETRY_DELAYS_MS,
  NOTIFICATION_TTL_MS,
  notificationContentSchema,
  type NotificationContent,
  type NotificationErrorCode,
  type NotificationSettings,
} from '@loom/contracts/notifications'
import type { Database } from '@loom/database/domains'
import {
  appSettings,
  notificationChannels,
  notificationRecords,
  type NotificationRawRecord,
  type NotificationRecordsRepository,
  type NotificationReleaseOutcome,
} from '@loom/database/notifications'
import { sendNotification, type NotificationSendResult } from './sender.js'
import { NOTIFICATION_SETTINGS_KEY, parseStoredNotificationSettings } from './service.js'
import { warnFixed } from '../shared/warn.js'

/** 写操作成功后在后台派发时每批最多处理的记录数。 */
export const NOTIFICATION_POST_WRITE_DISPATCH_LIMIT = 10
/** 写操作成功后在后台派发的整轮上限（三批，每批最多 10 条）。 */
export const NOTIFICATION_POST_WRITE_DISPATCH_MAX_TOTAL = 30
/** 定时任务一轮最多派发的记录数。 */
export const NOTIFICATION_SCHEDULED_DISPATCH_LIMIT = 20
/** 通知记录保留时长（30 天）。 */
export const NOTIFICATION_RECORD_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** 单次清理最多删除的通知记录数。 */
export const NOTIFICATION_RECORD_CLEANUP_LIMIT = 10_000

/** 派发开始时读取设置失败（数据库错误或设置损坏）的唯一固定告警。 */
export const NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING = '通知派发读取设置失败，本轮跳过'
/** 发送核心同步抛错（编程错误或记录数据损坏）的唯一固定告警，不含记录内容。 */
export const NOTIFICATION_DISPATCH_SEND_FAILURE_WARNING = '通知派发发送异常，记录已记为永久失败'
/** 已认领记录的通知内容解析失败时的固定告警，不含记录内容。 */
export const NOTIFICATION_DISPATCH_PAYLOAD_FAILURE_WARNING = '通知派发记录内容无效，已记为永久失败'
/** 单条记录处理过程中出现意外错误的唯一固定告警。 */
export const NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING = '通知派发处理记录时发生异常'
/** 写操作成功后的后台派发整体失败时的唯一固定告警。 */
export const NOTIFICATION_POST_WRITE_DISPATCH_FAILURE_WARNING = '写操作后的后台通知派发失败'

export type NotificationDispatchSkipReason = 'disabled' | 'settings_unavailable'

export interface NotificationDispatchStats {
  sent: number
  failed: number
  retried: number
  expired: number
  skipped: number
}

/** 定时详细派发统计：在既有结果计数外单独记录处理异常条数，旧计数含义不变。 */
export interface NotificationDispatchDetailedStats extends NotificationDispatchStats {
  processing_errors: number
}

export type NotificationDispatchResult =
  | { status: 'skipped'; reason: NotificationDispatchSkipReason }
  | ({ status: 'completed' } & NotificationDispatchStats)

/** 派发结果的结构化诊断：区分设置损坏与暂不可用，失败不再伪装成正常跳过。 */
export type NotificationDispatchDetailedResult =
  | { status: 'skipped'; reason: 'disabled' }
  | { status: 'failed'; error: 'settings_corrupted' | 'settings_unavailable' }
  | ({ status: 'completed' } & NotificationDispatchDetailedStats)

export interface DispatchNotificationsOptions {
  /** 本轮最多从待发送记录里取多少条。 */
  limit: number
  /** 发送通知用的 fetch；缺省用全局 fetch。 */
  fetch?: typeof fetch
}

export interface DispatchNotificationsInBatchesOptions {
  /** 每批最多取多少条。 */
  batchSize: number
  /** 整轮总共最多处理多少条。 */
  maxTotal: number
  /** 发送通知用的 fetch；缺省用全局 fetch。 */
  fetch?: typeof fetch
}

type DeliveryOutcome = 'sent' | 'failed' | 'retried' | 'skipped' | 'error'

const assertValidTime = (now: Date, message: string): number => {
  const ms = now.getTime()
  if (!Number.isFinite(ms)) throw new RangeError(message)
  return ms
}

/** 第 n 次尝试失败后的等待时长：基础延迟与对方要求的等待时间取较大值。 */
const retryDelayMs = (attempts: number, retryAfterMs?: number): number => {
  const base = NOTIFICATION_RETRY_DELAYS_MS[attempts - 1] ?? 0
  const requested =
    retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : 0
  return Math.max(base, requested)
}

const failClaimed = async (
  records: NotificationRecordsRepository,
  claimed: NotificationRawRecord,
  error: NotificationErrorCode,
  nowIso: string,
): Promise<DeliveryOutcome> => {
  const marked = await records.markFailed(claimed.id, claimed.attempts, error, nowIso)
  return marked ? 'failed' : 'skipped'
}

/** 把已认领记录的原始 payload 文本按当前通知内容契约解析；失败返回 null。 */
const parseClaimedContent = (payload: string): NotificationContent | null => {
  let value: unknown
  try {
    value = JSON.parse(payload)
  } catch {
    return null
  }
  const parsed = notificationContentSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * 处理一条已认领的记录：取渠道、调用发送核心，再按结果更新状态。
 * 失败状态只认发送结果里的 `retryable`；所有更新都带上本次认领的尝试序号。
 * 任何异常都被接住并输出固定告警，不影响同批其它记录。
 */
const deliverClaimed = async (
  db: Database,
  records: NotificationRecordsRepository,
  claimed: NotificationRawRecord,
  nowMs: number,
  nowIso: string,
  fetchImpl?: typeof fetch,
): Promise<DeliveryOutcome> => {
  try {
    const content = parseClaimedContent(claimed.payload)
    if (content === null) {
      warnFixed(NOTIFICATION_DISPATCH_PAYLOAD_FAILURE_WARNING)
      return await failClaimed(records, claimed, 'unknown', nowIso)
    }

    const channel = await notificationChannels(db).get(claimed.channel_id)
    if (!channel) return await failClaimed(records, claimed, 'invalid_config', nowIso)

    let result: NotificationSendResult
    try {
      result = await sendNotification({
        db,
        type: channel.type,
        configEncrypted: channel.config_encrypted,
        content,
        eventId: `notification-${claimed.id}`,
        eventType: claimed.event_type,
        createdAt: claimed.created_at,
        now: nowIso,
        fetch: fetchImpl,
      })
    } catch {
      warnFixed(NOTIFICATION_DISPATCH_SEND_FAILURE_WARNING)
      return await failClaimed(records, claimed, 'unknown', nowIso)
    }

    if (result.ok) {
      const marked = await records.markSent(claimed.id, claimed.attempts, nowIso)
      return marked ? 'sent' : 'skipped'
    }

    if (!result.retryable || claimed.attempts >= NOTIFICATION_MAX_ATTEMPTS) {
      return await failClaimed(records, claimed, result.error, nowIso)
    }

    const retryAtMs = nowMs + retryDelayMs(claimed.attempts, result.retryAfterMs)
    const deadlineMs = Date.parse(claimed.created_at) + NOTIFICATION_TTL_MS
    if (!Number.isFinite(deadlineMs) || retryAtMs >= deadlineMs) {
      return await failClaimed(records, claimed, result.error, nowIso)
    }

    // 安排重试前重新确认渠道仍启用、总开关仍开启，避免发送期间被停用或关闭后
    // 又把记录改回 pending 在重新启用时补发。设置损坏按轮次开头同样的固定告警处理，
    // 无法确认总开关开启时同样不排重试、直接永久失败。
    const [currentChannel, currentSettings] = await Promise.all([
      notificationChannels(db).get(claimed.channel_id),
      readDispatchSettings(db),
    ])
    if (
      currentChannel === null ||
      !currentChannel.enabled ||
      !currentSettings.ok ||
      !currentSettings.value.enabled
    ) {
      return await failClaimed(records, claimed, result.error, nowIso)
    }

    const retried = await records.scheduleRetry(
      claimed.id,
      claimed.attempts,
      new Date(retryAtMs).toISOString(),
      result.error,
      nowIso,
    )
    return retried ? 'retried' : 'skipped'
  } catch {
    warnFixed(NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING)
    return 'error'
  }
}

type DispatchSettingsRead =
  | { ok: true; value: NotificationSettings }
  | { ok: false; error: 'settings_corrupted' | 'settings_unavailable' }

/**
 * 读取派发设置；失败时输出固定告警并返回可辨别错误（区分设置损坏与暂不可用），
 * 不能静默按默认值继续。
 */
const readDispatchSettings = async (db: Database): Promise<DispatchSettingsRead> => {
  try {
    const raw = await appSettings(db).get(NOTIFICATION_SETTINGS_KEY)
    try {
      return { ok: true, value: parseStoredNotificationSettings(raw) }
    } catch {
      warnFixed(NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING)
      return { ok: false, error: 'settings_corrupted' }
    }
  } catch {
    warnFixed(NOTIFICATION_DISPATCH_SETTINGS_FAILURE_WARNING)
    return { ok: false, error: 'settings_unavailable' }
  }
}

interface DispatchBatchOutcome {
  stats: NotificationDispatchDetailedStats
  /** 本批从到期列表里取出的记录数（包括被跳过的）。 */
  fetched: number
  /** 本批实际处理的记录数（取出的条数减去正常竞争跳过的条数，含处理异常条数）。 */
  processed: number
  /** 认领前（过期标记或认领）抛错的记录编号：这些记录可能仍处于待发送，后续批次需排除。 */
  preClaimErrorIds: number[]
}

/**
 * 派发一批到期的待发送通知：
 * 1. 取出到期的待发送记录，逐条先看是否超过有效期（过期直接标记，不发），再顺序认领；
 * 2. 认领成功后解析该条内容，并发发送，按结果更新为已发送、永久失败或安排重试。
 */
const dispatchBatch = async (
  db: Database,
  nowMs: number,
  nowIso: string,
  options: DispatchNotificationsOptions,
  excludeIds: readonly number[] = [],
): Promise<DispatchBatchOutcome> => {
  const records = notificationRecords(db)
  const due = await records.listDue(nowIso, options.limit, excludeIds)
  const stats: NotificationDispatchDetailedStats = {
    sent: 0,
    failed: 0,
    retried: 0,
    expired: 0,
    skipped: 0,
    processing_errors: 0,
  }
  const deliveries: Promise<void>[] = []
  const preClaimErrorIds: number[] = []

  const addOutcome = (outcome: DeliveryOutcome) => {
    if (outcome === 'error') stats.processing_errors += 1
    else stats[outcome] += 1
  }

  for (const record of due) {
    try {
      const createdMs = Date.parse(record.created_at)
      if (Number.isFinite(createdMs) && nowMs - createdMs >= NOTIFICATION_TTL_MS) {
        const marked = await records.markExpired(record.id, nowIso)
        if (marked) stats.expired += 1
        else stats.skipped += 1
        continue
      }
      const claimed = await records.claim(record.id, nowIso)
      if (!claimed) {
        stats.skipped += 1
        continue
      }
      deliveries.push(
        deliverClaimed(db, records, claimed, nowMs, nowIso, options.fetch).then(
          (outcome) => addOutcome(outcome),
          () => {
            warnFixed(NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING)
            stats.processing_errors += 1
          },
        ),
      )
    } catch {
      warnFixed(NOTIFICATION_DISPATCH_RECORD_FAILURE_WARNING)
      stats.processing_errors += 1
      preClaimErrorIds.push(record.id)
    }
  }

  await Promise.all(deliveries)
  return {
    stats,
    fetched: due.length,
    processed: due.length - stats.skipped,
    preClaimErrorIds,
  }
}

/** 派发一批到期的待发送通知并返回结构化诊断（设置损坏与暂不可用可辨别）。 */
export async function dispatchNotificationsDetailed(
  db: Database,
  now: Date,
  options: DispatchNotificationsOptions,
): Promise<NotificationDispatchDetailedResult> {
  const nowMs = assertValidTime(now, 'Invalid notification dispatch time')
  const settings = await readDispatchSettings(db)
  if (!settings.ok) return { status: 'failed', error: settings.error }
  if (!settings.value.enabled) return { status: 'skipped', reason: 'disabled' }
  const outcome = await dispatchBatch(db, nowMs, new Date(nowMs).toISOString(), options)
  return { status: 'completed', ...outcome.stats }
}

/** 派发一批到期的待发送通知（最多 `options.limit` 条）。设置读取失败沿用既有跳过结果。 */
export async function dispatchNotifications(
  db: Database,
  now: Date,
  options: DispatchNotificationsOptions,
): Promise<NotificationDispatchResult> {
  const result = await dispatchNotificationsDetailed(db, now, options)
  if (result.status === 'failed') return { status: 'skipped', reason: 'settings_unavailable' }
  if (result.status === 'completed') {
    return {
      status: 'completed',
      sent: result.sent,
      failed: result.failed,
      retried: result.retried,
      expired: result.expired,
      skipped: result.skipped,
    }
  }
  return result
}

/**
 * 多批派发到期的待发送通知：每批最多取出并并发处理 `batchSize` 条；
 * 本批取出的条数等于本批上限就继续下一批（取不满说明后面没有了）。
 * 被跳过（未实际处理）的记录不占 `maxTotal` 额度；总处理数达到 `maxTotal` 时停止。
 * 认领前抛错的记录计入本次预算，并在本轮后续查询中按编号参数化排除，避免重复尝试同一故障
 * 记录或忙循环，同时继续处理后面的健康记录。设置不可读或总开关关闭时直接停止。
 * 超出 `maxTotal` 的留给定时任务。
 */
export async function dispatchNotificationsInBatches(
  db: Database,
  now: Date,
  options: DispatchNotificationsInBatchesOptions,
): Promise<void> {
  const nowMs = assertValidTime(now, 'Invalid notification dispatch time')
  const settings = await readDispatchSettings(db)
  if (!settings.ok || !settings.value.enabled) return
  const nowIso = new Date(nowMs).toISOString()
  const excludedIds = new Set<number>()
  let processedTotal = 0
  while (processedTotal < options.maxTotal) {
    const limit = Math.min(options.batchSize, options.maxTotal - processedTotal)
    const batch = await dispatchBatch(db, nowMs, nowIso, { limit, fetch: options.fetch }, [
      ...excludedIds,
    ])
    processedTotal += batch.processed
    for (const id of batch.preClaimErrorIds) excludedIds.add(id)
    if (batch.fetched < limit) return
  }
}

/**
 * 释放卡住的 sending 记录（次数用尽的直接标失败），并把「待发送但尝试次数已到上限」
 * 的遗留记录标成永久失败；返回放回待发送的条数。
 */
export async function releaseStuckNotificationsWithOutcome(
  db: Database,
  now: Date,
): Promise<NotificationReleaseOutcome> {
  const nowMs = assertValidTime(now, 'Invalid notification release time')
  return notificationRecords(db).releaseStuckWithOutcome(new Date(nowMs).toISOString())
}

/** 既有释放入口：只返回恢复为 pending 的条数，与原 released 含义一致。 */
export async function releaseStuckNotifications(db: Database, now: Date): Promise<number> {
  return (await releaseStuckNotificationsWithOutcome(db, now)).released
}

/** 删除创建时间严格早于 30 天前的最多 `limit` 条通知记录；返回实际删除条数。 */
export async function cleanupOldNotifications(
  db: Database,
  now: Date,
  limit: number = NOTIFICATION_RECORD_CLEANUP_LIMIT,
): Promise<number> {
  const nowMs = assertValidTime(now, 'Invalid notification cleanup time')
  const cutoff = new Date(nowMs - NOTIFICATION_RECORD_RETENTION_MS).toISOString()
  return notificationRecords(db).deleteOldBefore(cutoff, limit)
}
