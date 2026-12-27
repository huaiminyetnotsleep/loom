import type { LucideIcon } from 'lucide-react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

interface ListEmptyStateBaseProps {
  /** 「还没有内容」状态的图标、标题与说明。 */
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription: string
  /** 提供时在「还没有内容」状态直接显示新建主操作按钮。 */
  emptyActionLabel?: string
  onEmptyAction?: () => void
  className?: string
}

interface FilteredListEmptyStateProps extends ListEmptyStateBaseProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: true
  /** 「筛选无结果」状态的图标、标题与说明。 */
  filteredIcon: LucideIcon
  filteredTitle: string
  filteredDescription: string
  /** 提供时在筛选无结果状态显示「清除筛选」按钮。 */
  onClearFilters?: () => void
}

interface UnfilteredListEmptyStateProps extends ListEmptyStateBaseProps {
  /** 为 false 或省略表示还没有内容。 */
  filtered?: false
}

export type ListEmptyStateProps = FilteredListEmptyStateProps | UnfilteredListEmptyStateProps

/** 列表空状态：区分「还没有内容」与「筛选无结果」，支持直接触发主操作或清除筛选。 */
export function ListEmptyState(props: ListEmptyStateProps) {
  const {
    emptyIcon: EmptyIcon,
    emptyTitle,
    emptyDescription,
    emptyActionLabel,
    onEmptyAction,
    className,
  } = props
  const containerClass = cn(
    'flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center',
    className,
  )

  if (props.filtered) {
    const { filteredIcon: FilteredIcon, filteredTitle, filteredDescription, onClearFilters } = props
    return (
      <div className={containerClass}>
        <FilteredIcon aria-hidden="true" className="size-8 text-muted-foreground/50" />
        <p className="mt-3 text-sm font-medium text-foreground/85">{filteredTitle}</p>
        <p className="mt-1 text-xs text-muted-foreground">{filteredDescription}</p>
        {onClearFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={onClearFilters}
          >
            清除筛选
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className={containerClass}>
      <EmptyIcon aria-hidden="true" className="size-8 text-muted-foreground/50" />
      <p className="mt-3 text-sm font-medium text-foreground/85">{emptyTitle}</p>
      <p className="mt-1 text-xs text-muted-foreground">{emptyDescription}</p>
      {emptyActionLabel && onEmptyAction && (
        <Button type="button" size="sm" className="mt-3" onClick={onEmptyAction}>
          <Plus aria-hidden="true" />
          {emptyActionLabel}
        </Button>
      )}
    </div>
  )
}
