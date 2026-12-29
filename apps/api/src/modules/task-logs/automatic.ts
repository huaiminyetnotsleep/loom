import type { Database } from '@loom/database/domains'
import type {
  TaskLogErrorCode,
  TaskLogFinalResult,
  TaskLogFinishInput,
  TaskLogReasonCode,
  TaskLogRuntime,
  TaskLogStep,
  TaskLogStepName,
  TaskLogStepStats,
  TaskLogTriggerSource,
} from '@loom/contracts/task-logs'
import {
  runNotificationRecordCleanupWithOutcome,
  NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING,
  runScheduledNotificationTickWithDetails,
  type NotificationTickDiagnostics,
  type ScheduledNotificationTickResult,
} from '../notifications/scheduled.js'
import { warnFixed } from '../shared/warn.js'
import {
  createTaskLogService,
  runTaskLogCleanup,
  TASK_LOG_FINISH_FAILURE_WARNING,
} from './service.js'

const CANONICAL_UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * 把毫秒时刻转换为与任务日志契约一致的规范 UTC 时间串；非整数、非有限值、
 * 超出四位年份或不可往返的值返回 null（调用方按无计划时间记录，不阻断任务）。
 */
export function plannedAtFromMs(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return null
  const date = new Date(value)
  const ms = date.getTime()
  if (!Number.isFinite(ms) || ms !== value) return null
  const iso = date.toISOString()
  if (!CANONICAL_UTC_TIMESTAMP_PATTERN.test(iso) || Date.parse(iso) !== value) return null
  return iso
}

const step = (
  name: TaskLogStepName,
  result: TaskLogFinalResult,
  extra: {
    error_code?: TaskLogErrorCode | null
    reason_code?: TaskLogReasonCode | null
    stats?: TaskLogStepStats | null
  } = {},
): TaskLogStep => ({
  name,
  result,
  error_code: extra.error_code ?? null,
  reason_code: extra.reason_code ?? null,
  stats: extra.stats ?? null,
})

/** 从已校验的步骤推导任务总结果、错误原因、受限跳过原因与目标名义日。 */
function finishFromSteps(
  taskType: 'notification_tick' | 'cleanup',
  steps: TaskLogStep[],
  targetLocalDate: string | null,
): TaskLogFinishInput {
  const failed = steps.filter((item) => item.result === 'failed')
  const hasPartial = steps.some((item) => item.result === 'partial')
  const hasSuccess = steps.some((item) => item.result === 'success')
  const hasSkipped = steps.some((item) => item.result === 'skipped')
  const firstFailedError = failed[0]?.error_code ?? null
  const firstStepError = steps.find((item) => item.error_code !== null)?.error_code ?? null

  let result: TaskLogFinalResult
  let errorCode: TaskLogErrorCode | null = null
  if (failed.length > 0) {
    if (hasPartial || hasSuccess) {
      result = 'partial'
      errorCode = firstFailedError
    } else {
      result = 'failed'
      errorCode = firstFailedError
    }
  } else if (hasPartial) {
    result = 'partial'
    errorCode = firstStepError
  } else if (hasSuccess) {
    result = 'success'
  } else if (hasSkipped) {
    result = 'skipped'
  } else {
    result = 'no_work'
  }

  const firstReason = steps.find((item) => item.reason_code !== null)?.reason_code ?? null
  return {
    task_type: taskType,
    result,
    error_code: errorCode,
    reason_code: result === 'skipped' ? firstReason : null,
    target_local_date: taskType === 'notification_tick' ? targetLocalDate : null,
    domain_count: null,
    steps,
    channels: null,
  }
}

/** 通知定时 tick 的三步骤映射；各步骤独立保留结果、脱敏原因与统计。 */
export function notificationTickFinishInput(
  diagnostics: NotificationTickDiagnostics,
): TaskLogFinishInput {
  let targetLocalDate: string | null = null
  let expiryStep: TaskLogStep

  const expiry = diagnostics.expiryScan
  if (expiry.status === 'failed') {
    targetLocalDate = expiry.localDate
    expiryStep = step('expiry_scan', 'failed', {
      error_code: expiry.error,
      stats: expiry.domainCount !== null ? { domain_count: expiry.domainCount } : null,
    })
  } else if (expiry.status === 'completed') {
    targetLocalDate = expiry.localDate
    const stats = { domain_count: expiry.domainCount, inserted: expiry.inserted }
    if (expiry.inserted > 0) {
      expiryStep = step('expiry_scan', 'success', { stats })
    } else if (expiry.enabledChannels === 0) {
      expiryStep = step('expiry_scan', 'skipped', { reason_code: 'no_enabled_channels', stats })
    } else {
      expiryStep = step('expiry_scan', 'no_work', { stats })
    }
  } else if (expiry.reason === 'disabled') {
    expiryStep = step('expiry_scan', 'skipped', { reason_code: 'disabled' })
  } else if (expiry.reason === 'no_due_domains') {
    targetLocalDate = expiry.localDate
    expiryStep = step('expiry_scan', 'skipped', {
      reason_code: 'no_due_domains',
      stats: { domain_count: 0, inserted: 0 },
    })
  } else {
    targetLocalDate = expiry.localDate
    expiryStep = step('expiry_scan', 'skipped', { reason_code: expiry.reason })
  }

  let releaseStep: TaskLogStep
  const release = diagnostics.releaseStuck
  if (release.status === 'failed') {
    releaseStep = step('release_stuck', 'failed', { error_code: release.error })
  } else {
    const stats = { released: release.released, exhausted: release.exhausted }
    if (release.released === 0 && release.exhausted === 0) {
      releaseStep = step('release_stuck', 'no_work', { stats })
    } else if (release.exhausted > 0) {
      releaseStep = step('release_stuck', 'partial', { stats })
    } else {
      releaseStep = step('release_stuck', 'success', { stats })
    }
  }

  let dispatchStep: TaskLogStep
  const dispatch = diagnostics.dispatch
  if (dispatch.status === 'failed') {
    dispatchStep = step('dispatch', 'failed', { error_code: dispatch.error })
  } else if (dispatch.status === 'skipped') {
    dispatchStep = step('dispatch', 'skipped', { reason_code: dispatch.reason })
  } else {
    const stats = {
      sent: dispatch.sent,
      failed: dispatch.failed,
      retried: dispatch.retried,
      expired: dispatch.expired,
      skipped: dispatch.skipped,
      processing_errors: dispatch.processing_errors,
    }
    if (dispatch.processing_errors > 0) {
      const hasOtherOutcome =
        dispatch.sent > 0 ||
        dispatch.failed > 0 ||
        dispatch.retried > 0 ||
        dispatch.expired > 0 ||
        dispatch.skipped > 0
      dispatchStep = step('dispatch', hasOtherOutcome ? 'partial' : 'failed', {
        error_code: 'storage_error',
        stats,
      })
    } else if (dispatch.failed > 0 || dispatch.retried > 0) {
      dispatchStep = step('dispatch', 'partial', { stats })
    } else if (dispatch.sent > 0 || dispatch.expired > 0) {
      dispatchStep = step('dispatch', 'success', { stats })
    } else {
      dispatchStep = step('dispatch', 'no_work', { stats })
    }
  }

  return finishFromSteps(
    'notification_tick',
    [expiryStep, releaseStep, dispatchStep],
    targetLocalDate,
  )
}

interface CleanupStepOutcome {
  ok: boolean
  deleted: number
  batches: number
  complete: boolean
}

const nonNegativeInteger = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const failedCleanupOutcome = (): CleanupStepOutcome => ({
  ok: false,
  deleted: 0,
  batches: 0,
  complete: false,
})

/** 清理步骤结果归一化：只接受固定字段，异常形态按未完成失败处理，不读取原始异常。 */
const normalizeCleanupOutcome = (raw: unknown): CleanupStepOutcome => {
  if (!isRecord(raw)) return failedCleanupOutcome()
  const ok = raw.ok === true
  return {
    ok,
    deleted: nonNegativeInteger(raw.deleted),
    batches: nonNegativeInteger(raw.batches),
    complete: ok && raw.complete === true,
  }
}

const cleanupStep = (name: TaskLogStepName, outcome: CleanupStepOutcome): TaskLogStep => {
  if (!outcome.ok) {
    return step(name, 'failed', {
      error_code: 'storage_error',
      stats: { deleted: outcome.deleted, batches: outcome.batches, complete: false },
    })
  }
  if (outcome.complete) {
    return step(name, 'success', {
      stats: { deleted: outcome.deleted, batches: outcome.batches, complete: true },
    })
  }
  return step(name, 'partial', {
    stats: { deleted: outcome.deleted, batches: outcome.batches, complete: false },
  })
}

/** 执行单个清理步骤并映射为任务步骤；步骤异常彼此隔离，可按需输出固定告警。 */
const runCleanupStep = async (
  name: TaskLogStepName,
  run: () => Promise<unknown>,
  onFailure?: () => void,
): Promise<TaskLogStep> => {
  try {
    return cleanupStep(name, normalizeCleanupOutcome(await run()))
  } catch {
    onFailure?.()
    return cleanupStep(name, failedCleanupOutcome())
  }
}

/** 清理任务三步骤（操作日志、通知记录、任务日志）映射。 */
export function cleanupFinishInput(steps: TaskLogStep[]): TaskLogFinishInput {
  return finishFromSteps('cleanup', steps, null)
}

type TaskLogService = ReturnType<typeof createTaskLogService>

/** 只隔离结算输入构造异常；写入异常与固定告警由 service.finishBestEffort 统一处理。 */
const safeFinish = async (
  service: TaskLogService,
  id: number,
  buildInput: () => unknown,
): Promise<void> => {
  let input: unknown
  try {
    input = buildInput()
  } catch {
    warnFixed(TASK_LOG_FINISH_FAILURE_WARNING)
    return
  }
  await service.finishBestEffort(id, input)
}

export interface RecordedNotificationTickOptions {
  runtime: TaskLogRuntime
  plannedAt: string | null
  fetch?: typeof fetch
  now?: () => Date
}

/**
 * 记录一趟自动通知定时任务：先开始一条 running 行，执行三步业务，
 * 再按实际结果结算。业务当前时刻与开始时间在日志写入前取得，避免记录耗时影响补发/退避判断；
 * 结束时间取实际结算时刻；日志开始或结算失败只输出固定告警，不改变任务执行与返回。
 */
export async function runRecordedNotificationTick(
  db: Database,
  options: RecordedNotificationTickOptions,
): Promise<ScheduledNotificationTickResult> {
  const clock = options.now ?? (() => new Date())
  const current = clock()
  const startService = createTaskLogService(db, { now: () => current })
  const finishService = createTaskLogService(db, { now: clock })
  const startedId = await startService.startBestEffort({
    task_type: 'notification_tick',
    trigger_source: 'schedule',
    runtime: options.runtime,
    planned_at: options.plannedAt,
  })
  let result: ScheduledNotificationTickResult
  try {
    const run = await runScheduledNotificationTickWithDetails(db, current, {
      fetch: options.fetch,
    })
    result = run.result
    if (startedId !== null) {
      await safeFinish(finishService, startedId, () => notificationTickFinishInput(run.diagnostics))
    }
    return result
  } catch (error) {
    if (startedId !== null) {
      await safeFinish(finishService, startedId, () => ({
        task_type: 'notification_tick',
        result: 'failed',
        error_code: 'storage_error',
      }))
    }
    throw error
  }
}

export interface RecordedCleanupRunner {
  run(db?: Database): Promise<unknown>
}

export interface RecordedCleanupOptions {
  runtime: TaskLogRuntime
  triggerSource: Extract<TaskLogTriggerSource, 'startup' | 'schedule'>
  plannedAt: string | null
  operationLogCleanup: RecordedCleanupRunner
  now?: () => Date
}

/**
 * 执行一轮自动清理并记录一条任务日志（操作日志、通知记录、任务日志三步各自隔离异常）。
 * - 业务截止时间在日志开始前从同一实际时钟取得；任务日志清理严格早于 30×24 小时，
 *   当前这一轮刚写入的日志不会被本步删除。
 * - 现有互斥 / 限频 / 按需清理语义仍由传入的操作日志清理控制器负责；本函数只负责编排与留痕。
 */
export async function runRecordedCleanup(
  db: Database,
  options: RecordedCleanupOptions,
): Promise<void> {
  const clock = options.now ?? (() => new Date())
  const current = clock()
  const startService = createTaskLogService(db, { now: () => current })
  const finishService = createTaskLogService(db, { now: clock })
  const startedId = await startService.startBestEffort({
    task_type: 'cleanup',
    trigger_source: options.triggerSource,
    runtime: options.runtime,
    planned_at: options.plannedAt,
  })

  const operationStep = await runCleanupStep('operation_log_cleanup', () =>
    options.operationLogCleanup.run(db),
  )
  const notificationStep = await runCleanupStep(
    'notification_record_cleanup',
    () => runNotificationRecordCleanupWithOutcome(db, current),
    () => warnFixed(NOTIFICATION_RECORD_CLEANUP_FAILURE_WARNING),
  )
  const taskLogStep = await runCleanupStep('task_log_cleanup', () => runTaskLogCleanup(db, current))

  if (startedId !== null) {
    await safeFinish(finishService, startedId, () =>
      cleanupFinishInput([operationStep, notificationStep, taskLogStep]),
    )
  }
}
