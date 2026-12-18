import { SiteFormDialog } from '@/components/sites/SiteFormDialog'
import { AccountFormDialogCore } from './AccountFormDialogCore'
import type { AccountFormDialogProps } from './AccountFormDialogCore'

export type { AccountFormDialogProps } from './AccountFormDialogCore'

/**
 * 顶层账号表单弹窗：在账号表单之外组合同级的快捷新建站点弹窗。
 * 站点表单作为子表单时直接使用 AccountFormDialogCore，避免账号与站点模块互相引用形成循环依赖；
 * nested 为真时由 Core 隐藏新建站点入口并不渲染该弹窗。
 */
export function AccountFormDialog(props: AccountFormDialogProps) {
  return (
    <AccountFormDialogCore
      {...props}
      renderNewSiteDialog={(controls) => <SiteFormDialog quickCreate {...controls} />}
    />
  )
}
