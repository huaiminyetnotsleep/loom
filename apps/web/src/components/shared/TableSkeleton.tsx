import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

export interface TableSkeletonProps {
  /** 每列占位条的宽度类名，顺序与真实表格的列一一对应（由各表格组件导出）。 */
  columns: readonly string[]
  /** 表体占位行数；默认比每页 20 条略多，高屏也能铺满表格区域。 */
  rows?: number
  /** 追加到根框架的类名。 */
  className?: string
}

/**
 * 表格加载骨架：与真实表格同款的带边框框架，里面是表头一行加若干表体行。
 * 放进填满布局的表格槽位时占满并裁掉多出来的行；单独渲染时按内容取自然高度。
 */
export function TableSkeleton({ columns, rows = 24, className }: TableSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn(
        'overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden',
        className,
      )}
    >
      <p className="sr-only">加载中…</p>
      {/* 表头占位：与真实表头同高（h-10），底边线分隔表体。 */}
      <div className="flex h-10 items-center gap-3 border-b px-2">
        {columns.map((width, index) => (
          <Skeleton key={index} className={cn('h-4', width)} />
        ))}
      </div>
      {/* 行间底边线与真实表格一致；最后一行的线由容器摘掉，避免和框架边框叠线。 */}
      <div className="[&>*:last-child]:border-b-0">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-11 items-center gap-3 border-b px-2">
            {columns.map((width, index) => (
              <Skeleton key={index} className={cn('h-4', width)} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
