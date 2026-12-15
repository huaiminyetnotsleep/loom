import { useEffect, useState } from 'react'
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
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function SiteDeleteDialog({
  open,
  onOpenChange,
  site,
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
      if (target) notifySiteDeleted(target.name)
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
