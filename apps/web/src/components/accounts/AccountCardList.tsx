import type { RefObject } from 'react'
import { KeyRound, Mail, Pencil } from 'lucide-react'
import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { ClickableCardBody } from '@/components/shared/ClickableCardBody'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { AccountEmptyState } from './AccountEmptyState'
import { AccountRowMenu } from './AccountRowMenu'
import { accountDisplayLabel, accountRowLabel } from './account-label'

export interface AccountCardListProps {
  accounts: AccountRow[]
  filtered?: boolean
  onClearFilters?: () => void
  onCreate?: () => void
  onToggleActive: (account: AccountRow) => void
  togglingIds: ReadonlySet<number>
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  /** 点击卡片主体打开右侧详情抽屉；anchor 是触发卡片的主体元素。 */
  onView?: (account: AccountRow, anchor?: HTMLElement | null) => void
  /** 当前正在详情抽屉中查看的账号 id；用于柔和突出对应卡片。 */
  activeId?: number | null
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
  viewVisible?: boolean
}

function AccountCard({
  account,
  toggling,
  onToggleActive,
  onEdit,
  onCreateFrom,
  onDelete,
  onView,
  active,
  viewVisible,
  fallbackFocusRef,
}: {
  account: AccountRow
  toggling: boolean
  onToggleActive: (account: AccountRow) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onView?: (account: AccountRow, anchor?: HTMLElement | null) => void
  active?: boolean
  viewVisible: boolean
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}) {
  const displayName = accountDisplayLabel(account)
  const rowLabel = accountRowLabel(account)
  const siteSummary = account.sites.map((site) => site.name).join(' · ')
  const secondaryIcon = account.email ? Mail : account.password_location ? KeyRound : null
  const secondaryText = account.email ?? account.password_location

  return (
    <Card
      data-account-row={account.id}
      className={cn(
        'relative min-w-0 gap-0 rounded-2xl py-0 shadow-xs ring-border/75',
        active && 'bg-accent/40 ring-ring/50',
      )}
    >
      <ClickableCardBody
        onView={onView ? (anchor) => onView(account, anchor) : undefined}
        label={`查看 ${rowLabel} 详情`}
      >
        {/* 第 1 行：名称 / 登录账号 + 启停开关 */}
        <div className="flex min-w-0 items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="min-w-0 truncate font-medium text-foreground" title={rowLabel}>
              {displayName ?? account.identifier}
            </span>
            {displayName && (
              <span
                className="min-w-0 truncate font-mono text-xs text-muted-foreground"
                title={account.identifier}
              >
                {account.identifier}
              </span>
            )}
          </div>
          <div onClick={(event) => event.stopPropagation()} className="mt-0.5 shrink-0">
            <AccountActiveSwitch
              account={account}
              toggling={toggling}
              onToggle={onToggleActive}
              label={`切换 ${rowLabel} 的启用状态`}
            />
          </div>
        </div>

        {/* 第 2 行：绑定邮箱（或回退显示密码库位置） */}
        {secondaryIcon && secondaryText && (
          <div className="mt-2.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {(() => {
              const Icon = secondaryIcon
              return <Icon aria-hidden="true" className="size-3.5 shrink-0 opacity-70" />
            })()}
            <span className="min-w-0 truncate font-mono" title={secondaryText}>
              {secondaryText}
            </span>
          </div>
        )}

        {/* 第 3 行：关联站点摘要 */}
        {account.sites.length > 0 && (
          <p className="mt-1.5 truncate text-xs text-muted-foreground" title={siteSummary}>
            {siteSummary}
          </p>
        )}
      </ClickableCardBody>

      <div className="flex items-center justify-between gap-1 border-t border-border/60 px-2 py-1">
        <AccountCopyButton
          value={account.identifier}
          field="identifier"
          label={`复制 ${rowLabel} 的登录账号`}
          className="size-10 touch-manipulation text-muted-foreground hover:text-foreground"
        />
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            className={cn(
              'min-h-10 touch-manipulation gap-1.5 px-3 text-xs font-medium text-foreground/85 hover:text-foreground active:scale-[0.98]',
              toggling && 'opacity-50',
            )}
            aria-disabled={toggling || undefined}
            aria-label={`编辑 ${rowLabel}`}
            onClick={() => {
              if (!toggling) onEdit(account)
            }}
          >
            <Pencil aria-hidden="true" className="size-3.5" />
            <span>编辑</span>
          </Button>
          <AccountRowMenu
            account={account}
            rowLabel={rowLabel}
            onCreateFrom={onCreateFrom}
            onDelete={onDelete}
            triggerClassName="size-10 touch-manipulation"
            viewVisible={viewVisible}
            fallbackFocusRef={fallbackFocusRef}
          />
        </div>
      </div>
    </Card>
  )
}

/** 窄屏精简账号卡片列表；点击卡片主体打开详情抽屉查看完整邮箱、标签、密码库位置与备注。 */
export function AccountCardList({
  accounts,
  filtered = false,
  onClearFilters,
  onCreate,
  onToggleActive,
  togglingIds,
  onEdit,
  onCreateFrom,
  onDelete,
  onView,
  activeId = null,
  fallbackFocusRef,
  viewVisible = true,
}: AccountCardListProps) {
  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <AccountEmptyState
          filtered={filtered}
          onClearFilters={onClearFilters}
          onCreate={onCreate}
        />
      </div>
    )
  }

  return (
    <TooltipProvider delayDuration={150}>
      <ul className={CARD_LIST_GRID_CLASS}>
        {accounts.map((account) => (
          <li key={account.id} className="min-w-0">
            <AccountCard
              account={account}
              toggling={togglingIds.has(account.id)}
              onToggleActive={onToggleActive}
              onEdit={onEdit}
              onCreateFrom={onCreateFrom}
              onDelete={onDelete}
              onView={onView}
              active={activeId === account.id}
              viewVisible={viewVisible}
              fallbackFocusRef={fallbackFocusRef}
            />
          </li>
        ))}
      </ul>
    </TooltipProvider>
  )
}
