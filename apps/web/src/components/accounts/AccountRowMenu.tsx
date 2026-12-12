import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CopyPlus, MoreHorizontal, Trash2 } from 'lucide-react'
import type { AccountRow } from '@/api'
import { focusFirstVisible } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/** 菜单关闭时焦点是否还留在菜单里（或已经落到 body），需要交给可见控件。 */
export function shouldRestoreMenuFocus(activeElement: Element | null): boolean {
  if (activeElement === null) return true
  if (typeof document !== 'undefined' && activeElement === document.body) return true
  return activeElement.closest('[role="menu"]') !== null
}

/** 触发器所属视图隐藏时菜单必须收起，否则 Radix 会拿着隐藏的锚点把菜单放到左上角。 */
export function shouldCloseMenuOnLayoutChange(open: boolean, viewVisible: boolean): boolean {
  return open && !viewVisible
}

export interface AccountRowMenuProps {
  account: AccountRow
  /** 完整的无障碍名称，如「GitHub 工作号」或登录账号。 */
  rowLabel: string
  /** 以该账号为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (account: AccountRow) => void
  /** 打开删除确认；对话框由页面统一管理。 */
  onDelete: (account: AccountRow) => void
  /** 触发按钮的额外样式；窄屏卡片用它放大触控区域。 */
  triggerClassName?: string
  /** 触发器所属视图当前是否可见；断点切换使视图隐藏时关闭菜单。 */
  viewVisible?: boolean
  /** 触发器随视图隐藏时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

/**
 * 行操作菜单：选择动作时不立刻打开弹窗，等菜单关闭、焦点回到触发按钮后再打开，
 * 弹窗关闭时焦点才能退回这一行。表格与窄屏卡片共用，保证两套视图行为一致。
 */
export function AccountRowMenu({
  account,
  rowLabel,
  onCreateFrom,
  onDelete,
  triggerClassName,
  viewVisible = true,
  fallbackFocusRef,
}: AccountRowMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const pendingActionRef = useRef<(() => void) | null>(null)
  const [open, setOpen] = useState(false)

  // 跨断点后卡片/表格会被 display:none，触发器不再有布局框；同步收起菜单，
  // 反向切回时也不会因为残留的 open 状态自动重新弹出。
  useEffect(() => {
    if (shouldCloseMenuOnLayoutChange(open, viewVisible)) setOpen(false)
  }, [open, viewVisible])

  return (
    <DropdownMenu open={open && viewVisible} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn('text-muted-foreground hover:text-foreground', triggerClassName)}
          aria-label={`更多操作：${rowLabel}`}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = pendingActionRef.current
          if (action) {
            pendingActionRef.current = null
            event.preventDefault()
            triggerRef.current?.focus()
            action()
            return
          }
          // 断点切换导致的关闭：触发器已随视图隐藏，Radix 默认回焦会丢给 body。
          // 触发器仍可见时保留默认行为（焦点回到触发按钮），不接管其他关闭方式。
          const trigger = triggerRef.current
          if (trigger && trigger.isConnected && trigger.getClientRects().length > 0) return
          // 只有焦点原本就在菜单里时才接管，避免抢走用户已经移到的其他控件。
          const activeElement = typeof document === 'undefined' ? null : document.activeElement
          if (!shouldRestoreMenuFocus(activeElement)) return
          if (focusFirstVisible(fallbackFocusRef?.current)) event.preventDefault()
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            pendingActionRef.current = () => onCreateFrom(account)
          }}
        >
          <CopyPlus aria-hidden="true" />
          <span>以此新建</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            pendingActionRef.current = () => onDelete(account)
          }}
        >
          <Trash2 aria-hidden="true" />
          <span>删除</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
