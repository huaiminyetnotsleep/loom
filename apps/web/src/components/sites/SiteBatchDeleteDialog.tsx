import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import {
  batchDeleteSites,
  siteCategoriesQueryKey,
  siteFavoritesQueryKey,
  sitesQueryKey,
} from '@/api'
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
 * 请求进行中两个按钮用 aria-disabled + 拦截表示不可操作（不用 disabled，避免
 * 焦点掉出确认框），重复激活由同步锁在触发时拦下，不重复发请求。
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
  // 请求进行中的同步锁：同一任务里赶到的第二次激活（连点、双击）不会等 isPending
  // 重渲染，只有 ref 拦得住。取消与 Esc 在进行中被拦下、遮罩本就关不掉本框，
  // 因此锁只随请求结算释放（成功、失败都是结算），释放后即可重试。
  const submittingRef = useRef(false)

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

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target.length > 0 && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          // 删除进行中不允许 Esc 关闭：迟到的响应会落到下一次打开的确认框上。
          // 点遮罩不需要拦截：Radix 的 AlertDialogContent 自身硬编码了
          // onPointerDownOutside/onInteractOutside 的 preventDefault（类型层也
          // 不接受这两个 prop），遮罩在任何时刻都关不掉本框——与可用普通
          // Dialog 的 SiteFormDialog 不同，那里必须自己拦。
          onEscapeKeyDown={(event) => {
            if (mutation.isPending) event.preventDefault()
          }}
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
                mutation.mutate(target, {
                  // 结算即释放（per-call 回调在组件卸载前同步执行）：失败留在本框
                  // 可重试；成功后本框关闭，组件随页面的 key 重挂载拿到新锁。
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
