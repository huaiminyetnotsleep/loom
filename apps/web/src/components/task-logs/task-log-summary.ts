import {
  TASK_LOG_RUNNING_TIMEOUT_MS,
  type TaskLogChannelResult,
  type TaskLogErrorCode,
  type TaskLogOutcomeSummaryDto,
  type TaskLogResult,
  type TaskLogStepName,
  type TaskLogTaskType,
} from '@loom/contracts/task-logs'
import {
  channelStatusLabel,
  channelTypeLabel,
  taskLogErrorLabel,
  taskLogReasonLabel,
} from './task-log-labels'

type OutcomeSummary = Partial<TaskLogOutcomeSummaryDto> | null | undefined

export interface TaskLogSummaryInput {
  task_type: TaskLogTaskType
  result: TaskLogResult
  error_code?: TaskLogErrorCode | null
  summary?: OutcomeSummary
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const fallbackSummary = (
  result: Exclude<TaskLogResult, 'running' | 'unknown'>,
  errorLabel: string | null,
): string => {
  switch (result) {
    case 'failed':
      return `执行失败：${errorLabel ?? '未记录错误原因'}`
    case 'partial':
      return errorLabel ? `部分失败或未完成：${errorLabel}` : '部分失败或未完成，未记录执行统计'
    case 'success':
      return '执行成功，未记录执行统计'
    case 'no_work':
      return '无待办'
    case 'skipped':
      return '已跳过（未记录原因）'
  }
}

function describeSkipped(summary: OutcomeSummary, includeTarget: boolean): string {
  const parts: string[] = []
  const target = summary?.target_local_date
  if (includeTarget && typeof target === 'string' && target !== '') {
    parts.push(`目标日期 ${target}`)
  }
  const reason = taskLogReasonLabel(summary?.reason_code)
  parts.push(reason === null ? '已跳过（未记录原因）' : `已跳过：${reason}`)
  return parts.join('，')
}

function appendResultClause(
  base: string,
  result: Exclude<TaskLogResult, 'running' | 'unknown'>,
  errorLabel: string | null,
): string {
  if (result === 'failed') {
    const failedClause = `执行失败：${errorLabel ?? '未记录错误原因'}`
    return base === '' ? failedClause : `${base}，${failedClause}`
  }
  if (result === 'partial' && errorLabel !== null) {
    return base === '' ? `部分失败或未完成：${errorLabel}` : `${base}，异常：${errorLabel}`
  }
  return base
}

function describeNotificationTick(
  summary: OutcomeSummary,
  result: Exclude<TaskLogResult, 'running' | 'unknown'>,
  errorLabel: string | null,
): string {
  if (summary == null) return fallbackSummary(result, errorLabel)
  if (result === 'skipped') return describeSkipped(summary, true)

  const parts: string[] = []
  const target = summary.target_local_date
  if (typeof target === 'string' && target !== '') {
    parts.push(`目标日期 ${target}`)
  }
  if (isCount(summary.domain_count)) parts.push(`到期域名 ${summary.domain_count} 个`)
  if (isCount(summary.inserted)) parts.push(`生成提醒 ${summary.inserted} 条`)
  if (isCount(summary.released) && summary.released > 0) {
    parts.push(`释放卡住记录 ${summary.released} 条`)
  }
  if (isCount(summary.exhausted) && summary.exhausted > 0) {
    parts.push(`尝试耗尽转失败 ${summary.exhausted} 条`)
  }
  if (isCount(summary.sent)) parts.push(`发送成功 ${summary.sent} 条`)
  if (isCount(summary.failed)) parts.push(`发送失败 ${summary.failed} 条`)
  if (isCount(summary.retried) && summary.retried > 0) {
    parts.push(`待重试 ${summary.retried} 条`)
  }
  if (isCount(summary.expired) && summary.expired > 0) {
    parts.push(`已过期 ${summary.expired} 条`)
  }
  if (isCount(summary.skipped) && summary.skipped > 0) {
    parts.push(`已跳过 ${summary.skipped} 条`)
  }
  if (isCount(summary.processing_errors) && summary.processing_errors > 0) {
    parts.push(`处理异常 ${summary.processing_errors} 条`)
  }

  const base = parts.join('，')
  const withResult = appendResultClause(base, result, errorLabel)
  return withResult === '' ? fallbackSummary(result, errorLabel) : withResult
}

function describeCleanup(
  summary: OutcomeSummary,
  result: Exclude<TaskLogResult, 'running' | 'unknown'>,
  errorLabel: string | null,
): string {
  if (summary == null) return fallbackSummary(result, errorLabel)
  if (result === 'skipped') return describeSkipped(summary, false)

  const parts: string[] = []
  if (isCount(summary.deleted)) parts.push(`删除 ${summary.deleted} 条`)
  if (isCount(summary.batches)) parts.push(`执行 ${summary.batches} 批`)
  if (summary.complete === true) parts.push('已确认清完')
  else if (summary.complete === false) parts.push('尚未确认清完')

  const base = parts.join('，')
  const withResult = appendResultClause(base, result, errorLabel)
  return withResult === '' ? fallbackSummary(result, errorLabel) : withResult
}

function describeManualTask(
  summary: OutcomeSummary,
  result: Exclude<TaskLogResult, 'running' | 'unknown'>,
  errorLabel: string | null,
  taskType: TaskLogTaskType,
): string {
  if (summary == null) return fallbackSummary(result, errorLabel)
  if (result === 'skipped')
    return describeSkipped(summary, taskType === 'manual_domain_expiry_reminder')

  const parts: string[] = []
  const isExpiryReminder = taskType === 'manual_domain_expiry_reminder'
  if (isExpiryReminder) {
    const target = summary.target_local_date
    if (typeof target === 'string' && target !== '') {
      parts.push(`目标日期 ${target}`)
    }
    if (isCount(summary.domain_count)) {
      parts.push(`命中域名 ${summary.domain_count} 个`)
    }
  }

  if (result === 'no_work') {
    const reason = taskLogReasonLabel(summary.reason_code)
    if (reason !== null) parts.push(reason)
    return parts.length === 0 ? '无待办' : parts.join('，')
  }

  if (isCount(summary.sent)) parts.push(`已发送 ${summary.sent} 个渠道`)
  if (isCount(summary.failed)) parts.push(`发送失败 ${summary.failed} 个渠道`)

  const base = parts.join('，')
  const withResult = appendResultClause(base, result, errorLabel)
  if (withResult !== '') return withResult
  return result === 'success'
    ? [...parts, '执行成功，未记录渠道统计'].join('，')
    : fallbackSummary(result, errorLabel)
}

/**
 * 列表/卡片用的一句话摘要：只依据列表项里的结构化 summary，不发起额外请求，
 * 不输出原始字段、JSON 或错误原文。计数缺失（null/undefined）时不臆造 0；
 * 「生成提醒」与「发送成功」分开表述，不把提醒生成当作送达。
 */
export function describeTaskLogSummary(log: TaskLogSummaryInput): string {
  if (log.result === 'running') return '任务仍在执行，尚未记录最终结果。'
  if (log.result === 'unknown') return '超过 1 小时仍未结算，当前结果未知。'

  const errorLabel = taskLogErrorLabel(log.error_code)
  if (log.task_type === 'notification_tick') {
    return describeNotificationTick(log.summary, log.result, errorLabel)
  }
  if (log.task_type === 'cleanup') {
    return describeCleanup(log.summary, log.result, errorLabel)
  }
  return describeManualTask(log.summary, log.result, errorLabel, log.task_type)
}

/** 结果徽标旁的状态说明：区分执行中与结果未知，未知不代表失败。 */
export function taskLogResultNote(result: TaskLogResult): string | null {
  if (result === 'running') return '任务仍在执行，尚未记录最终结果。'
  if (result === 'unknown') {
    return '任务开始后超过 1 小时仍未结算，当前结果未知，不代表任务失败；完成后刷新可看到最终结算结果。'
  }
  return null
}

/** 终态任务耗时超过未知判定阈值时提示这是迟到的最终结算结果，不重复判定未知。 */
export function taskLogLateSettlementNote(
  result: TaskLogResult,
  durationMs: number | null | undefined,
): string | null {
  if (result === 'running' || result === 'unknown') return null
  if (!isCount(durationMs) || durationMs <= TASK_LOG_RUNNING_TIMEOUT_MS) return null
  return '任务耗时超过 1 小时，展示的是迟到的最终结算结果。'
}

export interface TaskLogStatItem {
  key: string
  label: string
  value: string
  hint?: string
}

interface CountFieldSpec {
  key: keyof Pick<
    NonNullable<TaskLogOutcomeSummaryDto>,
    | 'domain_count'
    | 'inserted'
    | 'released'
    | 'sent'
    | 'failed'
    | 'retried'
    | 'expired'
    | 'skipped'
    | 'processing_errors'
    | 'exhausted'
    | 'deleted'
    | 'batches'
  >
  label: string
  unit: string
  hint?: string
}

const STAT_FIELDS_BY_STEP: Partial<Record<TaskLogStepName, readonly CountFieldSpec[]>> = {
  expiry_scan: [
    { key: 'domain_count', label: '到期域名', unit: '个' },
    {
      key: 'inserted',
      label: '生成提醒',
      unit: '条',
      hint: '已生成提醒记录，不代表消息已送达。',
    },
  ],
  release_stuck: [
    { key: 'released', label: '释放卡住记录', unit: '条' },
    {
      key: 'exhausted',
      label: '尝试耗尽转失败',
      unit: '条',
      hint: '释放卡住记录时因尝试次数耗尽转入失败终态的条数。',
    },
  ],
  dispatch: [
    { key: 'sent', label: '发送成功', unit: '条' },
    { key: 'failed', label: '发送失败', unit: '条' },
    { key: 'retried', label: '待重试', unit: '条' },
    { key: 'expired', label: '已过期', unit: '条' },
    { key: 'skipped', label: '已跳过', unit: '条' },
    {
      key: 'processing_errors',
      label: '处理异常',
      unit: '条',
      hint: '派发处理中抛出异常、未能完成状态写回的条数。',
    },
  ],
}

function displayCount(value: unknown, unit: string): string {
  return isCount(value) ? `${value} ${unit}` : '—'
}

/**
 * 步骤统计的有序展示项：缺旧字段显示「—」，0 原样显示为 0；
 * 步骤没有统计对象时返回空数组，由界面明确显示「未记录统计」。
 */
export function describeTaskLogStepStats(
  stepName: TaskLogStepName,
  stats: Partial<Record<string, unknown>> | null | undefined,
): TaskLogStatItem[] {
  if (stats == null) return []
  const countFields = STAT_FIELDS_BY_STEP[stepName]
  if (countFields !== undefined) {
    return countFields.map((field) => ({
      key: field.key,
      label: field.label,
      value: displayCount(stats[field.key], field.unit),
      hint: field.hint,
    }))
  }
  if (
    stepName === 'operation_log_cleanup' ||
    stepName === 'notification_record_cleanup' ||
    stepName === 'task_log_cleanup'
  ) {
    const items: TaskLogStatItem[] = [
      {
        key: 'deleted',
        label: '已删除',
        value: displayCount(stats.deleted, '条'),
      },
      {
        key: 'batches',
        label: '执行批次',
        value: displayCount(stats.batches, '批'),
      },
    ]
    if (stats.complete === true) {
      items.push({
        key: 'complete',
        label: '清完状态',
        value: '已确认清完',
        hint: '已确认没有剩余待清理记录。',
      })
    } else if (stats.complete === false) {
      items.push({
        key: 'complete',
        label: '清完状态',
        value: '尚未确认清完',
        hint: '尚未确认清完不代表任务失败，可能仍有剩余记录或中途异常。',
      })
    } else {
      items.push({ key: 'complete', label: '清完状态', value: '—' })
    }
    return items
  }
  return []
}

export interface TaskLogChannelDescription {
  key: string
  idLabel: string
  typeLabel: string
  statusLabel: string
  errorLabel: string | null
}

/** 手动任务单个渠道的脱敏结果：只含类型、编号、发送状态与受限错误码文案。 */
export function describeTaskLogChannel(channel: TaskLogChannelResult): TaskLogChannelDescription {
  return {
    key: `${channel.channel_id}-${channel.type}`,
    idLabel: `#${channel.channel_id}`,
    typeLabel: channelTypeLabel(channel),
    statusLabel: channelStatusLabel(channel.status),
    errorLabel:
      channel.status === 'failed'
        ? (taskLogErrorLabel(channel.error_code) ?? '未记录错误原因')
        : null,
  }
}
