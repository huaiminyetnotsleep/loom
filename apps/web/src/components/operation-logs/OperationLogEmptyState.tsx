import { History, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface OperationLogEmptyStateProps {
  /** 为 true 表示当前带有搜索或筛选条件但没有匹配记录。 */
  filtered: boolean
  onClearFilters?: () => void
  className?: string
}

/** 操作日志空状态：区分「保留期内暂无记录」与「筛选无结果」，后者可一键清除筛选。 */
export function OperationLogEmptyState({
  filtered,
  onClearFilters,
  className,
}: OperationLogEmptyStateProps) {
  const emptyProps = {
    className,
    emptyIcon: History,
    emptyTitle: '暂无操作日志',
    emptyDescription: '操作记录自动保留 30 天，当前时间范围内还没有记录。',
  }
  if (filtered) {
    return (
      <ListEmptyState
        {...emptyProps}
        filtered
        filteredIcon={SearchX}
        filteredTitle="没有符合条件的操作记录"
        filteredDescription="试试调整时间范围、搜索词或筛选条件。"
        onClearFilters={onClearFilters}
      />
    )
  }
  return <ListEmptyState {...emptyProps} />
}
