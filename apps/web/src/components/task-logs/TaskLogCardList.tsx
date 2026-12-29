import type { TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Card } from '@/components/ui/card'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { ClickableCardBody } from '@/components/shared/ClickableCardBody'
import { cn } from '@/lib/utils'
import { TaskLogEmptyState } from './TaskLogEmptyState'
import { TaskLogResultBadge } from './TaskLogResultBadge'
import { taskLogDetailButtonLabel, taskTypeLabel, triggerSourceLabel } from './task-log-labels'
import { describeTaskLogSummary } from './task-log-summary'
import { formatTaskLogDuration, formatTaskLogTime } from './task-log-time'

export interface TaskLogCardListProps {
  logs: readonly TaskLogSummaryDto[]
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  filtered?: boolean
  onClearFilters?: () => void
  /** 点击卡片主体打开详情抽屉；anchor 是触发卡片的主体元素。 */
  onView?: (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void
  /** 当前详情抽屉正在查看的记录 id；柔和突出对应卡片。 */
  activeId?: number | null
}

function TaskLogCard({
  log,
  timeZone,
  onView,
  active,
}: {
  log: TaskLogSummaryDto
  timeZone: EffectiveTimeZone | null
  onView?: (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void
  active: boolean
}) {
  const detailLabel = taskLogDetailButtonLabel(log)
  return (
    <Card
      data-task-log-card={log.id}
      data-active={active || undefined}
      className={cn(
        'relative min-w-0 gap-0 overflow-hidden rounded-2xl py-0 shadow-xs ring-border/75',
        active && 'bg-accent/40 ring-ring/50',
      )}
    >
      <ClickableCardBody
        onView={onView ? (anchor) => onView(log, anchor) : undefined}
        label={detailLabel}
      >
        {/* 执行时间 + 执行结果 */}
        <div className="flex min-w-0 items-start justify-between gap-2">
          <time
            dateTime={log.started_at}
            className="min-w-0 truncate text-xs text-muted-foreground tabular-nums"
          >
            {formatTaskLogTime(log.started_at, timeZone)}
          </time>
          <TaskLogResultBadge result={log.result} />
        </div>

        {/* 任务名称 */}
        <p className="mt-1.5 min-w-0 text-sm leading-snug font-medium wrap-anywhere text-foreground">
          {taskTypeLabel(log.task_type)}
        </p>

        {/* 触发方式、耗时 */}
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-baseline gap-x-2 gap-y-1 text-xs">
          <dt className="text-muted-foreground">触发方式</dt>
          <dd className="min-w-0 text-foreground/90">{triggerSourceLabel(log.trigger_source)}</dd>
          <dt className="text-muted-foreground">耗时</dt>
          <dd className="min-w-0 text-foreground/90 tabular-nums">
            {formatTaskLogDuration(log.duration_ms)}
          </dd>
        </dl>

        {/* 摘要 */}
        <p className="mt-2 min-w-0 text-sm leading-relaxed wrap-anywhere text-foreground/90">
          {describeTaskLogSummary(log)}
        </p>
      </ClickableCardBody>
    </Card>
  )
}

/** 窄屏任务日志卡片列表；字段与桌面表格一致，点击卡片主体打开详情抽屉。 */
export function TaskLogCardList({
  logs,
  timeZone,
  filtered = false,
  onClearFilters,
  onView,
  activeId = null,
}: TaskLogCardListProps) {
  if (logs.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <TaskLogEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <ul className={CARD_LIST_GRID_CLASS}>
      {logs.map((log) => (
        <li key={log.id} className="min-w-0">
          <TaskLogCard log={log} timeZone={timeZone} onView={onView} active={activeId === log.id} />
        </li>
      ))}
    </ul>
  )
}
