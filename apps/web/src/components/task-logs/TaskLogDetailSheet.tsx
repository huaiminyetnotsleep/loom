import type { ReactNode } from 'react'
import { ListChecks, RefreshCw } from 'lucide-react'
import { TASK_LOG_STEPS_BY_TYPE } from '@loom/contracts/task-logs'
import type { TaskLogDetailDto, TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { QueryErrorState } from '@/components/shared/QueryErrorState'
import {
  DETAIL_SHEET_HEADER_CLASS,
  DetailEmptyValue,
  DetailRow,
  DetailSheet,
  useLastNonNull,
} from '@/components/shared/DetailSheet'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { Button } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { TaskLogChannelsSection, TaskLogStepsSection } from './TaskLogDetailSections'
import { TaskLogDetailSkeleton } from './TaskLogDetailSkeleton'
import { TaskLogResultBadge } from './TaskLogResultBadge'
import {
  runtimeLabel,
  taskLogErrorLabel,
  taskLogReasonLabel,
  taskTypeLabel,
  triggerSourceLabel,
} from './task-log-labels'
import { isTaskLogUnavailableError, selectTaskLogDetail } from './task-log-query'
import {
  describeTaskLogSummary,
  taskLogLateSettlementNote,
  taskLogResultNote,
} from './task-log-summary'
import { describeTaskLogTime, formatTaskLogDuration, formatTaskLogTime } from './task-log-time'
import { useTaskLogDetail } from './use-task-log-detail'

export interface TaskLogDetailSheetProps {
  /** 当前正在查看的任务日志摘要；null 表示抽屉关闭。 */
  log: TaskLogSummaryDto | null
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  /** 变化且抽屉打开时按当前记录重取详情（刷新执行中任务用）。 */
  refreshToken?: number
  /** 页面刷新进行中（列表或详情）：语义禁用抽屉里的刷新入口，不丢失焦点。 */
  refreshing?: boolean
  /** 抽屉内刷新入口：复用页面的列表与当前详情刷新逻辑。 */
  onRefresh: () => void
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}

function TaskLogUnavailable() {
  return (
    <div
      role="alert"
      className="flex min-h-36 flex-col items-center justify-center px-4 py-10 text-center"
    >
      <ListChecks aria-hidden="true" className="size-8 text-muted-foreground/50" />
      <p className="mt-3 text-sm font-medium text-foreground">任务日志不存在或已过期</p>
      <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
        该任务日志可能已超过 30 天保留期，无法再查看。
      </p>
    </div>
  )
}

function TaskLogTimeRow({
  label,
  iso,
  timeZone,
}: {
  label: string
  iso: string | null
  timeZone: EffectiveTimeZone | null
}) {
  if (iso === null) {
    return (
      <DetailRow label={label}>
        <DetailEmptyValue />
      </DetailRow>
    )
  }
  const time = describeTaskLogTime(iso, timeZone)
  return (
    <DetailRow label={label} layout="stacked">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground tabular-nums">{time.local}</span>
        <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          <span>时区 {time.timezone}</span>
          {time.utc !== null && <span>UTC {time.utc}</span>}
        </span>
      </div>
    </DetailRow>
  )
}

function TaskLogDetailRows({
  detail,
  timeZone,
}: {
  detail: TaskLogDetailDto
  timeZone: EffectiveTimeZone | null
}) {
  const resultNote = taskLogResultNote(detail.result)
  const lateSettlementNote = taskLogLateSettlementNote(detail.result, detail.duration_ms)
  const errorLabel = taskLogErrorLabel(detail.error_code)
  const reasonLabel = taskLogReasonLabel(detail.summary?.reason_code)
  const showError = errorLabel !== null || detail.result === 'failed'
  const isSkipped = detail.result === 'skipped'
  const showReason = reasonLabel !== null || isSkipped
  const showTargetDate =
    detail.task_type === 'notification_tick' || detail.task_type === 'manual_domain_expiry_reminder'
  const targetDate = detail.summary?.target_local_date ?? null
  const isAutomaticTask = TASK_LOG_STEPS_BY_TYPE[detail.task_type].length > 0
  const summaryText = describeTaskLogSummary(detail)

  return (
    <div>
      <dl className="divide-y divide-border/50">
        <DetailRow label="任务名称">{taskTypeLabel(detail.task_type)}</DetailRow>

        <DetailRow label="运行环境">{runtimeLabel(detail.runtime)}</DetailRow>

        <DetailRow label="触发方式">{triggerSourceLabel(detail.trigger_source)}</DetailRow>

        <DetailRow label="执行结果" layout="stacked">
          <div className="flex flex-col gap-1">
            <div>
              <TaskLogResultBadge result={detail.result} />
            </div>
            {resultNote !== null && (
              <p className="text-xs leading-relaxed text-muted-foreground">{resultNote}</p>
            )}
            {lateSettlementNote !== null && (
              <p className="text-xs leading-relaxed text-muted-foreground">{lateSettlementNote}</p>
            )}
          </div>
        </DetailRow>

        <TaskLogTimeRow label="计划时间" iso={detail.planned_at} timeZone={timeZone} />

        <TaskLogTimeRow label="实际开始" iso={detail.started_at} timeZone={timeZone} />

        <TaskLogTimeRow label="实际结束" iso={detail.finished_at} timeZone={timeZone} />

        <DetailRow label="耗时">
          {detail.duration_ms === null ? (
            <DetailEmptyValue />
          ) : (
            <span className="tabular-nums">{formatTaskLogDuration(detail.duration_ms)}</span>
          )}
        </DetailRow>

        {showError && (
          <DetailRow label="错误原因">
            <span className="wrap-anywhere">{errorLabel ?? '未记录错误原因'}</span>
          </DetailRow>
        )}

        {showReason && (
          <DetailRow label={isSkipped ? '跳过原因' : '说明'}>
            <span className="wrap-anywhere">
              {reasonLabel ?? (isSkipped ? '未记录跳过原因' : '未记录说明')}
            </span>
          </DetailRow>
        )}

        {showTargetDate && (
          <DetailRow label="目标日期" layout="stacked">
            {targetDate === null ? (
              <DetailEmptyValue />
            ) : (
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground tabular-nums">
                  {targetDate}
                </span>
                <span className="text-xs text-muted-foreground">
                  任务记录的目标名义日期，不随显示时区换算。
                </span>
              </div>
            )}
          </DetailRow>
        )}

        <DetailRow label="执行摘要" layout="stacked">
          <p className="text-sm leading-relaxed wrap-anywhere text-foreground/90">{summaryText}</p>
        </DetailRow>
      </dl>

      {isAutomaticTask ? (
        <TaskLogStepsSection steps={detail.steps} />
      ) : (
        <TaskLogChannelsSection channels={detail.channels} result={detail.result} />
      )}

      <p className="mt-3 border-t border-border/50 pt-3 text-xs leading-relaxed text-muted-foreground">
        任务日志仅记录调度与执行过程，不是消息送达凭证；已生成提醒不等于已送达。
      </p>
    </div>
  )
}

function TaskLogDetailSheetContent({
  summary,
  timeZone,
  refreshToken,
  refreshing,
  onRefresh,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  summary: TaskLogSummaryDto
  timeZone: EffectiveTimeZone | null
  refreshToken: number
  refreshing: boolean
  onRefresh: () => void
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const detailQuery = useTaskLogDetail(summary.id, open, refreshToken)
  const detailRetry = useQueryRetry(detailQuery, summary.id)
  const detail = detailQuery.isError ? undefined : selectTaskLogDetail(summary.id, detailQuery.data)
  const unavailable = detailQuery.isError && isTaskLogUnavailableError(detailQuery.error)
  const headerLog = detail ?? summary
  const refreshBusy = refreshing || detailQuery.isFetching

  let body: ReactNode
  if (unavailable) {
    body = <TaskLogUnavailable />
  } else if (detailQuery.isError) {
    body = detailRetry.showError ? (
      <QueryErrorState
        title="任务详情加载失败。"
        description="请检查网络后重试。"
        onRetry={detailRetry.retry}
        retrying={detailRetry.retrying}
        className="min-h-36 py-6"
      />
    ) : (
      <TaskLogDetailSkeleton />
    )
  } else if (detail !== undefined) {
    body = <TaskLogDetailRows detail={detail} timeZone={timeZone} />
  } else {
    body = <TaskLogDetailSkeleton />
  }

  return (
    <DetailSheet
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      showNotes={false}
      body={body}
      header={
        <SheetHeader className={DETAIL_SHEET_HEADER_CLASS}>
          <div className="flex items-start justify-between gap-2">
            <SheetTitle className="min-w-0 break-all text-base font-semibold">
              {taskTypeLabel(headerLog.task_type)}
            </SheetTitle>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 gap-1 px-2"
              aria-label="刷新当前任务日志"
              aria-disabled={refreshBusy || undefined}
              aria-busy={refreshBusy || undefined}
              onClick={() => {
                if (!refreshBusy) onRefresh()
              }}
            >
              <RefreshCw
                aria-hidden="true"
                className={cn('size-3.5', refreshBusy && 'motion-safe:animate-spin')}
              />
              <span>刷新</span>
            </Button>
          </div>
          <SheetDescription className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
            <TaskLogResultBadge result={headerLog.result} />
            <time dateTime={headerLog.started_at} className="tabular-nums">
              {formatTaskLogTime(headerLog.started_at, timeZone)}
            </time>
          </SheetDescription>
        </SheetHeader>
      }
    />
  )
}

/**
 * 任务日志详情抽屉：先展示摘要头部，打开时按编号按需请求详情接口，
 * 加载中/过期 404/网络失败分别处理；按运行环境、真实步骤或渠道结果展示，
 * 不显示原始字段、JSON 或错误堆栈。关闭时保留最后一次摘要供退出动画使用；
 * 切换编号时旧摘要数据不会被采用。
 */
export function TaskLogDetailSheet({
  log,
  timeZone,
  refreshToken = 0,
  refreshing = false,
  onRefresh,
  onOpenChange,
  onCloseAutoFocus,
}: TaskLogDetailSheetProps) {
  const shownLog = useLastNonNull(log)
  if (shownLog === null) {
    return (
      <DetailSheet
        open={false}
        onOpenChange={onOpenChange}
        onCloseAutoFocus={onCloseAutoFocus}
        showNotes={false}
      />
    )
  }
  return (
    <TaskLogDetailSheetContent
      summary={shownLog}
      timeZone={timeZone}
      refreshToken={refreshToken}
      refreshing={refreshing}
      onRefresh={onRefresh}
      open={log !== null}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
