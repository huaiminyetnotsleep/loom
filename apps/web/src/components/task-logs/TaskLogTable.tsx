import type { TaskLogSummaryDto } from '@loom/contracts/task-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { cn } from '@/lib/utils'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'
import { TABLE_STICKY_HEAD_CLASS } from '@/components/shared/list-layout'
import { TaskLogEmptyState } from './TaskLogEmptyState'
import { TaskLogResultBadge } from './TaskLogResultBadge'
import { taskLogDetailButtonLabel, taskTypeLabel, triggerSourceLabel } from './task-log-labels'
import { describeTaskLogSummary } from './task-log-summary'
import { formatTaskLogDuration, formatTaskLogTime } from './task-log-time'

/**
 * 任务日志表格的列定义：真实表头、表体单元格与加载骨架共用同一份列顺序和宽度类。
 * 六列依次为执行时间、任务名称、触发方式、执行结果、摘要、耗时。
 */
export const TASK_LOG_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'startedAt',
    label: '执行时间',
    headClassName: 'min-w-40 whitespace-nowrap',
    cellClassName: 'min-w-40 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="w-fit text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        2026-12-25 20:00:00
      </SkeletonText>
    ),
  },
  {
    key: 'taskName',
    label: '任务名称',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 whitespace-normal',
    placeholder: (
      <SkeletonText className="block w-fit max-w-36 text-sm leading-snug font-medium">
        域名到期提醒
      </SkeletonText>
    ),
  },
  {
    key: 'trigger',
    label: '触发方式',
    headClassName: 'min-w-24 whitespace-nowrap',
    cellClassName: 'min-w-24 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="w-fit text-xs text-muted-foreground">服务启动</SkeletonText>
    ),
  },
  {
    key: 'result',
    label: '执行结果',
    headClassName: 'min-w-36 whitespace-nowrap',
    cellClassName: 'min-w-36 whitespace-nowrap',
    placeholder: (
      <SkeletonText
        className="inline-flex h-5 w-fit items-center rounded-4xl px-2 text-xs font-medium whitespace-nowrap"
        barClassName="rounded-4xl"
      >
        部分失败或未完成
      </SkeletonText>
    ),
  },
  {
    key: 'summary',
    label: '摘要',
    headClassName: 'min-w-56',
    cellClassName: 'min-w-56 max-w-96 whitespace-normal',
    placeholder: (
      <SkeletonText
        className="block w-full max-w-80 text-sm leading-relaxed"
        contentClassName="line-clamp-2"
      >
        目标日期 2026-12-25，到期域名 12 个，生成提醒 3 条
      </SkeletonText>
    ),
  },
  {
    key: 'duration',
    label: '耗时',
    headClassName: 'min-w-20 whitespace-nowrap',
    cellClassName: 'min-w-20 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="w-fit text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        1.2 秒
      </SkeletonText>
    ),
  },
]

const [
  startedAtColumn,
  taskNameColumn,
  triggerColumn,
  resultColumn,
  summaryColumn,
  durationColumn,
] = TASK_LOG_TABLE_COLUMNS

export interface TaskLogTableProps {
  logs: readonly TaskLogSummaryDto[]
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  /** 当前有筛选条件，用于区分两类空状态。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 打开右侧详情抽屉；提供时整行可点击，任务名称另为可聚焦详情按钮。 */
  onView?: (log: TaskLogSummaryDto, anchor?: HTMLElement | null) => void
  /** 当前详情抽屉正在查看的记录 id；柔和突出对应行。 */
  activeId?: number | null
}

function TaskLogTableRow({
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
  const typeLabel = taskTypeLabel(log.task_type)
  const detailLabel = taskLogDetailButtonLabel(log)
  const summary = describeTaskLogSummary(log)
  return (
    <TableRow
      data-task-log-row={log.id}
      data-active={active || undefined}
      className={cn('group/row', onView && 'cursor-pointer', active && 'bg-accent/55')}
      onClick={onView ? (event) => onView(log, event.currentTarget) : undefined}
    >
      <TableCell className={startedAtColumn.cellClassName}>
        <time
          dateTime={log.started_at}
          className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {formatTaskLogTime(log.started_at, timeZone)}
        </time>
      </TableCell>
      <TableCell className={taskNameColumn.cellClassName}>
        {onView ? (
          <button
            type="button"
            data-dialog-opener=""
            aria-label={detailLabel}
            className="max-w-full cursor-pointer rounded-sm text-left text-sm leading-snug font-medium wrap-anywhere text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => {
              event.stopPropagation()
              onView(log, event.currentTarget)
            }}
          >
            {typeLabel}
          </button>
        ) : (
          <span className="text-sm leading-snug font-medium wrap-anywhere text-foreground">
            {typeLabel}
          </span>
        )}
      </TableCell>
      <TableCell className={triggerColumn.cellClassName}>
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {triggerSourceLabel(log.trigger_source)}
        </span>
      </TableCell>
      <TableCell className={resultColumn.cellClassName}>
        <TaskLogResultBadge result={log.result} />
      </TableCell>
      <TableCell className={summaryColumn.cellClassName}>
        <p className="min-w-0 text-sm leading-relaxed wrap-anywhere text-foreground/90">
          {summary}
        </p>
      </TableCell>
      <TableCell className={durationColumn.cellClassName}>
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {formatTaskLogDuration(log.duration_ms)}
        </span>
      </TableCell>
    </TableRow>
  )
}

/** 任务日志表格（桌面列表）：只读六列，点击行或任务名称按钮按需打开详情抽屉。 */
export function TaskLogTable({
  logs,
  timeZone,
  filtered = false,
  onClearFilters,
  onView,
  activeId = null,
}: TaskLogTableProps) {
  return (
    <div className="overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible">
      <Table>
        <TableHeader className="[&_tr]:border-b-0">
          <TableRow>
            {TASK_LOG_TABLE_COLUMNS.map((column) => (
              <TableHead
                key={column.key}
                className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
              >
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.length === 0 ? (
            <TableRow>
              <TableCell colSpan={TASK_LOG_TABLE_COLUMNS.length} className="whitespace-normal">
                <TaskLogEmptyState
                  filtered={filtered}
                  onClearFilters={onClearFilters}
                  className="min-h-36 py-6"
                />
              </TableCell>
            </TableRow>
          ) : (
            logs.map((log) => (
              <TaskLogTableRow
                key={log.id}
                log={log}
                timeZone={timeZone}
                onView={onView}
                active={activeId === log.id}
              />
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}
