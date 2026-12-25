import { notifyError, notifySuccess } from '@/components/shared/app-toast'
import { accountRowLabel } from './account-label'
import type { AccountRow } from '@/api'

/** 新建账号成功。 */
export function notifyAccountCreated(account: AccountRow): void {
  notifySuccess(`已新建账号「${accountRowLabel(account)}」`)
}

/** 保存账号修改成功。 */
export function notifyAccountUpdated(account: AccountRow): void {
  notifySuccess(`已保存「${accountRowLabel(account)}」的修改`)
}

/** 删除账号成功。 */
export function notifyAccountDeleted(account: AccountRow): void {
  notifySuccess(`已删除账号「${accountRowLabel(account)}」`)
}

/** 启用开关切换成功。 */
export function notifyAccountToggled(account: AccountRow, active: boolean): void {
  notifySuccess(
    active ? `已启用「${accountRowLabel(account)}」` : `已停用「${accountRowLabel(account)}」`,
  )
}

/** 启用开关切换失败；表单之类的框内错误不走 toast。 */
export function notifyAccountToggleFailed(
  account: AccountRow,
  active: boolean,
  reason: string,
): void {
  notifyError(
    active ? `启用「${accountRowLabel(account)}」失败` : `停用「${accountRowLabel(account)}」失败`,
    reason,
  )
}

/** 复制的字段；决定成功文案里说的是登录账号还是绑定邮箱。 */
export type AccountCopyField = 'identifier' | 'email'

/** 账号页复制提示的文案，由账号模块持有；提示种类与时长由共享的 notifyCopyResult 和 app-toast 统一决定。 */
export const ACCOUNT_COPIED_MESSAGES: Record<AccountCopyField, string> = {
  identifier: '已复制登录账号',
  email: '已复制绑定邮箱',
}
export const ACCOUNT_COPY_FAILED_MESSAGE = '复制失败'
export const ACCOUNT_COPY_FAILED_DESCRIPTION = '剪贴板不可用，请重试'
