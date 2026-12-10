import { SearchX, Globe } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface DomainEmptyStateProps {
  /** 为 true 表示有筛选条件但没有结果。 */
  filtered: boolean
  onClearFilters?: () => void
  className?: string
}

/** 域名列表空状态：区分「还没有域名」与「筛选无结果」。 */
export function DomainEmptyState({ filtered, onClearFilters, className }: DomainEmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center',
        className,
      )}
    >
      {filtered ? (
        <>
          <SearchX aria-hidden="true" className="size-8 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-medium text-foreground/80">没有符合条件的域名</p>
          <p className="mt-1 text-xs text-muted-foreground">换个关键词或状态再试试</p>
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
          <Globe aria-hidden="true" className="size-8 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-medium text-foreground/80">还没有域名</p>
          <p className="mt-1 text-xs text-muted-foreground">点击右上角「新建域名」添加第一条记录</p>
        </>
      )}
    </div>
  )
}
