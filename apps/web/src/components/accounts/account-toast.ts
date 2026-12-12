import { notifySuccess } from '@/components/shared/app-toast'
import { accountDisplayLabel } from './AccountTable'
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
