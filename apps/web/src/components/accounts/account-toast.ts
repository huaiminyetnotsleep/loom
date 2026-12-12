import { notifyError, notifySuccess } from '@/components/shared/app-toast'
import { accountDisplayLabel } from './account-label'
import type { AccountRow } from '@/api'

/** 提示文案里的名字：有名称且不同于登录账号时用名称，否则用登录账号（与列表展示一致）。 */
function toastLabel(account: AccountRow): string {
  return accountDisplayLabel(account) ?? account.identifier
}

/** 新建账号成功。 */
export function notifyAccountCreated(account: AccountRow): void {
  notifySuccess(`已新建账号「${toastLabel(account)}」`)
}

/** 保存账号修改成功。 */
export function notifyAccountUpdated(account: AccountRow): void {
  notifySuccess(`已保存「${toastLabel(account)}」的修改`)
}

/** 删除账号成功。 */
export function notifyAccountDeleted(account: AccountRow): void {
  notifySuccess(`已删除账号「${toastLabel(account)}」`)
}

/** 启用开关切换成功。 */
export function notifyAccountToggled(account: AccountRow, active: boolean): void {
  notifySuccess(active ? `已启用「${toastLabel(account)}」` : `已停用「${toastLabel(account)}」`)
}

/** 启用开关切换失败；表单之类的框内错误不走 toast。 */
export function notifyAccountToggleFailed(
  account: AccountRow,
  active: boolean,
  reason: string,
): void {
  notifyError(
    active ? `启用「${toastLabel(account)}」失败` : `停用「${toastLabel(account)}」失败`,
    reason,
  )
}

/** 复制的字段；决定成功文案里说的是登录账号还是绑定邮箱。 */
export type AccountCopyField = 'identifier' | 'email'

/** 复制登录账号或绑定邮箱成功。 */
export function notifyAccountCopied(field: AccountCopyField): void {
  notifySuccess(field === 'identifier' ? '已复制登录账号' : '已复制绑定邮箱')
}

/** 复制失败；剪贴板被拒绝或不可用时给出可重试的提示。 */
export function notifyAccountCopyFailed(): void {
  notifyError('复制失败', '剪贴板不可用，请重试')
}
