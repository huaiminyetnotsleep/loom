import type { NotificationChannelDto } from '@loom/contracts/notifications'
import type { EffectiveTimeZone } from '@loom/contracts/time-zone'
import { Skeleton } from '@/components/ui/skeleton'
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
import { cn } from '@/lib/utils'
import { NotificationChannelActions } from './NotificationChannelActions'
import { NotificationChannelBadge } from './NotificationChannelBadge'
import { NotificationChannelEnabledSwitch } from './NotificationChannelEnabledSwitch'
import { NotificationChannelLastDelivery } from './NotificationChannelLastDelivery'

/**
 * 通知渠道表格的列定义：真实表头、表体单元格与加载骨架共用同一份列顺序和宽度类。
 * 六列依次为类型、名称、凭据、最近发送、启用、操作。
 */
export const NOTIFICATION_CHANNEL_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'type',
    label: '类型',
    headClassName: 'w-24 whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: (
      <SkeletonText
        className="inline-flex h-5 w-fit items-center rounded-4xl px-2 text-xs font-medium"
        barClassName="rounded-4xl"
      >
        Discord
      </SkeletonText>
    ),
  },
  {
    key: 'name',
    label: '名称',
    headClassName: 'min-w-36',
    cellClassName: 'min-w-36 max-w-64 whitespace-normal',
    placeholder: (
      <SkeletonText className="block w-fit max-w-48 text-sm leading-snug font-medium">
        飞书通知群
      </SkeletonText>
    ),
  },
  {
    key: 'hint',
    label: '凭据',
    headClassName: 'min-w-32',
    cellClassName: 'min-w-32 max-w-56 whitespace-normal',
    placeholder: (
      <SkeletonText className="w-fit max-w-40 font-mono text-xs break-all">****1234</SkeletonText>
    ),
  },
  {
    key: 'lastDelivery',
    label: '最近发送',
    headClassName: 'min-w-44',
    cellClassName: 'min-w-44 max-w-72 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-col gap-0.5">
        <SkeletonText className="w-fit text-xs whitespace-nowrap tabular-nums">
          2026-12-25 20:00:00
        </SkeletonText>
        <SkeletonText className="block w-fit max-w-56 text-xs leading-snug">
          失败：对方拒绝了请求
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'enabled',
    label: '启用',
    headClassName: 'w-16 whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />,
  },
  {
    key: 'actions',
    label: '操作',
    headClassName: 'w-48 whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: (
      <div className="flex items-center gap-1">
        <SkeletonText className="inline-flex h-6 w-fit items-center px-2 text-xs">
          发送测试
        </SkeletonText>
        <SkeletonText className="inline-flex h-6 w-fit items-center px-2 text-xs">
          编辑
        </SkeletonText>
        <SkeletonText className="inline-flex h-6 w-fit items-center px-2 text-xs">
          删除
        </SkeletonText>
      </div>
    ),
  },
]

const [typeColumn, nameColumn, hintColumn, lastDeliveryColumn, enabledColumn, actionsColumn] =
  NOTIFICATION_CHANNEL_TABLE_COLUMNS

export interface NotificationChannelTableProps {
  channels: readonly NotificationChannelDto[]
  timeZone: EffectiveTimeZone | null
  togglingIds: ReadonlySet<number>
  testingIds: ReadonlySet<number>
  onToggle: (channel: NotificationChannelDto, enabled: boolean) => void
  onTest: (channel: NotificationChannelDto) => void
  onEdit: (channel: NotificationChannelDto) => void
  onDelete: (channel: NotificationChannelDto) => void
}

/** 通知渠道表格（桌面列表）：展示类型、名称、凭据摘要、最近发送、启用开关与操作。 */
export function NotificationChannelTable({
  channels,
  timeZone,
  togglingIds,
  testingIds,
  onToggle,
  onTest,
  onEdit,
  onDelete,
}: NotificationChannelTableProps) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader className="[&_tr]:border-b-0">
          <TableRow>
            {NOTIFICATION_CHANNEL_TABLE_COLUMNS.map((column) => (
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
          {channels.map((channel) => (
            <TableRow key={channel.id} data-notification-channel-row={channel.id}>
              <TableCell className={typeColumn.cellClassName}>
                <NotificationChannelBadge type={channel.type} />
              </TableCell>
              <TableCell className={nameColumn.cellClassName}>
                <span className="text-sm leading-snug font-medium wrap-anywhere text-foreground">
                  {channel.name}
                </span>
              </TableCell>
              <TableCell className={hintColumn.cellClassName}>
                <span className="font-mono text-xs break-all text-muted-foreground">
                  {channel.hint}
                </span>
              </TableCell>
              <TableCell className={lastDeliveryColumn.cellClassName}>
                <NotificationChannelLastDelivery
                  delivery={channel.lastDelivery}
                  timeZone={timeZone}
                />
              </TableCell>
              <TableCell className={enabledColumn.cellClassName}>
                <NotificationChannelEnabledSwitch
                  channel={channel}
                  toggling={togglingIds.has(channel.id)}
                  onToggle={onToggle}
                />
              </TableCell>
              <TableCell className={actionsColumn.cellClassName}>
                <NotificationChannelActions
                  channel={channel}
                  testing={testingIds.has(channel.id)}
                  onTest={onTest}
                  onEdit={onEdit}
                  onDelete={onDelete}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
