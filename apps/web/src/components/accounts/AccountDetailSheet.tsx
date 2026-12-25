import { KeyRound } from 'lucide-react'
import type { AccountRow } from '@/api'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  DETAIL_SHEET_HEADER_CLASS,
  DetailChipList,
  DetailEmptyValue,
  DetailRow,
  DetailSheet,
  DetailSheetActions,
  useLastNonNull,
} from '@/components/shared/DetailSheet'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { AccountEmailFilterButton } from './AccountEmailFilterButton'
import { accountDisplayLabel, accountRowLabel } from './account-label'

export interface AccountDetailSheetProps {
  account: AccountRow | null
  onOpenChange: (open: boolean) => void
  toggling?: boolean
  onToggleActive: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onCloseAutoFocus?: (event: Event) => void
}

/** 账号详情抽屉：列表保持精简，完整绑定邮箱、关联站点、全部标签、密码库位置与备注在此查看。 */
export function AccountDetailSheet({
  account,
  onOpenChange,
  toggling = false,
  onToggleActive,
  onEmailFilter,
  onEdit,
  onCreateFrom,
  onDelete,
  onCloseAutoFocus,
}: AccountDetailSheetProps) {
  const shownAccount = useLastNonNull(account)
  if (shownAccount === null) {
    return (
      <DetailSheet open={false} onOpenChange={onOpenChange} onCloseAutoFocus={onCloseAutoFocus} />
    )
  }
  const displayName = accountDisplayLabel(shownAccount)
  const rowLabel = accountRowLabel(shownAccount)

  return (
    <DetailSheet
      open={account !== null}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      notes={shownAccount.notes}
      header={
        <SheetHeader className={DETAIL_SHEET_HEADER_CLASS}>
          <div className="flex items-start gap-2">
            <SheetTitle className="min-w-0 break-all text-base font-semibold">
              {displayName ?? shownAccount.identifier}
            </SheetTitle>
            <AccountCopyButton
              value={shownAccount.identifier}
              field="identifier"
              label={`复制 ${rowLabel} 的登录账号`}
              className="text-muted-foreground hover:text-foreground"
            />
          </div>
          <SheetDescription className="flex items-center justify-between gap-2 pt-1">
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
              {displayName ? shownAccount.identifier : shownAccount.is_active ? '启用中' : '已停用'}
            </span>
            <AccountActiveSwitch
              account={shownAccount}
              toggling={toggling}
              onToggle={onToggleActive}
              label={`切换 ${rowLabel} 的启用状态`}
            />
          </SheetDescription>
        </SheetHeader>
      }
      footer={
        <DetailSheetActions
          onDelete={() => onDelete(shownAccount)}
          onCreateFrom={() => onCreateFrom(shownAccount)}
          onEdit={() => onEdit(shownAccount)}
          editDisabled={toggling}
        />
      }
    >
      <DetailRow label="绑定邮箱">
        {shownAccount.email ? (
          <div className="inline-flex max-w-full items-center gap-1">
            <AccountEmailFilterButton
              email={shownAccount.email}
              className="min-w-0 shrink text-sm text-foreground"
              onEmailFilter={(email) => {
                onOpenChange(false)
                onEmailFilter(email)
              }}
            />
            <AccountCopyButton
              value={shownAccount.email}
              field="email"
              label={`复制 ${rowLabel} 的绑定邮箱`}
              className="text-muted-foreground hover:text-foreground"
            />
          </div>
        ) : (
          <DetailEmptyValue />
        )}
      </DetailRow>

      <DetailRow label="密码库位置">
        {shownAccount.password_location ? (
          <span className="inline-flex items-center gap-1.5 break-all text-foreground/90">
            <KeyRound aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span>{shownAccount.password_location}</span>
          </span>
        ) : (
          <DetailEmptyValue />
        )}
      </DetailRow>

      <DetailRow label="关联站点">
        <DetailChipList
          items={shownAccount.sites.map((site) => ({ key: site.id, label: site.name }))}
          ariaLabel="关联站点"
        />
      </DetailRow>

      <DetailRow label="标签">
        <DetailChipList
          items={shownAccount.tags.map((tag) => ({ key: tag, label: tag }))}
          ariaLabel="标签"
        />
      </DetailRow>
    </DetailSheet>
  )
}
