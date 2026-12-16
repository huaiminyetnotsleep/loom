import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { DomainRow } from '@/api'
import { domainsQueryKey, removeDomain, tagsQueryKey } from '@/api'
import { ApiError } from '@/api/client'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
import { describeDomainError } from './domain-errors'
import { invalidateDomainSites } from './invalidate-domain-sites'
import { notifyDomainDeleted } from './domain-toast'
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

export interface DomainDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为 null 表示对话框关闭。 */
  domain: DomainRow | null
  /** 删除成功并完成缓存刷新后的回调，参数为被删除的 id；用于同步页面状态（如勾选）。 */
  onDeleted?: (id: number) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 单条删除确认框：失败时留在框内显示原因、可重试；成功等缓存刷新完成再关闭，
 * 焦点回落交给页面的 onCloseAutoFocus。进行中的交互由 usePendingSubmit 统一提供。
 * 与 SiteDeleteDialog 同一做法。
 */
export function DomainDeleteDialog({
  open,
  onOpenChange,
  domain,
  onDeleted,
  onCloseAutoFocus,
}: DomainDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 关闭动画期间 domain 已变回 null，用 target 保住正在展示（或正在删除）的域名。
  const [target, setTarget] = useState<DomainRow | null>(domain)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (domain != null) {
      setTarget(domain)
      setMessage(null)
    }
  }, [domain])

  const mutation = useMutation({
    mutationFn: async (id: number) => {
      await removeDomain(id)
      // 列表刷新完成后再关闭对话框，焦点才能稳定退回工具栏的新建按钮；
      // 被删域名的关联随之消失，「有域名的站点」下拉一并失效重取。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
        invalidateDomainSites(queryClient),
      ])
      onDeleted?.(id)
    },
    onSuccess: () => {
      if (target) notifyDomainDeleted(target.name)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 404 说明这行已被别处删除，其关联随之消失：「有域名的站点」一并失效。
      if (error instanceof ApiError && error.status === 404) {
        void invalidateDomainSites(queryClient)
      }
      setMessage(describeDomainError(error, '删除失败'))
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
            <AlertDialogTitle>删除域名</AlertDialogTitle>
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
