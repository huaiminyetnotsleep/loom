import type { Database } from '@loom/database/domains'
import {
  cleanupOldNotifications,
  dispatchNotifications,
  NOTIFICATION_SCHEDULED_DISPATCH_LIMIT,
  releaseStuckNotifications,
  type NotificationDispatchResult,
} from './dispatcher.js'
import { runDomainExpiryScan, type DomainExpiryScanResult } from './expiry-scan.js'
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

export interface ScheduledNotificationTickOptions {
  fetch?: typeof fetch
}

/**
 * 每 5 分钟一趟的通知定时流程，Workers Cron 与 Node/Docker 定时器共用。
 * 顺序固定：到期扫描 → 释放卡住的记录并把次数用尽的待发送遗留记录标失败 → 派发（上限 20 条）。
 * 每一步各自接住错误并输出固定告警，一步失败不阻挡后面的步骤。
 * 到期扫描只在这里按固定节拍（5 分钟）触发，不提供其它补跑入口；
 * 扫描函数自身按「最近一个不晚于现在的提醒时刻 + 6 小时补发窗口」判断是否提醒。
 */
export async function runScheduledNotificationTick(
  db: Database,
  now: Date,
  options: ScheduledNotificationTickOptions = {},
): Promise<ScheduledNotificationTickResult> {
  const nowMs = now.getTime()
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid notification tick time')
  const current = new Date(nowMs)

  let expiryScan: DomainExpiryScanResult | null = null
  try {
    expiryScan = await runDomainExpiryScan(db, current)
  } catch {
    warnFixed(NOTIFICATION_TICK_EXPIRY_SCAN_FAILURE_WARNING)
  }

  let released: number | null = null
  try {
    released = await releaseStuckNotifications(db, current)
  } catch {
    warnFixed(NOTIFICATION_TICK_RELEASE_FAILURE_WARNING)
  }

  let dispatch: NotificationDispatchResult | null = null
  try {
    dispatch = await dispatchNotifications(db, current, {
      limit: NOTIFICATION_SCHEDULED_DISPATCH_LIMIT,
      fetch: options.fetch,
    })
  } catch {
    warnFixed(NOTIFICATION_TICK_DISPATCH_FAILURE_WARNING)
  }

  return { expiryScan, released, dispatch }
}

/**
 * 每日清理通知记录（30 天前，单次最多 10000 条）。
 * 失败只输出固定告警并返回 0，不向外抛出，不影响同轮其它清理。
 */
export async function runNotificationRecordCleanup(db: Database, now: Date): Promise<number> {
  try {
    return await cleanupOldNotifications(db, now)
  } catch {
    warnFixed(NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING)
    return 0
  }
}
