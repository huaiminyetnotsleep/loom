import type {
  NotificationChannelCreateInput,
  NotificationChannelDto,
  NotificationChannelListDto,
  NotificationChannelPatch,
  NotificationChannelTestRequest,
  NotificationChannelTestResultDto,
  NotificationSettings,
  NotificationSettingsUpdateInput,
} from '@loom/contracts/notifications'
import { request } from './client'

/** 提醒设置的缓存键；保存成功后让查询失效并等待重新获取，由服务端结果更新（不直接写缓存）。 */
export const notificationSettingsQueryKey = ['notification-settings'] as const

/** 通知渠道列表的缓存键；新建、编辑、删除、启停后让查询失效并等待重新获取（不直接写缓存）。 */
export const notificationChannelsQueryKey = ['notification-channels'] as const

export const getNotificationSettings = () =>
  request<NotificationSettings>('/api/notification-settings')

export const updateNotificationSettings = (settings: NotificationSettingsUpdateInput) =>
  request<NotificationSettings>('/api/notification-settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })

export const listNotificationChannels = () =>
  request<NotificationChannelListDto>('/api/notification-channels')

export const createNotificationChannel = (input: NotificationChannelCreateInput) =>
  request<NotificationChannelDto>('/api/notification-channels', {
    method: 'POST',
    body: JSON.stringify(input),
  })

/** 更新渠道；带 config 时整体替换原配置，不带时保留原配置。 */
export const updateNotificationChannel = (id: number, patch: NotificationChannelPatch) =>
  request<NotificationChannelDto>(`/api/notification-channels/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })

export const removeNotificationChannel = (id: number) =>
  request<void>(`/api/notification-channels/${id}`, { method: 'DELETE' })

/** 保存前测试：用请求里的临时配置发送测试消息，不落库。 */
export const testNotificationChannelDraft = (input: NotificationChannelTestRequest) =>
  request<NotificationChannelTestResultDto>('/api/notification-channels/test', {
    method: 'POST',
    body: JSON.stringify(input),
  })

/** 用已保存的配置发送测试消息；渠道不存在时服务端返回 404 与 channel_not_found。 */
export const testNotificationChannel = (id: number) =>
  request<NotificationChannelTestResultDto>(`/api/notification-channels/${id}/test`, {
    method: 'POST',
  })
