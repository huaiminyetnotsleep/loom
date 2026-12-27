import { KeyRound, SearchX } from 'lucide-react'
import { ListEmptyState } from '@/components/shared/ListEmptyState'

export interface AccountEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  className?: string
}

/** 账号列表空状态：区分「还没有账号」与「筛选无结果」。 */
export function AccountEmptyState({
  filtered,
  onClearFilters,
  onCreate,
  className,
}: AccountEmptyStateProps) {
  const emptyProps = {
    className,
    emptyIcon: KeyRound,
    emptyTitle: '还没有账号',
    emptyDescription: '添加第一个账号以关联站点与密码库位置',
    emptyActionLabel: '新建账号',
    onEmptyAction: onCreate,
  }
  if (filtered) {
    return (
      <ListEmptyState
        {...emptyProps}
        filtered
        filteredIcon={SearchX}
        filteredTitle="没有符合条件的账号"
        filteredDescription="换个关键词、标签或状态再试试"
        onClearFilters={onClearFilters}
      />
    )
  }
  return <ListEmptyState {...emptyProps} />
}
