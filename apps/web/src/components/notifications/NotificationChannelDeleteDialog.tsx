import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { notificationChannelsQueryKey, removeNotificationChannel } from '@/api'
import { usePendingSubmit } from '@/components/shared/use-pending-submit'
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
import { describeNotificationError, isChannelNotFoundError } from './notification-errors'
import { useDialogSessionKey } from './notification-dialog-session'
import { notifyChannelDeleted } from './notification-toast'

export interface NotificationChannelDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为 null 表示对话框关闭。 */
  channel: NotificationChannelDto | null
  /** 对话框关闭动画结束后的回调；用于把焦点还给打开前的元素。 */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * 删除渠道确认框：失败时留在框内显示原因、可重试；成功等列表刷新完成再关闭，
 * 焦点回落交给页面的 onCloseAutoFocus。会话 key 只在打开（或打开期间换目标）时递增，
 * 关闭时保持不变让退出动画正常播放；重新打开时全新挂载，首帧直接显示当前目标。
 */
export function NotificationChannelDeleteDialog({
  open,
  onOpenChange,
  channel,
  onCloseAutoFocus,
}: NotificationChannelDeleteDialogProps) {
  // 关闭动画期间 channel 已变回 null，用最近一次目标保住正在展示（或正在删除）的渠道。
  const lastChannelRef = useRef<NotificationChannelDto | null>(channel)
  if (channel !== null) lastChannelRef.current = channel
  const target = channel ?? lastChannelRef.current
  // 关闭时 key 不变，退出动画期间 AlertDialogContent 继续挂载；重新打开换新 key 清掉旧状态。
  const sessionKey = useDialogSessionKey(open, target ? String(target.id) : null)

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {target && (
        <DeleteDialogContent
          key={sessionKey}
          open={open}
          target={target}
          onOpenChange={onOpenChange}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      )}
    </AlertDialog>
  )
}

interface DeleteDialogContentProps {
  open: boolean
  target: NotificationChannelDto
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}

function DeleteDialogContent({
  open,
  target,
  onOpenChange,
  onCloseAutoFocus,
}: DeleteDialogContentProps) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState<string | null>(null)

  const invalidateChannels = () =>
    queryClient.invalidateQueries({ queryKey: notificationChannelsQueryKey })

  const mutation = useMutation({
    mutationFn: async (id: number) => {
      await removeNotificationChannel(id)
      await invalidateChannels()
    },
    onSuccess: () => {
      notifyChannelDeleted(target.name)
      onOpenChange(false)
    },
    onError: (error: unknown) => {
      // 渠道已在别处被删除时刷新列表，移除残留行；弹窗保留并显示原因。
      if (isChannelNotFoundError(error)) void invalidateChannels()
      setMessage(describeNotificationError(error, '删除失败'))
    },
  })

  // 关闭后退出动画期间仍挂载（key 不变）：清掉错误和进行中状态，避免旧会话状态残留。
  useEffect(() => {
    if (open) return
    setMessage(null)
    mutation.reset()
    // 只在开关变化时清理一次；mutation 对象每次渲染重建，不放进依赖。
  }, [open])

  // 失败留在本框，结算释放锁即可重试；成功后关闭，重新打开必在结算之后。
  const pending = usePendingSubmit(mutation.isPending, (end) => {
    mutation.mutate(target.id, { onSettled: end })
  })

  return (
    <AlertDialogContent
      onCloseAutoFocus={onCloseAutoFocus}
      // Esc 拦截由 pending 提供；点遮罩由 Radix 的 AlertDialogContent 硬编码阻止。
      onEscapeKeyDown={pending.onEscapeKeyDown}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>删除渠道</AlertDialogTitle>
        <AlertDialogDescription>
          确定删除 {target.name} 吗？删除后该渠道将不再接收通知。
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
  )
}
