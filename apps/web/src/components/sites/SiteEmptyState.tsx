import { AppWindow, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface SiteEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  onClearFilters?: () => void
  className?: string
}

/** 站点列表空状态：区分「还没有站点」与「筛选无结果」。 */
export function SiteEmptyState({ filtered, onClearFilters, className }: SiteEmptyStateProps) {
  return (
    <ListEmptyState
      filtered={filtered}
      onClearFilters={onClearFilters}
      className={className}
      emptyIcon={AppWindow}
      emptyTitle="还没有站点"
      emptyDescription="点击「新建站点」添加第一个站点"
      filteredIcon={SearchX}
      filteredTitle="没有符合条件的站点"
      filteredDescription="换个关键词、分类或状态再试试"
    />
  )
}
