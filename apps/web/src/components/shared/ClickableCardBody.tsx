import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface ClickableCardBodyProps {
  /** 传入时整块主体可点击，并额外提供独立的可聚焦详情按钮；缺省时渲染为普通区块。 */
  onView?: ((anchor?: HTMLElement | null) => void) | undefined
  /** 详情操作的无障碍名称，如「查看 example.com 详情」。 */
  label: string
  children: ReactNode
}

/**
 * 账号卡片与域名卡片共用的「点击主体打开详情」区：
 * 有 onView 时保留整块主体的鼠标点击区域，另以空覆盖按钮承接详情语义与键盘 Enter/Space；
 * 按钮只负责详情，和卡片里的启停开关等控件是彼此独立的兄弟控件，不互相嵌套。
 * 没有 onView 时是普通区块，不带 role/tabIndex/键盘处理或按钮。
 */
export function ClickableCardBody({ onView, label, children }: ClickableCardBodyProps) {
  return (
    <div
      onClick={
        onView
          ? (event) => {
              onView(event.currentTarget)
            }
          : undefined
      }
      className={cn(
        'min-w-0 px-4 pt-3.5 pb-3 outline-none',
        onView && 'relative cursor-pointer transition-colors hover:bg-muted/30 active:bg-muted/50',
      )}
    >
      {onView && (
        <button
          type="button"
          data-dialog-opener=""
          aria-label={label}
          onClick={(event) => {
            event.stopPropagation()
            onView(event.currentTarget)
          }}
          className="pointer-events-none absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      )}
      {children}
    </div>
  )
}
