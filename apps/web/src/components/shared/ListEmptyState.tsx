import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface ListEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  /** 「还没有内容」状态的图标、标题与说明。 */
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyDescription: string
  /** 「筛选无结果」状态的图标、标题与说明。 */
  filteredIcon: LucideIcon
  filteredTitle: string
  filteredDescription: string
  /** 提供时在筛选无结果状态显示「清除筛选」按钮。 */
  onClearFilters?: () => void
  className?: string
}

/** 列表空状态：区分「还没有内容」与「筛选无结果」，文案与图标由调用方传入。 */
export function ListEmptyState({
  filtered,
  emptyIcon: EmptyIcon,
  emptyTitle,
  emptyDescription,
  filteredIcon: FilteredIcon,
  filteredTitle,
  filteredDescription,
  onClearFilters,
  className,
}: ListEmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center',
        className,
      )}
    >
      {filtered ? (
        <>
          <FilteredIcon aria-hidden="true" className="size-8 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-medium text-foreground/80">{filteredTitle}</p>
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
        </>
      ) : (
        <>
          <EmptyIcon aria-hidden="true" className="size-8 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-medium text-foreground/80">{emptyTitle}</p>
          <p className="mt-1 text-xs text-muted-foreground">{emptyDescription}</p>
        </>
      )}
    </div>
  )
}
