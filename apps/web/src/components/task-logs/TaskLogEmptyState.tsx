import { ListChecks, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface TaskLogEmptyStateProps {
  /** 为 true 表示当前带有筛选条件但没有匹配记录。 */
  filtered: boolean
  onClearFilters?: () => void
  className?: string
}

/** 任务日志空状态：区分「保留期内暂无记录」与「筛选无结果」，后者可一键清除筛选。 */
export function TaskLogEmptyState({ filtered, onClearFilters, className }: TaskLogEmptyStateProps) {
  const emptyProps = {
    className,
    emptyIcon: ListChecks,
    emptyTitle: '暂无任务日志',
    emptyDescription: '任务日志自动保留 30 天，当前时间范围内还没有记录。',
  }
  if (filtered) {
    return (
      <ListEmptyState
        {...emptyProps}
        filtered
        filteredIcon={SearchX}
        filteredTitle="没有符合条件的任务日志"
        filteredDescription="试试调整时间范围或筛选条件。"
        onClearFilters={onClearFilters}
      />
    )
  }
  return <ListEmptyState {...emptyProps} />
}
