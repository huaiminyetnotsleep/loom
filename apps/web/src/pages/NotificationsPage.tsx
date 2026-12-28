import { useRef, useState } from 'react'
import type { NotificationChannelDto } from '@loom/contracts/notifications'
import { useDialogFocus } from '@/components/shared/use-dialog-focus'
import { useQueryRetry } from '@/components/shared/use-query-retry'
import { NotificationChannelDeleteDialog } from '@/components/notifications/NotificationChannelDeleteDialog'
import { NotificationChannelFormDialog } from '@/components/notifications/NotificationChannelFormDialog'
import { NotificationChannelsSection } from '@/components/notifications/NotificationChannelsSection'
import { NotificationSettingsSection } from '@/components/notifications/NotificationSettingsSection'
import { useNotificationChannels } from '@/components/notifications/use-notification-channels'
import { useNotificationSettings } from '@/components/notifications/use-notification-settings'
import { useSystemTimeZone } from '@/components/system-settings/use-system-settings'

/** 渠道尚未加载时的稳定空数组，避免每次渲染都产生新数组。 */
const EMPTY_CHANNELS: readonly NotificationChannelDto[] = []

/**
 * 通知设置页：上方「提醒设置」保存总开关、每天提醒时间与关键操作通知分类，
 * 下方「通知渠道」在宽屏用表格、窄屏用卡片管理渠道，并通过弹窗新建、编辑与确认删除。
 * 两组查询各自失败提示与重试，互不影响；系统时区统一由 useSystemTimeZone 读取，
 * 提醒时间说明与渠道最近发送时间都只按系统生效时区显示。
 */
export default function NotificationsPage() {
  const settingsState = useNotificationSettings()
  const settingsRetry = useQueryRetry(settingsState.query)
  const channelsState = useNotificationChannels()
  const channelsRetry = useQueryRetry(channelsState.query)
  const systemTimeZone = useSystemTimeZone()
  const displayTimeZone = systemTimeZone.status === 'ready' ? systemTimeZone.timeZone : null

  const [formOpen, setFormOpen] = useState(false)
  const [formChannel, setFormChannel] = useState<NotificationChannelDto | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<NotificationChannelDto | null>(null)
  // 顶部新建按钮始终可见：关闭弹窗后把焦点还回原入口，原入口已不可用时退回这里。
  const createButtonRef = useRef<HTMLButtonElement | null>(null)
  const { captureOpener, restoreFocus } = useDialogFocus(createButtonRef)

  const openCreate = () => {
    captureOpener()
    setFormChannel(null)
    setFormOpen(true)
  }

  const openEdit = (channel: NotificationChannelDto) => {
    captureOpener()
    setFormChannel(channel)
    setFormOpen(true)
  }

  const openDelete = (channel: NotificationChannelDto) => {
    captureOpener()
    setDeleteTarget(channel)
  }

  return (
    <div className="w-full space-y-6">
      <NotificationSettingsSection
        settings={settingsState.query.data}
        loading={settingsState.query.isPending}
        failed={settingsRetry.showError}
        retrying={settingsRetry.retrying}
        onRetry={settingsRetry.retry}
        saving={settingsState.saving}
        onSave={settingsState.save}
        systemTimeZone={systemTimeZone}
      />
      <NotificationChannelsSection
        enabled={settingsState.query.data?.enabled}
        channels={channelsState.query.data?.channels ?? EMPTY_CHANNELS}
        timeZone={displayTimeZone}
        loading={channelsState.query.isPending}
        failed={channelsRetry.showError}
        retrying={channelsRetry.retrying}
        onRetry={channelsRetry.retry}
        togglingIds={channelsState.togglingIds}
        testingIds={channelsState.testingIds}
        onToggle={channelsState.toggleChannel}
        onTest={channelsState.testChannel}
        onCreate={openCreate}
        onEdit={openEdit}
        onDelete={openDelete}
        createButtonRef={createButtonRef}
      />
      <NotificationChannelFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        channel={formChannel}
        onCloseAutoFocus={restoreFocus}
      />
      <NotificationChannelDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null)
        }}
        channel={deleteTarget}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  )
}
