import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { FileText, ListPlus, Search } from 'lucide-react'
import type { TaskLogDetailDto } from '@loom/contracts/task-logs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ManualExecutionRecord } from './manual-execution-controller'
import {
  canLookupManualRecord,
  describeManualDetailCounts,
  describeManualDetailOutcome,
  describeManualErrorOutcome,
  describeManualUncertainOutcome,
  type ManualOutcomeTone,
} from './manual-notification-result'
import { TaskLogChannelsSection } from './TaskLogDetailSections'
import { TaskLogResultBadge } from './TaskLogResultBadge'
import { taskLogErrorLabel } from './task-log-labels'

export interface ManualExecutionResultProps {
  record: ManualExecutionRecord
  onLookup: () => void
  onViewDetail: (detail: TaskLogDetailDto) => void
  onNewTask: () => void
}

const TONE_BADGE_CLASS: Record<ManualOutcomeTone, string> = {
  ok: 'bg-status-ok-soft text-status-ok',
  warn: 'bg-status-warn-soft text-status-warn',
  danger: 'bg-status-danger-soft text-status-danger',
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-primary/10 text-primary',
}

function LookupStatusMessage({ record }: { record: ManualExecutionRecord }) {
  const { lookup } = record
  if (lookup.status === 'not_found') {
    return (
      <p
        role="status"
        className="rounded-lg border border-status-warn/30 bg-status-warn-soft/50 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-foreground/90"
      >
        {lookup.errorMessage}
      </p>
    )
  }
  if (lookup.status === 'error') {
    return (
      <p
        role="alert"
        className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-destructive"
      >
        {lookup.errorMessage ?? '查询执行结果失败，请稍后重试。'}
      </p>
    )
  }
  return null
}

/**
 * 手动触发结果区：区分执行中/待确认、成功、部分失败、失败、跳过、无待办与请求错误；
 * 展示逐渠道结果、安全中文错误与总数，已受理不等于已送达；提供显式只读查回、
 * 查看本次详情与发起新任务，不提供自动重试、自动轮询或失败记录补发。
 */
export function ManualExecutionResult({
  record,
  onLookup,
  onViewDetail,
  onNewTask,
}: ManualExecutionResultProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const canLookup = canLookupManualRecord(record)
  const lookupLoading = record.lookup.status === 'loading'

  useEffect(() => {
    headingRef.current?.focus()
  }, [record.phase, record.requestId, record.detail])

  let title = ''
  let note = ''
  let tone: ManualOutcomeTone = 'neutral'
  let badgeText = ''
  let badge: ReactNode = null
  let countsLabel = `共选择 ${record.channelIds.length} 个渠道`

  if (record.phase === 'executing') {
    title = '正在发送，等待服务端结果…'
    note = '已提交本次请求，正在等待服务端处理完成；完成前请保持弹窗打开，不要重复发起发送。'
    tone = 'info'
    badgeText = '执行中'
  } else if (record.phase === 'detail' && record.detail !== null) {
    const outcome = describeManualDetailOutcome(record.detail, record.replayed)
    title = outcome.title
    note = outcome.note
    tone = outcome.tone
    badge = <TaskLogResultBadge result={record.detail.result} />
  } else if (record.phase === 'uncertain') {
    const outcome = describeManualUncertainOutcome(record.uncertainReason ?? 'unknown')
    title = outcome.title
    note = outcome.note
    tone = outcome.tone
    badgeText = '结果待确认'
    countsLabel = `共选择 ${record.channelIds.length} 个渠道，渠道发送结果尚未确认`
  } else {
    const outcome = describeManualErrorOutcome(record.errorCode, record.errorMessage)
    title = outcome.title
    note = outcome.note
    tone = outcome.tone
    badgeText = outcome.badge
    countsLabel =
      record.errorCode === 'request_conflict' || record.errorCode === 'invalid_input'
        ? `共选择 ${record.channelIds.length} 个渠道，本次未调用渠道`
        : `共选择 ${record.channelIds.length} 个渠道，未获得渠道明细`
  }

  const detail = record.phase === 'detail' ? record.detail : null
  const detailCounts =
    detail !== null ? describeManualDetailCounts(detail, record.channelIds) : null
  const topLevelErrorLabel =
    detail !== null && detail.result === 'failed'
      ? (taskLogErrorLabel(detail.error_code) ?? '未记录错误原因')
      : null

  return (
    <section aria-label="手动触发结果" className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {badge ?? (
            <Badge variant="secondary" className={cn('border-transparent', TONE_BADGE_CLASS[tone])}>
              {badgeText}
            </Badge>
          )}
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 text-base font-semibold wrap-anywhere text-foreground outline-none"
          >
            {title}
          </h3>
        </div>
        <p
          role={record.phase === 'error' ? 'alert' : 'status'}
          className="text-sm leading-relaxed wrap-anywhere text-foreground/90"
        >
          {note}
        </p>
        <p className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">
          {detailCounts?.label ?? countsLabel}
        </p>
        {record.phase === 'error' && record.lookupAvailable && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            本次请求可能已在服务端留下任务日志；可查询执行结果确认，任务日志列表已刷新。
          </p>
        )}
        {record.phase === 'detail' && detail?.task_type === 'manual_domain_expiry_reminder' && (
          <p className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">
            {detail.summary?.target_local_date
              ? `目标当地日期 ${detail.summary.target_local_date}`
              : '未记录目标当地日期'}
            {typeof detail.summary?.domain_count === 'number'
              ? `，命中到期域名 ${detail.summary.domain_count} 个`
              : ''}
          </p>
        )}
        {topLevelErrorLabel !== null && (
          <p className="text-xs leading-relaxed wrap-anywhere text-status-danger">
            失败原因：{topLevelErrorLabel}
          </p>
        )}
      </div>

      {detail !== null && detail.channels !== null && (
        <TaskLogChannelsSection channels={detail.channels} result={detail.result} />
      )}

      {detail !== null && detail.channels === null && (
        <p className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
          {detail.result === 'skipped' || detail.result === 'no_work'
            ? '本次未调用任何渠道，因此没有逐渠道结果。'
            : detail.result === 'running' || detail.result === 'unknown'
              ? '尚未记录渠道结果；可稍后手动查询执行结果。'
              : '本次未记录渠道明细。'}
        </p>
      )}

      <LookupStatusMessage record={record} />

      {record.phase !== 'executing' && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {canLookup && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn(
                'h-10 w-full touch-manipulation sm:h-8 sm:w-auto',
                lookupLoading && 'cursor-not-allowed opacity-50',
              )}
              aria-disabled={lookupLoading || undefined}
              aria-busy={lookupLoading || undefined}
              onClick={() => {
                if (lookupLoading) return
                onLookup()
              }}
            >
              <Search aria-hidden="true" />
              {lookupLoading
                ? '正在查询执行结果…'
                : record.lookup.status === 'idle'
                  ? '查询执行结果'
                  : '再次查询执行结果'}
            </Button>
          )}
          {detail !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto"
              onClick={() => onViewDetail(detail)}
            >
              <FileText aria-hidden="true" />
              查看本次详情
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-10 w-full touch-manipulation sm:h-8 sm:w-auto sm:ml-auto"
            onClick={onNewTask}
          >
            <ListPlus aria-hidden="true" />
            发起新任务
          </Button>
        </div>
      )}

      {record.phase !== 'executing' && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {record.phase === 'detail'
            ? '已受理发送请求不代表消息已送达；查询执行结果只读，不会重新发送。'
            : canLookup
              ? '查询执行结果只读，使用本次同一请求编号，不会重新发送，也不会自动轮询。'
              : '本次不会自动重试、自动轮询或重复发送；确认后可明确发起新任务。'}
        </p>
      )}
    </section>
  )
}
