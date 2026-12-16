import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteRow } from '@/api'
import { removeSite, siteCategoriesQueryKey, siteFavoritesQueryKey, sitesQueryKey } from '@/api'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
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
 * 单条删除确认框：失败时留在框内显示原因、可重试；成功等缓存刷新完成再关闭，
 * 焦点回落交给页面的 onCloseAutoFocus。进行中的交互由 usePendingSubmit 统一提供。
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

  // 失败留在本框，结算释放锁即可重试；成功后关闭，重新打开必在结算之后。
  const pending = usePendingSubmit(mutation.isPending, (end) => {
    // 确认按钮只在 target 非空时渲染，能触发本回调说明 target 存在。
    if (!target) return
    mutation.mutate(target.id, { onSettled: end })
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // Esc 拦截由 pending 提供；点遮罩不需要拦：Radix 的 AlertDialogContent
          // 硬编码 preventDefault，任何时刻都关不掉本框（详见 use-pending-submit）。
          onEscapeKeyDown={pending.onEscapeKeyDown}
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
            <AlertDialogCancel {...pending.cancelProps}>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" {...pending.actionProps}>
              {mutation.isPending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}
