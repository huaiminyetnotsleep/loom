import type { TaskLogDetailDto, TaskLogResult, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { ManualExecutionUncertainReason } from './manual-execution-controller'
import { taskLogReasonLabel } from './task-log-labels'

/** 结果区的视觉语义：成功、警告/待确认、失败、中性（跳过/无待办）、进行中。 */
export type ManualOutcomeTone = 'ok' | 'warn' | 'danger' | 'neutral' | 'info'

/** 从手动详情中提取列表/详情入口所需的摘要对象。 */
export function taskLogSummaryFromDetail(detail: TaskLogDetailDto): TaskLogSummaryDto {
  return {
    id: detail.id,
    task_type: detail.task_type,
    trigger_source: detail.trigger_source,
    runtime: detail.runtime,
    result: detail.result,
    error_code: detail.error_code,
    planned_at: detail.planned_at,
    started_at: detail.started_at,
    finished_at: detail.finished_at,
    duration_ms: detail.duration_ms,
    summary: detail.summary,
  }
}

export interface ManualLookupAvailability {
  phase: 'executing' | 'uncertain' | 'detail' | 'error'
  lookupAvailable: boolean
  detail: TaskLogDetailDto | null
}

/**
 * 是否提供明确的「查询执行结果」入口：
 * 执行中不可查；结果待确认、可能已留痕的请求错误，以及详情仍为 running/unknown 时可查。
 */
export function canLookupManualRecord(record: ManualLookupAvailability | null): boolean {
  if (record === null) return false
  if (record.phase === 'executing') return false
  if (record.phase === 'detail') {
    return (
      record.detail !== null &&
      (record.detail.result === 'running' || record.detail.result === 'unknown')
    )
  }
  return record.lookupAvailable
}

export interface ManualDetailOutcome {
  result: TaskLogResult
  title: string
  note: string
  tone: ManualOutcomeTone
}

const DETAIL_OUTCOME_TEXT: Record<
  TaskLogResult,
  { title: string; note: string; tone: ManualOutcomeTone }
> = {
  running: {
    title: '执行中',
    note: '服务端任务仍在执行，尚未记录最终结果；可稍后手动查询执行结果。',
    tone: 'info',
  },
  success: {
    title: '发送成功',
    note: '已受理各渠道发送请求；已受理不等于消息已送达。',
    tone: 'ok',
  },
  partial: {
    title: '部分失败或未完成',
    note: '部分渠道发送失败，请查看下方逐渠道结果；已发送不代表消息已送达。',
    tone: 'warn',
  },
  failed: {
    title: '发送失败',
    note: '渠道发送失败或执行中断，请查看下方逐渠道结果与安全错误说明。',
    tone: 'danger',
  },
  skipped: {
    title: '已跳过',
    note: '本次未调用任何渠道，已记录跳过日志。',
    tone: 'neutral',
  },
  no_work: {
    title: '无待办',
    note: '今天没有命中的到期域名，本次未调用任何渠道，已记录无待办日志。',
    tone: 'neutral',
  },
  unknown: {
    title: '结果未知',
    note: '任务开始后超过 1 小时仍未结算，不代表任务失败；可手动查询最终结算结果。',
    tone: 'warn',
  },
}

/** 详情结果的标题、安全说明与视觉语义；重放记录明确注明未重复发送。 */
export function describeManualDetailOutcome(
  detail: TaskLogDetailDto,
  replayed: boolean,
): ManualDetailOutcome {
  const base = DETAIL_OUTCOME_TEXT[detail.result]
  let note = base.note
  if (detail.result === 'skipped' && detail.summary?.reason_code !== null) {
    const reason = taskLogReasonLabel(detail.summary?.reason_code)
    if (reason !== null) note = `${reason}：本次未调用任何渠道，已记录跳过日志。`
  }
  if (replayed) {
    note = `这是同一请求的已有记录，本次没有再次发送。${note}`
  }
  return { result: detail.result, title: base.title, note, tone: base.tone }
}

export interface ManualDetailCounts {
  total: number
  sent: number | null
  failed: number | null
  label: string
}

const countNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null

/** 结果区的总数、成功/失败渠道数说明；不臆造不存在的计数。 */
export function describeManualDetailCounts(
  detail: TaskLogDetailDto,
  fallbackChannelIds: readonly number[],
): ManualDetailCounts {
  let total: number
  let sent: number | null
  let failed: number | null
  if (detail.channels !== null) {
    total = detail.channels.length
    sent = detail.channels.filter((channel) => channel.status === 'sent').length
    failed = detail.channels.filter((channel) => channel.status === 'failed').length
  } else {
    const summarySent = countNumber(detail.summary?.sent)
    const summaryFailed = countNumber(detail.summary?.failed)
    if (summarySent !== null && summaryFailed !== null) {
      sent = summarySent
      failed = summaryFailed
      total = summarySent + summaryFailed
    } else {
      sent = null
      failed = null
      total = fallbackChannelIds.length
    }
  }

  const parts: string[] = [`共 ${total} 个渠道`]
  if (sent !== null && failed !== null) {
    parts.push(`已发送 ${sent} 个`)
    parts.push(`失败 ${failed} 个`)
  } else if (detail.result === 'skipped' || detail.result === 'no_work') {
    parts.push('未调用任何渠道')
  } else if (detail.result === 'running' || detail.result === 'unknown') {
    parts.push('渠道结果尚未记录')
  } else {
    parts.push('未记录渠道明细')
  }
  return { total, sent, failed, label: parts.join('，') }
}

export interface ManualUncertainOutcome {
  title: string
  note: string
  tone: ManualOutcomeTone
}

const UNCERTAIN_TEXT: Record<ManualExecutionUncertainReason, { title: string; note: string }> = {
  timeout: {
    title: '执行结果待确认',
    note: '等待执行响应超时，本次请求可能仍在服务端处理中。不能视为发送失败或未发送，请勿重复发起；可查询执行结果。',
  },
  network: {
    title: '执行结果待确认',
    note: '网络连接中断，未能确认发送结果。请求可能已发送，不能视为失败或未发送；请勿重复发起，可查询执行结果。',
  },
  result_unknown: {
    title: '执行结果待确认',
    note: '服务端未能确认最终结果。不能视为发送失败或未发送，请勿重复发起；可查询执行结果。',
  },
  request_in_progress: {
    title: '同一请求仍在执行中',
    note: '服务端表示同一请求尚未结束，当前既不是成功也不是失败；请稍后查询执行结果，不要重复发起。',
  },
  invalid_response: {
    title: '执行结果待确认',
    note: '收到无法识别的响应，无法确认发送结果。请求可能仍在处理中，请勿重复发起；可查询执行结果。',
  },
  result_mismatch: {
    title: '返回记录与本次任务不一致',
    note: '服务端返回的任务记录与本次任务不一致，未展示该记录，也无法确认发送结果；不能视为发送成功或失败。本次请求可能已执行，请勿重复发送，可用原请求编号只读查询执行结果。',
  },
  aborted: {
    title: '执行结果待确认',
    note: '等待执行结果的过程被中断，无法确认发送结果。请勿重复发起；可查询执行结果。',
  },
  unknown: {
    title: '执行结果待确认',
    note: '未能确认发送结果，当前既不是成功也不是失败。请勿重复发起；可查询执行结果。',
  },
}

export function describeManualUncertainOutcome(
  reason: ManualExecutionUncertainReason,
): ManualUncertainOutcome {
  const text = UNCERTAIN_TEXT[reason]
  return { ...text, tone: 'warn' }
}

export interface ManualErrorOutcome {
  title: string
  note: string
  tone: ManualOutcomeTone
  /** 非成功结果徽标文案。 */
  badge: string
}

export function describeManualErrorOutcome(
  errorCode: string | null,
  errorMessage: string | null,
): ManualErrorOutcome {
  if (errorCode === 'request_conflict') {
    return {
      title: '请求编号冲突，本次未执行发送',
      note:
        errorMessage ??
        '该请求编号对应其它操作意图，未展示冲突记录，也未再次发送。请重新预览并确认新的请求。',
      tone: 'danger',
      badge: '未执行',
    }
  }
  if (errorCode === 'invalid_input') {
    return {
      title: '请求内容无效，本次未发送',
      note: errorMessage ?? '请检查选择后重新预览并确认。',
      tone: 'danger',
      badge: '未执行',
    }
  }
  if (errorCode === 'unauthorized') {
    return {
      title: '登录状态已失效，未开始本次发送',
      note: errorMessage ?? '请重新登录后再操作。',
      tone: 'danger',
      badge: '未执行',
    }
  }
  return {
    title: '执行请求未成功',
    note: errorMessage ?? '请求未能完成，请查看任务日志或查询执行结果确认是否留痕。',
    tone: 'danger',
    badge: '请求失败',
  }
}
