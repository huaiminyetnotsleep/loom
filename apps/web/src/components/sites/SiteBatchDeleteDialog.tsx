import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import {
  batchDeleteSites,
  siteCategoriesQueryKey,
  siteFavoritesQueryKey,
  sitesQueryKey,
} from '@/api'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
import type { SelectedSite } from './site-selection'
import { describeSiteBatchDeleteError } from './site-errors'
import { notifySitesBatchDeleted } from './site-toast'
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

export interface SiteBatchDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 本轮要删除的记录；打开瞬间由页面的 key 重挂载传入当时的勾选。 */
  items: SelectedSite[]
  /** 全部删除成功并完成缓存刷新后回调；页面借此清空勾选。 */
  onAllDeleted: () => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给操作栏的删除按钮。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 批量删除确认框：按打开瞬间的勾选固定本轮快照（id、名称、网址），整批一次
 * 请求原子删除。失败时确认框不关、勾选保持原样，可以重试；快照冲突（过期）
 * 时站点列表已自动失效刷新，按提示取消当前勾选后重新选择。
 * 进行中的交互由 usePendingSubmit 统一提供。
 */
export function SiteBatchDeleteDialog({
  open,
  onOpenChange,
  items,
  onAllDeleted,
  onCloseAutoFocus,
}: SiteBatchDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 本轮要删除的记录；页面用 key 在每次打开时重挂载，这里不再跟随外部勾选变化。
  const [target] = useState<SelectedSite[]>(items)
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async (batch: SelectedSite[]) => {
      const { deletedCount } = await batchDeleteSites(batch)
      // 与单条删除一致：等站点列表（含分页与卡片整表）、分类与常用缓存刷新完成，
      // 再结算界面状态。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sitesQueryKey }),
        queryClient.invalidateQueries({ queryKey: siteCategoriesQueryKey }),
        queryClient.invalidateQueries({ queryKey: siteFavoritesQueryKey }),
      ])
      return { deletedCount }
    },
    onSuccess: ({ deletedCount }) => {
      // 全部成功：清空勾选（操作栏随之消失）并关闭确认框。
      notifySitesBatchDeleted(deletedCount)
      onAllDeleted()
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 快照冲突说明界面数据已过期：失效站点列表缓存（sites 前缀，含分页与卡片
      // 整表）让表格回到服务端当前数据。整批未被删除，分类与常用不受影响，
      // 不连带刷新；其余失败不刷新，保持可重试。
      if (error instanceof ApiError && error.code === 'batch_conflict') {
        void queryClient.invalidateQueries({ queryKey: sitesQueryKey })
      }
      setMessage(describeSiteBatchDeleteError(error))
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
            <AlertDialogTitle>删除选中的 {target.length} 个站点？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除 {target.length} 个站点，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-40 overflow-y-auto rounded-md border px-3 py-2">
            <ul className="space-y-1.5 text-sm">
              {target.map((item) => (
                <li key={item.id} className="min-w-0">
                  <span className="font-mono break-all">{item.name}</span>
                  <span className="block font-mono text-xs break-all text-muted-foreground">
                    {item.url}
                  </span>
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
