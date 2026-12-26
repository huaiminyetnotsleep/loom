import { BellRing, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface NotificationChannelEmptyStateProps {
  onCreate: () => void
}

/** 渠道列表空状态：说明用途并引导新建第一个渠道。 */
export function NotificationChannelEmptyState({ onCreate }: NotificationChannelEmptyStateProps) {
  return (
    <ListEmptyState
      filtered={false}
      emptyIcon={BellRing}
      emptyTitle="还没有通知渠道"
      emptyDescription="新建一个渠道，到期提醒和关键操作通知会发送到这里。"
      emptyActionLabel="新建渠道"
      onEmptyAction={onCreate}
      filteredIcon={SearchX}
      filteredTitle="没有符合条件的通知渠道"
      filteredDescription="试试调整筛选条件。"
    />
  )
}
