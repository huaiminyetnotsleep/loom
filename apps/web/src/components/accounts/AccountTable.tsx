import { useRef } from 'react'
import type { RefObject } from 'react'
import { MoreHorizontal, Pencil, CopyPlus, Trash2 } from 'lucide-react'
import type { AccountRow } from '@/api'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { NotesDialog } from '@/components/shared/NotesDialog'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'
import { AccountEmptyState } from './AccountEmptyState'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { accountDisplayLabel } from './account-label'

export interface AccountTableProps {
  accounts: AccountRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 切换一行账号的启用状态；请求由页面统一发出。 */
  onToggleActive: (account: AccountRow) => void
  /** 启用开关请求进行中的账号 id；对应的开关忽略重复触发并显示为不可用。 */
  togglingIds: ReadonlySet<number>
  /** 打开一行的编辑弹窗；弹窗由页面统一管理。 */
  onEdit: (account: AccountRow) => void
  /** 以该行为模板打开新建表单（“以此新建”）。 */
  onCreateFrom: (account: AccountRow) => void
  /** 打开一行的删除确认；确认对话框由页面统一管理。 */
  onDelete: (account: AccountRow) => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}

/**
 * 行操作菜单：选择动作时不立刻打开弹窗，等菜单关闭、焦点回到触发按钮后再打开，
 * 弹窗关闭时焦点才能退回这一行。
 */
function AccountRowMenu({
  account,
  rowLabel,
  onCreateFrom,
  onDelete,
}: {
  account: AccountRow
  rowLabel: string
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const pendingActionRef = useRef<(() => void) | null>(null)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          aria-label={`更多操作：${rowLabel}`}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = pendingActionRef.current
          if (!action) return
          pendingActionRef.current = null
          event.preventDefault()
          triggerRef.current?.focus()
          action()
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            pendingActionRef.current = () => onCreateFrom(account)
          }}
        >
          <CopyPlus aria-hidden="true" />
          <span>以此新建</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            pendingActionRef.current = () => onDelete(account)
          }}
        >
          <Trash2 aria-hidden="true" />
          <span>删除</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 账号表格的一行：复制、启停、编辑与更多操作都直接挂在这一行上。 */
function AccountTableRow({
  account,
  togglingIds,
  onToggleActive,
  onEdit,
  onCreateFrom,
  onDelete,
  openNotes,
}: {
  account: AccountRow
  togglingIds: ReadonlySet<number>
  onToggleActive: (account: AccountRow) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  openNotes: (event: React.MouseEvent<HTMLButtonElement>, account: AccountRow) => void
}) {
  const displayName = accountDisplayLabel(account)
  const rowLabel = displayName ?? account.identifier

  return (
    <TableRow key={account.id} data-account-row={account.id}>
      <TableCell className="min-w-44 whitespace-normal">
        <div className="flex min-w-0 flex-col">
          {displayName && (
            <span className="max-w-32 truncate font-medium" title={displayName}>
              {displayName}
            </span>
          )}
          <div className="flex items-center gap-0.5">
            {displayName ? (
              <span
                className="min-w-0 max-w-32 truncate font-mono text-xs text-muted-foreground"
                title={account.identifier}
              >
                {account.identifier}
              </span>
            ) : (
              <span className="min-w-0 font-mono break-all">{account.identifier}</span>
            )}
            <AccountCopyButton
              value={account.identifier}
              field="identifier"
              label={`复制 ${rowLabel} 的登录账号`}
            />
          </div>
        </div>
      </TableCell>
      <TableCell className="min-w-32 max-w-56 whitespace-normal">
        {account.email ? (
          <div className="flex items-center gap-0.5">
            <span className="min-w-0 max-w-32 truncate font-mono text-sm" title={account.email}>
              {account.email}
            </span>
            <AccountCopyButton
              value={account.email}
              field="email"
              label={`复制 ${rowLabel} 的绑定邮箱`}
            />
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="min-w-24 max-w-56 whitespace-normal">
        {account.tags.length > 0 ? (
          <div className="flex min-w-0 flex-wrap gap-1" aria-label={`${rowLabel} 的标签`}>
            {account.tags.map((tag) => (
              <span
                key={tag}
                className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="min-w-20 max-w-56 whitespace-normal">
        {account.password_location ? (
          <span className="block max-w-64 break-all text-sm">{account.password_location}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="w-[30%] max-w-64 whitespace-normal">
        {account.notes ? (
          <button
            type="button"
            aria-label={`查看 ${rowLabel} 的完整备注`}
            onClick={(event) => openNotes(event, account)}
            className="-mx-1.5 -my-1 block w-full max-w-64 cursor-pointer rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap">
              {account.notes}
            </span>
          </button>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <AccountActiveSwitch
          account={account}
          toggling={togglingIds.has(account.id)}
          onToggle={onToggleActive}
          label={`切换 ${rowLabel} 的启用状态`}
        />
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label={`编辑 ${rowLabel}`}
                onClick={() => onEdit(account)}
              >
                <Pencil aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              编辑
            </TooltipContent>
          </Tooltip>
          <AccountRowMenu
            account={account}
            rowLabel={rowLabel}
            onCreateFrom={onCreateFrom}
            onDelete={onDelete}
          />
        </div>
      </TableCell>
    </TableRow>
  )
}

/** 账号表格（桌面列表）：名称与登录账号分行展示，备注弹窗查看全文，行内提供复制、启停与更多操作。 */
export function AccountTable({
  accounts,
  filtered = false,
  onClearFilters,
  onToggleActive,
  togglingIds,
  onEdit,
  onCreateFrom,
  onDelete,
  fallbackFocusRef,
}: AccountTableProps) {
  const {
    target: notesAccount,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<AccountRow>(fallbackFocusRef)

  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <TooltipProvider delayDuration={150}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>账号</TableHead>
                <TableHead className="min-w-32">绑定邮箱</TableHead>
                <TableHead className="min-w-24">标签</TableHead>
                <TableHead className="min-w-20">密码库位置</TableHead>
                <TableHead className="w-[30%]">备注</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
                <TableHead className="text-right whitespace-nowrap">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="whitespace-normal">
                    <AccountEmptyState
                      filtered={filtered}
                      onClearFilters={onClearFilters}
                      className="min-h-36 py-6"
                    />
                  </TableCell>
                </TableRow>
              ) : (
                accounts.map((account) => (
                  <AccountTableRow
                    key={account.id}
                    account={account}
                    togglingIds={togglingIds}
                    onToggleActive={onToggleActive}
                    onEdit={onEdit}
                    onCreateFrom={onCreateFrom}
                    onDelete={onDelete}
                    openNotes={openNotes}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </TooltipProvider>
      </div>
      <NotesDialog
        open={notesAccount !== null}
        onOpenChange={(next) => {
          if (!next) closeNotes()
        }}
        title={`备注 · ${notesAccount ? (accountDisplayLabel(notesAccount) ?? notesAccount.identifier) : ''}`}
        description="查看该账号的完整备注"
        content={notesAccount?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}

export { accountDisplayLabel }
