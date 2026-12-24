import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { TABLE_STICKY_HEAD_CLASS } from './list-layout'

/** 列表表格的列定义：真实表格与加载骨架共用列顺序和宽度类。 */
export interface TableColumnDef {
  /** 列的唯一标识，用作渲染 key。 */
  key: string
  /** 真实表头文字；空字符串表示该列没有表头文字（如勾选列）。 */
  label: string
  /** 真实表头单元格的宽度类（吸顶类由表头统一加）；固定操作列用 tableStickyActionsHeadClass。 */
  headClassName?: string
  /** 真实表体单元格的宽度类；固定操作列用 tableStickyActionsCellClass。 */
  cellClassName?: string
  /** 骨架表体单元格（以及无文字表头）里的占位内容。 */
  placeholder: ReactNode
}

export interface SkeletonTextProps {
  /** 不可见的典型内容：撑出与真实单元格一致的列宽与行高。 */
  children: ReactNode
  /** 外层内容盒的类名，复刻真实内容容器的字体、内边距、截断或换行。 */
  className?: string
  /** 不可见内容自身的类名，如 line-clamp-2 这类需要单独放在文字上的样式。 */
  contentClassName?: string
  /** 灰色占位条的类名；宽度始终由外层内容盒约束，不超过不可见内容。 */
  barClassName?: string
}

/**
 * 文字占位：先放一份不可见的典型内容，让浏览器按与真实单元格相同的方式计算
 * 列宽与行高；灰色占位条绝对定位盖在内容上，不参与表格布局。
 */
export function SkeletonText({
  children,
  className,
  contentClassName,
  barClassName,
}: SkeletonTextProps) {
  return (
    <span className={cn('relative inline-block', className)}>
      <span className={cn('invisible', contentClassName)}>{children}</span>
      <Skeleton className={cn('absolute inset-x-0 top-1/2 h-4 -translate-y-1/2', barClassName)} />
    </span>
  )
}

export interface TableSkeletonProps {
  /** 列定义，顺序与真实表格的列一一对应（由各表格组件导出）。 */
  columns: readonly TableColumnDef[]
  /** 表体占位行数；默认比每页 20 条略多，高屏也能铺满表格区域。 */
  rows?: number
  /** 追加到根框架的类名。 */
  className?: string
}

/**
 * 表格加载骨架：与真实表格同款的带边框框架和表格结构，表头和表体都用不可见的
 * 典型内容撑出与真实表格一致的列宽和行高、上面盖灰色占位条。
 * 放进填满布局的表格槽位时占满并裁掉多出来的行；单独渲染时按内容取自然高度。
 */
export function TableSkeleton({ columns, rows = 24, className }: TableSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn(
        'overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden [&_[data-slot=table-container]]:overflow-visible',
        className,
      )}
    >
      <p className="sr-only">加载中…</p>
      {/* 装饰性表格：读屏只读根节点的「加载中…」；不接收指针事件，避免行的悬停态。 */}
      <Table aria-hidden="true" className="pointer-events-none">
        <TableHeader className="[&_tr]:border-b-0">
          <TableRow>
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
              >
                {column.label ? (
                  // 不可见的真实列名撑出该列表头宽度，占位条只盖在文字宽度上。
                  <SkeletonText>{column.label}</SkeletonText>
                ) : (
                  column.placeholder
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: rows }, (_, row) => (
            <TableRow key={row} className="group/row hover:bg-transparent">
              {columns.map((column) => (
                <TableCell key={column.key} className={column.cellClassName}>
                  {column.placeholder}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
