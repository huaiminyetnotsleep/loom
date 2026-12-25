import { useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { focusFirstVisible } from '@/lib/focus'
import { useIsomorphicLayoutEffect } from '@/lib/use-isomorphic-layout-effect'

export interface ListFilterPopoverProps {
  /** 浮层标题，默认「筛选」；同时作为 dialog 的可访问名称。 */
  title?: string
  /** 当前已生效的低频筛选数量；>0 时在按钮上显示数字徽章。 */
  activeCount: number
  /** 重置浮层内全部筛选条件。 */
  onReset?: () => void
  /** 常驻筛选按钮的 ref；供页面外部聚焦与重置后的兜底定位。 */
  triggerRef?: RefObject<HTMLButtonElement | null>
  children: ReactNode
}

/** 浮层内可聚焦控件的候选选择器；禁用项与 tabindex=-1 的容器不入列。 */
const FOCUSABLE_CONTROL_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** 只依赖 querySelectorAll，便于在无 DOM 环境验证查找顺序。 */
export type FocusableContainer = Pick<HTMLElement, 'querySelectorAll'>

/** 浮层内第一个已连接且可见的可聚焦控件；没有返回 null。 */
export function findFirstFocusableControl(
  container: FocusableContainer | null,
): HTMLElement | null {
  if (!container) return null
  for (const candidate of Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_CONTROL_SELECTOR),
  )) {
    if (candidate.isConnected && candidate.getClientRects().length > 0) return candidate
  }
  return null
}

/** 重置后焦点续到浮层内首个有效控件；浮层已关闭或里面没有可用控件时回到常驻触发按钮。 */
export function focusAfterFilterReset(
  container: FocusableContainer | null,
  trigger: HTMLElement | null,
): boolean {
  return focusFirstVisible(findFirstFocusableControl(container), trigger)
}

/** 列表页统一的「筛选」浮层按钮：PC 与移动端共用同一交互，把低频筛选项收纳保持顶栏清爽。 */
export function ListFilterPopover({
  title = '筛选',
  activeCount,
  onReset,
  triggerRef,
  children,
}: ListFilterPopoverProps) {
  const internalTriggerRef = useRef<HTMLButtonElement | null>(null)
  const triggerButtonRef = triggerRef ?? internalTriggerRef
  const fieldsRef = useRef<HTMLDivElement | null>(null)
  // 只有点「重置」后的下一次提交才移动焦点，其他重渲染不抢焦点。
  const pendingResetFocusRef = useRef(false)
  const [resetFocusSeq, setResetFocusSeq] = useState(0)

  useIsomorphicLayoutEffect(() => {
    if (!pendingResetFocusRef.current) return
    pendingResetFocusRef.current = false
    focusAfterFilterReset(fieldsRef.current, triggerButtonRef.current)
  }, [resetFocusSeq, triggerButtonRef])

  const handleReset = () => {
    pendingResetFocusRef.current = true
    setResetFocusSeq((seq) => seq + 1)
    onReset?.()
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          ref={triggerButtonRef}
          type="button"
          variant="outline"
          className="h-9 shrink-0 touch-manipulation gap-1.5 px-3 sm:h-8 sm:px-2.5"
          aria-label={activeCount > 0 ? `筛选，${activeCount} 项已生效` : '筛选'}
        >
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          <span>筛选</span>
          {activeCount > 0 && (
            <span
              aria-hidden="true"
              className="inline-flex min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-4 font-medium text-primary-foreground tabular-nums"
            >
              {activeCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={title} className="w-72 p-3.5">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-foreground">{title}</p>
            {activeCount > 0 && onReset && (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                重置
              </button>
            )}
          </div>
          <div ref={fieldsRef} className="space-y-3">
            {children}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
