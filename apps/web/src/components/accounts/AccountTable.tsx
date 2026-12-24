import type { RefObject } from 'react'
import { Pencil } from 'lucide-react'
import type { AccountRow } from '@/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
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
import { NotesPreviewButton } from '@/components/shared/NotesPreviewButton'
import { SkeletonText, type TableColumnDef } from '@/components/shared/TableSkeleton'
import {
  TABLE_STICKY_HEAD_CLASS,
  tableStickyActionsCellClass,
  tableStickyActionsHeadClass,
  tableStickyActionsScrollPaddingClass,
} from '@/components/shared/list-layout'
import { useNotesDialog } from '@/components/shared/use-notes-dialog'
import { AccountEmptyState } from './AccountEmptyState'
import { AccountActiveSwitch } from './AccountActiveSwitch'
import { AccountCopyButton } from './AccountCopyButton'
import { AccountEmailFilterButton } from './AccountEmailFilterButton'
import { AccountRowMenu } from './AccountRowMenu'
import { accountDisplayLabel, accountRowLabel } from './account-label'

/**
 * 账号表格的列定义：真实表头、表体单元格和加载骨架共用这一份列顺序与宽度类。
 * 各 placeholder 里的文字是不可见的典型内容，只用来撑出列宽和行高；修改时保持典型长度。
 */
export const ACCOUNT_TABLE_COLUMNS: readonly TableColumnDef[] = [
  {
    key: 'identifier',
    label: '账号',
    cellClassName: 'min-w-44 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-col">
        <SkeletonText className="w-fit max-w-32 truncate font-medium">用户-账号</SkeletonText>
        <div className="flex items-center gap-0.5">
          <Skeleton className="size-6 shrink-0" />
          <SkeletonText className="min-w-0 w-fit max-w-32 truncate font-mono text-xs text-muted-foreground">
            user-account
          </SkeletonText>
        </div>
      </div>
    ),
  },
  {
    key: 'email',
    label: '绑定邮箱',
    headClassName: 'min-w-32',
    cellClassName: 'min-w-32 max-w-56 whitespace-normal',
    placeholder: (
      <div className="flex items-center gap-0.5">
        <span className="-mx-1 inline-flex max-w-32 items-center justify-start gap-0 rounded-lg border border-transparent px-1 py-0.5 font-mono text-sm font-normal">
          <SkeletonText className="min-w-0 truncate">user@example.com</SkeletonText>
        </span>
        <Skeleton className="size-6 shrink-0" />
      </div>
    ),
  },
  {
    key: 'sites',
    label: '站点',
    headClassName: 'min-w-24',
    cellClassName: 'min-w-24 max-w-56 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-wrap gap-1">
        <SkeletonText
          className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
          barClassName="rounded"
        >
          域名-注册商
        </SkeletonText>
        <SkeletonText
          className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
          barClassName="rounded"
        >
          域名-DNS
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'tags',
    label: '标签',
    headClassName: 'min-w-24',
    cellClassName: 'min-w-24 max-w-56 whitespace-normal',
    placeholder: (
      <div className="flex min-w-0 flex-wrap gap-1">
        <SkeletonText
          className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
          barClassName="rounded"
        >
          标签
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'passwordLocation',
    label: '密码库位置',
    headClassName: 'min-w-20',
    cellClassName: 'min-w-20 max-w-56 whitespace-normal',
    placeholder: (
      <SkeletonText className="block w-fit max-w-64 break-all text-sm">密码库位置</SkeletonText>
    ),
  },
  {
    key: 'notes',
    label: '备注',
    headClassName: 'w-[30%]',
    cellClassName: 'w-[30%] max-w-64 whitespace-normal',
    placeholder: (
      <div className="-mx-1.5 -my-1 block w-full max-w-64 rounded-md px-1.5 py-1 text-left text-muted-foreground">
        <SkeletonText
          className="block w-full"
          contentClassName="line-clamp-2 text-sm wrap-anywhere whitespace-pre-wrap"
          barClassName="top-0 translate-y-0"
        >
          登录用账号
        </SkeletonText>
      </div>
    ),
  },
  {
    key: 'status',
    label: '状态',
    headClassName: 'whitespace-nowrap',
    cellClassName: 'whitespace-nowrap',
    placeholder: <Skeleton className="h-[18.4px] w-8 shrink-0 rounded-full" />,
  },
  {
    key: 'actions',
    label: '操作',
    headClassName: `${tableStickyActionsHeadClass('twoActions')} text-right whitespace-nowrap`,
    cellClassName: tableStickyActionsCellClass('twoActions'),
    placeholder: (
      <div className="flex justify-end gap-1">
        <Skeleton className="size-7" />
        <Skeleton className="size-7" />
      </div>
    ),
  },
]

// 真实表格按列取宽度类；表头宽度类来自同一份列定义。
const [
  identifierColumn,
  emailColumn,
  sitesColumn,
  tagsColumn,
  passwordLocationColumn,
  notesColumn,
  statusColumn,
  actionsColumn,
] = ACCOUNT_TABLE_COLUMNS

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
  /** 点击绑定邮箱把账号列表筛选到该邮箱；由页面统一写入筛选并移动焦点。 */
  onEmailFilter: (email: string) => void
  /** 触发按钮断开或不可见时的焦点兜底，通常是页面顶部的稳定控件。 */
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
  /** 表格视图当前是否可见（lg 及以上）；断点切换时用于关闭残留菜单。 */
  viewVisible?: boolean
}

/** 账号表格的一行：复制、启停、编辑与更多操作都直接挂在这一行上。 */
function AccountTableRow({
  account,
  togglingIds,
  onToggleActive,
  onEdit,
  onCreateFrom,
  onDelete,
  onEmailFilter,
  openNotes,
  viewVisible,
  fallbackFocusRef,
}: {
  account: AccountRow
  togglingIds: ReadonlySet<number>
  onToggleActive: (account: AccountRow) => void
  onEdit: (account: AccountRow) => void
  onCreateFrom: (account: AccountRow) => void
  onDelete: (account: AccountRow) => void
  onEmailFilter: (email: string) => void
  openNotes: (event: React.MouseEvent<HTMLButtonElement>, account: AccountRow) => void
  viewVisible: boolean
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>
}) {
  const displayName = accountDisplayLabel(account)
  const rowLabel = accountRowLabel(account)
  const toggling = togglingIds.has(account.id)

  return (
    <TableRow key={account.id} data-account-row={account.id} className="group/row">
      <TableCell className={identifierColumn.cellClassName}>
        <div className="flex min-w-0 flex-col">
          {displayName && (
            <span className="max-w-32 truncate font-medium" title={displayName}>
              {displayName}
            </span>
          )}
          <div className="flex items-center gap-0.5">
            <AccountCopyButton
              value={account.identifier}
              field="identifier"
              label={`复制 ${rowLabel} 的登录账号`}
            />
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
          </div>
        </div>
      </TableCell>
      <TableCell className={emailColumn.cellClassName}>
        {account.email ? (
          <div className="flex items-center gap-0.5">
            <AccountEmailFilterButton
              email={account.email}
              className="max-w-32 text-sm"
              onEmailFilter={onEmailFilter}
            />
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
      <TableCell className={sitesColumn.cellClassName}>
        {account.sites.length > 0 ? (
          <div className="flex min-w-0 flex-wrap gap-1" aria-label={`${rowLabel} 的站点`}>
            {account.sites.slice(0, 2).map((site) => (
              <span
                key={site.id}
                title={site.name}
                className="max-w-full break-all rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
              >
                {site.name}
              </span>
            ))}
            {account.sites.length > 2 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
                    aria-label={`${rowLabel} 还有 ${account.sites.length - 2} 个站点`}
                  >
                    +{account.sites.length - 2}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>
                  {account.sites.map((site) => site.name).join('、')}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className={tagsColumn.cellClassName}>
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
      <TableCell className={passwordLocationColumn.cellClassName}>
        {account.password_location ? (
          <span className="block max-w-64 break-all text-sm">{account.password_location}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className={notesColumn.cellClassName}>
        {account.notes ? (
          <NotesPreviewButton
            label={rowLabel}
            notes={account.notes}
            onOpen={(event) => openNotes(event, account)}
            className="-my-1 w-full max-w-64"
          />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className={statusColumn.cellClassName}>
        <AccountActiveSwitch
          account={account}
          toggling={togglingIds.has(account.id)}
          onToggle={onToggleActive}
          label={`切换 ${rowLabel} 的启用状态`}
        />
      </TableCell>
      <TableCell className={actionsColumn.cellClassName}>
        <div className="flex justify-end gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn(
                  'text-muted-foreground hover:text-foreground',
                  toggling && 'opacity-50',
                )}
                aria-disabled={toggling || undefined}
                aria-label={`编辑 ${rowLabel}`}
                onClick={() => {
                  // 该行启停进行中不接受编辑，保持可聚焦、不加原生 disabled。
                  if (!toggling) onEdit(account)
                }}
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
            viewVisible={viewVisible}
            fallbackFocusRef={fallbackFocusRef}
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
  onEmailFilter,
  fallbackFocusRef,
  viewVisible = true,
}: AccountTableProps) {
  const {
    target: notesAccount,
    openNotes,
    closeNotes,
    restoreNotesFocus,
  } = useNotesDialog<AccountRow>(fallbackFocusRef)

  return (
    <>
      {/* lg 表格视图由页面套用 list-layout 的填满高度：本容器成为滚动容器（含横向），
          shadcn Table 自带的 table-container 不再滚动，表头 sticky 相对本容器生效。
          不套填满布局时（空列表、加载失败）容器按内容取自然高度。 */}
      <div
        className={cn(
          'overflow-hidden rounded-lg border lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-auto [&_[data-slot=table-container]]:overflow-visible',
          tableStickyActionsScrollPaddingClass('twoActions'),
        )}
      >
        <TooltipProvider delayDuration={150}>
          <Table>
            <TableHeader className="[&_tr]:border-b-0">
              <TableRow>
                {ACCOUNT_TABLE_COLUMNS.map((column) => (
                  <TableHead
                    key={column.key}
                    className={cn(TABLE_STICKY_HEAD_CLASS, column.headClassName)}
                  >
                    {column.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="whitespace-normal">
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
                    onEmailFilter={onEmailFilter}
                    openNotes={openNotes}
                    viewVisible={viewVisible}
                    fallbackFocusRef={fallbackFocusRef}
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
        title={`备注 · ${notesAccount ? accountRowLabel(notesAccount) : ''}`}
        description="查看该账号的完整备注"
        content={notesAccount?.notes ?? null}
        onCloseAutoFocus={restoreNotesFocus}
      />
    </>
  )
}
