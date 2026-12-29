import type { Database } from '@loom/database/domains'
import {
  cleanupOldNotifications,
  dispatchNotificationsDetailed,
  NOTIFICATION_RECORD_CLEANUP_LIMIT,
  NOTIFICATION_SCHEDULED_DISPATCH_LIMIT,
  releaseStuckNotificationsWithOutcome,
  type NotificationDispatchDetailedResult,
  type NotificationDispatchResult,
} from './dispatcher.js'
import {
  runDomainExpiryScanDetailed,
  type DomainExpiryScanDetailedResult,
  type DomainExpiryScanResult,
} from './expiry-scan.js'
import { warnFixed } from '../shared/warn.js'

/** 定时任务各步骤失败时的唯一固定告警，不含异常或数据。 */
export const NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING = '通知定时任务：到期扫描失败'
export const NOTIFICATION_TICK_RELEASE_FAILURE_WARNING = '通知定时任务：释放卡住的记录失败'
export const NOTIFICATION_TICK_DISPATCH_FAILURE_WARNING = '通知定时任务：派发失败'
export const NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING = '通知记录过期清理失败，稍后重试'

export interface ScheduledNotificationTickResult {
  /** 到期扫描结果；该步失败时为 null。 */
  expiryScan: DomainExpiryScanResult | null
  /** 释放的卡住记录条数；该步失败时为 null。 */
  released: number | null
  /** 派发结果；该步失败时为 null。 */
  dispatch: NotificationDispatchResult | null
}

export type NotificationReleaseDiagnosticResult =
  | { status: 'completed'; released: number; exhausted: number }
  | { status: 'failed'; error: 'storage_error' }

export type NotificationDispatchDiagnosticResult =
  NotificationDispatchDetailedResult | { status: 'failed'; error: 'storage_error' }

/** 一趟定时任务的结构化诊断：保留各步骤结果、受限失败原因与统计，不携带原始异常。 */
export interface NotificationTickDiagnostics {
  expiryScan: DomainExpiryScanDetailedResult
  releaseStuck: NotificationReleaseDiagnosticResult
  dispatch: NotificationDispatchDiagnosticResult
}

export interface ScheduledNotificationTickOptions {
  fetch?: typeof fetch
}

export interface ScheduledNotificationTickRun {
  result: ScheduledNotificationTickResult
  diagnostics: NotificationTickDiagnostics
}

/**
 * 每个 UTC 整点一趟的通知定时流程（带结构化诊断），Workers Cron 与 Node/Docker 定时器共用。
 * 顺序固定：到期扫描 → 释放卡住的记录并把次数用尽的待发送遗留记录标失败 → 派发（上限 20 条，
 * 包含到期的待发送记录与到期的重试）。
 * 每一步各自接住错误并输出固定告警，一步失败不阻挡后面的步骤。
 * 到期扫描只在这里按固定节拍（每小时 UTC 整点）触发，不提供其它补跑入口；
 * 扫描函数自身按「最近一个不晚于现在的提醒时刻 + 6 小时补发窗口」判断是否提醒。
 */
export async function runScheduledNotificationTickWithDetails(
  db: Database,
  now: Date,
  options: ScheduledNotificationTickOptions = {},
): Promise<ScheduledNotificationTickRun> {
  const nowMs = now.getTime()
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid notification tick time')
  const current = new Date(nowMs)

  let expiryDetail: DomainExpiryScanDetailedResult
  try {
    expiryDetail = await runDomainExpiryScanDetailed(db, current)
  } catch {
    expiryDetail = { status: 'failed', error: 'storage_error', localDate: null, domainCount: null }
  }
  let expiryScan: DomainExpiryScanResult | null = null
  if (expiryDetail.status === 'completed') {
    expiryScan = {
      status: 'completed',
      localDate: expiryDetail.localDate,
      domainCount: expiryDetail.domainCount,
      inserted: expiryDetail.inserted,
    }
  } else if (expiryDetail.status === 'skipped') {
    expiryScan = { status: 'skipped', reason: expiryDetail.reason }
  } else {
    warnFixed(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
  }

  let released: number | null = null
  let releaseDetail: NotificationReleaseDiagnosticResult
  try {
    const outcome = await releaseStuckNotificationsWithOutcome(db, current)
    released = outcome.released
    releaseDetail = {
      status: 'completed',
      released: outcome.released,
      exhausted: outcome.exhausted,
    }
  } catch {
    warnFixed(NOTIFICATION_TICK_RELEASE_FAILURE_WARNING)
    releaseDetail = { status: 'failed', error: 'storage_error' }
  }

  let dispatch: NotificationDispatchResult | null = null
  let dispatchDetail: NotificationDispatchDiagnosticResult
  try {
    const detailed = await dispatchNotificationsDetailed(db, current, {
      limit: NOTIFICATION_SCHEDULED_DISPATCH_LIMIT,
      fetch: options.fetch,
    })
    dispatchDetail = detailed
    if (detailed.status === 'completed') {
      dispatch = {
        status: 'completed',
        sent: detailed.sent,
        failed: detailed.failed,
        retried: detailed.retried,
        expired: detailed.expired,
        skipped: detailed.skipped,
      }
    } else if (detailed.status === 'skipped') {
      dispatch = { status: 'skipped', reason: detailed.reason }
    } else {
      dispatch = { status: 'skipped', reason: 'settings_unavailable' }
    }
  } catch {
    warnFixed(NOTIFICATION_TICK_DISPATCH_FAILURE_WARNING)
    dispatchDetail = { status: 'failed', error: 'storage_error' }
    dispatch = null
  }

  return {
    result: { expiryScan, released, dispatch },
    diagnostics: {
      expiryScan: expiryDetail,
      releaseStuck: releaseDetail,
      dispatch: dispatchDetail,
    },
  }
}

/** 既有公开入口：返回精简结果（失败步骤为 null），行为与告警保持兼容。 */
export async function runScheduledNotificationTick(
  db: Database,
  now: Date,
  options: ScheduledNotificationTickOptions = {},
): Promise<ScheduledNotificationTickResult> {
  const { result } = await runScheduledNotificationTickWithDetails(db, now, options)
  return result
}

export interface NotificationRecordCleanupOutcome {
  ok: boolean
  deleted: number
  batches: number
  complete: boolean
}

/**
 * 每日清理通知记录（30 天前，单次最多 10000 条）的结构化结果。
 * 失败不发散：只输出固定告警并返回 ok=false（与成功删除 0 行可区分）。
 */
export async function runNotificationRecordCleanupWithOutcome(
  db: Database,
  now: Date,
): Promise<NotificationRecordCleanupOutcome> {
  try {
    const deleted = await cleanupOldNotifications(db, now)
    return {
      ok: true,
      deleted,
      batches: 1,
      complete: deleted < NOTIFICATION_RECORD_CLEANUP_LIMIT,
    }
  } catch {
    warnFixed(NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING)
    return { ok: false, deleted: 0, batches: 0, complete: false }
  }
}

/**
 * 每日清理通知记录（30 天前，单次最多 10000 条）。
 * 失败只输出固定告警并返回 0，不向外抛出，不影响同轮其它清理。
 */
export async function runNotificationRecordCleanup(db: Database, now: Date): Promise<number> {
  return (await runNotificationRecordCleanupWithOutcome(db, now)).deleted
}
