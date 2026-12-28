import { CopyPlus, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetFooter } from '@/components/ui/sheet'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TABLE_EMPTY_VALUE_CLASS } from '@/components/shared/list-layout'
import { TABLE_CHIP_CLASS, type TableChipItem } from '@/components/shared/TableChips'
import { cn } from '@/lib/utils'

/** 详情抽屉里的空值占位「—」：与表格空值共用同一低对比度样式。 */
export function DetailEmptyValue() {
  return <span className={TABLE_EMPTY_VALUE_CLASS}>—</span>
}

/** 详情抽屉的一行「标签：值」定义列表项；stacked 把值放到标签下方占满整行。 */
export function DetailRow({
  label,
  children,
  layout = 'inline',
}: {
  label: string
  children: ReactNode
  /** inline（默认）标签在左、值右对齐；stacked 标签在上、值在下方左对齐。 */
  layout?: 'inline' | 'stacked'
}) {
  if (layout === 'stacked') {
    return (
      <div className="flex flex-col gap-1.5 py-2.5 text-sm">
        <dt className="shrink-0 text-muted-foreground">{label}</dt>
        <dd className="min-w-0 text-left text-foreground/90">{children}</dd>
      </div>
    )
  }
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}

/**
 * 抽屉里的 muted 芯片样式：与表格芯片共用 `TABLE_CHIP_CLASS` 基串，抽屉保持原来的
 * `text-xs` 字号（经 `cn` 合并掉基串里的 `text-[11px]`，类名集合与原字面量一致，顺序除外）。
 */
const DETAIL_CHIP_CLASS = cn('max-w-full break-all', TABLE_CHIP_CLASS, 'text-xs')

/** 详情抽屉里的标签、关联站点芯片组；列表为空时渲染与其他空值一致的占位。 */
export function DetailChipList({
  items,
  ariaLabel,
}: {
  items: readonly TableChipItem[]
  ariaLabel: string
}) {
  if (items.length === 0) return <DetailEmptyValue />
  return (
    <div className="flex flex-wrap justify-end gap-1.5" aria-label={ariaLabel}>
      {items.map((item) => (
        <span key={item.key} className={DETAIL_CHIP_CLASS}>
          {item.label}
        </span>
      ))}
    </div>
  )
}

/** 详情抽屉底部的备注块：有备注按原文换行展示，没有显示占位文案。 */
export function DetailNotes({ notes }: { notes: string | null }) {
  return (
    <div className="mt-2 border-t border-border/50 pt-3">
      <p className="text-sm text-muted-foreground">备注</p>
      {notes ? (
        <p className="mt-1.5 wrap-anywhere whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
          {notes}
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-muted-foreground/50">暂无备注</p>
      )}
    </div>
  )
}

/** 详情抽屉头部：自身限高并滚动，长标题不把正文与底栏挤出可视区；右侧给关闭按钮留位。 */
export const DETAIL_SHEET_HEADER_CLASS =
  'max-h-[min(12rem,calc(100dvh_-_10rem))] shrink-0 overflow-y-auto border-b border-border/60 pr-12'

/**
 * 详情抽屉关闭时保留最后一次的非空行：调用方把行清成 null 后，退出动画仍需渲染
 * 标题、字段与底栏；首次即 null 时仍返回 null。
 */
export function retainLastNonNull<T>(value: T | null, previous: T | null): T | null {
  return value ?? previous
}

/** 记录最近一次的非空行，供详情抽屉在退出动画期间继续展示最后一份内容。 */
export function useLastNonNull<T>(value: T | null): T | null {
  const [retained, setRetained] = useState<T | null>(value)
  if (value !== null && value !== retained) setRetained(value)
  return retainLastNonNull(value, retained)
}

export interface DetailSheetActionsProps {
  onDelete: () => void
  onCreateFrom: () => void
  onEdit: () => void
  /** 编辑按钮的守卫：置真时按钮标记 aria-disabled 并忽略点击（账号抽屉在启停切换进行中传入）。 */
  editDisabled?: boolean
  /** 整组操作的守卫（例如域名详情在系统日期未知/系统时区阻断时禁用全部操作）。 */
  disabled?: boolean
}

/** 详情抽屉底部操作栏：删除、以此新建、编辑三个按钮，各抽屉用自己的行闭包接回调。 */
export function DetailSheetActions({
  onDelete,
  onCreateFrom,
  onEdit,
  editDisabled = false,
  disabled = false,
}: DetailSheetActionsProps) {
  return (
    <SheetFooter className="flex-row shrink-0 items-center justify-between gap-2 border-t border-border/60 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (!disabled) onDelete()
        }}
      >
        <Trash2 aria-hidden="true" />
        删除
      </Button>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onCreateFrom()
          }}
        >
          <CopyPlus aria-hidden="true" />
          以此新建
        </Button>
        <Button
          type="button"
          size="sm"
          aria-disabled={disabled || editDisabled || undefined}
          onClick={() => {
            if (!disabled && !editDisabled) onEdit()
          }}
        >
          <Pencil aria-hidden="true" />
          编辑
        </Button>
      </div>
    </SheetFooter>
  )
}

export interface DetailSheetProps {
  /** 抽屉是否打开；各页面由「正在查看的行 !== null」推出。 */
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
  /** 抽屉头部（标题、复制按钮、状态等），各抽屉自备内容。 */
  header?: ReactNode
  /** 底部操作栏，一般是 `DetailSheetActions`。 */
  footer?: ReactNode
  /** 备注正文；null 显示「暂无备注」。 */
  notes?: string | null
  /** 是否渲染底部备注块；默认 true，没有备注概念（如操作日志）的抽屉传 false。 */
  showNotes?: boolean
  /** 自定义滚动区内容（如加载/错误状态）；提供时替代默认的 `dl` 字段列表。 */
  body?: ReactNode
  /** `dl` 里的字段行，用 `DetailRow` 组出。 */
  children?: ReactNode
}

/**
 * 账号、域名详情抽屉的固定外壳：Sheet 右滑面板、手机全宽桌面最大 448px、打开时把焦点
 * 放进面板本体、中部限高滚动，`dl` 字段行之外接备注块。头部与操作栏由各抽屉以 slot
 * 传入；内容不按 open 清空，调用方在关闭时保留最后一份内容，退出动画结束后由 Radix
 * 卸载面板，不在 DOM 中残留。
 */
export function DetailSheet({
  open,
  onOpenChange,
  onCloseAutoFocus,
  header,
  footer,
  notes,
  showNotes = true,
  body,
  children,
}: DetailSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        tabIndex={-1}
        className="data-[side=right]:w-full gap-0 outline-none data-[side=right]:sm:max-w-md"
        // 关闭后 Radix Presence 会在退出动画期间保留面板内容；inert 让面板立即退出交互，
        // 防止焦点仍停留在底栏按钮上时按 Enter 再次触发编辑/删除。卸载后焦点仍由 Radix
        // 的关闭回调交还列表入口、新建按钮或邮箱筛选等改向目标。
        inert={!open}
        // inert 只拦浏览器派发的用户输入；焦点尚未被移走时键盘激活或脚本触发的 click
        // 仍会进入内部处理函数。关闭期间在捕获阶段拦下面板内的所有 click；打开时保持
        // 原样。Radix Dialog 与 DismissableLayer 不在内容元素上注册 click 处理，
        // 外部点击关闭走 document 监听，因此不会误伤打开状态或正常关闭。
        onClickCapture={(event) => {
          if (!open) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <TooltipProvider delayDuration={150}>
          {header}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
            {body !== undefined ? body : <dl className="divide-y divide-border/50">{children}</dl>}
            {showNotes && <DetailNotes notes={notes ?? null} />}
          </div>
          {footer}
        </TooltipProvider>
      </SheetContent>
    </Sheet>
  )
}
