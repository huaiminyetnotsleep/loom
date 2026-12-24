import type { MouseEvent, RefObject } from 'react'
import { KeyRound, Pencil } from 'lucide-react'
import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CARD_LIST_GRID_CLASS } from '@/components/shared/card-list-grid'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { NotesPreviewButton } from '@/components/shared/NotesPreviewButton'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { AccountEmailFilterButton } from './AccountEmailFilterButton'
import { AccountEmptyState } from './AccountEmptyState'
import { AccountRowMenu } from './AccountRowMenu'
import { accountDisplayLabel, accountRowLabel } from './account-label'

export interface AccountCardListProps {
  accounts: AccountRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 切换一张卡片的启用状态；请求由页面统一发出。 */
  onToggleActive: (account: AccountRow) => void
  /** 启用开关请求进行中的账号 id；对应的开关忽略重复触发并显示为不可用。 */
  togglingIds: ReadonlySet<number>
  /** 打开一张卡片的编辑弹窗；弹窗由页面统一管理。 */
  onEdit: (account: AccountRow) => void
  /** 以该账号为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (account: AccountRow) => void
  /** 打开一张卡片的删除确认；确认对话框由页面统一管理。 */
  onDelete: (account: AccountRow) => void
  /** 点击绑定邮箱把账号列表筛选到该邮箱；由页面统一写入筛选并移动焦点。 */
  onEmailFilter: (email: string) => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
  /** 卡片视图当前是否可见（lg 以下）；断点切换时用于关闭残留菜单。 */
  viewVisible?: boolean
}

interface AccountCardProps {
  account: AccountRow
  toggling: boolean
  onToggleActive: (account: AccountRow) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  onOpenNotes: (event: MouseEvent<HTMLButtonElement>, account: AccountRow) => void
  viewVisible: boolean
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}

function AccountCard({
  account,
  toggling,
  onToggleActive,
  onEdit,
  onCreateFrom,
  onDelete,
  onEmailFilter,
  onOpenNotes,
  viewVisible,
  fallbackFocusRef,
}: AccountCardProps) {
  const displayName = accountDisplayLabel(account)
  const rowLabel = accountRowLabel(account)
  // 卡片里的站点行：名称串既做内容也做 title，只在这里拼一次。
  const siteSummary = account.sites.map((site) => site.name).join(' · ')

  return (
    // data-account-row 与表格行一致：启停后按筛选消失时，焦点兜底逻辑靠它判断当前行。
    <Card
      data-account-row={account.id}
      className="relative min-w-0 gap-0 rounded-2xl py-0 shadow-xs"
    >
      <div className="min-w-0 px-4 pt-3.5 pb-3">
        <div className="flex min-w-0 items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {displayName ? (
              <>
                <span className="min-w-0 truncate font-medium" title={displayName}>
                  {displayName}
                </span>
                <div className="flex min-w-0 items-center gap-0.5">
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                    title={account.identifier}
                  >
                    {account.identifier}
                  </span>
                  <AccountCopyButton
                    value={account.identifier}
                    field="identifier"
                    label={`复制 ${rowLabel} 的登录账号`}
                    className="size-8 -mr-1.5"
                  />
                </div>
              </>
            ) : (
              // 没有名称或名称与登录账号一致时只显示登录账号一次，原样保留大小写与前导零。
              <div className="flex min-w-0 items-center gap-0.5">
                <span className="min-w-0 flex-1 font-mono text-[15px] leading-snug font-semibold break-all">
                  {account.identifier}
                </span>
                <AccountCopyButton
                  value={account.identifier}
                  field="identifier"
                  label={`复制 ${rowLabel} 的登录账号`}
                  className="size-8 -mr-1.5"
                />
              </div>
            )}
          </div>
          <AccountActiveSwitch
            account={account}
            toggling={toggling}
            onToggle={onToggleActive}
            label={`切换 ${rowLabel} 的启用状态`}
            className="mt-0.5 shrink-0"
          />
        </div>

        {account.email && (
          <div className="mt-2 min-w-0 text-xs">
            <div className="flex min-w-0 items-center gap-0.5">
              <span className="shrink-0 text-muted-foreground">绑定邮箱</span>
              <AccountEmailFilterButton
                email={account.email}
                className="flex-1 text-xs text-foreground/85"
                onEmailFilter={onEmailFilter}
              />
              <AccountCopyButton
                value={account.email}
                field="email"
                label={`复制 ${rowLabel} 的绑定邮箱`}
                className="size-8 -mr-1.5"
              />
            </div>
          </div>
        )}

        {account.sites.length > 0 && (
          <div className="mt-2 min-w-0 text-xs">
            <div className="flex min-w-0 items-center gap-0.5">
              <span className="shrink-0 text-muted-foreground">站点</span>
              <span className="min-w-0 flex-1 truncate text-foreground/85" title={siteSummary}>
                {siteSummary}
              </span>
            </div>
          </div>
        )}

        {account.tags.length > 0 && (
          <div className="mt-2 flex min-w-0 flex-wrap gap-1" aria-label={`${rowLabel} 的标签`}>
            {account.tags.map((tag) => (
              <span
                key={tag}
                className="max-w-full break-all rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {account.password_location && (
          <div className="mt-2 min-w-0 text-xs">
            <div className="flex items-center gap-1 text-muted-foreground">
              <KeyRound aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
              <span className="shrink-0">密码库位置</span>
            </div>
            <p className="mt-0.5 break-all text-foreground/85">{account.password_location}</p>
          </div>
        )}

        {account.notes && (
          <NotesPreviewButton
            label={rowLabel}
            notes={account.notes}
            onOpen={(event) => onOpenNotes(event, account)}
            className="mt-2 w-[calc(100%+0.75rem)]"
          />
        )}
      </div>

      <div className="flex items-center justify-end gap-1 border-t border-border/60 bg-muted/20 px-2 py-1">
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
            // 该卡片启停进行中不接受编辑，保持可聚焦、不加原生 disabled。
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
    </Card>
  )
}

/** 窄屏账号卡片列表：只负责展示与触发，启停、编辑与删除由页面统一处理。 */
export function AccountCardList({
  accounts,
  filtered = false,
  onClearFilters,
  onToggleActive,
  togglingIds,
  onEdit,
  onCreateFrom,
  onDelete,
  onEmailFilter,
  fallbackFocusRef,
  viewVisible = true,
}: AccountCardListProps) {
  const {
    target: notesAccount,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<AccountRow>(fallbackFocusRef)

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/20">
        <AccountEmptyState filtered={filtered} onClearFilters={onClearFilters} />
      </div>
    )
  }

  return (
    <>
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
                onEmailFilter={onEmailFilter}
                onOpenNotes={openNotes}
                viewVisible={viewVisible}
                fallbackFocusRef={fallbackFocusRef}
              />
            </li>
          ))}
        </ul>
      </TooltipProvider>
      <NotesDialog
        open={notesAccount !== null}
        onOpenChange={(next) => {
          if (!next) closeNotes()
        }}
        title={`备注 · ${notesAccount ? accountRowLabel(notesAccount) : ''}`}
        description="查看该账号的完整备注"
        content={notesAccount?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}
