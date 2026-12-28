import type { OperationLogSummaryDto } from '@loom/contracts/operation-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'
import { TABLE_ROW_REVEAL_CLASS, TABLE_STICKY_HEAD_CLASS } from '@/components/shared/list-layout'
import { OperationLogDevice } from './OperationLogDevice'
import { OperationLogEmptyState } from './OperationLogEmptyState'
import { OperationLogIp } from './OperationLogIp'
import {
  operationLogActionLabel,
  operationLogDetailButtonLabel,
  operationLogObjectInfo,
} from './operation-log-labels'
import { OperationLogObjectValue } from './OperationLogObjectValue'
import { OperationLogResultBadge } from './OperationLogResultBadge'
import { formatOperationLogTime } from './operation-log-time'

/**
 * 操作日志表格的列定义：真实表头、表体单元格与加载骨架共用同一份列顺序和宽度类。
 * 六列依次为操作时间、操作类型、操作对象、操作设备、IP地址、结果。
 */
export const OPERATION_LOG_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'occurredAt',
    label: '操作时间',
    headClassName: 'min-w-40 whitespace-nowrap',
    cellClassName: 'min-w-40 whitespace-nowrap',
    placeholder: (
      <SkeletonText className="w-fit text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        2026-12-25 20:00:00
      </SkeletonText>
    ),
  },
  {
    key: 'action',
    label: '操作类型',
    headClassName: 'min-w-28 whitespace-nowrap',
    cellClassName: 'min-w-28 max-w-52 whitespace-normal',
    placeholder: (
      <SkeletonText className="block w-fit max-w-44 text-sm leading-snug font-medium">
        批量删除域名
      </SkeletonText>
    ),
  },
  {
    key: 'object',
    label: '操作对象',
    headClassName: 'min-w-40',
    cellClassName: 'min-w-40 max-w-72 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-col gap-0.5">
        <SkeletonText
          className="block w-fit max-w-56 text-sm leading-snug font-medium"
          contentClassName="line-clamp-2"
        >
          example-domain.com
        </SkeletonText>
        <SkeletonText className="w-fit font-mono text-xs">#12</SkeletonText>
      </div>
    ),
  },
  {
    key: 'device',
    label: '操作设备',
    headClassName: 'min-w-40 whitespace-nowrap',
    cellClassName: 'min-w-40 max-w-64 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 items-center gap-2">
        <Skeleton className="size-4 shrink-0 rounded" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <SkeletonText className="w-fit max-w-40 truncate text-xs leading-snug">
            Chrome 131.0.6778.86
          </SkeletonText>
          <SkeletonText className="w-fit max-w-36 truncate text-xs leading-snug">
            macOS 15.1
          </SkeletonText>
        </div>
      </div>
    ),
  },
  {
    key: 'ip',
    label: 'IP地址',
    headClassName: 'min-w-44 whitespace-nowrap',
    cellClassName: 'min-w-44 max-w-64 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 items-center gap-0.5">
        <SkeletonText className="min-w-0 max-w-full font-mono text-xs break-all">
          2001:db8:85a3::8a2e:370:7334
        </SkeletonText>
        <Skeleton className="size-6 shrink-0 rounded" />
      </div>
    ),
  },
  {
    key: 'result',
    label: '结果',
    headClassName: 'whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: (
      <SkeletonText
        className="inline-flex h-5 w-fit items-center rounded-4xl px-2 text-xs font-medium"
        barClassName="rounded-4xl"
      >
        部分完成
      </SkeletonText>
    ),
  },
]

const [occurredAtColumn, actionColumn, objectColumn, deviceColumn, ipColumn, resultColumn] =
  OPERATION_LOG_TABLE_COLUMNS

export interface OperationLogTableProps {
  logs: readonly OperationLogSummaryDto[]
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  /** 当前有搜索或筛选条件，用于区分两类空状态。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 打开右侧详情抽屉；提供时整行可点击，操作类型另为可聚焦详情按钮。 */
  onView?: (log: OperationLogSummaryDto, anchor?: HTMLElement | null) => void
  /** 当前详情抽屉正在查看的记录 id；柔和突出对应行。 */
  activeId?: number | null
}

function OperationLogTableRow({
  log,
  timeZone,
  onView,
  active,
}: {
  log: OperationLogSummaryDto
  timeZone: EffectiveTimeZone | null
  onView?: (log: OperationLogSummaryDto, anchor?: HTMLElement | null) => void
  active: boolean
}) {
  const actionLabel = operationLogActionLabel(log)
  const detailLabel = operationLogDetailButtonLabel(log)
  return (
    <TableRow
      data-operation-log-row={log.id}
      data-active={active || undefined}
      className={cn('group/row', onView && 'cursor-pointer', active && 'bg-accent/55')}
      onClick={onView ? (event) => onView(log, event.currentTarget) : undefined}
    >
      <TableCell className={occurredAtColumn.cellClassName}>
        <time
          dateTime={log.occurred_at}
          className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {formatOperationLogTime(log.occurred_at, timeZone)}
        </time>
      </TableCell>
      <TableCell className={actionColumn.cellClassName}>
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
            {actionLabel}
          </button>
        ) : (
          <span className="text-sm leading-snug font-medium wrap-anywhere text-foreground">
            {actionLabel}
          </span>
        )}
      </TableCell>
      <TableCell className={objectColumn.cellClassName}>
        <OperationLogObjectValue
          info={operationLogObjectInfo(log)}
          primaryClassName="line-clamp-2"
        />
      </TableCell>
      <TableCell className={deviceColumn.cellClassName}>
        <OperationLogDevice log={log} />
      </TableCell>
      <TableCell className={ipColumn.cellClassName}>
        <OperationLogIp ip={log.client_ip} copyClassName={TABLE_ROW_REVEAL_CLASS} />
      </TableCell>
      <TableCell className={resultColumn.cellClassName}>
        <OperationLogResultBadge result={log.result} />
      </TableCell>
    </TableRow>
  )
}

/** 操作日志表格（桌面列表）：只读六列，点击行或操作类型按钮按需打开详情抽屉。 */
export function OperationLogTable({
  logs,
  timeZone,
  filtered = false,
  onClearFilters,
  onView,
  activeId = null,
}: OperationLogTableProps) {
  return (
    <div className="overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible">
      <TooltipProvider delayDuration={150}>
        <Table>
          <TableHeader className="[&_tr]:border-b-0">
            <TableRow>
              {OPERATION_LOG_TABLE_COLUMNS.map((column) => (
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
                <TableCell
                  colSpan={OPERATION_LOG_TABLE_COLUMNS.length}
                  className="whitespace-normal"
                >
                  <OperationLogEmptyState
                    filtered={filtered}
                    onClearFilters={onClearFilters}
                    className="min-h-36 py-6"
                  />
                </TableCell>
              </TableRow>
            ) : (
              logs.map((log) => (
                <OperationLogTableRow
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
      </TooltipProvider>
    </div>
  )
}
