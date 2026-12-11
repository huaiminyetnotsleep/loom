import { Globe, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface DomainEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  onClearFilters?: () => void
  className?: string
}

/** 域名列表空状态：区分「还没有域名」与「筛选无结果」。 */
export function DomainEmptyState({ filtered, onClearFilters, className }: DomainEmptyStateProps) {
  return (
    <ListEmptyState
      filtered={filtered}
      onClearFilters={onClearFilters}
      className={className}
      emptyIcon={Globe}
      emptyTitle="还没有域名"
      emptyDescription="点击右上角「新建域名」添加第一条记录"
      filteredIcon={SearchX}
      filteredTitle="没有符合条件的域名"
      filteredDescription="换个关键词或状态再试试"
    />
  )
}
