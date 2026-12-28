import type { OperationLogSummaryDto } from '@loom/contracts/operation-logs'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Card } from '@/components/ui/card'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { ClickableCardBody } from '@/components/shared/ClickableCardBody'
import { cn } from '@/lib/utils'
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

export interface OperationLogCardListProps {
  logs: readonly OperationLogSummaryDto[]
  /** 统一展示时间所用的系统生效时区；null 时不回退宿主时区。 */
  timeZone: EffectiveTimeZone | null
  filtered?: boolean
  onClearFilters?: () => void
  /** 点击卡片主体打开详情抽屉；anchor 是触发卡片的主体元素。 */
  onView?: (log: OperationLogSummaryDto, anchor?: HTMLElement | null) => void
  /** 当前详情抽屉正在查看的记录 id；柔和突出对应卡片。 */
  activeId?: number | null
}

function OperationLogCard({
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
    <Card
      data-operation-log-card={log.id}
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
        {/* 操作时间 + 结果 */}
        <div className="flex min-w-0 items-start justify-between gap-2">
          <time
            dateTime={log.occurred_at}
            className="min-w-0 truncate text-xs text-muted-foreground tabular-nums"
          >
            {formatOperationLogTime(log.occurred_at, timeZone)}
          </time>
          <OperationLogResultBadge result={log.result} />
        </div>

        {/* 操作类型 */}
        <p className="mt-1.5 min-w-0 text-sm leading-snug font-medium wrap-anywhere text-foreground">
          {actionLabel}
        </p>

        {/* 操作对象 */}
        <div className="mt-1.5 min-w-0">
          <OperationLogObjectValue
            info={operationLogObjectInfo(log)}
            primaryClassName="line-clamp-2"
          />
        </div>

        {/* 操作设备：图标 + 浏览器 + 系统 */}
        <div className="mt-2.5 min-w-0">
          <OperationLogDevice log={log} />
        </div>

        {/* IP 地址（可复制，不触发卡片详情） */}
        <div className="mt-2 flex min-w-0 items-start gap-2">
          <span className="mt-0.5 shrink-0 text-xs text-muted-foreground">IP地址</span>
          <OperationLogIp
            ip={log.client_ip}
            className="min-w-0 flex-1"
            copyClassName="size-10 touch-manipulation text-muted-foreground hover:text-foreground"
          />
        </div>
      </ClickableCardBody>
    </Card>
  )
}

/** 窄屏操作日志卡片列表；字段与桌面表格一致，点击卡片主体打开详情抽屉。 */
export function OperationLogCardList({
  logs,
  timeZone,
  filtered = false,
  onClearFilters,
  onView,
  activeId = null,
}: OperationLogCardListProps) {
  if (logs.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <OperationLogEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={150}>
      <ul className={CARD_LIST_GRID_CLASS}>
        {logs.map((log) => (
          <li key={log.id} className="min-w-0">
            <OperationLogCard
              log={log}
              timeZone={timeZone}
              onView={onView}
              active={activeId === log.id}
            />
          </li>
        ))}
      </ul>
    </TooltipProvider>
  )
}
