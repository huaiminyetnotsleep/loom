import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountRow } from '@/api'
import {
  accountEmailsQueryKey,
  accountSitesQueryKey,
  accountTagsQueryKey,
  accountsQueryKey,
  removeAccount,
} from '@/api'
import { ApiError } from '@/api/client'
import { describeAccountError } from './account-errors'
import { invalidateSiteCounts } from './invalidate-site-counts'
import { accountDisplayLabel } from './account-label'
import { notifyAccountDeleted } from './account-toast'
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

/**
 * 确认文案里的目标：有名称且不同于登录账号时两者都写出来，
 * 名称缺失或与登录账号一致时只写登录账号一次。
 */
export function accountDeleteSummary(account: AccountRow): string {
  const name = accountDisplayLabel(account)
  return name ? `「${name}」（登录账号 ${account.identifier}）` : `「${account.identifier}」`
}

export interface AccountDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为 null 表示对话框关闭。 */
  account: AccountRow | null
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

export function AccountDeleteDialog({
  open,
  onOpenChange,
  account,
  onCloseAutoFocus,
}: AccountDeleteDialogProps) {
  const queryClient = useQueryClient()
  // 关闭动画期间 account 已变回 null，用 target 保住正在展示（或正在删除）的账号。
  const [target, setTarget] = useState<AccountRow | null>(account)
  const [message, setMessage] = useState<string | null>(null)
  // isPending 要等重新渲染才生效，双击的第二下可能在渲染前就到达；用 ref 同步防重。
  const pendingRef = useRef(false)

  useEffect(() => {
    if (account != null) {
      setTarget(account)
      setMessage(null)
      // 重新打开时解除上一轮（成功后关闭）留下的同步防重。
      pendingRef.current = false
    }
  }, [account])

  const mutation = useMutation({
    mutationFn: async (id: number) => {
      await removeAccount(id)
      // 列表、账号标签、站点候选与邮箱候选刷新完成后再关闭对话框，焦点才能稳定退回工具栏的新建按钮；
      // 站点候选决定工具栏「全部站点」下拉，删掉某站点的唯一账号后它不能再显示该站点。
      // 删除带站点的账号还会改动站点列表实时统计的账号数：refetchType 'none' 只标记
      // sites 前缀过期，账号页没有活跃订阅，这里不会为重取列表增加关窗等待。
      const refreshes = [
        queryClient.invalidateQueries({ queryKey: accountsQueryKey }),
        queryClient.invalidateQueries({ queryKey: accountTagsQueryKey }),
        queryClient.invalidateQueries({ queryKey: accountSitesQueryKey }),
        queryClient.invalidateQueries({ queryKey: accountEmailsQueryKey }),
      ]
      if (target && target.site_ids.length > 0) refreshes.push(invalidateSiteCounts(queryClient))
      await Promise.all(refreshes)
    },
    onSuccess: () => {
      if (target) notifyAccountDeleted(target)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 失败后允许重试；成功时保持锁定直到对话框重新打开，避免关闭动画期间再次触发。
      pendingRef.current = false
      // 401 由全局会话过期处理接管：跳过删除失败提示，也不写入框内错误。
      if (error instanceof ApiError && error.status === 401) return
      setMessage(describeAccountError(error, '删除失败'))
      // 404 说明这行已经不存在了：列表、标签候选、站点候选与邮箱候选都要刷新，外部删除带走唯一标签或站点账号时它们才会消失；
      // 该账号的站点关联随之消失，站点列表的账号数一并标记过期。
      if (error instanceof ApiError && error.status === 404) {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: accountsQueryKey }),
          queryClient.invalidateQueries({ queryKey: accountTagsQueryKey }),
          queryClient.invalidateQueries({ queryKey: accountSitesQueryKey }),
          queryClient.invalidateQueries({ queryKey: accountEmailsQueryKey }),
          invalidateSiteCounts(queryClient),
        ])
      }
    },
  })
  const pending = mutation.isPending

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target && (
        <AlertDialogContent
          aria-busy={pending || undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (pendingRef.current || pending) event.preventDefault()
          }}
          // 限高滚动：超长登录账号在窄屏也不会把按钮行顶出屏幕。
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>删除账号</AlertDialogTitle>
            <AlertDialogDescription className="min-w-0 wrap-anywhere">
              确定删除 {accountDeleteSummary(target)} 吗？删除后无法恢复；只删除 Loom
              里的这条记录，不会影响网站上的真实账号。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {message && (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              aria-disabled={pending || undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              onClick={(event) => {
                // 等待期间保留焦点，但不让取消/Enter/Space 关闭对话框。
                if (pendingRef.current || pending) event.preventDefault()
              }}
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              aria-disabled={pending || undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              onClick={(event) => {
                event.preventDefault()
                if (pendingRef.current || pending) return
                pendingRef.current = true
                setMessage(null)
                mutation.mutate(target.id)
              }}
            >
              {pending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}
