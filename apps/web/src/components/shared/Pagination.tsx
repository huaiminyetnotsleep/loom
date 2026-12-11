import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

export interface PaginationProps {
  /** `<nav>` 的读屏名称，用于区分不同列表的分页区域。 */
  label: string
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}

/** 列表分页：每页条数固定，窄屏单行展示摘要与图标翻页，宽屏展示完整范围。 */
export function Pagination({ label, page, pageSize, total, onPageChange }: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const start = total === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const end = Math.min(currentPage * pageSize, total)

  return (
    <nav
      aria-label={label}
      className="mt-4 flex flex-nowrap items-center justify-between gap-2 sm:gap-3"
    >
      <p
        className="min-w-0 truncate text-xs text-muted-foreground tabular-nums sm:text-sm"
        role="status"
        aria-live="polite"
      >
        <span className="sm:hidden">
          第 {currentPage} / {pageCount} 页 · 共 {total} 条
        </span>
        <span className="hidden sm:inline">
          第 {currentPage} / {pageCount} 页，第 {start}–{end} 条，共 {total} 条
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="上一页"
          className="size-9 touch-manipulation p-0 sm:h-7 sm:w-auto sm:px-2.5"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          <ChevronLeft aria-hidden="true" className="size-4 sm:size-3.5" />
          <span className="hidden sm:inline">上一页</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="下一页"
          className="size-9 touch-manipulation p-0 sm:h-7 sm:w-auto sm:px-2.5"
          disabled={currentPage >= pageCount}
          onClick={() => onPageChange(currentPage + 1)}
        >
          <span className="hidden sm:inline">下一页</span>
          <ChevronRight aria-hidden="true" className="size-4 sm:size-3.5" />
        </Button>
      </div>
    </nav>
  )
}
