import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { domainsQueryKey, removeDomains, tagsQueryKey } from '@/api'
import type { SelectedDomain } from '@/components/domains/domain-selection'
import { describeDomainError } from './domain-errors'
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
  /** 部分失败后回调，参数为剩余失败的记录；页面借此把勾选收敛到这些记录。 */
  onPartialDeleted: (remaining: SelectedDomain[]) => void
  /** 对话框关闭动画结束后的回调；用于把焦点还给操作栏的删除按钮。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function DomainBatchDeleteDialog({
  open,
  onOpenChange,
  items,
  onAllDeleted,
  onPartialDeleted,
  onCloseAutoFocus,
}: DomainBatchDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 本轮要删除的记录；部分失败后收敛为剩余的失败项，重试只删这些。
  const [target, setTarget] = useState<SelectedDomain[]>(items)
  const [message, setMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: async (batch: SelectedDomain[]) => {
      const { deleted, failed } = await removeDomains(batch.map((item) => item.id))
      // 与单条删除一致：等列表和标签缓存刷新完成，再结算界面状态。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
      ])
      const failedIds = new Set(failed)
      return {
        deletedCount: deleted.length,
        failedItems: batch.filter((item) => failedIds.has(item.id)),
      }
    },
    onSuccess: ({ deletedCount, failedItems }) => {
      if (failedItems.length === 0) {
        // 全部成功：清空勾选（操作栏随之消失）并关闭确认框。
        notifyDomainsBatchDeleted(deletedCount)
        onAllDeleted()
        onOpenChange(false)
        return
      }
      // 部分失败：确认框不关，只保留失败的记录，可以重试。
      setTarget(failedItems)
      onPartialDeleted(failedItems)
      setMessage(`已删除 ${deletedCount} 条，${failedItems.length} 条删除失败，可以重试。`)
    },
    onError: (error: unknown) => {
      setMessage(describeDomainError(error, '删除失败'))
    },
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target.length > 0 && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (mutation.isPending) event.preventDefault()
          }}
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
          {message && <p className="text-sm text-destructive">{message}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={mutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                mutation.mutate(target)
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
