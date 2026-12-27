import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import {
  listNotificationChannels,
  notificationChannelsQueryKey,
  testNotificationChannel,
  updateNotificationChannel,
} from '@/api'
import { ApiError } from '@/api/client'
import { usePendingIds } from '@/components/shared/use-pending-ids'
import {
  describeNotificationCode,
  describeNotificationError,
  isChannelNotFoundError,
} from './notification-errors'
import {
  notifyChannelTestFailed,
  notifyChannelTestSucceeded,
  notifyChannelToggleFailed,
  notifyChannelToggled,
} from './notification-toast'

interface ToggleChannelVariables {
  channel: NotificationChannelDto
  enabled: boolean
}

/**
 * 通知渠道列表与行内操作：启用开关直接 PATCH { enabled }，发送测试走渠道的 /test 接口。
 * 同一渠道正在请求时忽略重复触发（ref 同步拦截），其他渠道互不影响，结果统一用 toast 提示；
 * 开关成功后让列表失效并等待重新获取，不把写响应直接写入缓存。
 */
export function useNotificationChannels() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: notificationChannelsQueryKey,
    queryFn: listNotificationChannels,
  })
  const toggling = usePendingIds()
  const testing = usePendingIds()

  const invalidateChannels = () =>
    queryClient.invalidateQueries({ queryKey: notificationChannelsQueryKey })

  const toggleMutation = useMutation({
    mutationFn: async ({ channel, enabled }: ToggleChannelVariables) => {
      const updated = await updateNotificationChannel(channel.id, { enabled })
      // 刷新完成后再算切换成功：界面由重新获取的列表驱动，不把写请求返回的快照写进缓存。
      await invalidateChannels()
      return updated
    },
    onSuccess: (updated) => {
      notifyChannelToggled(updated.name, updated.enabled)
    },
    onError: (error: unknown, { channel, enabled }) => {
      // 401 由全局会话过期处理接管，不再叠加切换失败提示。
      if (error instanceof ApiError && error.status === 401) return
      // 渠道已被删除时刷新列表，移除残留行。
      if (isChannelNotFoundError(error)) void invalidateChannels()
      notifyChannelToggleFailed(channel.name, enabled, describeNotificationError(error, '操作失败'))
    },
    onSettled: (_data, _error, { channel }) => {
      toggling.release(channel.id)
    },
  })

  const testMutation = useMutation({
    mutationFn: (channel: NotificationChannelDto) => testNotificationChannel(channel.id),
    onSuccess: (result, channel) => {
      if (result.ok) notifyChannelTestSucceeded(channel.name)
      else notifyChannelTestFailed(channel.name, describeNotificationCode(result.error))
    },
    onError: (error: unknown, channel) => {
      if (error instanceof ApiError && error.status === 401) return
      if (isChannelNotFoundError(error)) void invalidateChannels()
      notifyChannelTestFailed(channel.name, describeNotificationError(error, '发送测试失败'))
    },
    onSettled: (_data, _error, channel) => {
      testing.release(channel.id)
    },
  })

  const toggleChannel = (channel: NotificationChannelDto, enabled: boolean) => {
    if (!toggling.begin(channel.id)) return false
    toggleMutation.mutate({ channel, enabled })
    return true
  }

  const testChannel = (channel: NotificationChannelDto) => {
    if (!testing.begin(channel.id)) return false
    testMutation.mutate(channel)
    return true
  }

  return {
    query,
    togglingIds: toggling.ids,
    testingIds: testing.ids,
    toggleChannel,
    testChannel,
  }
}
