import { notifyError, notifySuccess } from '@/components/shared/app-toast'

export function notifySettingsSaved(): void {
  notifySuccess('通知设置已保存')
}

export function notifySettingsSaveFailed(reason: string): void {
  notifyError('保存通知设置失败', reason)
}

export function notifyChannelToggled(name: string, enabled: boolean): void {
  notifySuccess(enabled ? `已启用渠道「${name}」` : `已停用渠道「${name}」`)
}

export function notifyChannelToggleFailed(name: string, enabled: boolean, reason: string): void {
  notifyError(enabled ? `启用渠道「${name}」失败` : `停用渠道「${name}」失败`, reason)
}

export function notifyChannelTestSucceeded(name: string): void {
  notifySuccess(`已向「${name}」发送测试消息`)
}

export function notifyChannelTestFailed(name: string, reason: string): void {
  notifyError(`向「${name}」发送测试消息失败`, reason)
}

export function notifyChannelCreated(name: string): void {
  notifySuccess(`已新建渠道「${name}」`)
}

export function notifyChannelUpdated(name: string): void {
  notifySuccess(`已保存「${name}」的修改`)
}

export function notifyChannelDeleted(name: string): void {
  notifySuccess(`已删除渠道「${name}」`)
}
