import { cn } from '@/lib/utils'
import { TABLE_FILL_BODY_CLASS, TABLE_FILL_SLOT_CLASS } from './list-layout'
import { CardListSkeleton } from './CardListSkeleton'
import { PaginationSkeleton } from './PaginationSkeleton'
import { TableSkeleton, type TableColumnDef } from './TableSkeleton'

export interface ListFillSkeletonProps {
  /** 表格骨架的列定义，由各表格组件导出。 */
  columns: readonly TableColumnDef[]
  /** 窄屏（lg 以下）也挂卡片视图的页面置真：骨架里带上窄屏卡片占位。 */
  cardList?: boolean
}

/**
 * 列表页表格视图加载骨架的组合：填满布局下表格骨架占满表格槽位、分页占位垫底，
 * 可选的窄屏卡片骨架与之互斥显示。只用于表格视图的加载分支——该分支里
 * `tableFillsViewport` 恒为真，因此填满布局类无条件套用。
 */
export function ListFillSkeleton({ columns, cardList = false }: ListFillSkeletonProps) {
  return (
    <div className={TABLE_FILL_BODY_CLASS}>
      {cardList && <CardListSkeleton className="lg:hidden" />}
      <div className={cn(cardList && 'hidden lg:flex', TABLE_FILL_SLOT_CLASS)}>
        <TableSkeleton columns={columns} />
      </div>
      <PaginationSkeleton />
    </div>
  )
}
