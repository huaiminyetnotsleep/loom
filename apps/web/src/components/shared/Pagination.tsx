import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

export interface PaginationProps {
  /** `<nav>` 的读屏名称，用于区分不同列表的分页区域。 */
  label: string
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  /** 可选的每页条数；与 `onPageSizeChange` 同时提供时才显示切换下拉。 */
  pageSizeOptions?: readonly number[]
  onPageSizeChange?: (pageSize: number) => void
  /** 追加到根 `<nav>` 的类名；列表页的自适应布局用它把分页栏固定为不收缩。 */
  className?: string
  /**
   * 桌面端为页面底部的悬浮批量操作栏在分页两端之间留出中间空间：较窄的桌面宽度
   * （lg 起至 90rem 以下）改用已有的紧凑摘要、图标翻页与较窄的每页条数下拉，
   * 让两端收窄、中部放下居中的操作栏；90rem 起恢复完整摘要与文字翻页按钮。
   * 只随布局宽度变化，与是否勾选无关；账号页等没有底部悬浮栏的列表不传。
   */
  reserveCenterSpace?: boolean
}

/**
 * 列表分页：窄屏单行展示摘要与图标翻页，宽屏展示完整范围；
 * 同时提供 `pageSizeOptions` 与 `onPageSizeChange` 时，翻页按钮左侧多一个每页条数下拉（窄屏不显示）。
 */
export function Pagination({
  label,
  page,
  pageSize,
  total,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  className,
  reserveCenterSpace = false,
}: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const start = total === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const end = Math.min(currentPage * pageSize, total)
  const hasPageSizeSelect = pageSizeOptions !== undefined && onPageSizeChange !== undefined

  return (
    <nav
      aria-label={label}
      className={cn('mt-4 flex flex-nowrap items-center justify-between gap-2 sm:gap-3', className)}
    >
      <p
        className="min-w-0 truncate text-xs text-muted-foreground tabular-nums sm:text-sm"
        role="status"
        aria-live="polite"
      >
        <span className={cn('sm:hidden', reserveCenterSpace && 'lg:inline min-[90rem]:hidden')}>
          第 {currentPage} / {pageCount} 页 · 共 {total} 条
        </span>
        <span
          className={cn('hidden sm:inline', reserveCenterSpace && 'lg:hidden min-[90rem]:inline')}
        >
          第 {currentPage} / {pageCount} 页，第 {start}–{end} 条，共 {total} 条
        </span>
      </p>
      <div
        className={cn(
          'flex shrink-0 items-center gap-1.5 sm:gap-2',
          reserveCenterSpace && 'lg:gap-1.5 min-[90rem]:gap-2',
        )}
      >
        {hasPageSizeSelect && (
          <div className="hidden items-center lg:flex">
            <Select
              value={String(pageSize)}
              onValueChange={(value) => onPageSizeChange?.(Number(value))}
            >
              <SelectTrigger
                aria-label="每页条数"
                className={cn('h-7 w-36', reserveCenterSpace && 'lg:w-32 min-[90rem]:w-36')}
              >
                <SelectValue>每页 {pageSize} 条</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    每页 {size} 条
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="上一页"
          className={cn(
            'size-9 touch-manipulation p-0 sm:h-7 sm:w-auto sm:px-2.5',
            reserveCenterSpace && 'lg:w-7 lg:px-0 min-[90rem]:w-auto min-[90rem]:px-2.5',
          )}
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          <ChevronLeft aria-hidden="true" className="size-4 sm:size-3.5" />
          <span
            className={cn('hidden sm:inline', reserveCenterSpace && 'lg:hidden min-[90rem]:inline')}
          >
            上一页
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="下一页"
          className={cn(
            'size-9 touch-manipulation p-0 sm:h-7 sm:w-auto sm:px-2.5',
            reserveCenterSpace && 'lg:w-7 lg:px-0 min-[90rem]:w-auto min-[90rem]:px-2.5',
          )}
          disabled={currentPage >= pageCount}
          onClick={() => onPageChange(currentPage + 1)}
        >
          <span
            className={cn('hidden sm:inline', reserveCenterSpace && 'lg:hidden min-[90rem]:inline')}
          >
            下一页
          </span>
          <ChevronRight aria-hidden="true" className="size-4 sm:size-3.5" />
        </Button>
      </div>
    </nav>
  )
}
