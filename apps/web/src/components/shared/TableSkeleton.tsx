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

export interface TableSkeletonProps {
  /** 列定义，顺序与真实表格的列一一对应（由各表格组件导出）。 */
  columns: readonly TableColumnDef[]
  /** 表体占位行数；默认比每页 20 条略多，高屏也能铺满表格区域。 */
  rows?: number
  /** 追加到根框架的类名。 */
  className?: string
}

/**
 * 表格加载骨架：与真实表格同款的带边框框架和表格结构，表头用不可见的真实列名
 * 撑出与真实表头一致的列宽、上面盖灰色占位条，表体按列定义渲染占位内容。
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
                  <span className="relative inline-block">
                    <span className="invisible">{column.label}</span>
                    <Skeleton className="absolute inset-x-0 top-1/2 h-4 -translate-y-1/2" />
                  </span>
                ) : (
                  column.placeholder
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: rows }, (_, row) => (
            <TableRow key={row} className="group/row h-11 hover:bg-transparent">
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
