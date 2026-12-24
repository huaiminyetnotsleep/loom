import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TABLE_FILL_BODY_CLASS, TABLE_FILL_SLOT_CLASS } from './list-layout'
import { PaginationSkeleton } from './PaginationSkeleton'
import { TableSkeleton, type TableColumnDef } from './TableSkeleton'

export interface ListFillSkeletonProps {
  /** 表格骨架的列定义，由各表格组件导出。 */
  columns: readonly TableColumnDef[]
  /** 窄屏（lg 以下）的卡片骨架，由页面传入对应卡片结构的骨架；提供时 lg 起与表格骨架互斥显示。 */
  cardSkeleton?: ReactNode
}

/**
 * 列表页表格视图加载骨架的组合：填满布局下表格骨架占满表格槽位、分页占位垫底，
 * 可选的窄屏卡片骨架与之互斥显示。只用于表格视图的加载分支——该分支里
 * `tableFillsViewport` 恒为真，因此填满布局类无条件套用。
 */
export function ListFillSkeleton({ columns, cardSkeleton }: ListFillSkeletonProps) {
  const hasCardSkeleton = cardSkeleton !== null && cardSkeleton !== undefined
  return (
    <div className={TABLE_FILL_BODY_CLASS}>
      {hasCardSkeleton && <div className="lg:hidden">{cardSkeleton}</div>}
      <div className={cn(hasCardSkeleton && 'hidden lg:flex', TABLE_FILL_SLOT_CLASS)}>
        <TableSkeleton columns={columns} />
      </div>
      <PaginationSkeleton />
    </div>
  )
}
