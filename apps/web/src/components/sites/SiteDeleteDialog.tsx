import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteRow } from '@/api'
import { removeSite, siteCategoriesQueryKey, siteFavoritesQueryKey, sitesQueryKey } from '@/api'
import { describeSiteError } from './site-errors'
import { notifySiteDeleted } from './site-toast'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

export interface SiteDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为 null 表示对话框关闭。 */
  site: SiteRow | null
  /** 删除成功后回调该站点 id；页面借此把该记录移出勾选。 */
  onDeleted?: (id: number) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 单条删除确认框：请求进行中不可关闭——Esc 与取消被拦下、遮罩由 Radix 的
 * AlertDialogContent 硬编码 preventDefault 拦住（点遮罩在任何时刻都关不掉本框），
 * 失败时留在框内显示原因、可重试；成功等缓存刷新完成再关闭，焦点回落交给页面的
 * onCloseAutoFocus。进行中两个按钮用 aria-disabled + 拦截表示不可操作（不用
 * disabled，避免焦点掉出确认框），重复激活由同步锁在触发时拦下，不重复发请求。
 */
export function SiteDeleteDialog({
  open,
  onOpenChange,
  site,
  onDeleted,
  onCloseAutoFocus,
}: SiteDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 关闭动画期间 site 已变回 null，用 target 保住正在展示（或正在删除）的站点。
  const [target, setTarget] = useState<SiteRow | null>(site)
  const [message, setMessage] = useState<string | null>(null)
  // 请求进行中的同步锁：同一任务里赶到的第二次激活（连点、双击）不会等 isPending
  // 重渲染，只有 ref 拦得住。取消与 Esc 在进行中被拦下、遮罩本就关不掉本框，进行中
  // 也就关不掉确认框，锁只随请求结算释放（成功、失败都是结算），释放后即可重试；
  // 重新打开确认框必然发生在结算之后，锁没有跨打开的残留。
  const submittingRef = useRef(false)

  useEffect(() => {
    if (site != null) {
      setTarget(site)
      setMessage(null)
    }
  }, [site])

  const mutation = useMutation({
    mutationFn: async (id: number) => {
      await removeSite(id)
      // 列表刷新完成后再关闭对话框，焦点才能稳定退回工具栏的新建按钮。
      // 删除会随行清掉常用状态，收藏缓存一并失效。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sitesQueryKey }),
        queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey }),
        queryClient.invalidateQueries({ queryKey: siteFavoritesQueryKey }),
      ])
    },
    onSuccess: () => {
      if (target) {
        notifySiteDeleted(target.name)
        onDeleted?.(target.id)
      }
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeSiteError(error, '删除失败'))
    },
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // 删除进行中不允许 Esc 关闭：迟到的响应会落到下一次打开的确认框上。
          // 点遮罩不需要拦截：Radix 的 AlertDialogContent 自身硬编码了
          // onPointerDownOutside/onInteractOutside 的 preventDefault（类型层也
          // 不接受这两个 prop），遮罩在任何时刻都关不掉本框——与 SiteBatchDeleteDialog
          // 同一依据。
          onEscapeKeyDown={(event) => {
            if (mutation.isPending) event.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>删除站点</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除 {target.name} 吗？删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {message && (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              aria-disabled={mutation.isPending || undefined}
              className={mutation.isPending ? 'opacity-50' : undefined}
              onClick={(event) => {
                // 进行中不允许取消（与 Esc 拦截同一原因：迟到的响应不能落到下一
                // 次打开的确认框上）；preventDefault 会拦下 Radix Cancel 内置的
                // 关闭，空闲时不拦截、正常关闭。
                if (mutation.isPending) event.preventDefault()
              }}
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              aria-disabled={mutation.isPending || undefined}
              className={mutation.isPending ? 'opacity-50' : undefined}
              onClick={(event) => {
                // 拦下 Radix 的「点击即关闭」：关闭时机由 onSuccess 接管，被防重
                // 拦下的重复激活同样不允许关掉本框。
                event.preventDefault()
                if (submittingRef.current) return
                submittingRef.current = true
                mutation.mutate(target.id, {
                  // 结算即释放（per-call 回调在组件卸载前同步执行）：失败留在本框
                  // 可重试；成功后本框关闭，重新打开必在结算之后。
                  onSettled: () => {
                    submittingRef.current = false
                  },
                })
              }}
            >
              {mutation.isPending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}
