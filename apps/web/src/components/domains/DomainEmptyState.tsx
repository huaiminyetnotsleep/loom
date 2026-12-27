import { Globe, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface DomainEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  className?: string
}

/** 域名列表空状态：区分「还没有域名」与「筛选无结果」。 */
export function DomainEmptyState({
  filtered,
  onClearFilters,
  onCreate,
  className,
}: DomainEmptyStateProps) {
  const emptyProps = {
    className,
    emptyIcon: Globe,
    emptyTitle: '还没有域名',
    emptyDescription: '添加第一条域名记录以开始追踪到期时间',
    emptyActionLabel: '新建域名',
    onEmptyAction: onCreate,
  }
  if (filtered) {
    return (
      <ListEmptyState
        {...emptyProps}
        filtered
        filteredIcon={SearchX}
        filteredTitle="没有符合条件的域名"
        filteredDescription="换个关键词或状态再试试"
        onClearFilters={onClearFilters}
      />
    )
  }
  return <ListEmptyState {...emptyProps} />
}
