import { useRef } from 'react'

/** 拦截器只需要 preventDefault；真实事件（React.MouseEvent、Radix KeyboardEvent）都满足它。 */
interface GuardedEvent {
  preventDefault: () => void
}

/**
 * 删除确认框「请求进行中」的统一交互（SiteDeleteDialog、SiteBatchDeleteDialog、
 * DomainDeleteDialog、DomainBatchDeleteDialog 四个确认框共用）：
 *
 * - 两个按钮用 aria-disabled + opacity-50 表示不可操作，不用 disabled：disabled
 *   会把焦点甩到 body，进行中焦点必须留在确认框内。
 * - 进行中拦截 Esc 与「取消」：迟到的响应不能落到下一次打开的确认框上。点遮罩
 *   不需要拦——Radix 的 AlertDialogContent 自身硬编码了
 *   onPointerDownOutside/onInteractOutside 的 preventDefault（类型层也不接受这两个
 *   prop），遮罩在任何时刻都关不掉本框；这里也不传这两个会被静默忽略的 prop。
 * - 「确认」每次激活都 preventDefault（拦下 Radix 的「点击即关闭」，关闭时机由
 *   onSuccess 接管），并用同步锁拦下 isPending 重渲染前赶到的重复激活（连点、
 *   双击只有 ref 拦得住）。锁只随请求结算释放（成功、失败都是结算，把返回的 end
 *   传给 mutation.mutate 的 per-call onSettled 即可），释放后即可重试；重新打开
 *   确认框必然发生在结算之后，锁没有跨打开的残留。
 */
export function usePendingSubmit(isPending: boolean, submit: (end: () => void) => void) {
  const submittingRef = useRef(false)
  const end = () => {
    submittingRef.current = false
  }
  return {
    /** 挂到 AlertDialogContent 的 onEscapeKeyDown。 */
    onEscapeKeyDown: (event: GuardedEvent) => {
      if (isPending) event.preventDefault()
    },
    /** 挂到 AlertDialogCancel：进行中拦截 Radix Cancel 内置的关闭，空闲时正常关闭。 */
    cancelProps: {
      'aria-disabled': isPending || undefined,
      className: isPending ? 'opacity-50' : undefined,
      onClick: (event: GuardedEvent) => {
        if (isPending) event.preventDefault()
      },
    },
    /** 挂到 AlertDialogAction（variant 由调用方给，删除确认框均为 destructive）。 */
    actionProps: {
      'aria-disabled': isPending || undefined,
      className: isPending ? 'opacity-50' : undefined,
      onClick: (event: GuardedEvent) => {
        event.preventDefault()
        if (submittingRef.current) return
        submittingRef.current = true
        submit(end)
      },
    },
  }
}
