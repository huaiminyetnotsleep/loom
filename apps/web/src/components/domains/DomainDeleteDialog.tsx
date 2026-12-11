import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { DomainRow } from '@/api'
import { domainsQueryKey, removeDomain, tagsQueryKey } from '@/api'
import { describeDomainError } from './domain-errors'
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
      // 列表刷新完成后再关闭对话框，焦点才能稳定退回工具栏的新建按钮。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: domainsQueryKey }),
        queryClient.invalidateQueries({ queryKey: tagsQueryKey }),
      ])
      onDeleted?.(id)
    },
    onSuccess: () => {
      if (target) notifyDomainDeleted(target.name)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      setMessage(describeDomainError(error, '删除失败'))
    },
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target && (
        <AlertDialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (mutation.isPending) event.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>删除域名</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除 {target.name} 吗？删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {message && <p className="text-sm text-destructive">{message}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={mutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                mutation.mutate(target.id)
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
