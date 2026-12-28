import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NotificationSettingsUpdateInput } from '@loom/contracts/notifications'
import {
  getNotificationSettings,
  notificationSettingsQueryKey,
  updateNotificationSettings,
} from '@/api'
import { ApiError } from '@/api/client'
import { describeNotificationError } from './notification-errors'
import { notifySettingsSaveFailed, notifySettingsSaved } from './notification-toast'

/**
 * 提醒设置的读取与保存：保存成功后让查询失效并等待重新获取，由服务端结果更新界面
 * （不把写请求返回的快照写进缓存，避免晚到的旧重新获取覆盖刚保存的值）；保存结果
 * 以 Promise<boolean> 返回给表单，用于区分成功时清草稿与失败时保留草稿。
 */
export function useNotificationSettings() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: notificationSettingsQueryKey,
    queryFn: getNotificationSettings,
  })
  const savingRef = useRef(false)
  const mutation = useMutation({
    mutationFn: async (input: NotificationSettingsUpdateInput) => {
      const saved = await updateNotificationSettings(input)
      await queryClient.invalidateQueries({ queryKey: notificationSettingsQueryKey })
      return saved
    },
    onSuccess: () => {
      notifySettingsSaved()
    },
    onError: (error: unknown) => {
      // 401 由全局会话过期处理接管，不再叠加保存失败提示。
      if (error instanceof ApiError && error.status === 401) return
      notifySettingsSaveFailed(describeNotificationError(error, '保存失败'))
    },
  })

  const save = async (input: NotificationSettingsUpdateInput): Promise<boolean> => {
    if (savingRef.current) return false
    savingRef.current = true
    try {
      await mutation.mutateAsync(input)
      return true
    } catch {
      return false
    } finally {
      savingRef.current = false
    }
  }

  return { query, save, saving: mutation.isPending }
}
