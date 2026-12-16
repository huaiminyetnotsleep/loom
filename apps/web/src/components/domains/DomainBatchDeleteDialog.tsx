import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { batchDeleteDomains, domainsQueryKey, tagsQueryKey } from '@/api'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
import type { SelectedDomain } from '@/components/domains/domain-selection'
import { describeDomainBatchDeleteError } from './domain-errors'
import { invalidateDomainSites } from './invalidate-domain-sites'
import { notifyDomainsBatchDeleted } from './domain-toast'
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

export interface DomainBatchDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 本轮要删除的记录；打开瞬间由页面的 key 重挂载传入当时的勾选。 */
  items: SelectedDomain[]
  /** 全部删除成功并完成缓存刷新后回调；页面借此清空勾选。 */
  onAllDeleted: () => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给操作栏的删除按钮。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 批量删除确认框：按打开瞬间的勾选固定本轮快照（id、名称），整批一次请求原子
 * 删除。失败时确认框不关、勾选保持原样，可以重试（整批要么全删要么不删，没有
 * 部分失败）；快照冲突（过期）时域名列表已自动失效刷新，按提示取消当前勾选后
 * 重新选择。进行中的交互由 usePendingSubmit 统一提供。
 */
export function DomainBatchDeleteDialog({
  open,
  onOpenChange,
  items,
  onAllDeleted,
  onCloseAutoFocus,
}: DomainBatchDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 本轮要删除的记录；页面用 key 在每次打开时重挂载，这里不再跟随外部勾选变化。
  const [target] = useState<SelectedDomain[]>(items)
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async (batch: SelectedDomain[]) => {
      const { deletedCount } = await batchDeleteDomains(batch)
      // 与单条删除一致：等域名列表和标签缓存刷新完成，再结算界面状态；
      // 被删域名的关联随之消失，「有域名的站点」下拉一并失效重取。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
        invalidateDomainSites(queryClient),
      ])
      return { deletedCount }
    },
    onSuccess: ({ deletedCount }) => {
      // 全部成功：清空勾选（操作栏随之消失）并关闭确认框。
      notifyDomainsBatchDeleted(deletedCount)
      onAllDeleted()
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 快照冲突说明界面数据已过期：失效域名列表缓存（domains 前缀，含全部分页
      // 参数）让列表回到服务端当前数据。整批未被删除，标签计数不受影响，
      // 不连带刷新；其余失败不刷新，保持可重试。
      if (error instanceof ApiError && error.code === 'batch_conflict') {
        void queryClient.invalidateQueries({ queryKey: domainsQueryKey })
      }
      // 404 说明目标已被别处删除，其关联随之消失：「有域名的站点」一并失效。
      if (error instanceof ApiError && error.status === 404) {
        void invalidateDomainSites(queryClient)
      }
      setMessage(describeDomainBatchDeleteError(error))
    },
  })

  // 成功后本框关闭、组件随页面的 key 重挂载拿到新锁；失败留在本框，结算释放锁即可重试。
  const pending = usePendingSubmit(mutation.isPending, (end) => {
    mutation.mutate(target, { onSettled: end })
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target.length > 0 && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // Esc 拦截由 pending 提供；点遮罩不需要拦：Radix 的 AlertDialogContent
          // 硬编码 preventDefault，任何时刻都关不掉本框（详见 use-pending-submit）。
          onEscapeKeyDown={pending.onEscapeKeyDown}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>删除选中的 {target.length} 个域名？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除 {target.length} 个域名，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-40 overflow-y-auto rounded-md border px-3 py-2">
            <ul className="space-y-1 text-sm">
              {target.map((item) => (
                <li key={item.id} className="font-mono break-all">
                  {item.name}
                </li>
              ))}
            </ul>
          </div>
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
