import type { AccountRow } from '@/api'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import { AccountStatusBadge } from './AccountStatusBadge'

export interface AccountTableProps {
  accounts: AccountRow[]
  /** 有筛选条件但无结果时为 true，空状态文案随之变化。 */
  filtered?: boolean
  onClearFilters?: () => void
  /** 打开一行的编辑弹窗；弹窗由页面统一管理。 */
  onEdit: (account: AccountRow) => void
}

/**
 * 行内的展示名称：有名称且与登录账号不同才显示两行；
 * 名称缺失或与登录账号一致时只显示登录账号一次，保留原始大小写与前导零。
 */
function accountDisplayLabel(account: AccountRow): string | null {
  return account.name && account.name !== account.identifier ? account.name : null
}

/** 账号表格（桌面列表）：名称与登录账号分行展示，备注弹窗查看全文；行内提供编辑，删除与启停属于后续任务。 */
export function AccountTable({
  accounts,
  filtered = false,
  onClearFilters,
  onEdit,
}: AccountTableProps) {
  const {
    target: notesAccount,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<AccountRow>()

  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <TooltipProvider delayDuration={150}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>账号</TableHead>
                <TableHead className="min-w-36">绑定邮箱</TableHead>
                <TableHead className="min-w-36">标签</TableHead>
                <TableHead className="min-w-32">密码库位置</TableHead>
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
                accounts.map((account) => {
                  const displayName = accountDisplayLabel(account)
                  const rowLabel = displayName ?? account.identifier
                  return (
                    <TableRow key={account.id}>
                      <TableCell className="min-w-48 whitespace-normal">
                        <div className="flex min-w-0 flex-col">
                          {displayName && (
                            <span className="max-w-56 truncate font-medium" title={displayName}>
                              {displayName}
                            </span>
                          )}
                          {displayName ? (
                            <span
                              className="max-w-56 truncate font-mono text-xs text-muted-foreground"
                              title={account.identifier}
                            >
                              {account.identifier}
                            </span>
                          ) : (
                            <span className="font-mono break-all">{account.identifier}</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-56 whitespace-normal">
                        {account.email ? (
                          <span
                            className="block max-w-56 truncate font-mono text-sm"
                            title={account.email}
                          >
                            {account.email}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="min-w-36 max-w-64 whitespace-normal">
                        {account.tags.length > 0 ? (
                          <div
                            className="flex min-w-0 flex-wrap gap-1"
                            aria-label={`${rowLabel} 的标签`}
                          >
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
                      <TableCell className="max-w-64 whitespace-normal">
                        {account.password_location ? (
                          <span className="block max-w-64 break-all text-sm">
                            {account.password_location}
                          </span>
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
                        <AccountStatusBadge isActive={account.is_active} />
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end">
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
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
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
